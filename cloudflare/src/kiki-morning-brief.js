import {prepareDailyQueue} from './kiki-daily-queue.js';
// Read-only capability, not dispatch authority. Host supplies exact fresh scoped snapshots.
const TTL=120000, safeId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const enc=new TextEncoder();
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const fromHex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)?new Uint8Array(s.match(/../g).map(x=>parseInt(x,16))):null;
const bwp=n=>new Intl.NumberFormat('en-BW',{style:'currency',currency:'BWP',currencyDisplay:'narrowSymbol'}).format(n/100);
const fingerprint=r=>JSON.stringify([r.key,r.kind,r.recordId??null,r.threadId??null,r.messageId??null,r.reference??null,r.outstandingMinor??null,r.evidenceObserved??null,r.attentionRevision??null,r.action,r.draftPrepared]);
function describe(r){
  switch(r.kind){
    case 'gmail_reply':return {heading:'An email may need your reply',why:'A recent unread message has no newer reply in the checked pilot inbox.',actionLabel:'Review email',next:'Check the message and verified customer before selecting a quotation or preparing a reply.'};
    case 'overdue_invoice':return {heading:r.reference+' · '+bwp(r.outstandingMinor)+' outstanding',why:'The recorded invoice is overdue. A private reminder is prepared.',actionLabel:'Review reminder',next:'Check the latest balance and customer contact before approving the exact reminder.'};
    case 'quote_followup':return {heading:r.reference+' · quotation follow-up',why:'An older issued quotation has no recorded invoice conversion.',actionLabel:'Review quotation',next:'Confirm customer status and document revision before preparing a follow-up.'};
    default:throw Error('unsupported_review_action');
  }
}
export function createKikiMorningBrief({key,loadSnapshot,clock=Date.now}){
  if(!key||typeof loadSnapshot!=='function')throw Error('private_host_required');
  const payload=(p,row,expires)=>JSON.stringify(['kiki-review-v1',p.tenantId,p.ownerId,row.key,fingerprint(row),expires]);
  async function signature(p,row,expires){return hex(await crypto.subtle.sign('HMAC',key,enc.encode(payload(p,row,expires))))}
  async function get(principal){
    if(!safeId(principal?.tenantId)||!safeId(principal?.ownerId)||principal.authenticated!==true||principal.role!=='owner')throw Error('owner_scope_required');
    const source=await loadSnapshot(principal);
    const now=clock();
    return prepareDailyQueue({principal,business:source.business,inbox:source.inbox,businessDate:source.businessDate,now});
  }
  async function brief(principal){
    const queue=await get(principal),expires=queue.observedAt+TTL;
    const cards=await Promise.all(queue.items.map(async row=>({...describe(row),kind:row.kind,review:{key:row.key,expires,signature:await signature(principal,row,expires)}})));
    const counts={email:cards.filter(c=>c.kind==='gmail_reply').length,invoice:cards.filter(c=>c.kind==='overdue_invoice').length,quote:cards.filter(c=>c.kind==='quote_followup').length};
    const sourceNotes=[];
    if(queue.sources.gmail==='not_checked')sourceNotes.push('Gmail was not checked.');
    else if(queue.sources.gmail==='not_connected')sourceNotes.push('No active scoped Gmail pilot connection was available.');
    else if(queue.sources.gmail!=='current')sourceNotes.push('Gmail coverage is incomplete or unavailable.');
    if(queue.sources.business!=='current')sourceNotes.push('Business records are incomplete or unavailable.');
    if(queue.omitted||queue.conflicts)sourceNotes.push('Additional or conflicting items need a fresh review.');
    return {heading:cards.length?'Here is what I would handle first.':'No review items in the records checked.',counts,cards,sourceNotes,observedAt:queue.observedAt,complete:false,sendAuthorized:false};
  }
  async function resolve(principal,review){
    const now=clock();
    const sig=fromHex(review?.signature);
    if(!sig||typeof review.key!=='string'||review.key.length>160||!Number.isSafeInteger(review.expires)||review.expires<=now||review.expires>now+TTL)
      return {state:'refresh_required',sendAuthorized:false};
    const queue=await get(principal);
    const row=queue.items.find(r=>r.key===review.key);
    if(!row||queue.observedAt>=review.expires||!await crypto.subtle.verify('HMAC',key,sig,enc.encode(payload(principal,row,review.expires))))
      return {state:'refresh_required',sendAuthorized:false};
    // Return a typed intent only. Existing owner UI or selected-message review
    // must independently reauthorize the source and verify exact recipients/PDF.
    return {state:'review_ready',action:row.action,kind:row.kind,recordId:row.recordId??null,threadId:row.threadId??null,messageId:row.messageId??null,
      ...describe(row),sendAuthorized:false,executionAllowed:false};
  }
  return {brief,resolve};
}
