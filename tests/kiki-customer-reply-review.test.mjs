import test from 'node:test';
import assert from 'node:assert/strict';
import {createKikiCustomerReplyReview} from '../cloudflare/src/kiki-customer-reply-review.js';
const NOW=1000000000000, OWNER={id:'owner-a',tenantId:'tenant-a',role:'owner'}, tenantId=OWNER.tenantId,ownerId=OWNER.id;
const BYTES=new TextEncoder().encode('%PDF-1.7\nSynthetic review-only file.');
const HASH=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',BYTES)),x=>x.toString(16).padStart(2,'0')).join('');
function evidence(channel='gmail'){
 const wa=channel==='whatsapp',sender=wa?'+26771000001':'pilot@example.invalid',recipient=wa?'+26771000002':'customer@example.invalid';
 return {
  selection:{tenantId,ownerId,id:'sel',ownerSelected:true,expiresAt:NOW+600000,connectionId:'conn',connectionRevision:2,threadId:'thread',latestMessageId:'msg',quotationId:'q',quotationRevision:3,draftId:'draft',draftRevision:4},
  connection:{tenantId,ownerId,id:'conn',revision:2,providerAccountId:'isolated-provider',enabled:true,pilot:'lovely-tombstones',isolatedTestAccount:true,expiresAt:NOW+600000,channel,senderAddress:sender},
  contact:{tenantId,id:'contact',customerId:'cust',channel,address:recipient,active:true,customerActive:true,consentStatus:'opted_in',contactHash:'c'.repeat(64),consentRevision:1},
  thread:{tenantId,connectionId:'conn',channel,id:'thread',revision:2,latestMessageId:'msg',latestDirection:'inbound',needsReply:true,customerBindingVerified:true,customerId:'cust',verifiedInboundAddress:recipient,latestAt:NOW-60000,signedInboundVerified:wa,freeformReplyAllowed:wa,replySubject:wa?null:'Re: Your quotation',rfcMessageId:wa?null:'<original@example.invalid>',rfcReferences:wa?[]:['<earlier@example.invalid>']},
  quote:{tenantId,id:'q',customerId:'cust',revision:3,status:'issued',reference:'QT-2027',issuedAt:NOW-60000,expiresAt:NOW+600000},
  pdf:{tenantId,id:'pdf',revision:1,customerId:'cust',quotationId:'q',quotationRevision:3,status:'private-ready',mimeType:'application/pdf',sha256:HASH,byteLength:BYTES.byteLength},
  draft:{tenantId,ownerId,id:'draft',revision:4,channel,recipient,subject:wa?null:'Re: Your quotation',body:'Hello, please find QT-2027 attached.'}
 }
}
function fixture(channel='gmail'){
 let data=evidence(channel),approval=null,actualBytes=BYTES,afterPdf=null,t=NOW,reads=0,loads=0;
 const api=createKikiCustomerReplyReview({now:()=>t,loadCurrentEvidence:async scope=>{reads++;assert.equal(scope.tenantId,tenantId);assert.equal(scope.ownerId,ownerId);return structuredClone(data)},
  loadPrivatePdf:async scope=>{loads++;assert.deepEqual(scope,{tenantId,ownerId,pdfId:'pdf',pdfRevision:1,quotationId:'q',quotationRevision:3});if(afterPdf)afterPdf(data);return actualBytes},
  loadOwnerApproval:async()=>structuredClone(approval)});
 return {api,data,setBytes:x=>actualBytes=x,onPdf:f=>afterPdf=f,tick:x=>t=x,reads:()=>reads,loads:()=>loads,
  approve(digest,patch={}){approval={tenantId,ownerId,id:'approval',selectionId:'sel',origin:'owner_ui',status:'approved',reviewDigest:digest,approvedAt:NOW,expiresAt:NOW+300000,...patch}}};
}
for(const channel of ['gmail','whatsapp'])test(channel+' exact review and approval recheck cannot send',async()=>{
 const f=fixture(channel),review=await f.api.prepare(OWNER,'sel');
 assert.equal(review.state,'review_only');assert.equal(review.sendAuthorized,false);assert.equal(review.preview.recipient,f.data.contact.address);
 assert.equal(review.preview.attachmentSha256,HASH);assert.equal(review.preview.attachmentName,'QT-2027.pdf');
 f.approve(review.reviewDigest);const verified=await f.api.recheckApproved(OWNER,'sel','approval');assert.equal(verified.state,'approved_review_current');assert.equal(verified.reviewDigest,review.reviewDigest);assert.equal(verified.claimBinding.messageId,'msg');assert.equal(verified.claimBinding.contactHash,'c'.repeat(64));assert.equal(verified.sendAuthorized,false);
 assert.equal(f.loads(),2);
});
test('unknown, opt-out, cross-tenant and unverified identity are held before PDF access',async()=>{
 for(const fn of [e=>e.contact.consentStatus='unknown',e=>e.contact.consentStatus='opted_out',e=>e.contact.tenantId='other',
  e=>e.thread.customerBindingVerified=false,e=>e.thread.verifiedInboundAddress='different@example.invalid',
  e=>e.connection.isolatedTestAccount=false,e=>e.selection.ownerSelected=false,e=>e.quote.status='draft',
  e=>e.quote.customerId='another',e=>e.pdf.quotationRevision=2,e=>e.draft.recipient='wrong@example.invalid',
  e=>e.draft.subject='Re: different thread']){
  const f=fixture();fn(f.data);await assert.rejects(f.api.prepare(OWNER,'sel'));assert.equal(f.loads(),0);
 }
});
test('scope is owner-only and draft is selected server-side',async()=>{
 const f=fixture();await assert.rejects(f.api.prepare({...OWNER,role:'manager'},'sel'),/owner_required/);assert.equal(f.reads(),0);
 await assert.rejects(f.api.prepare(OWNER,'other'),/selection_required/);assert.equal(f.loads(),0);
});
test('changing exact quote, draft, consent revision or PDF after review invalidates approval',async()=>{
 for(const fn of [e=>{e.draft.body='Different text'},e=>{e.contact.consentRevision++},e=>{e.thread.revision++},
  e=>{e.pdf.sha256='a'.repeat(64)},e=>{e.connection.revision++;e.selection.connectionRevision++},e=>{e.selection.expiresAt+=1000}]){
  const f=fixture();const review=await f.api.prepare(OWNER,'sel');f.approve(review.reviewDigest);fn(f.data);
  await assert.rejects(f.api.recheckApproved(OWNER,'sel','approval'),/stale|pdf_changed/);
 }
});
test('approval must originate in owner UI, be current and bound to exact digest',async()=>{
 for(const patch of [{origin:'model'},{ownerId:'other'},{status:'cancelled'},{expiresAt:NOW},{reviewDigest:'b'.repeat(64)},{expiresAt:NOW+16*60000}]){
  const f=fixture();const review=await f.api.prepare(OWNER,'sel');f.approve(review.reviewDigest,patch);
  await assert.rejects(f.api.recheckApproved(OWNER,'sel','approval'),/approval/);
 }
});
test('PDF content integrity and a simultaneous native reply are rechecked',async()=>{
 const tampered=fixture();const bytes=BYTES.slice();bytes[bytes.length-1]^=1;tampered.setBytes(bytes);
 await assert.rejects(tampered.api.prepare(OWNER,'sel'),/pdf_changed/);
 const replied=fixture();replied.onPdf(e=>{e.thread.latestDirection='outbound';e.thread.needsReply=false});
 await assert.rejects(replied.api.prepare(OWNER,'sel'),/thread_stale/);
});
test('WhatsApp test-only, verified inbound and open freeform window are required',async()=>{
 for(const fn of [e=>e.connection.isolatedTestAccount=false,e=>e.thread.signedInboundVerified=false,e=>e.thread.freeformReplyAllowed=false,e=>e.thread.latestAt=NOW-86400000]){
  const f=fixture('whatsapp');fn(f.data);await assert.rejects(f.api.prepare(OWNER,'sel'));assert.equal(f.loads(),0);
 }
});
test('native reply after owner approval suppresses reuse; expired approval fails',async()=>{
 const f=fixture('whatsapp');const a=await f.api.prepare(OWNER,'sel');f.approve(a.reviewDigest);f.data.thread.latestDirection='outbound';
 await assert.rejects(f.api.recheckApproved(OWNER,'sel','approval'),/stale/);
 const expired=fixture();const b=await expired.api.prepare(OWNER,'sel');expired.approve(b.reviewDigest);expired.tick(NOW+300000);
 await assert.rejects(expired.api.recheckApproved(OWNER,'sel','approval'),/approval/);
});
test('approval withdrawn while loading the private PDF is rejected before any send claim',async()=>{
 const f=fixture();const a=await f.api.prepare(OWNER,'sel');f.approve(a.reviewDigest);
 f.onPdf(()=>f.approve(a.reviewDigest,{status:'cancelled'}));
 await assert.rejects(f.api.recheckApproved(OWNER,'sel','approval'),/approval/);
});
