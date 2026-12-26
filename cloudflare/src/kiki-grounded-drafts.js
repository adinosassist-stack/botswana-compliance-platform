import {createKikiCustomerReplyReview} from './kiki-customer-reply-review.js';
import {projectInvoiceLifecycle} from '../../server/essentials-invoice-lifecycle.mjs';
// Unmounted, private owner review only. No LLM, inbound-body instruction,
// external send, financial mutation, or fabricated payment/banking information.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(x),ref=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,40}$/.test(x);
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),version=x=>Number.isSafeInteger(x)&&x>0;
const expiry=(x,now)=>version(x)&&x>now;
const lang=x=>['en','tn'].includes(x);
const enc=new TextEncoder();
const digest=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify(v)))),b=>b.toString(16).padStart(2,'0')).join('');
const cash=n=>'P'+(n/100).toFixed(2);
const scope=(p)=>{if(p?.role!=='owner'||!id(p.id)||!id(p.tenantId))throw Error('kiki_draft_owner_required');return {tenantId:p.tenantId,ownerId:p.id}};
const tenant=(x,s)=>x?.tenantId===s.tenantId;
const exactAddress=(channel,x)=>typeof x==='string'&&x.length<=254&&(channel==='gmail'?/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(x):/^\+[1-9][0-9]{7,14}$/.test(x));
const fail=x=>{throw Error(x)};
function quoteBody(reference,language,purpose){
 if(language==='tn')return purpose==='share_quote'?
 `Dumelang. Re romela quotation ${reference} gore lo e sekaseke. Fa lo na le dipotso, lo ka ikgolaganya le rona. Re a leboga.`:
 `Dumelang. Re latela quotation ${reference}. Fa lo na le dipotso kgotsa lo batla go buisana ka dikgato tse di latelang, lo ka ikgolaganya le rona. Re a leboga.`;
 return purpose==='share_quote'?`Hello, please review quotation ${reference}. Let us know if you have any questions. Thank you.`:
 `Hello, we are following up on quotation ${reference}. Please let us know if you have any questions or would like to discuss the next steps. Thank you.`;
}
function paymentBody(reference,amount,language){
 if(language==='tn')return `Dumelang. Go ya ka direkoto tsa rona, invoice ${reference} e santse e na le madi a a saletseng a ${cash(amount)}. Fa lo setse lo duetse, tsweetswee re romeleleng payment reference. Re a leboga.`;
 return `Hello, a friendly reminder that invoice ${reference} has an outstanding balance of ${cash(amount)} according to our records. If you have already paid, please send us your payment reference. Thank you.`;
}
export function createKikiGroundedDrafts({loadQuoteEvidence,loadPrivatePdf,loadPaymentEvidence,verifyOwner,now=Date.now,businessClock,privatePilotEnabled=false}={}){
 if([loadQuoteEvidence,loadPrivatePdf,loadPaymentEvidence,verifyOwner,businessClock].some(x=>typeof x!=='function'))fail('kiki_draft_configuration_required');
 async function owner(p){if(privatePilotEnabled!==true)fail('kiki_draft_disabled');const s=scope(p);if(await verifyOwner(p)!==true)fail('kiki_draft_owner_required');return s;}
 function selectionLanguage(s,language,purpose){
  // Owner's short-lived host selection binds exact purpose and language.
  if(!lang(language)||s?.language!==language||s?.purpose!==purpose)fail('kiki_draft_selection_changed');
 }
 return {
 async quotation(principal,selectionId,{language='en',purpose='share_quote'}={}){
  const s=await owner(principal);
  if(!id(selectionId)||!['share_quote','quote_followup'].includes(purpose)||!lang(language))fail('kiki_draft_selection_required');
  // Existing exact quotation reply-review validates contact/tenant, latest inbound,
  // current selection, exact PDF bytes, and source recheck. No approval writer.
  const load=async ctx=>{
   const e=structuredClone(await loadQuoteEvidence(ctx));
   selectionLanguage(e?.selection,language,purpose);
   if(!ref(e?.quote?.reference)||e?.thread?.nativeReplyChecked!==true)fail('kiki_draft_thread_unverified');
   return {...e,draft:{tenantId:s.tenantId,ownerId:s.ownerId,id:e.selection.draftId,revision:e.selection.draftRevision,channel:e.connection?.channel,
    recipient:e.contact?.address,subject:e.connection?.channel==='gmail'?e.thread?.replySubject:null,body:quoteBody(e.quote.reference,language,purpose)}};
  };
  const review=createKikiCustomerReplyReview({loadCurrentEvidence:load,loadPrivatePdf,loadOwnerApproval:async()=>null,now});
  const prepared=await review.prepare(principal,selectionId);
  await owner(principal);
  return {...prepared,language,purpose,approvalRequired:true,persisted:false,sendAuthorized:false};
 },
 async payment(principal,selectionId,{language='en'}={}){
  const s=await owner(principal);
  if(!id(selectionId)||!lang(language))fail('kiki_draft_selection_required');
  const read=async()=>{
   const e=structuredClone(await loadPaymentEvidence({...s,selectionId})),t=now(),sel=e?.selection,contact=e?.contact,i=e?.invoice;
   selectionLanguage(sel,language,'payment_reminder');
   if(!tenant(sel,s)||sel.id!==selectionId||sel.ownerId!==s.ownerId||sel.ownerSelected!==true||!expiry(sel.expiresAt,t)||!id(sel.invoiceId)||!id(sel.contactId)||
      !['gmail','whatsapp'].includes(sel.channel)||!tenant(contact,s)||contact.id!==sel.contactId||contact.channel!==sel.channel||contact.active!==true||contact.customerActive!==true||
      contact.consentStatus!=='opted_in'||!sha(contact.contactHash)||!version(contact.consentRevision)||!id(contact.customerId)||!exactAddress(sel.channel,contact.address)||
      !tenant(i,s)||i.id!==sel.invoiceId||i.customerId!==contact.customerId||!ref(i.reference)||i.canonicalAllocatedBalance!==true)fail('kiki_draft_payment_evidence_required');
   // Canonical invoice lifecycle rejects overallocations, void/draft/uncertain data.
   const life=projectInvoiceLifecycle({tenantId:s.tenantId,invoice:i,asOf:businessClock(new Date(t)).date});
   if(!life.reminderEligible||!life.overdue||life.outstandingMinor<=0)fail('kiki_draft_payment_no_overdue_balance');
   const body=paymentBody(i.reference,life.outstandingMinor,language);
   const binding={tenantId:s.tenantId,ownerId:s.ownerId,selectionId,expiresAt:sel.expiresAt,language,purpose:'payment_reminder',channel:sel.channel,contactId:contact.id,contactHash:contact.contactHash,consentRevision:contact.consentRevision,customerId:contact.customerId,invoiceId:i.id,invoiceReference:i.reference,dueDate:i.dueDate,totalMinor:life.totalMinor,allocatedMinor:life.allocatedMinor,outstandingMinor:life.outstandingMinor,recipient:contact.address,subject:sel.channel==='gmail'?'Invoice '+i.reference+' payment reminder':null,body};
   return {binding,digest:await digest(binding)};
  };
  const first=await read(),fresh=await read();
  if(first.digest!==fresh.digest)fail('kiki_draft_payment_changed');
  await owner(principal);
  // Payment-only delivery is NOT wired to the quote attachment transport.
  return {state:'private_draft_only',language,purpose:'payment_reminder',reviewDigest:fresh.digest,preview:{channel:fresh.binding.channel,recipient:fresh.binding.recipient,subject:fresh.binding.subject,body:fresh.binding.body,invoiceReference:fresh.binding.invoiceReference,outstandingMinor:fresh.binding.outstandingMinor},approvalRequired:true,persisted:false,sendAuthorized:false};
 }
 };
}
