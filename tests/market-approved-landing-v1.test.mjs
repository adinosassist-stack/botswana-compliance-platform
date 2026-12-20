import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const source=read('public/js/market-approved-landing-v1.js');
const css=read('public/assets/market-approved-landing-v1.css');
const loader=read('public/js/reporter-link-redirect.js');
const geometry=read('public/js/market-thebe-gemini-narrow-v274.js');
const blocks=JSON.parse(source.match(/^const FRAGMENTS=(\{.*\});$/m)[1]);

test('approved homepage stays out of app, auth and reporting routes',()=>{
  for(const pathname of ['/app/','/auth/','/report/','/pricing/','/api/']) {
    runInNewContext(source,{location:{pathname}},{timeout:1000});
  }
  assert.ok(loader.indexOf('path!=="/"&&path!=="/home.html"')<loader.indexOf('market-approved-landing-v1.js'));
});

test('public HTML preserves plan routes and a manually shared WhatsApp PDF',()=>{
  assert.match(blocks.whatsapp,/Attach the PDF, choose your customer and press Send/);
  for(const plan of ['starter','business','pro'])assert.ok(blocks.pricing.includes('plan='+plan));
  assert.match(blocks.pricing,/Pay by local EFT/);
  assert.match(blocks.trust,/It doesn’t replace your accountant, lawyer or the relevant authority/);
  for(const html of Object.values(blocks)){
    assert.doesNotMatch(html,/<script|\son\w+=|<iframe|data:image|<form[^>]+action=/i);
  }
});

test('edge interactions keep page width with hidden Dock and mark their accessibility state',()=>{
  assert.match(css,/data-market-edge-closed="1"/);
  assert.match(geometry,/dock\.dataset\.marketEdgeClosed==="1"/);
  assert.match(source,/aria-expanded/);
  assert.match(source,/setPointerCapture/);
  assert.match(source,/aria-controls/);
  assert.match(source,/dock\.dataset\.surface!=='public'/);
  assert.doesNotMatch(source,/fetch\s*\(|XMLHttpRequest|localStorage/);
});
