import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import test from "node:test";
import { createEmployeeBrowserStaging } from "../cloudflare/src/employee-browser-staging.js";

const origin = "https://employee-staging.thebedesk.com";
const issuer = "https://employee-qa.cloudflareaccess.com";
const audience = "synthetic-employee-stage";
const email = "tester@example.test";

test("Employee browser staging gates assets and APIs with an exact Access identity and origin", async t => {
  const { publicKey, privateKey } = await webcrypto.subtle.generateKey({
    name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256",
  }, true, ["sign", "verify"]);
  const key = await webcrypto.subtle.exportKey("jwk", publicKey);
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, issuer + "/cdn-cgi/access/certs");
    return Response.json({ keys: [{ ...key, kid: "local-test" }] });
  });
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  async function jwt(overrides = {}) {
    const header = encode({ alg: "RS256", kid: "local-test" });
    const claims = encode({ iss: issuer, aud: audience, email, exp: Math.floor(Date.now() / 1000) + 60, ...overrides });
    const data = header + "." + claims;
    const signature = await webcrypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(data));
    return data + "." + Buffer.from(signature).toString("base64url");
  }

  const assets = [];
  const requests = [];
  const env = {
    APP_ENV: "staging", STAFF_BROWSER_QA_ENABLED: "true", STAFF_BROWSER_ACCESS_EMAIL_SHA256: createHash("sha256").update(email).digest("hex"),
    STAFF_BROWSER_ACCESS_TEAM_ORIGIN: issuer, STAFF_BROWSER_ACCESS_AUD: audience,
    ASSETS: { fetch: async request => { assets.push(new URL(request.url).pathname); return new Response("test asset"); } },
  };
  const run = (path, options, optionsEnv = env, allowOwnerDaily) => createEmployeeBrowserStaging(
    new Request(origin + path, options), optionsEnv,
    async request => { requests.push(request); return new Response("internal"); }, allowOwnerDaily,
  );
  for (const path of ["/", "/js/employee-daily-reporting.mjs", "/public/employee/cash/daily"]) {
    assert.equal((await run(path)).status, 404);
  }
  for (const claims of [{ email: "other@example.test" }, { aud: "different-audience" }, { exp: 1 }]) {
    assert.equal((await run("/", { headers: { "cf-access-jwt-assertion": await jwt(claims) } })).status, 404);
  }
  assert.deepEqual(assets, []);
  assert.deepEqual(requests, []);

  const access = { "cf-access-jwt-assertion": await jwt() };
  assert.equal((await run("/", { headers: access }, { ...env, STAFF_BROWSER_QA_ENABLED: "false" })).status, 404);
  const page = await run("/", { headers: access });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(assets, ["/staging/employee-reporting.html"]);
  assert.equal((await run("/unlisted.js", { headers: access })).status, 404);
  const path = "/public/employee/cash/daily";
  assert.equal((await run(path, { method: "POST", headers: { ...access, origin: "https://other.example.test" }, body: "{}" })).status, 404);
  assert.equal((await run("/api/auth/login", {
    method: "POST", headers: { ...access, origin }, body: JSON.stringify({ email: "real@invalid.test" }),
  })).status, 404);
  assert.equal(requests.length, 0);
  const saved = await run(path, {
    method: "POST", body: "{}",
    headers: { ...access, origin, cookie: "CF_Authorization=ignored; __Host-thebe_staff_session=synthetic", "x-staff-csrf": "test" },
  });
  assert.equal(saved.status, 200);
  const [forwarded] = requests;
  assert.equal(forwarded.url, "https://employee-cash-staging.internal" + path);
  assert.equal(forwarded.headers.get("cookie"), "__Host-thebe_staff_session=synthetic");
  assert.equal(forwarded.headers.get("x-staff-csrf"), "test");
  assert.equal(forwarded.headers.get("cf-access-jwt-assertion"), null);

  const attention = "/api/ai/operator/attention";
  const allowOwnerDaily = (method, path) => method === "GET" && path === attention;
  assert.equal((await run("/js/owner-proactive-attention.mjs")).status, 404);
  assert.equal((await run("/js/owner-proactive-attention.mjs", { headers: access })).status, 200);
  assert.equal((await run(attention, { headers: access })).status, 404);
  assert.equal((await run(attention + "/unexpected", { headers: access }, env, allowOwnerDaily)).status, 404);
  assert.equal((await run(attention, { headers: access }, env, allowOwnerDaily)).status, 200);
  assert.equal(requests.at(-1).url, "https://employee-cash-staging.internal" + attention);
});

test("protected Employee staging uses one reviewed pin per browser Worker without changing release gates", async () => {
  const { readFile } = await import("node:fs/promises");
  const workflow = await readFile(new URL("../.github/workflows/employee-cash-private-staging-deploy.yml", import.meta.url), "utf8");
  const job = workflow.slice(workflow.indexOf("  deploy-private:"));
  for (const name of ["REVIEWED_BROWSER_APPLICATION_VERSION", "REVIEWED_BROWSER_RUNNER_VERSION"]) {
    const declaration = job.match(new RegExp("^      " + name + ": '([a-f0-9-]{36})'$", "m"));
    assert.ok(declaration, name + " must remain a literal reviewed version");
    assert.equal(job.split(declaration[1]).length - 1, 1, "pin has one declaration");
    assert.equal(job.split("process.env." + name).length - 1, 2, "preflight and post-deploy share pin");
  }
  assert.ok(job.includes("environment: employee-self-service-staging-protected"));
  assert.ok(job.includes("inputs.expected_main_sha == github.sha"));
  assert.ok(job.includes("github.run_attempt == '1'"));
  assert.ok(job.includes("assert.deepEqual(deployments.deployments[0]?.versions, [{ version_id: version, percentage: 100 }])"));
  assert.ok(job.includes("assert.equal(exposure.previews_enabled, false)"));
});


test("Employee browser staging requires an explicit role before routing credentials", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../cloudflare/staging/employee-browser/employee-reporting.html", import.meta.url), "utf8");
  const script = await readFile(new URL("../cloudflare/staging/employee-browser/employee-browser-staging.mjs", import.meta.url), "utf8");
  assert.match(html, /<select name="role" required>/);
  assert.match(html, /<option value="" selected disabled>Choose assigned role<\/option>/);
  assert.match(html, /<option value="owner">Owner<\/option>/);
  assert.match(html, /<option value="employee">Employee<\/option>/);
  assert.match(script, /if \(mode !== "owner" && mode !== "employee"\)/);
  assert.match(script, /const base = mode === "owner" \? "\/api\/auth" : "\/public\/employee"/);
  assert.ok(script.indexOf('if (mode !== "owner"') < script.indexOf('const base = mode === "owner"'));
});
