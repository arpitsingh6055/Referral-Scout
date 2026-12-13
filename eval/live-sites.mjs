/**
 * Live fill-rate audit on real, public application pages.
 *
 * It measures the page reader and the executor only, not ChatGPT: a fixed, rule-based answerer stands in for the
 * model so two runs differ only by the extension's code. For each page it injects dist/apply.js into an isolated
 * world (the same kind of world a content script runs in), opens the form, reads it, answers every field, fills it,
 * and then checks the page independently: a fresh read of the form plus a direct look at what each control shows.
 *
 * It never presses Submit. Nothing is sent to any employer.
 *
 *   node eval/live-sites.mjs [--only greenhouse] [--headed] [--shots] [--out eval/results/live-before.json]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const argv = process.argv.slice(2);
const arg = flag => {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
};
const ONLY = arg('--only');
const HEADED = argv.includes('--headed');
const SHOTS = argv.includes('--shots');
const OUT = arg('--out') ?? 'eval/results/live-latest.json';
// --dump DIR: save each page's read (fields and whole-page HTML) for a real ChatGPT run, without filling.
// --plan DIR: fill with ChatGPT's answers from DIR/<slug>.plan.json instead of the rule-based answerer.
const DUMP = arg('--dump');
const PLAN = arg('--plan');
const slugOf = url =>
  url
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9]+/gi, '-')
    .slice(0, 80);
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const APPLY_JS = fs.readFileSync(path.resolve('dist/apply.js'), 'utf8');
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Real pages, found through each ATS's public job API on 7 Dec 2026. Override with eval/live-sites.json. */
const DEFAULT_SITES = [
  { ats: 'greenhouse', url: 'https://job-boards.greenhouse.io/figma/jobs/5426468004' },
  { ats: 'greenhouse', url: 'https://job-boards.greenhouse.io/figma/jobs/5579204004' },
  { ats: 'lever', url: 'https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply' },
  { ats: 'lever', url: 'https://jobs.lever.co/spotify/a7434f24-4a92-4771-9a5e-82d3f73da02f/apply' },
  { ats: 'ashby', url: 'https://jobs.ashbyhq.com/ramp/34413f8d-26bf-4bbc-8ade-eb309a0e2245/application' },
  { ats: 'ashby', url: 'https://jobs.ashbyhq.com/notion/939da8ac-3f55-4e23-8b13-ed4867a8f4e0/application' },
  { ats: 'smartrecruiters', url: 'https://jobs.smartrecruiters.com/BoschGroup/744000165773689' },
  { ats: 'smartrecruiters', url: 'https://jobs.smartrecruiters.com/Equinox/744000165766809' },
  { ats: 'workable', url: 'https://apply.workable.com/huggingface/j/2F83B48969/apply/' },
  // Keka (common in India): its only resume box also says it auto-fills the form.
  { ats: 'keka', url: 'https://nutrabay.keka.com/careers/applyjob/149126' },
];
const listFile = path.resolve(arg('--sites') ?? 'eval/live-sites.json');
const SITES = (fs.existsSync(listFile) ? JSON.parse(fs.readFileSync(listFile, 'utf8')) : DEFAULT_SITES).filter(
  s => !ONLY || s.ats === ONLY || s.url.includes(ONLY),
);

