import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
const source=readFileSync(new URL('../public/js/daily-report-money-v331.js',import.meta.url),'utf8');
class Element{
 constructor(tag){this.tagName=tag;this.children=[];this.attrs={};this.style={};this.dataset={};this.value='';this.isConnected=true;this.listeners={};this._text='';this.classList={contains:x=>x==='active'};}
 setAttribute(k,v){this.attrs[k]=String(v);if(k.startsWith('data-'))this.dataset[k.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=String(v);}
 getAttribute(k){return this.attrs[k]??null;}
 append(...nodes){for(const n of nodes){n.parentNode=this;this.children.push(n);}}
 prepend(n){n.parentNode=this;this.children.unshift(n);}
 insertBefore(n,ref){n.parentNode=this;this.children.splice(this.children.indexOf(ref),0,n);}
 appendChild(n){this.append(n);return n;}
 replaceChildren(...nodes){this.children=[];this._text='';this.append(...nodes);}
 set textContent(v){this.children=[];this._text=String(v);}
 get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}
 addEventListener(k,fn){this.listeners[k]=fn;}
 querySelector(selector){const matches=e=>selector.split(',').some(s=>s.startsWith('[')?e.getAttribute(s.slice(1,-1).split('=')[0])!==null:s.startsWith('.')?String(e.className||'').split(' ').includes(s.slice(1)):e.tagName===s);for(const c of this.children){if(matches(c))return c;const nested=c.querySelector(selector);if(nested)return nested;}return null;}
}
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const flush=async()=>{for(let i=0;i<24;i++)await Promise.resolve();};
const ops=(revenue=50)=>({date:'2026-12-30',branches:[{name:'Synthetic branch',revenue,submitted:1}],totals:{revenue},locationsReporting:1});
function harness(api,{date='2026-12-30'}={}){
 const view=new Element('section'),dateEl=new Element('input'),location=new Element('select');dateEl.value=date;
 const timers=new Map(),events={},requests=[];let timerId=0,ready;
 const document={readyState:'complete',visibilityState:'visible',getElementById:id=>({dailyreports:view,opsReportDate:dateEl,opsLocationFilter:location})[id],createElement:tag=>new Element(tag),addEventListener:(name,fn)=>{events[name]=fn;}};
 const window={apiJson:(path,options)=>{requests.push({path,options});return api(path,options);},addEventListener:(name,fn)=>{events[name]=fn;},whenThebeWorkspaceReady:fn=>{ready=fn;}};
 const context={document,window,Intl,Date,Number,String,Math,Object,Promise,Error,AbortController,queueMicrotask,store:{activeCompanyId:'synthetic-a'},currentWorkspaceRole:()=>context.role,role:'owner',setTimeout:(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId;},clearTimeout:id=>timers.delete(id)};
 vm.runInNewContext(source,context);
 return{start:async()=>{ready();await flush();},field:k=>view.querySelector('[data-report-money-'+k+']'),view,dateEl,location,context,events,requests,timers,window,expire:async()=>{for(const [id,t] of [...timers]){timers.delete(id);t.fn();}await flush();}};
}
test('revenue does not wait for optional finance',async()=>{
 const finance=deferred(),h=harness(path=>path.startsWith('/api/daily-reporting/')?Promise.resolve(ops()):finance.promise);await h.start();assert.match(h.field('total').textContent,/50/);assert.doesNotMatch(h.field('list').textContent,/Loading/);finance.resolve(null);await flush();
});
test('dashboard deadline settles unavailable without false zero',async()=>{
 const h=harness(()=>new Promise(()=>{}));await h.start();await h.expire();assert.equal(h.field('total').textContent,'Unavailable');assert.doesNotMatch(h.field('list').textContent,/Loading/);assert.match(h.field('list').textContent,/retry|Refresh/i);assert.equal(h.timers.size,0);
});
test('valid empty response displays zero and empty state',async()=>{
 const h=harness(path=>Promise.resolve(path.startsWith('/api/daily-reporting/')?{...ops(0),branches:[],locationsReporting:0}:null));await h.start();assert.match(h.field('total').textContent,/0/);assert.match(h.field('list').textContent,/No branch revenue/);
});
test('malformed data is unavailable',async()=>{const h=harness(()=>Promise.resolve({}));await h.start();assert.equal(h.field('total').textContent,'Unavailable');});
test('finance failure leaves revenue visible',async()=>{
 const h=harness(path=>path.startsWith('/api/daily-reporting/')?Promise.resolve(ops()):Promise.reject(Error('denied')));await h.start();assert.match(h.field('total').textContent,/50/);assert.equal(h.field('fnb').textContent,'Unavailable');
});
test('date hydration does not strand loading',async()=>{
 const dashboard=deferred(),h=harness(path=>path.startsWith('/api/daily-reporting/')?dashboard.promise:Promise.resolve(null),{date:''});await h.start();h.dateEl.value=new URL(h.requests[0].path,'https://example.invalid').searchParams.get('date');dashboard.resolve(ops());await flush();assert.match(h.field('total').textContent,/50/);
});
test('changed company discards old result and loads current scope',async()=>{
 const old=deferred();let count=0;const h=harness(path=>path.startsWith('/api/daily-reporting/')?(++count===1?old.promise:Promise.resolve(ops(90))):Promise.resolve(null));await h.start();h.context.store.activeCompanyId='synthetic-b';old.resolve(ops(50));await flush();assert.match(h.field('total').textContent,/90/);assert.doesNotMatch(h.field('total').textContent,/50/);
});
test('latest refresh wins and timers are released',async()=>{
 const old=deferred();let count=0;const h=harness(path=>path.startsWith('/api/daily-reporting/')?(++count===1?old.promise:Promise.resolve(ops(90))):Promise.resolve(null));await h.start();const fresh=h.window.ThebeReportMoney.refresh();await flush();old.resolve(ops(50));await fresh;await flush();assert.match(h.field('total').textContent,/90/);assert.equal(h.timers.size,0);
});
test('leaving view aborts reads and suppresses writes',async()=>{
 const old=deferred(),h=harness(path=>path.startsWith('/api/daily-reporting/')?old.promise:Promise.resolve(null));await h.start();h.view.classList.contains=()=>false;h.events['thebe:workspace-view-change']({detail:{id:'dashboard'}});old.resolve(ops());await flush();assert.doesNotMatch(h.field('total').textContent,/50/);assert.equal(h.requests[0].options?.signal?.aborted,true);assert.equal(h.timers.size,0);
});
test('retry after failure recovers',async()=>{
 let fail=true;const h=harness(path=>path.startsWith('/api/daily-reporting/')?(fail?Promise.reject(Error('temporary')):Promise.resolve(ops())):Promise.resolve(null));await h.start();assert.equal(h.field('total').textContent,'Unavailable');fail=false;await h.window.ThebeReportMoney.refresh();assert.match(h.field('total').textContent,/50/);
});
test('date and location changes trigger a fresh scoped read instead of accepting stale totals',async()=>{
 const old=deferred();let count=0;const h=harness(path=>path.startsWith('/api/daily-reporting/')?(++count===1?old.promise:Promise.resolve(ops(70))):Promise.resolve(null));await h.start();h.dateEl.value='2026-12-29';h.location.value='synthetic-location';old.resolve(ops(50));await flush();
 assert.match(h.field('total').textContent,/70/);const path=h.requests.filter(r=>r.path.startsWith('/api/daily-reporting/')).at(-1).path;assert.match(path,/date=2026-12-29&locationId=synthetic-location/);
});
test('role change restarts without showing prior owner review details',async()=>{
 const old=deferred();let count=0;const h=harness(path=>path.startsWith('/api/daily-reporting/')?(++count===1?old.promise:Promise.resolve(ops(80))):Promise.resolve(null));await h.start();h.context.role='manager';old.resolve({...ops(50),reviewOverview:{available:true,total:1,items:[{employee_name:'PRIOR OWNER DETAIL'}]}});await flush();
 assert.match(h.field('total').textContent,/80/);assert.doesNotMatch(h.view.textContent,/PRIOR OWNER DETAIL/);
});
test('late optional finance cannot replace a newer company connection status',async()=>{
 const old=deferred();let financeCalls=0;const h=harness(path=>path.startsWith('/api/daily-reporting/')?Promise.resolve(ops()):++financeCalls===1?old.promise:Promise.resolve({providers:[],items:[]}));await h.start();h.context.store.activeCompanyId='synthetic-b';const pending=h.window.ThebeReportMoney.refresh();await flush();old.resolve({items:[{providerKey:'fnb_bw_business',status:'connected'}]});await pending;await flush();assert.equal(h.field('fnb').textContent,'Not configured');
});
