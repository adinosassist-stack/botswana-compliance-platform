/**
 * Unmounted one-time claim ledger, using a candidate schema in docs only.
 * The reviewed host must bind authoritative current owner authentication,
 * the exact reply recheck, and an isolated durable D1 database.
 * No provider calls, sends, queues, credentials or delivery claims here.
 */
const SAFE_ID=/^[A-Za-z0-9_.:-]{1,128}$/;
const HASH=/^[a-f0-9]{64}$/;
const PROVIDER_ID=/^[A-Za-z0-9_.:=+/-]{1,256}$/;
const fail=code=>{throw Error(code)};
const id=x=>typeof x==='string'&&SAFE_ID.test(x);
function owner(principal){
 if(principal?.role!=='owner'||!id(principal.id)||!id(principal.tenantId))fail('kiki_claim_owner_required');
 return {tenantId:principal.tenantId,ownerId:principal.id};
}
const count=r=>Number(r?.meta?.changes??0);
const ELIGIBLE=`
FROM kiki_reply_authorizations a
JOIN kiki_pilot_connection_state c ON c.tenant_id=a.tenant_id AND c.id=a.connection_id
 AND c.owner_id=a.owner_id AND c.channel=a.channel AND c.revision=a.connection_revision
JOIN customer_contacts cc ON cc.tenant_id=a.tenant_id AND cc.id=a.contact_id AND cc.customer_id=a.customer_id AND cc.contact_hash=a.contact_hash
JOIN finance_customers fc ON fc.tenant_id=a.tenant_id AND fc.id=a.customer_id
WHERE a.tenant_id=? AND a.owner_id=? AND a.selection_id=? AND a.id=? AND a.review_digest=?
 AND a.status='approved' AND a.approved_at<=? AND a.expires_at>?
 AND c.enabled=1 AND c.isolated_test_account=1 AND c.expires_at>?
 AND cc.status='active' AND cc.consent_status='opted_in' AND fc.status='active'
 AND cc.channel=CASE a.channel WHEN 'gmail' THEN 'email' ELSE 'whatsapp' END
 AND a.connection_id=? AND a.connection_revision=? AND a.channel=? AND c.provider_account_id=?
 AND a.contact_id=? AND a.contact_hash=? AND a.customer_id=? AND a.thread_id=? AND a.inbound_message_id=?`;
const CLAIM_SQL=`
INSERT INTO kiki_reply_send_claims
 (id,tenant_id,owner_id,authorization_id,channel,connection_id,provider_account_id,thread_id,inbound_message_id,review_digest,claimed_at,state)
SELECT ?,a.tenant_id,a.owner_id,a.id,a.channel,a.connection_id,c.provider_account_id,a.thread_id,a.inbound_message_id,a.review_digest,?,'claimed'
${ELIGIBLE}
ON CONFLICT DO NOTHING`;
const START_SQL=`
UPDATE kiki_reply_send_claims SET state='dispatch_started',dispatch_started_at=?
WHERE id=? AND tenant_id=? AND owner_id=? AND review_digest=? AND state='claimed'
AND EXISTS (SELECT 1 ${ELIGIBLE}
 AND a.id=kiki_reply_send_claims.authorization_id AND a.thread_id=kiki_reply_send_claims.thread_id
 AND a.inbound_message_id=kiki_reply_send_claims.inbound_message_id AND c.provider_account_id=kiki_reply_send_claims.provider_account_id)`;
