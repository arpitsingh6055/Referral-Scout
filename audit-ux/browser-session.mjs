/**
 * Step 2d reusable browser harness: launches branded Chrome with unpacked `dist/` via CDP Extensions.loadUnpacked,
 * attaches Playwright via connectOverCDP, and intercepts external hosts (`linkedin.com`, `chatgpt.com`, `mail.google.com`)
 * even inside background tabs/windows created by the extension service worker via `Target.setAutoAttach`.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT = path.resolve(import.meta.dirname, '..');
export const DIST_DIR = path.join(ROOT, 'dist');
export const CHROME_EXE = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

class RawCdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.listeners = [];
    this._ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
          else p.resolve(msg.result);
        }
      } else {
        for (const fn of this.listeners) fn(msg);
      }
    });
  }
  async ready() {
    await this._ready;
  }
  send(method, params = {}, sessionId = undefined) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 20000);
      this.pending.set(id, {
        method,
        resolve: v => {
          clearTimeout(t);
          resolve(v);
        },
        reject: e => {
          clearTimeout(t);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    });
  }
  onEvent(fn) {
    this.listeners.push(fn);
  }
  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

const DEFAULT_CHATGPT_RESPONSE = () => '{"fill":[],"files":[],"ask":[]}';

export async function acceptChromeAllowDialog() {
  const { execSync } = await import('node:child_process');
  const psScript = `
Add-Type -AssemblyName UIAutomationClient
$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, "Allow")
$btns = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
$clicked = $false
foreach ($b in $btns) {
  if ($b.Current.ControlType.ProgrammaticName -eq "ControlType.Button") {
    try {
      $p = $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
      $p.Invoke()
      $clicked = $true
    } catch {}
  }
}
$clicked
`;
  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  const out = execSync(`powershell -NoProfile -EncodedCommand ${encoded}`, { encoding: 'utf8' });
  return /True/i.test(out);
}

export function buildCleanSampleCvPdf(outPath) {
  const lines = [
    'Arpit Singh',
    'PGDM (2026-2028) - Institute of Management Technology (IMT) Ghaziabad',
    'Address: The Institute of Management Technology (IMT), Raj Nagar,',
    'Hapur Road, Post Box No. 137, Ghaziabad, Uttar Pradesh 201001, India',
    'Email: arpit.singh.imt@example.com | Phone: +91 9811122233',
    'Education:',
    '- PGDM (Marketing & Product Management), IMT Ghaziabad, 2026-2028',
    '- B.Tech Computer Science, Delhi Technological University, 2021-2025, 8.6 CGPA',
    'Experience:',
    '- Associate Product Intern, FinEdge Systems (May 2025 - Aug 2025)',
    '  Led onboarding activation redesign growing conversion by 14 percent across',
    '  4000 weekly signups. Built SQL and Python funnel dashboards.',
    '  Conducted 12 user usability interviews to simplify KYC verification steps.',
    'Skills: Product Discovery, SQL, Python, Figma, A/B Testing, Jira',
  ];
  const streamText = lines
    .map((l, idx) => `BT /F1 10 Tf 40 ${750 - idx * 18} Td (${l.replace(/[()\\]/g, '')}) Tj ET`)
    .join('\n');
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(streamText, 'utf8')} >> stream\n${streamText}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const o of objs) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += o + '\n';
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  const buf = Buffer.from(pdf, 'utf8');
  if (outPath) fs.writeFileSync(outPath, buf);
  return buf;
}

export async function launchExtensionSession({ chatgptDelayMs = 800, recordVideoDir = null, headed = false } = {}) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-ux-session-'));
  const chromeArgs = [
    ...(headed ? ['--window-size=1280,860', '--window-position=80,60'] : ['--headless=new']),
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--enable-unsafe-extension-debugging',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ];
  const proc = spawn(CHROME_EXE, chromeArgs, { stdio: ['ignore', 'pipe', 'pipe'] });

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
      reject(new Error(`Chrome exited (${code}):\n${stderr}`));
    });
  });

  const cdp = new RawCdp(wsUrl);
  await cdp.ready();

  let loadRes;
  for (let i = 0; i < 8; i++) {
    try {
      loadRes = await cdp.send('Extensions.loadUnpacked', { path: DIST_DIR });
      break;
    } catch (e) {
      if (i === 7) throw e;
      await new Promise(r => setTimeout(r, 300));
    }
  }
  const extId = loadRes.id;

  const state = {
    chatgptDelayMs,
    chatgptResponder: DEFAULT_CHATGPT_RESPONSE,
    linkedinRoutes: new Map(),
    capturedPrompts: [],
    externalRequests: [],
  };

  let rootFetchSupported = false;
  try {
    await cdp.send('Fetch.enable', {
      patterns: [
        { urlPattern: 'https://www.linkedin.com/*', requestStage: 'Request' },
        { urlPattern: 'https://linkedin.com/*', requestStage: 'Request' },
        { urlPattern: 'https://chatgpt.com/*', requestStage: 'Request' },
        { urlPattern: 'https://mail.google.com/*', requestStage: 'Request' },
      ],
    });
    rootFetchSupported = true;
  } catch {
    rootFetchSupported = false;
  }

  // Fallback per-target attachment if browser-root Fetch isn't supported
  cdp.onEvent(async msg => {
    if (msg.method === 'Target.attachedToTarget') {
      const { sessionId, targetInfo, waitingForDebugger } = msg.params;
      if (!rootFetchSupported && targetInfo.type === 'page') {
        await cdp
          .send(
            'Fetch.enable',
            {
              patterns: [
                { urlPattern: 'https://www.linkedin.com/*', requestStage: 'Request' },
                { urlPattern: 'https://linkedin.com/*', requestStage: 'Request' },
                { urlPattern: 'https://chatgpt.com/*', requestStage: 'Request' },
                { urlPattern: 'https://mail.google.com/*', requestStage: 'Request' },
              ],
            },
            sessionId,
          )
          .catch(() => undefined);
      }
      if (waitingForDebugger) {
        await cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => undefined);
      }
    }

    if (msg.method === 'Fetch.requestPaused') {
      const sessionId = msg.sessionId;
      const { requestId, request } = msg.params;
      const url = request.url;
      state.externalRequests.push({ at: Date.now(), url, method: request.method });

      // Redirect /in/me or /authwall?sessionRedirect=.../in/me to /in/arpit-ux/ for clean test profile import
      if (/^https:\/\/(?:www\.)?linkedin\.com\/in\/me\/?(?:\?.*)?$/i.test(url)) {
        await cdp
          .send(
            'Fetch.fulfillRequest',
            {
              requestId,
              responseCode: 302,
              responseHeaders: [{ name: 'location', value: 'https://www.linkedin.com/in/arpit-ux/' }],
              body: '',
            },
            sessionId,
          )
          .catch(() => undefined);
        return;
      }

      if (url.startsWith('https://chatgpt.com/__capture')) {
        state.capturedPrompts.push({ at: Date.now(), prompt: request.postData || '' });
        await cdp
          .send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/plain' }], body: Buffer.from('ok').toString('base64') }, sessionId)
          .catch(() => undefined);
        return;
      }

      if (url.startsWith('https://chatgpt.com/')) {
        const html = buildChatGptStandinHtml(state.chatgptDelayMs);
        await cdp
          .send(
            'Fetch.fulfillRequest',
            {
              requestId,
              responseCode: 200,
              responseHeaders: [{ name: 'content-type', value: 'text/html; charset=utf-8' }],
              body: Buffer.from(html).toString('base64'),
            },
            sessionId,
          )
          .catch(() => undefined);
        return;
      }

      let html = null;
      for (const [prefix, fn] of state.linkedinRoutes) {
        if (url.startsWith(prefix)) {
          html = fn(url);
          break;
        }
      }
      if (html === null && url.includes('linkedin.com/in/arpit-ux')) {
        html = DEFAULT_LINKEDIN_OWN_PROFILE_HTML;
      }
      if (html === null) {
        html = '<!doctype html><html><head><title>LinkedIn Stub</title></head><body><main><h1>Stub</h1></main></body></html>';
      }
      await cdp
        .send(
          'Fetch.fulfillRequest',
          {
            requestId,
            responseCode: 200,
            responseHeaders: [{ name: 'content-type', value: 'text/html; charset=utf-8' }],
            body: Buffer.from(html).toString('base64'),
          },
          sessionId,
        )
        .catch(() => undefined);
    }
  });

  await cdp.send('Target.setAutoAttach', {
    autoAttach: true,
    waitForDebuggerOnStart: true,
    flatten: true,
    filter: [{ type: 'page', exclude: false }, { type: 'iframe', exclude: false }],
  });

  const browser = await chromium.connectOverCDP(wsUrl);
  const context = browser.contexts()[0];

  // Provide dynamic ChatGPT responder API endpoint or script response via evaluate bridge on ChatGPT pages
  await context.exposeBinding('__rsUxComputeChatGptReply', async (_source, promptText) => {
    state.capturedPrompts.push({ at: Date.now(), prompt: promptText });
    const delay = typeof state.chatgptDelayMs === 'function' ? state.chatgptDelayMs(promptText) : state.chatgptDelayMs;
    if (delay > 0) await new Promise(r => setTimeout(r, delay));
    return await state.chatgptResponder(promptText);
  });

  function buildChatGptStandinHtml() {
    return `<!doctype html><html><head><meta charset="utf-8"><title>ChatGPT</title></head><body>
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
        document.querySelector('[aria-label="Turn on temporary chat"]').addEventListener('click', e => {
          const cur = e.currentTarget.getAttribute('aria-pressed') === 'true';
          e.currentTarget.setAttribute('aria-pressed', String(!cur));
        });
        document.querySelector('[aria-label="Thinking"]').addEventListener('click', e => {
          const cur = e.currentTarget.getAttribute('aria-pressed') === 'true';
          e.currentTarget.setAttribute('aria-pressed', String(!cur));
        });
        document.querySelector('[data-testid="send-button"]').addEventListener('click', async () => {
          const ed = document.getElementById('prompt-textarea');
          const txt = (ed.innerText || ed.textContent || '').trim();
          const thread = document.getElementById('thread');
          const u = document.createElement('div');
          u.setAttribute('data-message-author-role', 'user');
          u.setAttribute('data-turn', 'user');
          u.textContent = txt;
          thread.appendChild(u);
          ed.innerHTML = '';

          // Add stop-button during simulated thinking/streaming
          const stop = document.createElement('button');
          stop.type = 'button';
          stop.setAttribute('data-testid', 'stop-button');
          stop.textContent = 'Stop';
          document.querySelector('form').appendChild(stop);

          const a = document.createElement('div');
          a.setAttribute('data-message-author-role', 'assistant');
          a.setAttribute('data-turn', 'assistant');
          a.innerHTML = '<div class="markdown"></div>';
          thread.appendChild(a);

          let answer = '{"fill":[],"files":[],"ask":[]}';
          try {
            if (typeof window.__rsUxComputeChatGptReply === 'function') {
              answer = await window.__rsUxComputeChatGptReply(txt);
            }
          } catch (e) {
            answer = String(e);
          }
          a.querySelector('.markdown').textContent = answer;
          a.setAttribute('data-talvt-turn-state', 'complete');
          stop.remove();
        });
      </script>
    </body></html>`;
  }

  // Note: recordVideoDir reserved for callers creating secondary context if needed
  void recordVideoDir;

  return {
    browser,
    context,
    cdp,
    extId,
    state,
    setLinkedInRoute: (prefix, fn) => state.linkedinRoutes.set(prefix, fn),
    setChatGptResponder: fn => {
      state.chatgptResponder = fn;
    },
    setChatGptDelay: msOrFn => {
      state.chatgptDelayMs = msOrFn;
    },
    close: async () => {
      await browser.close().catch(() => undefined);
      cdp.close();
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      await new Promise(r => setTimeout(r, 300));
      fs.rmSync(userDataDir, { recursive: true, force: true });
    },
  };
}

const DEFAULT_LINKEDIN_OWN_PROFILE_HTML = `<!doctype html><html><head><title>Arpit Singh | LinkedIn</title></head><body>
  <main>
    <section componentkey="com.linkedin.sdui.profile.Topcard">
      <a href="https://www.linkedin.com/in/arpit-ux/"><h1>Arpit Singh</h1></a>
      <p>PGDM '28 Candidate at IMT Ghaziabad · Product Management</p>
      <p>Ghaziabad, Uttar Pradesh, India</p>
      <a href="https://www.linkedin.com/in/arpit-ux/overlay/contact-info/">Contact info</a>
    </section>
    <section><h2>About</h2><p>MBA student building AI & consumer product workflows. Led product discovery and SQL analytics at FinEdge.</p></section>
    <section><h2>Experience</h2><p>Associate Product Intern · FinEdge Systems · May 2025 - Aug 2025\nGrew onboarding activation 14% across 4,000 weekly signups.</p></section>
    <section><h2>Education</h2><p>Institute of Management Technology (IMT) Ghaziabad · PGDM · 2026 - 2028</p></section>
    <section><a href="/in/arpit-ux/edit/intro/">Edit profile</a></section>
  </main>
</body></html>`;
