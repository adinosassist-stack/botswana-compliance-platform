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
  assert.match(loader,/market-approved-landing-v1\.css\?v=4/);
  assert.match(loader,/market-approved-landing-v1\.js\?v=4/);
});

test('market hero removes the demo dashboard and retains the uncropped people photo',()=>{
  const home=read('public/home.html');
  assert.doesNotMatch(home,/class="product-stage"/);
  assert.match(home,/<img class="market-hero-photo" src="\/assets\/gaborone-entrepreneurs-v67\.webp"/);
  assert.match(home,/alt="Botswana business owners reviewing work together"/);
  assert.doesNotMatch(loader,/market-product-snapshot-v15\.(?:js|css)/);
  assert.match(source,/querySelectorAll\("\.market-hero-visual \.product-stage"\)\.forEach\(stage=>stage\.remove\(\)\)/);
  assert.doesNotMatch(source,/secondary,lead\]|lead\.querySelector/);
  assert.match(css,/grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)!important/);
  assert.match(css,/@container thebe-market \(min-width:900px\)/);
  assert.match(css,/object-fit:contain!important/);
  const heroCss=css.slice(css.indexOf('/* Photo-only hero:'),css.indexOf('html body #thebeAiDock[data-market-edge-closed'));
  assert.doesNotMatch(heroCss,/grid-template-areas:"dashboard"|grid-area:1 \/ 3|repeat\(2,minmax\(0,1fr\)\)/);
});

test('quote demo offers neutral free-trial entry only after the last step',()=>{
  const find=(node,id)=>typeof node==='string'?null:Object.fromEntries(node[1]).id===id?node:node[2].map(c=>find(c,id)).find(Boolean);
  const trial=find(blocks.demo,'demoTrial');
  assert.ok(trial,'a real trial link must exist');
  assert.equal(trial[0],'a');
  assert.equal(Object.fromEntries(trial[1]).href,'/auth/?mode=register');
  assert.ok(Object.hasOwn(Object.fromEntries(trial[1]),'hidden'));
  const make=()=>({listeners:{},classList:{toggle(){}},hidden:false,textContent:'',disabled:false,addEventListener(name,fn){this.listeners[name]=fn;},focus(){}});
  const nodes=Object.fromEntries(['demo','demoCount','demoStep','demoText','demoRecord','demoState','demoBack','demoNext','demoTrial'].map(id=>[id,make()]));
  const demo=nodes.demo;demo.showModal=()=>{demo.open=true};demo.close=()=>{demo.open=false};
  const trigger=make();
  const block=source.match(/\(\(\)=>\{\nconst d=document\.getElementById\('demo'\)[\s\S]*?\n\}\)\(\);/)[0];
  runInNewContext(block,{document:{getElementById:id=>nodes[id],querySelectorAll:()=>[trigger]}},{timeout:1000});
  trigger.listeners.click();assert.equal(nodes.demoTrial.hidden,true);assert.equal(demo.open,true);
  nodes.demoNext.listeners.click();assert.equal(nodes.demoTrial.hidden,true);
  nodes.demoNext.listeners.click();assert.equal(nodes.demoTrial.hidden,false);
  nodes.demoBack.listeners.click();assert.equal(nodes.demoTrial.hidden,true);
  nodes.demoNext.listeners.click();assert.equal(nodes.demoTrial.hidden,false);
  nodes.demoNext.listeners.click();assert.equal(demo.open,false);
  trigger.listeners.click();assert.equal(nodes.demoTrial.hidden,true);
});

test('public homepage identifies the assistant as Naledi without renaming platform routes',()=>{
  const pages=[
    'public/home.html',
    'public/js/market-approved-landing-v1.js',
    'public/js/market-conversion-v11.js',
    'public/js/market-product-snapshot-v15.js',
    'public/js/market-refinement-v21.js',
    'public/js/market-cro-v18.js',
    'public/js/market-growth-v20.js'
  ];
  for(const path of pages){
    const content=read(path);
    assert.doesNotMatch(content,/\b(?:Thebe AI|Ask Thebe|Thebe can|Thebe is designed|Thebe separates|Example questions for Thebe)\b/,path);
    assert.match(content,/\bNaledi\b/,path);
  }
  const home=read('public/home.html');
  assert.match(home,/<a href="#thebe-ai">Naledi<\/a>/);
  assert.match(home,/aria-label="Thebe Desk home"/);
  assert.match(source,/Ask Naledi what needs doing next\./);
  const edge=Object.fromEntries(blocks.edgeTab[1]);
  assert.equal(edge['aria-label'],'Open Naledi Dock');
  assert.equal(edge['aria-controls'],'thebeAiDock');
  assert.match(source,/open\?'Close Naledi Dock':'Open Naledi Dock'/);
  assert.match(source,/Pull left or click to open Naledi/);
  assert.match(read('public/js/market-product-snapshot-v15.js'),/make\("span",null,"Naledi"\)/);
  assert.match(read('public/js/market-conversion-v11.js'),/make\('div','kicker','Naledi'\)/);
});
