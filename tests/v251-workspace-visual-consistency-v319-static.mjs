import assert from "node:assert/strict";
import fs from "node:fs";

const readiness=fs.readFileSync("public/js/workspace-readiness-v305.js","utf8");
const css=fs.readFileSync("public/assets/workspace-visual-consistency-v319.css","utf8");

assert.match(readiness,/thebe-workspace-visual-consistency-v319/,"workspace readiness must install the v319 visual-consistency stylesheet once");
assert.match(readiness,/workspace-visual-consistency-v319\.css\?v=20261224b/,"workspace readiness must load the versioned v319 stylesheet");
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
const {runInNewContext}=await import("node:vm");
const selector=readiness.lastIndexOf("/* Preserve workspace navigation scroll reset");
assert.notEqual(selector,-1);
let desktop=true,overflowY="auto",visible=true,listener,observe;
const pane={scrollTop:200,getClientRects:()=>visible?[{}]:[]};
const title={};
runInNewContext(readiness.slice(selector),{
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
