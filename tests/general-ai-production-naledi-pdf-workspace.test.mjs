import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {injectGeneralAiCapabilityMeta} from "../cloudflare/src/production-entry.js";
const source=readFileSync(new URL("../public/js/thebe-live-voice.js",import.meta.url),"utf8");
const html='<html><head><meta name="thebe-ai-staging-pdf-download-enabled" content="true"><meta name="thebe-general-ai-documents-enabled" content="true"><meta name="thebe-ai-production-pdf-download-enabled" content="true"></head><body></body></html>';
const origin="https://thebedesk.com";
const env={APP_ENV:"production",PUBLIC_ORIGIN:origin,THEBE_GENERAL_AI_UI_ENABLED:"true",THEBE_GENERAL_AI_ENABLED:"true",
 THEBE_GENERAL_AI_DOCUMENTS_ENABLED:"true",THEBE_AI_PRODUCTION_PDF_ENABLED:"true",THEBE_AI_EXPORTS_ENABLED:"true",THEBE_GENERAL_AI_RESEARCH_PROVIDER:"openai",
 THEBE_AI_PRODUCTION_RETENTION_ENABLED:"true",AI_EXPORT_PRODUCTION_DATABASE_ID:"d0d6f2b3-6aec-4b72-8a56-dff8de90b9b5",
 AI_EXPORT_PRODUCTION_BUCKET:"bw-ai-exports-production",THEBE_GENERAL_AI_SHARED_BUDGET_ENABLED:"true",
 THEBE_GENERAL_AI_MONTHLY_BUDGET_MICRO_USD:"10000000",THEBE_GENERAL_AI_MODEL:"gpt-4.1-mini-2025-04-14",
 OPENAI_API_KEY:"synthetic-key",DB:{prepare(){}},AI_EXPORT_DB:{prepare(){}},EVIDENCE:{},
 EXPORTS:{put(){},get(){},head(){},delete(){},list(){}},GENERAL_AI_RATE_LIMITER:{limit(){}}};
test("owner-only exact production capability; stale staging/production markers stripped",t=>{
 t.mock.timers.enable({apis:["Date"],now:Date.parse("2026-12-31T12:00:00Z")});
 const permit=injectGeneralAiCapabilityMeta(html,env,true,origin+"/app",true);
 assert.match(permit,/thebe-general-ai-documents-enabled/);assert.match(permit,/thebe-ai-production-pdf-download-enabled/);
 assert.doesNotMatch(permit,/staging-pdf|synthetic-key/);
 for(const [settings,workspace,url,owner] of [
  [env,true,origin+"/app",false],[env,false,origin+"/app",true],[env,true,"https://wrong.example/app",true],
  [{...env,APP_ENV:"staging"},true,origin+"/app",true],[{...env,THEBE_AI_PRODUCTION_PDF_ENABLED:"false"},true,origin+"/app",true],
  [{...env,THEBE_GENERAL_AI_UI_ENABLED:"false"},true,origin+"/app",true],[{...env,AI_EXPORT_DB:env.DB},true,origin+"/app",true],
  [{...env,EXPORTS:env.EVIDENCE},true,origin+"/app",true],[{...env,OPENAI_API_KEY:""},true,origin+"/app",true]
 ])assert.doesNotMatch(injectGeneralAiCapabilityMeta(html,settings,workspace,url,owner),/documents-enabled|pdf-download-enabled/);
});
const start=source.indexOf("  function documentDraftReference("),end=source.indexOf("  function renderDocumentPreview(",start);
const {documentDraftReference,readPrivateDocumentPdf}=new Function(source.slice(start,end)+";return {documentDraftReference,readPrivateDocumentPdf};")();
const refs={conversationId:"00000000-0000-4000-8000-000000000001",messageId:"00000000-0000-4000-8000-000000000002"};
test("only strict immutable references accepted",()=>{
 assert.equal(documentDraftReference(refs),true);
 for(const value of [{...refs,document:{}},{...refs,messageId:"other"},null,[],{}])assert.ok(!documentDraftReference(value));
});
const pdf=Buffer.from("%PDF-1.7\n%%EOF\n"),headers={"content-type":"application/pdf","cache-control":"private, no-store","content-disposition":'attachment; filename="test.pdf"'};
test("strict private bounded binary response; reject cross-scope, malformed MIME, unsafe filename and oversized bytes",async()=>{
 const good=await readPrivateDocumentPdf(new Response(pdf,{headers}),()=>true);
 assert.equal(good.filename,"test.pdf");assert.deepEqual(Buffer.from(await good.blob.arrayBuffer()),pdf);
 for(const response of [new Response(pdf,{headers:{...headers,"cache-control":"public"}}),
  new Response(pdf,{headers:{...headers,"content-type":"text/html"}}),new Response(pdf,{headers:{...headers,"content-disposition":'attachment; filename="../test.pdf"'}}),
  new Response("not-pdf",{headers}),new Response(Buffer.alloc(4*1024*1024+1),{headers})])
  await assert.rejects(()=>readPrivateDocumentPdf(response,()=>true));
 await assert.rejects(()=>readPrivateDocumentPdf(new Response(pdf,{headers}),()=>false));
});
test("document route is explicit, owner-only, and preserves normal routing",()=>{
 const from=source.indexOf("  function documentAuthoringAvailable("),to=source.indexOf("  function automaticAiAvailable(",from);
 let role="owner",visible=true,originNow=origin;
 const tags=new Set(["thebe-general-ai-documents-enabled","thebe-ai-production-pdf-download-enabled"]);
 const {documentAuthoringAvailable:available,chooseDocumentIntent:choose}=new Function("global","document","workspaceUser","commandCentreRole","shellVisible",
  source.slice(from,to)+";return {documentAuthoringAvailable,chooseDocumentIntent};")({location:{get origin(){return originNow}}},
  {querySelector:s=>[...tags].some(n=>s.includes(n))?{content:"true"}:null},()=>({id:"owner",tenantId:"tenant"}),()=>role,()=>visible);
 assert.ok(available());role="manager";assert.ok(!available());role="owner";visible=false;assert.ok(!available());visible=true;
 originNow="https://staging.thebedesk.com";assert.ok(!available());originNow=origin;tags.delete("thebe-ai-production-pdf-download-enabled");assert.ok(!available());
 assert.equal(choose("Draft a proposal for a delivery.",false),"create");assert.equal(choose("Revise it to be shorter.",true),"revise");
 assert.equal(choose("Revise it to be shorter.",false),null);assert.equal(choose("What is the latest invoice?",true),null);
 assert.equal(choose("Send a company report",true),null);
 for(const q of ["Generate a PDF","Generate a quotation PDF for a tombstone","generate qoute pdf for a tombstone price 14000 adress it to naledi","Draft an invoice PDF"])assert.equal(choose(q,false),"create",q);
 assert.equal(choose("Change the quotation amount to P15,000",true),"revise");
 assert.equal(choose("Issue an invoice",false),null);
 assert.equal(choose("Pay an invoice",false),null);
});
