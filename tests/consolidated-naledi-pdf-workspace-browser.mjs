import assert from "node:assert/strict";
import fs from "node:fs";
import {createRequire} from "node:module";
import path from "node:path";
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,"playwright"):"playwright-core");
const root=new URL("../",import.meta.url);
const live=fs.readFileSync(new URL("public/js/thebe-live-voice.js",root),"utf8");
const css=fs.readFileSync(new URL("public/assets/thebe-ai-dock.css",root),"utf8");
const executablePath=[process.env.CHROMIUM_EXECUTABLE_PATH,"/usr/bin/chromium","/usr/bin/google-chrome"].find(p=>p&&fs.existsSync(p));
const browser=await chromium.launch({headless:true,executablePath,args:["--no-sandbox","--disable-dev-shm-usage"]});
try{
 const context=await browser.newContext({acceptDownloads:true,viewport:{width:390,height:844}});
 const page=await context.newPage(),errors=[];
 page.on("pageerror",error=>errors.push(error.message));
 // Intercept the fictional production-origin fixture entirely: no real requests.
 await context.route("**/*",route=>{
  const url=new URL(route.request().url());
  if(url.origin!=="https://thebedesk.com")return route.abort();
  if(url.pathname==="/app")return route.fulfill({contentType:"text/html",body:'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="thebe-general-ai-enabled" content="true"><meta name="thebe-general-ai-documents-enabled" content="true"><meta name="thebe-ai-production-pdf-download-enabled" content="true"><link rel="stylesheet" href="/dock.css"></head><body><section id="marketingGate" class="hidden" style="display:none"></section><section id="appShell"><aside id="workspaceSidebar"></aside><main id="mainContent"><h1 id="pageTitle">Workspace</h1></main></section><script src="/dock.js"></script></body></html>'});
  if(url.pathname==="/dock.js")return route.fulfill({contentType:"application/javascript",body:live});
  if(url.pathname==="/dock.css")return route.fulfill({contentType:"text/css",body:css});
  return route.fulfill({status:404,body:""});
 });
 await page.addInitScript(()=>{
  window.currentUser={id:"owner-a",tenantId:"tenant-a",role:"owner"};
  window.currentWorkspaceRole=()=>window.currentUser.role;
  window.calls=[];window.rawCalls=[];window.documentCount=0;
  window.apiJson=async(url,opts)=>{
   if(url!=="/api/ai/general")return {sessionCreationAllowed:false,answer:"Ordinary response",ok:true,generationMode:"workers_ai"};
   const body=JSON.parse(opts.body);window.calls.push(body);
   const n=++window.documentCount;
   const uuid=num=>"00000000-0000-4000-8000-"+String(num).padStart(12,"0");
   return {ok:true,answer:"Saved draft.",document:{title:"Synthetic delivery proposal "+n,documentType:"proposal",blocks:[{type:"paragraph",text:"Three items."}],references:[]},
    draftRef:{conversationId:body.previousDraft?.conversationId||uuid(n*100),messageId:uuid(n)}};
  };
  window.BW={api:{createClient:options=>({
   request:async()=>({user:{...window.currentUser},csrfToken:"synthetic-csrf"}),
   requestRaw:async(url,opts)=>{
    window.rawCalls.push({url,body:JSON.parse(opts.body),csrf:options.getCsrfToken(),retries:options.retries});
    return new Response("%PDF-1.7\n%%EOF\n",{headers:{"content-type":"application/pdf","cache-control":"private, no-store","content-disposition":'attachment; filename="synthetic.pdf"'}});
   }
  })}};
 });
 await page.goto("https://thebedesk.com/app");
 await page.waitForFunction(()=>!!window.ThebeAiDock);
 await page.evaluate(()=>window.ThebeAiDock.open());
 await page.evaluate(()=>window.ThebeAiDock.ask("Draft a proposal for delivery.","ask"));
 const draft=page.locator(".thebe-ai-document-preview");
 await draft.waitFor({state:"visible"});
 assert.match(await draft.innerText(),/Synthetic delivery proposal 1/);
 const [download]=await Promise.all([page.waitForEvent("download"),draft.getByRole("button",{name:"Download PDF"}).click()]);
 assert.equal(download.suggestedFilename(),"synthetic.pdf");
 assert.deepEqual(await page.evaluate(()=>window.rawCalls),[{url:"/api/ai/exports/pdf",body:{conversationId:"00000000-0000-4000-8000-000000000100",messageId:"00000000-0000-4000-8000-000000000001"},csrf:"synthetic-csrf",retries:0}]);
 await page.evaluate(()=>window.ThebeAiDock.ask("Revise it to be shorter.","ask"));
 assert.match(await draft.innerText(),/Synthetic delivery proposal 2/);
 await page.evaluate(()=>window.ThebeAiDock.ask("Draft a letter to a supplier.","ask"));
 assert.match(await draft.innerText(),/Synthetic delivery proposal 3/);
 const calls=await page.evaluate(()=>window.calls);
 assert.deepEqual(calls,[{question:"Draft a proposal for delivery.",documentMode:true},
 {question:"Revise it to be shorter.",documentMode:true,previousDraft:{conversationId:"00000000-0000-4000-8000-000000000100",messageId:"00000000-0000-4000-8000-000000000001"}},
 {question:"Draft a letter to a supplier.",documentMode:true}]);
 await page.evaluate(()=>{window.currentUser={id:"owner-b",tenantId:"tenant-b",role:"owner"};window.ThebeAiDock.clear()});
 assert.equal(await draft.count(),0);
 await page.evaluate(()=>{document.querySelector('meta[name="thebe-ai-production-pdf-download-enabled"]').remove()});
 await page.evaluate(()=>window.ThebeAiDock.ask("Draft a report.","ask"));
 assert.equal(await page.evaluate(()=>window.calls.length),3);
 assert.deepEqual(errors,[]);
 console.log("PASS: synthetic Chromium owner creation, same-conversation revision, new draft isolation, CSRF download and gate removal");
}finally{await browser.close()}
