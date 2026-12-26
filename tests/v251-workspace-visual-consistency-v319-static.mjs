import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const readiness=fs.readFileSync("public/js/workspace-readiness-v305.js","utf8");
const css=fs.readFileSync("public/assets/workspace-visual-consistency-v319.css","utf8");

assert.match(readiness,/thebe-workspace-visual-consistency-v319/,"workspace readiness must install the v319 visual-consistency stylesheet once");
assert.match(readiness,/workspace-visual-consistency-v319\.css\?v=20261226g/,"workspace readiness must load the versioned v319 stylesheet");
assert.match(readiness,/data(?:set)?\.workspaceOnly|dataset\.workspaceOnly/,"workspace visual layer must remain explicitly workspace-scoped");

for(const selector of [
  ".ops-visual-brief",
  ".risk-severity-visual",
  ".control-health-visual",
  ".evidence-integrity-flow",
  ".notification-radar",
  ".ai-scope-visual",
  ".property-valuation-pipeline",
  ".employee-directory-shell"
]){
  assert.ok(css.includes(selector),`v319 visual consistency must cover ${selector}`);
}

assert.match(css,/body\.thebe-ai-dock-open/,"visual rhythm must account for dock-open workspace width");
assert.match(css,/@media \(max-width:900px\)/,"visual consistency must include bounded narrow-layout treatment");
assert.doesNotMatch(css,/linear-gradient|radial-gradient/,"workspace visual consistency must preserve the no-gradient design rule");

