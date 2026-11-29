/**
 * Synthetic Chromium geometry checks for the actual reminder CSS and runtime.
 * No customer data, private accounts, payments, or production requests.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES
 ?path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright')
 :'playwright-core');
const executablePath=[process.env.CHROMIUM_EXECUTABLE_PATH,
 '/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser']
 .filter(Boolean).find(file=>fs.existsSync(file));
const css=fs.readFileSync('public/assets/delivery-reminder-notifications.css','utf8');
const runtime=fs.readFileSync('public/js/delivery-reminders-manager.js','utf8');
const html='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
 '<style>*{box-sizing:border-box}body{margin:0}#mobileRail{display:none}' +
 '@media(max-width:1000px){#mobileRail{display:block;position:fixed;bottom:0;left:0;right:0;height:86px;background:#eee}}</style>' +
 '<style>'+css+'</style></head><body><main id="dailyreports"></main><nav id="mobileRail" class="mobilebar"></nav>'+
 '<script>'+runtime+'</script></body></html>';
const viewports=[[320,640],[375,667],[414,896],[430,932],[768,1024],
 [667,375],[932,430],[768,375],[1280,375],[1280,768],
 [320,240],[200,320],[375,280]];
const browser=await chromium.launch({headless:true,executablePath,
 args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});
try{
 for(const [width,height] of viewports){
  const page=await browser.newPage({viewport:{width,height}});
  try{
   await page.addInitScript(()=>{
    window.BW={api:{createClient:()=>({request:async()=>({
     deliveryReminders:Array.from({length:12},(_,i)=>({
      locationId:'synthetic-'+i,employeeId:'test-'+i,
      jobType:i%2?'installation':'delivery',
      jobReference:'TEST-'+i,scheduledDate:'2026-11-24',
      locationName:'Test location',employeeName:'Synthetic person',daysUntil:i%3
     }))
    })})}};
   });
   await page.route('http://reminder-fixture.test/**',route=>route.fulfill({contentType:'text/html',body:html}));
   await page.goto('http://reminder-fixture.test/',{waitUntil:'load'});
   await page.waitForFunction(()=>document.getElementById('thebeDeliveryManagerBell')?.dataset.count==='12');
   const bell=page.locator('#thebeDeliveryManagerBell'),panel=page.locator('#thebeDeliveryManagerPopup');
   assert.equal(await bell.getAttribute('aria-label'),'Notifications: 12 unread delivery and installation reminders. Open notifications');
   if(await panel.isHidden())await bell.click();
   assert(await panel.isVisible(),'Reminder popup must open at '+width+'x'+height);
   assert.equal(await panel.locator('.thebe-delivery-reminder').count(),12);
   const g=await page.evaluate(()=>{
    const b=document.getElementById('thebeDeliveryManagerBell').getBoundingClientRect();
    const p=document.getElementById('thebeDeliveryManagerPopup').getBoundingClientRect();
    const rail=document.getElementById('mobileRail').getBoundingClientRect();
    const hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);
    return {b:b.toJSON(),p:p.toJSON(),rail:rail.toJSON(),
     mobile:matchMedia('(max-width:1000px)').matches,
     railHidden:getComputedStyle(document.getElementById("mobileRail")).visibility==="hidden",
     hitBell:!!hit?.closest('#thebeDeliveryManagerBell'),
     horizontalOverflow:document.documentElement.scrollWidth>innerWidth+1};
   });
   const label=width+'x'+height+' '+JSON.stringify(g);
   assert(!g.horizontalOverflow,'No horizontal overflow '+label);
   assert(g.b.left>=-1&&g.b.right<=width+1&&g.b.top>=-1&&g.b.bottom<=height+1,'Bell inside viewport '+label);
   assert(g.p.left>=-1&&g.p.right<=width+1&&g.p.top>=-1&&g.p.bottom<=height+1,'Panel inside viewport '+label);
   if(g.mobile){
    assert.equal(await bell.isVisible(),false,'Bell hides while the fixed reading sheet is open '+label);
    assert(g.p.top>=-1,'Independent sheet stays within viewport after bell positioning '+label);
    assert(g.p.top>=-1,'Phone popup starts inside viewport '+label);
    assert(g.railHidden,'Background mobile rail is suspended while reading notifications '+label);
    assert(g.p.bottom<=height-7,'Phone notification sheet uses full visual viewport without clipping '+label);
    assert.equal(await panel.getAttribute("aria-modal"),"true",'Mobile sheet is modal for accessibility '+label);
    assert.equal(await panel.locator("h2").textContent(),"Notifications 12",'Agreed notification count heading '+label);
    assert.equal(await panel.locator(".thebe-delivery-reminder strong").first().textContent(),"Delivery · Test location",'Agreed card heading '+label);
    const close=panel.getByRole('button',{name:'Close reminders'});
    assert(await close.isVisible(),'Sticky close remains reachable '+label);
    const closeBox=await close.boundingBox();
    assert(closeBox&&closeBox.y>=g.p.top-1&&closeBox.y+closeBox.height<=g.p.bottom+1,
      'Close remains inside sheet bounds '+label);
    assert(await panel.locator('h2').isVisible(),'Notification title visible '+label);
    await panel.locator('.thebe-delivery-sheet-list').evaluate(node=>node.scrollTop=node.scrollHeight);
    assert(await close.isVisible(),'Close remains visible after panel scroll '+label);
   }else{
    assert(g.hitBell,'Desktop bell remains clickable '+label);
    assert(g.p.right<=g.b.left||g.p.left>=g.b.right||g.p.bottom<=g.b.top||g.p.top>=g.b.bottom,'Desktop popup clears the movable bell '+label);
   }
   for(const state of ['mobile-nav-open','thebe-voice-active','thebe-ai-mobile-open']){
    await page.evaluate(name=>document.body.classList.add(name),state);
    assert.equal(await bell.isVisible(),false,'Bell yields to '+state+' at '+label);
    assert.equal(await panel.isVisible(),false,'Panel yields to '+state+' at '+label);
    await page.evaluate(name=>document.body.classList.remove(name),state);
   }
   assert(await panel.isVisible(),'Notification sheet restores after overlay '+label);
   assert.equal(await bell.isVisible(),!g.mobile,
     'Mobile reading sheet hides the bell, desktop behavior remains unchanged '+label);
   assert.equal(await panel.locator('.thebe-delivery-view-task').count(),12,
     'Each synthetic reminder has a View Task action '+label);
   assert.equal(await panel.locator('.thebe-delivery-mark-read').count(),12,
     'Each synthetic reminder has a Mark as Read action '+label);
   const firstRead=panel.locator('.thebe-delivery-mark-read').first();
   await firstRead.click();
   assert.equal(await panel.locator('.thebe-delivery-reminder').count(),11,'Unread filter removes acknowledged row '+label);
   await panel.locator('#thebeDeliveryAll').click();
   assert.equal(await panel.locator('.thebe-delivery-mark-read[aria-pressed="true"]').textContent(),'✓ Read','All filter retains read state '+label);
   assert.equal(await bell.getAttribute('data-count'),'11','Unread badge decreases without changing delivery status '+label);
   assert.match(await panel.locator('#thebeDeliveryActionStatus').textContent(),/does not complete/,
     'Reading a reminder cannot falsely complete the job '+label);
   await page.evaluate(()=>{window.showView=id=>{
     window.__lastOpenedView=id;
     document.getElementById(id)?.classList.add('active');
   }});
   await panel.locator('.thebe-delivery-view-task').first().click();
   assert.equal(await page.evaluate(()=>window.__lastOpenedView),'dailyreports',
     'View Task opens the existing Daily Reports workspace '+label);
   assert(await panel.isHidden(),'View Task closes the sheet to reveal its destination '+label);
   await bell.click();
   assert(await panel.isVisible(),'Bell reopens sheet after viewing a task '+label);
   await panel.getByRole('button',{name:'Close reminders'}).click();
   assert(await panel.isHidden(),'Dismiss works '+label);
   assert(await bell.isVisible(),'Bell reappears after notification close '+label);
   if(g.mobile)assert(await page.locator("#mobileRail").isVisible(),'Bottom navigation restores after Close '+label);
   const bellHit=await bell.evaluate(node=>{
     const b=node.getBoundingClientRect();
     return !!document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)?.closest('#thebeDeliveryManagerBell');
   });
   assert(bellHit,'Bell is a reachable tap target after close '+label);
   if(g.mobile){
     // Real pointer events: four corners, no drag-triggered popup, badge retained.
     for(const [targetX,targetY] of [
       [16,16],[width-16,16],[16,height-130],[width-16,height-130]
     ]){
       const before=await bell.boundingBox();
       await page.mouse.move(before.x+before.width/2,before.y+before.height/2);
       await page.mouse.down();
       await page.mouse.move(targetX,targetY,{steps:5});
       await page.mouse.up();
       assert(await panel.isHidden(),'Dragging cannot open reminders '+label);
       const moved=await bell.boundingBox();
       assert(moved.x>=7&&moved.x+moved.width<=width-7,'Dragged bell stays horizontal '+label);
       assert(moved.y>=7&&moved.y+moved.height<=height-103,'Dragged bell stays above nav '+label);
       assert.equal(await bell.getAttribute('data-count'),'11');
     }
     const saved=await bell.boundingBox();
     assert(await page.evaluate(()=>!!localStorage.getItem('thebe.delivery.bell.position.v2')));
     await page.reload({waitUntil:'load'});
     await page.waitForFunction(()=>document.getElementById('thebeDeliveryManagerBell')?.dataset.count==='12');
     const restored=await bell.boundingBox();
     assert(Math.abs(restored.x-saved.x)<=2&&Math.abs(restored.y-saved.y)<=2,
       'Bell position persists after reload '+label);
     await bell.focus();
     await page.keyboard.down('Alt');
     await page.keyboard.press('ArrowLeft');
     await page.keyboard.up('Alt');
     const keyboardMoved=await bell.boundingBox();
     assert(keyboardMoved.x<=restored.x-20,'Alt+Left repositions bell '+label);
     await page.keyboard.down('Alt');
     await page.keyboard.press('Home');
     await page.keyboard.up('Alt');
     assert(await page.evaluate(()=>!localStorage.getItem('thebe.delivery.bell.position.v2')),
       'Alt+Home resets local position '+label);
     await bell.click();
     assert(await panel.isVisible(),'Bell tap still opens after drag/reset '+label);
     await page.keyboard.press('Escape');
     assert(await panel.isHidden(),'Escape closes notification sheet '+label);
     assert(await bell.evaluate(node=>document.activeElement===node),'Focus returns to bell '+label);
   }
  }finally{await page.close()}
 }
 // Regression #2781/#2715: auth failures and transient read failures must
 // immediately remove previously rendered company job data from the DOM.
 // This is a wholly synthetic local fixture, never a production API request.
 {
  const page=await browser.newPage({viewport:{width:375,height:667}});
  try{
   await page.addInitScript(()=>{
    window.__reminderTestMode='ok';
    window.BW={api:{createClient:()=>({request:async()=>{
     if(window.__reminderTestMode!=='ok'){
      throw Object.assign(new Error('synthetic reminder read denied'),{
       status:window.__reminderTestMode==='unauthorized'?401:503
      });
     }
     return {deliveryReminders:[{
      locationId:'synthetic-location',employeeId:'synthetic-employee',
      jobType:'delivery',jobReference:'SYNTHETIC-PRIVATE-JOB',
      scheduledDate:'2026-11-24',locationName:'Synthetic location',
      employeeName:'Synthetic reporter',daysUntil:1
     }]};
    }})}};
   });
   await page.route('http://reminder-fixture.test/**',route=>route.fulfill({contentType:'text/html',body:html}));
   await page.goto('http://reminder-fixture.test/',{waitUntil:'load'});
   const bell=page.locator('#thebeDeliveryManagerBell');
   const popup=page.locator('#thebeDeliveryManagerPopup');
   await page.waitForFunction(()=>document.getElementById('thebeDeliveryManagerBell')?.dataset.count==='1');
   for(const mode of ['unauthorized','unavailable']){
    await bell.click();
    assert.equal(await popup.isVisible(),true,'Synthetic reminder sheet opens before '+mode);
    assert.equal(await popup.locator('.thebe-delivery-reminder').count(),1);
    assert.equal(await page.evaluate(()=>document.body.classList.contains('thebe-delivery-sheet-open')),true,
      'Open mobile notification sheet owns foreground navigation lane before '+mode);
    assert.equal(await page.locator('#mobileRail').evaluate(el=>getComputedStyle(el).visibility),'hidden',
      'Navigation rail yields to foreground notification sheet before '+mode);
    await page.evaluate(value=>{
     window.__reminderTestMode=value;
     document.dispatchEvent(new Event('visibilitychange'));
    },mode);
    await page.waitForFunction(()=>{
     const bell=document.getElementById('thebeDeliveryManagerBell');
     const popup=document.getElementById('thebeDeliveryManagerPopup');
     return bell?.hidden===true&&popup?.hidden===true
      &&popup.childElementCount===0
      &&document.getElementById('thebeDeliveryWorkspace')===null;
    },null,{timeout:7000});
    assert.equal(await bell.getAttribute('data-count'),'0','Unread count clears on failed '+mode+' read');
    assert.equal(await bell.getAttribute('aria-expanded'),'false','Bell closes on failed '+mode+' read');
    assert.equal(await popup.locator('.thebe-delivery-reminder').count(),0,
     'Company job details are removed after '+mode+' read failure');
    assert.equal(await page.evaluate(()=>document.body.classList.contains('thebe-delivery-sheet-open')),false,
     'Failed '+mode+' read must release foreground sheet state');
    assert.equal(await popup.getAttribute('aria-modal'),'false',
     'Failed '+mode+' read must reset stale modal semantics');
    assert.equal(await page.locator('#mobileRail').evaluate(el=>getComputedStyle(el).visibility),'visible',
     'Failed '+mode+' read must restore mobile bottom navigation');
    await page.evaluate(()=>{
     window.__reminderTestMode='ok';
     document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(()=>document.getElementById('thebeDeliveryManagerBell')?.dataset.count==='1'
     &&document.getElementById('thebeDeliveryWorkspace')?.textContent?.includes('Delivery / installation'),null,{timeout:7000});
    assert.equal(await bell.isVisible(),true,'Reminders recover after successful verified '+mode+' re-read');
   }
  }finally{await page.close()}
 }
 // Authenticated SPA company switching must clear old reminders immediately
 // and ignore a slow response that began before the company changed. Never
 // substitute synthetic fixture evidence for actual signed-in acceptance.
 {
  const scenarioHTML=html
   .replace('<main id="dailyreports"></main>',
    '<select id="companySelect"><option value="company-A">Company A</option><option value="company-B">Company B</option></select><main id="dailyreports"></main>')
   .replace('<script>'+runtime+'</script>',
    '<script>let currentUser={id:"synthetic-owner-A",tenantId:"synthetic-tenant-A"};</script><script>'+runtime+'</script>');
  const page=await browser.newPage({viewport:{width:375,height:667}});
  try{
   await page.addInitScript(()=>{
    window.__holdCompanyA=false;window.__denyNext=false;window.__oldRequestResolve=null;
    window.__requestCompanies=[];
    const responseFor=company=>({deliveryReminders:[{
     sourceReportId:'TEST-'+company,locationId:'synthetic-'+company,
     employeeId:'synthetic-worker',jobType:'delivery',
     jobReference:'PRIVATE-'+company,scheduledDate:'2026-11-24',
     locationName:'Fake '+company,employeeName:'Synthetic',daysUntil:1
    }]});
    window.__oldResponseFor=responseFor;
    window.BW={api:{createClient:()=>({request:()=>{
     const company=document.getElementById('companySelect')?.value||'company-A';
     window.__requestCompanies.push(company);
     if(window.__holdCompanyA&&company==='company-A')
      return new Promise(resolve=>{window.__oldRequestResolve=()=>resolve(responseFor(company))});
     if(window.__denyNext)return Promise.reject(Object.assign(Error('Synthetic auth denied'),{status:401}));
     return Promise.resolve(responseFor(company));
    }})}};
   });
   await page.route('http://reminder-fixture.test/**',route=>route.fulfill({contentType:'text/html',body:scenarioHTML}));
   await page.goto('http://reminder-fixture.test/',{waitUntil:'load'});
   await page.waitForFunction(()=>document.getElementById('thebeDeliveryWorkspace')?.textContent?.includes('PRIVATE-company-A'));
   const bell=page.locator('#thebeDeliveryManagerBell');
   await bell.click();
   assert(await page.locator('#thebeDeliveryManagerPopup').isVisible());
   await page.evaluate(()=>{
    window.__holdCompanyA=true;
    document.dispatchEvent(new Event('visibilitychange'));
   });
   await page.waitForFunction(()=>typeof window.__oldRequestResolve==='function');
   await page.selectOption('#companySelect','company-B');
   await page.waitForFunction(()=>document.getElementById('thebeDeliveryWorkspace')?.textContent?.includes('PRIVATE-company-B'));
   assert.equal(await page.locator('body').innerText().then(x=>x.includes('PRIVATE-company-A')),false,
    'Previous company reminder must disappear from the DOM on selection');
   await page.evaluate(()=>window.__oldRequestResolve());
   await page.waitForTimeout(30);
   assert.equal(await page.locator('body').innerText().then(x=>x.includes('PRIVATE-company-A')),false,
    'Late old-company response must not restore a stale reminder');
   assert.match(await page.locator('#thebeDeliveryWorkspace').innerText(),/PRIVATE-company-B/);
   // A new signed-in identity can arrive without reloading the SPA. Fail
   // closed when its fresh authenticated read fails, never reuse B's data.
   await page.evaluate(()=>{
    window.__denyNext=true;
    currentUser={id:'synthetic-owner-2',tenantId:'synthetic-tenant-2'};
    window.dispatchEvent(new Event('thebe:workspace-ready'));
   });
   await page.waitForFunction(()=>document.getElementById('thebeDeliveryWorkspace')===null);
   assert.equal(await bell.isVisible(),false,'Identity switch with read denial hides reminder bell');
   assert.equal(await page.evaluate(()=>document.body.classList.contains('thebe-delivery-sheet-open')),false,
    'Cross-account invalidation restores mobile navigation state');
   await page.evaluate(()=>{
    window.__denyNext=false;
    window.dispatchEvent(new Event('thebe:workspace-ready'));
   });
   await page.waitForFunction(()=>document.getElementById('thebeDeliveryWorkspace')?.textContent?.includes('PRIVATE-company-B'));
   assert.equal(await page.evaluate(()=>window.__requestCompanies.includes('company-B')),true);
  }finally{await page.close()}
 }
 console.log('PASS #2715/#2778: 13 real-Chromium geometries including short/zoom plus 401/503 stale-DOM security tests; full-viewport sheet, restored nav, focus, pointer drag, reload persistence, keyboard reset, Dock/voice/nav occlusion');
}finally{await browser.close()}
