import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {createHmac,randomUUID} from 'node:crypto';
import {authenticateWorkspaceSession} from '../cloudflare/src/worker.js';
import {proactiveFixture} from './helpers/owner-proactive-fixture.mjs';
const {chromium}=createRequire(join(process.env.EMPLOYEE_BROWSER_ENGINE_ROOT||'/opt/codex/cua_node/lib','owner-proactive.cjs'))('playwright');
let browser;
test.before(async()=>{browser=await chromium.launch({headless:true,...(process.env.EMPLOYEE_CHROMIUM_EXECUTABLE?{executablePath:process.env.EMPLOYEE_CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox']});});
test.after(async()=>browser?.close());
async function site(t,{optIn=false,signedIn=false}={}){
 const f=proactiveFixture(t);f.invoice({allocated:25000});if(optIn)await f.optIn({topics:['overdue_invoice']});
 const token=signedIn?randomUUID():null;
 if(signedIn){
  f.env.SESSION_SECRET=randomUUID();
  f.sql.exec(`ALTER TABLE tenants ADD COLUMN name TEXT;
   ALTER TABLE users ADD COLUMN email TEXT;
   ALTER TABLE users ADD COLUMN display_name TEXT;
   ALTER TABLE users ADD COLUMN onboarding_complete INTEGER DEFAULT 1;
   ALTER TABLE users ADD COLUMN session_generation INTEGER DEFAULT 0;
   CREATE TABLE sessions(token_hash TEXT PRIMARY KEY,user_id TEXT,tenant_id TEXT,role TEXT,public_id TEXT,
    csrf_token TEXT,created_at TEXT,last_seen_at TEXT,expires_at TEXT,session_generation INTEGER);`);
  const hash=createHmac('sha256',f.env.SESSION_SECRET).update(token).digest('hex');
  f.sql.prepare("INSERT INTO sessions VALUES(?,?,?,'owner','local-owner',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,datetime('now','+1 day'),0)")
   .run(hash,f.owner.user_id,f.owner.tenant_id,f.owner.csrf_token);
 }
 const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://fixture').pathname;
  try{
   if(path==='/'){
    res.setHeader('content-type','text/html');res.end(`<!doctype html><meta name="thebe-owner-attention-enabled" content="true"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/assets/owner-command-centre.css"><style>body{margin:0;padding:12px;font:14px system-ui}main{min-width:0;max-width:1200px;margin:auto}</style><main></main><script type="module">
import {mountOwnerProactiveAttention} from '/js/owner-proactive-attention.mjs';
window.scope='owner-tenant-A';window.discuss=[];window.routes=[];
window.api=async(path,options={})=>{const r=await fetch(path,{...options,headers:{...options.headers,'x-csrf-token':'owner-csrf'}}),b=await r.json();if(!r.ok){const e=Error(b.error);e.code=b.error;e.status=r.status;throw e;}return b;};
window.mount=()=>mountOwnerProactiveAttention(document.querySelector('main'),{request:window.api,getScope:()=>window.scope,askThebe:q=>window.discuss.push(q),navigate:r=>window.routes.push(r)});
window.ready=await window.mount();
</script>`);return;
   }
   if(['/js/owner-proactive-attention.mjs','/assets/owner-command-centre.css'].includes(path)){res.setHeader('content-type',path.endsWith('css')?'text/css':'text/javascript');res.end(await readFile('public'+path));return;}
   if(path.startsWith('/api/ai/operator/attention')){
    const chunks=[];for await(const c of req)chunks.push(c);const text=Buffer.concat(chunks).toString();
    const actor=signedIn?await authenticateWorkspaceSession(new Request('http://fixture'+req.url,{headers:req.headers}),f.env):f.owner;
    const result=await f.attention(path.slice('/api/ai/operator/attention'.length),{method:req.method,actor,validCsrf:!signedIn||req.headers['x-csrf-token']===actor?.csrf_token,...(text?{body:JSON.parse(text)}:{})});res.writeHead(result.status,{'content-type':'application/json'});res.end(JSON.stringify(result.body));return;
   }
   res.writeHead(404);res.end();
  }catch{res.writeHead(500);res.end('{}');}
 });await new Promise(ok=>server.listen(0,'127.0.0.1',ok));t.after(()=>new Promise(ok=>{server.closeAllConnections();server.close(ok);}));return {f,url:'http://127.0.0.1:'+server.address().port,token};
}
const ready=async(page,url)=>{await page.goto(url);await page.waitForFunction(()=>window.ready===true);};
const overdue=page=>page.locator('article').filter({has:page.getByRole('heading',{name:'Follow up overdue customer balances',exact:true})});
test('owner opts in, inspects evidence, discusses, dismisses and reloads the same issue',async t=>{
 const {f,url}=await site(t),ctx=await browser.newContext({viewport:{width:375,height:850}});t.after(()=>ctx.close());const page=await ctx.newPage();await ready(page,url);
 assert.equal(await page.locator('article').count(),0);await page.getByText('Suggestion settings',{exact:true}).click();await page.getByLabel('Enable proactive suggestions',{exact:true}).check();await page.getByRole('button',{name:'Save suggestion settings',exact:true}).click();await overdue(page).waitFor();
 assert.match(await overdue(page).innerText(),/P750.00/);await overdue(page).getByText('Why am I seeing this?',{exact:true}).click();assert.match(await overdue(page).innerText(),/finance_invoices/);
 await overdue(page).getByRole('button',{name:'Discuss with Thebe',exact:true}).click();assert.equal(await page.evaluate(()=>window.discuss.length),1);
 await overdue(page).getByRole('button',{name:'Review unpaid invoices',exact:true}).click();assert.deepEqual(await page.evaluate(()=>window.routes),['moneyhub']);
 await overdue(page).getByRole('button',{name:'Dismiss suggestion',exact:true}).click();await overdue(page).waitFor({state:'detached'});await ready(page,url);assert.equal(await overdue(page).count(),0);
 await page.getByLabel('Show snoozed and past suggestions',{exact:true}).check();await overdue(page).waitFor();assert.match(await overdue(page).innerText(),/Dismissed/);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM notification_outbox WHERE template_key='owner_attention_v1' AND json_extract(payload_json,'$.kind')='overdue_invoice'").get().n,1);
});
for(const width of [320,375,768,1280])test(`suggestion settings and evidence fit ${width}px`,async t=>{
 const {url}=await site(t,{optIn:true}),ctx=await browser.newContext({viewport:{width,height:850}});t.after(()=>ctx.close());const page=await ctx.newPage();await ready(page,url);await overdue(page).waitFor();await page.getByText('Suggestion settings',{exact:true}).click();await overdue(page).getByText('Why am I seeing this?',{exact:true}).click();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 const controls=await page.locator('.owner-proactive-attention button').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().height));assert.ok(controls.every(h=>h>=44));
 await page.getByRole('button',{name:'Check business records',exact:true}).click();assert.equal(await overdue(page).count(),1);
});
test('failed finance source keeps issue open and visibly marks unknown information',async t=>{
 const {f,url}=await site(t,{optIn:true}),ctx=await browser.newContext();t.after(()=>ctx.close());const page=await ctx.newPage();await ready(page,url);await overdue(page).waitFor();f.sql.exec('DROP TABLE finance_invoice_allocations');await page.getByRole('button',{name:'Check business records',exact:true}).click();await page.getByText(/Information unavailable or incomplete:/).waitFor();assert.match(await overdue(page).innerText(),/Source currently unavailable/);
});
test('scope changes prevent stale responses and old business actions',async t=>{
 const {url}=await site(t,{optIn:true}),ctx=await browser.newContext();t.after(()=>ctx.close());const page=await ctx.newPage();await ready(page,url);await overdue(page).waitFor();
 await page.evaluate(()=>window.scope='owner-tenant-B');await overdue(page).getByRole('button',{name:'Discuss with Thebe',exact:true}).click();assert.equal(await page.evaluate(()=>window.discuss.length),0);
 let release;const pending=new Promise(ok=>release=ok);await page.route('**/api/ai/operator/attention',async route=>{await pending;await route.continue();});
 await page.evaluate(()=>{window.mounting=window.mount();});await page.evaluate(()=>window.scope='owner-tenant-C');release();await page.evaluate(()=>window.mounting);assert.equal(await page.locator('article').count(),0);
});
for(const [name,viewport] of [['desktop',{width:1280,height:900}],['Android emulation',{width:393,height:851,isMobile:true,hasTouch:true,deviceScaleFactor:2.75}]]){
 test(`owner reviews a briefing and approves a customer draft on ${name}`,async t=>{
  const {isMobile,hasTouch,deviceScaleFactor,...size}=viewport;
  const {f,url,token}=await site(t,{signedIn:true});
  await f.optIn({topics:['daily_briefing','overdue_invoice']});
  const ctx=await browser.newContext({viewport:size,isMobile,hasTouch,deviceScaleFactor,permissions:['clipboard-read','clipboard-write']});
  t.after(()=>ctx.close());
  assert.equal((await ctx.request.get(url+'/api/ai/operator/attention')).status(),401);
  await ctx.addCookies([{name:'bw_session',value:token,url,httpOnly:true}]);
  const page=await ctx.newPage();await ready(page,url);
  await page.getByRole('heading',{name:'Daily business briefing'}).waitFor();
  const invoicesOnly=page.getByRole('button',{name:'Show overdue invoices',exact:true});
  await invoicesOnly.click();
  assert.equal(await invoicesOnly.getAttribute('aria-pressed'),'true');
  assert.equal(await page.getByRole('heading',{name:'Daily business briefing'}).count(),0);
  await overdue(page).waitFor();
  await invoicesOnly.click();
  assert.equal(await invoicesOnly.getAttribute('aria-pressed'),'false');
  await page.getByRole('heading',{name:'Daily business briefing'}).waitFor();
  await overdue(page).getByText('Customer communication drafts',{exact:true}).click();
  const draft=overdue(page).getByRole('textbox',{name:'Draft for INV-TEST'});
  await draft.fill('Hello, please let us know when we can expect payment.');
  const copy=overdue(page).getByRole('button',{name:'Copy approved draft'});
  assert.equal(await copy.isDisabled(),true);
  await overdue(page).getByRole('button',{name:'Approve draft',exact:true}).click();
  await page.getByText(/Draft approved for copying/).waitFor();
  await copy.click();
  await page.getByText('Approved draft copied.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'Hello, please let us know when we can expect payment.');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 });
}

test('confirmed suggestion dismissal survives failed readback without stale actions',async t=>{
 const {f,url}=await site(t,{optIn:true}),ctx=await browser.newContext({viewport:{width:375,height:850}});t.after(()=>ctx.close());const page=await ctx.newPage();await ready(page,url);await overdue(page).waitFor();
 const pattern='**/api/ai/operator/attention';
 const failRead=route=>route.request().method()==='GET'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'source_unavailable'})}):route.continue();
 await page.route(pattern,failRead);
 await overdue(page).getByRole('button',{name:'Dismiss suggestion',exact:true}).click();
 await page.getByRole('status').filter({hasText:'Suggestion updated. Readback unavailable.'}).waitFor();
 assert.equal(await overdue(page).count(),0);
 await page.getByLabel('Show snoozed and past suggestions',{exact:true}).check();
 assert.equal(await overdue(page).count(),0);
 await page.getByText('Refresh business records before taking another suggestion action.',{exact:true}).waitFor();
 assert.equal(f.sql.prepare("SELECT count(*) n FROM notification_outbox WHERE template_key='owner_attention_v1' AND json_extract(payload_json,'$.kind')='overdue_invoice'").get().n,1);
 await page.unroute(pattern,failRead);
 await page.getByRole('button',{name:'Check business records',exact:true}).click();
 await overdue(page).waitFor();assert.match(await overdue(page).innerText(),/Dismissed/);
});
