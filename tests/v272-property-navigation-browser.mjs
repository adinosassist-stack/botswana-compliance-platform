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
const property=html.slice(propertyStart,html.indexOf('</section>',propertyStart)+10).replace('class="view simplified-hub','class="view active simplified-hub').replace('</section>','<section id="propertyPortfolioWorkspace"><span id="propertyPortfolioRecordedValue">P1,000,000</span><span id="propertyPortfolioAnnualRent">P60,000</span><span id="propertyPortfolioNoi">P48,000</span><p id="propertyPortfolioRenewalStatus" class="notice warn">1 valuation review is due.</p><div id="propertyPortfolioList"><div class="item"><figure class="property-category-cover" data-cover-key="residential"><figcaption>Illustrative image</figcaption></figure><div><div class="property-card-identity"><b class="property-card-name">Phakalane House</b></div></div></div><div class="item"><figure class="property-category-cover" data-cover-key="cottage"><figcaption>Illustrative image</figcaption></figure><div><div class="property-card-identity"><b class="property-card-name">Maun Cottage</b></div></div></div></div><details id="propertyValuationServicePanel"><summary>Professional valuation</summary><button id="propertyValuationServiceRequestButton">Request valuation</button></details><details id="propertyAssetFormPanel"><summary>Add property</summary></details></section></section>');
let fixture=externalizeWorkspaceHeadStyles('<!doctype html>'+html.slice(html.indexOf('<html'),html.indexOf('</head>')+7)+'<body><section id="marketingGate" class="hidden" style="display:none"></section><section id="appShell" class="shell"><aside id="workspaceSidebar"><button>Home</button></aside><main id="mainContent"><div class="top"><h1 id="pageTitle">Property</h1></div>'+property+'</main></section></body></html>');
fixture=injectOwnerCommandCentreAssets(fixture);
fixture=versionReleaseAssets(fixture,'9'.repeat(40),{includeWorkspaceFixes:true});