/* ---------- a fixed answerer standing in for ChatGPT ---------- */
const P = {
  first: 'Test',
  last: 'Candidate',
  email: 'test.candidate@example.com',
  phone: '+91 98765 43210',
  linkedin: 'https://www.linkedin.com/in/test-candidate',
  github: 'https://github.com/test-candidate',
  site: 'https://test-candidate.example.com',
  city: 'Bengaluru',
  country: 'India',
  company: 'Acme Software',
  title: 'Software Engineer',
  school: 'Indian Institute of Technology',
};
const PLACEHOLDER = /^(select|choose|--|please select|select one|select\.\.\.|none)\b/i;
function pickOption(label, options) {
  const opts = (options ?? []).filter(o => o && !PLACEHOLDER.test(o));
  if (!opts.length) return null;
  const find = re => opts.find(o => re.test(o));
  const l = label.toLowerCase();
  if (/gender|race|ethnic|veteran|disabilit|hispanic|latino|sexual|orientation|pronoun|transgender/.test(l))
    return find(/decline|prefer not|don.?t wish|not to (say|disclose|answer)|i do not want/i) ?? opts[opts.length - 1];
  if (/sponsor|visa/.test(l)) return find(/^no\b/i) ?? opts[0];
  if (/authori[sz]ed|eligib|legally|right to work|permit/.test(l)) return find(/^yes\b/i) ?? opts[0];
  if (/country|nationality|citizenship/.test(l)) return find(/^india\b/i) ?? opts[0];
  if (/hear about|source|how did you/.test(l)) return find(/linkedin/i) ?? opts[0];
  if (/state|province/.test(l)) return find(/karnataka/i) ?? opts[0];
  if (/city|location/.test(l)) return find(/bengaluru|bangalore/i) ?? opts[0];
  return find(/^yes\b/i) ?? opts[0];
}
function textFor(label, kind) {
  const l = label.toLowerCase();
  if (/first.*name|given name|forename/.test(l)) return P.first;
  if (/last.*name|surname|family name/.test(l)) return P.last;
  if (/preferred.*name/.test(l)) return P.first;
  if (/\bname\b/.test(l) && !/company|employer|school|university|reference|manager/.test(l)) return `${P.first} ${P.last}`;
  if (kind === 'email' || /e-?mail/.test(l)) return P.email;
  if (kind === 'tel' || /phone|mobile|contact number/.test(l)) return P.phone;
  if (/linkedin/.test(l)) return P.linkedin;
  // Answers as ChatGPT gives them for a candidate with no such profile or a plain list, not a placeholder "Yes".
  if (/facebook|twitter|\bx\b \(formerly|instagram/.test(l)) return null;
  if (/skill/.test(l)) return 'Product Management, SQL';
  if (/street|address line/.test(l)) return '12 MG Road';
  if (/state|province/.test(l)) return 'Karnataka';
  if (/major|department|field of study|specialization/.test(l)) return 'Computer Science';
  if (/\bdegree\b/.test(l)) return 'B.Tech';
  if (/github/.test(l)) return P.github;
  if (kind === 'url' || /website|portfolio|url|link/.test(l)) return P.site;
  if (/country/.test(l)) return P.country;
  if (/city|location|where.*based|address/.test(l)) return P.city;
  if (/zip|postal|pin ?code/.test(l)) return '560001';
  if (/company|employer|organi[sz]ation/.test(l)) return P.company;
  if (/title|position|role/.test(l)) return P.title;
  if (/school|university|college|institution/.test(l)) return P.school;
  if (/salary|ctc|compensation|pay/.test(l)) return kind === 'number' ? '2000000' : '20 LPA';
  if (/notice/.test(l)) return kind === 'number' ? '30' : '30 days';
  if (/year|experience/.test(l) && kind === 'number') return '3';
  if (kind === 'number') return '3';
  if (kind === 'date') return '2027-01-15';
  if (kind === 'textarea' || kind === 'richtext')
    return 'I build reliable backend systems and enjoy working closely with product teams. This role matches my experience well.';
  return 'Yes';
}
function answer(field) {
  const { kind, label = '', options } = field;
  if (field.sensitive) return null;
  if (kind === 'file') return { file: true };
  if (kind === 'checkbox') return 'true';
  if (kind === 'checkboxes') return options?.length ? [pickOption(label, options) ?? options[0]] : null;
  if (kind === 'select' || kind === 'radio') return pickOption(label, options) ?? (options?.[0] || null);
  if (kind === 'combobox') return pickOption(label, options) ?? textFor(label, 'text');
  return textFor(label, kind);
}
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF',
).toString('base64');

