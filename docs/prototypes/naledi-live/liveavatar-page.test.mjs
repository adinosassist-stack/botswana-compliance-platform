import assert from "node:assert/strict";
import { test } from "node:test";
import { renderNalediStagingPage } from "./liveavatar-page.mjs";

test("the private page escrows CSRF data and loads only a first-party script", async () => {
  const page = renderNalediStagingPage('1234567890123456"><script>');
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("Cache-Control"), "private, no-store");
  assert.match(page.headers.get("Content-Security-Policy"), /script-src 'self'/);
  assert.match(html, /&#34;&#62;&#60;script&#62;/);
  assert.match(html, /src="\/naledi\/assets\/naledi-client\.js"/);
  assert.doesNotMatch(html, /"><script>/);
  assert.equal(renderNalediStagingPage("").status, 404);
});
