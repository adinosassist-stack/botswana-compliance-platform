import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import * as pdfLib from 'pdf-lib';
import {splitSqliteMigrationStatements} from '../scripts/sqlite-migration-statements.mjs';
import {handleQuotationCommercialRequest} from '../cloudflare/src/quotation-commercial-workflow.js';
import {createQuotationCommercialPdfRenderer} from '../server/quotation-commercial-pdf-renderer.mjs';
import {createQuotationCommercialPrivateStagingHost} from '../server/quotation-commercial-private-staging-host.mjs';
import {quotationCustomSample} from '../public/js/quotation-customizable-page-model.mjs';
import {quotationBrowserPreview} from '../cloudflare/src/quotation-browser-preview.js';
const {chromium}=createRequire(join(process.env.QUOTATION_BROWSER_ENGINE_ROOT||'/opt/codex/cua_node/lib','commercial-test.cjs'))('playwright');
let mf,db,browser,server,url,env;
const actor={tenant_id:'a',user_id:'owner',role:'owner',csrf_token:'test-csrf-token-1234'};
const html=`<!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module">
import {mountQuotationCommercialWorkspace} from '/js/quotation-commercial-workspace.mjs';
try{window.editor=await mountQuotationCommercialWorkspace(document.querySelector('#root'),{capability:{enabled:true,authenticated:true,canEditQuotations:true,canCustomizeQuotationPreview:true,canPrepareCustomerQuotation:true}});window.ready=true}catch(e){window.failed=e.message}
</script></html>`;
const workspaceHtml=`<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
body{margin:0;font:14px system-ui;color:#24272a}#appShell textarea{min-height:92px!important}aside{background:#111827!important;color:#fff!important;width:240px;height:100vh;position:sticky}.shell{display:grid;grid-template-columns:232px minmax(0,1fr);min-height:100vh}#workspaceSidebar{background:#272b30;color:#fff;padding:16px;box-sizing:border-box}#nav button{display:block;width:100%;min-height:44px;background:transparent;border:0;color:inherit;text-align:left}.view{display:none}.view.active{display:block}#mainContent{min-width:0;padding:16px}.top{padding:8px;position:sticky;top:0;z-index:10;background:#fff}#mainContent{height:900px;overflow:auto}.fixture-menu{display:none}@media(max-width:780px){.shell{display:block}#workspaceSidebar{display:none}.fixture-menu{display:block}}.fixture-menu:focus+aside{display:block}
</style><div id="appShell" class="shell"><aside id="workspaceSidebar" aria-label="Workspace navigation"><strong>Thebe Desk</strong><nav id="nav"><button data-view="dashboard">Home</button><button data-view="moneyhub">Money</button></nav><span id="roleLabel">Owner</span></aside><main id="mainContent"><div class="top"><h2 id="pageTitle">Home</h2></div><section id="dashboard" class="view active">Home workspace</section><section id="moneyhub" class="view"><div id="moneyInputsV310"><details><button data-money-input-action="customer">Add customer</button><input id="money-input-name" hidden></details></div></section></main></div><script type="module">

window.BW={api:{createClient:()=>({request:async path=>{const response=await fetch(path);if(!response.ok)throw Error('denied');return {message:await response.text()}}})}};
window.__THEBE_WORKSPACE_READY__=true;
window.currentUser={id:'owner',tenantId:'a',role:'owner'};
window.showView=id=>{document.querySelectorAll('.view').forEach(view=>view.classList.toggle('active',view.id===id));document.querySelectorAll('#nav button').forEach(button=>button.classList.toggle('active',button.dataset.view===id));document.getElementById('pageTitle').textContent=id==='quotations'?'Quotations & invoices':id;window.dispatchEvent(new CustomEvent('thebe:workspace-view-change',{detail:{id}}));return true};
document.querySelector('[data-money-input-action="customer"]').onclick=()=>document.getElementById("money-input-name").hidden=false;

document.getElementById('nav').addEventListener('click',event=>{const button=event.target.closest('button[data-view]');if(button)showView(button.dataset.view)});
const script=document.createElement('script');script.src='/workspace-navigation.js';script.onload=()=>window.ready=true;document.body.append(script);
</script></html>`;
test.before(async()=>{
 browser=await chromium.launch({headless:true,...(process.env.QUOTATION_CHROMIUM_EXECUTABLE?{executablePath:process.env.QUOTATION_CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox']});
 mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('test')}}",compatibilityDate:'2026-09-03',d1Databases:{DB:'commercial-browser'}}));db=await mf.getD1Database('DB');
 await db.exec("CREATE TABLE tenants(id TEXT PRIMARY KEY); INSERT INTO tenants VALUES('a'); CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES('owner'); CREATE TABLE finance_transactions(id TEXT PRIMARY KEY,tenant_id TEXT,amount_minor INTEGER);");
 for(const sql of splitSqliteMigrationStatements(await readFile('cloudflare/migrations/049_v108_finance_receivables.sql','utf8')))await db.prepare(sql).run();
 await db.exec("INSERT INTO finance_customers(id,tenant_id,status,name) VALUES('ca','a','active','Customer A');");
 for(const sql of splitSqliteMigrationStatements(await readFile('docs/sql/quotation-commercial-workflow-CANDIDATE.sql','utf8')))await db.prepare(sql).run();
 env={DB:db,QUOTATION_COMMERCIAL_ENABLED:'true',QUOTATION_PDF_RENDERER:createQuotationCommercialPdfRenderer({browser,pdfLib})};
 server=createServer(async(req,res)=>{try{
  const path=new URL(req.url,'http://local').pathname;
  if(path==='/'){res.setHeader('content-type','text/html');res.end(html);return}
  if(path==='/workspace-test'){res.setHeader('content-type','text/html');res.setHeader('content-security-policy',"img-src 'self' data: https:");res.end(workspaceHtml);return}
  if(path==='/workspace-navigation.js'){const source=await readFile('public/js/components.js','utf8'),start=source.indexOf('(function installLovelyQuotationWorkspaceNavigation(global){'),end=source.indexOf('})(window);',start);res.setHeader('content-type','text/javascript');res.end(source.slice(start,end+11));return}
  if(path==='/app/quotations/customer-ready/'){const response=await quotationBrowserPreview(new Request(url+path,{headers:{cookie:'synthetic=1'}}),{...env,THEBE_QUOTATION_PREVIEW_TENANT_ID:'a'},async()=>Response.json({user:{id:'owner',tenantId:'a',role:'owner',onboardingComplete:true}}));res.writeHead(response.status,Object.fromEntries(response.headers));res.end(await response.text());return}
  if(/^\/js\/[a-z0-9-]+\.mjs$/.test(path)){res.setHeader('content-type','text/javascript');res.end(await readFile('public'+path));return}
  if(path==='/api/auth/me'){res.setHeader('content-type','application/json');res.end(JSON.stringify({csrfToken:actor.csrf_token}));return}
  if(path==='/api/finance/customers'){res.setHeader('content-type','application/json');res.end(JSON.stringify({items:[{id:'ca',name:'Customer A',status:'active'}]}));return}
  const chunks=[];for await(const c of req)chunks.push(c);const data=Buffer.concat(chunks);
  const request=new Request(url+req.url,{method:req.method,headers:req.headers,...(data.length?{body:data}:{})});
  const response=await handleQuotationCommercialRequest({request,env,auth:actor});
  if(!response){res.writeHead(404);res.end();return}res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
 }catch(e){res.writeHead(500);res.end(e.message)}});
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));url='http://127.0.0.1:'+server.address().port;
});
test.after(async()=>{await new Promise(ok=>server?.close(ok));await browser?.close();await mf?.dispose()});
async function ready(page,{browse=true}={}){await page.goto(url);await page.waitForFunction(()=>window.ready||window.failed);assert.equal(await page.evaluate(()=>window.failed),undefined);if(browse){await page.getByText('Find saved documents',{exact:true}).click();await page.locator('.qc-document-count').filter({hasText:/recent documents/}).waitFor()}}
function field(page,text){return page.getByLabel(text,{exact:true})}
test('private invitation form installs an HttpOnly session once without putting its ticket in a URL',async()=>{
 const privateOrigin='https://quotation-commercial-staging.thebedesk.com',tenant='00000000-0000-4000-8000-000000000001',user='private-browser-owner';
 const sessionSecret='private-browser-stage-only-secret-1234567890',ticket='quotation-test-'+Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
 const authMf=new Miniflare(convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('test')}}",compatibilityDate:'2026-09-03',d1Databases:{AUTH_DB:'commercial-admission-browser'}}));
 const context=await browser.newContext({viewport:{width:375,height:812}});let admissionServer;
 try{
  const authDb=await authMf.getD1Database('AUTH_DB');
  await db.prepare('INSERT INTO tenants(id) VALUES(?)').bind(tenant).run();await db.prepare('INSERT INTO users(id) VALUES(?)').bind(user).run();
  for(const sql of splitSqliteMigrationStatements(await readFile('docs/sql/quotation-synthetic-auth-staging-candidate.sql','utf8')))await authDb.prepare(sql).run();
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(sessionSecret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const hash=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(ticket))).toString('hex');
  await authDb.prepare('INSERT INTO users(id) VALUES(?)').bind(user).run();
  await authDb.prepare("INSERT INTO memberships(tenant_id,user_id,role,status) VALUES(?,?,'owner','active')").bind(tenant,user).run();
  await authDb.prepare("INSERT INTO sessions(token_hash,user_id,tenant_id,csrf_token,session_generation,expires_at) VALUES(?,?,?,'private-browser-csrf-123456',1,datetime('now','+10 minutes'))").bind(hash,user,tenant).run();
  const host=createQuotationCommercialPrivateStagingHost({env:{APP_ENV:'quotation-private-staging',QUOTATION_COMMERCIAL_STAGE_ENABLED:'true',QUOTATION_COMMERCIAL_STAGE_DB_ID:'aec227e9-b0f2-4b00-8de0-105465c4e2d6',QUOTATION_COMMERCIAL_STAGE_AUTH_DB_ID:'d7ad8e99-2ee4-446c-9358-0e186031571d',QUOTATION_COMMERCIAL_PRIVATE_ORIGIN:privateOrigin,QUOTATION_SYNTHETIC_TENANT_ID:tenant,QUOTATION_SYNTHETIC_SESSION_SECRET:sessionSecret,DB:db,AUTH_DB:authDb,QUOTATION_PDF_RENDERER:env.QUOTATION_PDF_RENDERER,ASSETS:{fetch:async request=>new Response(await readFile('public'+new URL(request.url).pathname))}}});
  const observedUrls=[];let localOrigin;
  // The adapter maps only this loopback origin to the pinned private origin.
  // Opaque/cross-origin headers are preserved and denied by the real host.
  // Chromium treats loopback as trustworthy, so Secure cookies are exercised.
  admissionServer=createServer(async(req,res)=>{try{
   observedUrls.push(privateOrigin+req.url);const headers=new Headers(req.headers);
   if(headers.get('origin')===localOrigin)headers.set('origin',privateOrigin);
   const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=Buffer.concat(chunks);
   const response=await host.fetch(new Request(privateOrigin+req.url,{method:req.method,headers,...(body.length?{body}:{})}));
   res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(500);res.end('Private test adapter unavailable')}});
  await new Promise(ok=>admissionServer.listen(0,'127.0.0.1',ok));localOrigin='http://127.0.0.1:'+admissionServer.address().port;
  const page=await context.newPage();await page.goto(localOrigin+'/private/quotation-test-session');
  await page.getByLabel('Staging invitation').fill(ticket);await page.getByRole('button',{name:'Start private test session',exact:true}).click();
  await page.waitForURL(localOrigin+'/app/quotations/customer-ready/');
  const session=(await context.cookies()).find(cookie=>cookie.name==='__Host-bw_session');
  assert.ok(session);assert.equal(session.httpOnly,true);assert.equal(session.secure,true);assert.equal(session.sameSite,'Strict');assert.notEqual(session.value,ticket);
  assert.doesNotMatch(await page.evaluate(()=>document.cookie),/__Host-bw_session/);
  assert.equal(await page.evaluate(async()=>{const r=await fetch('/api/auth/me');return r.status}),200);
  await page.getByRole('status').filter({hasText:'Ready. Enter customer details and amounts, then save your quotation.'}).waitFor();
  await page.getByText('Company Settings — banking details',{exact:true}).click();
  for(const [title,value] of Object.entries({'Bank name':'Synthetic Bank','Account holder':'Private test company','Account number':'00110022','Branch':'Synthetic branch'}))await page.getByLabel(title,{exact:true}).fill(value);
  await page.getByRole('button',{name:'Save company banking details',exact:true}).click();await page.getByRole('status').filter({hasText:'Company banking details saved'}).waitFor();
  await page.goto(localOrigin+'/private/quotation-test-session');await page.getByLabel('Staging invitation').fill(ticket);await page.getByRole('button',{name:'Start private test session',exact:true}).click();
  await page.getByText('staging_invitation_invalid',{exact:false}).waitFor();
  assert.ok(observedUrls.every(value=>!value.includes(ticket)));
 }finally{await context.close();if(admissionServer)await new Promise(ok=>admissionServer.close(ok));await authMf.dispose()}
});
test('mobile company defaults, save/reload across browser sessions, issue, direct two-page PDF, download and native share',async()=>{
 const context=await browser.newContext({viewport:{width:375,height:812},acceptDownloads:true});
 const page=await context.newPage();page.on('pageerror',e=>console.error('browser runtime:',e.message));await ready(page);
 await page.getByText('Company Settings — banking details',{exact:true}).click();
 for(const [title,value] of Object.entries({'Bank name':'FNB','Account holder':'Synthetic Company','Account number':'00123456789','Branch':'Riverwalk','Branch code (optional)':'123','Payment reference (optional)':'Quote number'}))await field(page,title).fill(value);
 await page.getByRole('button',{name:'Save company banking details',exact:true}).click();await page.getByRole('status').filter({hasText:'Company banking details saved'}).waitFor();
 await page.getByRole('button',{name:'New quotation',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await page.getByRole('dialog').count(),0);
 await page.getByRole('button',{name:'New quotation',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Continue',exact:true}).click();await page.getByRole('status').filter({hasText:'Saved company banking defaults have been applied'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Export draft JSON',exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'Choose saved PDF to share',exact:true}).count(),0);
 assert.equal(await page.getByText('Invoice drafting and issuance are not available from this editor.',{exact:false}).count(),0);
 await page.getByRole('textbox',{name:'Price 1',exact:true}).fill('14000.00');
 assert.match(await page.locator('.qc-summary .qc-total').innerText(),/P14,000.00/);
 assert.match(await page.locator('.qc-mobile-total').innerText(),/P14,000.00/);
 assert.equal(await page.locator('.qc-mobile-total').getByRole('button',{name:'Save draft',exact:true}).isVisible(),true);
 assert.equal(await page.locator('.qc-heading .qc-primary').innerText(),'Save draft');
 assert.equal(await field(page,'Line amount 1').innerText(),'P14,000.00');
 await page.getByText('Deposit and instalments',{exact:true}).click();
 await field(page,'Deposit due (P)').fill('2000.00');
 assert.match(await page.locator('.qc-summary dl').innerText(),/P12,000.00/);
 await field(page,'Customer name').fill('Customer A');await field(page,'Phone / WhatsApp number').fill('+267 71234567');await field(page,'Installation/location').fill('Mahalapye');
 // Pin both sides of the quote/invoice date relationship; Botswana's date can roll over while CI is running.
 await field(page,'Date (YYYY-MM-DD)').fill('2026-12-01');
 assert.equal(await field(page,'Group').first().isVisible(),false);
 await page.getByRole('button',{name:'Show item options',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'Hide item options',exact:true}).getAttribute('aria-expanded'),'true');
 await page.getByRole('textbox',{name:'Group',exact:true}).first().fill('Materials');
 assert.match(await page.locator('.qcp-group-totals').innerText(),/Materials\s+P14,000.00/);
 await page.getByRole('textbox',{name:'Unit',exact:true}).first().fill('each');
 await page.getByRole('textbox',{name:'Cost (P)',exact:true}).first().fill('5000');
 await page.getByRole('button',{name:'Terms',exact:true}).click();
 assert.equal(await field(page,'Customer name').isVisible(),false);
 assert.equal(await page.locator('.qcp-terms-section textarea').isVisible(),true);
 await page.getByRole('button',{name:'Edit',exact:true}).click();
 assert.equal(await field(page,'Customer name').isVisible(),true);
 await page.getByRole('button',{name:'Preview',exact:true}).click();
 assert.equal(await page.getByRole('heading',{name:'Quote summary'}).isVisible(),false);
 await page.getByText('Materials — Tombstone',{exact:true}).waitFor();
 assert.equal(await page.locator('.qcp-stage').getByText('5000',{exact:false}).count(),0);
 await page.getByRole('button',{name:'Edit',exact:true}).click();
 await page.getByRole('button',{name:'Save draft',exact:true}).click();await page.getByRole('status').filter({hasText:'Draft saved to your business account'}).waitFor();
 const savedId=await page.getByRole('combobox',{name:'Saved quotations and invoices'}).inputValue();assert.ok(savedId);
 // A new context models another signed-in session/device with no shared web storage.
 const second=await browser.newContext({viewport:{width:320,height:740}});const other=await second.newPage();other.on('pageerror',e=>console.error('browser runtime:',e.message));await ready(other);
 assert.equal(await other.locator('.qc-bank input[type=password]').inputValue(),'00123456789');
 await other.getByRole('combobox',{name:'Saved quotations and invoices'}).selectOption(savedId);await other.getByRole('button',{name:'Open saved',exact:true}).click();await other.getByRole('status').filter({hasText:'Saved quote opened'}).waitFor();
 assert.equal(await field(other,'Customer name').inputValue(),'Customer A');
 assert.equal(await field(other,'Date (YYYY-MM-DD)').inputValue(),'2026-12-01');
 assert.equal(await field(other,'Group').first().isVisible(),false);
 await other.getByRole('button',{name:'Show item options',exact:true}).click();
 assert.equal(await field(other,'Group').first().inputValue(),'Materials');
 assert.equal(await field(other,'Cost (P)').first().inputValue(),'5000');
 await other.getByRole('button',{name:'Issue document',exact:true}).click();await other.getByRole('dialog').getByRole('button',{name:'Continue',exact:true}).click();await other.getByRole('status').filter({hasText:'Issued QT-000001'}).waitFor();
 assert.equal(await other.getByRole('button',{name:'Save draft',exact:true}).count(),0);
 await other.locator('summary').filter({hasText:/^More document actions$/}).click();
 await other.getByRole('button',{name:'Prepare PDF',exact:true}).click();await other.getByRole('status').filter({hasText:'PDF ready.'}).waitFor({timeout:30000});
 const downloadWait=other.waitForEvent('download');await other.getByRole('button',{name:'Download PDF',exact:true}).click();const download=await downloadWait;assert.equal(download.suggestedFilename(),'QT-000001.pdf');
 const response=await other.request.get(url+'/api/quotation/documents/'+savedId+'/pdf');assert.equal(response.status(),200);const pdf=await pdfLib.PDFDocument.load(await response.body());assert.equal(pdf.getPageCount(),2);
 await other.evaluate(()=>{Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true});Object.defineProperty(navigator,'share',{configurable:true,value:payload=>{window.shareEvidence={name:payload.files[0].name,type:payload.files[0].type,size:payload.files[0].size,activation:navigator.userActivation.isActive,keys:Object.keys(payload)};return Promise.resolve()}})});
 await other.getByRole('button',{name:'Share PDF',exact:true}).click();const share=await other.evaluate(()=>window.shareEvidence);assert.equal(share.name,'QT-000001.pdf');assert.equal(share.type,'application/pdf');assert.ok(share.size>1000);assert.equal(share.activation,true);assert.deepEqual(share.keys,['files']);
 await other.locator('summary').filter({hasText:/^Convert to invoice$/}).click();
 await other.getByRole('combobox',{name:'Invoice customer',exact:true}).selectOption('ca');await other.getByLabel('Invoice due date',{exact:true}).fill('2026-12-30');
 await other.getByRole('button',{name:'Create invoice draft',exact:true}).click();await other.getByRole('status').filter({hasText:'Invoice draft created'}).waitFor();
 await other.getByRole('button',{name:'Issue document',exact:true}).click();await other.getByRole('dialog').getByRole('button',{name:'Continue',exact:true}).click();await other.getByRole('status').filter({hasText:'Issued INV-000001'}).waitFor();
 assert.equal((await db.prepare('SELECT count(*) n FROM finance_invoices').first()).n,1);
 await other.route('**/api/quotation/documents/*',route=>route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({error:'synthetic_session_required'})}));
 await other.getByRole('button',{name:'Open saved',exact:true}).click();await other.getByRole('status').filter({hasText:'Your session has expired. Sign in again.'}).waitFor();
 assert.equal((await db.prepare('SELECT count(*) n FROM finance_invoices').first()).n,1);
 assert.ok(await other.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await second.close();await context.close();
});

