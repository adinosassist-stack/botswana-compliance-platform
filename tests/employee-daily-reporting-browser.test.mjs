import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {fixture,date,BRANCH} from './helpers/employee-daily-cash-fixture.mjs';
const {chromium}=createRequire(join(process.env.EMPLOYEE_BROWSER_ENGINE_ROOT||'/opt/codex/cua_node/lib','employee-daily.cjs'))('playwright');
let browser;
test.before(async()=>{browser=await chromium.launch({headless:true,...(process.env.EMPLOYEE_CHROMIUM_EXECUTABLE?{executablePath:process.env.EMPLOYEE_CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox']});});
test.after(async()=>browser?.close());
async function site(t){
 const f=fixture(t),server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://fixture').pathname;
  if(path==='/full-staff'){res.setHeader('content-type','text/html');res.end(await readFile('public/staff/index.html'));return;}
  if(path==='/public/employee/me'){res.setHeader('content-type','application/json');res.end(JSON.stringify({employee:{name:'Alice',email:'alice@example.invalid'},csrfToken:'staff-csrf',companyName:'Synthetic company'}));return;}
  if(path==='/public/employee/reports'||path==='/public/employee/tasks'){res.setHeader('content-type','application/json');res.end(JSON.stringify({items:[],reportDate:date,assignedLocations:[{id:BRANCH,name:'Gaborone'}],reviewNotices:[],deliveryReminders:[]}));return;}
  if(path==='/staff'||path==='/owner'){
   res.setHeader('content-type','text/html');res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:12px;font:14px system-ui}#host{min-width:0;max-width:1200px;margin:auto}</style><main id="host"></main><script type="module">
import {mountEmployeeDailyReporting} from '/js/employee-daily-reporting.mjs';
window.api=async(path,options={})=>{const r=await fetch(path,{method:options.method||'GET',headers:{'content-type':'application/json','x-csrf-token':'owner-csrf','x-staff-csrf':'staff-csrf'},...(options.body?{body:JSON.stringify(options.body)}:{})});const b=await r.json();if(!r.ok){const e=Error(b.error);e.code=b.error;throw e;}return b;};
window.ready=await mountEmployeeDailyReporting(document.querySelector('main'),{api:window.api,mode:'${path==='/owner'?'owner':'employee'}'});
</script>`);return;
  }
  if(['/js/employee-daily-reporting.mjs','/js/employee-daily-report-model.mjs','/assets/employee-daily-reporting.css','/assets/employee-self-service.css','/js/api-client.js','/js/employee-cash-portal.js','/js/employee-self-service-portal.js','/js/staff-workflow-navigation.js'].includes(path)){
   res.setHeader('content-type',path.endsWith('css')?'text/css':'text/javascript');res.end(await readFile('public'+path));return;
  }
  if(path.startsWith('/public/employee/cash')||path.startsWith('/api/employee-self-service/cash')){
   const chunks=[];for await(const c of req)chunks.push(c);const text=Buffer.concat(chunks).toString();
   const r=await f.call(req.url,{method:req.method,...(text?{body:JSON.parse(text)}:{})});res.writeHead(r.status,{'content-type':'application/json'});res.end(JSON.stringify(r.body));return;
  }
  res.writeHead(404);res.end();
 });await new Promise(ok=>server.listen(0,'127.0.0.1',ok));t.after(()=>new Promise(ok=>{server.closeAllConnections();server.close(ok)}));return {f,url:'http://127.0.0.1:'+server.address().port};
}
const ready=async(page,url)=>{await page.goto(url);await page.waitForFunction(()=>window.ready===true);};
async function add(page,kind,amount,purpose,method='Cash',paidBy='Company'){
 await page.getByRole('button',{name:kind==='receipt'?'Add funds received':kind==='expense'?'Add expense':'Record cash handover',exact:true}).click();const line=page.locator('.edr-line').last();
 await line.getByLabel(kind==='receipt'?'Customer / source':'Description',{exact:true}).fill(purpose);await line.getByLabel('Amount (BWP)',{exact:true}).fill(amount);
 await line.getByLabel(kind==='expense'?'Receipt reference':'Payment / handover reference',{exact:true}).fill('REF-'+kind+'-'+amount);
 if(kind!=='handover')await line.getByLabel('Payment method',{exact:true}).selectOption({label:method});
 if(kind==='expense')await line.getByLabel('Paid by',{exact:true}).selectOption({label:paidBy});
}
test('mobile employee report survives a lost response, owner return, correction and approval',{timeout:60000},async t=>{
 const {f,url}=await site(t),employee=await browser.newContext({viewport:{width:360,height:800}}),owner=await browser.newContext({viewport:{width:1280,height:900}});t.after(async()=>{await employee.close();await owner.close();});
 const staff=await employee.newPage(),review=await owner.newPage();await ready(staff,url+'/staff');
 await staff.getByLabel('Work completed',{exact:true}).fill('Completed installation at the customer site.');
 await add(staff,'receipt','1000','Customer deposit');await add(staff,'receipt','500','Bank deposit','Bank transfer');await add(staff,'expense','200','Installation fuel');await add(staff,'expense','50','Personal transport','Cash','Employee — reimbursement claim');await add(staff,'handover','300','Cash deposited at bank');
 await staff.getByLabel('Cash on hand — closing physical count (BWP)',{exact:true}).fill('500');
 assert.ok(await staff.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 let lost=false;await staff.route('**/public/employee/cash/daily',async route=>{if(route.request().method()==='POST'&&!lost){lost=true;await route.fetch();await route.abort('failed');}else await route.continue();});
 await staff.getByRole('button',{name:'Submit report',exact:true}).click();await staff.getByRole('status').filter({hasText:'not confirmed'}).waitFor();assert.equal(await staff.getByLabel('Cash on hand — closing physical count (BWP)',{exact:true}).inputValue(),'500');
 await staff.getByRole('button',{name:'Submit report',exact:true}).click();await staff.getByRole('status').filter({hasText:'Report submitted.'}).waitFor();
 assert.equal(f.sql.prepare('SELECT count(*) n FROM employee_daily_cash_reports').get().n,1);assert.equal(f.sql.prepare('SELECT count(*) n FROM employee_daily_cash_history').get().n,1);
 await ready(review,url+'/owner');await review.locator('.edr-report>summary').click();await review.getByLabel('Owner review note',{exact:true}).fill('Please verify the closing cash count.');await review.getByRole('button',{name:'Return for correction',exact:true}).click();await review.getByRole('status').filter({hasText:'Report returned for correction.'}).waitFor();
 await ready(staff,url+'/staff');await staff.getByLabel('Cash variance or handover note',{exact:true}).fill('Cash count verified against receipts.');await staff.getByRole('button',{name:'Submit correction',exact:true}).click();await staff.getByRole('status').filter({hasText:'Report submitted.'}).waitFor();
 await review.getByRole('button',{name:'Refresh reports',exact:true}).click();await review.getByRole('status').filter({hasText:'Reports loaded.'}).waitFor();await review.locator('.edr-report>summary').click();await review.getByLabel('Owner review note',{exact:true}).fill('Opening balance and closing cash count verified.');await review.getByRole('button',{name:'Approve report',exact:true}).click();await review.getByRole('status').filter({hasText:'Report approved.'}).waitFor();
 await ready(staff,url+'/staff');assert.equal(await staff.getByRole('button',{name:'Report approved',exact:true}).isDisabled(),true);assert.equal(f.sql.prepare('SELECT count(*) n FROM employee_daily_cash_history').get().n,4);
 const downloadPromise=review.waitForEvent('download');await review.getByRole('button',{name:'Export reports (CSV)',exact:true}).click();const download=await downloadPromise;assert.equal(download.suggestedFilename(),'Employee_Reports_'+date+'_'+date+'.csv');
});
for(const width of [320,375,768,1280])test(`reporting controls stay within a ${width}px viewport`,async t=>{
 const {url}=await site(t),context=await browser.newContext({viewport:{width,height:900}});t.after(()=>context.close());const page=await context.newPage();
 await ready(page,url+'/staff');await add(page,'expense','100','Materials and transport for a long installation job');await page.getByLabel('Work completed',{exact:true}).fill('<img src=x onerror=alert(1)>');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));const controls=await page.locator('.employee-daily-reporting button').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().height));assert.ok(controls.every(h=>h>=44));
 assert.equal(await page.locator('img').count(),0);page.once('dialog',dialog=>dialog.accept());await ready(page,url+'/owner');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
});

test('the existing Employee portal opens consolidated reporting without Manager activation',async t=>{
 const {url}=await site(t),context=await browser.newContext({viewport:{width:375,height:850}});t.after(()=>context.close());const page=await context.newPage();await page.goto(url+'/full-staff');
 await page.getByRole('button',{name:'Daily reporting',exact:true}).waitFor();await page.getByRole('button',{name:'Daily reporting',exact:true}).click();
 await page.getByRole('heading',{name:'Daily work and money report',exact:true}).waitFor();assert.equal(await page.locator('#staffReportForm').isVisible(),false);
 assert.equal(await page.getByRole('button',{name:'Add funds received',exact:true}).isVisible(),true);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await page.locator('.employee-daily-reporting').getByLabel('Work completed',{exact:true}).fill('Installation completed.');await add(page,'receipt','100','Customer cash deposit');await page.getByLabel('Cash on hand — closing physical count (BWP)',{exact:true}).fill('100');
 await page.getByRole('button',{name:'Submit report',exact:true}).click();await page.locator('.employee-daily-reporting [role="status"]').filter({hasText:'Report submitted.'}).waitFor();assert.equal(await page.getByRole('button',{name:'Submit correction',exact:true}).isEnabled(),true);

});


test('confirmed report cannot be corrected after failed date readback until a fresh report loads',async t=>{
 const {f,url}=await site(t),context=await browser.newContext({viewport:{width:375,height:850}});t.after(()=>context.close());const page=await context.newPage();
 await ready(page,url+'/staff');await page.getByLabel('Work completed',{exact:true}).fill('Completed installation.');
 await add(page,'receipt','100','Customer deposit');
 await page.getByLabel('Cash on hand — closing physical count (BWP)',{exact:true}).fill('100');
 const routePattern='**/public/employee/cash/daily?date=*';
 const failRead=route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'readback_unavailable'})});
 await page.route(routePattern,failRead);
 await page.getByRole('button',{name:'Submit report',exact:true}).click();
 await page.getByRole('status').filter({hasText:'History could not reload'}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Submit report',exact:true}).isDisabled(),true);
 const earlier=new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10);
 await page.getByLabel('Report date',{exact:true}).fill(earlier);
 await page.getByRole('status').filter({hasText:'not confirmed'}).waitFor();
 assert.equal(await page.getByLabel('Report date',{exact:true}).inputValue(),date);
 assert.equal(await page.getByRole('button',{name:'Submit report',exact:true}).isDisabled(),true);
 assert.equal(await page.getByLabel('Work completed',{exact:true}).isDisabled(),true);
 assert.equal(f.sql.prepare('SELECT count(*) n FROM employee_daily_cash_reports').get().n,1);
 await page.unroute(routePattern,failRead);
 await ready(page,url+'/staff');
 assert.equal(await page.getByRole('button',{name:'Submit correction',exact:true}).isEnabled(),true);
});
