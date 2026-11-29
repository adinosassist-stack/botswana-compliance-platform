import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const config=readFileSync(new URL("../cloudflare/wrangler.toml",import.meta.url),"utf8");
const smoke=readFileSync(new URL("../scripts/general-ai-staging-preflight.mjs",import.meta.url),"utf8");
test("production profile preserves approved capped general AI and research",()=>{
  assert.match(config,/THEBE_GENERAL_AI_ENABLED\s*=\s*"true"/);
  assert.match(config,/THEBE_GENERAL_AI_RESEARCH_ENABLED\s*=\s*"true"/);
});
test("staging smoke test requires opt-in and excludes production origin",()=>{
  assert.match(smoke,/I_ACKNOWLEDGE_PROVIDER_COSTS/);
  assert.match(smoke,/dedicated_staging_origin_required/);
  assert.match(smoke,/staging_auth_required/);
  assert.match(smoke,/researchPerformed/);
});

test("staging hostname allowlist matches only approved staging subdomains",()=>{
  const source=smoke.match(/!\/\^(.*?)\$\/i\.test\(url\.hostname\)/);
  assert.ok(source,"hostname guard must be explicit");
  const re=new RegExp("^"+source[1]+"$","i");
  assert.equal(re.test("ai-staging.thebedesk.com"),true);
  assert.equal(re.test("billing-staging.thebedesk.com"),true);
  assert.equal(re.test("thebedesk.com"),false);
  assert.equal(re.test("ai-staging.thebedesk.com.evil.example"),false);
  assert.equal(re.test("production.thebedesk.com"),false);
});

test("staging preflight syntax and hostname guard remain stable",()=>{
  // The allowlist is deliberately narrow: no production, localhost, or suffix tricks.
  assert.match(smoke,/url\.protocol!=="https:"/);
  assert.match(smoke,/url\.pathname!=="\/"/);
  assert.match(smoke,/redirect:"error"/);
  assert.match(smoke,/unauthenticated_boundary_failed/);
  assert.match(smoke,/invalid_research_citation/);
});
