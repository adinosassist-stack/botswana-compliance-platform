/**
 * Kiki's first live-provider read boundary. This module is not mounted.
 * The host must supply a server-authenticated principal, authoritative consent
 * lookup, revision-bound token vault and explicit HTTPS fetch implementation.
 * It never accepts a mailbox, token, label, recipient or URL from a client/model.
 * Results are transient, untrusted inbox-review hints, not verified customers.
 */
const ORIGIN='https://gmail.googleapis.com/gmail/v1/users/me/';
const METADATA_SCOPE='https://www.googleapis.com/auth/gmail.metadata';
const READONLY_SCOPE='https://www.googleapis.com/auth/gmail.readonly';
const SAFE_ID=/^[A-Za-z0-9_-]{1,128}$/;
const EMAIL=/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/;
const MAX_THREADS=10,MAX_BYTES=256*1024, MAX_MESSAGES=100, MAX_REQUEST_MS=8000,MAX_BODY_CHARS=6000;
const fail=code=>{throw Error(code)};
const validId=x=>typeof x==='string'&&SAFE_ID.test(x);
const address=x=>typeof x==='string'&&x.length<=254&&EMAIL.test(x)?x.toLowerCase():null;
const date=x=>typeof x==='string'&&/^\d{1,16}$/.test(x)&&Number.isSafeInteger(Number(x))?Number(x):null;
const display=(v,max)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,max):'';
const unreadLabels=['INBOX','UNREAD'];
const excludedLabels=['SENT','DRAFT','SPAM','TRASH'];
function connectionFingerprint(connection,scope,now,bodyRead=false){
  const granted=Array.isArray(connection?.scopes)&&connection.scopes.length===1?connection.scopes[0]:null;
  const bodyGranted=granted===READONLY_SCOPE&&connection?.bodyReadEnabled===true;
  if(bodyRead?!bodyGranted:!(granted===METADATA_SCOPE||bodyGranted))fail('kiki_gmail_consent_required');
  if(!connection||connection.enabled!==true||connection.provider!=='gmail'||
     connection.pilot!=='lovely-tombstones'||connection.tenantId!==scope.tenantId||
     connection.ownerId!==scope.ownerId||!validId(connection.id)||
     !Number.isSafeInteger(connection.revision)||connection.revision<1||
     !address(connection.mailboxAddress)||!validId(connection.labelId)||
     unreadLabels.includes(connection.labelId)||excludedLabels.includes(connection.labelId)||
     typeof connection.labelName!=='string'||!connection.labelName.trim()||connection.labelName.length>128||
     !Number.isSafeInteger(connection.consentedAt)||connection.consentedAt<=0||connection.consentedAt>now||
     !Number.isSafeInteger(connection.expiresAt)||connection.expiresAt<=now)fail('kiki_gmail_consent_required');
  return JSON.stringify([connection.id,connection.revision,address(connection.mailboxAddress),connection.labelId,
    connection.labelName,connection.consentedAt,connection.expiresAt,granted,bodyGranted]);
}
async function boundedJson(response){
  if(!response.ok)fail(response.status===401||response.status===403?'kiki_gmail_reconnect_required':
    response.status===429?'kiki_gmail_rate_limited':'kiki_gmail_unavailable');
  if(!response.headers?.get('content-type')?.toLowerCase().startsWith('application/json')||
     Number(response.headers.get('content-length')||0)>MAX_BYTES||!response.body?.getReader)fail('kiki_gmail_invalid_response');
  const reader=response.body.getReader(),decoder=new TextDecoder();let length=0,raw='';
  try{
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      length+=value.byteLength;if(length>MAX_BYTES){await reader.cancel();fail('kiki_gmail_response_too_large')}
      raw+=decoder.decode(value,{stream:true});
    }
    raw+=decoder.decode();
    try{const data=JSON.parse(raw);if(!data||typeof data!=='object'||Array.isArray(data))fail('kiki_gmail_invalid_response');return data}
    catch{fail('kiki_gmail_invalid_response')}
  }finally{reader.releaseLock()}
}
function newestInbound(thread,id,connection,now){
  if(thread.id!==id||!Array.isArray(thread.messages)||thread.messages.length===0||thread.messages.length>MAX_MESSAGES)return null;
  const seen=new Set(),ordered=[];
  for(const m of thread.messages){
    const timestamp=date(m?.internalDate);
    if(!validId(m?.id)||m.threadId!==id||seen.has(m.id)||timestamp===null||!Array.isArray(m.labelIds)||m.labelIds.some(x=>typeof x!=='string'))return null;
    seen.add(m.id);ordered.push({m,timestamp});
  }
  ordered.sort((a,b)=>b.timestamp-a.timestamp);
  const {m,timestamp}=ordered[0];
  if(ordered[1]?.timestamp===timestamp||timestamp<connection.consentedAt||timestamp>now||
     ![...unreadLabels,connection.labelId].every(x=>m.labelIds.includes(x))||
     excludedLabels.some(x=>m.labelIds.includes(x)))return null;
  const headers=Array.isArray(m.payload?.headers)?m.payload.headers:[];
  function single(name){const matches=headers.filter(h=>typeof h?.name==='string'&&h.name.toLowerCase()===name);return matches.length===1?matches[0].value:null}
  // Do not trust From or Reply-To as a verified recipient, even if Gmail supplied it.
  // Autoresponses and ambiguous sender headers are held rather than drafted.
  if(!display(single('from'),180)||headers.filter(h=>typeof h?.name==='string'&&h.name.toLowerCase()==='auto-submitted').length>1)return null;
  const automatic=single('auto-submitted');
  if(automatic&&String(automatic).toLowerCase().trim()!=='no')return null;
  return {threadId:id,messageId:m.id,receivedAt:timestamp,subjectHint:display(single('subject'),180),
    senderHint:display(single('from'),180),status:'review_unanswered_candidate',
    recipientVerified:false,sendAuthorized:false,untrustedExternalText:true};
}
const THREAD_METADATA=[['format','metadata'],['metadataHeaders','Subject'],['metadataHeaders','From'],['metadataHeaders','Auto-Submitted'],
  ['fields','id,messages(id,threadId,labelIds,internalDate,payload(headers))']];
