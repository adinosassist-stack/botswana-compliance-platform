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
  const name=workspace?'Naledi':'Thebe';
  const openChat=workspace?'Open Naledi chat':'Open Thebe AI chat';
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
   window.SpeechRecognition=class {
    start(){window.dictationStarts=(window.dictationStarts||0)+1}
    stop(){}
   };
  });
  await page.goto('http://localhost/');
  if(!workspace){
   await page.addStyleTag({path:'public/assets/market-thebe-gemini-v273.css'});
   await page.addScriptTag({path:'public/js/market-thebe-gemini-narrow-v274.js'});
  }
  if(workspace){
   await page.addStyleTag({path:'public/assets/workspace-visual-consistency-v319.css'});
   await page.addScriptTag({path:'public/js/thebe-context-starters-v336.js'});
  }
  const dock=page.locator('#thebeAiDock'),input=page.locator('#thebeAiDockInput');
  await dock.waitFor({state:'attached'});
  await page.waitForFunction(()=>[...document.styleSheets].some(s=>s.href?.includes('thebe-ai-immersive-v1.css')));
  await page.evaluate(()=>{
   window.voiceStarts=[];
   window.ThebeLiveVoice={status:()=>({state:'idle'}),start:async options=>{window.voiceStarts.push(options)},stop(){}};
  });
  for(const [width,height] of [[1440,960],[1100,900],[834,600],[768,900],[390,844],[320,640],[390,430]]){
   await page.setViewportSize({width,height});
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   if(await dock.isHidden())await page.getByRole('button',{name:openChat,exact:true}).click();
   const expectedCanvas=workspace?'rgb(32, 33, 36)':'rgb(248, 248, 248)';
   await page.waitForFunction(color=>getComputedStyle(document.querySelector('#thebeAiDock')).backgroundColor===color,expectedCanvas);
   assert.equal(await dock.locator('.thebe-ai-title-copy b').textContent(),name);
   const welcome=dock.locator('.thebe-ai-chat-welcome');
   assert(await welcome.isVisible(),'empty chat has a centred welcome');
   if(workspace&&width===1440){
    const promptButtons=welcome.getByRole('group',{name:'Suggested Thebe actions'}).getByRole('button');
    assert.deepEqual(await promptButtons.allTextContents(),['Plan my day','Draft an invoice follow-up','Upcoming renewals']);
    const grab=dock.getByRole('separator',{name:'Resize Thebe assistant panel'});
    const handle=await grab.boundingBox();
    assert.ok(handle.height>(await dock.boundingBox()).height-30,'the Dock can resize along its edge');
    const before=(await dock.boundingBox()).width;
    const startX=handle.x+handle.width*.75,startY=handle.y+handle.height/2;
    const target=await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.className,{x:startX,y:startY});
    assert.equal(target,'thebe-workspace-dock-resize-handle');
    await page.mouse.move(startX,startY);
    await page.mouse.down();
    await page.mouse.move(startX-48,startY,{steps:6});
    assert.equal(await page.evaluate(()=>localStorage.getItem('thebe:workspace-dock:width:v1')),null,
      'drag samples do not repeatedly write storage');
    await page.mouse.up();
    const after=(await dock.boundingBox()).width;
    assert.ok(after>before+25,`drag should grow the Dock from ${before}px, got ${after}px`);
    assert.equal(await page.evaluate(()=>Number(localStorage.getItem('thebe:workspace-dock:width:v1'))),after);
    await page.getByRole('button',{name:'Minimise Thebe dock',exact:true}).click();
    assert.equal(await dock.isVisible(),false);
    const pill=page.locator('#thebeAiDockPill');
    assert.equal(await pill.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(11, 102, 214)');
    assert.ok(Math.abs((await pill.boundingBox()).x+(await pill.boundingBox()).width-width)<1,'blue launcher docks to the right edge');
    await pill.getByRole('button',{name:openChat,exact:true}).click();
    assert.equal((await dock.boundingBox()).width,after,'reopening restores the width');
   }
   if(workspace&&width<1024){
    await page.getByRole('button',{name:'Minimise Thebe dock',exact:true}).click();
    const launcher=page.getByRole('group',{name:'Naledi edge launcher',exact:true});
    assert.equal(await launcher.locator('.thebe-ai-pill-label').textContent(),'Naledi');
    const open=launcher.getByRole('button',{name:openChat,exact:true});
    const box=await open.boundingBox();
    assert.equal(await launcher.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(11, 102, 214)');
    assert.ok(box.width>=44&&box.height>=44&&Math.abs(box.x+box.width-width)<1,'mobile edge tab clears the workspace and has a touch target');
    await open.click();
    assert.ok(await launcher.isHidden(),'launcher yields when the Dock opens');
   }
   if(workspace&&width>=768&&width<1200){
    const grab=dock.getByRole('separator',{name:'Resize Thebe assistant panel'});
    await grab.waitFor();
    const panel=await dock.boundingBox(),handle=await grab.boundingBox();
    assert.equal(await dock.getAttribute('data-expanded'),'false','tablet starts in a side panel');
    assert.equal(panel.width,width<1024?300:320,'tablet starts at its compact width');
    assert.ok(handle.height>panel.height-30&&Math.abs(handle.x-panel.x)<=8,'resize target spans the vertical left edge');
    assert.ok(panel.x+panel.width<=width&&panel.x>width/2,'tablet panel stays on the right and clears most of the workspace');
    const x=handle.x+handle.width*.75,y=handle.y+handle.height/2;
    if(width===834){
     const session=await page.context().newCDPSession(page);
     await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
     await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-22,y}]});
     await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
     await session.detach();
    }else{
     await page.mouse.move(x,y);
     await page.mouse.down();
     await page.mouse.move(x-22,y,{steps:4});
     await page.mouse.up();
    }
    const widened=await dock.boundingBox();
    assert.ok(widened.width>panel.width&&Math.abs(widened.x+widened.width-panel.x-panel.width)<1,'drag changes width while keeping the right edge anchored');
    await grab.press('Home');
    assert.equal((await dock.boundingBox()).width,panel.width,'keyboard reset restores tablet width');
    if(width<1024){
     await page.getByRole('button',{name:'Maximize Thebe panel',exact:true}).click();
     assert.equal(await dock.getAttribute('data-expanded'),'true');
     assert.ok(await grab.isHidden());
     await page.getByRole('button',{name:'Restore Thebe panel',exact:true}).click();
     assert.equal((await dock.boundingBox()).width,panel.width);
    }
   }
   assert.match(await dock.locator('.thebe-ai-chat-greeting').innerText(),/^Happy |^Hello,/);
   assert.equal(await dock.locator('.thebe-ai-chat-question').innerText(),'What’s the plan today?');
   assert(await dock.locator('.thebe-ai-orb-button').isHidden(),'orb is reserved for voice');
   assert(await dock.locator('.thebe-aura-mute').isHidden(),'idle chat hides voice-session mute');
   assert(await dock.locator('.thebe-aura-end').isHidden(),'idle chat hides voice-session stop');
   const form=await dock.locator('.thebe-ai-compose').boundingBox();
   assert(form.y>=0&&form.y+form.height<=height,'composer clears viewport and keyboard');
   for(const label of ['Open chat menu',`Open ${name} voice`,'Dictate a message']){
    const target=page.getByRole('button',{name:label,exact:true});
    assert(await target.isVisible(),label+' is visible');
    const box=await target.boundingBox();assert(box.width>=44&&box.height>=44,label+' has a usable target');
   }
   assert.equal(await dock.locator('.thebe-ai-attach').isVisible(),workspace,'attachments retain workspace boundary');
   const shortcuts=page.getByRole('navigation',{name:`${name} navigation`});
   assert.equal(await shortcuts.getByRole('button').count(),3,'only Home, Thebe AI and More are shown');
   await input.fill('Keep my draft');
   await shortcuts.getByRole('button',{name:'Home',exact:true}).click();
   assert.equal(await input.inputValue(),'Keep my draft','Home preserves the draft');
   assert(await welcome.isVisible());
   await shortcuts.getByRole('button',{name:workspace?'Naledi':'Thebe AI',exact:true}).click();
   assert.equal(await input.inputValue(),'Keep my draft','AI restores the same draft');
   assert.equal(await shortcuts.getByRole('button',{name:workspace?'Naledi':'Thebe AI',exact:true}).getAttribute('aria-pressed'),'true');
   await shortcuts.getByRole('button',{name:'More',exact:true}).click();
   const more=page.getByRole('dialog',{name:'Chat navigation'});
   assert.equal(await more.getByRole('button',{name:'Add files',exact:true}).isVisible(),workspace,'More preserves the file boundary');
   await more.getByRole('button',{name:'Close chat menu',exact:true}).press('Escape');
   assert(await shortcuts.getByRole('button',{name:'More',exact:true}).evaluate(el=>el===document.activeElement),'More restores focus on close');
   assert(await page.getByRole('button',{name:`Send to ${name}`,exact:true}).isVisible(),'typing reveals Send');
   await page.getByRole('button',{name:'Open chat menu',exact:true}).click();
   const nav=page.getByRole('dialog',{name:'Chat navigation'});
   await nav.getByRole('button',{name:'Find in chat',exact:true}).click();
   assert(await page.getByRole('searchbox',{name:'Search this Thebe conversation'}).isVisible(),'menu opens functional chat search');
   assert.equal(await input.inputValue(),'Keep my draft');
   await page.getByRole('button',{name:'Close conversation search',exact:true}).click();
   await page.getByRole('button',{name:'Open chat menu',exact:true}).click();
   page.once('dialog',d=>d.accept());
   await nav.getByRole('button',{name:'New chat',exact:true}).click();
   assert.equal(await input.inputValue(),'','new chat clears confirmed draft');
   await page.getByRole('button',{name:'Dictate a message',exact:true}).click();
   assert(await page.getByRole('button',{name:'Stop dictation',exact:true}).isVisible(),'microphone starts real dictation handler');
   await page.getByRole('button',{name:'Stop dictation',exact:true}).click();
   const voiceCount=await page.evaluate(()=>voiceStarts.length);
   await page.getByRole('button',{name:`Open ${name} voice`,exact:true}).click();
   await page.waitForFunction(n=>voiceStarts.length===n+1,voiceCount);
   assert(await dock.locator('.thebe-ai-orb-button').isVisible(),'header voice opens existing orb screen');
   assert.equal(await page.evaluate(()=>voiceStarts.at(-1).mode),workspace?'workspace':'marketing');
   await page.getByRole('button',{name:'End voice conversation',exact:true}).click();
   assert.equal(await dock.evaluate(el=>getComputedStyle(el).backgroundColor),expectedCanvas,'ending voice restores the surface-specific chat theme');
   await page.evaluate(()=>window.ThebeAiDock.clear());
   assert.equal(await input.getAttribute('placeholder'),`Work with ${name}`,'ending voice restores the chat composer wording');
   if(process.env.THEBE_AURA_SCREENSHOT_DIR){
    fs.mkdirSync(process.env.THEBE_AURA_SCREENSHOT_DIR,{recursive:true});
    await page.screenshot({path:path.join(process.env.THEBE_AURA_SCREENSHOT_DIR,`chat-home-${workspace?'workspace':'market'}-${width}x${height}.png`)});
   }
  }
  await page.close();
 }
 console.log('Reference chat home passed: surface-specific canvas, greeting, menu/search/new chat, dictation, header voice, Send and workspace-only attachments across seven viewports.');
}finally{await browser.close()}
