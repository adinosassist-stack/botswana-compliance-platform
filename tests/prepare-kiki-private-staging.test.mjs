import assert from "node:assert/strict";
import test from "node:test";
import { PATHS, SOURCE, verifyDispatch } from "../scripts/prepare-kiki-private-staging.mjs";

test("rejects wrong dispatch, stale approval and wrong checkout", () => {
  const sha = "a".repeat(40);
  assert.doesNotThrow(() => verifyDispatch({expectedMain:sha,githubSha:sha,checkedOut:sha}));
  assert.throws(() => verifyDispatch({expectedMain:"b".repeat(40),githubSha:sha,checkedOut:sha}), /Stale/);
  assert.throws(() => verifyDispatch({expectedMain:sha,githubSha:sha,checkedOut:"b".repeat(40)}), /Checkout/);
  assert.throws(() => verifyDispatch({expectedMain:"main",githubSha:sha,checkedOut:sha}), /Invalid/);
});
test("pins are immutable and confined to four review paths", () => {
  for (const value of Object.values(SOURCE)) assert.match(value, /^[a-f0-9]{40}$/);
  assert.deepEqual(PATHS, [
    "cloudflare/src/general-ai-model-provider.js",
    "cloudflare/src/owner-proactive-attention.js",
    "tests/general-ai-model-provider.test.mjs",
    "tests/owner-proactive-intelligence.test.mjs"
  ]);
});
