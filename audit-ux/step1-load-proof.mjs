import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const ARTIFACTS_DIR = path.join(import.meta.dirname, 'artifacts', 'step1');
const RESULTS_DIR = path.join(import.meta.dirname, 'results');
const CHROME_EXE = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
fs.mkdirSync(RESULTS_DIR, { recursive: true });

if (!fs.existsSync(CHROME_EXE)) {
  throw new Error(`Chrome executable not found at ${CHROME_EXE}`);
}

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-ux-step1-'));
const proc = spawn(
  CHROME_EXE,
  [
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--enable-unsafe-extension-debugging',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);

const wsUrl = await new Promise((resolve, reject) => {
  let stderr = '';
  const t = setTimeout(() => reject(new Error(`Chrome launch timeout:\n${stderr}`)), 20000);
  proc.stderr.on('data', chunk => {
    stderr += String(chunk);
    const m = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) {
      clearTimeout(t);
      resolve(m[1]);
    }
  });
  proc.once('exit', code => {
    clearTimeout(t);
    reject(new Error(`Chrome exited early (${code}):\n${stderr}`));
  });
});

async function rawCdpCall(url, method, params = {}) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  return new Promise((resolve, reject) => {
    const id = 1;
    ws.addEventListener('message', ev => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id === id) {
        ws.close();
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

let loadResult = null;
for (let i = 0; i < 8; i++) {
  try {
    loadResult = await rawCdpCall(wsUrl, 'Extensions.loadUnpacked', { path: DIST_DIR });
    break;
  } catch (e) {
    if (i === 7) throw e;
    await new Promise(r => setTimeout(r, 300));
  }
}

const extId = loadResult.id;
const browser = await chromium.connectOverCDP(wsUrl);
const context = browser.contexts()[0];
const consoleLogs = [];
const pageErrors = [];

try {
  // Ensure extension worker wakes by opening sidepanel
  const panelPage = await context.newPage();
  panelPage.on('console', msg => consoleLogs.push({ surface: 'sidepanel', type: msg.type(), text: msg.text() }));
  panelPage.on('pageerror', err => pageErrors.push({ surface: 'sidepanel', error: String(err) }));
  await panelPage.setViewportSize({ width: 420, height: 820 });
  await panelPage.goto(`chrome-extension://${extId}/sidepanel.html`, { waitUntil: 'networkidle' });
  await panelPage.waitForTimeout(800);

  const loadedMeta = await panelPage.evaluate(async () => {
    const manifest = chrome.runtime.getManifest();
    const mgmt = typeof chrome.management?.getAll === 'function' ? await chrome.management.getAll().catch(() => null) : null;
    const selfMgmt = Array.isArray(mgmt) ? mgmt.find(m => m.id === chrome.runtime.id) : null;
    const actionTitle = await new Promise(resolve => {
      try {
        chrome.action.getTitle({}, t => resolve(t));
      } catch {
        resolve(null);
      }
    });
    return {
      runtimeId: chrome.runtime.id,
      versionFromRuntime: manifest.version,
      nameFromRuntime: manifest.name,
      shortNameFromRuntime: manifest.short_name,
      permissionsFromRuntime: manifest.permissions,
      hostPermissionsFromRuntime: manifest.host_permissions,
      optionalHostPermissionsFromRuntime: manifest.optional_host_permissions,
      contentScriptsFromRuntime: manifest.content_scripts,
      actionTitle,
      managementInfo: selfMgmt,
      locationHref: location.href,
      browserUserAgent: navigator.userAgent,
    };
  });

  // Capture Side Panel first open
  await panelPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'step1-sidepanel.png'), fullPage: true });
  const sidepanelObs = await panelPage.evaluate(() => ({
    title: document.title,
    text: document.body.innerText,
    buttons: [...document.querySelectorAll('button, a[href], [role="button"], [role="tab"]')].map(el => ({
      tag: el.tagName,
      text: (el.textContent || '').trim(),
      href: el.getAttribute('href'),
      ariaLabel: el.getAttribute('aria-label'),
      disabled: el.hasAttribute('disabled'),
    })),
    storageKeys: Object.keys(localStorage),
  }));

  // Capture chrome://extensions/?id=<extId> proof
  const extPage = await context.newPage();
  await extPage.setViewportSize({ width: 1280, height: 860 });
  await extPage.goto(`chrome://extensions/?id=${extId}`, { waitUntil: 'domcontentloaded' });
  await extPage.waitForTimeout(1000);
  await extPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'step1-chrome-extensions.png') });
  const extPageText = await extPage.evaluate(() => {
    const walk = root => {
      let out = '';
      if (root.innerText) out += root.innerText + '\n';
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) out += walk(el.shadowRoot);
      }
      return out;
    };
    return walk(document.body).slice(0, 2000);
  });

  // Capture Workbench first open + enumerate its navigation targets dynamically from rendered DOM
  const wbPage = await context.newPage();
  wbPage.on('console', msg => consoleLogs.push({ surface: 'workbench', type: msg.type(), text: msg.text() }));
  wbPage.on('pageerror', err => pageErrors.push({ surface: 'workbench', error: String(err) }));
  await wbPage.setViewportSize({ width: 1280, height: 860 });
  await wbPage.goto(`chrome-extension://${extId}/workbench.html`, { waitUntil: 'networkidle' });
  await wbPage.waitForTimeout(900);
  await wbPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'step1-workbench.png'), fullPage: true });

  const workbenchObs = await wbPage.evaluate(() => ({
    title: document.title,
    url: location.href,
    text: document.body.innerText,
    navItems: [...document.querySelectorAll('nav a, nav button, [role="tab"], [data-route], [data-screen], [data-nav], aside button, aside a')].map(el => ({
      tag: el.tagName,
      text: (el.textContent || '').trim(),
      href: el.getAttribute('href'),
      dataRoute: el.getAttribute('data-route') || el.getAttribute('data-screen') || el.getAttribute('data-nav'),
      ariaCurrent: el.getAttribute('aria-current'),
      ariaSelected: el.getAttribute('aria-selected'),
    })),
    allButtons: [...document.querySelectorAll('button')].map(b => (b.textContent || '').trim()).filter(Boolean),
  }));

  // Click each discovered nav button/link inside workbench on first open
  const wbScreens = [];
  const seenLabels = new Set();
  const navLocators = wbPage.locator('nav button, nav a, aside button, aside a, [role="tab"], [data-route], [data-screen]');
  const navCount = await navLocators.count();
  for (let i = 0; i < navCount; i++) {
    const loc = navLocators.nth(i);
    const label = ((await loc.innerText().catch(() => '')) || '').trim().replace(/\s+/g, ' ');
    if (!label || seenLabels.has(label)) continue;
    seenLabels.add(label);
    await loc.click().catch(() => undefined);
    await wbPage.waitForTimeout(350);
    const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `tab-${i}`;
    const shotPath = path.join(ARTIFACTS_DIR, `step1-workbench-${slug}.png`);
    await wbPage.screenshot({ path: shotPath, fullPage: true });
    const urlAfter = wbPage.url();
    const hText = await wbPage.evaluate(() => document.body.innerText.slice(0, 700));
    wbScreens.push({ label, urlAfter, screenshot: path.relative(ROOT, shotPath).replace(/\\/g, '/'), snippet: hText });
  }

  // Probe content-script surface on intercepted LinkedIn job page
  const probePage = await context.newPage();
  probePage.on('console', msg => consoleLogs.push({ surface: 'probe-page', type: msg.type(), text: msg.text() }));
  await probePage.setViewportSize({ width: 1280, height: 860 });
  await probePage.route('https://www.linkedin.com/jobs/view/9990001/', route =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><head><title>PM Intern | LinkedIn</title></head><body><main><h1>PM Intern</h1><div class="jobs-apply-button--top-card"><button type="button">Easy Apply</button></div></main></body></html>',
    }),
  );
  await probePage.goto('https://www.linkedin.com/jobs/view/9990001/', { waitUntil: 'domcontentloaded' });
  await probePage.waitForTimeout(1200);
  await probePage.screenshot({ path: path.join(ARTIFACTS_DIR, 'step1-linkedin-content.png') });
  const liProbe = await probePage.evaluate(() => ({
    customElementsPresent: [...document.querySelectorAll('*')]
      .map(e => e.tagName.toLowerCase())
      .filter(t => t.includes('-') || t.includes('referral') || t.includes('scout')),
    bodyChildrenCount: document.body.children.length,
  }));

  // Verify extension background SW via CDP ServiceWorker/panel message check
  const swCheck = await panelPage.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    const liTab = tabs.find(t => (t.url || '').includes('linkedin.com/jobs/view/9990001'));
    const status = await chrome.runtime.sendMessage({ kind: 'network', action: 'status' }).catch(e => ({ error: String(e) }));
    const localProgress = await chrome.storage.local.get(null).catch(() => null);
    return {
      tabCount: tabs.length,
      liTabId: liTab?.id ?? null,
      swStatusOk: !!status?.ok,
      swStatusDataSummary: status?.data ? Object.keys(status.data) : null,
      storageLocalKeys: localProgress ? Object.keys(localProgress) : [],
    };
  });

  const output = {
    timestamp: new Date().toISOString(),
    extId,
    loadMethod: 'Chrome CDP Extensions.loadUnpacked (--enable-unsafe-extension-debugging) + Playwright connectOverCDP',
    loadedMeta,
    extPageTextSnippet: extPageText,
    surfaces: {
      sidepanel: {
        url: `chrome-extension://${extId}/sidepanel.html`,
        screenshot: 'audit-ux/artifacts/step1/step1-sidepanel.png',
        ...sidepanelObs,
      },
      workbench: {
        url: `chrome-extension://${extId}/workbench.html`,
        screenshot: 'audit-ux/artifacts/step1/step1-workbench.png',
        ...workbenchObs,
        screens: wbScreens,
      },
      contentScriptProbe: {
        url: 'https://www.linkedin.com/jobs/view/9990001/',
        screenshot: 'audit-ux/artifacts/step1/step1-linkedin-content.png',
        liProbe,
        swCheck,
      },
    },
    consoleLogs,
    pageErrors,
  };

  fs.writeFileSync(path.join(RESULTS_DIR, 'step1-proof.json'), JSON.stringify(output, null, 2));
  console.log('STEP 1 COMPLETE:', {
    extId,
    versionFromRuntime: loadedMeta.versionFromRuntime,
    nameFromRuntime: loadedMeta.nameFromRuntime,
    wbScreenCount: wbScreens.length,
    swStatusOk: swCheck.swStatusOk,
    consoleErrorCount: consoleLogs.filter(c => c.type === 'error').length,
    pageErrorsCount: pageErrors.length,
  });
} finally {
  await browser.close().catch(() => undefined);
  try {
    proc.kill('SIGKILL');
  } catch {
    // ignore
  }
  await new Promise(r => setTimeout(r, 300));
  fs.rmSync(userDataDir, { recursive: true, force: true });
}
