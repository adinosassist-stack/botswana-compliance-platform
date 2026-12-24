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
