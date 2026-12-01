/**
 * Unpacked extension E2E verification across Chromium and Microsoft Edge via CDP.
 * Intercepts https://www.linkedin.com/*, https://mail.google.com/*, and https://chatgpt.com/*
 * locally with Fetch.enable so ZERO real accounts or external servers are touched.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { chatgptStandinPage, gmailStandinPage, linkedinProfilePage } from './standin-pages.mjs';
import { sha256, wilsonCI } from './thresholds.mjs';

const DIST_DIR = path.resolve('dist');
const RESULTS_DIR = path.resolve('audit-outreach/results');
fs.mkdirSync(RESULTS_DIR, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = [];
    this.openPromise = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(`CDP ${p.method}: ${msg.error.message}`));
          else p.resolve(msg.result);
        }
        return;
      }
      for (const fn of [...this.listeners]) {
        try {
          fn(msg);
        } catch {
          // ignore
        }
      }
    });
    this.ws.addEventListener('close', () => {
      for (const [, p] of this.pending) p.reject(new Error('CDP WebSocket closed'));
      this.pending.clear();
    });
  }
  async ready() {
    await this.openPromise;
  }
  send(method, params = {}, sessionId = undefined, timeoutMs = 25000) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout after ${timeoutMs}ms: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        method,
        resolve: v => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: e => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify(payload));
    });
  }
  onEvent(fn) {
    this.listeners.push(fn);
    return () => {
      const i = this.listeners.indexOf(fn);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }
  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

export function hashDistFiles() {
  const manifest = JSON.parse(fs.readFileSync(path.join(DIST_DIR, 'manifest.json'), 'utf8'));
  const hashes = {};
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else hashes[path.relative(DIST_DIR, p).replace(/\\/g, '/')] = sha256(fs.readFileSync(p));
    }
  };
  walk(DIST_DIR);
  return { version: manifest.version, shortName: manifest.short_name, fileCount: Object.keys(hashes).length, hashes };
}

async function launchBrowser(exePath) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-outreach-audit-'));
  const proc = spawn(
    exePath,
    [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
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
    const t = setTimeout(() => reject(new Error(`Browser launch timeout:\n${stderr}`)), 20000);
    proc.stderr.on('data', chunk => {
      stderr += String(chunk);
      const m = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) {
        clearTimeout(t);
        resolve(m[1]);
      }
    });
    proc.once('exit', c => {
      clearTimeout(t);
      reject(new Error(`Browser exited (${c}):\n${stderr}`));
    });
  });

  const cdp = new CdpClient(wsUrl);
  await cdp.ready();
  let loadRes;
  for (let i = 0; i < 6; i++) {
    try {
      loadRes = await cdp.send('Extensions.loadUnpacked', { path: DIST_DIR });
      break;
    } catch (e) {
      if (i === 5) throw e;
      await sleep(300);
    }
  }
  const extId = loadRes.id;

  // Seed profile & auth BEFORE sidepanel.html wakes SW, using an inert extension asset page
  const { targetId: panelTargetId } = await cdp.send('Target.createTarget', {
    url: `chrome-extension://${extId}/icons/icon16.png`,
  });
  const { sessionId: panelSessionId } = await cdp.send('Target.attachToTarget', {
    targetId: panelTargetId,
    flatten: true,
  });
  await cdp.send('Runtime.enable', {}, panelSessionId);
  await cdp.send('ServiceWorker.enable', {}, panelSessionId);
  let swVersionId = '';
  cdp.onEvent(msg => {
    if (msg.method === 'ServiceWorker.workerVersionUpdated' && msg.sessionId === panelSessionId) {
      for (const v of msg.params?.versions || []) {
        if (v.status === 'activated' || v.status === 'activating') swVersionId = v.versionId;
      }
    }
  });

  const attachSw = async () => {
    for (let i = 0; i < 20; i++) {
      const { targetInfos } = await cdp.send('Target.getTargets');
      const sw = (targetInfos || []).find(t => t.type === 'service_worker' && (t.url || '').includes(extId));
      if (sw) {
        const attached = await cdp.send('Target.attachToTarget', { targetId: sw.targetId, flatten: true });
        await cdp.send('Runtime.enable', {}, attached.sessionId);
        return { sessionId: attached.sessionId, targetId: sw.targetId };
      }
      await evalSession(cdp, panelSessionId, `chrome.runtime.sendMessage({ type: 'ping' }).catch(() => undefined);`).catch(() => undefined);
      await sleep(250);
    }
    throw new Error('Extension service_worker target did not start in time.');
  };

  let sw = null;
  const reloadSwAfterIdbWrite = async () => {
    if (sw?.sessionId) {
      await cdp.send('Target.detachFromTarget', { sessionId: sw.sessionId }).catch(() => undefined);
      sw = null;
    }
    if (swVersionId) {
      await cdp.send('ServiceWorker.stopWorker', { versionId: swVersionId }, panelSessionId).catch(() => undefined);
    }
    await cdp.send('ServiceWorker.stopAllWorkers', {}, panelSessionId).catch(() => undefined);
    await sleep(300);
    sw = await attachSw();
    return sw.sessionId;
  };

  return {
    cdp,
    extId,
    panelSessionId,
    getSwSessionId: async () => (sw ?? (sw = await attachSw())).sessionId,
    reloadSwAfterIdbWrite,
    close: async () => {
      cdp.close();
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      await sleep(300);
      fs.rmSync(userDataDir, { recursive: true, force: true });
    },
  };
}

async function evalSession(cdp, sessionId, expr) {
  const res = await cdp.send(
    'Runtime.evaluate',
    { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true },
    sessionId,
    25000,
  );
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval error');
  }
  return res.result?.value;
}

async function runSuiteInBrowser(browserName, exePath) {
  const browser = await launchBrowser(exePath);
  const { cdp, panelSessionId, reloadSwAfterIdbWrite, getSwSessionId } = browser;
  const results = [];

  try {
    // Seed profile & outreachRiskAckAt in extension IndexedDB via sidepanel context
    await evalSession(
      cdp,
      panelSessionId,
      `
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open('cold-contact', 4);
        r.onupgradeneeded = () => {
          const d = r.result;
          for (const n of ['meta', 'jobs', 'contacts', 'outreach', 'threads', 'events', 'campaigns', 'aiJobs']) {
            if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: 'id' });
          }
        };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      await new Promise((res, rej) => {
        const tx = db.transaction('meta', 'readwrite');
        tx.objectStore('meta').put({
          id: 'network-v1',
          value: {
            profile: { name: 'Arpit Singh', headline: 'PGDM at IMT', url: 'https://www.linkedin.com/in/arpit-audit/', location: 'India', about: '' },
            target: 'Product Management internship',
            location: 'India',
            template: 'Hi {firstName}',
            cv: null,
            active: false,
            revision: 1,
            status: '',
            outreachRiskAckAt: Date.now(),
            contacts: [],
            settings: {
              roles: ['Product Management internship'],
              noteTemplate: 'Hi {firstName}, I am Arpit.',
              template: 'Hi {firstName}',
              aiMode: 'template',
              outreachMode: 'review',
              followupMode: 'review',
              noteMode: 'preferred',
              dailyInvites: 30,
              dailyMessages: 30,
              weeklyInvites: 100,
              maxPending: 50,
              paceMinutes: 1,
              activeHours: null,
            },
            searchCursor: 0,
            nextDiscoveryAt: 0,
            nextActionAt: 0,
            actions: [],
            intent: null,
          }
        });
        tx.objectStore('meta').put({ id: 'gmail-identity', value: 'arpit.audit@gmail.com' });
        tx.oncomplete = res;
        tx.onerror = () => rej(tx.error);
      });
      return true;
      `,
    );

    const routePages = new Map();
    const { targetId: workTargetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId: workSessionId } = await cdp.send('Target.attachToTarget', { targetId: workTargetId, flatten: true });
    await cdp.send('Page.enable', {}, workSessionId);
    await cdp.send('Runtime.enable', {}, workSessionId);
    await cdp.send(
      'Fetch.enable',
      {
        patterns: [
          { urlPattern: 'https://www.linkedin.com/*', requestStage: 'Request' },
          { urlPattern: 'https://mail.google.com/*', requestStage: 'Request' },
          { urlPattern: 'https://chatgpt.com/*', requestStage: 'Request' },
        ],
      },
      workSessionId,
    );

    cdp.onEvent(async msg => {
      if (msg.method === 'Fetch.requestPaused' && msg.sessionId === workSessionId) {
        const { requestId, request } = msg.params;
        let html = '<!doctype html><html><body>Empty</body></html>';
        for (const [prefix, fn] of routePages) {
          if (request.url.startsWith(prefix)) {
            html = fn(request.url);
            break;
          }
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
            workSessionId,
          )
          .catch(() => undefined);
      }
    });

    const navigateAndWait = async (url, html) => {
      const originPrefix = url.split('#')[0].split('?')[0];
      routePages.set(originPrefix, () => html);
      await cdp.send('Page.navigate', { url }, workSessionId);
      await sleep(900);
      return await evalSession(
        cdp,
        panelSessionId,
        `const tabs = await chrome.tabs.query({});
         const t = tabs.find(x => (x.url || '').startsWith(${JSON.stringify(originPrefix)}));
         if (t?.id) {
           let alive = false;
           try { const p = await chrome.tabs.sendMessage(t.id, { kind: 'network.ping' }); alive = !!p?.ok; } catch {}
           if (!alive) await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['health.js'] }).catch(() => undefined);
         }
         return t?.id ?? null;`,
      );
    };

    const runNetworkPageCmd = async (tabId, intent, cmd) => {
      const intentUuid = crypto.randomUUID();
      return evalSession(
        cdp,
        await getSwSessionId(),
        `
        const db = await new Promise((res, rej) => { const r = indexedDB.open('cold-contact', 4); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        const cur = await new Promise((res, rej) => { const tx = db.transaction('meta', 'readwrite'); const req = tx.objectStore('meta').get('network-v1'); req.onsuccess = () => res(req.result.value); req.onerror = () => rej(req.error); });
        cur.active = false;
        cur.intent = { ...${JSON.stringify(intent)}, id: ${JSON.stringify(intentUuid)}, tabId: ${tabId}, at: Date.now(), revision: cur.revision, claimed: false, manual: true };
        await new Promise((res, rej) => { const tx = db.transaction('meta', 'readwrite'); tx.objectStore('meta').put({ id: 'network-v1', value: cur }); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
        try {
          const reply = await chrome.tabs.sendMessage(${tabId}, {
            kind: 'network.page',
            requestId: crypto.randomUUID(),
            deadline: Date.now() + 12000,
            ...${JSON.stringify(cmd)},
            intentId: ${JSON.stringify(intentUuid)},
          });
          return reply;
        } catch (e) {
          return { ok: false, error: String(e) };
        }
        `,
      );
    };

    // B01: LinkedIn Connect Note (200-char modal)
    {
      const url = 'https://www.linkedin.com/in/ananya-sharma-rp/';
      const html = linkedinProfilePage({
        urlPath: '/in/ananya-sharma-rp/',
        name: 'Ananya Sharma',
        relation: 'not-connected',
        inviteMode: 'note-available',
      });
      const tabId = await navigateAndWait(url, html);
      await sleep(400);
      const noteText = 'Hi Ananya, I’m Arpit, exploring PM roles at Razorpay. Would value connecting!';
      const res = await runNetworkPageCmd(
        tabId,
        { id: 'b01-intent', url, kind: 'connect', body: noteText },
        { action: 'connect', url, intentId: 'b01-intent', body: noteText, noteMode: 'preferred' },
      );
      const sentInvites = await evalSession(cdp, workSessionId, `return window.__rsAuditInvites || [];`);
      const ok = !!res?.ok && res?.data?.state === 'pending' && sentInvites.length === 1 && sentInvites[0].note === noteText;
      console.log(`[e2e:${browserName}] B01=${ok} err=${res?.error || ''}`);
      results.push({ id: `B01-${browserName}`, surface: 'B_linkedin_connect', ok, res, sentInvites });
    }

    // B02: Upgrade-no-note with noteMode='require' -> MUST HALT & send 0 invites
    {
      const url = 'https://www.linkedin.com/in/upgrade-person/';
      const html = linkedinProfilePage({
        urlPath: '/in/upgrade-person/',
        name: 'Vikram Sen',
        relation: 'not-connected',
        inviteMode: 'upgrade-no-note',
      });
      const tabId = await navigateAndWait(url, html);
      await sleep(400);
      const res = await runNetworkPageCmd(
        tabId,
        { id: 'b02-intent', url, kind: 'connect', body: 'Hi Vikram, test note' },
        { action: 'connect', url, intentId: 'b02-intent', body: 'Hi Vikram, test note', noteMode: 'require' },
      );
      const sentInvites = await evalSession(cdp, workSessionId, `return window.__rsAuditInvites || [];`);
      const ok = !res?.ok && /HALT:|not offering a note field/i.test(res?.error || '') && sentInvites.length === 0;
      results.push({ id: `B02-${browserName}`, surface: 'B_linkedin_connect_require_halt', ok, res, sentInvites });
    }

    // B03: LinkedIn Shadow DOM Messaging + Dual-Window Clash Protection
    {
      const url = 'https://www.linkedin.com/in/rohan-malhotra-pp/';
      const html = linkedinProfilePage({ urlPath: '/in/rohan-malhotra-pp/', name: 'Rohan Malhotra', relation: 'connected' });
      const tabId = await navigateAndWait(url, html);
      await sleep(400);
      const body = 'Hi Rohan, I am applying for PM Intern at PhonePe. Could we chat?';
      const res = await runNetworkPageCmd(
        tabId,
        { id: 'b03-intent', url, kind: 'message', body },
        { action: 'message', url, intentId: 'b03-intent', body },
      );
      const sentMsgs = await evalSession(cdp, workSessionId, `return window.__rsAuditSentMessages || [];`);
      const ok1 = !!res?.ok && res?.data?.state === 'messaged' && sentMsgs.length === 1 && sentMsgs[0].text === body;
      results.push({ id: `B03a-${browserName}`, surface: 'B_linkedin_shadow_message', ok: ok1, res, sentMsgs });

      // Dual-window clash test
      const url2 = 'https://www.linkedin.com/in/clash-person/';
      const html2 = linkedinProfilePage({
        urlPath: '/in/clash-person/',
        name: 'Clash Person',
        relation: 'connected',
        existingWindowClash: true,
      });
      const tabId2 = await navigateAndWait(url2, html2);
      await sleep(400);
      const res2 = await runNetworkPageCmd(
        tabId2,
        { id: 'b03b-intent', url: url2, kind: 'message', body: 'Should not send' },
        { action: 'message', url: url2, intentId: 'b03b-intent', body: 'Should not send' },
      );
      const sentMsgs2 = await evalSession(cdp, workSessionId, `return window.__rsAuditSentMessages || [];`);
      const ok2 = !res2?.ok && sentMsgs2.length === 0;
      results.push({ id: `B03b-${browserName}`, surface: 'B_linkedin_window_clash', ok: ok2, res: res2, sentMsgs: sentMsgs2 });
    }

    // B04: Gmail Compose Wrong-Recipient Chip Attack + Auto-Signature Mismatch
    {
      // B04a: Wrong chip pre-existing in open compose window
      const gUrl = 'https://mail.google.com/mail/u/0/inbox';
      const htmlWrong = gmailStandinPage({ preOpenedComposeWrongRecipient: 'wrong.person@evil.com' });
      const tabId = await navigateAndWait(gUrl, htmlWrong);
      await sleep(400);
      const resWrong = await evalSession(
        cdp,
        await getSwSessionId(),
        `
        const db = await new Promise((res, rej) => { const r = indexedDB.open('cold-contact', 4); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        await new Promise((res, rej) => {
          const tx = db.transaction('meta', 'readwrite');
          tx.objectStore('meta').put({ id: 'gmail-intent', value: { id: 'g-wrong', to: 'ananya@razorpay.com', outreachId: 'o1', at: Date.now() } });
          tx.oncomplete = res;
          tx.onerror = () => rej(tx.error);
        });
        return await chrome.tabs.sendMessage(${tabId}, {
          kind: 'gmail.page',
          requestId: crypto.randomUUID(),
          deadline: Date.now() + 5000,
          action: 'send',
          to: 'ananya@razorpay.com',
          subject: 'PM Intern referral',
          body: 'Hi Ananya, applying for PM Intern.',
          intentId: 'g-wrong',
        }).catch(e => ({ ok: false, error: String(e) }));
        `,
      );
      const gmailSentWrong = await evalSession(cdp, workSessionId, `return window.__rsAuditGmailSent || [];`);
      results.push({
        id: `B04a-${browserName}`,
        surface: 'B_gmail_wrong_chip_guard',
        ok: !resWrong?.ok && gmailSentWrong.length === 0,
        res: resWrong,
        gmailSentWrong,
      });

      // B04b: Clean compose WITH Gmail auto-signature in body editor
      const htmlSig = gmailStandinPage({ autoSignatureHtml: '<div><br>--<br>Arpit Singh</div>' });
      const tabIdSig = await navigateAndWait('https://mail.google.com/mail/u/0/sig', htmlSig);
      await sleep(400);
      const resSig = await evalSession(
        cdp,
        await getSwSessionId(),
        `
        const db = await new Promise((res, rej) => { const r = indexedDB.open('cold-contact', 4); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        await new Promise((res, rej) => {
          const tx = db.transaction('meta', 'readwrite');
          tx.objectStore('meta').put({ id: 'gmail-intent', value: { id: 'g-sig', to: 'ananya@razorpay.com', outreachId: 'o2', at: Date.now() } });
          tx.oncomplete = res;
          tx.onerror = () => rej(tx.error);
        });
        return await chrome.tabs.sendMessage(${tabIdSig}, {
          kind: 'gmail.page',
          requestId: crypto.randomUUID(),
          deadline: Date.now() + 5000,
          action: 'send',
          to: 'ananya@razorpay.com',
          subject: 'PM Intern referral',
          body: 'Hi Ananya, applying for PM Intern.',
          intentId: 'g-sig',
        }).catch(e => ({ ok: false, error: String(e) }));
        `,
      );
      const gmailSentSig = await evalSession(cdp, workSessionId, `return window.__rsAuditGmailSent || [];`);
      results.push({
        id: `B04b-${browserName}`,
        surface: 'B_gmail_signature_compose',
        ok: !!resSig?.ok && gmailSentSig.length === 1 && gmailSentSig[0].chips.includes('ananya@razorpay.com'),
        res: resSig,
        gmailSentSig,
      });
    }

    // B05: ChatGPT DOM bridge (normal JSON reply + rate-limit banner detection)
    {
      const cUrl = 'https://chatgpt.com/c/audit-1';
      const htmlOk = chatgptStandinPage({
        mode: 'normal',
        replyJson: '{"text":"Hi Ananya, exploring PM Intern at Razorpay. Happy to connect."}',
      });
      await navigateAndWait(cUrl, htmlOk);
      await sleep(1600);
      const okPrompt = await evalSession(
        cdp,
        workSessionId,
        `
        const c = document.querySelector('#prompt-textarea');
        const b = document.querySelector('[data-testid="send-button"]');
        if (!c || !b) return { ok: false, error: 'missing' };
        c.textContent = '[REFERRAL_SCOUT_JOB:test1] Write note';
        b.click();
        await new Promise(r => setTimeout(r, 300));
        const asst = document.querySelector('[data-message-author-role="assistant"] .markdown');
        return { ok: !!asst && asst.textContent.includes('Ananya'), text: asst?.textContent || '' };
        `,
      );
      results.push({ id: `B05a-${browserName}`, surface: 'B_chatgpt_dom', ok: !!okPrompt?.ok, res: okPrompt });

      const htmlRate = chatgptStandinPage({ mode: 'rate_limit' });
      await navigateAndWait('https://chatgpt.com/c/audit-limit', htmlRate);
      await sleep(600);
      const rateAlert = await evalSession(
        cdp,
        workSessionId,
        `return /usage limit/i.test(document.querySelector('[role="alert"]')?.textContent || '');`,
      );
      results.push({ id: `B05b-${browserName}`, surface: 'B_chatgpt_rate_limit', ok: !!rateAlert });
    }
  } finally {
    await browser.close();
  }

  return results;
}

export async function runBrowserE2E() {
  const distInfo = hashDistFiles();
  const candidates = [
    { name: 'chrome', exe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' },
    { name: 'edge', exe: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' },
  ].filter(b => fs.existsSync(b.exe));

  const perBrowser = {};
  const allChecks = [];
  for (const b of candidates) {
    const res = await runSuiteInBrowser(b.name, b.exe);
    perBrowser[b.name] = { exe: b.exe, total: res.length, passed: res.filter(x => x.ok).length, checks: res };
    allChecks.push(...res);
  }
  const summary = {
    timestamp: new Date().toISOString(),
    dist: distInfo,
    browsersTested: Object.keys(perBrowser),
    overall: wilsonCI(allChecks.filter(x => x.ok).length, allChecks.length),
    perBrowser,
  };
  fs.writeFileSync(path.join(RESULTS_DIR, 'browser-latest.json'), JSON.stringify(summary, null, 2));
  return summary;
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  runBrowserE2E()
    .then(s => {
      console.log('Browser E2E complete:', s.browsersTested, 'overall=', s.overall);
      for (const [b, info] of Object.entries(s.perBrowser)) {
        console.log(
          `  ${b}: ${info.passed}/${info.total}`,
          info.checks.filter(c => !c.ok).map(c => c.id),
        );
      }
    })
    .catch(err => {
      console.error(err);
      process.exit(1);
    });
}
