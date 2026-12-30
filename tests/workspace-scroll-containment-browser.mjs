import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{chromium}=require('playwright-core');
const read=p=>fs.readFileSync(p,'utf8');
const base=read('public/assets/workspace-inline-styles-20261001c.css');
const shared=read(process.env.WORKSPACE_LAYOUT_CSS_PATH||'public/assets/workspace-visual-consistency-v319.css');
const commercial=read('public/js/quotation-commercial-workspace.mjs').match(/css\.textContent=`([\s\S]*?)`;/)[1];
const editorArray=read('public/js/quotation-customizable-page.mjs').match(/const css=(\[[\s\S]*?\])\.join\(/)[1];
const editorCss=vm.runInNewContext(editorArray).join('\n');
const fixture=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${base}\n${commercial}\n${editorCss}\n${shared}</style>
<style>body{margin:0}#appShell{display:grid!important}#workspaceSidebar{min-width:0}#mainContent{margin:0!important;min-width:0!important}.view.active{display:block!important}@media(max-width:1023px){#appShell{display:block!important}#mainContent{width:100%!important}}.test-filler{height:1300px}.test-hidden{display:none!important}</style>
<div id="appShell" class="shell"><aside id="workspaceSidebar"><nav class="nav"><button>Money</button></nav></aside><main id="mainContent"><div class="top"><div><h2 id="pageTitle">Money</h2></div><div class="actions"><button>Search workspace</button></div></div>
<section id="moneyhub" class="view active"><div class="hub-hero"><div>Money</div><h2 id="scrollHeading">See the money picture first, then investigate what changed.</h2></div><div class="card">Start with accounts, then record money received and spent.</div><div class="test-filler"></div></section>
<section id="quotations" class="view active test-hidden"><div class="quotation-workspace"><section class="qcommercial qc-action-rail"><header class="qc-heading"><h1>Quotation</h1><button>Save draft</button></header></section><section class="qcommercial qc-document-controls"><button>New quotation</button></section><div class="qc-layout" data-mode="edit"><section class="qcp-shell qcp-commercial-editor" data-mode="edit"><nav class="qcp-mode"><button aria-pressed="true">Edit</button><button aria-pressed="false">Terms</button></nav><aside class="qcp-sidebar"><details class="qcp-basic" open><summary>Quotation and customer details</summary><div class="qcp-editor-grid">${['Customer name','Phone / WhatsApp number','Installation/location','Quote number','Date','Discount'].map(label=>`<label>${label}<input aria-label="${label}"></label>`).join('')}</div></details><details class="qcp-items" open><summary>Items and prices</summary><label>Industry template<select><option>Choose industry template</option></select></label><button>Add template items</button></details></aside></section><aside class="qcommercial qc-summary"><h2>Quote summary</h2><p>Total P0.00</p></aside></div></div><div class="test-filler"></div></section></main></div>`;
const executablePath=[process.env.CHROMIUM_EXECUTABLE_PATH,'/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium'].filter(Boolean).find(p=>fs.existsSync(p));
const browser=await chromium.launch({headless:true,executablePath,args:['--no-sandbox','--disable-dev-shm-usage']});
try{
 const page=await browser.newPage();await page.route('**/*',r=>r.abort());await page.setContent(fixture);
 for(const width of [1440,1024,768,390,320]){
  await page.setViewportSize({width,height:900});
  await page.evaluate(()=>{document.getElementById('moneyhub').classList.remove('test-hidden');document.getElementById('quotations').classList.add('test-hidden');document.getElementById('mainContent').scrollTop=0;window.scrollTo(0,0);});
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  await page.evaluate(()=>{const main=document.getElementById('mainContent');if(main.scrollHeight>main.clientHeight)main.scrollTop=200;else window.scrollTo(0,200);});
  const scroll=await page.evaluate(()=>{
   const main=document.getElementById('mainContent'),bar=main.querySelector('.top'),rect=bar.getBoundingClientRect(),s=getComputedStyle(bar);
   return{bar:rect.toJSON(),main:main.getBoundingClientRect().toJSON(),position:s.position,color:s.backgroundColor,innerScroll:main.scrollTop,paddingTop:parseFloat(getComputedStyle(main).paddingTop)};
  });
  assert.equal(scroll.paddingTop,0,`${width}: scrollport leaves no exposed strip above toolbar`);
  assert.equal(scroll.color,'rgb(255, 255, 255)',`${width}: toolbar is opaque`);
  if(scroll.position==='sticky'&&scroll.innerScroll>0)assert.ok(Math.abs(scroll.bar.top-scroll.main.top)<1,`${width}: scrolled text cannot reappear above sticky toolbar`);
  await page.evaluate(()=>{document.getElementById('moneyhub').classList.add('test-hidden');document.getElementById('quotations').classList.remove('test-hidden');document.getElementById('mainContent').scrollTop=0;window.scrollTo(0,0);});
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const quote=await page.evaluate(()=>{
   const panel=document.querySelector('.qc-layout'),rect=panel.getBoundingClientRect(),input=document.querySelector('[aria-label="Customer name"]'),sidebar=document.querySelector('.qcp-sidebar');
   return{inset:input.getBoundingClientRect().left-rect.left,overflow:getComputedStyle(sidebar).overflowX,inputs:Array.from(document.querySelectorAll('.qcp-sidebar input')).map(e=>({rect:e.getBoundingClientRect().toJSON(),parent:e.closest('.qc-layout').getBoundingClientRect().toJSON()})),panel:{width:panel.clientWidth,scroll:panel.scrollWidth}};
  });
  assert.ok(quote.inset>=11,`${width}: quotation fields have a readable inset`);
  assert.equal(quote.overflow,'visible',`${width}: quotation editor has no nested clipping scrollport`);
  assert.ok(quote.panel.scroll<=quote.panel.width+1,`${width}: quotation grid stays inside its container ${JSON.stringify(quote)}`);
  for(const {rect,parent} of quote.inputs)assert.ok(rect.left>=parent.left&&rect.right<=parent.right+1,`${width}: input stays inside quotation layout`);
 }
 console.log('PASS: workspace toolbar occlusion and quotation insets at 1440/1024/768/390/320px. Synthetic Chromium; no customer data.');
}finally{await browser.close();}
