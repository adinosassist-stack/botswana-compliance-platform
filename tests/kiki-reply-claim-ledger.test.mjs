import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createKikiReplyClaimLedger} from '../cloudflare/src/kiki-reply-claim-ledger.js';
const NOW=1000000000000, DIGEST='a'.repeat(64),OWNER={id:'owner-a',tenantId:'tenant-a',role:'owner'};
const schema=readFileSync(new URL('../docs/kiki-private-send-claims-candidate.sql',import.meta.url),'utf8');
const foundation=`CREATE TABLE tenants(id TEXT PRIMARY KEY); CREATE TABLE users(id TEXT PRIMARY KEY);
CREATE TABLE finance_customers(tenant_id TEXT,id TEXT PRIMARY KEY,status TEXT);
CREATE TABLE finance_invoices(id TEXT PRIMARY KEY,tenant_id TEXT,customer_id TEXT,status TEXT);`;
const existingConsentSchema=readFileSync(new URL('../cloudflare/migrations/067_v286_customer_relationships.sql',import.meta.url),'utf8');
const d1=db=>({prepare(sql){return{bind(...args){return{async run(){return {meta:{changes:Number(db.prepare(sql).run(...args).changes)}}}}}}}});
function fixture({channel='gmail',file=':memory:'}={}){
 const db=new DatabaseSync(file);db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;'+foundation+existingConsentSchema+schema);
 db.prepare('INSERT INTO tenants VALUES (?)').run('tenant-a');db.prepare('INSERT INTO users VALUES (?)').run('owner-a');
 db.prepare('INSERT INTO finance_customers VALUES (?,?,?)').run('tenant-a','customer','active');
 db.prepare('INSERT INTO customer_contacts (tenant_id,id,customer_id,contact_hash,channel,status,consent_status,consent_recorded_at,contact_value) VALUES (?,?,?,?,?,?,?,?,?)').run('tenant-a','contact','customer','c'.repeat(64),channel==='gmail'?'email':'whatsapp','active','opted_in','first','synthetic');
 db.prepare('INSERT INTO kiki_pilot_connection_state VALUES (?,?,?,?,?,?,?,?,?)').run('tenant-a','conn','owner-a',channel,'provider-account',2,1,1,NOW+600000);
 function approve(id='approval',selection='selection',message='inbound',digest=DIGEST){
  db.prepare('INSERT INTO kiki_reply_authorizations VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('tenant-a',id,'owner-a',selection,'conn',2,channel,'contact','customer','c'.repeat(64),'thread',message,digest,NOW-1000,NOW+600000,'approved');
 }
 approve();
 let time=NOW,verification={state:'approved_review_current',reviewDigest:DIGEST,claimBinding:{connectionId:'conn',connectionRevision:2,channel,providerAccountId:'provider-account',contactId:'contact',contactHash:'c'.repeat(64),customerId:'customer',threadId:'thread',messageId:'inbound',expiresAt:NOW+900000},sendAuthorized:false},seq=0,receiptTrusted=true;
 function ledger(database=db){return createKikiReplyClaimLedger({db:d1(database),recheckApproved:async()=>verification,verifyTransportReceipt:async()=>receiptTrusted,now:()=>time,randomId:()=> 'claim-'+(++seq)})}
 return {db,ledger,approve,close:()=>db.close(),setTime:t=>time=t,setVerification:x=>verification={...verification,...x},setBinding:x=>verification={...verification,claimBinding:{...verification.claimBinding,...x}},trustReceipt:x=>receiptTrusted=x,
  rows:()=>db.prepare('SELECT * FROM kiki_reply_send_claims ORDER BY id').all()};
}
const request={selectionId:'selection',approvalId:'approval'};
test('durable single claim across independent SQLite connections and different approvals for same inbound',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'kiki-claim-test-')),file=join(dir,'ledger.db'),f=fixture({file}),other=new DatabaseSync(file);
 try{
  const a=f.ledger(),b=f.ledger(other);const attempts=await Promise.all([a.claim(OWNER,request),b.claim(OWNER,request)]);
  assert.equal(attempts.filter(x=>x.state==='private_claim_recorded').length,1);
  assert.ok(attempts.every(x=>x.sendAuthorized===false));assert.equal(f.rows().length,1);
  f.approve('approval-2','selection-2');
  assert.equal((await b.claim(OWNER,{selectionId:'selection-2',approvalId:'approval-2'})).state,'held_or_already_claimed');
  assert.equal(f.rows().length,1);
 }finally{other.close();f.close();rmSync(dir,{recursive:true,force:true})}
});
test('contact opt-out then rapid reconsent permanently revokes prior approval',async()=>{
 const f=fixture();try{
  f.db.exec("UPDATE customer_contacts SET consent_status='opted_out'; UPDATE customer_contacts SET consent_status='opted_in';");
  assert.equal(f.db.prepare('SELECT status FROM kiki_reply_authorizations').get().status,'revoked');
  assert.equal((await f.ledger().claim(OWNER,request)).state,'held_or_already_claimed');assert.equal(f.rows().length,0);
 }finally{f.close()}
});
test('customer deactivation, expired approval, revised/disconnected account and altered digest are held atomically',async()=>{
 for(const mutate of [
  f=>f.db.exec("UPDATE finance_customers SET status='archived'"),
  f=>f.setTime(NOW+600000),
  f=>f.db.exec("UPDATE kiki_pilot_connection_state SET enabled=0,revision=3"),
  f=>f.db.exec("UPDATE kiki_pilot_connection_state SET revision=3"),
  f=>f.setVerification({state:'approved_review_current',reviewDigest:'b'.repeat(64),sendAuthorized:false})
 ]){const f=fixture();try{mutate(f);assert.equal((await f.ledger().claim(OWNER,request)).state,'held_or_already_claimed');assert.equal(f.rows().length,0)}finally{f.close()}}
});
test('non-owner, another tenant, another owner, missing review and caller-selected approval fail closed',async()=>{
 const f=fixture();try{
  await assert.rejects(f.ledger().claim({...OWNER,role:'manager'},request),/owner_required/);
  assert.equal((await f.ledger().claim({...OWNER,tenantId:'other'},request)).state,'held_or_already_claimed');
  assert.equal((await f.ledger().claim({...OWNER,id:'other'},request)).state,'held_or_already_claimed');
  assert.equal((await f.ledger().claim(OWNER,{...request,approvalId:'fake'})).state,'held_or_already_claimed');
  f.setVerification({state:'review_only',reviewDigest:DIGEST,sendAuthorized:false});
  await assert.rejects(f.ledger().claim(OWNER,request),/review_required/);assert.equal(f.rows().length,0);
 }finally{f.close()}
});
test('provider acceptance is not delivery; improper or duplicate settlement cannot change recorded state',async()=>{
 const f=fixture();try{
  const l=f.ledger(),c=await l.claim(OWNER,request);
  assert.equal((await l.beginTransport(OWNER,{...request,claimId:c.claimId,reviewDigest:c.reviewDigest})).state,'private_transport_started');
  assert.equal((await l.beginTransport(OWNER,{...request,claimId:c.claimId,reviewDigest:c.reviewDigest})).state,'held_or_already_started');
  const args={claimId:c.claimId,reviewDigest:c.reviewDigest,result:{kind:'accepted',providerMessageId:'provider-id'}};
  f.trustReceipt(false);await assert.rejects(l.recordOutcome(OWNER,args),/unverified_transport_receipt/);
  f.trustReceipt(true);assert.equal((await l.recordOutcome({...OWNER,tenantId:'other'},args)).state,'held_or_already_settled');
  assert.deepEqual(await l.recordOutcome(OWNER,args),{state:'provider_accepted',deliveryConfirmed:false,sendAuthorized:false});
  assert.equal((await l.recordOutcome(OWNER,{...args,result:{kind:'unknown'}})).state,'held_or_already_settled');
  assert.equal(f.rows()[0].provider_message_id,'provider-id');
 }finally{f.close()}
});
for(const kind of ['unknown','definitive_rejected'])test(kind+' outcome or crash cannot retry even with fresh approval',async()=>{
 const f=fixture({channel:'whatsapp'});try{
  const l=f.ledger(),c=await l.claim(OWNER,request);
  // A crash after claim and before a receipt must not be retried.
  assert.equal((await l.claim(OWNER,request)).state,'held_or_already_claimed');
  await l.beginTransport(OWNER,{...request,claimId:c.claimId,reviewDigest:c.reviewDigest});
  await l.recordOutcome(OWNER,{claimId:c.claimId,reviewDigest:c.reviewDigest,result:{kind}});
  f.approve('new','new-selection');
  assert.equal((await l.claim(OWNER,{selectionId:'new-selection',approvalId:'new'})).state,'held_or_already_claimed');
  assert.equal(f.rows()[0].state,kind);assert.equal(f.rows()[0].provider_message_id,null);
 }finally{f.close()}
});
test('storage guards prohibit replay by mutating approval, resetting claims or reusing a provider account',async()=>{
 const f=fixture();try{
  await f.ledger().claim(OWNER,request);
  assert.throws(()=>f.db.exec("UPDATE kiki_reply_authorizations SET review_digest='different'"),/immutable|CHECK/);
  assert.throws(()=>f.db.exec("UPDATE kiki_reply_send_claims SET state='claimed'"),/irreversible/);
  assert.throws(()=>f.db.exec("DELETE FROM kiki_reply_send_claims"),/delete_not_authorized/);
  assert.throws(()=>f.db.exec("UPDATE kiki_pilot_connection_state SET enabled=0"),/revision_invalid/);
  assert.throws(()=>f.db.prepare('INSERT INTO kiki_pilot_connection_state VALUES (?,?,?,?,?,?,?,?,?)').run('other','other','other','gmail','provider-account',1,1,1,NOW+600000),/UNIQUE/);
 }finally{f.close()}
});
test('verified review binding must match persisted approval claim scope even if digest matches',async()=>{
 for(const patch of [{messageId:'other-message'},{threadId:'other-thread'},{providerAccountId:'other-account'},{connectionRevision:3},{contactHash:'d'.repeat(64)}]){
  const f=fixture();try{f.setBinding(patch);assert.equal((await f.ledger().claim(OWNER,request)).state,'held_or_already_claimed');assert.equal(f.rows().length,0)}finally{f.close()}
 }
 const f=fixture();try{f.setBinding({expiresAt:NOW});await assert.rejects(f.ledger().claim(OWNER,request),/review_expired/);assert.equal(f.rows().length,0)}finally{f.close()}
});
test('dispatch start is a second durable CAS across independent connections; settlement cannot precede start',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'kiki-dispatch-test-')),file=join(dir,'ledger.db'),f=fixture({file}),other=new DatabaseSync(file);
 try{
  const a=f.ledger(),b=f.ledger(other),c=await a.claim(OWNER,request),args={...request,claimId:c.claimId,reviewDigest:c.reviewDigest};
  assert.equal((await a.recordOutcome(OWNER,{claimId:c.claimId,reviewDigest:c.reviewDigest,result:{kind:'accepted',providerMessageId:'fake'}})).state,'held_or_already_settled');
  const starts=await Promise.all([a.beginTransport(OWNER,args),b.beginTransport(OWNER,args)]);
  assert.equal(starts.filter(x=>x.state==='private_transport_started').length,1);
  assert.equal(f.rows()[0].state,'dispatch_started');
  assert.equal((await b.beginTransport(OWNER,args)).state,'held_or_already_started');
 }finally{other.close();f.close();rmSync(dir,{recursive:true,force:true})}
});
test('opt-out between claim and dispatch start is held even if review recheck returns stale fixture',async()=>{
 const f=fixture();try{
  const l=f.ledger(),c=await l.claim(OWNER,request);f.db.exec("UPDATE customer_contacts SET consent_status='opted_out'");
  assert.equal((await l.beginTransport(OWNER,{...request,claimId:c.claimId,reviewDigest:c.reviewDigest})).state,'held_or_already_started');
  assert.equal(f.rows()[0].state,'claimed');
 }finally{f.close()}
});
