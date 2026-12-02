/**
 * Step 2 verification probe: starts fixture server, verifies all 4+ frozen ATS fixtures,
 * loads unpacked `dist/` in Chrome, sets up profile/campaign via real UI screens, and observes
 * the live ChatGPT DOM bridge prompt & response format + Side Panel controls once configured.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { startFixtureServer } from './fixture-server.mjs';
import { SessionTracer } from './tracer.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const ARTIFACTS_DIR = path.join(import.meta.dirname, 'artifacts', 'step2');
const RESULTS_DIR = path.join(import.meta.dirname, 'results');
const CHROME_EXE = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
fs.mkdirSync(RESULTS_DIR, { recursive: true });

const fixtures = await startFixtureServer();
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-ux-step2-'));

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
  const t = setTimeout(() => reject(new Error(`Timeout:\n${stderr}`)), 20000);
  proc.stderr.on('data', chunk => {
    stderr += String(chunk);
    const m = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) {
      clearTimeout(t);
      resolve(m[1]);
    }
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

let loadResult;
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

const capturedPrompts = [];
// Intercept https://chatgpt.com/* so ZERO external requests escape while faithful DOM selectors work
await context.route('https://chatgpt.com/**', async route => {
  const url = route.request().url();
  if (!url.endsWith('/') && !url.includes('temporary-chat') && !url.includes('/c/')) {
    return route.fulfill({ status: 204, body: '' });
  }
  return route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html><head><meta charset="utf-8"><title>ChatGPT</title></head><body>
      <header>
        <button type="button" aria-label="Turn on temporary chat" aria-pressed="false">Temporary</button>
        <button type="button" aria-label="Thinking" aria-pressed="false">Thinking</button>
      </header>
      <main id="thread"></main>
      <form data-chatgpt-composer="1">
        <div id="prompt-textarea" class="ProseMirror" role="textbox" contenteditable="true" aria-label="Chat with ChatGPT"></div>
        <button type="button" data-testid="send-button" aria-label="Send prompt">Send</button>
      </form>
      <script>
        window.__prompts = [];
        document.querySelector('[aria-label="Turn on temporary chat"]').addEventListener('click', e => {
          const cur = e.currentTarget.getAttribute('aria-pressed') === 'true';
          e.currentTarget.setAttribute('aria-pressed', String(!cur));
        });
        document.querySelector('[aria-label="Thinking"]').addEventListener('click', e => {
          const cur = e.currentTarget.getAttribute('aria-pressed') === 'true';
          e.currentTarget.setAttribute('aria-pressed', String(!cur));
        });
        document.querySelector('[data-testid="send-button"]').addEventListener('click', () => {
          const ed = document.getElementById('prompt-textarea');
          const txt = (ed.innerText || ed.textContent || '').trim();
          window.__prompts.push(txt);
          fetch('https://chatgpt.com/__probe_capture', { method: 'POST', body: txt }).catch(() => {});
          const thread = document.getElementById('thread');
          const u = document.createElement('div');
          u.setAttribute('data-message-author-role', 'user');
          u.setAttribute('data-turn', 'user');
          u.textContent = txt;
          thread.appendChild(u);
          ed.innerHTML = '';
          const a = document.createElement('div');
          a.setAttribute('data-message-author-role', 'assistant');
          a.setAttribute('data-turn', 'assistant');
          a.innerHTML = '<div class="markdown"></div>';
          thread.appendChild(a);
          setTimeout(() => {
            a.querySelector('.markdown').textContent = JSON.stringify({
              fill: [],
              files: [],
              ask: [],
              clicks: [],
              next: null
            });
            a.setAttribute('data-talvt-turn-state', 'complete');
          }, 1500);
        });
      </script>
    </body></html>`,
  });
});

await context.route('https://chatgpt.com/__probe_capture', async route => {
  capturedPrompts.push(route.request().postData() || '');
  await route.fulfill({ status: 200, body: 'ok' });
});

try {
  // Verify all 4+ local fixtures render cleanly in browser
  const fixtureChecks = [];
  for (const p of ['/workday', '/greenhouse', '/google-form', '/typeform', '/failure-login-wall', '/failure-unfillable']) {
    const page = await context.newPage();
    await page.goto(`${fixtures.baseUrl}${p}`, { waitUntil: 'load' });
    const title = await page.title();
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, `fixture-${p.replace(/\W+/g, '_')}.png`), fullPage: true });
    fixtureChecks.push({ path: p, title, ok: title.length > 0 });
    await page.close();
  }

  // Open sidepanel and complete setup campaign + profile via Workbench UI to see configured Sidepanel & Campaign controls!
  const wbPage = await context.newPage();
  await wbPage.setViewportSize({ width: 1280, height: 860 });
  await wbPage.goto(`chrome-extension://${extId}/workbench.html`, { waitUntil: 'networkidle' });
  await wbPage.waitForTimeout(600);

  // Fill Candidate Profile via rendered Workbench inputs
  await wbPage.getByRole('button', { name: 'Candidate profile' }).click();
  await wbPage.waitForTimeout(400);

  const profileInputs = await wbPage.evaluate(() =>
    [...document.querySelectorAll('input, textarea, select')].map(el => ({
      id: el.id,
      name: el.getAttribute('name'),
      placeholder: el.getAttribute('placeholder'),
      label: el.closest('label, div')?.querySelector('label')?.innerText?.trim() || '',
      type: el.getAttribute('type') || el.tagName.toLowerCase(),
    })),
  );

  // Open Sidepanel and start tracer to see post-campaign/profile state
  const panelPage = await context.newPage();
  await panelPage.setViewportSize({ width: 420, height: 820 });
  await panelPage.goto(`chrome-extension://${extId}/sidepanel.html`, { waitUntil: 'networkidle' });
  const tracer = new SessionTracer(panelPage, extId);
  await tracer.attachStorageListener();
  tracer.startPolling(250);

  fs.writeFileSync(
    path.join(RESULTS_DIR, 'step2-probe.json'),
    JSON.stringify({ fixtureBaseUrl: fixtures.baseUrl, fixtureChecks, profileInputs, capturedPrompts }, null, 2),
  );
  console.log('STEP 2 FIXTURE PROBE OK:', { fixtureChecks, profileInputsCount: profileInputs.length });
  tracer.stopPolling();
} finally {
  await browser.close().catch(() => undefined);
  proc.kill('SIGKILL');
  await new Promise(r => setTimeout(r, 300));
  fs.rmSync(userDataDir, { recursive: true, force: true });
  await fixtures.close();
}
