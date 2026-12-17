import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const entries = [
  ["public/js/owner-proactive-attention.mjs", "js/owner-proactive-attention.mjs"],
  ["public/assets/owner-command-centre.css", "assets/owner-command-centre.css"],
  ["cloudflare/staging/employee-browser/employee-reporting.html", "staging/employee-reporting.html"],
  ["cloudflare/staging/employee-browser/employee-browser-staging.mjs", "js/employee-browser-staging.mjs"],
  ["public/js/employee-daily-reporting.mjs", "js/employee-daily-reporting.mjs"],
  ["public/js/employee-daily-report-model.mjs", "js/employee-daily-report-model.mjs"],
  ["public/assets/employee-daily-reporting.css", "assets/employee-daily-reporting.css"],
  ["public/report/index.html", "report/index.html"],
  ["public/js/api-client.js", "js/api-client.js"],
  ["public/js/employee-reporting-portal.js", "js/employee-reporting-portal.js"],
  ["public/assets/employee-reporting-portal.css", "assets/employee-reporting-portal.css"],
  ["public/assets/delivery-reminder-notifications.css", "assets/delivery-reminder-notifications.css"],
  ["public/assets/thebe-desk-logo-symbol.png", "assets/thebe-desk-logo-symbol.png"],
  ["public/assets/thebe-desk-favicon-512.png", "assets/thebe-desk-favicon-512.png"],
];

const base = await readFile(join(root, "cloudflare/wrangler.employee-cash-authenticated-staging.toml"), "utf8");
assert.match(base, /^name = "bw-employee-self-service-staging"$/m);
assert.match(base, /^main = "src\/employee-cash-authenticated-staging-entry\.js"$/m);
assert.match(base, /^workers_dev = false$/m);
assert.match(base, /^preview_urls = false$/m);
assert.match(base, /^database_id = "adfa3871-5ecf-4672-8d2f-be9b142d5fc1"$/m);
assert.doesNotMatch(base, /^\s*(?:routes?\s*=|\[\[?\s*(?:assets|routes|services)\b)/m);
assert.doesNotMatch(base, /^STAFF_BROWSER_QA_ENABLED\s*=/m);

const directory = await mkdtemp(join(tmpdir(), "employee-browser-staging-"));
const manifest = {};
for (const [source, path] of entries) {
  const target = join(directory, "assets", path);
  await mkdir(dirname(target), { recursive: true });
  if (path === "report/index.html") {
    // Never let the shared browser client canonicalize a synthetic link to production.
    const html = await readFile(join(root, source), "utf8");
    assert.doesNotMatch(html, /name=["\']bw-runtime-mode/);
    assert.match(html, /<head>/);
    assert.match(html, /<script id="reporter-browser-recovery">[^\n]*<\/script>/);
    const staged = html.replace("<head>", '<head>\n<meta name="bw-runtime-mode" content="staging">')
      .replace(/<script id="reporter-browser-recovery">[^\n]*<\/script>/, "");
    await writeFile(target, staged);
  } else {
    await copyFile(join(root, source), target);
  }
  const bytes = await readFile(target);
  manifest[path] = createHash("sha256").update(bytes).digest("hex");
}

const entrypoint = resolve(root, "cloudflare/src/employee-cash-authenticated-staging-entry.js");
const config = base
  .replace(/^main = .*$/m, "main = " + JSON.stringify(entrypoint))
  .replace("[vars]\n", '[vars]\nSTAFF_BROWSER_QA_ENABLED = "false"\n')
  + '\n[assets]\ndirectory = "./assets"\nbinding = "ASSETS"\nrun_worker_first = true\nhtml_handling = "none"\nnot_found_handling = "none"\n';
await writeFile(join(directory, "wrangler.toml"), config);
await writeFile(join(directory, "asset-sha256.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(JSON.stringify({ directory, assetCount: entries.length }));
