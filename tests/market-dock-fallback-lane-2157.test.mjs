import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../public/js/thebe-dock-recovery-geometry-v269.js", import.meta.url), "utf8");

// Isolate the actual public recovery entry point from browser rendering and
// observe the style ownership contract, rather than the source's spelling.
function recoveryFixture() {
  function element() {
    const styles = new Map(), children = [], classes = new Set();
    return {
      dataset: {}, hidden: false,
      style: {
        getPropertyValue: key => styles.get(key)?.value ?? "",
        getPropertyPriority: key => styles.get(key)?.priority ?? "",
        setProperty: (key, value, priority = "") => styles.set(key, {value: String(value), priority}),
        removeProperty: key => styles.delete(key)
      },
      styleEntries: () => [...styles.entries()].sort(([a], [b]) => a.localeCompare(b)),
      classList: {contains: key => classes.has(key), add: key => classes.add(key), remove: key => classes.delete(key)},
      appendChild: child => children.push(child),
      querySelector: selector => children.find(child => `.${child.className}` === selector) ?? null,
      childById: id => children.find(child => child.id === id) ?? null,
      setAttribute() {}, addEventListener() {},
      getBoundingClientRect: () => ({width: 550, height: 500, left: 16, top: 88})
    };
  }
  const dock = element(), market = element(), workspace = element(), body = element(), head = element();
  dock.dataset.surface = "public";
  dock.dataset.expanded = "false";
  let healthy = false;
  const document = {
    readyState: "loading", addEventListener() {}, body, head, documentElement: {clientWidth: 1440},
    getElementById: id => id === "thebeAiDock" ? dock : id === "marketingGate" ? market : head.childById(id),
    querySelector: selector => selector === "#appShell main" ? workspace : null,
    createElement: () => element()
  };
  const context = vm.createContext({document, innerWidth: 1440, innerHeight: 960,
    getComputedStyle: () => ({getPropertyValue: key => key === "--thebe-spatial-dock" && healthy ? "1" : ""})});
  vm.runInContext(source, context);
  return {dock, market, workspace, body, recovery: context.ThebeDockRecoveryGeometry,
    setStylesheetHealthy: value => { healthy = value; }};
}

test("public Market dock fallback never injects a false reserved right rail", () => {
  const {dock, market, workspace, recovery} = recoveryFixture();
  market.style.setProperty("padding-right", "13px", "important");
  workspace.style.setProperty("margin-right", "7px");
  workspace.style.setProperty("padding-right", "9px");
  const marketBefore = market.styleEntries(), workspaceBefore = workspace.styleEntries();
  assert.equal(recovery.repair(), true);
  assert.deepEqual(market.styleEntries(), marketBefore, "Market must not acquire a fallback rail");
  assert.deepEqual(workspace.styleEntries(), workspaceBefore, "hidden workspace must not reserve a rail");

  dock.dataset.surface = "workspace";
  assert.equal(recovery.repair(), true);
  assert.equal(workspace.style.getPropertyValue("margin-right"), "calc(272px + 32px)");
  assert.equal(workspace.style.getPropertyValue("padding-right"), "20px");
  assert.deepEqual(market.styleEntries(), marketBefore, "workspace recovery must not alter Market");

  dock.dataset.surface = "public";
  assert.equal(recovery.repair(), true);
  assert.deepEqual(market.styleEntries(), marketBefore);
  assert.deepEqual(workspace.styleEntries(), workspaceBefore, "switching to Market restores prior workspace styles");
});

