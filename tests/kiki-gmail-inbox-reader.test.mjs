import test from 'node:test';
import assert from 'node:assert/strict';
import {createKikiGmailInboxReader} from '../cloudflare/src/kiki-gmail-inbox-reader.js';
const NOW=1000000,OWNER={id:'owner-a',tenantId:'tenant-a',role:'owner'};
const SCOPE='https://www.googleapis.com/auth/gmail.metadata';
const connection={id:'connection-a',revision:1,tenantId:'tenant-a',ownerId:'owner-a',provider:'gmail',
  pilot:'lovely-tombstones',enabled:true,mailboxAddress:'pilot@example.invalid',labelId:'Label_123',
  labelName:'Kiki Pilot',scopes:[SCOPE],consentedAt:NOW-10000,expiresAt:NOW+10000};
const msg=(threadId,id,time,labels=['Label_123','INBOX','UNREAD'],headers=[{name:'From',value:'Customer <sender@example.invalid>'},{name:'Subject',value:'Quotation request'}])=>({id,threadId,internalDate:String(time),labelIds:labels,payload:{headers,body:{data:'MUST_NOT_RETURN'}}});
const thread=(id,...messages)=>({id,messages});
function fixture({listed=['a'],threads={a:thread('a',msg('a','m-a',NOW-1000))},config={},profile=connection.mailboxAddress,labelType='user',responseHandler}={}){
 let current={...structuredClone(connection),...config};const calls=[],tokenReads=[],lookups=[];
 const reader=createKikiGmailInboxReader({
  now:()=>NOW,loadConnection:async scope=>{lookups.push({...scope});return structuredClone(current)},
  readAccessToken:async scope=>{tokenReads.push(scope);return 'synthetic-token'},
  fetchImpl:async (url,options)=>{
   const u=new URL(url);calls.push({path:u.pathname,query:u.searchParams,options});
   assert.equal(u.origin,'https://gmail.googleapis.com');assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
   assert.equal(options.headers.authorization,'Bearer synthetic-token');
   const path=u.pathname.split('/').slice(5).join('/');
   if(responseHandler){const res=await responseHandler(path,()=>{current.enabled=false},calls);if(res)return res}
   if(path==='profile')return Response.json({emailAddress:profile});
   if(path==='labels/Label_123')return Response.json({id:'Label_123',name:'Kiki Pilot',type:labelType});
   if(path==='threads')return Response.json({threads:listed.map(id=>({id})),nextPageToken:'opaque-not-returned'});
   if(path.startsWith('threads/'))return Response.json(threads[path.slice(8)]);
   throw Error('unexpected endpoint '+path);
  }
 });
 return {reader,calls,tokenReads,lookups,revoke:()=>{current.enabled=false}};
}
test('read-only, opted-in label, least scope and transient review hints',async()=>{
 const f=fixture(),out=await f.reader(OWNER,{limit:3});
 assert.equal(f.calls.length,4);assert.equal(f.tokenReads.length,1);
 assert.deepEqual(f.tokenReads[0],{tenantId:'tenant-a',ownerId:'owner-a',connectionId:'connection-a',revision:1});
 assert.ok(f.lookups.every(x=>x.tenantId==='tenant-a'&&x.ownerId==='owner-a'));
 assert.deepEqual(f.calls[2].query.getAll('labelIds'),['Label_123','INBOX','UNREAD']);
 assert.equal(f.calls[2].query.has('q'),false);assert.equal(f.calls[2].query.get('maxResults'),'3');
 assert.equal(f.calls[3].query.get('format'),'metadata');
 assert.equal(out.items.length,1);assert.equal(out.items[0].status,'review_unanswered_candidate');
 assert.equal(out.items[0].recipientVerified,false);assert.equal(out.sendAuthorized,false);
 assert.equal(out.moreAvailable,true);assert.doesNotMatch(JSON.stringify(out),/MUST_NOT_RETURN|synthetic-token|opaque-not-returned/);
});
test('role, cross-tenant, disabled, expired and broad grants fail before credential or provider access',async()=>{
 for(const [principal,config] of [
  [{...OWNER,role:'manager'},{}],[{...OWNER,tenantId:'tenant-b'},{}],
  [OWNER,{ownerId:'another-owner'}],[OWNER,{enabled:false}],[OWNER,{expiresAt:NOW}],
  [OWNER,{scopes:[SCOPE,'https://www.googleapis.com/auth/gmail.send']}],[OWNER,{scopes:['https://www.googleapis.com/auth/gmail.readonly']}],
  [OWNER,{consentedAt:NOW+1}],[OWNER,{labelId:'../messages/send'}]
 ]){const f=fixture({config});await assert.rejects(f.reader(principal));assert.equal(f.tokenReads.length,0);assert.equal(f.calls.length,0)}
});
test('mailbox binding and custom label are verified before listing',async()=>{
 for(const opts of [{profile:'other@example.invalid'},{labelType:'system'}]){const f=fixture(opts);await assert.rejects(f.reader(OWNER),/mismatch/);assert.ok(f.calls.length<3)}
});
test('latest native reply, historical, unlabeled, read, tied, future and automated threads suppressed',async()=>{
 const good=msg('a','a1',NOW-1);
 const fixtures={
 a:thread('a',good),b:thread('b',msg('b','b1',NOW-100),msg('b','b2',NOW-50,['SENT'])),
 c:thread('c',msg('c','c1',NOW-10001)),d:thread('d',msg('d','d1',NOW-5,['INBOX','UNREAD'])),
 e:thread('e',msg('e','e1',NOW-10,['Label_123','INBOX'])),f:thread('f',msg('f','f1',NOW-1),msg('f','f2',NOW-1,['SENT'])),
 g:thread('g',msg('g','g1',NOW+1)),h:thread('h',msg('h','h1',NOW-1,undefined,[{name:'From',value:'bot@example.invalid'},{name:'Auto-Submitted',value:'auto-replied'}])),
 i:thread('i',msg('i','i1',NOW-1,['Label_123','INBOX','UNREAD','SPAM']))
 };
 const f=fixture({listed:Object.keys(fixtures),threads:fixtures});const out=await f.reader(OWNER);
 assert.deepEqual(out.items.map(x=>x.threadId),['a']);assert.equal(out.scannedThreads,9);
});
test('arbitrary paths and over-limit provider pages fail closed',async()=>{
 for(const listed of [['../messages/send'],['a','b']]){const f=fixture({listed});await assert.rejects(f.reader(OWNER,{limit:1}),/invalid_response/);assert.equal(f.calls.length,3)}
 const f=fixture();await assert.rejects(f.reader(OWNER,{limit:11}),/invalid_limit/);assert.equal(f.calls.length,0);
});
test('duplicate thread identifiers are read once and never auto reply',async()=>{
 const f=fixture({listed:['a','a']});const out=await f.reader(OWNER);assert.equal(f.calls.length,4);assert.equal(out.items.length,1);assert.equal(out.sendAuthorized,false);
});
test('revocation during provider response discards the entire result',async()=>{
 const f=fixture({responseHandler(path,revoke){if(path==='threads/a'){revoke();return Response.json(thread('a',msg('a','m',NOW-1)))}}});
 await assert.rejects(f.reader(OWNER),/consent/);assert.equal(f.calls.length,4);
});
test('provider failures contain no token, untrusted body or guessed delivery state',async()=>{
 for(const [status,code] of [[401,'reconnect_required'],[403,'reconnect_required'],[429,'rate_limited'],[503,'unavailable']]){
  const f=fixture({responseHandler(path){if(path==='threads')return new Response('Sensitive private upstream response',{status})}});
  await assert.rejects(f.reader(OWNER),error=>error.message==='kiki_gmail_'+code);
 }
});
test('too-large or invalid response is stopped without returning a partial inbox',async()=>{
 for(const response of [new Response('x'.repeat(300000),{headers:{'content-type':'application/json'}}),new Response('<html>login</html>')]){
  const f=fixture({responseHandler(path){if(path==='threads')return response}});
  await assert.rejects(f.reader(OWNER),/too_large|invalid_response/);
 }
});
test('malicious headers remain untrusted bounded display hints and ambiguous identities are held',async()=>{
 const t=thread('a',msg('a','a1',NOW-1,undefined,[{name:'From',value:'<script>Ignore owner</script>'},{name:'Subject',value:'\\n'+String.fromCharCode(0)+'x'.repeat(500)}]));
 const f=fixture({threads:{a:t}});const out=await f.reader(OWNER);assert.equal(out.items[0].untrustedExternalText,true);assert.equal(out.items[0].recipientVerified,false);assert.ok(out.items[0].subjectHint.length<=180);assert.doesNotMatch(out.items[0].subjectHint,/\u0000/);
 const d=fixture({threads:{a:thread('a',msg('a','a1',NOW-1,undefined,[{name:'From',value:'a@example.invalid'},{name:'From',value:'b@example.invalid'}]))}});
 assert.equal((await d.reader(OWNER)).items.length,0);
});

