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
  for(const workspace of [false,true]){
    const page=await browser.newPage({viewport:{width:1440,height:960}});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    let captured=null,resolveReview;
    await page.exposeFunction('reviewFiles',body=>{captured=JSON.parse(body);return new Promise(resolve=>{resolveReview=resolve})});
    await page.route('http://localhost/**',route=>{
      const pathname=new URL(route.request().url()).pathname;
      if(pathname==='/'){
        const document=workspace?fixture:fixture.replace('id="marketingGate" class="hidden" style="display:none"','id="marketingGate"').replace('id="appShell" class="shell"','id="appShell" class="shell hidden" style="display:none;visibility:hidden"');
        return route.fulfill({contentType:'text/html',body:document});
      }
      if(pathname.endsWith('.js')&&!pathname.includes('thebe-live-voice')&&!pathname.includes('thebe-dock-recovery-geometry-v269'))return route.fulfill({contentType:'application/javascript',body:''});
      const file='public'+pathname;
      return fs.existsSync(file)?route.fulfill({path:file}):route.fulfill({status:404,body:''});
    });
    await page.addInitScript(()=>{
      window.currentWorkspaceRole=()=> 'owner';
      window.apiJson=async(url,opts)=>url==='/api/ai/advisor'?window.reviewFiles(opts.body):({sessionCreationAllowed:false});
    });
    await page.goto('http://localhost/');
    await page.waitForSelector('#thebeAiDock',{state:'attached'});
    if(workspace)await page.getByRole('button',{name:/^Open (?:Thebe AI|Naledi) chat$/,exact:true}).click();
    const dock=page.locator('#thebeAiDock'),input=page.locator('#thebeAiDockInput');
    const audio=dock.locator('.thebe-ai-header-voice'),send=dock.locator('.thebe-ai-send'),plus=dock.locator('.thebe-ai-attach');
    await dock.waitFor({state:'visible'});
    if(!workspace)assert(await dock.locator('.thebe-ai-quick').isHidden(),'chat home keeps the message lane clear');
    if(workspace){
      const presets=dock.locator('.thebe-ai-quick');
      assert.equal(await presets.isVisible(),false,'workspace dock must not show preset question tiles');
      assert(await input.isVisible(),'workspace composer remains available without presets');
    }
    // Exercise both actual surfaces before the later privacy-reset scenario exits Workspace.
    const unsentDraft='Draft must survive mobile viewport and keyboard changes';
    await input.fill(unsentDraft);
    for(const [width,height] of [[320,900],[360,900],[390,900],[390,430],[768,900],[1100,900],[1440,960]]){
      await page.setViewportSize({width,height});
      await page.waitForFunction(({width,height})=>innerWidth===width&&innerHeight===height,{width,height});
      assert(await dock.evaluate(el=>Number.parseFloat(el.style.getPropertyValue('--thebe-visible-height'))>0),'dock keeps a positive visible viewport height after resize');
      // Let the resize listener apply its intentional desktop-to-mobile collapse.
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      if(await dock.isHidden())await page.getByRole('button',{name:/^Open (?:Thebe AI|Naledi) chat$/,exact:true}).click();
      await dock.waitFor({state:'visible'});
      const draftAfterResize=await input.inputValue();
      if(draftAfterResize!==unsentDraft){
        const diagnostic=await page.evaluate(()=>{
          const target=document.querySelector('#thebeAiDockInput');
          const surface=document.querySelector('#thebeAiDock');
          const pill=document.querySelector('#thebeAiDockPill');
          return {
            innerWidth,innerHeight,
            surface:surface?.dataset?.surface,
            workspaceVisible:surface?.dataset?.workspaceVisible,
            dockHidden:surface?.hidden,
            dockDisplay:surface?getComputedStyle(surface).display:null,
            pillHidden:pill?.hidden,
            textareaCount:document.querySelectorAll('#thebeAiDockInput').length,
            textareaConnected:target?.isConnected,
            textareaVisible:target?!!target.getClientRects().length:false,
            composerValueLength:target?.value?.length,
            currentDockState:window.ThebeAiDock?.state?.()
          };
        });
        assert.fail('same-surface resize cleared unsent draft: '+JSON.stringify({workspace,viewport:{width,height},actual:draftAfterResize,diagnostic}));
      }
      assert.equal(draftAfterResize,unsentDraft,'same-surface resize preserves draft');
      assert.equal(await page.evaluate(()=>window.ThebeAiDock.state().workspaceVisible),workspace,'resize preserves surface identity');
      for(const control of [dock.locator('.thebe-ai-compose'),input,send]){
        await control.waitFor({state:'visible'});
        const bounds=await control.evaluate(el=>{const r=el.getBoundingClientRect();return {control:el.className,left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight,dock:window.ThebeAiDock.state(),display:getComputedStyle(el).display,dockDisplay:getComputedStyle(document.querySelector("#thebeAiDock")).display}});
        assert(bounds.left>=-1&&bounds.right<=bounds.width+1,'composer controls stay horizontally within viewport');
        assert(bounds.bottom>bounds.top,'composer controls retain hit targets: '+JSON.stringify({workspace,width,height,bounds}));
        assert(bounds.top>=-1&&bounds.bottom<=bounds.height+1,'composer controls remain vertically accessible: '+JSON.stringify({workspace,width,height,bounds}));
      }
    }
    await input.fill('');
    assert.equal(await dock.locator('.thebe-ai-audio').count(),0,'duplicate composer microphone removed');assert(await audio.isVisible(),'idle voice is available');assert(await send.isHidden(),'idle send hidden');
    assert.equal(await plus.isVisible(),workspace,'files restricted to workspace');
    await input.fill('a');assert(await send.isVisible(),'one character offers send');assert(await audio.isVisible(),'voice entry remains available while drafting');
    await input.fill('');assert(await audio.isVisible(),'clearing restores voice');
    await page.evaluate(()=>{window.voiceStarts=[];window.ThebeLiveVoice={status:()=>({state:'idle'}),start:async options=>{window.voiceStarts.push(options)},stop:()=>{}}});
    await audio.click();
    const endVoice=dock.getByRole('button',{name:'End voice conversation'});
    await endVoice.waitFor({state:'visible'});
    if(workspace)await dock.locator('.thebe-workspace-dock-resize-handle').waitFor({state:'hidden'});
    assert(await page.locator('#thebeVoiceScreen').isHidden(),'healthy immersive mode hides the legacy controller');
    await page.waitForFunction(()=>window.voiceStarts.length===1);
    assert.equal(await page.evaluate(()=>voiceStarts[0].mode),workspace?'workspace':'marketing');
    const orb=dock.locator('.thebe-particle-orb'),flow=orb.locator('.thebe-aura-ribbon-flow');
    await flow.waitFor({state:'visible'});
    await page.waitForFunction(()=>{const r=document.querySelector('#thebeAiDock').getBoundingClientRect();return Math.abs(r.width-innerWidth)<2&&Math.abs(r.height-innerHeight)<2},{},{timeout:5000}).catch(async error=>{
      const geometry=await dock.evaluate(el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return {surface:el.dataset.surface,expanded:el.dataset.expanded,cssRecovery:el.dataset.cssRecovery,keyboard:el.dataset.keyboard,rect:{x:r.x,y:r.y,width:r.width,height:r.height},position:s.position,viewport:{width:innerWidth,height:innerHeight},voice:document.body.classList.contains('thebe-voice-active')}});
      assert.fail('voice must cover the viewport: '+JSON.stringify(geometry)+'; '+error.message);
    });
    await page.evaluate(()=>{
      dispatchEvent(new CustomEvent('thebe-live-event',{detail:{event:{type:'input_audio_buffer.speech_started'}}}));
      dispatchEvent(new CustomEvent('thebe-live-audio-level',{detail:{channel:'input',level:.8,brightness:.7}}));
    });
    assert.equal(await orb.evaluate(el=>el.style.getPropertyValue('--thebe-aura-energy')),'0.800','listening responds to real meter event contract');
    assert.equal(await flow.evaluate(el=>getComputedStyle(el).animationDuration),'2.8s');
    await page.evaluate(()=>dispatchEvent(new CustomEvent('thebe-live-audio-level',{detail:{channel:'output',level:1,brightness:1}})));
    assert.equal(await orb.evaluate(el=>el.style.getPropertyValue('--thebe-aura-energy')),'0.800','irrelevant audio channel does not move listening orb');
    await input.fill('I can continue typing during voice');
    await page.evaluate(()=>{
      dispatchEvent(new CustomEvent('thebe-live-event',{detail:{event:{type:'conversation.item.input_audio_transcription.delta',delta:'Show my open invoices'}}}));
      dispatchEvent(new CustomEvent('thebe-live-event',{detail:{event:{type:'response.output_audio_transcript.delta',delta:'Here are your outstanding invoices'}}}));
    });
    await page.evaluate(()=>dispatchEvent(new CustomEvent('thebe-live-audio-level',{detail:{channel:'output',level:.6,brightness:.8}})));
    assert.equal(await orb.evaluate(el=>el.style.getPropertyValue('--thebe-aura-energy')),'0.600','speaking responds to output meter event contract');
    assert.equal(await flow.evaluate(el=>getComputedStyle(el).animationDuration),'1.9s');
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await flow.evaluate(el=>getComputedStyle(el).animationName),'none','reduced motion pauses ribbon flow');
    await page.emulateMedia({reducedMotion:'no-preference'});
    const activity=dock.locator('.thebe-ai-voice-chat-activity');
    await activity.waitFor({state:'visible'});
    assert((await activity.innerText()).includes('Show my open invoices'),'user speech appears in dock');
    assert((await activity.innerText()).includes('Here are your outstanding invoices'),'assistant speech appears in dock');
    assert.equal(await input.inputValue(),'I can continue typing during voice','voice cannot overwrite typed draft');
    assert(await endVoice.isVisible(),'voice remains active while typing');
    await input.fill('');
    await endVoice.click();
    assert.equal(await page.locator('#thebeVoiceScreen').evaluate(el=>el.open),false,'ending voice closes floating dialog');
    assert.equal(await page.evaluate(()=>document.body.classList.contains('thebe-voice-active')),false,'ending voice restores dock presentation');
    // Exercise the same fullscreen voice entry/exit at an Android-sized viewport.
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    if(await dock.isHidden())await page.getByRole('button',{name:/^Open (?:Thebe AI|Naledi) chat$/,exact:true}).click();
    // The launcher is a group containing chat, microphone and drag controls.
    // A group-centre click may start voice rather than open chat. Exercise the
    // actual accessible chat action, then ensure it never starts a voice session.
    await dock.waitFor({state:'visible'});
    assert.equal(await page.evaluate(()=>window.voiceStarts.length),1,'opening mobile chat does not start voice');
    assert.equal(await page.evaluate(()=>document.body.classList.contains('thebe-voice-active')),false,'opening mobile chat restores the chat surface');
    assert(await audio.isVisible(),'header voice is visible after desktop voice exit and mobile chat reopening');
    assert(await audio.isEnabled(),'header voice is available after desktop voice exit');
    await audio.click();
    await page.waitForFunction(()=>window.voiceStarts.length===2);
    await flow.waitFor({state:'visible'});
    await page.waitForFunction(()=>{const r=document.querySelector('#thebeAiDock').getBoundingClientRect();return Math.abs(r.width-innerWidth)<2&&Math.abs(r.height-innerHeight)<2},{},{timeout:5000}).catch(async error=>{
      const geometry=await dock.evaluate(el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return {surface:el.dataset.surface,expanded:el.dataset.expanded,cssRecovery:el.dataset.cssRecovery,keyboard:el.dataset.keyboard,rect:{x:r.x,y:r.y,width:r.width,height:r.height},position:s.position,viewport:{width:innerWidth,height:innerHeight},voice:document.body.classList.contains('thebe-voice-active')}});
      assert.fail('voice must cover the viewport: '+JSON.stringify(geometry)+'; '+error.message);
    });
    assert(await endVoice.isVisible(),'mobile fullscreen has an accessible End voice action');
    await endVoice.click();
    assert.equal(await page.evaluate(()=>document.body.classList.contains('thebe-voice-active')),false,'mobile voice restores chat');
    await page.setViewportSize({width:1440,height:960});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    if(await dock.isHidden())await page.getByRole('button',{name:/^Open (?:Thebe AI|Naledi) chat$/,exact:true}).click();
    if(workspace){
      const resize=dock.locator('.thebe-workspace-dock-resize-handle');
      // The mobile chat launcher deliberately maximizes chat. Voice exit
      // preserves that chat mode, even when returning to a desktop viewport.
      // Resize is meaningful only after explicitly restoring the compact rail.
      await dock.waitFor({state:'visible'});
      assert.equal(await dock.getAttribute('data-expanded'),'true','mobile chat remains maximized after voice exit and desktop resize');
      await resize.waitFor({state:'attached'});
      await resize.waitFor({state:'hidden'});
      const savedWhileMaximized=await page.evaluate(()=>localStorage.getItem('thebe:workspace-dock:width:v1'));
      // A stale event from a previously focused grip must not change the
      // user's stored compact width while the maximized surface owns the UI.
      await resize.dispatchEvent('keydown',{key:'ArrowLeft'});
      assert.equal(await page.evaluate(()=>localStorage.getItem('thebe:workspace-dock:width:v1')),savedWhileMaximized,'maximized resize events leave the compact preference unchanged');
      await page.waitForFunction(()=>{const r=document.querySelector('#thebeAiDock').getBoundingClientRect();return Math.abs(r.width-innerWidth)<2&&Math.abs(r.height-innerHeight)<2});
      await dock.getByRole('button',{name:'Restore Thebe panel',exact:true}).click();
      assert.equal(await dock.getAttribute('data-expanded'),'false','restore returns the user to compact chat');
      await resize.waitFor({state:'visible'});
      // Wait for the compact width controller, not for the no-overlap assertion.
      await page.waitForFunction(()=>{
        const d=document.querySelector('#thebeAiDock'),r=d.getBoundingClientRect();
        const width=parseFloat(getComputedStyle(document.body).getPropertyValue('--thebe-spatial-width'));
        return Number.isFinite(width)&&r.left>0&&Math.abs(r.width-width)<2&&Math.abs(r.right-(innerWidth-16))<2;
      });
      const measureLane=()=>page.evaluate(()=>{
        const dock=document.querySelector('#thebeAiDock');
        const main=document.querySelector('#mainContent');
        const shell=document.querySelector('#appShell');
        const dockRect=dock.getBoundingClientRect();
        const mainRect=main.getBoundingClientRect();
        const shellRect=shell.getBoundingClientRect();
        return {
          dockOuter:dockRect.width,
          dockLeft:dockRect.left,
          mainRight:mainRect.right,
          shellRight:shellRect.right,
          shellPaddingRight:getComputedStyle(shell).paddingRight,
          spatial:parseFloat(getComputedStyle(document.body).getPropertyValue('--thebe-spatial-width')),
          reserved:document.body.classList.contains('thebe-ai-dock-open'),
          expanded:dock.dataset.expanded,
          voice:document.body.classList.contains('thebe-voice-active'),
          floating:dock.dataset.workspaceFloating,
          saved:Number(localStorage.getItem('thebe:workspace-dock:width:v1'))
        };
      });
      const initialLane=await measureLane();
      assert(initialLane.mainRight<=initialLane.dockLeft,'workspace content remains outside the dock before resizing: '+JSON.stringify(initialLane));
      const beforeWidth=initialLane.dockOuter;
      await resize.press('ArrowLeft');
      await page.waitForFunction(previous=>document.querySelector('#thebeAiDock').getBoundingClientRect().width>previous,beforeWidth);
      const resized=await measureLane();
      assert(resized.dockOuter>beforeWidth,'keyboard resize grows right-anchored workspace dock');
      assert(Number.isFinite(resized.spatial)&&resized.spatial>0,'workspace resize updates the spatial rail preference');
      assert(resized.mainRight<=resized.dockLeft,'workspace content remains outside the rendered dock footprint: '+JSON.stringify(resized));
      assert.equal(resized.saved,Math.round(resized.spatial),'workspace dock width persists');
      await resize.press('Home');
      assert.equal(await page.evaluate(()=>localStorage.getItem('thebe:workspace-dock:width:v1')),null,'Home resets saved dock width');
      const resetLane=await measureLane();
      assert(resetLane.mainRight<=resetLane.dockLeft,'resetting width preserves the workspace lane: '+JSON.stringify(resetLane));

      const file={name:'sales.txt',mimeType:'text/plain',buffer:Buffer.from('Sales total: P1200')};
      await dock.locator('input[type=file]').setInputFiles(file);
      assert(await send.isVisible(),'file-only draft offers send');assert(await audio.isVisible(),'voice entry remains available while drafting');
      assert(await dock.locator('.thebe-ai-attachments').isVisible());
      await dock.locator('.thebe-ai-attachments button').click();assert(await audio.isVisible(),'removing last file restores audio');
      await dock.locator('input[type=file]').setInputFiles(file);
      await send.click();await page.waitForFunction(()=>window.ThebeAiDock.state().textBusy);
      for(let i=0;i<100&&!captured;i++)await page.waitForTimeout(20);
      assert(captured,'workspace review submitted');assert.equal(Buffer.from(captured.attachments[0].data,'base64').toString(),'Sales total: P1200');
      assert(await plus.isDisabled(),'busy upload disabled');
      resolveReview({mode:'ask',answer:'Sales total is P1200.',summary:'Sales total is P1200.',priorities:[],references:[{ref:'FILE-1',type:'user_attachment',label:'sales.txt'}],caveats:['User-supplied file']});
      await page.waitForFunction(()=>!window.ThebeAiDock.state().textBusy);
      assert(await dock.locator('.thebe-ai-attachments').isHidden(),'successful review clears files');assert(await audio.isVisible());
      // Release 675 live defect: populated desktop -> maximize -> minimize ->
      // mobile viewport. A fresh mobile load alone cannot qualify this path.
      const launcher=page.locator('#thebeAiDockPill');
      const launcherChat=launcher.getByRole('button',{name:/^Open (?:Thebe AI|Naledi) chat$/});
      await dock.locator('.thebe-ai-expand').click();
      await page.waitForFunction(()=>document.querySelector('#thebeAiDock').dataset.expanded==='true');
      await resize.waitFor({state:'hidden'});
      assert((await dock.innerText()).includes('Sales total is P1200.'),'maximizing preserves populated answer');
      await dock.locator('.thebe-ai-minimize').click();
      await dock.waitFor({state:'hidden'});
      await launcherChat.waitFor({state:'visible'});
      for(const [width,height] of [[375,812],[414,896],[320,700]]){
        await page.setViewportSize({width,height});
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        await launcherChat.waitFor({state:'visible'});
        // Notification reading sheet intentionally owns the foreground. The
        // live repro passed once it was closed; never override modal isolation.
        // This fixture does not mount the notifications controller. Test its
        // documented CSS boundary explicitly, then restore the ordinary state.
        if(width===375){
          await page.evaluate(()=>document.body.classList.add('thebe-delivery-sheet-open'));
          assert.equal(await launcher.evaluate(el=>getComputedStyle(el).pointerEvents),'none','notification sheet owns the launcher touch lane');
          await page.evaluate(()=>document.body.classList.remove('thebe-delivery-sheet-open'));
          await launcherChat.waitFor({state:'visible'});
        }
        // Wait for viewport/cascade transitions without bypassing pointer hit testing.
        await page.waitForFunction(()=>{const el=document.querySelector('#thebeAiDockPill .thebe-ai-pill-open');if(!el)return false;const r=el.getBoundingClientRect();const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!hit&&el.contains(hit)},null,{timeout:2500}).catch(()=>{});
        const geometry=await launcherChat.evaluate(el=>{
          const r=el.getBoundingClientRect();
          const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
          const describe=node=>node?{tag:node.tagName,id:node.id,classes:typeof node.className==='string'?node.className:'',zIndex:getComputedStyle(node).zIndex,pointerEvents:getComputedStyle(node).pointerEvents,visibility:getComputedStyle(node).visibility}:null;
          const pill=el.closest('#thebeAiDockPill');
          return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight,hit:!!hit&&el.contains(hit),target:describe(hit),button:describe(el),pill:describe(pill),bodyClasses:document.body.className,stack:document.elementsFromPoint(r.left+r.width/2,r.top+r.height/2).slice(0,8).map(describe)};
        });
        assert(geometry.left>=-1&&geometry.right<=width+1&&geometry.top>=-1&&geometry.bottom<=height+1&&geometry.hit,'minimized launcher must be reachable after desktop-to-mobile transition: '+JSON.stringify(geometry));
        await launcherChat.click();
        await dock.waitFor({state:'visible'});
        assert((await dock.innerText()).includes('Sales total is P1200.'),'reopening preserves the populated answer');
        await input.waitFor({state:'visible'});
        await dock.locator('.thebe-ai-minimize').click();
        await dock.waitFor({state:'hidden'});
      }
      await page.setViewportSize({width:1440,height:960});
      await launcherChat.click();
      await dock.waitFor({state:'visible'});

      await dock.locator('input[type=file]').setInputFiles(file);
      await page.evaluate(()=>{document.querySelector('#appShell').style.display='none';document.querySelector('#appShell').style.visibility='hidden';document.querySelector('#marketingGate').style.display='block';document.querySelector('#marketingGate').classList.remove('hidden')});
      await page.waitForFunction(()=>!window.ThebeAiDock.state().workspaceVisible);
      assert(await dock.locator('.thebe-ai-quick').isHidden(),'public chat remains free of preset tiles after workspace exit');
      assert(await dock.locator('.thebe-ai-attachments').isHidden(),'leaving workspace clears files');assert(await plus.isHidden());
      await page.evaluate(()=>{document.querySelector('#appShell').style.display='';document.querySelector('#appShell').style.visibility='visible';document.querySelector('#marketingGate').style.display='none';document.querySelector('#marketingGate').classList.add('hidden')});
      await page.waitForFunction(()=>window.ThebeAiDock.state().workspaceVisible);
      if(await dock.isHidden())await page.getByRole('button',{name:/^Open (?:Thebe AI|Naledi) chat$/,exact:true}).click();
      await page.evaluate(()=>{window.apiJson=async()=>{throw new Error('Connection lost')}});
      await input.fill('Keep this question for retry');await send.click();
      await page.waitForFunction(()=>!window.ThebeAiDock.state().textBusy);
      assert.equal(await input.inputValue(),'Keep this question for retry','failed text requests preserve the question');
      captured=null;
      await page.evaluate(()=>{window.apiJson=async(url,opts)=>window.reviewFiles(opts.body)});
      await input.fill('Private workspace question');await send.click();
      await page.waitForFunction(()=>window.ThebeAiDock.state().textBusy);
      for(let i=0;i<100&&!captured;i++)await page.waitForTimeout(20);
      assert(captured,'text-only request started');
      await page.evaluate(()=>{document.querySelector('#appShell').style.display='none';document.querySelector('#appShell').style.visibility='hidden';document.querySelector('#marketingGate').style.display='block';document.querySelector('#marketingGate').classList.remove('hidden')});
      await page.waitForFunction(()=>!window.ThebeAiDock.state().workspaceVisible);
      assert.equal(await page.evaluate(()=>window.ThebeAiDock.state().textBusy),false,'leaving the workspace cancels text-only requests');
      resolveReview({summary:'Private late response must be discarded',references:[],priorities:[]});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert(!(await dock.innerText()).includes('Private late response'),'late private response cannot appear on public surface');
      // Explicit auth-surface state must win even if responsive CSS renders the shell.
      for(const hiddenState of ['hidden','class']){
        await page.evaluate(()=>{
          const shell=document.querySelector('#appShell'),market=document.querySelector('#marketingGate');
          shell.hidden=false;shell.classList.remove('hidden');
          shell.style.setProperty('display','grid','important');shell.style.setProperty('visibility','visible','important');
          market.style.display='none';market.classList.add('hidden');
        });
        await page.waitForFunction(()=>window.ThebeAiDock.state().workspaceVisible);
        if(await dock.isHidden())await page.getByRole('button',{name:/^Open (?:Thebe AI|Naledi) chat$/,exact:true}).click();
        await input.fill('Private draft before explicit workspace exit');
        await page.evaluate(state=>{
          const shell=document.querySelector('#appShell'),market=document.querySelector('#marketingGate');
          market.style.display='block';market.classList.remove('hidden');
          if(state==='hidden')shell.hidden=true;else shell.classList.add('hidden');
        },hiddenState);
        await page.waitForFunction(()=>!window.ThebeAiDock.state().workspaceVisible,null,{timeout:5000});
        assert.equal(await input.inputValue(),'','explicit workspace exit clears the private draft');
        assert(await plus.isHidden(),'explicit workspace exit removes private attachment controls');
      }
    }else{
      await input.fill('What does Thebe cost?');await send.click();
      assert((await dock.innerText()).match(/pricing|price|plan/i),'public question returns a useful answer');
      assert.equal(captured,null,'public never calls private advisor');
    }
    if(!workspace){
      // Intentional mobile background concealment is not a surface exit; auth navigation is.
      await page.setViewportSize({width:390,height:900});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      if(await dock.isHidden())await page.getByRole('button',{name:/^Open (?:Thebe AI|Naledi) chat$/,exact:true}).click();
      await dock.waitFor({state:'visible'});
      await page.evaluate(()=>document.querySelector('#marketingGate').classList.add('hidden'));
      await dock.waitFor({state:'hidden'});
      assert(await page.locator('#thebeAiDockPill').isHidden(),'leaving Market hides its launcher too');
    }
    assert.deepEqual(errors,[]);await page.close();
  }
  console.log('DOCK_COMPOSER_PASS public answers, audio activation, typing switch, workspace resize, file review, privacy reset and responsive containment');
}finally{await browser.close()}
