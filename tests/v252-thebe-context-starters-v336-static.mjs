import assert from "node:assert/strict";
import fs from "node:fs";

const readiness=fs.readFileSync("public/js/workspace-readiness-v305.js","utf8");
const starters=fs.readFileSync("public/js/thebe-context-starters-v336.js","utf8");

assert.match(readiness,/thebe-context-starters-v336\.js\?release=\$\{release\}/,"workspace readiness must load contextual starters v336");
assert.match(readiness,/20261224-context-starters-v336/,"contextual starters must use the qualified release id");

assert.match(starters,/window\.ThebeAiDock\?\.state\?\.\(\)/,"starters must derive context from the canonical dock state");
assert.match(starters,/typeof api\?\.ask!=="function"/,"starters must require the canonical dock ask boundary");
assert.match(starters,/void api\.ask\(question,mode\)/,"starter actions must delegate through ThebeAiDock.ask");
assert.match(starters,/state\.workspaceVisible!==true\|\|state\.assistantMode==="goal_plan"/,"public surfaces and governed goal-plan mode must not be overridden");
assert.doesNotMatch(starters,/fetch\s*\(|apiJson|\/api\//,"starter layer must not call backend APIs directly");

for(const phrase of ["Plan my day","Draft a document","Ask Thebe"]){
  assert.ok(starters.includes(phrase),`missing independent starter: ${phrase}`);
}
assert.doesNotMatch(starters,/context\.id|context\.title|contextKey\(/,"starter appearance must be independent of workspace view");
assert.match(starters,/Do not execute payments/,"preserve consequential-action boundary");
assert.match(starters,/Do not alter records, send or publish anything/,"drafting must not send or change records");

assert.match(starters,/button\.disabled=Boolean\(busy\)/,"contextual starter buttons must inherit the dock busy state");
assert.match(starters,/if\(button\.disabled\)return;/,"disabled contextual starters must not dispatch requests");
assert.match(starters,/state\.textBusy\?"busy":"ready"/,"busy state must be part of the starter render signature");
assert.match(starters,/starterButton\(item,state\.textBusy===true\)/,"new contextual buttons created while busy must render disabled");
assert.match(starters,/MutationObserver/,"starter actions must resync after dock or page context changes");
assert.match(starters,/thebe:workspace-view-change/,"starter actions must react to canonical workspace view changes");
assert.match(starters,/existing===3/,"starter layer must remain bounded to three actions");

console.log("v252 Thebe contextual starters v336 static checks passed");

// Behavioral proof: workspace tab changes must not alter visible Dock starters,
// invoke the assistant, or reset previously created controls.
const {runInNewContext}=await import("node:vm");
const state={workspaceVisible:true,assistantMode:"ask",textBusy:false,context:{id:"moneyhub",title:"Money"}};
const calls=[],events=new Map();
let replacements=0;
class MockNode{
  constructor(){this.children=[];this.dataset={};this.attributes={};this.listeners={};this.disabled=false;this.textContent=""}
  setAttribute(k,v){this.attributes[k]=v}
  append(child){this.children.push(child)}
  replaceChildren(...children){replacements++;this.children=children}
  querySelectorAll(){return this.children.filter(x=>x.attributes["data-thebe-context-starter-v336"]==="1")}
  addEventListener(name,fn){this.listeners[name]=fn}
}
const quick=new MockNode();
const pageTitle=new MockNode();
const env={
 window:{ThebeAiDock:{state:()=>state,ask:(q,mode)=>calls.push({q,mode})},addEventListener:(name,cb)=>events.set(name,cb)},
 document:{readyState:"complete",createElement:()=>new MockNode(),querySelector:()=>quick,getElementById:()=>pageTitle},
 requestAnimationFrame:fn=>fn(),
 MutationObserver:class{constructor(cb){this.cb=cb}observe(){}},
 setInterval:()=>0,clearInterval:()=>{}
};
runInNewContext(starters,env);
const original=quick.children.slice();
assert.deepEqual(original.map(x=>x.textContent),["Plan my day","Draft a document","Ask Thebe"]);
for(const id of ["dashboard","peopleops","workhub","protecthub","propertyintelligence"]){
 state.context={id,title:id};events.get("thebe:workspace-view-change")();
 assert.deepEqual(quick.children,original,"navigation changes must not replace independent starters");
}
assert.equal(replacements,1);assert.equal(calls.length,0,"navigation must not dispatch AI actions");
state.textBusy=true;events.get("thebe:workspace-view-change")();
assert.ok(quick.children.every(x=>x.disabled));
quick.children[0].listeners.click();assert.equal(calls.length,0,"busy starter must not dispatch");
state.textBusy=false;events.get("thebe:workspace-view-change")();
quick.children[0].listeners.click();assert.equal(calls.length,1);assert.equal(calls[0].mode,"next_actions");
assert.match(calls[0].q,/Do not execute payments/);
state.assistantMode="goal_plan";const goal=new MockNode();quick.children=[goal];events.get("thebe:workspace-view-change")();assert.equal(quick.children[0],goal);
state.assistantMode="ask";state.workspaceVisible=false;const guest=new MockNode();quick.children=[guest];events.get("thebe:workspace-view-change")();assert.equal(quick.children[0],guest);
console.log("Independent Dock behavior: stable navigation, no auto-send, busy, goal and guest guards passed");
