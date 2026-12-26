import test from 'node:test';
import assert from 'node:assert/strict';
import {createKikiPrivateProviderTransport} from '../cloudflare/src/kiki-private-provider-transport.js';
const NOW=1000000000000,OWNER={id:'owner-a',tenantId:'tenant-a',role:'owner'},PDF=new TextEncoder().encode('%PDF-1.7\nsynthetic only');
const hash=async bytes=>Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');
const PDF_HASH=await hash(PDF);
async function fixture(channel='gmail',options={}){
 const wa=channel==='whatsapp',review={tenantId:OWNER.tenantId,ownerId:OWNER.id,selectionId:'select',expiresAt:NOW+100000,
 channel,providerAccountId:wa?'12345678901':'gmail-account',connectionId:'conn',connectionRevision:3,
 sender:wa?'+26771000001':'pilot@example.invalid',recipient:wa?'+26771000002':'customer@example.invalid',
 threadId:'thread',messageId:wa?'wamid.Abc==':'message',inboundAt:NOW-1000,
 rfcMessageId:wa?null:'<original@example.invalid>',rfcReferences:wa?[]:['<old@example.invalid>'],
 subject:wa?null:'Re: Quotation – Botswana',body:'Dumelang, please find the quotation attached.',
 attachmentName:'QT-1.pdf',pdfSha256:PDF_HASH,pdfByteLength:PDF.byteLength,...options.review};
 const digest=await hash(new TextEncoder().encode(JSON.stringify(review))),calls=[],outcomes=[],media=[];
 let started=false,loadCount=0,credentialCount=0;
 const api=createKikiPrivateProviderTransport({privatePilotEnabled:options.enabled??true,now:()=>NOW,graphVersion:'v27.0',
  loadPrivateTransportEnvelope:async()=>{loadCount++;if(options.staleAt===loadCount)throw Error('stale thread');return {state:'approved_review_current',reviewDigest:digest,review:structuredClone(review),pdfBytes:options.pdf??PDF,sendAuthorized:false}},
  loadPrivateCredential:async()=>{credentialCount++;return {tenantId:OWNER.tenantId,ownerId:OWNER.id,connectionId:'conn',connectionRevision:3,
   channel,providerAccountId:review.providerAccountId,verifiedSenderAddress:review.sender,isolatedTestAccount:true,sendEnabled:true,
   scopes:[wa?'whatsapp_business_messaging':'https://www.googleapis.com/auth/gmail.send'],expiresAt:NOW+100000,token:'synthetic',...options.credential}},
  ledger:{async beginTransport(p,args){if(started||options.hold)return {state:'held_or_already_started',sendAuthorized:false};started=true;return {state:'private_transport_started',claimId:args.claimId,reviewDigest:args.reviewDigest,sendAuthorized:false}},async recordOutcome(p,args){outcomes.push(args.result);if(options.settlementFailure)throw Error('storage offline');return {state:args.result.kind==='accepted'?'provider_accepted':args.result.kind,deliveryConfirmed:false,sendAuthorized:false}}},
  recordMediaUpload:async x=>{media.push(x);return options.mediaReceipt??true},
  fetchImpl:async (url,req)=>{assert.equal(req.redirect,'error');assert.equal(req.method,'POST');assert.equal(req.headers.authorization,'Bearer synthetic');calls.push({url,req});if(options.networkFailureAt===calls.length)throw Error('network');if(options.response)return options.response(url,req);if(url.endsWith('/media'))return Response.json({id:'123456789012'});if(wa)return Response.json({messaging_product:'whatsapp',messages:[{id:'wamid.outbound=='}]});return Response.json({id:'sent-id',threadId:'thread'})}
 });
 return {api,args:{selectionId:'select',approvalId:'approval',claimId:'claim',reviewDigest:digest},calls,outcomes,media,loadCount:()=>loadCount,credentialCount:()=>credentialCount};
}
test('Gmail exact MIME reply attaches verified PDF, one recipient, no Bcc, correct thread; second call held',async()=>{
 const f=await fixture();const first=await f.api(OWNER,f.args);assert.equal(first.state,'provider_accepted');assert.equal(first.deliveryConfirmed,false);
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
 const payload=JSON.parse(f.calls[0].req.body),mime=Buffer.from(payload.raw,'base64url').toString('utf8');
 assert.equal(payload.threadId,'thread');assert.match(mime,/To: customer@example.invalid\r\n/);assert.match(mime,/From: pilot@example.invalid\r\n/);
 assert.match(mime,/In-Reply-To: <original@example.invalid>/);assert.match(mime,/References: <old@example.invalid>\r\n <original@example.invalid>/);
 assert.doesNotMatch(mime,/\r\n(?:Cc|Bcc):/i);assert.match(mime,/filename="QT-1.pdf"/);assert.ok(mime.includes(Buffer.from(PDF).toString('base64')));
 assert.ok(mime.includes(Buffer.from('Dumelang, please find the quotation attached.').toString('base64')));assert.match(mime,/Subject: =\?UTF-8\?B\?/);
 assert.equal((await f.api(OWNER,f.args)).state,'held_or_already_started');assert.equal(f.calls.length,1);
});
test('WhatsApp uploads only to approved phone account and sends one private document message with exact caption',async()=>{
 const f=await fixture('whatsapp');const out=await f.api(OWNER,f.args);assert.equal(out.state,'provider_accepted');assert.equal(out.mediaCleanupRequired,true);
 assert.equal(f.calls.length,2);assert.equal(f.calls[0].url,'https://graph.facebook.com/v27.0/12345678901/media');
 const form=f.calls[0].req.body;assert.equal(form.get('messaging_product'),'whatsapp');assert.equal(form.get('file').type,'application/pdf');assert.deepEqual(new Uint8Array(await form.get('file').arrayBuffer()),PDF);
 assert.equal(f.media.length,1);assert.equal(f.media[0].mediaId,'123456789012');
 const body=JSON.parse(f.calls[1].req.body);assert.equal(f.calls[1].url,'https://graph.facebook.com/v27.0/12345678901/messages');
 assert.deepEqual(body,{messaging_product:'whatsapp',recipient_type:'individual',to:'26771000002',type:'document',context:{message_id:'wamid.Abc=='},document:{id:'123456789012',filename:'QT-1.pdf',caption:'Dumelang, please find the quotation attached.'}});
 assert.equal((await f.api(OWNER,f.args)).state,'held_or_already_started');assert.equal(f.calls.length,2);
});
test('disabled pilot, held claim, wrong sender or broad grant, modified PDF, unsafe header cause no provider calls',async()=>{
 for(const opts of [{enabled:false},{hold:true},{credential:{isolatedTestAccount:false}},{credential:{verifiedSenderAddress:'other@example.invalid'}},{credential:{scopes:['https://mail.google.com/']}},{pdf:new TextEncoder().encode('%PDF-other')},{review:{rfcMessageId:'<valid@example.invalid>\r\nBcc: x@y.invalid'}}]){
  const f=await fixture('gmail',opts);try{await f.api(OWNER,f.args)}catch{}assert.equal(f.calls.length,0);
 }
});
test('native reply before provider start and during WhatsApp upload stops sending',async()=>{
 const gmail=await fixture('gmail',{staleAt:2});await gmail.api(OWNER,gmail.args);assert.equal(gmail.calls.length,0);assert.equal(gmail.outcomes[0].kind,'definitive_rejected');
 const wa=await fixture('whatsapp',{staleAt:3});const r=await wa.api(OWNER,wa.args);assert.equal(wa.calls.length,1);assert.equal(r.mediaCleanupRequired,true);assert.equal(r.state,'unknown');
});
test('media persistence failure, provider timeout, mismatched Gmail thread and settlement failure never auto-retry',async()=>{
 const wa=await fixture('whatsapp',{mediaReceipt:false});assert.equal((await wa.api(OWNER,wa.args)).state,'unknown');assert.equal(wa.calls.length,1);
 for(const opts of [{networkFailureAt:1},{response:()=>Response.json({id:'sent-id',threadId:'wrong'})},{settlementFailure:true}]){
  const f=await fixture('gmail',opts);assert.equal((await f.api(OWNER,f.args)).state,'unknown');assert.equal(f.calls.length,1);
  await f.api(OWNER,f.args);assert.equal(f.calls.length,1);
 }
});
test('WhatsApp caption, customer window and provider account are bounded and no public URL is ever generated',async()=>{
 for(const review of [{body:'x'.repeat(1025)},{inboundAt:NOW-86400000},{providerAccountId:'../send'},{recipient:'+26771000001'}]){
  const f=await fixture('whatsapp',{review});await assert.rejects(f.api(OWNER,f.args));assert.equal(f.calls.length,0)
 }
});
