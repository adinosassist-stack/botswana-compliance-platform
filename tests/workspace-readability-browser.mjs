import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{chromium}=require('playwright-core');
const executablePath=[process.env.CHROMIUM_EXECUTABLE_PATH,'/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium'].filter(Boolean).find(p=>fs.existsSync(p));
const sources={ownerBriefStatus:'Live',homeReceivablesDetail:'1 outstanding invoice · 1 overdue',homeMoneyOwed:'P13,000',homeHighPriorityCount:'3',homeActionCount:'7',homeOpsCoverage:'0%',ownerBriefFreshness:'Current'};
const fixture=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/assets/workspace-inline-styles-20261001c.css">
<link rel="stylesheet" href="/assets/workspace-ui-consolidation-20261010.css">
<link rel="stylesheet" href="/assets/people-infographics-20261003.css">
<link rel="stylesheet" href="/assets/workspace-visual-consistency-v319.css">
<style>body{margin:0}#appShell{display:block!important}#mainContent{margin:0!important;width:100%!important;padding:16px!important}#workspaceSidebar{position:static!important;height:auto!important;width:224px!important}.view.active{display:block!important}.home-action-row{padding:12px}.daily-change-item{padding:12px}</style>
<div id="appShell"><aside id="workspaceSidebar"><nav class="nav"><button class="nav-primary active"><span class="nav-primary-icon">P</span><span style="color:#164e88">Property</span></button></nav></aside>
<main id="mainContent"><section id="dashboard" class="view active"><div id="homeDecisionCenter">
<div class="owner-today-grid">${Object.entries(sources).map(([id,value])=>`<span id="${id}">${value}</span>`).join('')}</div>
<div class="home-decision-grid daily-brief-grid"><div class="home-queue-card"><h3>Priority inbox</h3>${'<div class="home-action-row">Employee control review incomplete</div>'.repeat(3)}</div>
<div class="daily-brief-side"><div class="daily-change-card"><h3>What changed</h3>${'<div class="daily-change-item">Reporting coverage fell below baseline</div>'.repeat(6)}</div>
<button class="home-signal-card"><span>Staff reporting</span><span class="home-signal-value">0%</span><b>Daily reporting</b><span class="muted small">Five expected reports missing.</span><span>Open source reports</span></button>
<button class="home-signal-card daily-review-card"><span>Decision queue</span><span class="home-signal-value">0</span><b>Waiting for review</b><span>No workflow waiting for review.</span></button></div></div></div>
<section id="ownerProactiveAttention"><p class="owner-proactive-unavailable" role="status">Naledi suggestions are temporarily unavailable. Refresh to retry.</p></section><details><summary>Business analysis & planning</summary></details></section>
<section id="peopleops" class="view active"><div class="people-infographics"><article class="people-info-panel" style="min-height:320px"><h3>Today’s reporting</h3><div class="people-report-ring-row"><div class="people-report-ring"><div class="people-ring-value"></div><div class="people-ring-center"><span class="people-ring-percent">100%</span><span class="people-ring-caption">received</span></div></div><div class="people-info-legend">Received 5<br>Awaiting 0</div></div></article><article class="people-info-panel"><h3>Reporting by location</h3>Five locations</article><article class="people-info-panel" style="min-height:320px"><h3>Follow-up</h3><button class="people-followup-step">3 priority control gaps</button><button class="people-followup-step">0 open cases</button></article></div></section></main></div>
<script type="module">import {attachOwnerV3Rings} from '/js/owner-workspace-circular-v3.mjs';attachOwnerV3Rings();</script>`;
const browser=await chromium.launch({headless:true,executablePath,args:['--no-sandbox','--disable-dev-shm-usage']});
try{
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!=='http://workspace-layout.test')return route.abort();if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:fixture});const file='public'+u.pathname;return fs.existsSync(file)?route.fulfill({path:file}):route.fulfill({status:404,body:''});});
 await page.goto('http://workspace-layout.test/');await page.waitForSelector('#ownerV3CircularInsights');
 for(const width of [1440,1024,768,390,320]){
  await page.setViewportSize({width,height:900});
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const result=await page.evaluate(()=>{
   const rect=s=>document.querySelector(s).getBoundingClientRect().toJSON();
   const button=document.querySelector('.nav-primary.active');
   return {graphic:rect('.owner-v3-ring-graphic'),caption:rect('.owner-v3-ring-caption'),label:rect('.owner-v3-ring-label b'),color:getComputedStyle(button.lastElementChild).color,background:getComputedStyle(button).backgroundColor,reporting:rect('.daily-brief-side>.home-signal-card'),queue:rect('.home-queue-card'),changes:rect('.daily-change-card'),people:rect('.people-info-panel'),follow:rect('.people-info-panel:last-child'),padding:parseFloat(getComputedStyle(document.querySelector('.owner-proactive-unavailable')).paddingLeft)};
  });
  assert.ok(result.caption.top>=result.graphic.bottom,'caption stays below the ring');
  assert.ok(result.label.left>result.graphic.left&&result.label.right<result.graphic.right,'percentage stays inside the ring');
  assert.equal(result.color,'rgb(255, 255, 255)','active button label is white');
  assert.equal(result.background,'rgb(11, 102, 214)','active button is blue');
  assert.ok(result.people.height<250&&result.follow.height<250,'People cards do not retain artificial blank height');
  assert.ok(result.reporting.top>=Math.max(result.queue.bottom,result.changes.bottom)-1,'reporting uses the next shared row');
  assert.ok(result.padding>=12,'suggestions message has readable inset');
 }
 // The real assistant fallback is a sibling after appShell, not its child.
 // A full-height shell must not gain a second document scroller from it.
 await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
 <link rel="stylesheet" href="/assets/workspace-inline-styles-20261001c.css">
 <link rel="stylesheet" href="/assets/workspace-ui-consolidation-20261010.css">
 <style>html,body{margin:0!important;padding:0!important}#appShell{display:block!important;height:100vh!important;min-height:0!important}#thebeAiDockPill{position:fixed;right:0;top:50%;width:44px;height:64px}</style>
 <div id="appShell" class="shell"></div>
 <button id="thebeAgentLauncher" class="thebe-agent-launcher executive-only" type="button" aria-label="Open Naledi assistant">Ask Naledi</button>
 <div id="thebeAiDockPill" class="thebe-ai-pill" hidden><button aria-label="Open Naledi chat">Naledi</button></div>`);
 for(const width of [1440,768,390,320]){
  await page.setViewportSize({width,height:900});
  await page.evaluate(()=>{document.body.classList.remove('thebe-ai-dock-open');document.querySelector('#thebeAgentLauncher').hidden=false;document.querySelector('#thebeAiDockPill').hidden=true;});
  let state=await page.evaluate(()=>{const e=document.querySelector('#thebeAgentLauncher');return {position:getComputedStyle(e).position,display:getComputedStyle(e).display,overflow:document.documentElement.scrollHeight>innerHeight+1};});
  assert.equal(state.position,'fixed','sibling fallback must stay outside document flow');
  assert.notEqual(state.display,'none','missing modern launcher retains an accessible fallback');
  assert.equal(state.overflow,false,'full-height workspace has no fallback-induced document scrollbar');
  await page.evaluate(()=>document.querySelector('#thebeAiDockPill').hidden=false);
  state=await page.evaluate(()=>({display:getComputedStyle(document.querySelector('#thebeAgentLauncher')).display}));
  if(width<=1023)assert.equal(state.display,'none','phone uses only the existing modern side launcher');
  await page.evaluate(()=>{document.querySelector('#thebeAiDockPill').hidden=true;document.querySelector('#thebeAgentLauncher').hidden=true;});
  assert.equal(await page.locator('#thebeAgentLauncher').isVisible(),false,'hidden fallback stays hidden');
  await page.evaluate(()=>{document.querySelector('#thebeAgentLauncher').hidden=false;document.body.classList.add('thebe-ai-dock-open');});
  assert.equal(await page.locator('#thebeAgentLauncher').isVisible(),false,'open chat suppresses the sibling fallback');
 }
 assert.deepEqual(errors,[]);console.log('PASS workspace readability: rings, controls, compact cards, message spacing and sibling launcher scroll/visibility boundaries. Synthetic Chromium only.');
}finally{await browser.close();}
