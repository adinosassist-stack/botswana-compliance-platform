import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";
import { mountNalediSandbox } from "./liveavatar-controls.mjs";

function control() {
  return Object.assign(new EventTarget(), { disabled: false, checked: false });
}

test("consent gates token requests, and ending uses the same protected endpoint", async () => {
  const startButton = control();
  const stopButton = control();
  const consent = control();
  const status = { textContent: "" };
  const requests = [];
  const grant = { sessionToken: "ephemeral" };
  mountNalediSandbox({
    sdk: {}, csrfToken: "synthetic-csrf-token", startButton, stopButton, consent, status,
    fetchImpl: async (url, options) => {
      requests.push({ url, ...options });
      return Response.json(options.method === "POST" ? grant : {});
    },
    play: async ({ grant: issued, stopSession }) => {
      assert.deepEqual(issued, grant);
      return { close: stopSession };
    },
  });
  assert.equal(startButton.disabled, true);
  startButton.dispatchEvent(new Event("click"));
  await setImmediate();
  assert.equal(requests.length, 0);
  consent.checked = true;
  consent.dispatchEvent(new Event("change"));
  startButton.dispatchEvent(new Event("click"));
  startButton.dispatchEvent(new Event("click"));
  await setImmediate();
  assert.equal(status.textContent, "Naledi sandbox connected");
  stopButton.dispatchEvent(new Event("click"));
  await setImmediate();
  assert.equal(status.textContent, "Naledi sandbox ended");
  assert.deepEqual(requests.map(r => r.method), ["POST", "DELETE"]);
  assert.ok(requests.every(r => r.url === "/api/naledi/session" &&
    r.credentials === "same-origin" && r.headers["X-CSRF-Token"] === "synthetic-csrf-token"));
  assert.equal(requests[0].headers["X-Naledi-Microphone-Consent"], "true");
});

test("failed teardown can be retried through the protected endpoint", async () => {
  const startButton = control();
  const stopButton = control();
  const consent = control();
  consent.checked = true;
  const status = { textContent: "" };
  let ended = 0;
  mountNalediSandbox({
    sdk: {}, csrfToken: "synthetic-csrf-token", startButton, stopButton, consent, status,
    fetchImpl: async (_url, { method }) => {
      if (method === "DELETE") ended++;
      return Response.json({});
    },
    play: async () => ({ close: async () => { throw new Error("temporary failure"); } }),
  });
  startButton.dispatchEvent(new Event("click"));
  await setImmediate();
  stopButton.dispatchEvent(new Event("click"));
  await setImmediate();
  assert.match(status.textContent, /retry/);
  stopButton.dispatchEvent(new Event("click"));
  await setImmediate();
  assert.equal(ended, 1);
  assert.equal(status.textContent, "Naledi sandbox ended");
});
