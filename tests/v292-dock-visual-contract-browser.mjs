import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {injectOwnerCommandCentreAssets,externalizeWorkspaceHeadStyles} from '../cloudflare/src/production-entry.js';
import {versionReleaseAssets} from '../cloudflare/src/asset-release-identity.js';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright'):'playwright-core');
const html=fs.readFileSync('public/index.html','utf8');
const propertyStart=html.indexOf('  <section id="propertyintelligence"');
const propertyEnd=html.indexOf('</section>',propertyStart)+10;
const property=html.slice(propertyStart,propertyEnd).replace('class="view simplified-hub','class="view active simplified-hub');
let fixture=externalizeWorkspaceHeadStyles('<!doctype html>'+html.slice(html.indexOf('<html'),html.indexOf('</head>')+7)+'<body><section id="marketingGate" class="hidden" style="display:none"></section><section id="appShell" class="shell"><aside id="workspaceSidebar"><button>Home</button></aside><main id="mainContent"><div class="top"><h1 id="pageTitle">Property</h1></div>'+property+'</main></section></body></html>');
fixture=injectOwnerCommandCentreAssets(fixture);
fixture=versionReleaseAssets(fixture,'a'.repeat(40),{includeWorkspaceFixes:true});

const executablePath=[process.env.CHROMIUM_EXECUTABLE_PATH,'/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser'].filter(Boolean).find(p=>fs.existsSync(p));
const browser=await chromium.launch({headless:true,executablePath,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});

