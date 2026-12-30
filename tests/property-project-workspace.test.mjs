import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
const source=readFileSync(new URL('../public/js/property-construction-v311.js',import.meta.url),'utf8');
class Element{
 constructor(tag){this.tagName=tag;this.children=[];this.events={};this.value='';this.checked=false;this.open=false;this.disabled=false;this.textContent=''}
 append(...nodes){this.children.push(...nodes)}
 replaceChildren(...nodes){this.children=nodes}
 setAttribute(){}
 addEventListener(name,fn){this.events[name]=fn}
 async fire(name){return this.events[name]?.()}
}
const walk=(node,test)=>[...(test(node)?[node]:[]),...node.children.flatMap(n=>walk(n,test))];
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture({pilot=true,existing=false}={}){
 const requests=[],root=new Element('root');let identity={user:{id:'owner-a',tenantId:'a',role:'owner',onboardingComplete:true},csrfToken:'csrf-a'};
 let saved=existing,project={id:"p1",status:"planned",revision:1},schedule={revision:0,projectRevision:null,tasks:[]},diary=[];
 const fetch=async(path,options)=>{
  requests.push({path,options});
  if(path==='/api/auth/me')return Response.json(identity);
  if(path==='/api/property/projects'&&!options.method)return pilot?Response.json({ok:true,items:saved?[{id:'p1',quote_id:'q1',quote_revision:3,total_minor:12345,status:project.status,revision:project.revision}]:[],nextCursor:null}):Response.json({error:'disabled'},{status:404});
  if(path==='/api/quotation/documents')return Response.json({items:[{id:'draft',kind:'quote',status:'draft',number:'DRAFT',revision:1,total_minor:10},{id:'q1',kind:'quote',status:'issued',number:'QT-1',revision:3,total_minor:12345}]});
  if(path.endsWith('/acceptance'))return Response.json({ok:true,quoteId:'q1',quoteRevision:3,totalMinor:12345,status:'accepted',attestation:'owner_recorded'});
  if(path==='/api/property/projects'&&options.method==='POST'){saved=true;return Response.json({ok:true,project:{id:'p1',quote_id:'q1',quote_revision:3,total_minor:12345}});}
  if(path==='/api/property/projects/p1/schedule'){
   if(options.method==='POST'){const body=JSON.parse(options.body);assert.equal(body.projectRevision,project.revision);assert.equal(body.revision,schedule.revision);schedule={revision:body.revision+1,projectRevision:body.projectRevision,tasks:body.tasks};return Response.json({ok:true,schedule})}
   return Response.json({ok:true,project,schedule});
  }
  if(path==='/api/property/projects/p1/status'&&options.method==='POST'){const body=JSON.parse(options.body);assert.equal(body.revision,project.revision);project={...project,status:body.status,revision:project.revision+1};return Response.json({ok:true,project})}
  if(path==='/api/property/projects/p1/diary'){
   if(options.method==='POST'){const d=JSON.parse(options.body);assert.equal(d.projectRevision,project.revision);diary.push({id:d.entryId,date:d.date,progress:d.progress,notes:d.notes});return Response.json({ok:true,entry:diary.at(-1)})}
   return Response.json({ok:true,project,items:diary,nextCursor:null});
  }
  throw Error('unexpected path');
 };
 const sandbox={window:{fetch,crypto:webcrypto,whenThebeWorkspaceReady(){}},document:{createElement:tag=>new Element(tag)},Intl,console};
 // Expose the exact private mounting function solely inside the synthetic test VM.
 vm.runInNewContext(source.replace('  function mountProperty(){','  global.testMount=mountProjectPilot;\n  function mountProperty(){'),sandbox);
 sandbox.window.testMount(root);
 const find=(tag,label)=>walk(root,n=>n.tagName===tag&&(label===undefined||n.textContent===label))[0];
 const panel=find('details'),load=find('button','Load issued quotations and projects'),record=find('button','Record acceptance'),create=find('button','Create saved project'),select=find('select'),inputs=walk(root,n=>n.tagName==='input');
 return {requests,panel,load,record,create,select,evidence:inputs[0],confirm:inputs[1],root,find,field:label=>walk(root,n=>n.tagName==="label"&&n.children[0]?.textContent===label)[0]?.children[1],changeIdentity:()=>{identity={user:{id:'owner-b',tenantId:'b',role:'owner',onboardingComplete:true},csrfToken:'csrf-b'}}};
}
test('mount and opening never call the server; disabled pilot does not fetch quotations',async()=>{
 const f=fixture({pilot:false});assert.equal(f.requests.length,0);
 f.panel.open=true;await f.panel.fire('toggle');assert.equal(f.requests.length,0);
 await f.load.fire('click');assert.equal(f.requests.some(r=>r.path==='/api/quotation/documents'),false);
 assert.equal(f.record.disabled,true);assert.equal(f.create.disabled,true);
});
test('only selected issued quote can be explicitly attested and converted',async()=>{
 const f=fixture();f.panel.open=true;await f.load.fire('click');
 assert.equal(f.select.children.length,2);assert.equal(f.select.children[1].textContent,'QT-1 · 123.45 BWP · revision 3');
 f.select.value='1';await f.select.fire('change');assert.equal(f.record.disabled,true);
 f.evidence.value='evidence-1';await f.evidence.fire('input');f.confirm.checked=true;await f.confirm.fire('change');
 assert.equal(f.record.disabled,false);assert.equal(f.create.disabled,true);
 await f.record.fire('click');await tick();assert.equal(f.create.disabled,false);
 const first=f.requests.find(r=>r.options.method==='POST');assert.deepEqual(JSON.parse(first.options.body),{quoteId:'q1',revision:3,totalMinor:12345,evidenceRef:'evidence-1'});assert.equal(first.options.headers['x-csrf-token'],'csrf-a');
 await f.create.fire('click');await tick();
 const posts=f.requests.filter(r=>r.options.method==='POST');assert.equal(posts.length,2);assert.deepEqual(JSON.parse(posts[1].options.body),{quoteId:'q1',revision:3,totalMinor:12345});
 assert.equal(f.create.disabled,true);assert.equal(walk(f.root,n=>n.tagName==='li')[0].textContent.includes('planned'),true);
});
test('session change denies mutation and clears selection; closed panel clears evidence',async()=>{
 const f=fixture();f.panel.open=true;await f.load.fire('click');f.select.value='1';await f.select.fire('change');f.evidence.value='e1';await f.evidence.fire('input');f.confirm.checked=true;await f.confirm.fire('change');
 f.changeIdentity();await f.record.fire('click');await tick();assert.equal(f.requests.some(r=>r.options.method==='POST'),false);assert.equal(f.evidence.value,'');assert.equal(f.create.disabled,true);
 f.panel.open=false;await f.panel.fire('toggle');assert.equal(f.select.children.length,0);
});

