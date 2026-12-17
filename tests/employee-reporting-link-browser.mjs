import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright'):'playwright-core');
const executablePath=[process.env.CHROME_PATH,'/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
const browser=await chromium.launch({headless:true,executablePath,args:['--no-sandbox']});
let cases=0;
try{
 for(const viewport of [{width:320,height:640},{width:390,height:844},{width:844,height:390},{width:1280,height:900}]){
  for(const mode of ['incomplete','invalid','plan','network','server','success']){
   const page=await browser.newPage({viewport});
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   let state=mode,calls=0;
   await page.route('http://127.0.0.1:4179/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/public/daily-reporting/access'){
     calls++;
     assert.equal(route.request().method(),'POST');
     assert.deepEqual(route.request().postDataJSON(),{token:'a'.repeat(64)});
     if(state==='network')return route.abort('failed');
     const status=state==='invalid'?404:state==='plan'?402:state==='server'?503:200;
     const body=status===200?{employee:{name:'Synthetic Employee'},location:{name:'Synthetic Branch'},companyName:'Synthetic Company',reportDate:'2026-12-06'}:{error:state==='invalid'?'reporting_link_invalid_or_expired':state==='plan'?'daily_reporting_not_in_active_plan':'service_unavailable'};
     return route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
    }
    if(url.pathname==='/public/employee/cash/daily'){
     assert.equal(route.request().method(),'GET');
     assert.equal(route.request().headers()['x-reporting-link'],'a'.repeat(64));
     return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({report:null,reportDate:'2026-12-06',assignedLocations:[{id:'00000000-0000-4000-8000-000000000001'}],reconciliation:{openingMinor:0,advancesMinor:0,legacyExpensesMinor:0}})});
    }
    const filename=url.pathname==='/report/'?'report/index.html':url.pathname.slice(1);
    const type=filename.endsWith('.js')?'text/javascript':filename.endsWith('.css')?'text/css':filename.endsWith('.html')?'text/html':'image/png';
    return route.fulfill({contentType:type,body:readFileSync(new URL('../public/'+filename,import.meta.url))});
   });
   await page.goto('http://127.0.0.1:4179/report/#report='+(mode==='incomplete'?'short':'a'.repeat(64)));
   if(mode==='success'){
    await page.locator('#reporterDailyForm').waitFor({state:'visible'});
    assert.equal(await page.locator('#reporterEmployeeName').innerText(),'Synthetic Employee');
    await page.locator('#reporterIncludeCash').waitFor({state:'visible'});
    await page.locator('#reporterIncludeCash').check();
    await page.locator('#reporterCashReceived').fill('125.50');
    await page.locator('#reporterCashCount').fill('125.50');
    assert.match(await page.locator('#reporterCashTotals').innerText(),/P125\.50/);
    assert.equal(await page.locator('#reporterCashPassword').count(),0);
    assert.equal(await page.locator('#reporterRetryAccess').isVisible(),false);
   }else{
    await page.locator('#reporterPortalError').waitFor({state:'visible'});
    assert.doesNotMatch(await page.locator('.reporter-meta').innerText(),/Checking/,'failed verification must leave no indefinite Checking labels');
    assert.equal(await page.locator('#reporterDailyForm').isVisible(),false);
    const transient=['network','server'].includes(mode);
    assert.equal(await page.locator('#reporterRetryAccess').isVisible(),transient,'only temporary failures offer an on-page retry');
    if(mode==='incomplete')assert.equal(calls,0);
    if(mode==='invalid')assert.match(await page.locator('#reporterPortalError').innerText(),/expired.*replaced.*manager/i);
    if(transient){
     state='success';await page.locator('#reporterRetryAccess').click();
     await page.locator('#reporterDailyForm').waitFor({state:'visible'});
     assert.equal(await page.locator('#reporterPortalError').isVisible(),false);
     assert.equal(await page.locator('#reporterRetryAccess').isVisible(),false);
     assert.equal(await page.locator('#reporterEmployeeName').innerText(),'Synthetic Employee');
    }
   }
   assert.deepEqual(errors,[]);
   cases++;await page.close();
  }
 }
 console.log(`Employee reporting link browser: ${cases} cases passed (synthetic HTTP responses; local Chromium, not physical-device or hosted API acceptance).`);
}finally{await browser.close()}
