import test from "node:test";
import assert from "node:assert/strict";
import {answerGeneralQuestion} from "../cloudflare/src/general-ai-research-orchestrator.js";

const previousDocument={
 documentType:"letter",title:"Original supplier letter",recipient:"Supplier",date:"10 December 2026",
 subject:"Delivery",language:"en",blocks:[{type:"paragraph",text:"Please confirm delivery."}],
 references:[{label:"Earlier source",url:"https://example.org/previous"}]
};
const generated={
 documentType:"letter",title:"Revised supplier letter",recipient:"Supplier",date:"11 December 2026",
 subject:"Revised delivery schedule",language:"en",
 blocks:[{type:"heading",text:"Request"},{type:"paragraph",text:"Please confirm the revised delivery date."}],
 references:[
  {label:"Earlier source",url:"https://example.org/previous"},
  {label:"Invented source",url:"https://unverified.example/fake"}
 ]
};
test("creates and revises a structured document using prior conversation and prior draft",async()=>{
 let modelInput;
 const result=await answerGeneralQuestion({
  question:"Change the date and add a paragraph asking for confirmation.",
  documentMode:true,conversationHistory:[{role:"user",content:"Draft a supplier letter."}],
  previousDocument,model:async input=>{modelInput=input;return JSON.stringify({answer:"I updated the supplier letter.",document:generated})}
 });
 assert.equal(result.ok,true);
 assert.equal(result.document.title,"Revised supplier letter");
 assert.equal(result.document.date,"11 December 2026");
 assert.equal(result.document.references.length,1);
 assert.equal(result.document.references[0].url,"https://example.org/previous");
 assert.equal(modelInput.documentMode,true);
 assert.equal(modelInput.previousDocument.title,"Original supplier letter");
 assert.equal(modelInput.conversationHistory[0].role,"user");
});
test("rejects malformed structured model output rather than showing a false success",async()=>{
 const result=await answerGeneralQuestion({
  question:"Draft a short letter.",documentMode:true,
  model:async()=>"not-json"
 });
 assert.equal(result.ok,false);
 assert.equal(result.error,"document_generation_failed");
});
test("document identity placeholders do not unlock private finance or employee data",async()=>{
 const {planGeneralAiRequest}=await import("../cloudflare/src/general-ai-research-policy.js");
 assert.equal(planGeneralAiRequest("Add my company details to this letter",{documentMode:true}).businessAuthorizationRequired,false);
 assert.equal(planGeneralAiRequest("Use my company invoices and employee salaries",{documentMode:true}).businessAuthorizationRequired,true);
});

test("simple price edits stay in document mode while explicit current research still requires research",async()=>{
 const {planGeneralAiRequest}=await import("../cloudflare/src/general-ai-research-policy.js");
 assert.equal(planGeneralAiRequest("Change the price to P500",{documentMode:true}).researchRequested,false);
 assert.equal(planGeneralAiRequest("Research current market prices for this proposal",{documentMode:true}).researchRequested,true);
});