test('saved project controls load authoritative revisions, append schedule, start and save diary',async()=>{
 const f=fixture({existing:true});f.panel.open=true;await f.load.fire('click');
 const project=f.field('Saved project');project.value='p1';await project.fire('change');await f.find('button','Open project').fire('click');
 const title=f.field('Task name'),start=f.field('Start date'),end=f.field('End date');
 title.value='Prepare site';start.value='2027-01-04';end.value='2027-01-05';await title.fire('input');
 const addTask=f.find('button','Add scheduled task');assert.equal(addTask.disabled,false);await addTask.fire('click');
 const schedule=f.requests.find(r=>r.path.endsWith('/schedule')&&r.options.method==='POST');
 assert.equal(JSON.parse(schedule.options.body).tasks[0].title,'Prepare site');assert.equal(JSON.parse(schedule.options.body).revision,0);
 assert.equal(f.find('button','Save diary entry').disabled,true);
 const reason=f.field('Reason for status change');reason.value='Site ready';await reason.fire('input');await f.find('button','Start project').fire('click');
 assert.ok(f.find('button','Pause project'));
 const date=f.field('Report date'),progress=f.field('Progress (%)'),notes=f.field('Site notes');
 date.value='2027-01-04';progress.value='10';notes.value='Preparation underway';await notes.fire('input');
 await f.find('button','Save diary entry').fire('click');
 const diary=f.requests.find(r=>r.path.endsWith('/diary')&&r.options.method==='POST');assert.equal(JSON.parse(diary.options.body).projectRevision,2);
 assert.equal(JSON.parse(diary.options.body).progress,10);assert.equal(diary.options.headers['x-csrf-token'],'csrf-a');
 assert.ok(walk(f.root,n=>n.tagName==='li').some(n=>n.textContent.includes('Preparation underway')));
});
test('scope change before project mutation clears details and sends no operational write',async()=>{
 const f=fixture({existing:true});f.panel.open=true;await f.load.fire('click');const project=f.field('Saved project');
 project.value='p1';await project.fire('change');await f.find('button','Open project').fire('click');
 const reason=f.field('Reason for status change');reason.value='Site ready';await reason.fire('input');f.changeIdentity();
 await f.find('button','Start project').fire('click');
 assert.equal(f.requests.some(r=>r.options.method==='POST'),false);assert.equal(reason.value,'');assert.equal(project.children.length,0);
});
