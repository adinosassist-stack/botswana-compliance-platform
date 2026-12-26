import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {injectOwnerCommandCentreAssets,externalizeWorkspaceHeadStyles} from '../cloudflare/src/production-entry.js';
import {versionReleaseAssets} from '../cloudflare/src/asset-release-identity.js';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright'):'playwright-core');
const html=fs.readFileSync('public/index.html','utf8');
let fixture=externalizeWorkspaceHeadStyles(html.slice(0,html.indexOf('</head>')+7)+`<body><section id="marketingGate"></section><section id="appShell" style="display:none"><main id="mainContent"></main></section></body></html>`);
fixture=versionReleaseAssets(injectOwnerCommandCentreAssets(fixture),'a'.repeat(40),{includeWorkspaceFixes:true});
const executablePath=[process.env.CHROMIUM_EXECUTABLE_PATH,'/usr/bin/google-chrome','/usr/bin/chromium']
  .filter(Boolean).find(candidate=>fs.existsSync(candidate));
const browser=await chromium.launch({headless:true,executablePath,args:['--no-sandbox','--disable-dev-shm-usage']});
async function assertComposerContrast(input,phase,workspace){
 const measured=await input.evaluate(el=>{
  const luminance=value=>{
   const rgb=value.match(/\d+(?:\.\d+)?/g).slice(0,3).map(Number).map(c=>{const s=c/255;return s<=.04045?s/12.92:((s+.055)/1.055)**2.4});
   return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
  };
  const textStyle=getComputedStyle(el),surfaceStyle=getComputedStyle(el.closest('.thebe-ai-compose'));
  const text=luminance(textStyle.color),surface=luminance(surfaceStyle.backgroundColor);
  return {ratio:(Math.max(text,surface)+.05)/(Math.min(text,surface)+.05),
   ink:textStyle.color,surface:surfaceStyle.backgroundColor,
   surfaceLuminance:surface,
   backgroundImage:surfaceStyle.backgroundImage,
   surfaceMode:el.closest('#thebeAiDock').dataset.surface,
   textTransition:textStyle.transitionProperty,surfaceTransition:surfaceStyle.transitionProperty};
 });
 assert(measured.ratio>=4.5,phase+' composer text maintains readable contrast: '+JSON.stringify(measured));
 assert.equal(measured.surfaceMode,workspace?'workspace':'public',phase+' correct chat surface');
 if(!workspace){
  assert.equal(measured.surface,'rgb(255, 255, 255)',phase+' Market composer retains the white surface');
  assert.equal(measured.ink,'rgb(24, 24, 24)',phase+' Market composer retains the matching dark ink');
 }else assert(measured.surfaceLuminance<.15,phase+' Workspace composer remains charcoal');
 // A transition through the opposite surface's ink creates a low-contrast
 // intermediate frame even if the eventual theme colours are correct.
 assert.equal(measured.textTransition,'none',phase+' ink must not animate independently of its surface');
 assert.equal(measured.surfaceTransition,'none',phase+' surface must not animate independently of its ink');
}
try{
 for(const workspace of [false,true]){
  const page=await browser.newPage();page.setDefaultTimeout(5000);
  const errors=[],writes=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('http://localhost/**',route=>{
   const pathname=new URL(route.request().url()).pathname;
   if(pathname==='/')return route.fulfill({contentType:'text/html',body:workspace?fixture.replace('id="marketingGate"','id="marketingGate" style="display:none"').replace('id="appShell" style="display:none"','id="appShell"'):fixture});
   if(pathname.endsWith('.js')&&!/thebe-live-voice|thebe-dock-recovery-geometry|market-thebe-gemini-narrow/.test(pathname))return route.fulfill({contentType:'application/javascript',body:''});
   return fs.existsSync('public'+pathname)?route.fulfill({path:'public'+pathname}):route.fulfill({status:404});
  });
  await page.exposeFunction('recordApi', (url,opts)=>{if(opts?.method&&opts.method!=='GET')writes.push(url);return {sessionCreationAllowed:false}});
  await page.addInitScript(()=>{
   window.currentUser={id:'owner-a',tenantId:'tenant-a'};
   window.currentWorkspaceRole=()=> 'owner';
   window.apiJson=(url,opts)=>window.recordApi(url,opts);
  });
  await page.goto('http://localhost/');
  if(!workspace){
   await page.addStyleTag({path:'public/assets/market-thebe-gemini-v273.css'});
   await page.addScriptTag({path:'public/js/market-thebe-gemini-narrow-v274.js'});
  }
  const dock=page.locator('#thebeAiDock'),menu=page.getByRole('button',{name:'Open chat menu',exact:true});
  await dock.waitFor({state:'attached'});
  await page.waitForFunction(()=>[...document.styleSheets].some(s=>s.href?.includes('thebe-ai-immersive-v1.css')));
  if(await dock.isHidden())await page.getByRole('button',{name:/^Open (?:Thebe AI|Naledi) chat$/,exact:true}).click();
  const input=page.locator('#thebeAiDockInput'),nav=page.getByRole('dialog',{name:'Chat navigation'});
  for(const [width,height] of [[1440,960],[320,900],[390,430],[768,900]]){
   console.log(`Checking ${workspace?"Workspace":"Market"} ${width}×${height}`);
   await page.setViewportSize({width,height});
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   if(await dock.isHidden())await page.getByRole('button',{name:/^Open (?:Thebe AI|Naledi) chat$/,exact:true}).click();
   const expand=dock.locator('.thebe-ai-expand');
   if(await dock.getAttribute('data-expanded')==='true')await expand.click({timeout:3000});
   await expand.waitFor({state:'visible'});
   assert.equal(await expand.getAttribute('aria-pressed'),'false','maximize control remains visible on compact chat');
   await page.waitForFunction(color=>getComputedStyle(document.getElementById('thebeAiDock')).backgroundColor===color,workspace?'rgb(32, 33, 36)':'rgb(248, 248, 248)');
   await assertComposerContrast(input,'compact chat',workspace);
   await input.fill('Keep this unsent draft');
   await assertComposerContrast(input,'focused compact chat',workspace);
   await expand.click({timeout:3000});
   await page.waitForFunction(()=>{const box=document.querySelector('#thebeAiDock').getBoundingClientRect();return Math.abs(box.width-innerWidth)<2&&Math.abs(box.height-innerHeight)<2});
   assert.equal(await expand.getAttribute('aria-label'),'Restore Thebe panel');
   assert(await expand.isVisible(),'fullscreen exposes an explicit restore control');
   assert.equal(await input.inputValue(),'Keep this unsent draft','maximizing preserves draft');
   await assertComposerContrast(input,'maximized chat',workspace);
   await expand.click({timeout:3000});
   assert.equal(await dock.getAttribute('data-expanded'),'false');
   assert.equal(await input.inputValue(),'Keep this unsent draft','restoring preserves draft');
   await assertComposerContrast(input,'restored chat',workspace);
   await expand.click({timeout:3000});
   await page.waitForFunction(()=>{const box=document.querySelector('#thebeAiDock').getBoundingClientRect();return Math.abs(box.width-innerWidth)<2&&Math.abs(box.height-innerHeight)<2});
   await menu.click();
   assert(await nav.isVisible());
   await page.getByRole("button",{name:"Close chat menu",exact:true}).press("Shift+Tab");
   assert(await nav.getByRole("button",{name:workspace?"Business workspace":"Sign in to workspace",exact:true}).evaluate(el=>el===document.activeElement));
   await nav.getByRole("button",{name:workspace?"Business workspace":"Sign in to workspace",exact:true}).press("Tab");
   assert(await page.getByRole("button",{name:"Close chat menu",exact:true}).evaluate(el=>el===document.activeElement));
   const box=await nav.boundingBox();
   const fits=box&&box.x>=0&&box.y>=0&&box.x+box.width<=width+1&&box.y+box.height<=height+1;
   if(!fits){
    // Preserve the strict viewport contract; report only layout metadata on failure.
    const geometry=await nav.evaluate(node=>{
     const dock=document.getElementById("thebeAiDock");
     const describe=element=>{
      const {x,y,width,height}=element.getBoundingClientRect(),style=getComputedStyle(element);
      return {x,y,width,height,position:style.position,boxSizing:style.boxSizing,transform:style.transform,overflow:style.overflow};
     };
     return {navigation:describe(node),dock:dock?describe(dock):null,expanded:dock?.dataset.expanded??null,
      viewport:{width:innerWidth,height:innerHeight,scrollX,scrollY}};
    });
    assert.fail("navigation fits the viewport: "+JSON.stringify({surface:workspace?"Workspace":"Market",width,height,box,geometry}));
   }
   await page.getByRole('button',{name:'Close chat menu',exact:true}).press('Escape');
   assert(await nav.isHidden());assert(await menu.evaluate(el=>el===document.activeElement));
   assert.equal(await input.inputValue(),'Keep this unsent draft');
   await menu.click();
   await nav.getByRole('button',{name:'Find in chat',exact:true}).click();
   assert(await nav.isHidden());assert(await page.getByRole('searchbox',{name:'Search this Thebe conversation'}).evaluate(el=>el===document.activeElement));
   await page.getByRole('button',{name:'Close conversation search'}).click();
   await menu.click();
   page.once('dialog',d=>d.dismiss());
   await nav.getByRole('button',{name:'New chat',exact:true}).click();
   assert.equal(await input.inputValue(),'Keep this unsent draft');assert(await nav.isVisible());
   page.once('dialog',d=>d.accept());
   await nav.getByRole('button',{name:'New chat',exact:true}).click();
   assert.equal(await input.inputValue(),'');assert(await nav.isHidden());assert(await input.evaluate(el=>el===document.activeElement));
   await page.waitForFunction(()=>{const box=document.querySelector('#thebeAiDock').getBoundingClientRect();return Math.abs(box.width-innerWidth)<2&&Math.abs(box.height-innerHeight)<2});

  }
  // A company/identity change closes navigation without carrying prior chat state.
  if(workspace){
   await input.fill('Private draft');await menu.click();
   await page.evaluate(()=>{window.currentUser={id:'owner-b',tenantId:'tenant-b'};window.dispatchEvent(new Event('resize'))});
   await page.waitForFunction(()=>document.querySelector('#thebeAiDockInput').value==='');
   assert(await nav.isHidden());
  }
  assert.equal(writes.length,0,'menu/search/new chat never creates API writes or enables saved-chat staging');
  assert.deepEqual(errors,[]);await page.close();
 }
 console.log('Dock chat navigation passed on Market and Workspace at four desktop/mobile viewports');
}finally{await browser.close()}
