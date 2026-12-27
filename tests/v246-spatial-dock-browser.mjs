import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {injectOwnerCommandCentreAssets,injectPublicThebeAssets,externalizeWorkspaceHeadStyles} from '../cloudflare/src/production-entry.js';
import {versionReleaseAssets} from '../cloudflare/src/asset-release-identity.js';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright'):'playwright-core');
const html=fs.readFileSync('public/index.html','utf8');
const property=html.slice(html.indexOf('  <section id="propertyintelligence"'),html.indexOf('</section>',html.indexOf('  <section id="propertyintelligence"'))+10).replace('class="view simplified-hub','class="view active simplified-hub');
let fixture=externalizeWorkspaceHeadStyles('<!doctype html>'+html.slice(html.indexOf('<html'),html.indexOf('</head>')+7)+'<body><section id="marketingGate" class="hidden" style="display:none"></section><section id="appShell" class="shell"><aside id="workspaceSidebar"><button>Home</button></aside><main id="mainContent"><div class="top"><h1 id="pageTitle">Property</h1><button id="businessAction">Business action</button></div>'+property+'</main></section></body></html>');
fixture=injectOwnerCommandCentreAssets(fixture);
fixture=versionReleaseAssets(fixture,'a'.repeat(40),{includeWorkspaceFixes:true});
const publicFixture=injectPublicThebeAssets(fs.readFileSync('public/home.html','utf8'));
const browser=await chromium.launch({headless:true,executablePath:[process.env.CHROMIUM_EXECUTABLE_PATH,'/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser'].filter(Boolean).find(p=>fs.existsSync(p)),args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:960}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('http://localhost/**',route=>{const pathname=new URL(route.request().url()).pathname;if(pathname==='/public-page')return route.fulfill({contentType:'text/html',body:publicFixture});if(pathname==='/')return route.fulfill({contentType:'text/html',body:fixture});if(pathname.endsWith('.js')&&!pathname.includes('thebe-live-voice')&&!pathname.includes('property-visibility'))return route.fulfill({contentType:'application/javascript',body:''});if(process.env.THEBE_DOCK_BASELINE&&pathname==='/assets/thebe-spatial-dock-v246.css')return route.fulfill({contentType:'text/css',body:''});const file='public'+pathname;return fs.existsSync(file)?route.fulfill({path:file}):route.fulfill({status:404,body:''})});
 await page.addInitScript(()=>{window.currentWorkspaceRole=()=> 'owner';window.apiJson=async()=>({sessionCreationAllowed:false});});
 await page.goto('http://localhost/');await page.waitForSelector('#thebeAiDock',{state:'attached'});
 await page.locator('#thebeAiDockPill').click();
 await page.waitForSelector('#thebeAiDock');
 await page.getByRole('tab',{name:'Analyse',exact:true}).click();
 const compactVoice=await page.evaluate(()=>{
  const dock=document.getElementById('thebeAiDock');
  dock.dataset.home='false';dock.dataset.conversation='true';
  const orb=dock.querySelector('.thebe-ai-orb-button');
  const mount=dock.querySelector('.thebe-ai-voice-mount');
  const legacy=dock.querySelector('.thebe-ai-voice-mount .btn');
  const answer=dock.querySelector('.thebe-ai-response-answer');
  let status=document.getElementById('thebeLiveVoiceStatus');
  if(!status){status=document.createElement('div');status.id='thebeLiveVoiceStatus';mount.append(status)}
  answer.textContent='RevenueAndComplianceSignalWithoutNaturalBreaks'.repeat(12);
  status.hidden=false;
  status.textContent='LiveVoiceStatusWithoutNaturalBreaks'.repeat(12);
  const orbRect=orb.getBoundingClientRect();
  return {orbWidth:orbRect.width,orbHeight:orbRect.height,legacyPresent:Boolean(legacy),legacyDisplay:legacy?getComputedStyle(legacy).display:null,dockClientWidth:dock.clientWidth,dockScrollWidth:dock.scrollWidth,answerClientWidth:answer.clientWidth,answerScrollWidth:answer.scrollWidth,statusClientWidth:status.clientWidth,statusScrollWidth:status.scrollWidth};
 });
 assert.equal(Math.round(compactVoice.orbWidth),0,'chat leaves the orb to the dedicated voice screen');
 const headerVoice=await page.getByRole('button',{name:/^Open (?:Thebe|Naledi) voice$/,exact:true}).boundingBox();
 assert(headerVoice.width>=44&&headerVoice.height>=44,'header keeps an accessible voice entry');
 assert.equal(Math.round(compactVoice.orbHeight),0,'idle chat does not reserve orb height');
 assert(!compactVoice.legacyPresent||compactVoice.legacyDisplay==='none','dock exposes one voice entry point rather than a duplicate legacy button');
 assert(compactVoice.dockScrollWidth<=compactVoice.dockClientWidth+1,`dock text must not spill horizontally: ${JSON.stringify(compactVoice)}`);
 assert(compactVoice.answerScrollWidth<=compactVoice.answerClientWidth+1,`AI answer must wrap inside the dock: ${JSON.stringify(compactVoice)}`);
 assert(compactVoice.statusScrollWidth<=compactVoice.statusClientWidth+1,`voice status must wrap inside the dock: ${JSON.stringify(compactVoice)}`);
 const normalDockWidths=new Map([[1440,547],[1200,456],[1199,256],[1180,256],[1024,256]]);
 for(const [width,expectedDockWidth] of normalDockWidths){
  await page.setViewportSize({width,height:960});
  await page.waitForFunction(expected=>Math.abs(document.getElementById('thebeAiDock').getBoundingClientRect().width-expected)<=1,expectedDockWidth);
  const geometry=await page.evaluate(()=>{const d=document.getElementById('thebeAiDock').getBoundingClientRect(),m=document.getElementById('mainContent').getBoundingClientRect(),c=document.querySelector('.property-calculator-v224').getBoundingClientRect();return {dock:{left:d.left,right:d.right,width:d.width},main:{left:m.left,right:m.right},card:{left:c.left,right:c.right,width:c.width},recovery:document.getElementById('thebeAiDock').dataset.cssRecovery}});
  assert(Math.abs(geometry.dock.width-expectedDockWidth)<=1,`unexpected dock width at ${width}: expected ${expectedDockWidth}, got ${geometry.dock.width}`);
  assert(geometry.main.right<=geometry.dock.left,`dock overlaps business content at ${width}: ${JSON.stringify(geometry)}`);
  assert(geometry.card.width<=680&&geometry.card.width>0,`calculator must remain compact at ${width}: ${JSON.stringify(geometry)}`);
  await page.locator('#businessAction').click();
 }
 await page.evaluate(()=>{
  const view=document.getElementById('propertyintelligence');
  view.classList.remove('active');
  view.getBoundingClientRect();
  view.classList.add('active');
 });
 await page.waitForFunction(()=>{const card=document.querySelector('.property-calculator-v224');return card&&card.getBoundingClientRect().width>0});
 assert((await page.locator('.property-calculator-v224').boundingBox()).width<=680,'Property calculator stays compact after native view reactivation without invoking legacy repair');
 await page.setViewportSize({width:1440,height:960});
 if(process.env.THEBE_SCREENSHOT_DIR){fs.mkdirSync(process.env.THEBE_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.THEBE_SCREENSHOT_DIR,'dock-desktop.png')})}
 await page.getByRole('button',{name:'Expand Thebe panel',exact:true}).click();
 for(const width of [1440,1200,1199,1024]){
  await page.setViewportSize({width,height:960});
  await page.waitForFunction(()=>{
   const bounds=document.getElementById('thebeAiDock').getBoundingClientRect();
   return Math.abs(bounds.width-innerWidth)<=1&&Math.abs(bounds.height-innerHeight)<=1;
  });
  assert.equal(await page.evaluate(()=>document.body.classList.contains('thebe-ai-dock-open')),false,
   'fullscreen does not reserve a workspace rail');
 }
 await page.setViewportSize({width:1440,height:960});
 await page.getByRole('button',{name:'Minimise Thebe dock',exact:true}).click();
 await page.locator('#thebeAiDockPill .thebe-ai-pill-open').click();
 await page.waitForFunction(()=>{
  const dock=document.getElementById('thebeAiDock').getBoundingClientRect();
  const main=document.getElementById('mainContent').getBoundingClientRect();
  return Math.abs(dock.width-547)<=1&&main.right<=dock.left;
 });
 // Business dialogs must own the interaction layer above the assistant.
 await page.evaluate(()=>{
  const modal=document.createElement('div');modal.className='modal open';modal.id='testBusinessModal';
  const action=document.createElement('button');action.textContent='Modal action';action.style.cssText='position:fixed;right:30px;top:150px;width:180px;height:50px';
  action.onclick=()=>{window.modalActionWorked=true};modal.append(action);document.body.append(modal);
 });
 await page.getByRole('button',{name:'Modal action',exact:true}).click();
 assert.equal(await page.evaluate(()=>window.modalActionWorked),true,'dock cannot occlude dialog actions');
 await page.evaluate(()=>document.getElementById('testBusinessModal').remove());
 // Controlled status boundary: no live service or real microphone access.
 await page.evaluate(()=>{window.mediaRequests=0;window.apiJson=()=>new Promise(resolve=>window.resolveVoiceGate=resolve);navigator.mediaDevices.getUserMedia=async()=>{window.mediaRequests++;throw Error('unexpected microphone acquisition')}});
 await page.getByRole('button',{name:/^Open (?:Thebe|Naledi) voice$/,exact:true}).click();
 const screen=page.locator('#thebeVoiceScreen');
 const endVoice=page.getByRole('button',{name:'End voice conversation'});
 await endVoice.waitFor({state:'visible'});
 assert(await screen.isHidden(),'healthy immersive voice hides the fallback controller');
 if(process.env.THEBE_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.THEBE_SCREENSHOT_DIR,'voice-fullscreen.png')});
 assert(await page.locator('#thebeAiDockInput').isEditable(),'voice must not block the dock composer');
 await endVoice.click();
 assert.equal(await screen.evaluate(el=>el.open),false,'end voice closes the voice session');
 await page.evaluate(()=>window.resolveVoiceGate({sessionCreationAllowed:true}));
 await page.waitForTimeout(30);assert.equal(await page.evaluate(()=>window.mediaRequests),0,'cancelled connection cannot acquire microphone');
 await page.evaluate(()=>{
  window.apiJson=async()=>({sessionCreationAllowed:true});
  navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>window.resolveMicrophone=resolve);
  window.pendingVoice=window.ThebeLiveVoice.start();
 });
 await page.waitForFunction(()=>typeof window.resolveMicrophone==='function');
 await page.evaluate(async()=>{window.ThebeLiveVoice.stop();window.stoppedTracks=0;window.resolveMicrophone({getTracks:()=>[{stop:()=>window.stoppedTracks++}]});await window.pendingVoice});
 assert.equal(await page.evaluate(()=>window.stoppedTracks),1,'microphone acquired after cancellation must be stopped');
 // Crossing into mobile must not inherit an explicitly opened desktop rail.
 await page.setViewportSize({width:844,height:390});
 await page.waitForFunction(()=>!document.body.classList.contains('thebe-ai-dock-open')&&getComputedStyle(document.getElementById('mainContent')).visibility!=='hidden');
 assert(!(await page.locator('#thebeAiDock').isVisible()),'desktop rail collapses on entering wide mobile');
 assert(await page.locator('#thebeAiDockPill').isVisible(),'mobile launcher is available after breakpoint transition');
 await page.locator('#thebeAiDockPill .thebe-ai-pill-open').click();
 await page.waitForFunction(()=>document.getElementById('thebeAiDock').dataset.expanded==='true');
 assert(!(await page.locator('#thebeAiDockInput').evaluate(el=>el===document.activeElement)),'mobile Aura entry does not focus the keyboard');
 await page.setViewportSize({width:390,height:844});
 assert(await page.locator('#thebeAiDock').isVisible(),'explicit mobile conversation survives mobile resize');
 await page.evaluate(()=>window.ThebeAiDock.close());
 await page.waitForFunction(()=>getComputedStyle(document.getElementById('mainContent')).visibility!=='hidden');
 await page.setViewportSize({width:1024,height:844});
 await page.waitForFunction(()=>window.ThebeAiDock.state().mobile===false);
 assert(!(await page.locator('#thebeAiDock').isVisible()),'an explicit close remains honored at desktop width');
 await page.locator('#thebeAiDockPill').click();
 await page.locator('#thebeAiDock').waitFor({state:'visible'});
 assert(await page.locator('#thebeAiDock').isVisible(),'the desktop launcher explicitly restores the conversation');
 await page.setViewportSize({width:1023,height:844});
 // Fullscreen already leaves the workspace visible before the resize event.
 // Wait for the dock's collapse too, so that pre-resize state cannot pass early.
 await page.waitForFunction(()=>document.getElementById('thebeAiDock').hidden&&!document.body.classList.contains('thebe-ai-dock-open')&&getComputedStyle(document.getElementById('mainContent')).visibility!=='hidden');
 assert(!(await page.locator('#thebeAiDock').isVisible()),'each desktop-to-mobile crossing restores workspace visibility');
 await page.setViewportSize({width:390,height:844});await page.evaluate(()=>window.ThebeAiDock.close());
 await page.locator('#thebeAiDockPill .thebe-ai-pill-open').click();
 await page.waitForFunction(()=>document.getElementById('thebeAiDock').dataset.expanded==='true');
 assert(await page.locator('#thebeAiDock').isVisible(),'mobile launcher opens Aura conversation');
 assert(await page.getByRole('button',{name:'Restore Thebe panel',exact:true}).isVisible(),'Aura retains the restore control in the production stylesheet cascade');
 for(const selector of ['.thebe-ai-header-voice','.thebe-ai-minimize','.thebe-ai-expand']){
  const r=await page.locator(selector).boundingBox();
  assert(r&&r.width>=44&&r.height>=44&&r.x>=0&&r.x+r.width<=390,'Aura header controls remain accessible in the production stylesheet cascade');
 }
 await page.getByRole('button',{name:'Minimise Thebe dock'}).click();assert(!(await page.locator('#thebeAiDock').isVisible()),'mobile conversation closes');
 await page.setViewportSize({width:1440,height:960});await page.goto('http://localhost/public-page');await page.waitForSelector('#thebeAiDock');
 const publicGeometry=await page.evaluate(()=>{const m=document.querySelector('#marketingGate main'),d=document.getElementById('thebeAiDock').getBoundingClientRect();return {padding:Number.parseFloat(getComputedStyle(m).paddingRight),mainRight:m.getBoundingClientRect().right,dockLeft:d.left}});
 assert.equal(publicGeometry.padding,0,'public content must reserve the dock lane only once');
 assert(publicGeometry.mainRight<=publicGeometry.dockLeft,'public dock stays outside page content');
 assert.deepEqual(errors,[],'no browser errors');
 console.log('V246_SPATIAL_DOCK_BROWSER_PASS: compact Property, reserved dock, compact single-entry voice, overflow containment, expansion, full-screen voice, focus, cancellation, mobile');
}finally{await browser.close()}