test('new quotation explains when company banking defaults have not been saved',async()=>{
 const page=await browser.newPage({viewport:{width:375,height:812}});
 try{
  await page.route('**/api/quotation/banking',async route=>{
   if(route.request().method()==='GET')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({banking:null,revision:0})});
   return route.continue();
  });
  await ready(page);
  await page.getByRole('button',{name:'New quotation',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Continue',exact:true}).click();
  const expected='New quotation. No company banking defaults saved yet. Add them in Company Settings before issuing.';
  await page.getByRole('status').filter({hasText:expected}).waitFor();
  assert.equal(await page.getByRole('status').filter({hasText:expected}).innerText(),expected);
 }finally{await page.close()}
});

test('commercial controls reflow at mobile/tablet widths, landscape and 200-percent-equivalent widths',async()=>{
 for(const [width,height] of [[320,740],[375,812],[414,896],[430,932],[768,1024],[812,375],[640,900],[1280,900]]){
 const context=await browser.newContext({viewport:{width,height}});const page=await context.newPage();
 try{
  await ready(page);
  await page.getByRole('button',{name:'Open saved',exact:true}).click();await page.getByRole('status').filter({hasText:/Saved (quote|invoice) opened/}).waitFor();
  await page.locator('summary').filter({hasText:/^More document actions$/}).click();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow at '+width+'x'+height+' '+JSON.stringify(await page.evaluate(()=>Array.from(document.querySelectorAll('body *')).map(n=>({cls:n.className,right:n.getBoundingClientRect().right})).filter(n=>n.right>innerWidth+1).slice(0,10))));
  if(await page.locator('.qcp-line-head').isVisible()){
   const header=await page.locator('.qcp-line-head span').nth(2).boundingBox();
   const description=await field(page,'Description 1').boundingBox();
   assert.ok(header&&description&&Math.abs(header.x-description.x)<2);
  }
  for(const name of ['New quotation','Open saved','Prepare PDF','Company Settings — banking details']){
   const locator=name.startsWith('Company')?page.getByText(name,{exact:true}):page.getByRole('button',{name,exact:true});
   const box=await locator.boundingBox();assert.ok(box&&box.x>=0&&box.x+box.width<=width+1,'clipped '+name+' at '+width);
  }
 }finally{await context.close()}
 }
 // 640/320 CSS-pixel widths are reflow proxies, not native browser zoom proof.
});

