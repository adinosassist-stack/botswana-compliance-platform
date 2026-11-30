import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
const runtime=readFileSync(new URL('../public/js/workspace-runtime-20261001b.js',import.meta.url),'utf8');
const loader=readFileSync(new URL('../public/js/employee-workflow-people-loader.js',import.meta.url),'utf8');
const entry=readFileSync(new URL('../cloudflare/src/production-entry.js',import.meta.url),'utf8');
const manager=readFileSync(new URL('../public/js/employee-self-service-manager.js',import.meta.url),'utf8');
const settle=()=>new Promise(resolve=>setImmediate(resolve));

function fixture({allowed=true,visible=true,onMount=()=>{}}={}){
 const attached=[],imports=[],requests=[],events={};
 const people={hidden:!visible,isConnected:true,hasAttribute(){return false;},getAttribute(){return null;},getClientRects(){return this.hidden?[]:[1];},appendChild(node){attached.push(node);}};
 const client={async request(path){requests.push(path);throw Error('AI workflow API must not gate employee work');}};
 const doc={readyState:'complete',addEventListener(name,fn){events[name]=fn;},getElementById:id=>id==='peopleops'?people:null,createElement(){return {ownerDocument:doc};}};
 runInNewContext(loader.replaceAll('import(', 'loadModule('),{
  document:doc,window:{BW:{api:{createClient:()=>client}},addEventListener(name,fn){events[name]=fn;}},
  performance,console,queueMicrotask,
  loadModule:async path=>{
   imports.push(path);assert.equal(path,'/js/employee-self-service-manager.js');
   return {async mountStaffManager(host,options){assert.equal(options.client,client);onMount(people);host.textContent='Employee work & approvals';return allowed;}};
  }
 });
 return {attached,imports,requests,events,people};
}

test('People mounts employee work & approvals without AI workflow permission or modules',async()=>{
 const f=fixture();await settle();
 assert.deepEqual(f.imports,['/js/employee-self-service-manager.js']);
 assert.deepEqual(f.requests,[]);
 assert.equal(f.attached.length,1);assert.equal(f.attached[0].id,'employee-self-service-manager');
 assert.equal(f.attached[0].textContent,'Employee work & approvals');
 f.events['thebe:workspace-view-change']();await settle();assert.equal(f.attached.length,1);
});
test('disabled or unauthorized employee work stays hidden',async()=>{
 const f=fixture({allowed:false});await settle();assert.equal(f.attached.length,0);
 assert.match(manager,/initial=await client\.request\("\/api\/employee-self-service\/tasks"\)/);
 assert.match(manager,/catch\{return false\}/);
});
test('hidden People does not load panels; navigation mounts work when visible',async()=>{
 const f=fixture({visible:false});await settle();assert.equal(f.imports.length,0);
 f.people.hidden=false;f.events['thebe:workspace-view-change']();await settle();assert.equal(f.attached.length,1);
});
test('navigation away during staff permission load cannot append a stale panel',async()=>{
 const f=fixture({onMount(people){people.hidden=true;}});await settle();assert.equal(f.attached.length,0);
});
test('AI workflow builder and proposal review queue are removed from People loader',()=>{
 assert.doesNotMatch(loader,/employee-workflow-panel|employee-proposal-review-panel|employee-ai-workflow|employee-ai-proposal|\/api\/employee-workflows/);
 assert.match(manager,/Employee work & approvals/);
});
test('existing progressive loading and central API wiring remain',()=>{
 assert.match(runtime,/Promise\.allSettled\(\[apiJson\("\/api\/employees"\)/);
 assert.ok(entry.includes('employee-workflow-people-loader.js'));
 assert.ok(loader.includes('BW?.api?.createClient'));assert.ok(!loader.includes('fetch('));
 assert.match(runtime,/dispatchEvent\?\.\(new CustomEvent\("thebe:workspace-view-change"/);
 assert.match(loader,/window\.addEventListener\("thebe:workspace-view-change",mountWhenReady\)/);
 assert.ok(loader.includes('addEventListener("keydown"'));
});
test('slow staff mounts are measured without timers or startup changes',()=>{
 assert.match(loader,/const durationMs=Math\.round\(performance\.now\(\)-startedAt\)/);
 assert.match(loader,/if\(durationMs>=1500\)console\.warn\("employee_staff_manager_slow_mount",\{durationMs\}\)/);
 assert.match(loader,/finally\{\s*loading=false;/);
 assert.doesNotMatch(loader,/setTimeout\(mountWhenReady/);
});
