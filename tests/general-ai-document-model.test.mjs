import test from "node:test";
import assert from "node:assert/strict";
import {aiDocumentPlainText,validateAiDocumentModel} from "../shared/ai-document-model.js";

const valid={
 documentType:"letter",title:"Lovely Group supplier letter",recipient:"Supplier",date:"10 December 2026",
 subject:"Delivery schedule",language:"en",
 blocks:[
  {type:"heading",text:"Request for confirmation"},
  {type:"paragraph",text:"Dumelang. Please confirm the revised delivery date."},
  {type:"bullet",text:"Confirm the delivery date and expected arrival time."}
 ],
 references:[{label:"Company website",url:"https://example.org"}]
};
test("accepts editable letters with Unicode and Botswana business wording",()=>{
 const result=validateAiDocumentModel(valid);
 assert.equal(result.ok,true);
 assert.equal(result.value.blocks[1].text,"Dumelang. Please confirm the revised delivery date.");
 assert.match(aiDocumentPlainText(result.value),/Lovely Group supplier letter/);
});
test("normalizes omitted letter metadata and references",()=>{
 const result=validateAiDocumentModel({documentType:"proposal",title:"Business proposal",blocks:[{type:"paragraph",text:"Proposal summary"}]});
 assert.equal(result.ok,true);
 assert.equal(result.value.recipient,"");
 assert.deepEqual(result.value.references,[]);
});
test("rejects unknown fields, unsupported blocks and oversized content",()=>{
 assert.equal(validateAiDocumentModel({...valid,tenantId:"tenant1"}).ok,false);
 assert.equal(validateAiDocumentModel({...valid,blocks:[{type:"html",text:"<script>"}]}).ok,false);
 assert.equal(validateAiDocumentModel({...valid,blocks:[{type:"paragraph",text:"x".repeat(12001)}]}).ok,false);
 assert.equal(validateAiDocumentModel({...valid,blocks:Array.from({length:301},()=>({type:"paragraph",text:"x"}))}).ok,false);
});
test("rejects unsafe or unverified non-HTTPS reference destinations",()=>{
 for(const url of ["http://example.org","https://user:pass@example.org","https://localhost","https://127.0.0.1","https://example.org:8443"])
  assert.equal(validateAiDocumentModel({...valid,references:[{label:"Unsafe",url}]}).ok,false,url);
});