/* ---------- independent check of what the page now shows ---------- */
// Runs in the page. Reads each control directly, not through the extension's own bookkeeping.
const VERIFY = `(wanted) => {
  const clean = s => (s || '').replace(/\\s+/g, ' ').trim();
  const lc = s => clean(s).toLowerCase();
  const digits = s => (s || '').replace(/\\D+/g, '');
  const deep = (root, sel, out = []) => { out.push(...root.querySelectorAll(sel)); for (const h of root.querySelectorAll('*')) if (h.shadowRoot) deep(h.shadowRoot, sel, out); return out; };
  const byId = id => deep(document, '[data-rs-id="' + id + '"]')[0];
  const labelText = el => {
    const parts = [];
    if (el.labels) for (const l of el.labels) parts.push(l.textContent);
    parts.push(el.closest('label')?.textContent, el.getAttribute('aria-label'), el.value);
    return lc(parts.filter(Boolean).join(' '));
  };
  const matches = (shown, want) => {
    const s = lc(shown), w = lc(want);
    if (!w) return !!s;
    if (s === w || s.includes(w) || (s && w.includes(s) && s.length > 1)) return true;
    if (digits(w).length >= 6 && digits(s).endsWith(digits(w).slice(-8))) return true;
    return false;
  };
  const out = {};
  for (const w of wanted) {
    const el = byId(w.id);
    // An upload field a site replaces with the file's name once it has the file.
    if (!el && w.kind === 'file') { const ok = lc(document.body.innerText).includes('test_candidate_resume'); out[w.id] = { ok, shown: ok ? 'file name shown' : '' }; continue; }
    if (!el) { out[w.id] = { ok: false, why: 'gone' }; continue; }
    const want = Array.isArray(w.value) ? w.value[0] : w.value;
    // A field another answer switched off ("To" date once "Currently pursuing" is ticked) is right to stay empty.
    if (el.closest('[aria-disabled="true"], [disabled], [class*="disabled" i]')) { out[w.id] = { ok: true, shown: '(switched off by another answer)' }; continue; }
    let ok = false, shown = '';
    if (w.kind === 'file') {
      const near = (() => { let b = el; for (let i = 0; i < 5 && b.parentElement; i++) b = b.parentElement; return lc(b.textContent); })();
      ok = (el.files && el.files.length > 0) || near.includes('test_candidate') || near.includes('resume.pdf');
      shown = el.files?.[0]?.name || '';
    } else if (el instanceof HTMLSelectElement) {
      shown = el.selectedOptions[0]?.textContent || ''; ok = el.selectedIndex >= 0 && !!el.value && matches(shown, want);
    } else if (el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox')) {
      const group = el.name ? deep(document, 'input[type="' + el.type + '"][name="' + CSS.escape(el.name) + '"]') : [el];
      if (w.kind === 'checkbox') { ok = el.checked === (want === 'true'); shown = String(el.checked); }
      else { const on = group.filter(g => g.checked); shown = on.map(labelText).join('|'); ok = on.some(g => matches(labelText(g), want)); }
    } else if (el.matches('button[aria-pressed], [role="button"][aria-pressed], button[data-option]')) {
      const on = [...el.parentElement.children].filter(b => b.getAttribute('aria-pressed') === 'true');
      shown = on.map(b => b.textContent).join('|'); ok = on.some(b => matches(b.textContent, want));
    } else if (el.getAttribute('role') === 'radio' || el.getAttribute('role') === 'checkbox' || el.getAttribute('role') === 'switch') {
      let box = el.parentElement; for (let i = 0; i < 5 && box && box.querySelectorAll('[role="' + el.getAttribute('role') + '"]').length < 2; i++) box = box.parentElement;
      const group = box ? [...box.querySelectorAll('[role="' + el.getAttribute('role') + '"]')] : [el];
      const on = group.filter(g => g.getAttribute('aria-checked') === 'true');
      if (w.kind === 'checkbox') { ok = (el.getAttribute('aria-checked') === 'true') === (want === 'true'); }
      else { shown = on.map(g => g.getAttribute('aria-label') || g.textContent).join('|'); ok = on.some(g => matches(g.getAttribute('aria-label') || g.textContent, want)); }
    } else if ('value' in el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
      shown = el.value;
      ok = matches(shown, want);
      // A tag box empties itself once each typed item becomes a tag in the list around it: every item must be there.
      if (!ok && !el.value && /,/.test(want)) {
        const list = el.parentElement?.closest('ul, ol, [class*="tag" i], [class*="chip" i], [class*="token" i], [class*="skill" i]');
        const items = want.split(/\\s*,\\s*/).filter(Boolean);
        if (list && items.every(i => lc(list.innerText).includes(lc(i)))) { ok = true; shown = clean(list.innerText).slice(0, 80); }
      }
      if (!ok && w.kind === 'combobox') {
        // A custom dropdown shows its choice beside a now-empty search box.
        let box = el; for (let i = 0; i < 5 && box.parentElement; i++) { box = box.parentElement; if (matches(box.innerText, want)) { ok = true; shown = clean(box.innerText).slice(0, 80); break; } if (box.matches('form, fieldset, [role="group"]')) break; }
      }
    } else {
      shown = clean(el.innerText || el.textContent); ok = matches(shown, want);
    }
    const invalid = el.getAttribute('aria-invalid') === 'true';
    out[w.id] = { ok, shown: clean(shown).slice(0, 80), ...(invalid ? { invalid: true } : {}) };
  }
  return out;
}`;