test('mobile item editing stays compact under workspace styles without floating controls covering inputs',async()=>{
 for(const width of [320,375,430]){
  const context=await browser.newContext({viewport:{width,height:812}});
  try{
   const page=await context.newPage();await ready(page);
   await page.evaluate(()=>{document.querySelector('#root').id='appShell';const pill=document.createElement('div');pill.id='thebeAiDockPill';pill.dataset.surface='workspace';pill.textContent='Thebe';document.body.append(pill)});
   for(const path of ['public/assets/workspace-inline-styles-20261001c.css','public/assets/workspace-ui-consolidation-20261010.css'])await page.addStyleTag({content:await readFile(path,'utf8')});
   await page.addStyleTag({content:'#thebeAiDockPill{position:fixed;bottom:104px;right:12px;width:160px;height:48px;background:#111!important;display:flex!important}'});
   const description=field(page,'Description 1');await description.scrollIntoViewIfNeeded();
   const box=await description.boundingBox();assert.ok(box.height<=64,'description should fit two short lines at '+width);
   const rail=page.locator('.qc-action-rail');
   assert.equal(await rail.evaluate(node=>getComputedStyle(node).position),'sticky');
   assert.equal(await rail.evaluate(node=>Boolean(node.compareDocumentPosition(node.parentElement.querySelector('.qc-layout'))&Node.DOCUMENT_POSITION_FOLLOWING)),true,'action rail precedes the editor');
   assert.match(await rail.locator('.qc-mobile-total').innerText(),/Total/);
   const review=page.getByRole('button',{name:'View total',exact:true});
   assert.equal(await review.evaluate(n=>{const s=getComputedStyle(n);return s.color===s.backgroundColor}),false);
   const remove=await page.getByRole('button',{name:'Remove line 1',exact:true}).boundingBox();
   assert.ok(remove.width>=44&&remove.width<=48,'compact delete touch target at '+width);
   await description.fill('Tombstone with inscription');
   assert.equal(await page.locator('#thebeAiDockPill').isVisible(),false);
   await page.getByRole('button',{name:'Show item options',exact:true}).click();
   assert.equal(await page.locator('#thebeAiDockPill').isVisible(),true);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }finally{await context.close()}
 }
});