try{
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('http://localhost/**',route=>{
    const pathname=new URL(route.request().url()).pathname;
    if(pathname==='/')return route.fulfill({contentType:'text/html',body:fixture});
    if(pathname.endsWith('.js')&&!pathname.includes('thebe-live-voice')&&!pathname.includes('property-visibility'))return route.fulfill({contentType:'application/javascript',body:''});
    const file='public'+pathname;
    return fs.existsSync(file)?route.fulfill({path:file}):route.fulfill({status:404,body:''});
  });
  await page.addInitScript(()=>{window.currentWorkspaceRole=()=> 'owner';window.apiJson=async()=>({sessionCreationAllowed:false});});
  await page.goto('http://localhost/');
  await page.waitForSelector('#thebeAiDock',{state:'attached'});
 await page.locator('#thebeAiDockPill').click();
 await page.waitForSelector('#thebeAiDock');

  assert(await page.locator('#thebeAiDock .thebe-ai-conversation-voice').isVisible(),'empty composer offers voice');
  assert(await page.locator('#thebeAiDock .thebe-ai-send').isHidden(),'empty composer hides send');
  await page.locator('#thebeAiDockInput').fill('Review this workspace');
  const desktop=await page.evaluate(()=>{
    const dock=document.getElementById('thebeAiDock');
    const composer=dock.querySelector('.thebe-ai-compose');
    const send=dock.querySelector('.thebe-ai-send');
    const orb=dock.querySelector('.thebe-ai-orb-button');
    const core=dock.querySelector('.thebe-particle-core');
    const particleOrb=dock.querySelector('.thebe-particle-orb');
    const hiddenChrome=['.thebe-ai-presence','.thebe-ai-context-bar','.thebe-ai-mode-rail','.thebe-ai-foot','.thebe-ai-response-title'].map(selector=>{
      const element=dock.querySelector(selector);
      return {selector,present:Boolean(element),display:element?getComputedStyle(element).display:null};
    });
    const quickButtons=[...dock.querySelectorAll('.thebe-ai-quick button')];
    const visibleQuick=quickButtons.filter(button=>{
      const style=getComputedStyle(button),rect=button.getBoundingClientRect();
      return style.display!=='none'&&style.visibility!=='hidden'&&rect.width>0&&rect.height>0;
    });
    const dockStyle=getComputedStyle(dock),composeStyle=getComputedStyle(composer),sendStyle=getComputedStyle(send);
    const sendRect=send.getBoundingClientRect();
    const orbRect=orb.getBoundingClientRect(),coreRect=core.getBoundingClientRect();
    return {
      dockBackground:dockStyle.backgroundColor,
      dockColor:dockStyle.color,
      hiddenChrome,
      quickTotal:quickButtons.length,
      quickVisible:visibleQuick.length,
      quickRadius:visibleQuick[0]?getComputedStyle(visibleQuick[0]).borderRadius:null,
      composeBackground:composeStyle.backgroundColor,
      composeRadius:composeStyle.borderRadius,
      composeShadow:composeStyle.boxShadow,
      sendWidth:sendRect.width,
      sendHeight:sendRect.height,
      sendRadius:sendStyle.borderRadius,
      orbWidth:orbRect.width,
      orbHeight:orbRect.height,
      coreWidth:coreRect.width,
      coreHeight:coreRect.height,
      particleAfterDisplay:particleOrb?getComputedStyle(particleOrb,'::after').display:null
    };
  });

  assert.equal(desktop.dockBackground,'rgb(25, 25, 25)','workspace uses the user-selected charcoal surface');
  assert.equal(desktop.dockColor,'rgb(244, 244, 244)','workspace text contrasts with the charcoal surface');
  for(const item of desktop.hiddenChrome)assert(!item.present||item.display==='none',`${item.selector} must stay visually removed in V292`);
  assert.equal(desktop.quickTotal,0,'workspace does not render preset questions');
  assert.equal(desktop.quickVisible,0,'workspace dock hides preset question shortcuts');
  assert.equal(desktop.quickRadius,null,'hidden shortcuts have no visible pill geometry');
  assert.ok(['rgb(36, 36, 36)','rgb(37, 37, 37)','rgb(53, 53, 53)'].includes(desktop.composeBackground),'composer retains charcoal contrast, including its keyboard surface cue');
  assert.deepEqual(await page.locator('.thebe-ai-compose').evaluate(el=>{const s=getComputedStyle(el);return {border:parseFloat(s.borderWidth),outline:s.outlineStyle}}),{border:0,outline:'none'},'composer boundary remains invisible');
  assert.equal(desktop.composeRadius,'24px','composer keeps GPT-style rounded geometry');
  assert.equal(desktop.composeShadow,'none','composer stays visually flat');
  assert(Math.round(desktop.sendWidth)>=44,'send control provides a 44px horizontal target');
  assert(Math.round(desktop.sendHeight)>=44,'send control provides a 44px vertical target');
  assert.equal(desktop.sendRadius,'50%','send control remains a simple circular action');
  assert.equal(Math.round(desktop.orbWidth),68,'voice recovery target remains 68px');
  assert.equal(Math.round(desktop.orbHeight),68,'voice recovery target remains 68px vertically');
  assert(desktop.coreWidth>=18&&desktop.coreWidth<=24,`voice visual core stays intentionally small: ${desktop.coreWidth}px`);
  assert(desktop.coreHeight>=18&&desktop.coreHeight<=24,`voice visual core stays intentionally small vertically: ${desktop.coreHeight}px`);
  assert(desktop.coreWidth<desktop.orbWidth*.4&&desktop.coreHeight<desktop.orbHeight*.4,'voice visual remains much smaller than its recovery target');
  assert.equal(desktop.particleAfterDisplay,'none','decorative secondary voice ring stays removed');

  await page.getByRole('button',{name:'Expand Thebe panel',exact:true}).click();
  const expanded=await page.evaluate(()=>{
    const dock=document.getElementById('thebeAiDock');
    const buttons=[...dock.querySelectorAll('.thebe-ai-quick button')];
    return {
      expanded:document.body.classList.contains('thebe-ai-expanded'),
      total:buttons.length,
      visible:buttons.filter(button=>getComputedStyle(button).display!=='none'&&button.getBoundingClientRect().width>0).length,
      composerVisible:getComputedStyle(dock.querySelector('.thebe-ai-compose')).display!=='none'
    };
  });
  assert(expanded.expanded,'expanded state remains available');
  assert(expanded.visible>=desktop.quickVisible,'expansion never removes the primary shortcuts');
  if(expanded.total>3)assert(expanded.visible>3,'expanded state reveals the secondary shortcuts');
  assert(expanded.composerVisible,'composer remains available when expanded');

  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>!document.body.classList.contains('thebe-ai-dock-open'));
  await page.locator('#thebeAiDockPill').click();
  await page.locator('#thebeAiDock').waitFor({state:'visible'});
  const mobile=await page.evaluate(()=>{
    const dock=document.getElementById('thebeAiDock');
    const compose=dock.querySelector('.thebe-ai-compose');
    const send=dock.querySelector('.thebe-ai-send');
    const sendRect=send.getBoundingClientRect();
    return {
      dockBackground:getComputedStyle(dock).backgroundColor,
      composeBackground:getComputedStyle(compose).backgroundColor,
      sendWidth:sendRect.width,
      sendHeight:sendRect.height,
      hiddenChrome:['.thebe-ai-presence','.thebe-ai-context-bar','.thebe-ai-mode-rail','.thebe-ai-foot','.thebe-ai-response-title'].every(selector=>{const element=dock.querySelector(selector);return !element||getComputedStyle(element).display==='none';})
    };
  });
  assert.equal(mobile.dockBackground,'rgb(25, 25, 25)','mobile retains the charcoal workspace surface');
  assert.ok(['rgb(36, 36, 36)','rgb(37, 37, 37)','rgb(53, 53, 53)'].includes(mobile.composeBackground),'mobile keeps the same charcoal composer hierarchy and keyboard cue');
  assert(mobile.sendWidth>0&&mobile.sendHeight>0,'mobile retains a visible compact send action');
  assert(mobile.hiddenChrome,'mobile also keeps legacy dock chrome hidden');
  assert.deepEqual(errors,[],'V292 visual contract produces no browser errors');
  console.log('V292_DOCK_VISUAL_CONTRACT_PASS: monochrome shell, hidden legacy chrome and workspace presets, GPT-style composer, compact send action, preserved voice target, mobile parity');
}finally{
  await browser.close();
}
