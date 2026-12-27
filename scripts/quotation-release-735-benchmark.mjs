// Offline-only paired browser benchmark. Never connects to staging or production.
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {quotationCustomSample} from '../public/js/quotation-customizable-page-model.mjs';
import {summarizeQuotationBenchmark} from './quotation-release-735-benchmark-summary.mjs';

const sources={baseline:'3a18dfffa81a8360955b7d9c67e9e4a07574c9fe',candidate:'efff98eaeaff7d517cfe2aac60ae974774663344'};
const files=['quotation-commercial-workspace.mjs','quotation-customizable-page.mjs','quotation-customizable-page-model.mjs','essentials-document-share.mjs'];
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
function sourceAssets(version,sha){
 const repository=process.env[version==='baseline'?'QUOTATION_BENCHMARK_BASELINE_ROOT':'QUOTATION_BENCHMARK_CANDIDATE_ROOT'];
 const args=repository?['-C',repository]:[];
 if(repository&&execFileSync('git',[...args,'rev-parse','HEAD'],{encoding:'utf8'}).trim()!==sha)throw Error('benchmark_source_mismatch');
 return Object.fromEntries(files.map(file=>[file,execFileSync('git',[...args,'show',sha+':public/js/'+file],{maxBuffer:2_000_000})]));
}
const assets=Object.fromEntries(Object.entries(sources).map(([version,sha])=>[version,sourceAssets(version,sha)]));
const fixtureId='00000000-0000-4000-8000-000000000735';
const doc=quotationCustomSample();doc.customerName='Synthetic benchmark';doc.items[0].description='BENCHMARK-SAVED';
const document={id:fixtureId,kind:'quote',status:'draft',revision:1,document:doc,schedule:{depositDueMinor:0,instalments:[]}};
const delays={identity:60,banking:120,documents:650,customer:150,detail:120};
const sampleCount=Number(process.env.QUOTATION_BENCHMARK_SAMPLES||20);
if(!Number.isSafeInteger(sampleCount)||sampleCount<5||sampleCount>50)throw Error('samples must be 5–50');
const {chromium}=createRequire(join(process.env.QUOTATION_BROWSER_ENGINE_ROOT||'/opt/codex/cua_node/lib','benchmark.cjs'))('playwright');
const html=`<!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module">
import {mountQuotationCommercialWorkspace} from './js/quotation-commercial-workspace.mjs';
const marks=window.benchmark={};
const stamp=()=>{const panel=document.querySelector('.qcommercial');const field=document.querySelector('[aria-label="Description 1"]');const list=document.querySelector('[aria-label="Saved quotations and invoices"]');
if(panel&&marks.shell===undefined)marks.shell=performance.now();
if(field&&!field.disabled&&marks.editor===undefined)marks.editor=performance.now();
if(list&&[...list.options].some(x=>x.value==='00000000-0000-4000-8000-000000000735')&&marks.list===undefined)marks.list=performance.now()};
new MutationObserver(stamp).observe(document.querySelector('#root'),{subtree:true,childList:true,attributes:true});
try{await mountQuotationCommercialWorkspace(document.querySelector('#root'),{capability:{enabled:true,authenticated:true,canEditQuotations:true,canCustomizeQuotationPreview:true,canPrepareCustomerQuotation:true}});stamp()}catch{marks.failed=true}
</script></html>`;
let denied=0;
const server=createServer(async(req,res)=>{
 try{
  if(req.method!=='GET'){denied++;res.writeHead(405).end();return}
  const path=new URL(req.url,'http://127.0.0.1').pathname;
  const match=/^\/(baseline|candidate)\/(?:js\/([a-z0-9-]+\.mjs))?$/.exec(path);
  if(match){const bytes=match[2]?assets[match[1]][match[2]]:html;if(!bytes){res.writeHead(404).end();return}res.writeHead(200,{'content-type':match[2]?'text/javascript':'text/html','cache-control':'no-store'}).end(bytes);return}
  let value,delay;
  if(path==='/api/auth/me'){value={csrfToken:'synthetic-only',user:{id:'synthetic',tenantId:'synthetic',role:'owner'}};delay=delays.identity}
  else if(path==='/api/quotation/banking'){value={banking:null,revision:0};delay=delays.banking}
  else if(path==='/api/quotation/documents'){value={items:[{id:fixtureId,kind:'quote',status:'draft',number:'DRAFT',customerName:'Synthetic benchmark'}]};delay=delays.documents}
  else if(path==='/api/finance/customers'){value={items:[]};delay=delays.customer}
  else if(path==='/api/quotation/documents/'+fixtureId){value=document;delay=delays.detail}
  else{res.writeHead(404).end();return}
  await sleep(delay);res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'}).end(JSON.stringify(value));
 }catch{res.writeHead(500).end()}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const origin='http://127.0.0.1:'+server.address().port;
const profiles={desktop:{width:1280,height:900},mobile:{width:375,height:812}};
const metrics={};
let browser;
try{
 browser=await chromium.launch({headless:true,...(process.env.QUOTATION_CHROMIUM_EXECUTABLE?{executablePath:process.env.QUOTATION_CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox']});
 for(const [profile,viewport] of Object.entries(profiles))for(let trial=0;trial<sampleCount;trial++){
  // Alternate order to reduce time/order bias. Fresh context per variant pair.
  for(const version of trial%2?['candidate','baseline']:['baseline','candidate']){
   const context=await browser.newContext({viewport});
   try{
    await context.route('**/*',route=>{if(new URL(route.request().url()).origin===origin&&route.request().method()==='GET')return route.continue();denied++;return route.abort()});
    const page=await context.newPage();
    if(profile==='mobile'){
     const cdp=await context.newCDPSession(page);
     await cdp.send('Network.enable');
     await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:100,downloadThroughput:250000,uploadThroughput:125000});
     await cdp.send('Emulation.setCPUThrottlingRate',{rate:3});
    }
    for(const mode of ['cold','warm']){
     await page.goto(origin+'/'+version+'/',{waitUntil:'domcontentloaded',timeout:15000});
     await page.waitForFunction(()=>{const m=window.benchmark;return m&&(m.failed||['shell','editor','list'].every(k=>Number.isFinite(m[k])))},undefined,{timeout:15000});
     const measured=await page.evaluate(()=>window.benchmark);
     if(measured.failed)throw Error('editor mount failed');
     const library=page.getByText('Find saved documents',{exact:true});
     if(await library.count())await library.click();
     await page.getByLabel('Saved quotations and invoices').selectOption(fixtureId);
     const start=await page.evaluate(()=>performance.now());
     await page.getByRole('button',{name:'Open saved',exact:true}).click();
     const confirm=page.getByRole('dialog').getByRole('button',{name:'Continue',exact:true});
     if(await confirm.isVisible())await confirm.click();
     await page.waitForFunction(()=>document.querySelector('[aria-label="Description 1"]')?.value==='BENCHMARK-SAVED'&&document.querySelector('.qc-status')?.textContent.includes('Saved quote opened'),undefined,{timeout:8000});
     measured.openSaved=await page.evaluate(t=>performance.now()-t,start);
     const key=profile+'/'+mode+'/'+version;
     (metrics[key]??=[]).push(measured);
    }
   }finally{await context.close()}
  }
 }
 if(denied)throw Error('unexpected non-loopback or non-GET request');
 const aggregates=summarizeQuotationBenchmark(metrics,sampleCount);
 console.log(JSON.stringify({kind:'offline-synthetic-browser-benchmark',sources,assets:Object.fromEntries(Object.entries(assets).map(([k,v])=>[k,Object.fromEntries(Object.entries(v).map(([n,b])=>[n,sha256(b)]))])),sampleCount,delaysMs:delays,profiles:{desktop:'1280x900 local',mobile:'375x812, 100ms latency, 2Mbps down, 1Mbps up, 3x CPU throttle'},warmMeaning:'same context second navigation; private no-store assets',aggregate:aggregates,hostedAcceptance:false,productionChanges:false},null,2));
}finally{await browser?.close();await new Promise(ok=>server.close(ok))}
