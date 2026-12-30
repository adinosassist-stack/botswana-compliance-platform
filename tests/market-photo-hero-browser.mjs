import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require('playwright-core');
const executablePath=[process.env.CHROMIUM_EXECUTABLE_PATH,'/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium'].filter(Boolean).find(p=>fs.existsSync(p));
const home=fs.readFileSync('public/home.html','utf8');
const fixture=home.replace('</body>',`<section id="thebeAiDock" data-surface="public" hidden></section><script src="/js/reporter-link-redirect.js"></script></body>`);
const browser=await chromium.launch({headless:true,executablePath,args:['--no-sandbox','--disable-dev-shm-usage']});
try{
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!=='http://market-layout.test')return route.abort();
  if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:fixture});
  const file=path.join('public',url.pathname);
  if(fs.existsSync(file)&&fs.statSync(file).isFile())return route.fulfill({path:file});
  // Unrelated telemetry and brand assets are outside this offline hero test.
  return route.fulfill({contentType:url.pathname.endsWith('.js')?'application/javascript':'text/plain',body:''});
 });
 await page.goto('http://market-layout.test/');
 await page.waitForFunction(()=>document.getElementById('marketingGate')?.dataset.marketLandingApproved==='1');
 for(const [width,height,lane] of [[1440,960,null],[1100,900,null],[900,900,null],[768,900,null],[390,844,null],[320,640,null],[667,375,null],[1440,960,820]]){
  await page.setViewportSize({width,height});
  await page.evaluate(lane=>{const gate=document.getElementById('marketingGate');gate.style.width=lane?lane+'px':'';},lane);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.locator('.hero .product-stage').count(),0,'demo snapshot is removed');
  const image=page.locator('.hero img.market-hero-photo');
  assert.equal(await image.count(),1,'exactly one people photo remains');
  assert.equal(await image.getAttribute('src'),'/assets/gaborone-entrepreneurs-v67.webp');
  const geometry=await page.evaluate(()=>{
   const gate=document.getElementById('marketingGate'),grid=gate.querySelector('.hero-grid'),copy=grid.firstElementChild,photo=grid.querySelector('img.market-hero-photo');
   return {lane:gate.getBoundingClientRect().width,grid:grid.getBoundingClientRect().toJSON(),copy:copy.getBoundingClientRect().toJSON(),photo:photo.getBoundingClientRect().toJSON(),fit:getComputedStyle(photo).objectFit,overflow:document.documentElement.scrollWidth>innerWidth+1};
  });
  assert.equal(geometry.overflow,false,`no page overflow at ${width}/${lane}`);
  assert.equal(geometry.fit,'contain','photo stays uncropped');
  assert.ok(Math.abs(geometry.photo.width/geometry.photo.height-1.5)<.02,'photo keeps its native ratio');
  assert.ok(geometry.photo.right<=geometry.grid.right+1&&geometry.photo.left>=geometry.grid.left-1,'photo fits the hero');
  if(geometry.lane>=900){
   const gap=geometry.photo.left-geometry.copy.right;
   assert.ok(gap>=27&&gap<=57,`two-column gap stays bounded: ${gap}`);
   assert.ok(geometry.photo.top<geometry.copy.bottom&&geometry.copy.top<geometry.photo.bottom,'photo sits beside the copy');
  }else{
   const gap=geometry.photo.top-geometry.copy.bottom;
   assert.ok(gap>=23&&gap<=25,`stacked gap stays at 24px: ${gap}`);
  }
 }
 assert.equal(await page.getByRole('button',{name:'Try the quote demo',exact:true}).count(),2,'quote demo remains available');
 assert.equal(await page.getByRole('button',{name:'Open Naledi Dock',exact:true}).count(),1,'Naledi edge control remains available');
 assert.deepEqual(errors,[]);
 console.log('PASS market hero: snapshot removed, people photo preserved, desktop/phone/narrow-lane spacing and CTA controls. Offline Chromium only.');
}finally{await browser.close();}