assert.match(css,/#appShell #dashboard \.owner-today-grid/,"live owner refinements stay scoped");
assert.match(css,/#appShell #dashboard \.metric-ring-grid/,"keep existing circular scores");
console.log("v251 workspace visual consistency v319 static checks passed");

assert.match(css,/@media screen and \(min-width:1024px\)\s*\{\s*#appShell #mainContent\{/,"scroll lane must be desktop screen-only");
assert.match(css,/#appShell #mainContent\{[^}]*overflow-y:auto!important[^}]*scrollbar-gutter:stable/s,"workspace, not document, owns the desktop scrollbar");
assert.match(css,/#appShell #mainContent>:is\(\.top,\.view\)\{[^}]*max-width:1510px!important[^}]*margin-inline:auto!important/s,"the workspace header and views use the same centered rail");
assert.match(css,/#appShell #workspaceSidebar\{[^}]*background:#202731!important/s,"only workspace navigation receives the charcoal palette");
const {runInNewContext}=await import("node:vm");
const selector=readiness.lastIndexOf("/* Preserve workspace navigation scroll reset");
assert.notEqual(selector,-1);
let desktop=true,overflowY="auto",visible=true,listener,observe;
const pane={scrollTop:200,getClientRects:()=>visible?[{}]:[]};
const title={};
runInNewContext(readiness.slice(selector,readiness.indexOf("/* V3 circular visuals",selector)),{
  document:{readyState:"complete",getElementById:id=>id==="mainContent"?pane:title},
  window:{matchMedia:()=>({matches:desktop}),getComputedStyle:()=>({overflowY}),addEventListener:(n,f)=>{assert.equal(n,"thebe:workspace-view-change");listener=f}},
  MutationObserver:class{constructor(f){observe=f}observe(){}}
});
listener();assert.equal(pane.scrollTop,0,"canonical navigation resets desktop lane");
pane.scrollTop=100;observe();assert.equal(pane.scrollTop,0,"lazy placeholder title changes reset lane");
pane.scrollTop=100;desktop=false;listener();assert.equal(pane.scrollTop,100,"mobile window scrolling unchanged");
desktop=true;overflowY="visible";listener();assert.equal(pane.scrollTop,100,"deferred CSS leaves window fallback intact");
overflowY="auto";visible=false;listener();assert.equal(pane.scrollTop,100,"hidden workspace untouched");
console.log("Desktop scroll lane and navigation reset passed");

const {deriveOwnerRings}=await import("../public/js/owner-workspace-circular-v3.mjs");
const sample={ownerBriefStatus:"Thebe Brief · live",homeReceivablesDetail:"3 outstanding invoices · 1 overdue",homeMoneyOwed:"P12,450",homeActionCount:"7",homeHighPriorityCount:"3",homeOpsCoverage:"80%"};
const rings=deriveOwnerRings(sample);
assert.equal(rings.invoices.total,3);
assert.equal(rings.invoices.part,1);
assert.equal(rings.work.part,3);
assert.equal(rings.work.total,7);
assert.equal(rings.reporting,80);
assert.equal(deriveOwnerRings({...sample,homeReceivablesDetail:"Checking…"}).invoices,null);
assert.equal(deriveOwnerRings({...sample,homeMoneyOwed:"Unavailable"}).invoices,null);
assert.equal(deriveOwnerRings({...sample,homeReceivablesDetail:"1 outstanding invoice · 2 overdue"}).invoices,null);
assert.equal(deriveOwnerRings({...sample,homeActionCount:"2",homeHighPriorityCount:"3"}).work,null);
assert.equal(deriveOwnerRings({...sample,homeOpsCoverage:"101%"}).reporting,null);
assert.deepEqual(deriveOwnerRings({...sample,homeActionCount:"0",homeHighPriorityCount:"0"}).work,{part:0,total:0,percent:null});
assert.deepEqual(deriveOwnerRings({...sample,ownerBriefStatus:"Thebe Brief · unavailable"}),{status:"Unavailable",invoices:null,work:null,reporting:null});
assert.equal(deriveOwnerRings({...sample,ownerBriefStatus:"Thebe Brief · stale"}).status,"Last confirmed");
const circularSource=fs.readFileSync("public/js/owner-workspace-circular-v3.mjs","utf8");
assert.doesNotMatch(circularSource,/fetch\s*\(|localStorage|sessionStorage|\.innerHTML|\/api\//,"charts must use visible source records only");
assert.match(readiness,/owner-workspace-circular-v3\.mjs\?v=20261226c/);
console.log("V3 circular metrics: confirmed counts, percentages, unknown/zero/stale states passed");

// Mount a synthetic owner brief using the same existing IDs; no remote requests.
const {attachOwnerV3Rings}=await import("../public/js/owner-workspace-circular-v3.mjs");
class V3Node{
  constructor(tag="div"){this.tagName=tag;this.children=[];this.hidden=false;this.isConnected=true;this.attrs={};this.className="";this.textContent="";this.classList={contains:key=>this.className.split(" ").includes(key)}}
  append(...nodes){this.children.push(...nodes);for(const n of nodes)n.parent=this}
  replaceChildren(...nodes){this.children=[];this.append(...nodes)}
  after(node){const siblings=this.parent.children;const i=siblings.indexOf(this);siblings.splice(i+1,0,node);node.parent=this.parent}
  setAttribute(k,v){this.attrs[k]=v}
  getClientRects(){return this.hidden?[]:[{}]}
  contains(n){return n===this||this.children.some(x=>x.contains(n))}
  querySelector(sel){const cls=sel.slice(1);return this.children.find(x=>x.className===cls)||null}
}
const dash=new V3Node("section");dash.className="view active";
const grid=new V3Node();grid.className="owner-today-grid";dash.append(grid);
const sources={};for(const [id,value] of Object.entries(sample)){const node=new V3Node("span");node.textContent=value;node.id=id;sources[id]=node;dash.append(node)}
const fresh=new V3Node();fresh.id="ownerBriefFreshness";fresh.textContent="Updated 10:00";dash.append(fresh);sources[fresh.id]=fresh;
const handlers={};let mutation=null;
const docMock={getElementById:id=>id==="dashboard"?dash:sources[id],createElement:tag=>new V3Node(tag),createElementNS:(_ns,tag)=>new V3Node(tag),addEventListener:(n,f)=>handlers[n]=f};
const winMock={getComputedStyle:()=>({visibility:"visible"}),requestAnimationFrame:f=>f(),addEventListener:(n,f)=>handlers[n]=f,MutationObserver:class{constructor(f){mutation=f}observe(){}disconnect(){}}};
const mount=attachOwnerV3Rings(docMock,winMock);
const chart=dash.children.find(x=>x.id==="ownerV3CircularInsights");
assert.ok(chart&&!chart.hidden,"visible authorized source mounts chart panel");
assert.equal(chart.children[1].children.length,3);
const first=chart.children[1];
mount.render();assert.equal(chart.children[1],first,"unchanged values do not churn rendering");
handlers.change({target:{id:"companySelect"}});assert.ok(chart.hidden);assert.equal(chart.children.length,0,"company change removes derived metrics");
sources.homeActionCount.textContent="4";sources.homeHighPriorityCount.textContent="1";mutation([{target:sources.homeActionCount}]);assert.ok(chart.hidden,"partial source mutation must not revive previous company metrics");
sources.ownerBriefStatus.textContent="Thebe Brief · stale";mutation([{target:sources.ownerBriefStatus}]);assert.ok(chart.hidden,"failed refresh must not revive previous company metrics");
sources.ownerBriefStatus.textContent="Thebe Brief · live";mutation([{target:sources.ownerBriefStatus}]);assert.ok(!chart.hidden&&chart.children.length===2);
dash.className="view";handlers["thebe:workspace-view-change"]();assert.ok(chart.hidden,"leaving Home hides the visual panel");
console.log("V3 mounting, stable render, company reset and workspace isolation passed");

// Layout reuses the original finance elements and the existing work action.
{
  const {arrangeOwnerToday}=await import("../public/js/owner-workspace-circular-v3.mjs");
  let inserted=null;
  const grid={before:node=>{inserted=node}};
  const label={textContent:"Money owed"};
  const cash={parentElement:grid};
  const outstanding={parentElement:grid,querySelector:()=>label};
  const inbox={textContent:"Three actions today"};
  const viewAll={textContent:"Open all work",handler:()=>true};
  const fields=new Map([
    [".owner-today-grid",grid],
    ["#homeCashPosition",{closest:()=>cash}],
    ["#homeMoneyOwed",{closest:()=>outstanding}],
    [".home-queue-head h3",inbox],
    [".home-queue-head button",viewAll]
  ]);
  const brief={querySelector:selector=>selector==="#ownerTodayMoney"?inserted:fields.get(selector)};
  const root={querySelector:()=>brief};
  arrangeOwnerToday(docMock,root);
  assert.equal(inserted.id,"ownerTodayMoney");
  assert.deepEqual(inserted.children[1].children,[cash,outstanding],"existing finance controls are retained");
  assert.equal(label.textContent,"Outstanding");
  assert.equal(inbox.textContent,"Priority inbox");
  assert.equal(viewAll.handler(),true);
  const money=inserted;
  arrangeOwnerToday(docMock,root);
  assert.equal(inserted,money,"workspace readiness can safely run again");
}

assert.match(css,/#appShell\{grid-template-columns:var\(--workspace-sidebar-width\) minmax\(0,1fr\)!important\}/,"desktop sidebar width is bounded and the content lane can shrink");

{
  let stored="1",toggle=null,collapsed=false,focused=false,viewportChange;
  const sidebar={};
  const activeLink={};
  const nav={id:"nav",parentElement:sidebar,after:node=>{toggle=node},contains:node=>node===activeLink};
  const shell={classList:{toggle:(name,value)=>{assert.equal(name,"workspace-sidebar-collapsed");collapsed=value}}};
  const desktop={matches:true,addEventListener:(_name,callback)=>{viewportChange=callback}};
  const doc={
    readyState:"complete",
    activeElement:activeLink,
    getElementById:id=>({appShell:shell,workspaceSidebar:sidebar,nav,workspaceSidebarToggle:toggle})[id],
    createElement:()=>({
      attributes:{},handlers:{},
      setAttribute(name,value){this.attributes[name]=value},
      getAttribute(name){return this.attributes[name]},
      addEventListener(name,callback){this.handlers[name]=callback},
      append(){},
      focus(){focused=true;doc.activeElement=this}
    })
  };
  const compact={matches:false,addEventListener(){}};
  const win={matchMedia:query=>query.includes("1100")?compact:desktop,localStorage:{getItem:()=>stored,setItem:(_key,value)=>{stored=value}}};
  const controller=readiness.slice(readiness.indexOf("/* Desktop sidebar preference."));
  vm.runInNewContext(controller,{window:win,document:doc});
  assert.equal(collapsed,true);
  assert.equal(focused,true,"focus moves out of collapsed navigation");
  assert.equal(toggle.attributes["aria-expanded"],"false");
  toggle.handlers.click();
  assert.equal(collapsed,false);
  assert.equal(stored,"0");
  toggle.handlers.click();
  assert.equal(stored,"1");
  desktop.matches=false;
  viewportChange();
  assert.equal(collapsed,false,"desktop preference never hides mobile navigation");
  toggle.handlers.click();
  assert.equal(stored,"1","mobile does not overwrite the desktop preference");
  desktop.matches=true;
  viewportChange();
  assert.equal(collapsed,true);
  assert.match(css,/#appShell\.workspace-sidebar-collapsed\{--workspace-sidebar-width:66px/);
}
