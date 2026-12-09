import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {handleEmployeeCashStaff,handleEmployeeCashManager} from '../../cloudflare/src/employee-cash.js';
import {reportingToday} from '../../public/js/employee-daily-report-model.mjs';
export const TENANT='11111111-1111-4111-8111-111111111111',OTHER='22222222-2222-4222-8222-222222222222';
export const EMP='aaaaaaaa-1111-4111-8111-111111111111',FOREIGN='bbbbbbbb-2222-4222-8222-222222222222',OWNER='cccccccc-1111-4111-8111-111111111111',BRANCH='dddddddd-1111-4111-8111-111111111111';
export const date=reportingToday(),before=days=>{const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-days);return d.toISOString().slice(0,10);};
export function fixture(t){
 const sql=new DatabaseSync(':memory:');
 sql.exec("PRAGMA foreign_keys=ON;CREATE TABLE tenants(id TEXT PRIMARY KEY);CREATE TABLE users(id TEXT PRIMARY KEY);CREATE TABLE employees(id TEXT PRIMARY KEY,tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,status TEXT,full_name TEXT);CREATE TABLE operating_locations(id TEXT PRIMARY KEY,tenant_id TEXT,name TEXT,active INTEGER);CREATE TABLE employee_reporting_access(tenant_id TEXT,employee_id TEXT,location_id TEXT,status TEXT,expires_at TEXT);CREATE TABLE finance_transactions(id TEXT PRIMARY KEY,tenant_id TEXT,amount_minor INTEGER)");
 for(const name of ['20261118_employee_cash_reports.sql','20261209_employee_daily_cash_reports.sql'])sql.exec(readFileSync(new URL('../../cloudflare/migrations/'+name,import.meta.url),'utf8'));
 sql.prepare('INSERT INTO tenants VALUES(?)').run(TENANT);sql.prepare('INSERT INTO tenants VALUES(?)').run(OTHER);sql.prepare('INSERT INTO users VALUES(?)').run(OWNER);
 sql.prepare("INSERT INTO employees VALUES(?,?,'active','Alice')").run(EMP,TENANT);sql.prepare("INSERT INTO employees VALUES(?,?,'active','Bob')").run(FOREIGN,OTHER);
 sql.prepare("INSERT INTO operating_locations VALUES(?,?,'Gaborone',1)").run(BRANCH,TENANT);
 sql.prepare("INSERT INTO employee_reporting_access VALUES(?,?,?,'active','2099-12-31')").run(TENANT,EMP,BRANCH);
 let beforeBatch=null,batchQueue=Promise.resolve();
 const DB={prepare(statement){return {bind(...args){const q=sql.prepare(statement);return {first:async()=>q.get(...args)||null,all:async()=>({results:q.all(...args)}),run:async()=>{if(/RETURNING/.test(statement)){const results=q.all(...args);return {results,meta:{changes:results.length}};}const r=q.run(...args);return {results:[],meta:{changes:Number(r.changes)}};}};}};},async batch(statements){const job=batchQueue.then(async()=>{if(beforeBatch){const hook=beforeBatch;beforeBatch=null;hook();}sql.exec('BEGIN');try{const out=[];for(const q of statements)out.push(await q.run());sql.exec('COMMIT');return out;}catch(e){sql.exec('ROLLBACK');throw e;}});batchQueue=job.catch(()=>{});return job;}};
 const env={DB,THEBE_EMPLOYEE_CASH_ENABLED:'true',THEBE_EMPLOYEE_DAILY_REPORTS_ENABLED:'true'};
 const staff={tenant_id:TENANT,employee_id:EMP,account_id:'alice',csrf_token:'staff-csrf'},owner={tenant_id:TENANT,user_id:OWNER,role:'owner',csrf_token:'owner-csrf'};
 async function call(path,{method='GET',body,actor=path.startsWith('/public')?staff:owner,validCsrf=true}={}){
  const url=new URL(path,'https://test.invalid'),request=new Request(url,{method,headers:{'content-type':'application/json',...(validCsrf?{'x-staff-csrf':'staff-csrf','x-csrf-token':'owner-csrf'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const base={request,url,env,id:randomUUID,json:(body,status=200,headers={})=>Response.json(body,{status,headers}),readJson:async r=>r.json(),isCsrfValid:(r,s)=>r.headers.get('x-staff-csrf')===s.csrf_token};
  const res=path.startsWith('/public')?await handleEmployeeCashStaff({...base,staff:actor}):await handleEmployeeCashManager({...base,auth:actor});return {status:res.status,body:await res.json()};
 }
 t.after(()=>sql.close());return {sql,env,staff,owner,call,race:fn=>{beforeBatch=fn;}};
}
