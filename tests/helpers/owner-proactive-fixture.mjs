import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {fixture,TENANT,OTHER,EMP,OWNER,BRANCH,date} from './employee-daily-cash-fixture.mjs';
import {handleOwnerProactiveAttention,businessClock} from '../../cloudflare/src/owner-proactive-attention.js';
export {TENANT,OTHER,EMP,OWNER,BRANCH,date};
export function proactiveFixture(t){
 const f=fixture(t),sql=f.sql;
 sql.exec(readFileSync(new URL('../../cloudflare/migrations/057_v157_business_memory_money_intelligence.sql',import.meta.url),'utf8'));
 sql.exec(readFileSync(new URL('../../cloudflare/migrations/049_v108_finance_receivables.sql',import.meta.url),'utf8'));
 sql.exec(readFileSync(new URL('../../docs/sql/quotation-commercial-workflow-CANDIDATE.sql',import.meta.url),'utf8'));
 sql.exec("CREATE TABLE memberships(tenant_id TEXT,user_id TEXT,role TEXT,status TEXT);CREATE TABLE employee_portal_accounts(tenant_id TEXT,employee_id TEXT,status TEXT);CREATE TABLE notification_outbox(id TEXT PRIMARY KEY,tenant_id TEXT,recipient_ref TEXT,channel TEXT,template_key TEXT,subject TEXT,payload_json TEXT,status TEXT DEFAULT 'queued',dedupe_key TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);CREATE UNIQUE INDEX outbox_dedupe ON notification_outbox(tenant_id,channel,recipient_ref,dedupe_key) WHERE dedupe_key IS NOT NULL AND recipient_ref IS NOT NULL;");
 sql.prepare("INSERT INTO memberships VALUES(?,?,'owner','active')").run(TENANT,OWNER);
 f.env.THEBE_PROACTIVE_ALERTS_ENABLED='true';f.env.QUOTATION_COMMERCIAL_ENABLED='true';
 const now=new Date(date+'T17:00:00Z');
 async function attention(suffix='',{method='GET',body,actor=f.owner,validCsrf=true,at=now}={}){
  const url=new URL('/api/ai/operator/attention'+suffix,'https://test.invalid');const request=new Request(url,{method,headers:{origin:url.origin,'content-type':'application/json',...(validCsrf?{'x-csrf-token':actor?.csrf_token||''}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const response=await handleOwnerProactiveAttention(request,{env:f.env,auth:actor,now:at});return {status:response.status,body:await response.json()};
 }
 const settings={enabled:true,scheduleEnabled:true,tradingDays:[0,1,2,3,4,5,6],closingTime:'18:00',reportDeadline:'18:30',quietStart:'20:00',quietEnd:'06:00',quoteFollowUpDays:7,topics:['cash_variance','missing_report','overdue_invoice','quote_followup','closing_reminder']};
 async function optIn(extra={},actor=f.owner){const current=await attention('',{actor});return attention('/settings',{method:'POST',actor,body:{expectedSettingsId:current.body.settingsId,settings:{...settings,...extra}}});}
 function invoice({tenant=TENANT,total=100000,allocated=0}={}){
  const customer=randomUUID(),id=randomUUID();sql.prepare("INSERT INTO finance_customers(id,tenant_id,name,status) VALUES(?,?,?,'active')").run(customer,tenant,'Synthetic customer');
  sql.prepare("INSERT INTO finance_invoices(id,tenant_id,customer_id,invoice_number,issued_on,due_on,total_minor,status,created_by_user_id) VALUES(?,?,?,'INV-TEST',?,?,?,'issued',?)").run(id,tenant,customer,'2026-01-01','2026-01-02',total,OWNER);
  if(allocated){const transaction=randomUUID();sql.prepare('INSERT INTO finance_transactions VALUES(?,?,?)').run(transaction,tenant,allocated);sql.prepare("INSERT INTO finance_invoice_allocations(id,tenant_id,invoice_id,transaction_id,amount_minor,entry_type,created_by_user_id) VALUES(?,?,?,?,?,'apply',?)").run(randomUUID(),tenant,id,transaction,allocated,OWNER);}
  return id;
 }
 return {...f,attention,optIn,settings,invoice,now,clock:businessClock(now)};
}
