import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {externalizeWorkspaceHeadStyles, injectOwnerCommandCentreAssets} from '../cloudflare/src/production-entry.js';
import {versionReleaseAssets} from '../cloudflare/src/asset-release-identity.js';

const require = createRequire(import.meta.url);
const {chromium} = require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES
  ? path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES, 'playwright') : 'playwright-core');
const executablePath = [process.env.CHROMIUM_EXECUTABLE_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find(file => file && fs.existsSync(file));

const authored = fs.readFileSync('public/index.html', 'utf8');
let fixture = versionReleaseAssets(injectOwnerCommandCentreAssets(externalizeWorkspaceHeadStyles(authored)),
  'a'.repeat(40), {includeWorkspaceFixes: true});
fixture = fixture.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  .replace('</head>', [
    'thebe-ai-dock.css', 'thebe-spatial-dock-v246.css', 'thebe-ai-immersive-v1.css',
  ].map(file => `<link rel="stylesheet" href="/assets/${file}">`).join('') + '</head>')
  .replace('</body>', '<script src="/js/workspace-readiness-v305.js"></script></body>');

const widths = [
  {viewport: 390, sidebar: null},
  {viewport: 768, sidebar: null},
  {viewport: 1024, sidebar: 66, dock: 380},
  {viewport: 1280, sidebar: 208, dock: 430},
  {viewport: 1440, sidebar: 224, dock: 620},
  {viewport: 1920, sidebar: 236, dock: 780},
  {viewport: 2327, sidebar: 236, dock: 430},
];
const views = ['dashboard', 'moneyhub', 'workhub', 'peopleops', 'protecthub', 'propertyintelligence', 'accounthub'];
const browser = await chromium.launch({headless: true, executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage']});

try {
  for (const {viewport, sidebar, dock} of widths) {
    const page = await browser.newPage({viewport: {width: viewport, height: 900}});
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'http://localhost') return route.abort();
      if (url.pathname === '/') return route.fulfill({body: fixture, contentType: 'text/html'});
      const file = 'public' + url.pathname;
      return fs.existsSync(file) && fs.statSync(file).isFile()
        ? route.fulfill({path: file}) : route.fulfill({status: 404, body: ''});
    });
    await page.goto('http://localhost/');
    await page.waitForFunction(() => [...document.styleSheets].some(sheet => sheet.href?.includes('workspace-visual-consistency-v319')));
    await page.evaluate(width => {
      document.getElementById('appShell').removeAttribute('style');
      document.getElementById('marketingGate')?.remove();
      document.getElementById('authGate')?.remove();
      document.getElementById('publicPassportGate')?.remove();
      if (!width) return;
      const panel = document.createElement('div');
      panel.id = 'thebeAiDock';
      panel.className = 'thebe-ai-dock';
      panel.dataset.surface = 'workspace';
      panel.dataset.workspaceResizable = 'true';
      document.body.append(panel);
    }, dock);
    assert.match(await page.locator('#appShell').evaluate(el => getComputedStyle(el).fontFamily), /^Inter,/);
    assert.equal(await page.locator('#ownerGreeting').textContent(), 'Today');

    for (const dockWidth of dock ? [0, dock] : [0]) {
      if (dock) await page.evaluate(width => {
        document.body.classList.toggle('thebe-ai-dock-open', Boolean(width));
        document.body.style.setProperty('--thebe-spatial-width', width + 'px');
        document.getElementById('thebeAiDock').hidden = !width;
      }, dockWidth);
      for (const view of views) {
        const layout = await page.evaluate(id => {
          const main = document.getElementById('mainContent');
          const active = document.getElementById(id);
          for (const el of main.querySelectorAll(':scope > .view')) el.classList.toggle('active', el === active);
          const rect = selector => document.querySelector(selector)?.getBoundingClientRect().toJSON();
          const nav = document.getElementById('workspaceSidebar');
          const bounds = active.getBoundingClientRect();
          return {
            shell: rect('#appShell'), main: rect('#mainContent'), header: rect('#mainContent > .top'),
            sidebar: rect('#workspaceSidebar'), toggle: rect('#workspaceSidebarToggle'),
            navList: rect('#nav'), dock: rect('#thebeAiDock'), view: bounds.toJSON(),
            navColor: getComputedStyle(nav).backgroundColor,
            navWeight: getComputedStyle(nav.querySelector('[data-view="propertyintelligence"]')).fontWeight,
            documentWidth: document.documentElement.scrollWidth,
            mainScroll: main.scrollWidth - main.clientWidth,
            todayGrid: id === 'dashboard' ? getComputedStyle(active.querySelector('.owner-today-grid')).display : null,
            trustCards: id === 'dashboard' ? [...active.querySelectorAll('.trust-metric')]
              .map(el => el.getBoundingClientRect().toJSON()).filter(box => box.width > 0) : [],
          };
        }, view);
        const label = `${view} / ${viewport}px / Dock ${dockWidth}px`;
        assert.ok(layout.documentWidth <= viewport + 1, `${label}: document overflow`);
        assert.ok(layout.mainScroll <= 1, `${label}: central workspace overflow`);
        assert.ok(layout.view.left >= layout.main.left - 1 && layout.view.right <= layout.main.right + 1,
          `${label}: workspace escapes its lane`);
        if (view === 'dashboard') assert.equal(layout.todayGrid, 'grid', `${label}: Today cards must have grid tracks`);
        assert.ok(layout.trustCards.every(card => card.right <= layout.view.right + 1), `${label}: trust card escapes dashboard`);
        if (sidebar) {
          assert.equal(layout.sidebar.width, sidebar, `${label}: reference sidebar width`);
          assert.equal(layout.navWeight, '400', `${label}: navigation uses regular weight`);
          assert.equal(layout.navColor, 'rgb(244, 247, 251)', `${label}: light workspace navigation`);
          assert.ok(Math.abs(layout.sidebar.right - layout.main.left) <= 1, `${label}: sidebar and content lanes overlap`);
          assert.ok(layout.toggle.top >= layout.navList.bottom && layout.toggle.bottom <= layout.sidebar.bottom,
            `${label}: collapse control must sit below the scrollable menu`);
          assert.ok(Math.abs(layout.header.left - layout.view.left) <= 1
            && Math.abs(layout.header.right - layout.view.right) <= 1, `${label}: header and body rails differ`);
          if (dockWidth) {
            assert.ok(Math.abs(layout.shell.right - (viewport - dockWidth - 32)) <= 1, `${label}: wrong Dock reservation`);
            assert.ok(layout.main.right <= viewport - dockWidth - 16, `${label}: content touches the Dock`);
          } else {
            assert.ok(layout.shell.right >= viewport - 1, `${label}: a closed Dock must give back its lane`);
          }
        } else {
          assert.equal(layout.toggle.width, 0, `${label}: desktop control must stay out of the mobile drawer`);
        }
      }
    }
    if (viewport === 1440) {
      await page.getByRole('button', {name: 'Collapse menu', exact: true}).click();
      assert.equal(await page.locator('#workspaceSidebar').evaluate(el => el.getBoundingClientRect().width), 66);
      assert.ok(await page.locator('#nav').getByRole('button', {name: 'Today', exact: true}).isVisible(),
        'The reference compact rail retains the Today icon and accessible name');
      await page.reload();
      assert.equal(await page.locator('#workspaceSidebarToggle').getAttribute('aria-expanded'), 'false');
    }
    await page.close();
  }
  console.log('Workspace reference layout passed at seven widths, with the Dock open and closed.');
} finally {
  await browser.close();
}
