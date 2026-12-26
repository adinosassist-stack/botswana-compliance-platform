import fs from "node:fs";
import assert from "node:assert/strict";

const dock=fs.readFileSync("public/assets/thebe-ai-dock.css","utf8");
const workspace=fs.readFileSync("public/assets/workspace-command-center-v231.css","utf8");
const recovery=fs.readFileSync("public/js/thebe-dock-recovery-geometry-v269.js","utf8");
const production=fs.readFileSync("cloudflare/src/production-entry.js","utf8");

assert.match(production,/const THEBE_AI_DOCK_RELEASE="20261206-voice-entry-preview-v1";/,
  "V233 must rotate the dock stylesheet cache identity");

assert.match(dock,/V233 adversarial workspace density closure/);
assert.match(dock,/@media\(min-width:1180px\)\{[\s\S]*?--thebe-dock-w:376px[\s\S]*?margin-left:400px!important[\s\S]*?margin-left:524px!important/,
  "wide desktop must reserve only the compact dock lane and its explicit expanded lane");
assert.match(dock,/@media\(min-width:1024px\) and \(max-width:1179px\)\{[\s\S]*?--thebe-dock-w:320px[\s\S]*?margin-left:344px!important/,
  "medium desktop dock width must fit inside the reserved 344px workspace lane");
assert.match(dock,/#thebeAiDock\[data-surface="workspace"\] \.thebe-ai-mode-button>small\{display:none\}/,
  "default desktop dock must suppress secondary mode prose");
assert.match(dock,/#thebeAiDock\[data-surface="workspace"\] \.thebe-ai-quick button small\{display:none\}/,
  "default desktop dock must suppress quick-action helper prose");
assert.match(dock,/body\.thebe-ai-expanded #thebeAiDock\[data-surface="workspace"\] \.thebe-ai-mode-button>small,[\s\S]*?button small\{display:block\}/,
  "explicit expansion may reveal secondary command detail");
assert.match(dock,/#thebeAiDock\[data-surface="workspace"\] \.thebe-ai-orb-button\{[\s\S]*?width:68px!important[\s\S]*?height:68px!important/,
  "desktop voice affordance must stay compact rather than dominate the command surface");

assert.match(recovery,/20261015-workspace-dock-resize-v0518/,
  "workspace dock resize implementation must expose an auditable release marker");
assert.match(recovery,/thebe:workspace-dock:width:v1/,
  "workspace dock width must persist independently of the public dock width");
const {runInNewContext}=await import("node:vm");
const runtime={};
runInNewContext(recovery,{window:runtime});
const bounds=runtime.ThebeDockRecoveryGeometry.workspaceWidthBounds;
for(const [width,sidebar] of [[1024,208],[1200,208],[1280,208],[1440,224],[1920,236]]){
  const row=bounds(width);
  assert.ok(width-sidebar-32-row.max>=420,`desktop Dock leaves a central lane at ${width}px`);
  assert.ok(row.defaultWidth>=row.min&&row.defaultWidth<=row.max);
}
assert.equal(bounds(390).max,0,"mobile retains the existing dedicated Dock surface");
assert.match(recovery,/thebe-workspace-dock-resize-handle/,
  "workspace dock must expose a dedicated desktop resize handle");
assert.match(recovery,/drag\.startWidth-\(event\.clientX-drag\.startX\)/,
  "right-anchored dock must grow when its left resize edge is dragged left");
assert.match(recovery,/ArrowLeft[\s\S]*?current\+16[\s\S]*?ArrowRight[\s\S]*?current-16/,
  "workspace dock resizing must remain keyboard accessible");
assert.match(recovery,/const cssWidth=`\$\{clamped\}px`;[\s\S]*?getPropertyValue\("--thebe-spatial-width"\)!==cssWidth[\s\S]*?setProperty\("--thebe-spatial-width",cssWidth\)/,
  "resized dock width must flow through a guarded spatial rail update so reserved workspace space tracks it without mutation churn");
assert.match(recovery,/Emergency geometry intentionally ignores user sizing/,
  "stylesheet recovery must remain deterministic instead of inheriting user resize state");

assert.match(workspace,/V233 adversarial alignment closure/);
assert.match(workspace,/\.simplified-hub :is\(\.outcome-card,\.people-outcome-card,\.hub-card\)\{[\s\S]*?display:flex!important[\s\S]*?flex-direction:column!important/,
  "action cards must align their content and CTAs consistently");
assert.match(workspace,/body\.thebe-ai-dock-open #mainContent \.global-search\{[\s\S]*?min-width:min\(30vw,360px\)!important/,
  "top search must shrink inside the dock-safe workspace lane");
assert.doesNotMatch(workspace,/V233 adversarial alignment closure[\s\S]*?\.notice[^}]*display\s*:\s*none/i,
  "V233 must not hide workspace notices or safety boundaries");
assert.doesNotMatch(dock,/V233 adversarial workspace density closure[\s\S]*?gradient\(/i,
  "V233 dock closure must preserve the flat command-surface language");

console.log("PASS: workspace dock keeps governed density, adds bounded persistent resizing, and preserves a dock-safe content rail.");