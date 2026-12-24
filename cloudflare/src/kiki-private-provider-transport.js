/**
 * Unmounted Gmail / WhatsApp private-pilot transport. No default network,
 * credential source, enablement, public route or production binding.
 * Host must supply real durable claim/receipt, approved envelope and vault
 * adapters; this file is qualified only with a synthetic transport.
 */
const EMAIL=/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const PHONE=/^\+[1-9][0-9]{7,14}$/;
const ID=/^[A-Za-z0-9_.:-]{1,128}$/;
const RFC=/^<[A-Za-z0-9.!#$%&'*+/=?^_~-]+@[A-Za-z0-9.-]+>$/;
const MESSAGE_ID=/^[A-Za-z0-9_.:=+/-]{1,256}$/;
const HASH=/^[a-f0-9]{64}$/;
const MAX_PDF=10*1024*1024,MAX_RESPONSE=64*1024,MAX_MS=20000;
const enc=new TextEncoder();
const fail=x=>{throw Error(x)};
const id=x=>typeof x==='string'&&ID.test(x);
const providerId=x=>typeof x==='string'&&MESSAGE_ID.test(x);
const validHash=x=>typeof x==='string'&&HASH.test(x);
const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
async function sha(bytes){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))}
function b64(bytes){
 let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(binary);
}
const wrap=s=>s.match(/.{1,76}/g)?.join('\r\n')||'';
function encodedSubject(value){
 if(typeof value!=='string'||!value.length||value.length>180||/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(value))fail('kiki_transport_subject_invalid');
 if(/^[\x20-\x7e]+$/.test(value))return value;
 const parts=[];let piece='';
 for(const ch of value){if(enc.encode(piece+ch).length>36){parts.push(piece);piece=''}piece+=ch}
 if(piece)parts.push(piece);
 return parts.map(p=>'=?UTF-8?B?'+b64(enc.encode(p))+'?=').join('\r\n ');
}
function gmailMime(r,pdf,boundary){
 if(!EMAIL.test(r.sender)||!EMAIL.test(r.recipient)||r.sender===r.recipient||r.sender.length>254||r.recipient.length>254||
    !RFC.test(r.rfcMessageId)||r.rfcMessageId.length>254||!Array.isArray(r.rfcReferences)||r.rfcReferences.length>10||
    r.rfcReferences.some(x=>typeof x!=='string'||x.length>254||!RFC.test(x))||!id(r.threadId))fail('kiki_transport_thread_header_invalid');
 const refs=[...new Set([...r.rfcReferences,r.rfcMessageId])];
 const lines=['From: '+r.sender,'To: '+r.recipient,'Subject: '+encodedSubject(r.subject),
   'In-Reply-To: '+r.rfcMessageId,'References: '+refs.join('\r\n '),'MIME-Version: 1.0',
   'Content-Type: multipart/mixed; boundary="'+boundary+'"','',
   '--'+boundary,'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',
   wrap(b64(enc.encode(r.body))),'','--'+boundary,'Content-Type: application/pdf; name="'+r.attachmentName+'"',
   'Content-Disposition: attachment; filename="'+r.attachmentName+'"','Content-Transfer-Encoding: base64','',
   wrap(b64(pdf)),'','--'+boundary+'--',''];
 return {threadId:r.threadId,raw:b64(enc.encode(lines.join('\r\n'))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
}
async function verifiedEnvelope(envelope,principal,selectionId,digest,now){
 if(envelope?.state!=='approved_review_current'||envelope.sendAuthorized!==false||envelope.reviewDigest!==digest)fail('kiki_transport_approval_stale');
 const r=envelope.review?structuredClone(envelope.review):null,pdf=envelope.pdfBytes instanceof Uint8Array?envelope.pdfBytes.slice():null;
 if(!r||r.tenantId!==principal.tenantId||r.ownerId!==principal.id||r.selectionId!==selectionId||
    !Number.isSafeInteger(r.expiresAt)||r.expiresAt<=now||!['gmail','whatsapp'].includes(r.channel)||!id(r.providerAccountId)||
    !id(r.connectionId)||!Number.isSafeInteger(r.connectionRevision)||r.connectionRevision<1||
    !providerId(r.messageId)||!providerId(r.threadId)||typeof r.body!=='string'||!r.body.length||r.body.length>4000||
    !/^[A-Za-z0-9_-]{1,40}\.pdf$/.test(r.attachmentName||'')||!validHash(r.pdfSha256)||
    !(pdf instanceof Uint8Array)||pdf.byteLength<5||pdf.byteLength>MAX_PDF||pdf.byteLength!==r.pdfByteLength)fail('kiki_transport_envelope_invalid');
 if(await sha(enc.encode(JSON.stringify(r)))!==digest||await sha(pdf)!==r.pdfSha256||String.fromCharCode(...pdf.subarray(0,5))!=='%PDF-')fail('kiki_transport_content_changed');
 if(r.channel==='whatsapp'&&(!PHONE.test(r.sender)||!PHONE.test(r.recipient)||r.sender===r.recipient||
    !/^[0-9]{5,32}$/.test(r.providerAccountId)||r.subject!==null||Array.from(r.body).length>1024||
    !Number.isSafeInteger(r.inboundAt)||r.inboundAt>now||now-r.inboundAt>=24*60*60*1000))fail('kiki_transport_whatsapp_policy');
 return {review:r,pdf};
}
async function jsonResponse(response){
 if(!response?.ok||!response.headers?.get('content-type')?.toLowerCase().startsWith('application/json')||
    Number(response.headers.get('content-length')||0)>MAX_RESPONSE||!response.body?.getReader)return null;
 const reader=response.body.getReader(),decoder=new TextDecoder();let size=0,raw='';
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_RESPONSE){await reader.cancel();return null}raw+=decoder.decode(value,{stream:true})}
   return JSON.parse(raw+decoder.decode());
 }catch{return null}finally{reader.releaseLock()}
}
export function createKikiPrivateProviderTransport({privatePilotEnabled=false,ledger,loadPrivateTransportEnvelope,loadPrivateCredential,recordMediaUpload,fetchImpl,graphVersion,now=Date.now}={}){
 if(!ledger||typeof ledger.beginTransport!=='function'||typeof ledger.recordOutcome!=='function'||
    [loadPrivateTransportEnvelope,loadPrivateCredential,recordMediaUpload,fetchImpl,now].some(x=>typeof x!=='function')||
    !/^v[0-9]{1,2}\.0$/.test(graphVersion||''))fail('kiki_transport_configuration_required');
 async function post(url,token,body,isForm=false){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),MAX_MS);
  try{
   const response=await fetchImpl(url,{method:'POST',redirect:'error',cache:'no-store',signal:controller.signal,
    headers:{authorization:'Bearer '+token,accept:'application/json',...(isForm?{}:{'content-type':'application/json'})},body:isForm?body:JSON.stringify(body)});
   return await jsonResponse(response);
  }catch{return null}finally{clearTimeout(timer)}
 }
 return async function execute(principal,{selectionId,approvalId,claimId,reviewDigest}={}){
  if(privatePilotEnabled!==true)return {state:'private_transport_disabled',deliveryConfirmed:false};
  if(principal?.role!=='owner'||!id(principal.tenantId)||!id(principal.id)||![selectionId,approvalId,claimId].every(id)||!validHash(reviewDigest))
   fail('kiki_transport_owner_required');
  const load=async()=>verifiedEnvelope(await loadPrivateTransportEnvelope(principal,selectionId,approvalId),principal,selectionId,reviewDigest,now());
  const first=await load(),r=first.review,pdf=first.pdf;
  async function credential(){
   const c=await loadPrivateCredential({tenantId:principal.tenantId,ownerId:principal.id,connectionId:r.connectionId,connectionRevision:r.connectionRevision,channel:r.channel,providerAccountId:r.providerAccountId});
   const required=r.channel==='gmail'?'https://www.googleapis.com/auth/gmail.send':'whatsapp_business_messaging';
   if(!c||c.tenantId!==principal.tenantId||c.ownerId!==principal.id||c.connectionId!==r.connectionId||c.connectionRevision!==r.connectionRevision||
      c.providerAccountId!==r.providerAccountId||c.channel!==r.channel||c.verifiedSenderAddress!==r.sender||
      c.isolatedTestAccount!==true||c.sendEnabled!==true||!Array.isArray(c.scopes)||c.scopes.length!==1||c.scopes[0]!==required||
      !Number.isSafeInteger(c.expiresAt)||c.expiresAt<=now()||typeof c.token!=='string'||!c.token.length||c.token.length>4096||/\s/.test(c.token))fail('kiki_transport_credential_invalid');
   return c.token;
  }
  await credential();
  const gmailPayload=r.channel==='gmail'?gmailMime(r,pdf,'kiki-'+crypto.randomUUID()):null;
  const begin=await ledger.beginTransport(principal,{selectionId,approvalId,claimId,reviewDigest});
  if(begin?.state!=='private_transport_started'||begin.claimId!==claimId||begin.reviewDigest!==reviewDigest||begin.sendAuthorized!==false)
   return {state:'held_or_already_started',deliveryConfirmed:false};
  let result={kind:'unknown'},mediaId=null,startedProvider=false;
  try{
   // Re-resolve exact current thread, approval, PDF and token immediately before I/O.
   await load();let token=await credential();
   if(r.channel==='gmail'){
    startedProvider=true;
    const response=await post('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',token,gmailPayload);
    if(providerId(response?.id)&&response.threadId===r.threadId)result={kind:'accepted',providerMessageId:response.id};
   }else{
    const endpoint='https://graph.facebook.com/'+graphVersion+'/'+r.providerAccountId;
    const form=new FormData();form.append('messaging_product','whatsapp');form.append('type','application/pdf');
    form.append('file',new Blob([pdf],{type:'application/pdf'}),r.attachmentName);
    startedProvider=true;
    const uploaded=await post(endpoint+'/media',token,form,true);
    if(typeof uploaded?.id==='string'&&/^[0-9]{5,32}$/.test(uploaded.id)){
     mediaId=uploaded.id;
     // Record the private uploaded media for later reviewed cleanup before sending.
     if(await recordMediaUpload({tenantId:principal.tenantId,ownerId:principal.id,claimId,reviewDigest,providerAccountId:r.providerAccountId,mediaId})!==true)
      fail('kiki_transport_media_receipt_unavailable');
     // Native staff replies, consent change, and window expiry during upload hold the send.
     await load();token=await credential();
     const response=await post(endpoint+'/messages',token,{messaging_product:'whatsapp',recipient_type:'individual',to:r.recipient.slice(1),
      type:'document',context:{message_id:r.messageId},document:{id:mediaId,filename:r.attachmentName,caption:r.body}});
     const entry=response?.messages;
     if(response?.messaging_product==='whatsapp'&&Array.isArray(entry)&&entry.length===1&&providerId(entry[0]?.id))result={kind:'accepted',providerMessageId:entry[0].id};
    }
   }
  }catch{if(!startedProvider)result={kind:'definitive_rejected'}}
  // Any unverified provider response, timeout, receipt failure, or interrupted attempt remains unknown; never retry.
  try{
   const settlement=await ledger.recordOutcome(principal,{claimId,reviewDigest,result});
   if(!['provider_accepted','definitive_rejected','unknown'].includes(settlement?.state))return {state:'unknown',deliveryConfirmed:false,requiresReconciliation:true,mediaCleanupRequired:!!mediaId};
   return {state:settlement.state,deliveryConfirmed:false,requiresReconciliation:settlement.state==='unknown',mediaCleanupRequired:!!mediaId};
  }catch{return {state:'unknown',deliveryConfirmed:false,requiresReconciliation:true,mediaCleanupRequired:!!mediaId}}
 };
}
