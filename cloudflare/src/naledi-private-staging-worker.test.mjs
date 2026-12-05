import assert from "node:assert/strict";
import { test } from "node:test";
import worker, { NalediSandboxSession } from "./naledi-private-staging-worker.js";

const origin = "https://naledi-staging.thebedesk.com";
const route = origin + "/api/naledi/session";
const staging = {
  APP_ENV: "naledi-private-staging",
  NALEDI_SANDBOX_ENABLED: "true",
  NALEDI_PRIVATE_ORIGIN: origin,
  NALEDI_ACCESS_TEAM_ORIGIN: "https://example.cloudflareaccess.com",
  NALEDI_ACCESS_AUD: "synthetic-audience",
  get NALEDI_SESSIONS() { assert.fail("request reached the private binding"); },
};
const post = url => new Request(url, { method: "POST" });

test("disabled and production environments expose no Naledi route", async () => {
  for (const env of [{}, { APP_ENV: "production", NALEDI_SANDBOX_ENABLED: "true" }]) {
    assert.equal((await worker.fetch(post(route), env)).status, 404);
    assert.equal((await new NalediSandboxSession({}, env).fetch(post(route))).status, 404);
  }
});

test("the standalone gateway rejects other paths and missing signed Access credentials", async () => {
  assert.equal((await worker.fetch(post(origin + "/"), staging)).status, 404);
  assert.equal((await worker.fetch(post(route), staging)).status, 404);
});

test("the private object refuses unconfigured synthetic authentication", async () => {
  assert.equal((await new NalediSandboxSession({}, staging).fetch(post(route))).status, 404);
});
