import {planConfirmedPayeOccurrences} from "./regulatory-paye-confirmed-occurrences.js";

// Private staging candidate. The caller must establish the isolated D1 binding
// and verify employer applicability. Never enable this path in production.
export async function materializeConfirmedPayeStaging(env,tenantId,rule,runId,{id,currentMonth}) {
  if(env.APP_ENV!=="staging"||env.PAYE_CONFIRMATION_STAGING_ENABLED!=="true"||env.PAYE_SCHEDULER_STAGING_ENABLED!=="true")
    return {handled:true,created:0,needsInput:true,blocked:true,reason:"paye_confirmed_month_scheduler_not_qualified"};
  if(typeof tenantId!=="string"||!tenantId||!rule?.id)throw Error("invalid_paye_scheduler_scope");
  const db=env.DB;
  const rows=await db.prepare("SELECT payment_month,confirmed_by,confirmed_at FROM paye_payment_month_confirmations WHERE tenant_id=? ORDER BY payment_month LIMIT 1201").bind(tenantId).all();
  if(rows?.success!==true||!Array.isArray(rows.results)||rows.results.length>1200)throw Error("paye_confirmation_inventory_unavailable");
  const plan=planConfirmedPayeOccurrences(rule,rows.results,{currentMonth});
  let created=0;
  const action=JSON.parse(rule.action_json),ob=action.obligation||{};
  for(const occ of plan.occurrences){
    const oid=id(),key="paye-monthly-remittance:"+occ.periodKey;
    // Serialize the existence check and insert within a D1 transaction.
    // Treat matching prior versions as existing rather than rewrite history.
    const writes=[db.prepare(`INSERT INTO compliance_obligations(id,tenant_id,rule_id,obligation_key,title,description,due_at,status,priority,evidence_required,period_key,period_start,period_end,schedule_type,deadline_basis_json,generated_by_run_id)
      SELECT ?,?,?,?,?,?,?,'open',?,?,?,?,?,?,?,?
      WHERE EXISTS(SELECT 1 FROM regulatory_rules WHERE id=? AND status='published' AND action_json=?)
      AND EXISTS(SELECT 1 FROM paye_payment_month_confirmations WHERE tenant_id=? AND payment_month=? AND confirmed_at=?)
      AND NOT EXISTS(SELECT 1 FROM compliance_obligations o JOIN regulatory_rules r ON r.id=o.rule_id WHERE o.tenant_id=? AND (o.obligation_key=? OR (r.rule_key=? AND o.period_key=?)))
      ON CONFLICT(tenant_id,rule_id,obligation_key) DO NOTHING`).bind(oid,tenantId,rule.id,key,String(ob.title||rule.title),String(ob.description||rule.summary||""),occ.dueAt,Number(ob.priority||2),Array.isArray(ob.evidence)&&ob.evidence.length?1:0,occ.periodKey,occ.periodStart,occ.periodEnd,"monthly_end_plus_days",JSON.stringify(occ.basis),runId,rule.id,rule.action_json,tenantId,occ.periodKey,occ.basis.confirmedAt,tenantId,key,rule.rule_key,occ.periodKey)];
    for(const ev of Array.isArray(ob.evidence)?ob.evidence:[]){
      writes.push(db.prepare("INSERT INTO obligation_evidence_requirements(id,obligation_id,tenant_id,label,evidence_type,mandatory,status) SELECT ?,id,tenant_id,?,?,?,'missing' FROM compliance_obligations WHERE id=? AND tenant_id=?").bind(id(),String(ev.label||"Evidence"),String(ev.type||""),ev.mandatory===false?0:1,oid,tenantId));
    }
    const results=await db.batch(writes);
    if(!Array.isArray(results)||results.length!==writes.length||results.some(x=>x.success!==true))throw Error("paye_obligation_batch_failed");
    created+=Number(results[0].meta?.changes||0);
  }
  return {handled:true,created,needsInput:plan.review.length>0,review:plan.review};
}
