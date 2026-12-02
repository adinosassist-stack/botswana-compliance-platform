import assert from "node:assert/strict";
import test from "node:test";
import origin from "../cloudflare/staging/manager-staging-access-probe.mjs";

test("the Access probe returns only a marked empty denial for every request", async () => {
  for (const path of ["/", "/auth", "/api/", "/manager-invite/", "/assets/", "/unknown"]) {
    for (const method of ["GET", "HEAD", "POST", "OPTIONS"]) {
      const response = origin.fetch(new Request(
        new URL(path, "https://manager-staging.thebedesk-test.win"), { method },
      ));
      assert.equal(response.status, 404);
      assert.equal(response.headers.get("X-Thebe-Manager-Staging-Probe"), "inert-origin");
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      assert.equal(response.headers.get("Location"), null);
      assert.equal(await response.text(), "");
    }
  }
});