const browser=await chromium.launch({headless:true,executablePath:[process.env.CHROMIUM_EXECUTABLE_PATH,'/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser'].filter(Boolean).find(p=>fs.existsSync(p)),args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:960}});
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route('http://localhost/**',route=>{
   const pathname=new URL(route.request().url()).pathname;
   if(pathname==='/')return route.fulfill({contentType:'text/html',body:fixture});
   if(pathname.endsWith('.js')&&!pathname.includes('property-visibility')&&!pathname.includes('workspace-infographics-v309'))return route.fulfill({contentType:'application/javascript',body:''});
   const file='public'+pathname;
   return fs.existsSync(file)?route.fulfill({path:file}):route.fulfill({status:404,body:''});
 });
 await page.goto('http://localhost/');
 await page.waitForSelector('.property-primary-v260');
 assert.equal(await page.locator('.property-primary-v260').evaluate(nav=>getComputedStyle(nav).backgroundColor),'rgb(40, 45, 50)');
 assert.equal(await page.getByRole('tab',{name:'Today',exact:true}).evaluate(tab=>Math.round(tab.getBoundingClientRect().height)>=44),true);

 assert.deepEqual(await page.locator('.property-primary-v260 [role="tab"]').allTextContents(),['Today','Properties','Analyse','Operations']);
 assert.match(await page.locator('.property-attention').innerText(),/1 valuation review is due/);
 assert.match(await page.locator('.property-recorded-summary').innerText(),/P1,000,000/);
 assert.match(await page.locator('.property-recorded-summary').innerText(),/P60,000/);
 assert.match(await page.locator('.property-recorded-summary').innerText(),/P48,000/);
  await page.waitForFunction(()=>{const images=[...document.querySelectorAll('.property-today-covers img')];return images.length===2&&images.every(img=>img.complete&&img.naturalWidth>0&&!img.hidden)});
  assert.equal(await page.locator('.property-today-covers img:visible').count(),2);
  assert.match(await page.locator('.property-today-covers').innerText(),/illustrative image/);
 await page.locator('#propertyPortfolioList').evaluate(list=>{list.dataset.fixture=list.innerHTML;list.textContent='Property portfolio unavailable';});
 await page.waitForFunction(()=>document.querySelector('.property-recorded-status')?.textContent.includes('not available'));
 assert.equal(await page.locator('.property-recorded-summary .property-overview-metrics-v261').isVisible(),false);
 await page.locator('#propertyPortfolioList').evaluate(list=>{list.textContent='No property assets are recorded yet.';});
 await page.waitForFunction(()=>document.querySelector('.property-recorded-status')?.textContent.includes('No properties recorded'));
 assert.equal(await page.locator('.property-recorded-summary .property-overview-metrics-v261').isVisible(),false);
 await page.locator('#propertyPortfolioList').evaluate(list=>{list.innerHTML=list.dataset.fixture;});
 await page.waitForFunction(()=>document.querySelector('.property-recorded-status')?.textContent.includes('Recorded portfolio'));

 // Canonical completion must synchronize immediately even when the workspace is inactive.
 await page.evaluate(()=>{
   const view=document.getElementById('propertyintelligence'),list=document.getElementById('propertyPortfolioList');
   view.classList.remove('active');
   list.textContent='Property portfolio unavailable';
   window.dispatchEvent(new Event('thebe:property-portfolio-rendered'));
   if(!document.querySelector('.property-recorded-status').textContent.includes('not available'))throw Error('Unavailable state not synchronized');
   list.innerHTML=list.dataset.fixture;
   window.dispatchEvent(new Event('thebe:property-portfolio-rendered'));
   if(!document.querySelector('.property-recorded-status').textContent.includes('Recorded portfolio'))throw Error('Canonical completion not synchronized');
   if(document.querySelector('.property-overview-metrics-v261').hidden)throw Error('Recorded metrics not restored');
   view.classList.add('active');
 });
 assert.match(await page.locator('.property-today-covers').innerText(),/Phakalane House/);
 assert.match(await page.locator('.property-recorded-monthly').innerText(),/P5,000.00/);
 assert.equal(await page.locator('.property-calculator-v224').isVisible(),false,'Today must not leak the Analyse calculator');
 await page.getByRole('tab',{name:'Analyse',exact:true}).click();
 assert.equal(await page.locator('.property-calculator-v224').isVisible(),true);
 await page.locator('#propertyPurchasePrice').fill('1000000');
 await page.locator('#propertyMonthlyRent').fill('5000');
 await page.locator('.property-analysis-tools-v272').getByRole('button',{name:'Compare properties',exact:true}).click();
 assert.equal(await page.locator('.property-compare-v264').isVisible(),true);
 assert.equal(await page.locator('.property-calculator-v224').isVisible(),false);
 assert.equal(await page.getByRole('tab',{name:'Analyse',exact:true}).getAttribute('aria-selected'),'true');
 assert.match(await page.locator('.property-compare-current-detail-v264').innerText(),/6.0% gross yield/);
 await page.locator('.property-analysis-tools-v272').getByRole('button',{name:'Optimise',exact:true}).click();
 assert.equal(await page.locator('.property-optimise-v263').isVisible(),true);
 assert.equal(await page.locator('.property-compare-v264').isVisible(),false);
 await page.getByRole('tab',{name:'Operations',exact:true}).click();
 assert.equal(await page.locator('.property-operations-v262').isVisible(),true,'operations are outside hidden Properties parent');
 assert.equal(await page.locator('#propertyValuationServicePanel > summary').isVisible(),true,'valuation disclosure is reachable through Operations');
 await page.locator('#propertyValuationServicePanel > summary').click();
 assert.equal(await page.locator('#propertyValuationServiceRequestButton').isVisible(),true,'valuation request is reachable through the visible disclosure');
 assert.equal(await page.locator('#propertyPortfolioWorkspace').isVisible(),false,'Properties stays scoped to its tab');
 await page.getByRole('tab',{name:'Properties',exact:true}).click();
 assert.equal(await page.locator('#propertyPortfolioWorkspace').isVisible(),true);
 await page.getByPlaceholder('Name, location or code').fill('Maun');
 assert.equal(await page.locator('#propertyPortfolioList').getByText('Phakalane House',{exact:true}).isVisible(),false);
 assert.equal(await page.locator('#propertyPortfolioList').getByText('Maun Cottage',{exact:true}).isVisible(),true);
 assert.equal(await page.locator('#propertyValuationServicePanel').isVisible(),false,'valuation stays scoped to Operations');
 assert.equal(await page.evaluate(()=>typeof window.ThebePropertyVisibility.repair),'undefined','retired Property repair API must stay absent');
 await page.evaluate(()=>window.ThebePropertyVisibility.setPane('operations'));
 assert.equal(await page.locator('.property-operations-v262').isVisible(),true,'deterministic pane routing must restore Operations without a repair pass');
 await page.evaluate(()=>window.ThebePropertyVisibility.setPane('today'));
 assert.equal(await page.locator('.property-calculator-v224').isVisible(),false,'deterministic pane routing must respect the selected pane');
 assert.equal(await page.locator('.property-analysis-tools-v272').isVisible(),false);
 for(const href of await page.locator('link[data-thebe-property-operations-v262],link[data-thebe-property-optimise-v263],link[data-thebe-property-compare-v264]').evaluateAll(nodes=>nodes.map(node=>node.href)))assert.equal(new URL(href).searchParams.get('release'),'9'.repeat(40));
 await page.setViewportSize({width:390,height:844});
 assert.equal(await page.locator('.property-primary-v260 [role="tab"]').count(),4);
 const geometry=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
 assert(geometry.scroll<=geometry.width+1,'Property must fit mobile width');
 for(const width of [390,1280]){
   await page.setViewportSize({width,height:960});
   for(const pane of ['today','analyse','operations','optimise','compare']){
     await page.evaluate(pane=>window.ThebePropertyVisibility.setPane(pane),pane);
     const gradients=await page.locator('#propertyintelligence').evaluate(root=>[...root.querySelectorAll('*')].filter(el=>el.getBoundingClientRect().width&&el.getBoundingClientRect().height&&/gradient/.test(getComputedStyle(el).backgroundImage)).map(el=>el.className));
     assert.deepEqual(gradients,[],`Property ${pane} has no gradient containers at ${width}`);
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`Property ${pane} contains content at ${width}`);
   }
 }
 assert.deepEqual(errors,[]);
 console.log('V272_PROPERTY_NAVIGATION_BROWSER_PASS');
}finally{await browser.close()}
