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
try{
 for(const workspace of [false,true]){
  const page=await browser.newPage();page.setDefaultTimeout(5000);
  await page.route('http://localhost/**',route=>{
   const pathname=new URL(route.request().url()).pathname;
   if(pathname==='/')return route.fulfill({contentType:'text/html',body:workspace?fixture.replace('id="marketingGate"','id="marketingGate" style="display:none"').replace('id="appShell" style="display:none"','id="appShell"'):fixture});
   if(pathname.endsWith('.js')&&!/thebe-live-voice|thebe-dock-recovery-geometry|market-thebe-gemini-narrow/.test(pathname))return route.fulfill({contentType:'application/javascript',body:''});
   return fs.existsSync('public'+pathname)?route.fulfill({path:'public'+pathname}):route.fulfill({status:404});
  });
  await page.addInitScript(()=>{
   window.currentWorkspaceRole=()=> 'owner';
   window.apiJson=async()=>({sessionCreationAllowed:false});
   window.SpeechRecognition=class {};
  });
  await page.goto('http://localhost/');
  if(!workspace){
   await page.addStyleTag({path:'public/assets/market-thebe-gemini-v273.css'});
   await page.addScriptTag({path:'public/js/market-thebe-gemini-narrow-v274.js'});
  }
  const dock=page.locator('#thebeAiDock'),input=page.locator('#thebeAiDockInput');
  await dock.waitFor({state:'attached'});
  for(const [width,height] of [[1440,960],[1100,900],[768,900],[390,900],[320,900]]){
   await page.setViewportSize({width,height});
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   if(await dock.isHidden())await page.getByRole('button',{name:/^Open (?:Thebe AI|Naledi) chat$/,exact:true}).click();
   for(const expanded of [false,true]){
    if((await dock.getAttribute('data-expanded')==='true')!==expanded)await dock.locator('.thebe-ai-expand').evaluate(el=>el.click());
    for(const text of ['', 'A draft that remains editable']){
     await input.fill(text);
     await input.press('Tab');await page.keyboard.press('Shift+Tab');
     assert(await input.evaluate(el=>el===document.activeElement),'keyboard reaches the input');
     const visual=await input.evaluate(el=>{
      const s=getComputedStyle(el),form=el.closest('form'),f=getComputedStyle(form);
      const boxes=[...form.querySelectorAll('textarea,button')].filter(n=>n.getClientRects().length).map(n=>{const r=n.getBoundingClientRect();return {name:n.className,left:r.left,right:r.right,width:r.width,top:r.top,bottom:r.bottom}});
      return {outline:s.outlineStyle,border:parseFloat(s.borderWidth),shadow:s.boxShadow,boxes,formOutline:f.outlineStyle,formBorder:f.borderColor,formBackground:f.backgroundColor};
     });
     const context=JSON.stringify({workspace,width,expanded,text,visual});
     assert.equal(visual.outline,'none','no inner focus rectangle: '+context);
     assert.equal(visual.border,0,'no nested input border: '+context);
     assert.equal(visual.shadow,'none','no inner shadow: '+context);
     for(let i=1;i<visual.boxes.length;i++)assert(visual.boxes[i].left>=visual.boxes[i-1].right+3,'composer controls have visible separation: '+context);
     assert(visual.boxes[0].width>=38,'input/action remains usable: '+context);
    }
   }
  }
  await page.close();
 }
 console.log('Single composer surface and separated controls passed on Market and Workspace at five widths, normal and fullscreen, empty and drafted.');
}finally{await browser.close()}
