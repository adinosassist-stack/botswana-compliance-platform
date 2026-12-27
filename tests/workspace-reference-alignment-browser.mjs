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
  {viewport: 320, sidebar: null},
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
      if (!width) {
        const launcher = document.createElement('div');
        launcher.id = 'thebeAiDockPill';
        launcher.dataset.surface = 'workspace';
        document.body.append(launcher);
        return;
      }
      const panel = document.createElement('div');
      panel.id = 'thebeAiDock';
      panel.className = 'thebe-ai-dock';
      panel.dataset.surface = 'workspace';
      panel.dataset.workspaceResizable = 'true';
      document.body.append(panel);
    }, dock);
    assert.match(await page.locator('#appShell').evaluate(el => getComputedStyle(el).fontFamily), /^Inter,/);
    assert.equal(await page.locator('#ownerGreeting').textContent(), 'Today');
    assert.equal((await page.locator('#nav button[data-view="automationhub"]').textContent()).trim(), 'Naledi');
    assert.equal((await page.locator('#mobileBar [data-mobile-view="automationhub"]').textContent()).trim(), '✦Naledi');

    const tabStyles = await page.evaluate(() => {
      const nav = document.getElementById('nav');
      const luminance = value => {
        const channels = value.match(/[\d.]+/g).slice(0, 3).map(channel => {
          const srgb = Number(channel) / 255;
          return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
        });
        return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
      };
      const contrast = (a,b) => {
        const values = [luminance(a),luminance(b)].sort((x,y)=>y-x);
        return (values[0]+0.05)/(values[1]+0.05);
      };
      return [...nav.querySelectorAll('button[data-view],summary,.nav-more-tools')].map(tab => {
        tab.style.setProperty('transition', 'none', 'important');
        const selected = tab.classList.contains('active');
        tab.classList.remove('active');
        const label = tab.querySelector('.nav-primary-icon + span') || tab;
        const sidebar = getComputedStyle(document.getElementById('workspaceSidebar')).backgroundColor;
        const normal = getComputedStyle(tab).backgroundColor;
        const resting = contrast(getComputedStyle(label).color, normal === 'rgba(0, 0, 0, 0)' ? sidebar : normal);
        tab.classList.add('active');
        const active = contrast(getComputedStyle(label).color,getComputedStyle(tab).backgroundColor);
        tab.classList.toggle('active',selected);
        return {name:tab.textContent.trim(),resting,active,fg:getComputedStyle(label).color,bg:getComputedStyle(tab).backgroundColor};
      });
    });
    assert.ok(tabStyles.length > 15);
    for (const tab of tabStyles) {
      assert.ok(tab.resting >= 4.5, `${viewport}px: ${tab.name} resting contrast ${tab.resting}`);
      assert.ok(tab.active >= 4.5, `${viewport}px: ${tab.name} selected contrast ${tab.active} (${tab.fg} on ${tab.bg})`);
    }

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
            navList: rect('#nav'), dock: rect('#thebeAiDock'), launcher: rect('#thebeAiDockPill'), view: bounds.toJSON(),
            navColor: getComputedStyle(nav).backgroundColor,
            navWeight: getComputedStyle(nav.querySelector('[data-view="propertyintelligence"]')).fontWeight,
            documentWidth: document.documentElement.scrollWidth,
            mainScroll: main.scrollWidth - main.clientWidth,
            todayGrid: id === 'dashboard' ? getComputedStyle(active.querySelector('.owner-today-money-grid')).display : null,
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
          assert.ok(layout.view.right <= layout.launcher.left, `${label}: mobile edge tab overlays content`);
          assert.equal(layout.toggle.width, 0, `${label}: desktop control must stay out of the mobile drawer`);
        }
      }
    }
    if (viewport === 768) {
      const tablet = await page.evaluate(ids => {
        document.getElementById('thebeAiDockPill').hidden=true;
        const dock=document.createElement('div');
        dock.id='thebeAiDock';
        dock.className='thebe-ai-dock';
        dock.dataset.surface='workspace';
        document.body.append(dock);
        document.body.style.setProperty('--thebe-spatial-width','310px');
        document.body.classList.add('thebe-ai-dock-open');
        const main=document.getElementById('mainContent');
        const dockLeft=dock.getBoundingClientRect().left;
        const views=ids.map(id=>{
          const active=document.getElementById(id);
          for(const view of main.querySelectorAll(':scope > .view')) view.classList.toggle('active',view===active);
          return {id,right:active.getBoundingClientRect().right};
        });
        return {dockLeft,visible: getComputedStyle(main).visibility==='visible', views};
      },views);
      assert.equal(tablet.visible,true,'the workspace stays visible beside the tablet Dock');
      for(const {id,right} of tablet.views) assert.ok(right<=tablet.dockLeft,`${id} clears the tablet Dock (${right} <= ${tablet.dockLeft})`);
    }
    if (viewport === 1440) {
      await page.evaluate(async () => {
        const main = document.getElementById('mainContent');
        for (const view of main.querySelectorAll(':scope > .view')) view.classList.toggle('active', view.id === 'dashboard');
        Object.defineProperty(Element.prototype, 'safeHTML', {
          set(value) { this.replaceChildren(document.createRange().createContextualFragment(value)); }
        });
        const {attachOwnerV3Rings, renderOwnerBrief} = await import('/js/owner-workspace-circular-v3.mjs?v=20261226e');
        attachOwnerV3Rings();
        const today = '2026-12-26';
        const records = {
          '/api/daily-brief': {date: today, status: {urgent: 1, openWork: 3}, priorityInbox: [
            {source:'company',title:'Verify renewal',status:'open',dueAt:today},
            {source:'company',title:'Inspect file',status:'open',dueAt:'2026-12-28'}
          ], upcoming: [{title:'Inspect file',dueAt:'2026-12-28'}]},
          '/api/finance/summary': {cashPositionMinor:900,receivables:{outstandingMinor:1245000,overdueMinor:240000,outstandingInvoiceCount:3,overdueInvoiceCount:1}},
          '/api/employees': {items:[]},
          '/api/finance/collections/today?window=4': {days:[23,24,25,26].map(day=>({date:'2026-12-'+day,amountMinor:day===26?37500:0}))},
          '/api/employee-self-service/cash/daily?summary=latest': {report:{countedMinor:70000,status:'submitted'}},
        };
        await renderOwnerBrief({
          apiJson:async url=>records[url], getCompany:()=> 'company-a',getRole:()=> 'owner',
          homeActionMeta:()=>({target:'workhub',label:'Open work'}),
          homeDueLabel:value=>value,homeMoneyMinor:value=>'P'+value/100,
          ownerBriefDateLabel:()=>today,ownerBriefUpdatedLabel:()=>today,setOwnerBriefNotice:()=>{},
          setFirstAction:()=>{},escapeHtml:value=>String(value),safeId:value=>value,browserGaboroneDate:()=>today,
          recentlyRemovedEmployeeIds:new Set()
        });
      });
      await page.getByRole('img', {name: /Invoice balances: 19% balance overdue/}).waitFor();
      assert.equal(await page.locator('#homeReceived').textContent(), 'P375');
      assert.equal(await page.locator('#homeReportedCash').textContent(), 'P700');
      assert.match(await page.locator('#homeUpcomingDeadline').textContent(), /Inspect file/);
      await page.locator('#homeTodayQueuePeriod').selectOption('week');
      assert.equal(await page.locator('#unifiedNextActions .home-action-row:visible').count(), 1);
      assert.match(await page.locator('#unifiedNextActions .home-action-row:visible').textContent(), /Inspect file/);
      await page.locator('#homeTodayQueueFilter').fill('nothing matches');
      assert.equal(await page.locator('#unifiedNextActions .home-action-row:visible').count(), 0);
      await page.getByRole('button', {name: 'Collapse menu', exact: true}).click();
      assert.equal(await page.locator('#workspaceSidebar').evaluate(el => el.getBoundingClientRect().width), 66);
      assert.ok(await page.locator('#nav').getByRole('button', {name: 'Today', exact: true}).isVisible(),
        'The reference compact rail retains the Today icon and accessible name');
      await page.reload();
      assert.equal(await page.locator('#workspaceSidebarToggle').getAttribute('aria-expanded'), 'false');
    }
    await page.close();
  }
  console.log('Workspace reference layout passed at eight widths, with the Dock open and closed.');
} finally {
  await browser.close();
}
