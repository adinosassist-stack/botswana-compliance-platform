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

test('public content preserves plan routes and avoids HTML string injection',()=>{
  const text=node=>typeof node==="string"?node:node[2].map(text).join(" ");
  const visit=(node,fn)=>{if(typeof node==="string")return;fn(node);for(const c of node[2])visit(c,fn);};
  const links=[];
  visit(blocks.pricing,([tag,attrs])=>{if(tag==="a")links.push(Object.fromEntries(attrs).href);});
  assert.match(text(blocks.whatsapp),/Attach the PDF, choose your customer and press Send/);
  for(const plan of ['starter','business','pro'])assert.ok(links.some(href=>href.endsWith('plan='+plan)));
  assert.match(text(blocks.pricing),/Pay by local EFT/);
  assert.match(text(blocks.trust),/It doesn’t replace your accountant, lawyer or the relevant authority/);
  for(const block of Object.values(blocks))visit(block,([tag,attrs])=>{
    assert.doesNotMatch(tag,/^(script|iframe)$/);
    assert.ok(attrs.every(([name,value])=>!/^on/i.test(name)&&(name!=="href"||["/","#","https://wa.me/"].some(prefix=>value.startsWith(prefix)))));
  });
  assert.doesNotMatch(source,/\.(?:innerHTML|outerHTML)\s*=|insertAdjacentHTML\s*\(/);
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

test("approved content waits for legacy writers and visibly replaces Trust",()=>{
  assert.match(source,/marketCroV18!=="1"/);
  assert.match(source,/data-market-cro-v18/);
  assert.match(source,/section#trust/);
  assert.match(source,/const normalizeTrust=/);
  assert.match(css,/#trust\.batch-trust\{display:block!important\}/);
  assert.match(loader,/market-approved-landing-v1\.css\?v=2/);
  assert.match(loader,/market-approved-landing-v1\.js\?v=2/);
});
