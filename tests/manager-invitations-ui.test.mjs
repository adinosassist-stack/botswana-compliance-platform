import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
const source=fs.readFileSync(new URL('../public/js/manager-invitations-owner.js',import.meta.url),'utf8');
test('unmounted invitation view delegates authorization to server and escapes email as DOM property',()=>{
  assert.match(source,/ownerConfirmed!==true/);
  assert.match(source,/request\(\{email:address,branch:select.value\}\)/);
  assert.match(source,/status\.textContent/);
  assert.doesNotMatch(source,/innerHTML|localStorage|sessionStorage/);
  assert.doesNotMatch(source,/fetch\(/);
});


test('manager suspension requires a second deliberate click and offers cancellation without browser dialogs',()=>{
 const ownerEntry=fs.readFileSync(new URL('../public/js/manager-invite-owner-entry.js',import.meta.url),'utf8');
 assert.match(ownerEntry,/button\('Confirm suspension'/);
 assert.match(ownerEntry,/button\('Cancel suspension'/);
 assert.match(ownerEntry,/suspendButton\.hidden=true/);
 assert.match(ownerEntry,/suspendButton\.hidden=false/);
 assert.doesNotMatch(ownerEntry,/\b(?:alert|confirm|prompt)\s*\(/);
});

import vm from 'node:vm';
class DashboardElement {
 constructor(tag='div'){this.tag=tag;this.children=[];this.listeners={};this.value='';this.disabled=false;this.text='';this.attributes={};}
 set textContent(v){this.text=String(v);this.children=[];}
 get textContent(){return this.text+this.children.map(x=>x.textContent).join(' ');}
 append(...xs){this.children.push(...xs);}
 replaceChildren(...xs){this.text='';this.children=xs;}
 setAttribute(k,v){this.attributes[k]=v;}
 addEventListener(k,v){this.listeners[k]=v;}
 querySelectorAll(tag){return this.children.flatMap(x=>[...(x.tag===tag?[x]:[]),...x.querySelectorAll(tag)]);}
 focus(){}
 async fire(type='click'){await this.listeners[type]?.();}
}
async function dashboard({post,failRefresh=false,failPost=false}={}){
 const nodes=Object.fromEntries(['status','locations','totals','reports','reportBranch','reportDay','reportMode','reportFilterStatus','refreshReports','reviewFeedback','clearFilters'].map(x=>[x,new DashboardElement()]));nodes.reportMode.value='all';
 const posts=[];
 const context=vm.createContext({document:{querySelector:s=>nodes[s.slice(1)],createElement:tag=>new DashboardElement(tag)},Option:class extends DashboardElement{constructor(label,value){super('option');this.textContent=label;this.value=value;}},window:{BW:{api:{createClient:()=>({request:async(path,options)=>{
 if(options?.method==='POST'){posts.push(JSON.parse(options.body));await post;if(failPost)throw Error('ambiguous');return {ok:true};}
 if(posts.length&&failRefresh)throw Error('offline');
 if(path==='/api/auth/me')return {user:{role:'manager'},csrfToken:'synthetic'};
 if(path.endsWith('my-dashboard'))return {scope:'assigned_locations_only',locations:[{id:'a',name:'Gaborone'}],reports:1};
 return {reviewEnabled:true,reports:[{id:'report-a',location_id:'a',employee_name:'Synthetic employee',review_status:'pending',revision_count:0}]};
 }})}}}});
 vm.runInContext(fs.readFileSync(new URL('../public/js/manager-invite-dashboard.js',import.meta.url),'utf8'),context);
 await new Promise(resolve=>setImmediate(resolve));return {nodes,posts};
}
test('filter redraw cannot submit a second decision while the first is pending',async()=>{
 let release;const post=new Promise(resolve=>{release=resolve;});const x=await dashboard({post});
 const pending=x.nodes.reports.querySelectorAll('button')[1].fire();
 await x.nodes.reportMode.fire('change');
 const duplicate=x.nodes.reports.querySelectorAll('button')[1].fire();
 const count=x.posts.length;release();await Promise.all([pending,duplicate]);assert.equal(count,1);
});
test('confirmed decision remains visible when the following refresh fails',async()=>{
 const x=await dashboard({failRefresh:true});await x.nodes.reports.querySelectorAll('button')[1].fire();
 assert.match(x.nodes.reviewFeedback.textContent,/approved/i);
 assert.match(x.nodes.status.textContent,/unavailable/);assert.equal(x.nodes.reports.children.length,0);
});
test('clear filters resets location, day and mode together',async()=>{
 const x=await dashboard();x.nodes.reportBranch.value='a';x.nodes.reportDay.value='2026-11-30';x.nodes.reportMode.value='issues';
 await x.nodes.clearFilters.fire();
 assert.equal(x.nodes.reportBranch.value,'');assert.equal(x.nodes.reportDay.value,'');assert.equal(x.nodes.reportMode.value,'all');
 assert.match(x.nodes.reportFilterStatus.textContent,/1 of 1/);
});

test('unconfirmed write cannot be retried by redrawing filters; a fresh read is required',async()=>{
 const x=await dashboard({failPost:true});await x.nodes.reports.querySelectorAll('button')[1].fire();
 await x.nodes.reportMode.fire('change');await x.nodes.reports.querySelectorAll('button')[1].fire();
 assert.equal(x.posts.length,1);assert.match(x.nodes.reviewFeedback.textContent,/not confirmed/);
 await x.nodes.refreshReports.fire();assert.equal(x.nodes.reports.querySelectorAll('button')[1].disabled,false);
});