test('desktop quotation rows stay compact and aligned under workspace styles',async()=>{
 for(const width of [1280,1440,1920]){
  const context=await browser.newContext({viewport:{width,height:1000}});
  try{
   const page=await context.newPage();await ready(page);
   await page.evaluate(()=>{const root=document.querySelector('#root');root.id='appShell';root.style.marginLeft='240px';root.style.width='calc(100% - 240px)'});
   for(const path of ['public/assets/workspace-inline-styles-20261001c.css','public/assets/workspace-ui-consolidation-20261010.css'])await page.addStyleTag({content:await readFile(path,'utf8')});
   const description=field(page,'Description 1');
   await description.fill('Tombstone with inscription');
   await field(page,'Price 1').fill('887700');
   assert.equal(await field(page,'Line amount 1').innerText(),'P887,700.00');
   assert.equal(await page.locator('.qc-mobile-total').isVisible(),false);
   assert.match(await page.locator('.qc-desktop-total').innerText(),/P887,700\.00/);
   for(const expanded of [false,true]){
    if(expanded)await page.getByRole('button',{name:'Show item options',exact:true}).click();
    const geometry=await page.locator('.qcp-line-row').first().evaluate(row=>{
     const rect=n=>{const b=n.getBoundingClientRect();return {x:b.x,y:b.y,width:b.width,height:b.height}};
     const fields=Object.fromEntries(['Description 1','Qty 1','Price 1','Line amount 1'].map(name=>[name,rect(row.querySelector('[aria-label="'+name+'"]'))]));
     return {row:rect(row),fields,table:getComputedStyle(row.parentElement.querySelector('.qcp-line-head')).display!=='none'};
    });
    const {row:box,table,fields}=geometry;
    assert.ok(box.height<=(table?76:expanded?470:260),'compact desktop row at '+width);
    assert.ok(fields['Description 1'].height<=64,'compact description at '+width);
    const names=table?['Description 1','Qty 1','Price 1','Line amount 1']:expanded?[]:['Qty 1','Price 1'];
    const anchor=table?box:fields['Qty 1'];
    for(const name of names){
     const control=fields[name];
     assert.ok(Math.abs(control.y+control.height/2-anchor.y-anchor.height/2)<=4,'vertically aligned '+name+' at '+width+' '+JSON.stringify(geometry));
    }
    const remove=await page.getByRole('button',{name:'Remove line 1',exact:true}).boundingBox();
    assert.ok(remove.width<=48,'compact desktop delete button');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   }
  }finally{await context.close()}
 }
});