test("workspace still reserves space in emergency desktop fallback", () => {
  const reserve = source.split("function reserveDesktopLane(dock,dockWidth){")[1]?.split("function releaseDesktopLane()")[0];
  assert.ok(reserve);
  assert.match(reserve, /setOwned\(workspaceMain,/);
  assert.match(reserve, /"margin-right":\x60calc\(\$\{dockWidth\}px \+ 32px\)\x60/);
  assert.match(source, /if\(width>=1024\)reserveDesktopLane\(dock,widthFor\(width,expanded\)\)/);
  assert.match(source, /else releaseDesktopLane\(\)/);
});

test("resize separator exposes current bounds and supports accessible controls", () => {
  assert.match(source, /handle\.setAttribute\("role","separator"\)/);
  assert.match(source, /handle\.setAttribute\("aria-valuemin",String\(bounds\.min\)\)/);
  assert.match(source, /handle\.setAttribute\("aria-valuemax",String\(bounds\.max\)\)/);
  assert.match(source, /handle\.setAttribute\("aria-valuenow",String\(clamped\)\)/);
  assert.match(source, /handle\.addEventListener\("keydown"/);
});

test("pointer cancellation and capture loss release resizing state", () => {
  assert.match(source, /handle\.addEventListener\("pointercancel",stopDrag\)/);
  assert.match(source, /handle\.addEventListener\("lostpointercapture",stopDrag\)/);
  assert.match(source, /global\.document\?\.body\?\.classList\?\.remove\("thebe-workspace-dock-resizing"\)/);
  assert.match(source, /handle\.releasePointerCapture\?\.\(pointerId\)/);
});

test("saved floating workspace dock is clamped when the viewport changes", () => {
  const repair = source.split("function repair(){")[1]?.split("function schedule()")[0];
  assert.ok(repair);
  assert.match(repair, /if\(dock\.dataset\.workspaceFloating==="true"\)/);
  assert.match(repair, /if\(saved\)setDockPosition\(dock,saved\)/);
});

test("temporary CSS recovery exits after the primary dock stylesheet is healthy", () => {
  const {dock, market, workspace, body, recovery, setStylesheetHealthy} = recoveryFixture();
  dock.dataset.surface = "workspace";
  market.style.setProperty("padding-right", "13px", "important");
  workspace.style.setProperty("margin-right", "7px");
  workspace.style.setProperty("padding-right", "9px");
  const marketBefore = market.styleEntries(), workspaceBefore = workspace.styleEntries();
  assert.equal(recovery.repair(), true);
  assert.equal(dock.dataset.cssRecovery, "1");
  assert.equal(dock.dataset.geometryRecovery, recovery.release);
  assert.equal(dock.style.getPropertyValue("width"), "272px");
  assert.equal(workspace.style.getPropertyValue("margin-right"), "calc(272px + 32px)");

  // A different layer clearing the flag is not proof of stylesheet health.
  delete dock.dataset.cssRecovery;
  assert.equal(recovery.repair(), true);
  assert.equal(dock.dataset.cssRecovery, "1");
  setStylesheetHealthy(true);
  assert.equal(recovery.repair(), false);
  assert.equal(dock.dataset.cssRecovery, undefined);
  assert.equal(dock.dataset.geometryRecovery, undefined);
  assert.equal(dock.style.getPropertyValue("width"), "");
  assert.equal(dock.style.getPropertyPriority("width"), "");
  assert.deepEqual(workspace.styleEntries(), workspaceBefore);
  assert.deepEqual(market.styleEntries(), marketBefore);
  assert.ok(Number.parseFloat(body.style.getPropertyValue("--thebe-spatial-width")) > 0, "healthy workspace sizing remains active");
  assert.equal(recovery.repair(), false, "repeated healthy repairs do not reactivate fallback");
  assert.equal(dock.dataset.cssRecovery, undefined);
  setStylesheetHealthy(false);
  assert.equal(recovery.repair(), true, "a subsequent stylesheet failure must recover again");
  assert.equal(dock.dataset.cssRecovery, "1");
  assert.equal(dock.style.getPropertyValue("width"), "272px");
});

test("mobile emergency geometry has distinct collapsed and expanded states", () => {
  const geometry = source.split("function geometryFor(viewport,expanded=false){")[1]?.split("function workspaceWidthBounds")[0];
  assert.ok(geometry);
  assert.match(geometry, /if\(width<1024\)/);
  assert.match(geometry, /if\(!expanded\)/);
  assert.match(geometry, /env\(safe-area-inset-bottom\)/);
  assert.match(geometry, /"max-height":"calc\(100dvh - 112px - env\(safe-area-inset-bottom\)\)"/);
});
