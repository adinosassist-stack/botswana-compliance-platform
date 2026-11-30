import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../public/js/staff-workflow-navigation.js",import.meta.url),"utf8");
test("real staff workflow panels are siblings so hiding one cannot hide another",()=>{
 const html=readFileSync(new URL("../public/staff/index.html",import.meta.url),"utf8");
 const stack=[],parents=new Map();
 for(const [tag] of html.matchAll(/<\/?section\b[^>]*>/gi)){
  if(tag.startsWith("</")){assert.ok(stack.length,"unexpected section close");stack.pop();continue;}
  const id=/\bid="([^"]+)"/.exec(tag)?.[1];
  const panel=/\bdata-staff-panel="([^"]+)"/.exec(tag)?.[1];
  if(panel){
   assert.ok(!stack.some(item=>item.panel),`${panel} must not be hidden by another workflow panel`);
   parents.set(panel,stack.at(-1)?.id);
  }
  stack.push({id,panel});
 }
 assert.equal(stack.length,0,"all sections must close explicitly");
 assert.deepEqual([...parents.keys()].sort(),["cash","overview","reports","schedule"]);
 for(const [panel,parent] of parents)assert.equal(parent,"staffDashboard",`${panel} belongs directly to the dashboard`);
});
function control(section,hidden=false){
 const listeners=new Map(),attributes={};
 return {dataset:{staffSection:section,staffPanel:section,staffQuick:section},hidden,attributes,
  addEventListener(type,fn){listeners.set(type,fn)},
  setAttribute(name,value){attributes[name]=value},
  removeAttribute(name){delete attributes[name]},
  click(){listeners.get("click")?.({currentTarget:this})}};
}
function setup(){
 const names=["overview","reports","cash","schedule"];
 const panels=names.map(section=>control(section,section!=="overview"));
 const nav=names.map(section=>control(section,section==="cash"));
 const quick=["reports","cash","schedule"].map(section=>control(section,section==="cash"));
 const listeners=new Map();
 const document={
  querySelectorAll(selector){
   if(selector==="[data-staff-panel]")return panels;
   if(selector==="[data-staff-section]")return nav;
   if(selector==="[data-staff-quick]")return quick;
   return [];
  },
  querySelector(selector){
   if(selector==='[data-staff-section="cash"]')return nav.find(item=>item.dataset.staffSection==="cash");
   if(selector==='[data-staff-panel="cash"]')return panels.find(item=>item.dataset.staffPanel==="cash");
   return null;
  },
  addEventListener(type,fn){listeners.set(type,fn)}
 };
 const context={document};context.globalThis=context;
 vm.runInNewContext(source,context);
 listeners.get("DOMContentLoaded")?.();
 return {panels,nav,quick,api:context.ThebeStaffWorkflowNavigation};
}
test("workflow sections show one panel and expose the selected section",()=>{
 const {panels,nav,api}=setup();
 assert.equal(api.setActive("reports"),true);
 assert.deepEqual(panels.map(item=>item.hidden),[true,false,true,true]);
 assert.equal(nav[1].attributes["aria-current"],"page");
 assert.equal(nav[0].attributes["aria-current"],undefined);
});
test("cash section stays unavailable until the employee cash module is enabled",()=>{
 const {panels,nav,api}=setup();
 assert.equal(api.setActive("cash"),false);
 assert.equal(panels[2].hidden,true);
 api.setCashAvailable(true);
 assert.equal(nav[2].hidden,false);
 assert.equal(panels[2].hidden,true);
 assert.equal(api.setActive("cash"),true);
 assert.equal(panels[2].hidden,false);
 api.setCashAvailable(false);
 assert.equal(panels[2].hidden,true);
 assert.equal(panels[0].hidden,false);
});
test("overview shortcuts open their matching workflow section",()=>{
 const {panels,quick,api}=setup();
 api.setCashAvailable(true);
 quick[1].click();
 assert.equal(panels[2].hidden,false);
});

