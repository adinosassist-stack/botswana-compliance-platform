// Merge review metadata, never infer a customer based on Gmail From/Subject.
// Same customer across different channels is not assumed and never auto-merged.
const MAX=15;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(x);
const validMsg=x=>typeof x==='string'&&/^[A-Za-z0-9_.:=+/-]{1,256}$/.test(x);
const time=(v,n)=>Number.isSafeInteger(v)&&v>0&&v<=n;
export function createKikiUnifiedInbox({reviewGmail,reviewWhatsApp,verifyOwner,now=Date.now,privatePilotEnabled=false}={}){
 if([reviewGmail,reviewWhatsApp,verifyOwner].some(x=>typeof x!=='function'))throw Error('kiki_unified_configuration_required');
 return async function unified(principal,{explicitGmailReview=false,explicitWhatsAppReview=false}={}){
  if(privatePilotEnabled!==true)return {state:'disabled',items:[],sendAuthorized:false};
  if(principal?.role!=='owner'||!id(principal.tenantId)||!id(principal.id)||await verifyOwner(principal)!==true)throw Error('kiki_unified_owner_required');
  const scope={tenantId:principal.tenantId,id:principal.id,role:'owner'},sources={gmail:'not_checked',whatsapp:'not_checked'},items=[],seen=new Map(),conflicts=new Set();
  const add=r=>{if(conflicts.has(r.key))return;const old=seen.get(r.key);if(old&&JSON.stringify(old)!==JSON.stringify(r)){seen.delete(r.key);conflicts.add(r.key)}else if(!old)seen.set(r.key,r)};
  // Explicit owner request only, not automatic provider reads.
  const invoke=async(enabled,fn,channel)=>{if(!enabled)return null;try{const r=await fn(scope,{limit:10});if(r?.state==='not_connected'){sources[channel]='not_connected';return null;}if(r?.state!=='review_only'||r.sendAuthorized!==false||!Array.isArray(r.items)||r.items.length>10){sources[channel]='unavailable';return null;}sources[channel]=r.moreAvailable?'partial':'checked';return r.items;}catch{sources[channel]='unavailable';return null}};
  const [gmail,wa]=await Promise.all([invoke(explicitGmailReview===true,reviewGmail,'gmail'),invoke(explicitWhatsAppReview===true,reviewWhatsApp,'whatsapp')]);const t=now();
  if(!Number.isSafeInteger(t)||await verifyOwner(principal)!==true)throw Error('kiki_unified_scope_changed');
  for(const g of gmail||[]){
   if(!id(g.threadId)||!validMsg(g.messageId)||!time(g.receivedAt,t)||g.status!=='review_unanswered_candidate'||g.recipientVerified!==false||g.sendAuthorized!==false||g.untrustedExternalText!==true)continue;
   add({key:'gmail:'+g.threadId,channel:'gmail',receivedAt:g.receivedAt,threadId:g.threadId,messageId:g.messageId,customerBinding:'not_verified',status:'email_review',action:'review_email',sendAuthorized:false});
  }
  for(const w of wa||[]){
   if(!id(w.contactId)||!id(w.customerId)||!validMsg(w.messageId)||!time(w.receivedAt,t)||w.nativeReplyVerified!==false||w.sendAuthorized!==false||!['prior_claim_review','recent_inbound_review'].includes(w.status))continue;
   add({key:'whatsapp:'+w.contactId,channel:'whatsapp',receivedAt:w.receivedAt,contactId:w.contactId,customerId:w.customerId,messageId:w.messageId,customerBinding:'verified_contact',status:w.status,nativeReplyVerified:false,
    action:w.status==='prior_claim_review'?'reconcile_previous_claim':'review_recent_inbound',sendAuthorized:false});
  }
  items.push(...seen.values());items.sort((a,b)=>a.receivedAt-b.receivedAt||a.key.localeCompare(b.key));
  return {state:'review_only',sources,items:items.slice(0,MAX),knownCount:items.length,omitted:Math.max(0,items.length-MAX),conflicts:conflicts.size,complete:false,sendAuthorized:false,executionAllowed:false};
 };
}