// Narrow partial response: no message attachments endpoint, no raw or HTML rendering.
const PART_FIELDS='mimeType,filename,headers(name,value),body(data,size,attachmentId)';
const MESSAGE_FIELDS='id,threadId,labelIds,internalDate,payload('+PART_FIELDS+',parts('+PART_FIELDS+',parts('+PART_FIELDS+')))';
function selectedFingerprint(selection,scope,snapshot,now){
  if(!selection||selection.ownerSelected!==true||selection.tenantId!==scope.tenantId||selection.ownerId!==scope.ownerId||
     selection.connectionId!==snapshot.id||selection.connectionRevision!==snapshot.revision||!validId(selection.id)||
     !validId(selection.threadId)||!validId(selection.messageId)||!Number.isSafeInteger(selection.expiresAt)||selection.expiresAt<=now)
    fail('kiki_gmail_owner_selection_required');
  return JSON.stringify([selection.id,selection.threadId,selection.messageId,selection.expiresAt]);
}
function plainBody(payload){
  const matches=[];let visited=0;
  function inspect(part,depth){
    if(!part||depth>2||++visited>32)return;
    if(typeof part.filename==='string'&&part.filename.length)return;
    if(part.body?.attachmentId)return;
    if(Array.isArray(part.headers)&&part.headers.some(h=>typeof h?.name==='string'&&h.name.toLowerCase()==='content-disposition'&&
      typeof h.value==='string'&&/^\s*attachment\b/i.test(h.value)))return;
    const mime=String(part.mimeType||'').toLowerCase();
    if(mime==='text/plain'){if(typeof part.body?.data==='string')matches.push(part.body.data);return}
    if(['multipart/alternative','multipart/mixed','multipart/related'].includes(mime)&&Array.isArray(part.parts))
      for(const child of part.parts)inspect(child,depth+1);
  }
  inspect(payload,0);
  if(matches.length!==1||visited>32||!matches[0].length||!/^[A-Za-z0-9_-]+={0,2}$/.test(matches[0]))fail('kiki_gmail_plain_body_unavailable');
  let text;
  try{const data=matches[0].replace(/-/g,'+').replace(/_/g,'/').replace(/=+$/,'');
    const bytes=Uint8Array.from(atob(data.padEnd(Math.ceil(data.length/4)*4,'=')),c=>c.charCodeAt(0));
    text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  }catch{fail('kiki_gmail_plain_body_unavailable')}
  text=text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
  if(!text)fail('kiki_gmail_plain_body_unavailable');
  return {bodyText:text.slice(0,MAX_BODY_CHARS),truncated:text.length>MAX_BODY_CHARS};
}
export function createKikiGmailInboxReader({loadConnection,readAccessToken,fetchImpl,loadOwnerSelection,now=Date.now}={}){
  if([loadConnection,readAccessToken,fetchImpl,now].some(x=>typeof x!=='function'))fail('kiki_gmail_configuration_required');
  async function session(principal,{selectionId}={}){
    if(principal?.role!=='owner'||!validId(principal.tenantId)||!validId(principal.id))fail('kiki_gmail_owner_required');
    const bodyRead=selectionId!==undefined;
    if(bodyRead&&(!validId(selectionId)||typeof loadOwnerSelection!=='function'))fail('kiki_gmail_owner_selection_required');
    const scope=Object.freeze({tenantId:principal.tenantId,ownerId:principal.id});
    const connection=await loadConnection(scope);
    const acceptedFingerprint=connectionFingerprint(connection,scope,now(),bodyRead);
    const approved=JSON.parse(acceptedFingerprint);
    // Capture values; never use mutable connection records to choose a new account or label.
    const snapshot={id:approved[0],revision:approved[1],mailboxAddress:approved[2],labelId:approved[3],labelName:approved[4],consentedAt:approved[5]};
    const lookupSelection=()=>loadOwnerSelection({...scope,selectionId,connectionId:snapshot.id,connectionRevision:snapshot.revision});
    let selection=null,selectionKey=null;
    if(bodyRead){
      const record=await lookupSelection();
      selectionKey=selectedFingerprint(record,scope,snapshot,now());
      const [id,threadId,messageId]=JSON.parse(selectionKey);
      if(id!==selectionId)fail('kiki_gmail_owner_selection_required');
      selection={threadId,messageId};
    }
    const verifyCurrent=async()=>{
      const next=await loadConnection(scope);
      if(connectionFingerprint(next,scope,now(),bodyRead)!==acceptedFingerprint)fail('kiki_gmail_consent_changed');
      if(bodyRead&&selectedFingerprint(await lookupSelection(),scope,snapshot,now())!==selectionKey)fail('kiki_gmail_selection_changed');
    };
    await verifyCurrent();
    const token=await readAccessToken({...scope,connectionId:snapshot.id,revision:snapshot.revision});
    if(typeof token!=='string'||!token.length||token.length>4096||/\s/.test(token))fail('kiki_gmail_reconnect_required');
    async function get(path,params){
      await verifyCurrent();
      const url=new URL(path,ORIGIN);
      for(const [key,value] of params)url.searchParams.append(key,value);
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),MAX_REQUEST_MS);
      let data;
      try{
        const response=await fetchImpl(url,{method:'GET',headers:{authorization:'Bearer '+token,accept:'application/json'},redirect:'error',cache:'no-store',signal:controller.signal});
        data=await boundedJson(response);
      }catch(error){
        if(controller.signal.aborted)fail('kiki_gmail_timeout');
        if(typeof error?.message==='string'&&/^kiki_gmail_[a-z_]+$/.test(error.message))throw error;
        fail('kiki_gmail_unavailable');
      }finally{clearTimeout(timer)}
      await verifyCurrent();
      return data;
    }
    const profile=await get('profile',[['fields','emailAddress']]);
    if(address(profile.emailAddress)!==snapshot.mailboxAddress)fail('kiki_gmail_mailbox_mismatch');
    const label=await get('labels/'+snapshot.labelId,[['fields','id,name,type']]);
    if(label.id!==snapshot.labelId||label.name!==snapshot.labelName||label.type!=='user')fail('kiki_gmail_label_mismatch');
    return {snapshot,get,verifyCurrent,selection};
  }
  async function reviewInbox(principal,{limit=MAX_THREADS}={}){
    if(!Number.isSafeInteger(limit)||limit<1||limit>MAX_THREADS)fail('kiki_gmail_invalid_limit');
    const {snapshot,get,verifyCurrent}=await session(principal);
    const listed=await get('threads',[['maxResults',String(limit)],['labelIds',snapshot.labelId],['labelIds','INBOX'],['labelIds','UNREAD'],['includeSpamTrash','false'],['fields','threads(id),nextPageToken']]);
    const threads=listed.threads??[];
    if(!Array.isArray(threads)||threads.length>limit||threads.some(x=>!validId(x?.id)))fail('kiki_gmail_invalid_response');
    const items=[];
    for(const id of new Set(threads.map(x=>x.id))){
      const thread=await get('threads/'+id,THREAD_METADATA);
      const item=newestInbound(thread,id,snapshot,now());if(item)items.push(item);
    }
    await verifyCurrent();
    items.sort((a,b)=>b.receivedAt-a.receivedAt);
    return {state:'review_only',items,scannedThreads:new Set(threads.map(x=>x.id)).size,moreAvailable:typeof listed.nextPageToken==='string'&&listed.nextPageToken.length>0,sendAuthorized:false};
  }
  // The host must create the short-lived owner selection; model/client IDs are not accepted as evidence.
  reviewInbox.readSelected=async (principal,selectionId)=>{
    if(!validId(selectionId))fail('kiki_gmail_owner_selection_required');
    const {snapshot,get,verifyCurrent,selection}=await session(principal,{selectionId});
    const latest=async()=>newestInbound(await get('threads/'+selection.threadId,THREAD_METADATA),selection.threadId,snapshot,now());
    const before=await latest();
    if(!before||before.messageId!==selection.messageId)fail('kiki_gmail_selected_message_stale');
    const message=await get('messages/'+selection.messageId,[['format','full'],['fields',MESSAGE_FIELDS]]);
    if(message.id!==selection.messageId||message.threadId!==selection.threadId||date(message.internalDate)!==before.receivedAt||
       !Array.isArray(message.labelIds)||![...unreadLabels,snapshot.labelId].every(x=>message.labelIds.includes(x))||
       excludedLabels.some(x=>message.labelIds.includes(x)))fail('kiki_gmail_selected_message_stale');
    const body=plainBody(message.payload);
    // A native send or changed thread while reading invalidates this result.
    const after=await latest();
    if(!after||JSON.stringify(after)!==JSON.stringify(before))fail('kiki_gmail_selected_message_stale');
    await verifyCurrent();
    return {...before,...body,status:'selected_body_review_only',sendAuthorized:false,recipientVerified:false};
  };
  return reviewInbox;
}