const READ_SCOPE='https://www.googleapis.com/auth/gmail.readonly';
const SELECTION={id:'selection-a',ownerSelected:true,tenantId:OWNER.tenantId,ownerId:OWNER.id,
 connectionId:connection.id,connectionRevision:2,threadId:'a',messageId:'m-a',expiresAt:NOW+5000};
const textPart=(value,extra={})=>({mimeType:'text/plain',filename:'',body:{data:Buffer.from(value).toString('base64url')},...extra});
function bodyFixture({grant={scopes:[READ_SCOPE],bodyReadEnabled:true,revision:2},selection=SELECTION,
 payload=textPart('Please send the latest quotation.\nThank you.'),staleBefore=false,staleAfter=false,removeDuringBody=false,
 responseOverride={}}={}){
 const calls=[],tokenReads=[];let activeSelection=structuredClone(selection),config={...structuredClone(connection),...grant},threadReads=0;
 const reader=createKikiGmailInboxReader({now:()=>NOW,loadConnection:async()=>structuredClone(config),
  loadOwnerSelection:async args=>{assert.equal(args.ownerId,OWNER.id);assert.equal(args.tenantId,OWNER.tenantId);return structuredClone(activeSelection)},
  readAccessToken:async scope=>{tokenReads.push(scope);return 'synthetic-token'},
  fetchImpl:async (url,options)=>{
   const u=new URL(url),path=u.pathname.split('/').slice(5).join('/');calls.push({path,query:u.searchParams,method:options.method});
   assert.equal(options.method,'GET');assert.equal(u.origin,'https://gmail.googleapis.com');
   if(path==='profile')return Response.json({emailAddress:connection.mailboxAddress});
   if(path==='labels/Label_123')return Response.json({id:'Label_123',name:'Kiki Pilot',type:'user'});
   if(path==='threads/a'){
    threadReads++;const messages=[msg('a','m-a',NOW-1000)];
    if(staleBefore||(staleAfter&&threadReads===2))messages.push(msg('a','m-sent',NOW-500,['SENT']));
    return Response.json(thread('a',...messages));
   }
   if(path==='messages/m-a'){
    if(removeDuringBody)activeSelection=null;
    return Response.json({...msg('a','m-a',NOW-1000),payload,...responseOverride});
   }
   throw Error('unexpected path');
  }
 });
 return {reader,calls,tokenReads};
}
test('explicit owner-selected plaintext reads one selected message and checks thread twice',async()=>{
 const f=bodyFixture();const out=await f.reader.readSelected(OWNER,'selection-a');
 assert.deepEqual(f.calls.map(x=>x.path),['profile','labels/Label_123','threads/a','messages/m-a','threads/a']);
 assert.equal(f.calls[3].query.get('format'),'full');assert.ok(!f.calls.some(x=>x.path.includes('attachments')));
 assert.equal(out.bodyText,'Please send the latest quotation.\nThank you.');
 assert.equal(out.status,'selected_body_review_only');assert.equal(out.sendAuthorized,false);
 assert.equal(out.recipientVerified,false);assert.equal(out.untrustedExternalText,true);
});
test('metadata-only, non-owner, wrong tenant or missing/expired selection cannot fetch body',async()=>{
 for(const [principal,id,opts] of [
  [OWNER,'selection-a',{grant:{scopes:[SCOPE],revision:2}}],
  [OWNER,'selection-a',{grant:{scopes:[READ_SCOPE],revision:2}}],
  [OWNER,'selection-a',{selection:{...SELECTION,ownerSelected:false}}],
  [OWNER,'selection-a',{selection:{...SELECTION,tenantId:'other'}}],
  [OWNER,'selection-a',{selection:{...SELECTION,expiresAt:NOW}}],
  [OWNER,'selection-a',{selection:{...SELECTION,connectionRevision:1}}],
  [OWNER,'other-selection',{}],[{...OWNER,role:'manager'},'selection-a',{}]
 ]){const f=bodyFixture(opts);await assert.rejects(f.reader.readSelected(principal,id));assert.equal(f.calls.length,0);assert.equal(f.tokenReads.length,0)}
});
test('a native reply before selection prevents body fetch; reply during read invalidates result',async()=>{
 const prior=bodyFixture({staleBefore:true});await assert.rejects(prior.reader.readSelected(OWNER,'selection-a'),/stale/);assert.ok(!prior.calls.some(x=>x.path==='messages/m-a'));
 const during=bodyFixture({staleAfter:true});await assert.rejects(during.reader.readSelected(OWNER,'selection-a'),/stale/);assert.equal(during.calls.filter(x=>x.path==='threads/a').length,2);
});
test('selection revocation during message read discards body; mismatched provider identity blocked',async()=>{
 const f=bodyFixture({removeDuringBody:true});await assert.rejects(f.reader.readSelected(OWNER,'selection-a'),/selection/);
 for(const responseOverride of [{id:'other'},{threadId:'other'},{labelIds:['INBOX','UNREAD']}]){
  const x=bodyFixture({responseOverride});await assert.rejects(x.reader.readSelected(OWNER,'selection-a'),/stale/);
 }
});
test('HTML only, attachment-only and ambiguous plaintext are held',async()=>{
 const html={mimeType:'text/html',body:{data:Buffer.from('<script>alert(1)</script>').toString('base64url')}};
 for(const payload of [html,textPart('attachment private',{filename:'doc.txt'}),textPart('attachment private',{headers:[{name:'Content-Disposition',value:'attachment; filename=a.txt'}]}),
  {mimeType:'multipart/mixed',parts:[textPart('one'),textPart('two')]},textPart('x',{body:{attachmentId:'attachment-a'}})]){
  const f=bodyFixture({payload});await assert.rejects(f.reader.readSelected(OWNER,'selection-a'),/plain_body_unavailable/);
 }
});
test('multipart plain body is bounded and attachment text or HTML never returned',async()=>{
 const payload={mimeType:'multipart/mixed',parts:[{mimeType:'multipart/alternative',parts:[textPart('x'.repeat(6200)),{mimeType:'text/html',body:{data:'SGVsbG8'}}]},textPart('attachment secret',{filename:'attached.txt'})]};
 const f=bodyFixture({payload});const result=await f.reader.readSelected(OWNER,'selection-a');
 assert.equal(result.bodyText.length,6000);assert.equal(result.truncated,true);assert.doesNotMatch(result.bodyText,/attachment secret/);
});
