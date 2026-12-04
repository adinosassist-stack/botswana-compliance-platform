import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { firstNavigationResponse } from '../scripts/manager_private_ingress_chromium.mjs';

const require = createRequire(process.env.MANAGER_BROWSER_ENGINE_ROOT + '/package.json');
const { chromium } = require('playwright');

test('Chromium captures the original document response and never follows its redirect', async () => {
  const visits = [];
  const server = createServer((request, response) => {
    visits.push(request.url);
    if (request.url === '/probe') {
      response.writeHead(302, {
        Location: '/login?synthetic=private',
        'CF-Ray': 'a64c9eb0cda85c61-CGK',
        'Set-Cookie': 'fixture=private',
      });
    } else {
      response.writeHead(403);
    }
    response.end();
  });
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    const launchOptions = { executablePath: process.env.MANAGER_TEST_CHROMIUM_EXECUTABLE };
    const redirect = await firstNavigationResponse(chromium, origin + '/probe', launchOptions);
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.Location, '/login?synthetic=private');
    assert.equal(redirect.headers['CF-Ray'], 'a64c9eb0cda85c61-CGK');
    assert.deepEqual(Object.keys(redirect.headers).sort(), ['CF-Ray', 'Location']);
    const forbidden = await firstNavigationResponse(chromium, origin + '/forbidden', launchOptions);
    assert.equal(forbidden.status, 403);
    assert.deepEqual(visits, ['/probe', '/forbidden']);
  } finally {
    server.close();
  }
});
