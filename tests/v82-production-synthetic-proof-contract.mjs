import fs from 'node:fs';

const harness=fs.readFileSync('scripts/production-synthetic-lifecycle.mjs','utf8');
const browser=fs.readFileSync('public/js/register-direct.js','utf8');

function must(source,pattern,label){
  if(!pattern.test(source))throw new Error(`FAIL ${label}`);
  console.log(`PASS ${label}`);
}
function mustNot(source,pattern,label){
  if(pattern.test(source))throw new Error(`FAIL ${label}`);
  console.log(`PASS ${label}`);
}

must(browser,/JSON\.stringify\(\{challenge:token,counter,honeypot:/,'browser submits challenge/counter/honeypot proof');
must(harness,/return \{challenge:tokenValue,counter,honeypot:''\}/,'synthetic harness submits the same proof fields');
must(harness,/turnstileToken:JSON\.stringify\(proof\)/,'synthetic harness serializes proof through the registration field');
mustNot(harness,/return \{provider:'thebe_proof',token:tokenValue,counter,hash\}/,'obsolete synthetic proof shape is absent');

console.log('Production synthetic registration proof contract: 4/4 PASS');

// Cross-check the lifecycle consumer against both current UI producers and the
// server response. A checkout order's controls cannot use the retired fixed IDs.
const fullUser=fs.readFileSync('scripts/production-synthetic-full-user-wrapper.mjs','utf8');
const worker=fs.readFileSync('cloudflare/src/worker.js','utf8');
for(const path of ['public/index.html','public/js/workspace-runtime-20261001b.js']){
  const ui=fs.readFileSync(path,'utf8');
  must(ui,/id="manualBankReference_\$\{escapeHtml\(orderId\)\}"/,'checkout produces an order-specific reference field: '+path);
  must(ui,/id="manualBankSubmitResult_\$\{escapeHtml\(orderId\)\}"/,'checkout produces an order-specific result: '+path);
  must(ui,/Submission does not activate a plan or add AI credits\./,'checkout retains non-activation warning: '+path);
}
mustNot(fullUser,/#manualBankReference['"]|getElementById\('manualBankSubmitResult'\)/,'lifecycle does not wait for retired fixed IDs');
must(fullUser,/#upgradeResult input\[id\^="manualBankReference_"\]:visible/,'lifecycle scopes the reference field to checkout');
must(fullUser,/bankReferenceInput\.count\(\)===1/,'lifecycle rejects ambiguous checkout fields');
must(fullUser,/manualBankSubmitResult_'\+orderId/,'lifecycle waits for the same order result');
must(fullUser,/Submission does not activate a plan or add AI credits/,'lifecycle expects current non-activation warning');
must(worker,/Payment submitted for manual verification\./,'server provides manual verification acknowledgement');
must(fullUser,/Payment submitted for manual verification/,'lifecycle expects current server acknowledgement');
must(fullUser,/manualPaymentState\.paymentOrderId===paymentOrderId/,'persisted submission must match the checkout order');
must(fullUser,/manualPaymentState\.submissionStatus==='submitted'/,'persisted submission must remain pending');
must(fullUser,/manualPaymentState\.billingStatus!=='active'/,'payment submission cannot activate billing');
console.log('Production synthetic manual-bank checkout contract: PASS');