/* ---------- Chrome over the DevTools protocol ---------- */
class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Set();
    this.open = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const m = JSON.parse(String(ev.data));
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? p.rej(new Error(`${p.method}: ${m.error.message}`)) : p.res(m.result);
      } else for (const h of this.handlers) h(m);
    });
  }
  send(method, params = {}, sessionId, timeout = 30000) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        rej(new Error(`timeout ${method}`));
      }, timeout);
      this.pending.set(id, {
        method,
        res: v => (clearTimeout(t), res(v)),
        rej: e => (clearTimeout(t), rej(e)),
      });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
}
async function launch() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-live-'));
  const proc = spawn(
    CHROME,
    [
      ...(HEADED ? ['--window-position=-2400,0'] : ['--headless=new']),
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      '--window-size=1366,900',
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const ws = await new Promise((res, rej) => {
    let err = '';
    const t = setTimeout(() => rej(new Error('Chrome did not start')), 20000);
    proc.stderr.on('data', c => {
      err += c;
      const m = /DevTools listening on (ws:\S+)/.exec(err);
      if (m) (clearTimeout(t), res(m[1]));
    });
  });
  const cdp = new Cdp(ws);
  await cdp.open;
  return {
    cdp,
    close: async () => {
      try {
        proc.kill();
      } catch {}
      await sleep(500);
      fs.rmSync(profile, { recursive: true, force: true });
    },
  };
}

async function inTab(cdp, url, fn) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: s } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  try {
    await cdp.send('Page.enable', {}, s);
    await cdp.send('Runtime.enable', {}, s);
    await cdp
      .send(
        'Network.setUserAgentOverride',
        {
          userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
        },
        s,
      )
      .catch(() => {});
    await cdp.send('Page.navigate', { url }, s);
    await sleep(6000);
    return await fn(s);
  } finally {
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
  }
}
/** A fresh isolated world with the extension's page script in it (re-made after any navigation). */
async function world(cdp, s) {
  const { frameTree } = await cdp.send('Page.getFrameTree', {}, s);
  const { executionContextId } = await cdp.send(
    'Page.createIsolatedWorld',
    { frameId: frameTree.frame.id, worldName: 'rs_live', grantUniveralAccess: false },
    s,
  );
  const r = await cdp.send('Runtime.evaluate', { expression: APPLY_JS, contextId: executionContextId }, s);
  if (r.exceptionDetails) throw new Error(`inject: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  const call = async (expr, timeout = 60000) => {
    const res = await cdp.send(
      'Runtime.evaluate',
      { expression: expr, contextId: executionContextId, awaitPromise: true, returnByValue: true },
      s,
      timeout,
    );
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
    return res.result.value;
  };
  return { call, url: frameTree.frame.url };
}

async function auditOne(cdp, site) {
  return inTab(cdp, site.url, async s => {
    let w = await world(cdp, s);
    await w.call('__referralScoutApply.dismissCookies()').catch(() => {});
    let state = await w.call('__referralScoutApply.waitForForm ? __referralScoutApply.waitForForm(5000) : "form"').catch(() => 'timeout');
    let scan = await w.call('__referralScoutApply.scan()');
    if (scan.form.length < 3) {
      const opened = await w.call('__referralScoutApply.openApplication(true)').catch(() => 'none');
      if (opened === 'opened') {
        await sleep(6000);
        w = await world(cdp, s);
        await w.call('__referralScoutApply.dismissCookies()').catch(() => {});
        state = await w.call('__referralScoutApply.waitForForm(8000)').catch(() => 'timeout');
        scan = await w.call('__referralScoutApply.scan()');
      }
    }
    // A form inside a frame from another site (Greenhouse embedded on a careers page): read the frame on its own.
    if (scan.form.length < 3 && scan.frames?.length) {
      const frame = scan.frames.find(f => /greenhouse|lever|ashby|workable|smartrecruiters|icims|myworkday/.test(f));
      if (frame) {
        await cdp.send('Page.navigate', { url: frame }, s);
        await sleep(6000);
        w = await world(cdp, s);
        scan = await w.call('__referralScoutApply.scan()');
      }
    }
    // As ChatGPT does for a candidate with a degree: one education entry opened when the form offers to add one.
    const addEdu = (scan.actions ?? []).find(x => /education|school|college|degree|qualification/i.test(x.label));
    if (addEdu && !scan.form.some(f => /college|university|school|degree|qualification/i.test(f.label))) {
      const pressed = await w.call(`__referralScoutApply.press(${JSON.stringify(addEdu.id)})`).catch(() => false);
      if (process.env.RS_DEBUG) console.log('add', addEdu.label, pressed);
      await sleep(1500);
      scan = await w.call('__referralScoutApply.scan()');
    }
    // The same as the extension's own read: dropdowns with no options shown are opened once and read.
    const hasHarvest = await w.call('typeof __referralScoutApply.harvestOptions === "function"');
    if (
      hasHarvest &&
      scan.form.some(
        f => (f.kind === 'combobox' || f.widget === 'aria-listbox' || f.widget === 'aria-combobox') && !f.options?.length && !f.value,
      )
    ) {
      const got = await w.call('__referralScoutApply.harvestOptions()', 90000).catch(e => (console.log('harvest failed', e.message), []));
      if (process.env.RS_DEBUG) console.log('harvest', JSON.stringify(got).slice(0, 600));
      if (got.length) scan = await w.call('__referralScoutApply.scan()');
    }
    if (state === 'login' || (await w.call('__referralScoutApply.signIn()').catch(() => false)))
      return { ...site, blocked: 'sign-in required', seen: scan.form.length };
    if (DUMP) {
      const html = await w.call('__referralScoutApply.pageHtml ? __referralScoutApply.pageHtml() : ""');
      fs.mkdirSync(DUMP, { recursive: true });
      fs.writeFileSync(path.join(DUMP, `${slugOf(site.url)}.json`), JSON.stringify({ site, scan, html }));
      return { ...site, dumped: scan.form.length };
    }
    const planPath = PLAN ? path.join(PLAN, `${slugOf(site.url)}.plan.json`) : '';
    if (PLAN && !fs.existsSync(planPath)) return { ...site, skipped: 'no ChatGPT plan for this page' };
    const plan = PLAN ? JSON.parse(fs.readFileSync(planPath, 'utf8')) : null;
    // Field ids are made fresh on each page load, so ChatGPT's answers are matched to this load by label, kind and order.
    const keyed = form => {
      const seen = new Map();
      return new Map(
        form.map(f => {
          const k = `${f.kind}|${f.label}`;
          const n = (seen.get(k) ?? 0) + 1;
          seen.set(k, n);
          return [f.id, `${k}#${n}`];
        }),
      );
    };
    let planned = null,
      planFiles = null;
    if (plan) {
      const dumped = JSON.parse(fs.readFileSync(path.join(PLAN, `${slugOf(site.url)}.json`), 'utf8')).scan.form;
      const oldKey = keyed(dumped),
        newKey = keyed(scan.form);
      const byKey = new Map([...newKey].map(([id, k]) => [k, id]));
      const move = id => byKey.get(oldKey.get(id));
      planned = new Map(plan.fill.map(x => [move(x.id), x.value]).filter(([id]) => id));
      planFiles = new Set(plan.files.map(x => move(x.id)).filter(Boolean));
    }
    const answers = [];
    const files = [];
    for (const f of scan.form) {
      const a = plan ? (planFiles.has(f.id) ? { file: true } : planned.get(f.id)) : answer(f);
      if (a === null || a === undefined) continue;
      if (a && typeof a === 'object' && a.file) {
        files.push({ id: f.id, name: 'Test_Candidate_Resume.pdf', type: 'application/pdf', data: PDF });
        answers.push({ id: f.id, kind: 'file', value: 'Test_Candidate_Resume.pdf', label: f.label, required: f.required });
      } else answers.push({ id: f.id, kind: f.kind, value: a, label: f.label, required: f.required, widget: f.widget });
    }
    const t0 = Date.now();
    const items = answers.filter(a => a.kind !== 'file').map(({ id, kind, value }) => ({ id, kind, value }));
    const results = await w.call(`__referralScoutApply.fill(${JSON.stringify(items)}, ${JSON.stringify(files)})`, 240000);
    const ms = Date.now() - t0;
    await sleep(800);
    const check = await w.call(`(${VERIFY})(${JSON.stringify(answers.map(({ id, kind, value }) => ({ id, kind, value })))})`);
    const reread = await w.call('__referralScoutApply.scan()');
    const rereadById = new Map(reread.form.map(f => [f.id, f]));
    const selfOk = new Map(results.map(r => [r.id, r]));
    const rows = answers.map(a => {
      const c = check[a.id] ?? { ok: false, why: 'unchecked' };
      const again = rereadById.get(a.id);
      return {
        label: a.label?.slice(0, 70),
        kind: a.kind,
        widget: a.widget,
        required: a.required,
        wanted: Array.isArray(a.value) ? a.value.join(', ') : a.value,
        ok: !!c.ok,
        shown: c.shown,
        invalid: c.invalid,
        selfReported: selfOk.get(a.id)?.ok ?? null,
        note: selfOk.get(a.id)?.note,
        rereadValue: again?.value ?? '',
      };
    });
    let shot;
    if (SHOTS) {
      const img = await cdp
        .send('Page.captureScreenshot', { format: 'jpeg', quality: 60, captureBeyondViewport: true }, s)
        .catch(() => null);
      if (img) {
        shot = path.resolve(`eval/results/shots/${site.ats}-${Buffer.from(site.url).toString('base64url').slice(-16)}.jpg`);
        fs.mkdirSync(path.dirname(shot), { recursive: true });
        fs.writeFileSync(shot, Buffer.from(img.data, 'base64'));
      }
    }
    const ok = rows.filter(r => r.ok).length;
    const req = rows.filter(r => r.required);
    return {
      ...site,
      landed: w.url,
      seen: scan.form.length,
      answered: rows.length,
      filled: ok,
      rate: rows.length ? +(ok / rows.length).toFixed(3) : null,
      requiredFilled: `${req.filter(r => r.ok).length}/${req.length}`,
      falseOk: rows.filter(r => r.selfReported && !r.ok).length,
      fillMs: ms,
      rows,
      ...(shot ? { shot } : {}),
    };
  });
}

