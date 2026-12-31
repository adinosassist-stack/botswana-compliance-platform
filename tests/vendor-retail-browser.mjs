import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { handleVendorRetailRequest } from "../cloudflare/src/vendor-retail-http.js";
import { recordVendorEvent, readVendorDay } from "../server/vendor-retail-store.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES
  ? join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES, "playwright") : "playwright-core");
const executablePath = [process.env.CHROMIUM_EXECUTABLE_PATH, "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable", "/usr/bin/chromium"].find(path=>path && existsSync(path));
const schema = readFileSync(new URL("../db/drafts/vendor-retail-phase0.sql", import.meta.url), "utf8");
const origin = "http://localhost";
const html = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="stylesheet" href="/assets/vendor-retail-panel.css">
  <nav class="nav"><button data-view="dashboard">Today</button></nav>
  <main><section id="dashboard" class="active">Today</section></main>
  <script type="module" src="/js/vendor-retail-bootstrap.mjs"></script>`;
const assets = new Map([
  ["/js/vendor-retail-bootstrap.mjs", "application/javascript"],
  ["/js/vendor-retail-panel.mjs", "application/javascript"],
  ["/js/vendor-offline-queue.mjs", "application/javascript"],
  ["/assets/vendor-retail-panel.css", "text/css"],
]);
const scope = { tenantId: "tenant-a", actorId: "owner-a", role: "owner", locationId: "market" };
const auth = { tenant_id: scope.tenantId, user_id: scope.actorId, role: scope.role };

function database() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE memberships(tenant_id TEXT,user_id TEXT,role TEXT,status TEXT);
    CREATE TABLE operating_locations(tenant_id TEXT,id TEXT,active INTEGER,name TEXT);
    CREATE TABLE finance_customers(tenant_id TEXT,id TEXT,status TEXT);
    CREATE TABLE finance_invoices(tenant_id TEXT,id TEXT,customer_id TEXT,total_minor INTEGER,currency TEXT,status TEXT);
    CREATE TABLE subscriptions(tenant_id TEXT PRIMARY KEY,plan TEXT,status TEXT,trial_ends_at TEXT,current_period_ends_at TEXT);
    INSERT INTO subscriptions VALUES('tenant-a','protect','trialing',datetime('now','+14 days'),NULL);
    INSERT INTO memberships VALUES('tenant-a','owner-a','owner','active');
    INSERT INTO operating_locations VALUES('tenant-a','market',1,'Market'),('tenant-a','second',1,'Second');
  `);
  sql.exec(schema);
  return { sql, db: {
    prepare(statement) {
      return { bind(...args) {
        return { first: async()=>sql.prepare(statement).get(...args),
          all: async()=>({results: sql.prepare(statement).all(...args)}),
          run: ()=>sql.prepare(statement).run(...args) };
      }};
    },
    async batch(statements) {
      sql.exec("BEGIN");
      try {
        const results = statements.map(stmt=>{stmt.run();return {success:true};});
        sql.exec("COMMIT");
        return results;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  }};
}

async function qualify(browser, mobile) {
  const { sql, db } = database();
  const context = await browser.newContext(mobile
    ? { viewport:{width:393,height:852}, isMobile:true, hasTouch:true }
    : { viewport:{width:1366,height:900} });
  try {
    let id = 0;
    const seed = request => recordVendorEvent({db,scope,request,newId:()=>String(++id)});
    await seed({kind:"product",requestKey:"create-product-00001",sku:"tomato",name:"Tomato",unit:"each",unitPriceMinor:200});
    await seed({kind:"receive",requestKey:"receive-stock-00001",sku:"tomato",quantityMilli:3000,costMinor:300,method:"cash"});
    await seed({kind:"price",requestKey:"set-reorder-point-01",sku:"tomato",unitPriceMinor:200,reorderMilli:1000,reason:"Fixture"});
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error=>errors.push(error.message));
    await page.addInitScript(() => {
      window.currentUser = {id:"owner-a",tenantId:"tenant-a",role:"owner"};
      window.showView = id=>{document.querySelectorAll("main section.view").forEach(node=>node.hidden=node.id!==id); return true;};
      window.apiJson = async (path, opts={})=>{
        const headers = new Headers(opts.headers);
        if (opts.body) headers.set("x-csrf-token", "fixture-csrf");
        const response = await fetch(path, {...opts,headers});
        const body = await response.json();
        if (!response.ok) throw Error(body.error);
        return body;
      };
    });
    await page.route("**/*", async route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/") return route.fulfill({contentType:"text/html",body:html});
      if (assets.has(url.pathname)) return route.fulfill({
        contentType:assets.get(url.pathname),body:readFileSync("public"+url.pathname),
      });
      if (!url.pathname.startsWith("/api/vendor/")) return route.fulfill({status:404,body:""});
      const body = req.postData() ?? undefined;
      const request = new Request(req.url(), {method:req.method(),headers:req.headers(),...(body?{body}:{})});
      const response = await handleVendorRetailRequest({
        request, auth, env:{DB:db,THEBE_VENDOR_MODE_ENABLED:"true"},
        readJson: input=>input.json(),
        mutationAllowed: input=>input.headers.get("x-csrf-token")==="fixture-csrf",
      });
      return route.fulfill({status:response.status,contentType:"application/json",body:await response.text()});
    });
    await page.goto(origin);
    await page.getByRole("button",{name:"Vendor",exact:true}).click();
    await page.getByRole("heading",{name:"Vendor",exact:true}).waitFor();
    const watch=page.getByRole("region",{name:"Naledi low-stock watch"});
    await watch.getByRole("button",{name:"Watch low stock here"}).click();
    const sale=page.locator("form").filter({has:page.getByRole("heading",{name:"Quick sale",exact:true})});
    await sale.getByLabel("Quantity",{exact:true}).fill("3");
    await sale.getByRole("button",{name:"Add to basket"}).click();
    await sale.getByRole("button",{name:"Save",exact:true}).click();
    await watch.getByText("Newly low: Tomato",{exact:true}).waitFor();
    await watch.getByRole("button",{name:"Check stock now"}).click();
    await watch.getByText("Newly low: Tomato",{exact:true}).waitFor();
    assert.equal(await watch.getByText("Newly low: Tomato",{exact:true}).count(),1);
    const day=await readVendorDay({db,scope});
    assert.equal(day.products[0].availableMilli,0);
    assert.equal(day.totals.salesMinor,600);
    await page.getByRole("button",{name:"View receipt"}).click();
    await page.getByRole("dialog").getByText(/Sale record; not a tax invoice/).waitFor();
    await page.getByRole("dialog").getByRole("button",{name:"Close"}).click();
    await page.getByLabel("Location",{exact:true}).selectOption("second");
    await watch.getByRole("button",{name:"Watch low stock here"}).waitFor();
    assert.equal(await watch.getByText("Newly low: Tomato",{exact:true}).count(),0);
    const denied=await page.evaluate(async()=> (await fetch("/api/vendor/locations",{
      headers:{"x-vendor-tenant":"another-tenant","x-vendor-actor":"owner-a"},
    })).status);
    assert.equal(denied,409);
    sql.exec("UPDATE subscriptions SET trial_ends_at=datetime('now','-1 day') WHERE tenant_id='tenant-a'");
    await page.getByLabel("Location",{exact:true}).selectOption("market");
    await page.getByText(/Your trial or subscription has ended/).waitFor();
    assert.equal(await page.getByRole("heading",{name:"Quick sale",exact:true}).count(),0);
    await page.getByRole("button",{name:"View receipt"}).click();
    await page.getByRole("dialog").getByText(/Sale record; not a tax invoice/).waitFor();
    await page.getByRole("dialog").getByRole("button",{name:"Close"}).click();
    sql.exec("UPDATE subscriptions SET status='active',current_period_ends_at=datetime('now','+30 days') WHERE tenant_id='tenant-a'");
    await page.getByRole("button",{name:"Refresh access after renewal"}).click();
    await page.getByRole("heading",{name:"Quick sale",exact:true}).waitFor();
    assert.deepEqual(errors,[]);
  } finally {
    await context.close();
    sql.close();
  }
}

const browser = await chromium.launch({headless:true,executablePath,args:["--no-sandbox","--disable-dev-shm-usage"]});
try {
  await qualify(browser,false);
  await qualify(browser,true);
  console.log("Vendor browser acceptance passed on desktop and Android emulation");
} finally {
  await browser.close();
}
