import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {createHmac} from "node:crypto";
import {persistAuditedPayeConfirmation} from "../cloudflare/src/regulatory-paye-audited-confirmation.js";
import {planConfirmedPayeOccurrences} from "../cloudflare/src/regulatory-paye-confirmed-occurrences.js";
import {materializeConfirmedPayeStaging} from "../cloudflare/src/regulatory-paye-staging-scheduler.js";

const stable=v=>JSON.stringify(v,(_,x)=>x&&typeof x==="object"&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const deps={stableJson:stable,hmacHex:async(s,v)=>createHmac("sha256",s).update(v).digest("hex")};
const owner={tenantId:"a",userId:"u",role:"owner"};
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE tenants(id TEXT PRIMARY KEY);
    CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE memberships(tenant_id TEXT,user_id TEXT,role TEXT,status TEXT,PRIMARY KEY(tenant_id,user_id));
    INSERT INTO tenants VALUES('a'),('b');
    INSERT INTO users VALUES('u'),('v');
    INSERT INTO memberships VALUES('a','u','owner','active'),('b','v','owner','active');
    CREATE TABLE audit_events(tenant_id TEXT,actor_user_id TEXT,event_type TEXT,entity_type TEXT,entity_id TEXT,event_data TEXT,occurred_at TEXT,tenant_seq INTEGER,prev_hash TEXT,event_hash TEXT,integrity_version INTEGER,write_source TEXT,UNIQUE(tenant_id,tenant_seq));
    CREATE TABLE audit_chain_state(tenant_id TEXT PRIMARY KEY,last_event_id INTEGER,last_hash TEXT,event_count INTEGER,updated_at TEXT);
  `);
  db.exec(readFileSync(new URL("../cloudflare/migrations/072_paye_payment_month_confirmations.sql",import.meta.url),"utf8"));
  const adapter={prepare(sql){return {bind(...args){return {sql,args,async first(){return db.prepare(sql).get(...args)??null;},async all(){return {success:true,results:db.prepare(sql).all(...args)};}};}};},async batch(writes){
    db.exec("BEGIN IMMEDIATE");
    try{const results=writes.map(({sql,args})=>({success:true,meta:{changes:Number(db.prepare(sql).run(...args).changes)}}));db.exec("COMMIT");return results;}
    catch(e){db.exec("ROLLBACK");throw e;}
  }};
  return {db,env:{DB:adapter,AUDIT_INTEGRITY_SECRET:"synthetic-test-secret"}};
}
test("migration and audit: concurrent duplicate retries preserve one confirmation and one sealed event",async()=>{
  const {db,env}=fixture();
  try{
    const results=await Promise.all([persistAuditedPayeConfirmation(env,owner,"2026-10",deps),persistAuditedPayeConfirmation(env,owner,"2026-10",deps)]);
    assert.deepEqual(results[0],results[1]);
    assert.equal(db.prepare("SELECT count(*) n FROM audit_events").get().n,1);
    assert.equal(db.prepare("SELECT count(*) n FROM paye_payment_month_confirmations").get().n,1);
    const e=db.prepare("SELECT * FROM audit_events").get();
    const expected=await deps.hmacHex(env.AUDIT_INTEGRITY_SECRET,stable({tenantId:"a",seq:1,actorUserId:"u",eventType:e.event_type,entityType:e.entity_type,entityId:e.entity_id,eventData:JSON.parse(e.event_data),occurredAt:e.occurred_at,prevHash:"GENESIS",integrityVersion:1}));
    assert.equal(e.event_hash,expected);
    assert.equal(db.prepare("SELECT last_hash FROM audit_chain_state").get().last_hash,expected);
    await assert.rejects(persistAuditedPayeConfirmation(env,{...owner,tenantId:"b"},"2026-10",deps),/forbidden/);
  }finally{db.close();}
});
test("audit failure rolls back confirmation and chain state",async()=>{
  const {db,env}=fixture();
  try{
    db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT,'synthetic audit failure'); END;");
    await assert.rejects(persistAuditedPayeConfirmation(env,owner,"2026-10",deps),/synthetic audit failure/);
    for(const table of ["paye_payment_month_confirmations","audit_events","audit_chain_state"])assert.equal(db.prepare("SELECT count(*) n FROM "+table).get().n,0);
  }finally{db.close();}
});
const rule={id:"rule",rule_key:"bw.burs.paye.remittance.deadline",status:"published",effective_from:"2026-07-01",action_json:JSON.stringify({operationalization:"monthly_end_plus_days",dueDaysAfterPeriodEnd:14,obligation:{key:"paye-monthly-remittance"}})};
const record=payment_month=>({payment_month,confirmed_by:"u",confirmed_at:payment_month+"-28T00:00:00Z"});
test("planner creates only completed confirmed months with statutory 2026-2027 calendar coverage",()=>{
  const plan=planConfirmedPayeOccurrences(rule,["2026-07","2026-10","2026-10","2026-11","2026-12"].map(record),{currentMonth:"2027-01"});
  assert.deepEqual(plan.occurrences.map(x=>[x.periodKey,x.dueAt]),[
    ["2026-10","2026-11-16"],["2026-11","2026-12-14"],["2026-12","2027-01-14"]
  ]);
  assert.deepEqual(plan.occurrences.map(x=>x.basis.calendarCoverageYear),[2026,2026,2027]);
  assert.equal(plan.review.length,1);
  const nextYear=planConfirmedPayeOccurrences(rule,["2027-10","2027-11"].map(record),{currentMonth:"2027-12"});
  assert.deepEqual(nextYear.occurrences.map(x=>[x.periodKey,x.dueAt]),[["2027-10","2027-11-15"],["2027-11","2027-12-14"]]);
  assert.deepEqual(nextYear.occurrences.map(x=>x.basis.calendarCoverageYear),[2027,2027]);
  assert.deepEqual(nextYear.review,[]);
  const beyond=planConfirmedPayeOccurrences(rule,[record("2027-12")],{currentMonth:"2028-01"});
  assert.equal(beyond.occurrences.length,0);
  assert.equal(beyond.review[0].reason,"verified_calendar_coverage_required");
  assert.equal(planConfirmedPayeOccurrences({...rule,status:"draft"},[record("2026-10")],{currentMonth:"2027-01"}).occurrences.length,0);
});
test("production scheduler cannot access database even when staging flags are enabled",async()=>{
  const env={APP_ENV:"production",PAYE_CONFIRMATION_STAGING_ENABLED:"true",PAYE_SCHEDULER_STAGING_ENABLED:"true",DB:{prepare(){throw Error("unexpected database access")}}};
  const result=await materializeConfirmedPayeStaging(env,"a",rule,null,{id:()=> "unused",currentMonth:"2027-01"});
  assert.equal(result.blocked,true);
  assert.equal(result.created,0);
});

test("staging scheduler writes one obligation and evidence requirement, scoped to confirmed tenant, and retries safely",async()=>{
  const {db,env}=fixture();
  try{
    db.exec(`CREATE TABLE regulatory_rules(id TEXT PRIMARY KEY,rule_key TEXT,status TEXT,action_json TEXT);
      CREATE TABLE compliance_obligations(id TEXT PRIMARY KEY,tenant_id TEXT,rule_id TEXT,obligation_key TEXT,title TEXT,description TEXT,due_at TEXT,status TEXT,priority INTEGER,evidence_required INTEGER,period_key TEXT,period_start TEXT,period_end TEXT,schedule_type TEXT,deadline_basis_json TEXT,generated_by_run_id TEXT,UNIQUE(tenant_id,rule_id,obligation_key));
      CREATE TABLE obligation_evidence_requirements(id TEXT PRIMARY KEY,obligation_id TEXT,tenant_id TEXT,label TEXT,evidence_type TEXT,mandatory INTEGER,status TEXT);`);
    const candidate={...rule,title:"Synthetic PAYE",action_json:JSON.stringify({...JSON.parse(rule.action_json),obligation:{key:"paye-monthly-remittance",title:"Synthetic PAYE",evidence:[{label:"Synthetic receipt",type:"receipt"}]}})};
    db.prepare("INSERT INTO regulatory_rules VALUES(?,?,?,?)").run(candidate.id,candidate.rule_key,candidate.status,candidate.action_json);
    await persistAuditedPayeConfirmation(env,owner,"2026-10",deps);
    Object.assign(env,{APP_ENV:"staging",PAYE_CONFIRMATION_STAGING_ENABLED:"true",PAYE_SCHEDULER_STAGING_ENABLED:"true"});
    let n=0;const opts={id:()=> "synthetic-"+(++n),currentMonth:"2026-12"};
    assert.equal((await materializeConfirmedPayeStaging(env,"b",candidate,null,opts)).created,0);
    assert.equal((await materializeConfirmedPayeStaging(env,"a",candidate,null,opts)).created,1);
    assert.equal((await materializeConfirmedPayeStaging(env,"a",candidate,null,opts)).created,0);
    const ob=db.prepare("SELECT tenant_id,due_at,period_key FROM compliance_obligations").all();
    assert.deepEqual(ob.map(x=>[x.tenant_id,x.due_at,x.period_key]),[["a","2026-11-16","2026-10"]]);
    assert.equal(db.prepare("SELECT count(*) n FROM obligation_evidence_requirements WHERE tenant_id='a'").get().n,1);
    await persistAuditedPayeConfirmation(env,owner,"2026-11",deps);
    db.exec("CREATE TRIGGER fail_evidence BEFORE INSERT ON obligation_evidence_requirements BEGIN SELECT RAISE(ABORT,'synthetic evidence failure'); END;");
    await assert.rejects(materializeConfirmedPayeStaging(env,"a",candidate,null,opts),/synthetic evidence failure/);
    assert.equal(db.prepare("SELECT count(*) n FROM compliance_obligations").get().n,1);
  }finally{db.close();}
});