const { cdp, close } = await launch();
const report = { at: new Date().toISOString(), version: JSON.parse(fs.readFileSync('manifest.json', 'utf8')).version, sites: [] };
for (const site of SITES) {
  process.stdout.write(`${site.ats.padEnd(16)} ${site.url.slice(0, 90)} ... `);
  try {
    const r = await auditOne(cdp, site);
    report.sites.push(r);
    console.log(
      r.blocked
        ? `BLOCKED (${r.blocked})`
        : `${r.filled}/${r.answered} filled, required ${r.requiredFilled}, self-reported-but-wrong ${r.falseOk}`,
    );
  } catch (e) {
    report.sites.push({ ...site, error: String(e.message ?? e).slice(0, 300) });
    console.log(`ERROR ${String(e.message ?? e).slice(0, 160)}`);
  }
}
await close();
const byAts = {};
for (const r of report.sites) {
  const a = (byAts[r.ats] ??= { answered: 0, filled: 0, pages: 0, errors: 0 });
  a.pages++;
  if (r.error || r.blocked) a.errors++;
  a.answered += r.answered ?? 0;
  a.filled += r.filled ?? 0;
}
report.byAts = Object.fromEntries(
  Object.entries(byAts).map(([k, v]) => [k, { ...v, rate: v.answered ? +(v.filled / v.answered).toFixed(3) : null }]),
);
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log('\n', report.byAts);
console.log(`Wrote ${OUT}`);
