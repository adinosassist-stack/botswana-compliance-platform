import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {deriveOwnerRings} from '../public/js/owner-workspace-circular-v3.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const source=read('public/js/owner-workspace-circular-v3.mjs');
const css=read('public/assets/workspace-visual-consistency-v319.css');

test('long captions stay outside the ring and its center contains only the value',()=>{
 const make=tag=>({tag,children:[],attributes:{},append(...nodes){this.children.push(...nodes)},setAttribute(k,v){this.attributes[k]=v}});
 const doc={createElement:make,createElementNS:(_,tag)=>make(tag)};
 const code=source.slice(source.indexOf('function element('),source.indexOf('function specs('));
 const render=vm.runInNewContext(code+';ring',{NS:'http://www.w3.org/2000/svg'});
 const card=render(doc,{heading:'Invoice balances',center:'100%',caption:'overdue by count',percent:100,primary:'1 overdue',secondary:'0 not overdue',warning:true});
 const figure=card.children[1].children[0],graphic=figure.children[0],caption=figure.children[1];
 assert.equal(figure.className,'owner-v3-ring-figure');
 assert.equal(graphic.attributes.role,'img');
 assert.match(graphic.attributes['aria-label'],/100% overdue by count/);
 assert.equal(caption.textContent,'overdue by count');
 assert.equal(caption.attributes['aria-hidden'],'true','the graphic already provides the full spoken description');
 const center=graphic.children.at(-1);
 assert.equal(center.children.length,1);
 assert.equal(center.children[0].textContent,'100%');
});

test('visual rearrangement preserves confirmed counts and unavailable states',()=>{
 const values={ownerBriefStatus:'Live',homeReceivablesDetail:'1 outstanding invoice · 1 overdue',homeMoneyOwed:'P13,000',homeHighPriorityCount:'3',homeActionCount:'7',homeOpsCoverage:'0%'};
 const data=deriveOwnerRings(values);
 assert.deepEqual(data.invoices,{part:1,total:1,percent:100});
 assert.equal(data.reporting,0);
 assert.equal(deriveOwnerRings({...values,homeMoneyOwed:'Unavailable'}).invoices,null);
 assert.equal(deriveOwnerRings({...values,ownerBriefStatus:'Unavailable'}).reporting,null);
});

function luminance(hex){
 const h=hex.length===4?hex.slice(1).split('').map(x=>x+x).join(''):hex.slice(1);
 const rgb=h.match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
 return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
}
test('selected navigation and workspace button text meet normal-text contrast',()=>{
 const final=css.slice(css.indexOf('/* Readable controls and content-sized cards'));
 for(const pattern of [/\.active:hover\{([^}]+)\}/,/\.btn\.alt\{([^}]+)\}/,/\.btn\.soft\{([^}]+)\}/]){
  const rule=final.match(pattern)?.[1];assert.ok(rule);
  const background=rule.match(/background:(#[a-f0-9]+)/i)[1],foreground=rule.match(/(?:^|;)color:(#[a-f0-9]+)/i)[1];
  const [light,dark]=[luminance(background),luminance(foreground)].sort((a,b)=>b-a);
  assert.ok((light+.05)/(dark+.05)>=4.5,foreground+' on '+background);
 }
});
