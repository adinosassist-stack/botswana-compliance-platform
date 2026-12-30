import assert from "node:assert/strict";
import fs from "node:fs";

const worker=fs.readFileSync("cloudflare/src/worker.js","utf8");
const owner=fs.readFileSync("public/js/owner-command-centre.js","utf8");

assert.match(worker,/You are Naledi, the single governed business assistant for Thebe Desk/);
assert.match(worker,/mode==="ask"/);
assert.match(worker,/stable general knowledge and reasoning/);
assert.match(worker,/Never present general knowledge as a fact about this company/);
assert.match(worker,/company-specific claim/);
assert.match(worker,/live external information, current law, current market prices, current news/);
assert.match(worker,/do not claim or imply that the action was executed/);
assert.match(worker,/general-knowledge answers may use an empty sourceRefs array/);
assert.match(worker,/The governed AI answer service is unavailable/);

assert.match(owner,/Naledi · Business Assistant/);
assert.match(owner,/Ask Naledi/);
assert.match(owner,/Ask Naledi a question/);
assert.match(owner,/Question for Naledi/);
assert.match(owner,/Naledi is answering your question/);
assert.doesNotMatch(owner,/Question for Thebe|Thebe is answering your question/);
assert.match(owner,/ownerThebeQuestion/);
assert.match(owner,/\/api\/ai\/advisor/);
assert.match(owner,/mode:"ask"/);
assert.match(owner,/Company facts stay tenant-scoped/);
assert.match(owner,/general knowledge is never presented as company data/);
assert.match(owner,/Answer ready · no action was executed/);

assert.doesNotMatch(owner,/fetch\s*\(/,"Ask Thebe UI must use the secure first-party API client");
assert.doesNotMatch(worker,/mode==="ask"[\s\S]{0,1200}(?:payment\.execute|journal_entry\.post)/,"Ask mode must not gain a direct high-impact execution path");

// Workspace-context availability must never be silently converted into an empty business.
assert.match(worker,/buildBusinessContext\(env,tenantId,\{actorRole\}\)\.then\(value=>\(\{ok:true,value,reason:null\}\),\(\)=>\(\{ok:false,value:null,reason:"business_context_unavailable"\}\)\)/);
assert.match(worker,/financeAndBusiness:includeFinance\?/);
assert.match(worker,/financeAndBusinessComplete:businessContextAvailable/);
assert.match(worker,/financeAndBusinessReason:/);
assert.match(worker,/business_context_unavailable/);
assert.match(worker,/c\.contextAvailability\?\.financeAndBusiness==="unavailable"/);
assert.match(worker,/unavailable values are not zero/);
assert.match(worker,/propertyContext=businessPayload\?\.property\?/);
assert.match(worker,/businessPayload\.property\.items\|\|\[\]/);
assert.match(worker,/type:"property",label:"Governed property portfolio snapshot"/);
assert.match(worker,/property:propertyContext\?1:0/);
assert.match(worker,/Finance, Sales, Business Memory and Analytics could not be retrieved/);
assert.doesNotMatch(worker,/buildBusinessContext\(env,tenantId,\{actorRole\}\)\.catch\(\(\)=>null\)/);

console.log("Thebe Super Agent free-form Q&A guardrails: PASS");
