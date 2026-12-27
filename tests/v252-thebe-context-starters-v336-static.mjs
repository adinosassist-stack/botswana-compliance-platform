import assert from "node:assert/strict";
import fs from "node:fs";
import {runInNewContext} from "node:vm";

const readiness=fs.readFileSync("public/js/workspace-readiness-v305.js","utf8");
const starters=fs.readFileSync("public/js/thebe-context-starters-v336.js","utf8");
assert.match(readiness,/thebe-context-starters-v336\.js\?release=\$\{release\}/);
assert.match(readiness,/20261226-workspace-shortcuts-v336/);
assert.doesNotMatch(starters,/fetch\s*\(|apiJson|\/api\//,"No direct backend access");

const state={workspaceVisible:true,assistantMode:"ask",textBusy:false};
const calls=[],events=new Map();
let mutation;
class MockNode{
  children=[];
  dataset={};
  attributes={};
  listeners={};
  setAttribute(key,value){this.attributes[key]=value}
  append(...children){this.children.push(...children)}
  addEventListener(name,callback){this.listeners[name]=callback}
}
const welcome=new MockNode();
const dock={querySelector:selector=>selector===".thebe-ai-chat-welcome"?welcome:null};
runInNewContext(starters,{
  window:{ThebeAiDock:{state:()=>state,ask:(q,mode)=>calls.push({q,mode})},addEventListener:(name,cb)=>events.set(name,cb)},
  document:{readyState:"complete",createElement:()=>new MockNode(),createElementNS:()=>new MockNode(),getElementById:()=>dock},
  requestAnimationFrame:fn=>fn(),
  MutationObserver:class{constructor(cb){mutation=cb}observe(){}},
});
const [group]=welcome.children;
const buttons=group.children.slice();
assert.equal(group.hidden,false);
assert.deepEqual(buttons.map(x=>x.textContent),["Plan my day","Draft an invoice follow-up","Review reminders","Follow up on tasks","Upcoming renewals"]);
for(const button of buttons)assert.equal(button.children[0].attributes["aria-hidden"],"true");
for(const id of ["dashboard","moneyhub","peopleops","propertyintelligence"]){
  state.context={id};events.get("thebe:workspace-view-change")();
  assert.deepEqual(group.children,buttons,"navigation must not replace or dispatch the starters");
}
assert.equal(calls.length,0);
state.textBusy=true;mutation();
assert.ok(buttons.every(x=>x.disabled));
buttons[0].listeners.click();
assert.equal(calls.length,0);
state.textBusy=false;mutation();
for(const button of buttons)button.listeners.click();
assert.deepEqual(calls.map(x=>x.mode),["next_actions","ask","next_actions","next_actions","ask"]);
assert.match(calls[1].q,/Do not alter records, send or publish anything/);
assert.match(calls[4].q,/Do not renew, submit or change any records/);
state.assistantMode="goal_plan";mutation();assert.equal(group.hidden,true);
buttons[0].listeners.click();assert.equal(calls.length,5);
state.assistantMode="ask";state.workspaceVisible=false;mutation();assert.equal(group.hidden,true);
console.log("Dock welcome shortcuts: exact labels, stable navigation, guarded prompts and busy state passed.");
