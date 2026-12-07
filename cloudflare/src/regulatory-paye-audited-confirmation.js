import {payeConfirmationKey} from "./regulatory-paye-confirmation-contract.js";

// Candidate only. Caller must supply authenticated server session and the
// existing Worker stableJson/hmacHex functions. No route or scheduler activation.
export async function persistAuditedPayeConfirmation(env, context, paymentMonth, {stableJson,hmacHex}) {
  if(context?.role!=="owner" || typeof context.userId!=="string" || !context.userId.trim()) throw Error("paye_confirmation_forbidden");
  const [tenantId,month]=payeConfirmationKey(context.tenantId,paymentMonth);
  if(month==="2026-07") throw Error("paye_transition_review_required");
  if(!env.AUDIT_INTEGRITY_SECRET) throw Error("audit_integrity_secret_not_configured");
  const db=env.DB, actorUserId=context.userId;
  const read=()=>db.prepare("SELECT c.payment_month,c.confirmed_by,c.confirmed_at FROM paye_payment_month_confirmations c JOIN memberships m ON m.tenant_id=c.tenant_id AND m.user_id=? AND m.role='owner' AND m.status='active' WHERE c.tenant_id=? AND c.payment_month=?").bind(actorUserId,tenantId,month).first();
  const member=await db.prepare("SELECT 1 ok FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active'").bind(tenantId,actorUserId).first();
  if(!member) throw Error("paye_confirmation_forbidden");
  const prior=await read();
  if(prior)return prior;
  const state=await db.prepare("SELECT last_hash,event_count FROM audit_chain_state WHERE tenant_id=?").bind(tenantId).first();
  const seq=Number(state?.event_count||0)+1,prevHash=state?.last_hash||"GENESIS";
  const occurredAt=new Date().toISOString(),eventType="PAYE_PAYMENT_MONTH_CONFIRMED",entityType="paye_payment_month",entityId=month,eventData={paymentMonth:month};
  const normalized=stableJson(eventData);
  const eventHash=await hmacHex(env.AUDIT_INTEGRITY_SECRET,stableJson({tenantId,seq,actorUserId,eventType,entityType,entityId,eventData,occurredAt,prevHash,integrityVersion:1}));
  // Each subsequent statement is conditional on the preceding statement
  // changing one row. A unique sequence collision aborts the whole D1 batch.
  const writes=[
    db.prepare("INSERT INTO paye_payment_month_confirmations(tenant_id,payment_month,confirmed_by,confirmed_at) SELECT tenant_id,?,user_id,? FROM memberships WHERE tenant_id=? AND user_id=? AND role='owner' AND status='active' ON CONFLICT(tenant_id,payment_month) DO NOTHING").bind(month,occurredAt,tenantId,actorUserId),
    db.prepare("INSERT INTO audit_events(tenant_id,actor_user_id,event_type,entity_type,entity_id,event_data,occurred_at,tenant_seq,prev_hash,event_hash,integrity_version,write_source) SELECT ?,?,?,?,?,?,?,?,?,?,1,'server' WHERE changes()=1").bind(tenantId,actorUserId,eventType,entityType,entityId,normalized,occurredAt,seq,prevHash,eventHash),
    db.prepare("INSERT INTO audit_chain_state(tenant_id,last_event_id,last_hash,event_count,updated_at) SELECT ?,NULL,?,?,CURRENT_TIMESTAMP WHERE changes()=1 ON CONFLICT(tenant_id) DO UPDATE SET last_event_id=NULL,last_hash=excluded.last_hash,event_count=excluded.event_count,updated_at=CURRENT_TIMESTAMP").bind(tenantId,eventHash,seq)
  ];
  const results=await db.batch(writes);
  if(!Array.isArray(results)||results.length!==3||results.some(r=>r.success!==true))throw Error("paye_confirmation_audit_failed");
  const record=await read();
  if(!record)throw Error("paye_confirmation_forbidden");
  return record;
}
