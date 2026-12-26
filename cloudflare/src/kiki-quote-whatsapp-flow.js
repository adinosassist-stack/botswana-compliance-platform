import {validateQuotationCustomPage} from '../../public/js/quotation-customizable-page-model.mjs';
// Unmounted private workflow: prepare/save editable quote elsewhere, review
// issuance separately, then review exact issued PDF/recipient/caption and
// irreversible dispatch. No automatic issuance/send or remote default.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,90}$/.test(x);
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const ver=x=>Number.isSafeInteger(x)&&x>0;
const hash=async x=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(x)))),b=>b.toString(16).padStart(2,'0')).join('');
const fail=x=>{throw Error(x)};
const safe=(state,extra={})=>({state,...extra,sendAuthorized:false,deliveryConfirmed:false});
export function createKikiQuoteWhatsAppFlow({verifyOwner,loadIssueSelection,loadIssueApproval,readQuote,issueQuote,replyReview,ledger,transport,now=Date.now,privatePilotEnabled=false}={}){
 if([verifyOwner,loadIssueSelection,loadIssueApproval,readQuote,issueQuote,transport].some(x=>typeof x!=='function')||typeof replyReview?.prepare!=='function'||typeof replyReview?.recheckApproved!=='function'||typeof ledger?.claim!=='function')fail('kiki_quote_flow_configuration_required');
 async function owner(p){
  if(privatePilotEnabled!==true||p?.role!=='owner'||!id(p.id)||!id(p.tenantId)||await verifyOwner(p)!==true)fail('kiki_quote_flow_owner_required');
  return {tenantId:p.tenantId,ownerId:p.id};
 }
 async function selection(p,selectionId){
  const scope=await owner(p),s=structuredClone(await loadIssueSelection({...scope,selectionId}));
  if(!s||s.tenantId!==scope.tenantId||s.ownerId!==scope.ownerId||s.id!==selectionId||s.ownerSelected!==true||!id(s.draftId)||!ver(s.draftRevision)||!id(s.customerId)||!ver(s.expiresAt)||s.expiresAt<=now())fail('kiki_issue_selection_required');
  return s;
 }
 async function previewIssue(p,selectionId){
  if(!id(selectionId))fail('kiki_issue_selection_required');
  const s=await selection(p,selectionId),r=structuredClone(await readQuote(p,s.draftId));
  if(r?.ok!==true||r.id!==s.draftId||r.kind!=='quote'||r.status!=='draft'||r.number!==null||r.revision!==s.draftRevision||r.document?.quoteNumber!=='DRAFT')return safe('refresh_required');
  const v=validateQuotationCustomPage(r.document);
  if(v.totalCents!==r.totalMinor||v.totalCents<=0||!r.document.copy.bankAccountHolder?.trim()||!/^\d{1,34}$/.test(r.document.copy.bankAccount||'')||!r.document.termsText||/sample customer/i.test(v.customerName))return safe('details_required');
  const proof={tenantId:s.tenantId,ownerId:s.ownerId,selectionId,customerId:s.customerId,draftId:s.draftId,draftRevision:r.revision,expiresAt:s.expiresAt,totalMinor:r.totalMinor,document:r.document,schedule:r.schedule};
  return safe('issue_review_only',{reviewDigest:await hash(proof),proof,preview:{draftId:r.id,customerName:v.customerName,totalMinor:r.totalMinor,revision:r.revision},issueAuthorized:false});
 }
 async function approval(p,selectionId,approvalId){
  const scope=await owner(p),a=structuredClone(await loadIssueApproval({...scope,selectionId,approvalId}));
  if(!a||a.tenantId!==scope.tenantId||a.ownerId!==scope.ownerId||a.id!==approvalId||a.selectionId!==selectionId||a.origin!=='owner_ui'||a.status!=='approved'||!sha(a.reviewDigest)||!ver(a.expiresAt)||a.expiresAt<=now())fail('kiki_issue_approval_required');
  return a;
 }
 return {
  previewIssue,
  async issue(p,selectionId,approvalId){
   if(!id(approvalId))fail('kiki_issue_approval_required');
   const a=await approval(p,selectionId,approvalId),preview=await previewIssue(p,selectionId);
   if(preview.state!=='issue_review_only'||preview.reviewDigest!==a.reviewDigest)return safe('refresh_required');
   // Current exact document and owner approval recheck before issuance.
   const fresh=await previewIssue(p,selectionId);
   if(fresh.reviewDigest!==preview.reviewDigest||JSON.stringify(a)!==JSON.stringify(await approval(p,selectionId,approvalId)))return safe('refresh_required');
   function issuedMatches(r){
    if(r?.ok!==true||r.id!==preview.proof.draftId||r.kind!=='quote'||r.status!=='issued'||r.revision!==preview.proof.draftRevision+1||r.totalMinor!==preview.proof.totalMinor||typeof r.number!=='string'||!/^QT-\d+$/.test(r.number)||r.document?.quoteNumber!==r.number)return false;
    const issuedDoc={...r.document,quoteNumber:'DRAFT'};
    return JSON.stringify(issuedDoc)===JSON.stringify(preview.proof.document)&&JSON.stringify(r.schedule)===JSON.stringify(preview.proof.schedule);
   }
   let receipt=null;try{receipt=await issueQuote(p,preview.proof.draftId,{revision:preview.proof.draftRevision})}catch{}
   if(!issuedMatches(receipt))receipt=await readQuote(p,preview.proof.draftId);
   if(!issuedMatches(receipt))return safe('issue_unconfirmed_or_conflict');
   await owner(p);
   return safe('quote_issued',{quoteId:receipt.id,quoteNumber:receipt.number,quoteRevision:receipt.revision,totalMinor:receipt.totalMinor,customerId:preview.proof.customerId,requiresSeparateSendReview:true});
  },
  async prepareWhatsApp(p,replySelectionId){
   await owner(p);if(!id(replySelectionId))fail('kiki_reply_selection_required');
   const r=await replyReview.prepare(p,replySelectionId);
   if(r?.state!=='review_only'||r.sendAuthorized!==false||r.preview?.channel!=='whatsapp'||!sha(r.reviewDigest)||!sha(r.preview.attachmentSha256))return safe('held_not_whatsapp_review');
   await owner(p);
   return safe('whatsapp_send_review_only',{reviewDigest:r.reviewDigest,preview:r.preview,explicitApprovalRequired:true});
  },
  async sendApprovedWhatsApp(p,{replySelectionId,approvalId,reviewDigest}={}){
   await owner(p);
   if(!id(replySelectionId)||!id(approvalId)||!sha(reviewDigest))fail('kiki_send_approval_required');
   // Existing review service binds exact recipient, current inbound/latest reply,
   // quoted PDF bytes and revision, actual persisted owner approval and expiry.
   const verified=await replyReview.recheckApproved(p,replySelectionId,approvalId);
   if(verified?.state!=='approved_review_current'||verified.sendAuthorized!==false||verified.reviewDigest!==reviewDigest||verified.claimBinding?.channel!=='whatsapp')return safe('held_approval_changed');
   await owner(p);
   const claim=await ledger.claim(p,{selectionId:replySelectionId,approvalId});
   if(claim?.state!=='private_claim_recorded'||!id(claim.claimId)||claim.reviewDigest!==reviewDigest||claim.sendAuthorized!==false)return safe('held_or_reconcile_previous_claim');
   // The transport performs a second CAS and current proof immediately before
   // I/O. Existing private transport and receipt ledger prohibit automatic retry.
   let result;try{result=await transport(p,{selectionId:replySelectionId,approvalId,claimId:claim.claimId,reviewDigest})}catch{return safe('held_or_reconcile_outcome',{claimId:claim.claimId})}
   if(result?.state==='provider_accepted')return safe('provider_accepted',{claimId:claim.claimId,mediaCleanupRequired:result.mediaCleanupRequired===true});
   return safe('held_or_reconcile_outcome',{claimId:claim.claimId,mediaCleanupRequired:result?.mediaCleanupRequired===true});
  }
 };
}
