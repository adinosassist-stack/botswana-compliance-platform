import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const responseHeaders = new Map([
  ['location', 'Location'],
  ['cf-ray', 'CF-Ray'],
  ['cf-mitigated', 'cf-mitigated'],
  ['server', 'Server'],
  ['x-thebe-manager-staging-probe', 'X-Thebe-Manager-Staging-Probe'],
]);

export async function firstNavigationResponse(chromium, url, launchOptions = {}) {
  const browser = await chromium.launch({ timeout: 8000, ...launchOptions });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    const session = await context.newCDPSession(page);
    let interception;
    session.once('Fetch.requestPaused', event => {
      // Stop the document response before Chromium follows any Location or renders a body.
      interception = session.send('Fetch.failRequest', {
        requestId: event.requestId,
        errorReason: 'Aborted',
      }).then(() => event, () => null);
    });
    await session.send('Fetch.enable', {
      patterns: [{ resourceType: 'Document', requestStage: 'Response' }],
    });
    // The intentional CDP abort rejects goto. Only a captured response is evidence.
    await page.goto(url, { timeout: 8000 }).catch(() => {});
    const response = await interception;
    if (response?.request.url !== url || !Number.isInteger(response.responseStatusCode)) {
      throw new Error('No Chromium navigation response');
    }
    const headers = Object.create(null);
    for (const { name, value } of response.responseHeaders ?? []) {
      const canonical = responseHeaders.get(name.toLowerCase());
      if (canonical) {
        if (Object.hasOwn(headers, canonical)) {
          throw new Error('Ambiguous Chromium navigation response');
        }
        headers[canonical] = value;
      }
    }
    return { status: response.responseStatusCode, headers };
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const require = createRequire(process.env.MANAGER_BROWSER_ENGINE_ROOT + '/package.json');
    const { chromium } = require('playwright');
    const evidence = await firstNavigationResponse(chromium, process.argv[2]);
    process.stdout.write(JSON.stringify(evidence));
  } catch {
    // Chromium and Playwright errors may contain full URLs and response values.
    process.exitCode = 1;
  }
}