test('quotation preview opens separately on desktop and mobile without losing edits',async()=>{
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 try{
  const page=await context.newPage();await ready(page,{browse:false});
  const sidebar=page.locator('.qcp-sidebar'),stage=page.locator('.qcp-stage');
  assert.equal(await sidebar.isVisible(),true);assert.equal(await stage.isVisible(),false);
  assert.equal(await sidebar.locator('.qcp-basic input').first().evaluate(input=>input.labels[0].textContent.trim()),'Customer name');
  assert.equal(await stage.locator('.qcp-page').count(),2,'blank draft still has a clearly marked preview');
  await field(page,'Customer name').fill('Live preview customer');
  await field(page,'Phone / WhatsApp number').fill('+267 71000000');
  await field(page,'Installation/location').fill('Gaborone');
  await field(page,'Price 1').fill('12500.00');
  await page.getByRole('button',{name:'Preview',exact:true}).click();
  assert.equal(await sidebar.isVisible(),false);assert.equal(await stage.isVisible(),true);
  assert.match(await stage.innerText(),/Live preview customer/);
  assert.match(await stage.locator('.qcp-grand').innerText(),/P12,500.00/);
  assert.equal(await stage.locator('.qcp-heading').first().evaluate(n=>getComputedStyle(n).backgroundColor),'rgba(0, 0, 0, 0)');
  await page.getByRole('button',{name:'Edit',exact:true}).click();
  await page.setViewportSize({width:375,height:812});
  assert.equal(await stage.isVisible(),false);
  await page.getByRole('button',{name:'Preview',exact:true}).click();
  assert.equal(await sidebar.isVisible(),false);assert.equal(await stage.isVisible(),true);
  assert.match(await stage.innerText(),/Live preview customer/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.getByRole('button',{name:'Edit',exact:true}).click();
  assert.equal(await field(page,'Customer name').inputValue(),'Live preview customer');
  await field(page,'Price 1').fill('invalid');
  await page.getByRole('button',{name:'Preview',exact:true}).click();
  assert.equal(await stage.locator('.qcp-page').count(),0,'invalid amounts cannot leave an outdated preview');
  assert.match(await stage.innerText(),/Complete.*valid item amounts/);
 }finally{await context.close()}
});

test('quotation startup overlaps authorized banking and saved-document reads without requesting Finance customers',async()=>{
 const context=await browser.newContext(),page=await context.newPage();
 let unblockBank,unblockDocuments,bankStarted,documentStarted,customerReads=0;
 const bankBarrier=new Promise(resolve=>{unblockBank=resolve});
 const documentBarrier=new Promise(resolve=>{unblockDocuments=resolve});
 const bankSeen=new Promise(resolve=>{bankStarted=resolve});
 const documentsSeen=new Promise(resolve=>{documentStarted=resolve});
 let timeout;
 try{
  await page.route('**/api/quotation/banking',async route=>{bankStarted();await bankBarrier;await route.continue()});
  let listReads=0;
  await page.route('**/api/quotation/documents',async route=>{listReads++;documentStarted();if(listReads===1){await documentBarrier;return route.fulfill({status:503,json:{error:'quotation_storage_unavailable'}})}return route.continue()});
  await page.route('**/api/finance/customers',route=>{customerReads++;return route.fulfill({status:503,json:{items:[]}})});
  await page.goto(url,{waitUntil:'commit'});
  await Promise.race([Promise.all([bankSeen,documentsSeen]),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Saved documents must start while banking is unresolved')),5000)})]);
  unblockBank();
  await page.waitForFunction(()=>window.ready||window.failed);
  assert.equal(await page.evaluate(()=>window.failed),undefined);
  assert.equal(customerReads,0,'Finance customers must not be required for new quotations');
  await field(page,'Customer name').fill('Startup performance test');
  assert.equal(await field(page,'Customer name').inputValue(),'Startup performance test');
  assert.equal(await page.locator('.qc-heading .qc-primary').isEnabled(),true);
  await page.getByText('Find saved documents',{exact:true}).click();
  assert.equal(await page.locator('.qc-document-count').innerText(),'Loading saved documents…');
  assert.equal(await page.getByRole('button',{name:'Open saved',exact:true}).isEnabled(),false);
  unblockDocuments();
  await page.locator('.qc-document-count').filter({hasText:'Saved document list unavailable.'}).waitFor();
  assert.equal(await page.locator('.qc-heading .qc-primary').isEnabled(),true);
  await page.getByRole('button',{name:'Retry saved documents'}).click();
  await page.locator('.qc-document-count').filter({hasText:/recent documents/}).waitFor();
  assert.equal(listReads,2);assert.equal(await field(page,'Customer name').inputValue(),'Startup performance test');
 }finally{clearTimeout(timeout);unblockBank();unblockDocuments();await context.close()}
});

test('conversion explains unavailable customers, retries loading, and validates inputs before creating an invoice',async()=>{
 const context=await browser.newContext({viewport:{width:375,height:812}}),page=await context.newPage();
 const quoteId='conversion-validation',document=quotationCustomSample();
 Object.assign(document,{quoteNumber:'DRAFT',customerName:'Customer A'});
 document.copy.bankAccount='00123456789';document.copy.bankAccountHolder='Synthetic Company';
 async function call(path,method,body){return handleQuotationCommercialRequest({request:new Request(url+'/api/quotation/'+path,{method,headers:{origin:url,'content-type':'application/json','x-csrf-token':actor.csrf_token},body:JSON.stringify(body)}),env,auth:actor})}
 try{
  assert.equal((await call('documents/'+quoteId,'PUT',{revision:0,document})).status,200);
  assert.equal((await call('documents/'+quoteId+'/issue','POST',{revision:1})).status,200);
  let customerStatus=503,customerItems=[],conversions=0,customerReads=0;
  await page.route('**/api/finance/customers',route=>{customerReads++;return route.fulfill({status:customerStatus,contentType:'application/json',body:JSON.stringify({items:customerItems})})});
  page.on('request',request=>{if(request.url().endsWith('/convert'))conversions++});
  await ready(page);
  assert.equal(customerReads,0);
  await field(page,'Saved quotations and invoices').selectOption(quoteId);
  await page.getByRole('button',{name:'Open saved',exact:true}).click();
  await page.locator('summary').filter({hasText:/^Convert to invoice$/}).click();
  await page.getByText('Customer list unavailable. Retry loading customers before converting.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Create invoice draft',exact:true}).isEnabled(),false);
  customerStatus=200;
  await page.getByRole('button',{name:'Reload customers',exact:true}).click();
  await page.getByText('No active Finance customers. Add the quotation customer in Finance, then reload customers.',{exact:true}).waitFor();
  customerItems=[{id:'ca',name:'Customer A',status:'active'},{id:'inactive',name:'Inactive',status:'inactive'}];
  await page.getByRole('button',{name:'Reload customers',exact:true}).click();
  await page.getByText('Choose the Finance customer for this quotation and enter an invoice due date.',{exact:true}).waitFor();
  assert.equal(await field(page,'Invoice customer').locator('option').count(),2);
  await page.getByRole('button',{name:'Create invoice draft',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Choose the Finance customer for this invoice.'}).waitFor();
  assert.equal(await field(page,'Invoice customer').evaluate(n=>n===document.activeElement),true);
  await field(page,'Invoice customer').selectOption('ca');
  await page.getByRole('button',{name:'Create invoice draft',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Enter an invoice due date.'}).waitFor();
  await field(page,'Invoice due date').fill('2000-01-01');
  await page.getByRole('button',{name:'Create invoice draft',exact:true}).click();
  await page.getByRole('status').filter({hasText:'The invoice due date cannot be before the quotation date.'}).waitFor();
  assert.equal(conversions,0);
  await field(page,'Invoice due date').fill('2026-12-30');
  await page.getByRole('button',{name:'Create invoice draft',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Invoice draft created'}).waitFor();
  assert.equal(conversions,1);
  const stored=await db.prepare('SELECT * FROM quotation_commercial_documents WHERE tenant_id=? AND source_quote_id=?').bind('a',quoteId).first();
  assert.equal(stored.kind,'invoice');assert.equal(stored.status,'draft');
  await field(page,'Saved quotations and invoices').selectOption(quoteId);
  await page.getByRole('button',{name:'Open saved',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Saved quote opened'}).waitFor();
  await field(page,'Invoice due date').fill('2026-12-31');
  await page.getByRole('button',{name:'Create invoice draft',exact:true}).click();
  await page.getByRole('dialog').getByText('An invoice already exists',{exact:false}).waitFor();
  await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Conversion cancelled'}).waitFor();
  await page.getByRole('button',{name:'Create invoice draft',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Existing invoice opened. No duplicate invoice was created.'}).waitFor();
  assert.equal(await field(page,'Saved quotations and invoices').inputValue(),stored.id);
  const invoices=await db.prepare('SELECT * FROM quotation_commercial_documents WHERE tenant_id=? AND source_quote_id=?').bind('a',quoteId).all();
  assert.equal(invoices.results.length,1);assert.equal(invoices.results[0].due_on,'2026-12-30');
 }finally{await context.close()}
});

test('mobile Send prepares the issued PDF and shares its File without a download or file picker',async()=>{
 const context=await browser.newContext({viewport:{width:375,height:812},acceptDownloads:true}),page=await context.newPage();
 const quoteId='android-send',document=quotationCustomSample();
 Object.assign(document,{quoteNumber:'DRAFT',customerName:'Android test customer'});
 document.copy.bankAccount='00123456789';document.copy.bankAccountHolder='Synthetic Company';
 async function call(path,method,body){return handleQuotationCommercialRequest({request:new Request(url+'/api/quotation/'+path,{method,headers:{origin:url,'content-type':'application/json','x-csrf-token':actor.csrf_token},body:JSON.stringify(body)}),env,auth:actor})}
 try{
  assert.equal((await call('documents/'+quoteId,'PUT',{revision:0,document})).status,200);
  assert.equal((await call('documents/'+quoteId+'/issue','POST',{revision:1})).status,200);
  let downloads=0,pickers=0;page.on('download',()=>downloads++);page.on('filechooser',()=>pickers++);
  await ready(page);
  await field(page,'Saved quotations and invoices').selectOption(quoteId);
  await page.getByRole('button',{name:'Open saved',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Saved quote opened'}).waitFor();
  await page.evaluate(()=>{
   window.shared=[];
   Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true});
   Object.defineProperty(navigator,'share',{configurable:true,value:payload=>{
    window.shared.push({name:payload.files[0].name,type:payload.files[0].type,size:payload.files[0].size,activation:navigator.userActivation.isActive,keys:Object.keys(payload)});
    return Promise.resolve();
   }});
  });
  await page.getByRole('button',{name:'Send',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Send PDF'});
  await dialog.getByText('PDF ready. Choose WhatsApp or email in the share sheet. No device download is required.',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Share PDF',exact:true}).click();
  await dialog.getByRole('status').filter({hasText:'PDF handed to your sharing app'}).waitFor();
  const shared=await page.evaluate(()=>window.shared);assert.equal(shared.length,1);
  assert.equal(shared[0].activation,true);assert.equal(shared[0].type,'application/pdf');assert.ok(shared[0].size>1000);assert.deepEqual(shared[0].keys,['files']);
  assert.equal(downloads,0);assert.equal(pickers,0);
  await page.evaluate(()=>Object.defineProperty(navigator,'share',{configurable:true,value:()=>Promise.reject(Object.assign(Error('cancelled'),{name:'AbortError'}))}));
  await dialog.getByRole('button',{name:'Share PDF',exact:true}).click();
  await dialog.getByRole('status').filter({hasText:'Sharing cancelled. The PDF is still ready.'}).waitFor();
  await page.evaluate(()=>Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>false}));
  await dialog.getByRole('button',{name:'Share PDF',exact:true}).click();
  await dialog.getByRole('status').filter({hasText:'Native file sharing is unavailable in this browser.'}).waitFor();
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  await page.evaluate(()=>{
   Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true});
   Object.defineProperty(navigator,'share',{configurable:true,value:payload=>{window.shared.push({name:payload.files[0].name});return Promise.resolve()}});
  });
  await page.getByRole('button',{name:'Send',exact:true}).click();
  assert.equal((await page.evaluate(()=>window.shared)).length,1);
  assert.equal(await dialog.getByRole('button',{name:'Download PDF',exact:true}).isEnabled(),true);
  await dialog.getByRole('button',{name:'Share PDF',exact:true}).click();
  await dialog.getByRole('status').filter({hasText:'PDF handed to your sharing app'}).waitFor();
  assert.equal((await page.evaluate(()=>window.shared)).length,2);
  // A browser without the File constructor still receives a validated Blob.
  // Download must remain available without repeating the renderer request.
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  await ready(page);
  await field(page,'Saved quotations and invoices').selectOption(quoteId);
  await page.getByRole('button',{name:'Open saved',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Saved quote opened'}).waitFor();
  await page.evaluate(()=>Object.defineProperty(globalThis,'File',{configurable:true,value:undefined}));
  let pdfRequests=0;
  const countPdf=request=>{if(request.url().includes('/api/quotation/documents/'+quoteId+'/pdf'))pdfRequests++};
  page.on('request',countPdf);
  await page.getByRole('button',{name:'Send',exact:true}).click();
  await dialog.getByRole('status').filter({hasText:'Native file sharing is unavailable. Download the PDF'}).waitFor();
  assert.equal(await dialog.getByRole('button',{name:'Share PDF',exact:true}).isEnabled(),false);
  const fallback=dialog.getByRole('button',{name:'Download PDF',exact:true});
  assert.equal(await fallback.isEnabled(),true);
  const downloadPromise=page.waitForEvent('download');
  await fallback.click();
  const downloaded=await downloadPromise;
  assert.match(downloaded.suggestedFilename(),/^QT-\d+\.pdf$/);
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  await page.getByRole('button',{name:'Send',exact:true}).click();
  await dialog.getByRole('status').filter({hasText:'Native file sharing is unavailable. Download the PDF'}).waitFor();
  assert.equal(pdfRequests,1);
  page.off('request',countPdf);
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  // A later session must show renderer failures inside Send and allow retry.
  await page.route('**/api/quotation/documents/*/pdf',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'pdf_renderer_unavailable'})}));
  await ready(page);
  await field(page,'Saved quotations and invoices').selectOption(quoteId);
  await page.getByRole('button',{name:'Open saved',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Saved quote opened'}).waitFor();
  await page.getByRole('button',{name:'Send',exact:true}).click();
  await dialog.getByRole('status').filter({hasText:'Direct PDF preparation is unavailable.'}).waitFor();
  assert.equal(await dialog.getByRole('button',{name:'Share PDF',exact:true}).isEnabled(),false);
  await dialog.getByRole('button',{name:'Print / Save PDF',exact:true}).waitFor({state:'visible'});
  await page.unroute('**/api/quotation/documents/*/pdf');
  await dialog.getByRole('button',{name:'Retry preparation',exact:true}).click();
  await dialog.getByRole('button',{name:'Share PDF',exact:true}).waitFor();
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('dialog button')).some(b=>b.textContent==='Share PDF'&&!b.disabled));
  assert.equal(downloads,1);assert.equal(pickers,0);
 }finally{await context.close()}
});

test('quotation navigation retains the workspace sidebar and draft, adapts to content width and prints only two document pages',async()=>{
 const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();
 const quoteId='workspace-layout',document=quotationCustomSample();
 Object.assign(document,{quoteNumber:'DRAFT',customerName:'Workspace QA'});document.copy.bankAccount='00123456789';document.copy.bankAccountHolder='Synthetic Company';
 const call=(path,method,body)=>handleQuotationCommercialRequest({request:new Request(url+'/api/quotation/'+path,{method,headers:{origin:url,'content-type':'application/json','x-csrf-token':actor.csrf_token},body:JSON.stringify(body)}),env,auth:actor});
 try{
  assert.equal((await call('documents/'+quoteId,'PUT',{revision:0,document})).status,200);assert.equal((await call('documents/'+quoteId+'/issue','POST',{revision:1})).status,200);
  await page.route('**/api/finance/customers',route=>route.fulfill({json:{items:[]}}));
  await page.goto(url+'/workspace-test');await page.waitForFunction(()=>window.ready);
  const nav=page.locator('#workspaceCustomerQuotationNav');await page.waitForFunction(()=>!document.getElementById('workspaceCustomerQuotationNav')?.disabled);
  await nav.click();await page.getByRole('status').filter({hasText:'Ready. Enter customer details'}).waitFor();
  assert.equal(page.url(),url+'/workspace-test?view=quotations');
  await page.reload();
  await page.getByRole('status').filter({hasText:'Ready. Enter customer details'}).waitFor();
  assert.equal(await page.locator('#quotations.active').count(),1);
  assert.equal(await page.locator('#workspaceSidebar').isVisible(),true);
  await page.evaluate(()=>history.replaceState(history.state,'',location.pathname));
  await page.reload();
  await page.getByRole('status').filter({hasText:'Ready. Enter customer details'}).waitFor();
  assert.equal(page.url(),url+'/workspace-test?view=quotations','remembered quotation survives loss of its query on refresh');
  await page.waitForFunction(()=>parseFloat(document.querySelector('.quotation-workspace').style.getPropertyValue('--qc-shell-header-height'))===Math.ceil(document.querySelector('#mainContent>.top').getBoundingClientRect().height));
  const headerOffset=await page.locator('.quotation-workspace').evaluate(el=>parseFloat(el.style.getPropertyValue('--qc-shell-header-height')));
  const headerHeight=await page.locator('#mainContent>.top').evaluate(el=>Math.ceil(el.getBoundingClientRect().height));
  assert.equal(headerOffset,headerHeight,'detached editor discovers the sticky workspace header after attachment');
  await page.locator('#mainContent').evaluate(el=>{el.scrollTop=640});
  const railBox=await page.locator('.qc-action-rail').boundingBox(),headerBox=await page.locator('#mainContent>.top').boundingBox();
  assert.ok(railBox.y>=headerBox.y+headerBox.height-1,'quotation toolbar stays below the sticky workspace header when scrolled');
  await page.locator('#mainContent').evaluate(el=>{el.scrollTop=0});
  const editorBox=await page.locator('.qcp-sidebar').boundingBox();
  const summaryBox=await page.locator('.qc-summary').boundingBox();
  assert.ok(summaryBox.x>=editorBox.x+editorBox.width-1&&summaryBox.y<editorBox.y+100,'quote summary is at the upper right');
  await page.getByText('Logo sizing and placement',{exact:true}).click();
  const png=await page.evaluate(()=>{
   const canvas=document.createElement('canvas');canvas.width=64;canvas.height=32;
   const ctx=canvas.getContext('2d');ctx.fillStyle='#2563eb';ctx.fillRect(0,0,64,32);
   return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByLabel('Upload company logo').setInputFiles({name:'test-logo.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await page.getByRole('button',{name:'Preview',exact:true}).click();
  await page.waitForFunction(()=>{
   const logo=document.querySelector('#quotations .qcp-stage img[alt="Company logo"]');
   return logo?.complete&&logo.naturalWidth===64;
  });
  await page.getByRole('button',{name:'Edit',exact:true}).click();
  await page.locator('#nav button[data-view=dashboard]').click();
  await page.reload();
  await page.waitForFunction(()=>!document.getElementById('workspaceCustomerQuotationNav')?.disabled);
  assert.equal(await page.locator('#dashboard.active').count(),1,'intentional Home navigation clears quotation restoration');
  await nav.click();
  await page.getByRole('status').filter({hasText:'Ready. Enter customer details'}).waitFor();
  await field(page,'Customer name').fill('Retained workspace draft');
  await page.locator('#nav button[data-view=dashboard]').click();
  assert.equal(page.url(),url+'/workspace-test');
  await nav.click();
  assert.equal(await field(page,'Customer name').inputValue(),'Retained workspace draft');
  for(const width of [1440,1280,1024,768,430,375,320]){
   await page.setViewportSize({width,height:1000});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'workspace overflow at '+width+' '+JSON.stringify(await page.evaluate(()=>Array.from(document.querySelectorAll('#quotations *')).map(n=>({tag:n.tagName,cls:n.className,x:n.getBoundingClientRect().x,right:n.getBoundingClientRect().right})).filter(n=>n.right>innerWidth+1).slice(0,8))));
  }
  await page.setViewportSize({width:1440,height:1000});
  assert.equal(await page.locator('.qc-mobile-total').isVisible(),false);
  await page.locator('#mainContent').evaluate(el=>{el.style.width='740px'});
  assert.equal(await page.locator('.qc-mobile-total').isVisible(),true,'desktop with a narrow workspace lane uses the compact total');
  assert.equal(await page.locator('.qc-heading .qc-desktop-total').isVisible(),false,'totals do not compete for the same narrow header space');
  await page.locator('#mainContent').evaluate(el=>el.style.removeProperty('width'));
  await page.getByText('Find saved documents',{exact:true}).click();await page.locator('.qc-document-count').filter({hasText:/recent documents/}).waitFor();await field(page,'Document type').selectOption('quote');await field(page,'Search quotations and invoices').fill('Workspace QA');
  assert.equal(await field(page,'Saved quotations and invoices').locator('option').count(),1);
  assert.match(await field(page,'Saved quotations and invoices').innerText(),/Workspace QA.*P14000.00.*Issued/);
  await page.getByText('Browse saved documents',{exact:true}).click();
  assert.equal(await page.locator('.qc-saved-list li button').count(),1);
  assert.match(await page.locator('.qc-saved-list li button').innerText(),/Workspace QA[\s\S]*P14000.00.*Issued/);
  await page.getByText('Browse saved documents',{exact:true}).click();
  await field(page,'Customer name').fill('Unsaved draft change');
  await page.getByRole('button',{name:'Open saved',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Saved quote opened'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Send',exact:true}).count(),1);
  assert.ok((await page.locator('.qcp-mode').boundingBox()).y<500,'core editor should appear within the first desktop viewport');
  await page.getByRole('button',{name:'Terms',exact:true}).click();
  const terms=page.locator('.qcp-terms-section textarea');
  assert.ok((await terms.boundingBox()).width>500,'terms uses the available desktop editor width');
  assert.ok((await terms.boundingBox()).height>=280,'terms editor should expose more than a few lines');
  for(const selector of ['.qcp-commercial-editor .qcp-sidebar','.qc-summary']){
   assert.equal(await page.locator(selector).evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
  }
  await page.locator('summary').filter({hasText:/^Convert to invoice$/}).click();
  await page.getByRole('button',{name:'Open Finance customers',exact:true}).click();
  assert.equal(await page.locator('#moneyhub').isVisible(),true);
  assert.equal(await page.locator('#money-input-name').evaluate(el=>el===document.activeElement),true);
  await nav.click();
  assert.equal(await page.getByRole('button',{name:'Terms',exact:true}).getAttribute('aria-pressed'),'true');
  assert.equal(await page.getByRole('button',{name:'Send',exact:true}).count(),1);

  if(process.env.QUOTATION_WORKSPACE_SCREENSHOT)await page.screenshot({path:process.env.QUOTATION_WORKSPACE_SCREENSHOT,fullPage:true});
  await page.getByRole('button',{name:'Preview',exact:true}).click();
  const pdf=await pdfLib.PDFDocument.load(await page.pdf({format:'A4',preferCSSPageSize:true,printBackground:true}));assert.equal(pdf.getPageCount(),2);
  await page.emulateMedia({media:'print'});assert.equal(await page.locator('#workspaceSidebar').isVisible(),false);await page.emulateMedia({media:'screen'});
  assert.equal(await page.locator('#workspaceSidebar').isVisible(),true);
  await page.evaluate(()=>document.getElementById('appShell').style.display='none');
  await page.waitForFunction(()=>document.getElementById('quotations').children.length===0);
  await page.evaluate(()=>document.getElementById('appShell').style.display='');
  await page.waitForFunction(()=>!document.getElementById('workspaceCustomerQuotationNav').disabled);
  await nav.click();await page.getByRole('status').filter({hasText:'Ready. Enter customer details'}).waitFor();
  await page.evaluate(()=>document.getElementById('roleLabel').textContent='Manager');
  await page.waitForFunction(()=>document.getElementById('quotations').children.length===0);
  assert.equal(await nav.isVisible(),false);
 }finally{await context.close()}
});


test('desktop custom quote number remains editable through save, reload, issuance and PDF generation',async()=>{
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 try{
  const page=await context.newPage();await ready(page);
  const number=field(page,'Quote number');assert.equal(await number.isEditable(),true);
  await number.fill('LT-CUSTOM-001');
  await field(page,'Customer name').fill('Custom reference customer');
  await field(page,'Phone / WhatsApp number').fill('+267 71000000');
  await field(page,'Installation/location').fill('Gaborone');
  await field(page,'Price 1').fill('14000.00');
  assert.equal(await field(page,'Group').first().isVisible(),false);
  assert.equal(await field(page,'Description 1').evaluate(n=>n.tagName),'TEXTAREA');
  await page.getByRole('button',{name:'Show item options',exact:true}).click();
  assert.equal(await field(page,'Group').first().isVisible(),true);
  await page.getByRole('button',{name:'Hide item options',exact:true}).click();
  const failList=route=>route.request().method()==='GET'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'quotation_storage_unavailable'})}):route.continue();
  await page.route('**/api/quotation/documents',failList);
  await page.getByRole('button',{name:'Save draft',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Draft saved to your business account'}).waitFor();
  assert.match(await page.locator('.qc-status').innerText(),/Saved document list unavailable/);
  assert.doesNotMatch(await page.locator('.qc-heading p').innerText(),/Unsaved changes/);
  await page.unroute('**/api/quotation/documents',failList);
  assert.equal(await number.inputValue(),'LT-CUSTOM-001');
  await field(page,'Description 1').fill('Tombstone with inscription');
  await page.getByRole('status').filter({hasText:'Saved automatically'}).waitFor();
  const id=await page.getByRole('combobox',{name:'Saved quotations and invoices'}).inputValue();
  const saved=await (await page.request.get(url+'/api/quotation/documents/'+id)).json();
  assert.equal(saved.document.items[0].description,'Tombstone with inscription');
  assert.equal(saved.document.quoteNumber,'LT-CUSTOM-001');
  // Failed autosave retains edits and the dirty warning, then retries on the next edit.
  await page.route('**/api/quotation/documents/*',route=>route.request().method()==='PUT'?route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'quotation_storage_unavailable'})}):route.continue());
  await field(page,'Phone / WhatsApp number').fill('+267 71111111');
  await page.getByRole('status').filter({hasText:'Saving is temporarily unavailable'}).waitFor();
  assert.equal(await field(page,'Phone / WhatsApp number').inputValue(),'+267 71111111');
  assert.match(await page.locator('.qc-heading p').innerText(),/Unsaved changes/);
  assert.equal(await page.evaluate(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented}),true);
  await page.unroute('**/api/quotation/documents/*');
  await field(page,'Phone / WhatsApp number').fill('+267 71222222');
  await page.getByRole('status').filter({hasText:'Saved automatically'}).waitFor();
  assert.doesNotMatch(await page.locator('.qc-heading p').innerText(),/Unsaved changes/);

  await page.route('**/api/quotation/documents',failList);
  await page.getByRole('button',{name:'Issue document',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('status').filter({hasText:'Issued LT-CUSTOM-001'}).waitFor();
  assert.match(await page.locator('.qc-status').innerText(),/Saved document list unavailable/);
  await page.unroute('**/api/quotation/documents',failList);
  assert.equal(await field(page,'Quote number').isEnabled(),false);
  await page.locator('summary').filter({hasText:/^More document actions$/}).click();
  await page.getByRole('button',{name:'Prepare PDF',exact:true}).click();
  await page.getByRole('status').filter({hasText:'PDF ready.'}).waitFor({timeout:30000});
  const downloadWait=page.waitForEvent('download');
  await page.getByRole('button',{name:'Download PDF',exact:true}).click();
  assert.equal((await downloadWait).suggestedFilename(),'LT-CUSTOM-001.pdf');
 }finally{await context.close()}
});