const SETTLE_SQL=`
UPDATE kiki_reply_send_claims SET state=?,provider_message_id=?,outcome_at=?
WHERE id=? AND tenant_id=? AND owner_id=? AND review_digest=? AND state='dispatch_started'`;
export function createKikiReplyClaimLedger({db,recheckApproved,verifyTransportReceipt,now=Date.now,randomId=()=>crypto.randomUUID()}={}){
 if(typeof db?.prepare!=='function'||[recheckApproved,verifyTransportReceipt,now,randomId].some(x=>typeof x!=='function'))fail('kiki_claim_configuration_required');
 return {
  async claim(principal,{selectionId,approvalId}={}){
   const scope=owner(principal);
   if(!id(selectionId)||!id(approvalId))fail('kiki_claim_approval_required');
   const verified=await recheckApproved(principal,selectionId,approvalId);
   if(verified?.state!=='approved_review_current'||verified.sendAuthorized!==false||typeof verified.reviewDigest!=='string'||!HASH.test(verified.reviewDigest))
    fail('kiki_claim_review_required');
   const binding=verified.claimBinding;
   if(!binding||![binding.connectionId,binding.providerAccountId,binding.contactId,binding.customerId,binding.threadId].every(id)||typeof binding.messageId!=='string'||!PROVIDER_ID.test(binding.messageId)||!Number.isSafeInteger(binding.connectionRevision)||binding.connectionRevision<1||!['gmail','whatsapp'].includes(binding.channel)||typeof binding.contactHash!=='string'||!HASH.test(binding.contactHash)||!Number.isSafeInteger(binding.expiresAt))fail('kiki_claim_binding_required');
   const claimId=randomId(),time=now();
   if(!id(claimId)||!Number.isSafeInteger(time)||time<=0)fail('kiki_claim_configuration_invalid');
   if(binding.expiresAt<=time)fail('kiki_claim_review_expired');
   // One atomic INSERT SELECT checks current persisted approval, connection,
   // consent and customer. Unique inbound message and approval keys defeat
   // simultaneous workers and new approvals for the same inbound message.
   const result=await db.prepare(CLAIM_SQL).bind(claimId,time,scope.tenantId,scope.ownerId,selectionId,approvalId,verified.reviewDigest,time,time,time,binding.connectionId,binding.connectionRevision,binding.channel,binding.providerAccountId,binding.contactId,binding.contactHash,binding.customerId,binding.threadId,binding.messageId).run();
   if(count(result)!==1)return {state:'held_or_already_claimed',sendAuthorized:false};
   return {state:'private_claim_recorded',claimId,reviewDigest:verified.reviewDigest,sendAuthorized:false};
  },
  // Second durable CAS immediately before a private transport can start.
  async beginTransport(principal,{selectionId,approvalId,claimId,reviewDigest}={}){
   const scope=owner(principal);
   if(!id(selectionId)||!id(approvalId)||!id(claimId)||typeof reviewDigest!=='string'||!HASH.test(reviewDigest))fail('kiki_claim_approval_required');
   const verified=await recheckApproved(principal,selectionId,approvalId);
   const b=verified?.claimBinding,time=now();
   if(verified?.state!=='approved_review_current'||verified.sendAuthorized!==false||verified.reviewDigest!==reviewDigest||!b||
      ![b.connectionId,b.providerAccountId,b.contactId,b.customerId,b.threadId].every(id)||typeof b.messageId!=='string'||!PROVIDER_ID.test(b.messageId)||
      !Number.isSafeInteger(b.connectionRevision)||b.connectionRevision<1||!['gmail','whatsapp'].includes(b.channel)||
      typeof b.contactHash!=='string'||!HASH.test(b.contactHash)||!Number.isSafeInteger(b.expiresAt)||b.expiresAt<=time||!Number.isSafeInteger(time)||time<=0)
    fail('kiki_claim_review_required');
   const out=await db.prepare(START_SQL).bind(time,claimId,scope.tenantId,scope.ownerId,reviewDigest,scope.tenantId,scope.ownerId,selectionId,approvalId,reviewDigest,time,time,time,b.connectionId,b.connectionRevision,b.channel,b.providerAccountId,b.contactId,b.contactHash,b.customerId,b.threadId,b.messageId).run();
   if(count(out)!==1)return {state:'held_or_already_started',sendAuthorized:false};
   return {state:'private_transport_started',claimId,reviewDigest,sendAuthorized:false};
  },
  // Host-only settlement interface. A future verified transport converts its
  // own result into this bounded shape; untrusted provider callbacks may not
  // invoke it. A timeout/ambiguous response is unknown, never a retry signal.
  async recordOutcome(principal,{claimId,reviewDigest,result}={}){
   const scope=owner(principal);
   if(!id(claimId)||typeof reviewDigest!=='string'||!HASH.test(reviewDigest))fail('kiki_claim_invalid_receipt');
   const verified=await verifyTransportReceipt({...scope,claimId,reviewDigest,result});
   if(verified!==true)fail('kiki_claim_unverified_transport_receipt');
   let state,providerId=null;
   if(result?.kind==='accepted'&&typeof result.providerMessageId==='string'&&PROVIDER_ID.test(result.providerMessageId)){
    state='provider_accepted';providerId=result.providerMessageId;
   }else if(result?.kind==='definitive_rejected'){state='definitive_rejected'}
   else if(result?.kind==='unknown'){state='unknown'}
   else fail('kiki_claim_invalid_receipt');
   const time=now();if(!Number.isSafeInteger(time)||time<=0)fail('kiki_claim_configuration_invalid');
   const updated=await db.prepare(SETTLE_SQL).bind(state,providerId,time,claimId,scope.tenantId,scope.ownerId,reviewDigest).run();
   if(count(updated)!==1)return {state:'held_or_already_settled',sendAuthorized:false};
   return {state,deliveryConfirmed:false,sendAuthorized:false};
  }
 };
}
