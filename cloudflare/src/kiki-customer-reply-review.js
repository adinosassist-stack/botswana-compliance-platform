/**
 * Private quote-reply review, deliberately unmounted. The host must resolve the
 * authenticated owner, short-lived selection, authoritative customer consent,
 * verified channel evidence, issued quote, PDF bytes and owner UI approval.
 * Nothing here grants dispatch authority or calls a messaging provider.
 */
const ID=/^[A-Za-z0-9_.:-]{1,128}$/;
const EMAIL=/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const PHONE=/^\+[1-9][0-9]{7,14}$/;
const SHA=/^[a-f0-9]{64}$/;
const PROVIDER_MESSAGE=/^[A-Za-z0-9_.:=+/-]{1,256}$/;
const RFC_MESSAGE=/^<[A-Za-z0-9.!#$%&'*+/=?^_~-]+@[A-Za-z0-9.-]+>$/;
const QUOTE=/^[A-Za-z0-9_-]{1,40}$/;
const MAX_PDF=20*1024*1024, REVIEW_TTL=15*60*1000, WHATSAPP_WINDOW=24*60*60*1000;
const fail=code=>{throw Error(code)};
const id=x=>typeof x==='string'&&ID.test(x);
const version=x=>Number.isSafeInteger(x)&&x>0;
const at=x=>Number.isSafeInteger(x)&&x>0;
const current=(expiry,now)=>at(expiry)&&expiry>now;
const mail=x=>{if(typeof x!=='string'||x.length>254||!EMAIL.test(x))return null;const at=x.lastIndexOf('@');return x.slice(0,at)+'@'+x.slice(at+1).toLowerCase()};
const phone=x=>typeof x==='string'&&PHONE.test(x)?x:null;
const tenant=(row,scope)=>row?.tenantId===scope.tenantId;
const text=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=4000&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(x);
const subject=x=>text(x)&&x.length<=180&&!/[\r\n\t]/.test(x);
async function sha(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('')}
async function digest(value){return sha(new TextEncoder().encode(JSON.stringify(value)))}
function scopedOwner(principal){
 if(principal?.role!=='owner'||!id(principal.id)||!id(principal.tenantId))fail('kiki_reply_owner_required');
 return Object.freeze({tenantId:principal.tenantId,ownerId:principal.id});
}
function validated(e,scope,selectionId,now){
 const {selection:s,connection:c,contact,thread,quote,pdf,draft}=e||{};
 if(!tenant(s,scope)||s.id!==selectionId||s.ownerId!==scope.ownerId||s.ownerSelected!==true||
    !current(s.expiresAt,now)||!id(s.connectionId)||!version(s.connectionRevision)||!id(s.threadId)||(typeof s.latestMessageId!=='string'||!PROVIDER_MESSAGE.test(s.latestMessageId))||
    !id(s.quotationId)||!version(s.quotationRevision)||!id(s.draftId)||!version(s.draftRevision))
   fail('kiki_reply_selection_required');
 if(!tenant(c,scope)||c.ownerId!==scope.ownerId||c.id!==s.connectionId||c.revision!==s.connectionRevision||
    c.enabled!==true||!id(c.providerAccountId)||c.pilot!=='lovely-tombstones'||c.isolatedTestAccount!==true||!current(c.expiresAt,now)||
    !['gmail','whatsapp'].includes(c.channel))fail('kiki_reply_connection_required');
 const normalize=c.channel==='gmail'?mail:phone;
 const from=normalize(c.senderAddress),to=normalize(contact?.address);
 if(!from||!to||from===to||!tenant(contact,scope)||contact.channel!==c.channel||contact.active!==true||
    contact.customerActive!==true||contact.consentStatus!=='opted_in'||typeof contact.contactHash!=='string'||!SHA.test(contact.contactHash)||!version(contact.consentRevision)||!id(contact.id)||!id(contact.customerId))
   fail('kiki_reply_contact_consent_required');
 // Provider header/hint alone is never treated as verified customer identity.
 if(!tenant(thread,scope)||thread.connectionId!==c.id||thread.channel!==c.channel||thread.id!==s.threadId||
    thread.latestMessageId!==s.latestMessageId||!version(thread.revision)||thread.latestDirection!=='inbound'||
    thread.needsReply!==true||thread.customerBindingVerified!==true||thread.customerId!==contact.customerId||
    normalize(thread.verifiedInboundAddress)!==to||!at(thread.latestAt)||thread.latestAt>now)
   fail('kiki_reply_thread_stale_or_unverified');
 if(c.channel==='gmail'&&(typeof thread.rfcMessageId!=='string'||thread.rfcMessageId.length>254||!RFC_MESSAGE.test(thread.rfcMessageId)||!Array.isArray(thread.rfcReferences)||thread.rfcReferences.length>10||thread.rfcReferences.some(x=>typeof x!=='string'||x.length>254||!RFC_MESSAGE.test(x))))fail('kiki_reply_gmail_thread_headers_required');
 if(c.channel==='whatsapp'&&(thread.signedInboundVerified!==true||thread.freeformReplyAllowed!==true||now-thread.latestAt>=WHATSAPP_WINDOW))
   fail('kiki_reply_whatsapp_window_closed');
 if(!tenant(quote,scope)||quote.id!==s.quotationId||quote.revision!==s.quotationRevision||
    quote.customerId!==contact.customerId||quote.status!=='issued'||typeof quote.reference!=='string'||!QUOTE.test(quote.reference)||
    !at(quote.issuedAt)||quote.issuedAt>now||!current(quote.expiresAt,now))fail('kiki_reply_quote_unavailable');
 if(!tenant(pdf,scope)||!id(pdf.id)||!version(pdf.revision)||pdf.customerId!==contact.customerId||
    pdf.quotationId!==quote.id||pdf.quotationRevision!==quote.revision||pdf.status!=='private-ready'||
    pdf.mimeType!=='application/pdf'||typeof pdf.sha256!=='string'||!SHA.test(pdf.sha256)||
    !version(pdf.byteLength)||pdf.byteLength>MAX_PDF)fail('kiki_reply_pdf_unavailable');
 if(!tenant(draft,scope)||draft.ownerId!==scope.ownerId||draft.id!==s.draftId||draft.revision!==s.draftRevision||
    draft.channel!==c.channel||!text(draft.body)||normalize(draft.recipient)!==to||
    (c.channel==='gmail'?(!subject(draft.subject)||draft.subject!==thread.replySubject):draft.subject!==null))fail('kiki_reply_draft_unavailable');
 const expiresAt=Math.min(s.expiresAt,c.expiresAt,quote.expiresAt,c.channel==='whatsapp'?thread.latestAt+WHATSAPP_WINDOW:Number.MAX_SAFE_INTEGER);
 const review={schema:1,tenantId:scope.tenantId,ownerId:scope.ownerId,selectionId,expiresAt,selectionExpiresAt:s.expiresAt,connectionExpiresAt:c.expiresAt,quotationExpiresAt:quote.expiresAt,quotationIssuedAt:quote.issuedAt,
  channel:c.channel,connectionId:c.id,connectionRevision:c.revision,providerAccountId:c.providerAccountId,sender:from,recipient:to,
  contactId:contact.id,contactHash:contact.contactHash,customerId:contact.customerId,consentRevision:contact.consentRevision,
  threadId:thread.id,messageId:thread.latestMessageId,threadRevision:thread.revision,inboundAt:thread.latestAt,rfcMessageId:c.channel==='gmail'?thread.rfcMessageId:null,rfcReferences:c.channel==='gmail'?[...thread.rfcReferences]:[],
  quotationId:quote.id,quotationRevision:quote.revision,quotationReference:quote.reference,
  pdfId:pdf.id,pdfRevision:pdf.revision,pdfSha256:pdf.sha256,pdfByteLength:pdf.byteLength,
  attachmentName:quote.reference+'.pdf',draftId:draft.id,draftRevision:draft.revision,
  subject:draft.subject,body:draft.body};
 return review;
}
export function createKikiCustomerReplyReview({loadCurrentEvidence,loadPrivatePdf,loadOwnerApproval,now=Date.now}={}){
 if([loadCurrentEvidence,loadPrivatePdf,loadOwnerApproval,now].some(x=>typeof x!=='function'))fail('kiki_reply_configuration_required');
 async function extract(scope,selectionId){
  if(!id(selectionId))fail('kiki_reply_selection_required');
  const read=async()=>validated(await loadCurrentEvidence({...scope,selectionId}),scope,selectionId,now());
  const review=await read(),reviewDigest=await digest(review);
  const supplied=await loadPrivatePdf({...scope,pdfId:review.pdfId,pdfRevision:review.pdfRevision,quotationId:review.quotationId,
    quotationRevision:review.quotationRevision});
  const bytes=supplied instanceof Uint8Array?supplied.slice():null;
  if(!(bytes instanceof Uint8Array)||bytes.byteLength!==review.pdfByteLength||bytes.byteLength>MAX_PDF||
     bytes.length<5||String.fromCharCode(...bytes.subarray(0,5))!=='%PDF-'||await sha(bytes)!==review.pdfSha256)
   fail('kiki_reply_pdf_changed');
  if(await digest(await read())!==reviewDigest)fail('kiki_reply_review_changed');
  return {review,reviewDigest,pdfBytes:bytes.slice()};
 }
 async function approvedExtract(principal,selectionId,approvalId){
   const scope=scopedOwner(principal);if(!id(selectionId)||!id(approvalId))fail('kiki_reply_approval_required');
   const readApproval=async()=>{
    const a=await loadOwnerApproval({...scope,selectionId,approvalId});
    const time=now();
    if(!tenant(a,scope)||a.id!==approvalId||a.ownerId!==scope.ownerId||a.selectionId!==selectionId||
       a.origin!=='owner_ui'||a.status!=='approved'||(typeof a.reviewDigest!=='string'||!SHA.test(a.reviewDigest))||
       !at(a.approvedAt)||a.approvedAt>time||!current(a.expiresAt,time)||a.expiresAt-a.approvedAt>REVIEW_TTL)fail('kiki_reply_approval_required');
    return JSON.stringify([a.id,a.reviewDigest,a.approvedAt,a.expiresAt]);
   };
   const approval=await readApproval(),out=await extract(scope,selectionId);
   if(JSON.parse(approval)[1]!==out.reviewDigest||await readApproval()!==approval||!current(out.review.expiresAt,now()))fail('kiki_reply_approval_stale');
   return out;
 }
 return {
  async prepare(principal,selectionId){
   const {review,reviewDigest}=await extract(scopedOwner(principal),selectionId);
   return {state:'review_only',reviewDigest,preview:{channel:review.channel,sender:review.sender,recipient:review.recipient,
     subject:review.subject,body:review.body,quotationReference:review.quotationReference,attachmentName:review.attachmentName,
     attachmentSha256:review.pdfSha256},sendAuthorized:false};
  },
  async recheckApproved(principal,selectionId,approvalId){
   const {review,reviewDigest}=await approvedExtract(principal,selectionId,approvalId);
   // The future durable claim must atomically recheck this digest, approval and consent;
   // this method cannot claim, queue, send, retry or mark delivered.
   return {state:'approved_review_current',reviewDigest,claimBinding:{connectionId:review.connectionId,connectionRevision:review.connectionRevision,channel:review.channel,providerAccountId:review.providerAccountId,contactId:review.contactId,contactHash:review.contactHash,customerId:review.customerId,threadId:review.threadId,messageId:review.messageId,expiresAt:review.expiresAt},sendAuthorized:false};
  },
  // Host-only; the transport runs no network call until the durable start CAS. Never expose bytes or raw review via a client route.
  async getPrivateTransportEnvelope(principal,selectionId,approvalId){
   const out=await approvedExtract(principal,selectionId,approvalId);
   return {...out,state:'approved_review_current',sendAuthorized:false};
  }
 };
}
