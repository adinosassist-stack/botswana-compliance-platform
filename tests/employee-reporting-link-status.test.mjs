import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

function portal(request,token='a'.repeat(64)){
 const elements=new Map(),events={};
 const el=id=>{
  if(!elements.has(id))elements.set(id,{hidden:['reporterDailyForm','reporterPortalError','reporterRetryAccess'].includes(id),disabled:false,textContent:id.endsWith('Name')?'Checking…':'',value:'',children:[],listeners:{},classList:{toggle(){}},addEventListener(k,fn){this.listeners[k]=fn},querySelectorAll(){return []},replaceChildren(){this.children=[]},append(){},setAttribute(){}});
  return elements.get(id);
 };
 const context={CustomEvent:class {},location:{hash:'#report='+token},navigator:{onLine:true},document:{getElementById:el,addEventListener:(name,fn)=>{events[name]=fn}},window:{addEventListener(){},dispatchEvent(){},scrollTo(){}},BW:{api:{createClient:()=>({request})}}};
 vm.runInNewContext(readFileSync(new URL('../public/js/employee-reporting-portal.js',import.meta.url),'utf8'),context);
 events.DOMContentLoaded();
 return {el,settle:()=>new Promise(resolve=>setImmediate(resolve))};
}
function failed(p,retry){
 for(const id of ['reporterEmployeeName','reporterLocationName','reporterCompanyName'])assert.equal(p.el(id).textContent.includes('Checking'),false);
 assert.equal(p.el('reporterDailyForm').hidden,true);
 assert.equal(p.el('reporterPortalError').hidden,false);
 assert.equal(p.el('reporterRetryAccess').hidden,!retry);
}
test('incomplete link ends verification without an API request',async()=>{
 let calls=0;const p=portal(async()=>{calls++},'short');await p.settle();
 failed(p,false);assert.equal(calls,0);
});
for(const [code,status,retry] of [['reporting_link_invalid_or_expired',404,false],['daily_reporting_not_in_active_plan',402,false],['service_unavailable',503,true],['rate_limited',429,true],['network_error',0,true]]){
 test(`${code} ends verification and offers retry only when useful`,async()=>{
  const p=portal(async()=>{throw Object.assign(Error('Unavailable'),{code,status})});await p.settle();failed(p,retry);
 });
}
test('temporary failure can retry once at a time and recover without reloading',async()=>{
 let calls=0,resolve;
 const p=portal(async()=>{calls++;if(calls===1)throw Error('Network');return new Promise(done=>{resolve=done})});
 await p.settle();failed(p,true);
 const pending=p.el('reporterRetryAccess').listeners.click();
 p.el('reporterRetryAccess').listeners.click();
 assert.equal(calls,2,'repeated clicks cannot start overlapping verification');
 assert.equal(p.el('reporterDailyForm').hidden,true);
 resolve({employee:{name:'Synthetic Employee'},location:{name:'Synthetic Branch'},companyName:'Synthetic Company',reportDate:'2026-12-06'});
 await pending;await p.settle();
 assert.equal(p.el('reporterDailyForm').hidden,false);
 assert.equal(p.el('reporterPortalError').hidden,true);
 assert.equal(p.el('reporterRetryAccess').hidden,true);
 assert.equal(p.el('reporterEmployeeName').textContent,'Synthetic Employee');
});
test('verification retry preserves the verified date and revision for conflict-safe submission',async()=>{
 let accesses=0,submitted;
 const p=portal(async(path,options)=>{
  if(path.endsWith('/submit')){submitted=JSON.parse(options.body);return {reportId:'synthetic-report',revision:3};}
  if(++accesses===1)throw Error('Network');
  return {employee:{name:'Synthetic Employee'},location:{name:'Synthetic Branch'},companyName:'Synthetic Company',reportDate:'2026-12-06',currentReportDraft:{revisionCount:2,workSummary:'Existing report'}};
 });
 await p.settle();await p.el('reporterRetryAccess').listeners.click();await p.settle();
 p.el('reporterWorkSummary').value='Corrected report';
 await p.el('reporterDailyForm').listeners.submit({preventDefault(){}});
 assert.equal(submitted?.expectedRevision,2);
 assert.equal(submitted?.reportDate,'2026-12-06');
 assert.equal(submitted?.workSummary,'Corrected report');
});
