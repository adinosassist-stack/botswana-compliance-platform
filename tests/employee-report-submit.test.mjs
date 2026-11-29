import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

function portal(){
 const nodes=new Map();let ready;const requests=[];
 class Element{
  constructor(){this.value='';this.checked=false;this.disabled=false;this.hidden=false;this.textContent='';this.children=[];this.listeners={};}
  addEventListener(type,fn){this.listeners[type]=fn;}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){this.children=items;}
  get options(){return this.children;}
  querySelectorAll(selector){return selector==='button'?controls.slice(-2):controls;}
  reset(){for(const control of controls){control.value='';control.checked=false;}}
  focus(){}
 }
 const get=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id)};
 const ids=['staffReportLocation','staffReportDate','staffReportWork','staffReportWins','staffReportBlockers','staffReportIncidents','staffReportPlan','staffReportAttention','staffReportReset','save'];
 const controls=ids.map(get);
 const context=vm.createContext({URL,Date,location:{href:'https://example.test/staff/#invite=test',hash:'#invite=test',pathname:'/staff/'},document:{getElementById:get,createElement:()=>new Element(),addEventListener:(_,fn)=>{ready=fn}},BW:{api:{createClient:()=>({request:(path,options)=>{
  if(options.method==='POST'&&path.endsWith('/reports'))return new Promise((resolve,reject)=>requests.push({resolve,reject,body:JSON.parse(options.body)}));
  return Promise.resolve(path.endsWith('/reports')?{reportDate:'2026-11-29',assignedLocations:[{id:'branch',name:'Branch'}],items:[]}:{});
 }})}}});
 vm.runInContext(readFileSync(process.env.STAFF_PORTAL_SOURCE||new URL('../public/js/employee-self-service-portal.js',import.meta.url),'utf8'),context);ready();
 get('staffReportLocation').value='branch';get('staffReportDate').value='2026-11-29';get('staffReportWork').value='Original draft';
 const submit=()=>get('staffReportForm').listeners.submit({preventDefault(){}});
 return {get,controls,requests,submit};
}
test('pending report locks every field and ignores duplicate submits until save finishes',async()=>{
 const p=portal();const pending=p.submit();
 assert.equal(p.requests.length,1);
 assert.ok(p.controls.every(c=>c.disabled),'typing, branch changes and clearing must be unavailable while saving');
 const duplicate=p.submit();assert.equal(p.requests.length,1);
 p.requests[0].resolve({});await pending;await duplicate;
 assert.ok(p.controls.every(c=>!c.disabled));
 assert.equal(p.get('staffReportWork').value,'');
 assert.equal(p.get('staffReportResult').textContent,'Report saved.');
});
test('failed save retains draft, restores existing disabled state and allows a retry',async()=>{
 const p=portal();p.get('staffReportWins').disabled=true;
 const pending=p.submit();p.requests[0].reject(Error('Conflict'));await pending;
 assert.equal(p.get('staffReportWork').value,'Original draft');
 assert.equal(p.get('staffReportWins').disabled,true);
 assert.equal(p.get('staffReportWork').disabled,false);
 assert.match(p.get('staffReportResult').textContent,/draft has been retained/);
 const retry=p.submit();assert.equal(p.requests.length,2);p.requests[1].resolve({});await retry;
});
test('sign-out releases pending controls and stale response cannot clear the next draft',async()=>{
 const p=portal();const pending=p.submit();
 await p.get('staffSignOut').listeners.click();
 assert.ok(p.controls.every(c=>!c.disabled));
 p.get('staffReportForm').hidden=false;p.get('staffReportWork').value='Next session draft';
 const next=p.submit();assert.equal(p.requests.length,2);
 p.requests[0].resolve({});await pending;
 assert.equal(p.get('staffReportWork').value,'Next session draft');
 assert.ok(p.controls.every(c=>c.disabled),'old request must not unlock the new submission');
 p.requests[1].reject(Error('Retry later'));await next;
 assert.equal(p.get('staffReportWork').value,'Next session draft');
 assert.ok(p.controls.every(c=>!c.disabled));
});
