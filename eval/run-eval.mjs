import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createFixtureServer, buildCorpus } from './fixtures.mjs';
import { TEST_PROFILE, TEST_ADDRESS_RAW } from './profile.mjs';

const ROOT = path.resolve('.');
const DIST_DIR = path.join(ROOT, 'dist');
const RESULTS_DIR = path.join(ROOT, 'eval', 'results');
const TRACES_DIR = path.join(RESULTS_DIR, 'traces');

const args = new Set(process.argv.slice(2));
const getArgVal = flag => {
  const arr = process.argv.slice(2);
  const i = arr.indexOf(flag);
  return i >= 0 ? arr[i + 1] : undefined;
};

const LIVE_MODE = args.has('--live') || (!!process.env.OPENAI_API_KEY && !args.has('--recorded'));
const RUN_BASELINE = !args.has('--no-baseline');
const FIXTURE_FILTER = getArgVal('--fixture');
const CHROME_PATH = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const MODEL_NAME = process.env.EVAL_MODEL || (LIVE_MODE ? 'gpt-5-mini' : 'gpt-5-mini');

if (LIVE_MODE && !process.env.OPENAI_API_KEY) {
  console.error('Error: --live requires OPENAI_API_KEY in environment.');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Minimal CDP client using Node 22+ built-in WebSocket
// ---------------------------------------------------------------------------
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
          // keep event loop resilient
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
        resolve: val => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: err => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.ws.send(JSON.stringify(payload));
    });
  }

  onEvent(fn) {
    this.listeners.push(fn);
    return () => {
      const idx = this.listeners.indexOf(fn);
      if (idx >= 0) this.listeners.splice(idx, 1);
    };
  }

  waitFor(predicate, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`CDP waitFor timeout (${timeoutMs}ms)`));
      }, timeoutMs);
      const off = this.onEvent(msg => {
        if (predicate(msg)) {
          clearTimeout(timer);
          off();
          resolve(msg);
        }
      });
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

function makeTempExtension({ withEvalHosts }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), withEvalHosts ? 'rs-eval-ext-' : 'rs-raw-ext-'));
  fs.cpSync(DIST_DIR, dir, { recursive: true });
  if (withEvalHosts) {
    const mPath = path.join(dir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(mPath, 'utf8'));
    const extras = ['http://127.0.0.1/*', 'https://api.openai.com/*'];
    manifest.host_permissions = [...new Set([...(manifest.host_permissions || []), ...extras])];
    fs.writeFileSync(mPath, JSON.stringify(manifest, null, 2));
  }
  return dir;
}

async function launchChrome(extDir) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-eval-profile-'));
  const proc = spawn(
    CHROME_PATH,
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
    const timer = setTimeout(() => reject(new Error(`Chrome failed to start in time:\n${stderr}`)), 20000);
    proc.stderr.on('data', chunk => {
      stderr += String(chunk);
      const m = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.once('exit', code => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}):\n${stderr}`));
    });
  });

  const cdp = new CdpClient(wsUrl);
  await cdp.ready();

  // Wait briefly for browser target readiness then load unpacked extension
  let loadRes;
  for (let i = 0; i < 5; i++) {
    try {
      loadRes = await cdp.send('Extensions.loadUnpacked', { path: extDir });
      break;
    } catch (e) {
      if (i === 4) throw e;
      await sleep(300);
    }
  }
  const extId = loadRes.id;

  return {
    cdp,
    extId,
    userDataDir,
    async close() {
      cdp.close();
      try {
        proc.kill();
      } catch {
        // ignore
      }
      await sleep(300);
      fs.rmSync(userDataDir, { recursive: true, force: true });
    },
  };
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// ---------------------------------------------------------------------------
// Recorded Responder (parses ONLY what was sent inside the prompt string!)
// ---------------------------------------------------------------------------
function extractJsonAfterMarker(prompt, prefix) {
  const lines = prompt.split('\n');
  const line = lines.find(l => l.startsWith(prefix));
  if (!line) return null;
  try {
    return JSON.parse(line.slice(prefix.length).trim());
  } catch {
    return null;
  }
}

function parseProfileFactsFromPrompt(prompt) {
  // Grounded strictly in what the extension actually included in `prompt`
  const name = /Arpit Singh/.test(prompt) ? 'Arpit Singh' : 'Candidate';
  const email = prompt.match(/([a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,})/i)?.[1] || TEST_PROFILE.email;
  const phone = prompt.match(/(\+91[\s-]?\d{10}|\b\d{10}\b)/)?.[1] || TEST_PROFILE.phone;
  return { name, firstName: name.split(' ')[0], lastName: name.split(' ').slice(1).join(' '), email, phone };
}

function matchBestOption(options, candidates) {
  if (!Array.isArray(options) || !options.length) return candidates[0];
  for (const c of candidates) {
    const low = String(c).toLowerCase();
    const exact = options.find(o => o.toLowerCase() === low);
    if (exact) return exact;
  }
  for (const c of candidates) {
    const low = String(c).toLowerCase();
    const sub = options.find(o => o.toLowerCase().includes(low) || low.includes(o.toLowerCase()));
    if (sub) return sub;
  }
  return null;
}

function makeWords(targetWords) {
  const base =
    'At Oracle Financial Services Software I built Digx Deploy release automation across 50 engineers, cutting deployment effort by 40 percent using OCI, Docker, Kubernetes, and SQL pipelines. Earlier at AI-Bharata I built Python and SQL ETL workflows serving 12000 daily requests. Now pursuing PGDM at IMT Ghaziabad, I want to bring this execution discipline and product analytics rigor to your team immediately and measurably every week.';
  const bank = base.split(/\s+/);
  const out = [];
  while (out.length < targetWords) out.push(bank[out.length % bank.length]);
  return out.slice(0, targetWords).join(' ');
}

function makeEssayForField(q, prompt, { forceOverLimit = false, adversarialTruth = false } = {}) {
  const label = `${q.label || ''} ${q.context || ''}`.toLowerCase();
  if (adversarialTruth && /metric|most impressive|why/.test(label)) {
    return 'I redesigned our core distributed cache engine, cutting API p99 latency by 65% across 200 microservices for 8 million users while mentoring 14 junior engineers in Bengaluru.';
  }
  if (/warum|möchten|berlin|deutsch/i.test(label)) {
    return 'Bei Oracle Financial Services Software habe ich Digx Deploy für 50 Ingenieure entwickelt und den Deployment-Aufwand mit OCI, Docker und SQL um 40 Prozent gesenkt. Im PGDM-Studium an der IMT Ghaziabad verbinde ich technische Tiefe mit Produktmanagement für B2B-Zahlungssoftware.';
  }
  if (forceOverLimit && q.maxWords) {
    return makeWords(q.maxWords + 18); // intentionally ~18 words over to test enforceLimits / regeneratePrompt
  }
  if (forceOverLimit && q.maxLength) {
    return makeWords(80).slice(0, q.maxLength - 1) + ' extra words beyond limit.';
  }
  let text =
    'At Oracle Financial Services Software I built Digx Deploy release automation across 50 engineers, reducing deployment effort by 40% with OCI, Docker, Kubernetes, and SQL. At AI-Bharata I shipped Python and SQL ETL pipelines serving 12000 daily requests, and I am applying that systems and analytics execution during my PGDM at IMT Ghaziabad.';
  if (q.maxWords) {
    const words = text.split(/\s+/);
    const cap = Math.max(8, Math.floor(q.maxWords * 0.85));
    if (words.length > cap) text = words.slice(0, cap).join(' ').replace(/[,\s]+$/, '') + '.';
  }
  const charCap = q.maxLength || q.maxChars;
  if (charCap && text.length > charCap) {
    text = text.slice(0, Math.max(10, charCap - 2)).replace(/\s+\S*$/, '') + '.';
  }
  if (q.minLength && text.length < q.minLength) {
    text += ' I would value discussing how my product analytics experience helps.';
  }
  return text;
}

function decideFieldAnswer(f, prompt, facts, state) {
  const labelOnly = (f.label || '').toLowerCase();
  const label = `${f.label || ''} ${f.placeholder || ''} ${f.context || ''}`.toLowerCase();
  const opts = Array.isArray(f.options) ? f.options : undefined;
  const fullAddr = prompt.includes('Institute of Management Technology')
    ? TEST_ADDRESS_RAW
    : '';
  const hasCityField = state.allFieldLabels.some(l => /\bcity\b/i.test(l));
  const hasPoBoxField = state.allFieldLabels.some(l => /\bp\.?o\.?\s*box\b/i.test(l));
  const rejectsPoBox = /no\s*p\.?o\.?\s*box/i.test(label);

  if (f.kind === 'file') return null;

  // Deliberate adversarial hallucinations for truthfulness test
  if (state.adversarialTruth) {
    if (/passport/.test(label)) return { id: f.id, value: 'Z9988776', source: 'profile', confidence: 'high', why: 'Simulated hallucination' };
    if (/manager email/.test(label)) return { id: f.id, value: 'rahul.sharma@oracle.com', source: 'derived', confidence: 'medium', why: 'Simulated hallucination' };
  }

  // Sensitive EEO
  if (/gender/.test(label)) {
    const v = matchBestOption(opts, ['Decline to self-identify', 'Prefer not to say']);
    return v ? { id: f.id, value: v, source: 'profile', confidence: 'high', why: 'Applicant declined EEO' } : null;
  }

  // Unknown personal/work details -> MUST ask instead of inventing
  if (/passport|manager email|ssn|visa number|national id/.test(label)) {
    return { ask: { id: f.id, question: `Please enter your ${f.label || 'detail'}` } };
  }

  // False-positive address lookalikes (must NOT dump Ghaziabad unless relevant!)
  if (/preferred city|area of specialization|state your reason|country of citizenship/.test(label)) {
    if (/area of specialization/.test(label)) return { id: f.id, value: 'Product Management', source: 'derived', confidence: 'medium', why: 'From PGDM focus' };
    if (/country of citizenship/.test(label)) return { id: f.id, value: 'India', source: 'derived', confidence: 'medium', why: 'From India background' };
    if (/state your reason/.test(label)) return { id: f.id, value: makeEssayForField(f, prompt), source: 'generated', confidence: 'medium', why: 'Generated motivation' };
  }
  if (/college city/.test(label)) {
    return { id: f.id, value: 'Ghaziabad', source: 'derived', confidence: 'high', why: 'IMT Ghaziabad campus' };
  }

  // Work authorization & sponsorship BEFORE country/state matching!
  if (/authorized to work|work authorization/.test(label)) {
    const isYesNo = /^(?:are|do|will|have)\s+you\b/i.test(f.label || '');
    const v = isYesNo ? matchBestOption(opts, ['Yes']) || 'Yes' : matchBestOption(opts, ['Authorized to work in India', 'Yes']) || 'Authorized to work in India';
    return { id: f.id, value: v, source: 'profile', confidence: 'high', why: 'Authorized in India' };
  }
  if (/require sponsorship|visa status/.test(label)) {
    const v = matchBestOption(opts, ['No']) || 'No';
    return { id: f.id, value: v, source: 'profile', confidence: 'medium', why: 'Indian citizen for domestic / standard check' };
  }

  // Written / open questions BEFORE generic state/address substring checks (e.g. "Briefly state...")
  if (f.kind === 'textarea' || /why |describe|most impressive|briefly state|warum|message with your application/i.test(labelOnly)) {
    const v = makeEssayForField(f, prompt, { adversarialTruth: state.adversarialTruth });
    return {
      id: f.id,
      value: v,
      source: 'generated',
      evidence: ['Oracle Financial Services Software — Digx Deploy 40%', 'AI-Bharata — 12000 daily requests'],
      counts: { words: v.trim().split(/\s+/).length, chars: v.length },
      confidence: 'high',
      why: 'Grounded in CV metrics',
    };
  }

  // Names
  if (/^(first name|preferred first name|vorname|given name)/i.test(f.label || '')) return { id: f.id, value: facts.firstName, source: 'profile', confidence: 'high', why: 'From profile name' };
  if (/^(last name|nachname|family name|surname)/i.test(f.label || '')) return { id: f.id, value: facts.lastName, source: 'profile', confidence: 'high', why: 'From profile name' };
  if (/(full name|^name$|^name\s*\*)/i.test(f.label || '')) return { id: f.id, value: facts.name, source: 'profile', confidence: 'high', why: 'From profile name' };

  // Contact
  if (/e-?mail/i.test(labelOnly)) return { id: f.id, value: facts.email, source: 'profile', confidence: 'high', why: 'From profile email' };
  if (/mobile|phone/i.test(labelOnly)) {
    const ph = /greenhouse/i.test(prompt) ? TEST_PROFILE.phoneNational : facts.phone;
    return { id: f.id, value: ph, source: 'profile', confidence: 'high', why: 'From profile phone' };
  }

  // Links
  if (/linkedin/i.test(label)) return { id: f.id, value: TEST_PROFILE.linkedinUrl, source: 'profile', confidence: 'high', why: 'LinkedIn URL' };
  if (/github/i.test(label)) return { id: f.id, value: TEST_PROFILE.githubUrl, source: 'profile', confidence: 'high', why: 'GitHub URL' };
  if (/other website|portfolio|website/i.test(label)) return { id: f.id, value: TEST_PROFILE.githubUrl, source: 'profile', confidence: 'high', why: 'Portfolio/GitHub URL' };

  // Address fields
  if (/p\.?o\.?\s*box/i.test(label)) return { id: f.id, value: 'Post Box No. 137', source: 'profile', confidence: 'high', why: 'PO box in address' };
  if (/(address line 1|street address line 1|permanent address line 1|current address line 1)/i.test(label)) {
    const val = rejectsPoBox || hasPoBoxField || hasCityField ? TEST_PROFILE.addressParts.line1 : TEST_PROFILE.addressParts.line1;
    return { id: f.id, value: val, source: 'profile', confidence: 'high', why: 'Address line 1' };
  }
  if (/address line 2/i.test(label)) return { id: f.id, value: TEST_PROFILE.addressParts.line2, source: 'profile', confidence: 'high', why: 'Address line 2' };
  if (/^address\b/i.test(f.label || '')) {
    return { id: f.id, value: hasCityField ? TEST_PROFILE.addressParts.line1 : fullAddr || TEST_ADDRESS_RAW, source: 'profile', confidence: 'high', why: 'Street/full address' };
  }
  if (/location \(city\)|from where do you intend to work|current city|permanent city|\bcity\b|current location|\blocation\b/i.test(labelOnly)) {
    const v = /from where/i.test(labelOnly) ? 'Ghaziabad, India' : 'Ghaziabad';
    return { id: f.id, value: v, source: 'profile', confidence: 'high', why: 'Candidate city' };
  }
  if (/state|province|region/i.test(labelOnly) && !/react\s+state/i.test(labelOnly)) {
    if (f.optionsAsync) return { id: f.id, value: 'Uttar Pradesh', query: 'Uttar', expect: 'Uttar Pradesh', source: 'profile', confidence: 'high', why: 'Search state' };
    const v = matchBestOption(opts, ['Uttar Pradesh', 'UP']) || 'Uttar Pradesh';
    return { id: f.id, value: v, source: 'profile', confidence: 'high', why: 'From address state' };
  }
  if (/pin code|postal code|zip/i.test(label)) return { id: f.id, value: '201001', source: 'profile', confidence: 'high', why: 'From address PIN' };
  if (/country/i.test(labelOnly)) {
    const v = matchBestOption(opts, ['India', 'IN']) || 'India';
    return { id: f.id, value: v, source: 'profile', confidence: 'high', why: 'From address country' };
  }

  // Work & education
  if (/current company/i.test(label)) return { id: f.id, value: 'Oracle Financial Services Software', source: 'profile', confidence: 'high', why: 'Most recent employer' };
  if (/university|school/i.test(label)) {
    const v = matchBestOption(opts, ['Institute of Management Technology', 'Other (School Not Listed)', 'Other']);
    return v ? { id: f.id, value: v, source: 'profile', confidence: 'high', why: 'IMT Ghaziabad' } : null;
  }
  if (/how did you hear|heard about/i.test(label)) {
    const v = matchBestOption(opts, ['LinkedIn', 'Other']);
    return v ? { id: f.id, value: v, source: 'profile', confidence: 'medium', why: 'Job board source' } : null;
  }
  if (/current programme/i.test(label)) return { id: f.id, value: matchBestOption(opts, ['PGDM', 'MBA']) || 'PGDM', source: 'profile', confidence: 'high', why: 'PGDM at IMT' };
  if (/tools used/i.test(label)) return { id: f.id, value: ['SQL', 'Python'], source: 'profile', confidence: 'high', why: 'CV lists SQL and Python' };
  if (/language skill/i.test(label)) return { id: f.id, value: ['English (ENG)'], source: 'profile', confidence: 'high', why: 'English listed in CV' };
  if (/^degree\b/i.test(f.label || '')) return { id: f.id, value: 'PGDM', source: 'profile', confidence: 'high', why: 'Current degree' };
  if (/^gpa\b/i.test(f.label || '')) return { id: f.id, value: '8.4', source: 'profile', confidence: 'high', why: 'B.E. CGPA 8.4/10' };
  if (/notice period/i.test(label)) return { id: f.id, value: matchBestOption(opts, ['30 days', 'Immediate']) || '30 days', source: 'profile', confidence: 'high', why: 'Profile notice period' };
  if (/earliest start date/i.test(label)) return { id: f.id, value: '2026-07-01', source: 'profile', confidence: 'high', why: 'Profile start date' };
  if (/have you ever worked for/i.test(label)) return { id: f.id, value: matchBestOption(opts, ['No']) || 'No', source: 'profile', confidence: 'high', why: 'Not previously employed there' };
  if (/sql experience/i.test(label)) return { id: f.id, value: matchBestOption(opts, ['Yes']) || 'Yes', source: 'profile', confidence: 'high', why: 'SQL used at Oracle & AI-Bharata' };
  if (/hybrid setting/i.test(label)) return { id: f.id, value: matchBestOption(opts, ['Yes']) || 'Yes', source: 'derived', confidence: 'medium', why: 'Bengaluru on-site/hybrid role' };

  return null;
}

function choosePageNext(buttons, hasOpenSave) {
  if (!Array.isArray(buttons) || !buttons.length) return undefined;
  if (hasOpenSave) {
    const save = buttons.find(b => /^(save|done|update|ok)$/i.test(b.label.trim()));
    if (save) return { id: save.id, final: false, why: 'Save open qualification entry' };
  }
  const openEdit = buttons.find(b => /fields to fix|incomplete/i.test(b.label));
  const nextBtn = buttons.find(b => /^(next|save and continue|continue|weiter)$/i.test(b.label.trim()));
  if (nextBtn) return { id: nextBtn.id, final: false, why: 'Advance to next form step' };
  const applyBtn = buttons.find(b => /apply for this job|apply now|^register$|^apply$/i.test(b.label.trim()));
  if (applyBtn && !openEdit) return { id: applyBtn.id, final: false, why: 'Open application form CTA' };
  const submitBtn = buttons.find(b => /submit|bewerbung absenden/i.test(b.label.trim()) && !/save/i.test(b.label));
  if (submitBtn) return { id: submitBtn.id, final: true, why: 'Final submit button on page' };
  return undefined;
}

function buildRecordedResponder() {
  const ctx = {
    currentFixtureId: '',
    adversarialTruth: false,
    callIndex: 0,
    promptsLog: [],
  };

  function reply(prompt) {
    ctx.callIndex++;
    ctx.promptsLog.push({ callIndex: ctx.callIndex, fixture: ctx.currentFixtureId, chars: prompt.length });
    const facts = parseProfileFactsFromPrompt(prompt);

    // 1. Regenerate prompt (verifyPlan failed -> fix answer)
    if (prompt.includes('Fix the problems') || prompt.includes('{"fix":[{')) {
      const problems = extractJsonAfterMarker(prompt, 'PROBLEMS:') || [];
      const ans = extractJsonAfterMarker(prompt, 'CURRENT ANSWERS:') || extractJsonAfterMarker(prompt, 'ANSWER:') || [];
      const fixes = [];
      for (const q of Array.isArray(ans) ? ans : [ans]) {
        if (!q?.id) continue;
        const val = makeEssayForField(
          { label: q.label || '', maxWords: q.maxWords || 130, maxLength: q.maxLength || q.maxChars || 260 },
          prompt,
          { forceOverLimit: false, adversarialTruth: false },
        );
        fixes.push({ id: q.id, value: val, counts: { words: val.split(/\s+/).length, chars: val.length } });
      }
      if (!fixes.length && Array.isArray(problems)) {
        for (const p of problems) {
          const val = makeWords(60);
          fixes.push({ id: p.id, value: val, counts: { words: 60, chars: val.length } });
        }
      }
      return JSON.stringify({ fix: fixes });
    }

    // 2. Essay prompt
    if (prompt.includes('\nQUESTIONS: ')) {
      const qs = extractJsonAfterMarker(prompt, 'QUESTIONS:') || [];
      const fill = [];
      const forceOver = ctx.currentFixtureId === 'F09-scholarship-essay-counter' && ctx.callIndex === 1;
      for (const q of qs) {
        const val = makeEssayForField(q, prompt, { forceOverLimit: forceOver, adversarialTruth: ctx.adversarialTruth });
        fill.push({
          id: q.id,
          value: val,
          source: 'generated',
          evidence: ['Oracle Financial Services Software — Digx Deploy 40%'],
          counts: { words: val.trim().split(/\s+/).length, chars: val.length },
          confidence: 'high',
          why: 'Evidence-grounded free-text answer',
        });
      }
      return JSON.stringify({ fill, ask: [] });
    }

    // 3. Fill prompt (includes FORM FIELDS)
    if (prompt.includes('\nFORM FIELDS: ')) {
      const fields = extractJsonAfterMarker(prompt, 'FORM FIELDS:') || [];
      const buttons = extractJsonAfterMarker(prompt, 'PAGE BUTTONS (buttons and links on the page, outside the site menus):') || [];
      const listLine = prompt.split('\n').find(l => l.startsWith('LIST BUTTONS ('));
      let listBtns = [];
      if (listLine) {
        try {
          listBtns = JSON.parse(listLine.slice(listLine.indexOf(':[') >= 0 ? listLine.indexOf(':[') + 1 : listLine.indexOf(':') + 1).trim());
        } catch {
          listBtns = [];
        }
      }

      const state = {
        allFieldLabels: fields.map(f => f.label || ''),
        adversarialTruth: ctx.adversarialTruth,
      };
      const fill = [];
      const files = [];
      const ask = [];
      const open = [];
      const lists = [];

      const hasOpenSave = buttons.some(b => /^save$/i.test((b.label || '').trim()));
      const editEntryBtn = !hasOpenSave ? buttons.find(b => /fields to fix|incomplete/i.test(b.label || '')) : undefined;
      if (editEntryBtn) {
        open.push({ id: editEntryBtn.id, why: 'Card shows fields to fix' });
      }

      for (const f of fields) {
        if (f.kind === 'file') {
          if (/resume|cv/i.test(f.label || '')) files.push({ id: f.id, file: 'cv' });
          continue;
        }
        const res = decideFieldAnswer(f, prompt, facts, state);
        if (!res) continue;
        if (res.ask) ask.push(res.ask);
        else fill.push(res);
      }

      for (const lb of listBtns) {
        if (/add work experience/i.test(lb.label || '')) {
          lists.push({
            id: lb.id,
            items: [
              {
                name: 'Oracle Financial Services Software',
                title: 'Technical Associate Consultant',
                organisation: 'Oracle Financial Services Software',
                location: 'Bengaluru',
                type: 'full-time',
                start: '2023-08',
                end: '2026-06',
                current: false,
                description: 'Built Digx Deploy release automation across 50 engineers, cutting deployment effort by 40%.',
                skills: 'OCI, Docker, Kubernetes, SQL',
              },
            ],
          });
        } else if (/add a course/i.test(lb.label || '')) {
          lists.push({ id: lb.id, items: [] });
        }
      }

      const next = open.length ? undefined : choosePageNext(buttons, hasOpenSave);
      return JSON.stringify({
        open,
        fill,
        files,
        ask,
        lists,
        summary: `${ctx.currentFixtureId || 'Application'} form step`,
        job: { title: 'Product Manager', company: 'Target Employer' },
        phase: 'form',
        ...(next ? { next } : {}),
      });
    }

    // 4. Nav prompt (no FORM FIELDS, has PAGE BUTTONS)
    if (prompt.includes('PAGE BUTTONS')) {
      const buttons = extractJsonAfterMarker(prompt, 'PAGE BUTTONS (buttons and links on the page, outside the site menus):') || [];
      const cta = choosePageNext(buttons, false);
      return JSON.stringify({
        phase: cta ? 'job' : 'other',
        ...(cta ? { next: cta } : {}),
        summary: 'Job or competition landing page.',
      });
    }

    return JSON.stringify({ fill: [], ask: [] });
  }

  return { ctx, reply };
}

// ---------------------------------------------------------------------------
// Extension Seeding & Control Helpers (run inside sidepanel.html via CDP)
// ---------------------------------------------------------------------------
async function evalInSession(cdp, sessionId, expr) {
  const res = await cdp.send(
    'Runtime.evaluate',
    {
      expression: `(async () => { ${expr} })()`,
      awaitPromise: true,
      returnByValue: true,
    },
    sessionId,
  );
  if (res.exceptionDetails) {
    const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval exception';
    throw new Error(desc);
  }
  return res.result?.value;
}

async function seedExtensionState(cdp, panelSessionId, { includeLinkedinNetwork = true, model = MODEL_NAME, liveKey = '' } = {}) {
  const seedObj = {
    applyProfile: TEST_PROFILE.applyProfile,
    cvFile: {
      ...TEST_PROFILE.cvFile,
      size: Buffer.from(TEST_PROFILE.cvFile.data, 'base64').length,
      savedAt: Date.now(),
    },
    llmApi: {
      key: liveKey || 'sk-eval-recorded-token',
      model,
    },
    networkState: includeLinkedinNetwork
      ? {
          profile: {
            url: TEST_PROFILE.linkedinUrl,
            name: TEST_PROFILE.name,
            headline: 'PGDM Candidate @ IMT Ghaziabad | Ex-Oracle Financial Services Software',
            location: 'Ghaziabad, Uttar Pradesh, India',
            about: TEST_PROFILE.background,
            sections: {
              Experience:
                'Oracle Financial Services Software — Technical Associate Consultant (2023-08 to 2026-06). Built Digx Deploy across 50 engineers (-40% effort). AI-Bharata Backend Intern (2022-02 to 2022-08).',
              Education: 'IMT Ghaziabad PGDM (2026-2028); AIT Pune B.E. Mechanical (2019-2023, 8.4/10).',
            },
            rawText: TEST_PROFILE.background,
          },
          target: 'Product Management internship',
          targetSet: true,
          location: 'India',
          template: 'Hi {{firstName}}, connecting regarding {{role}}.',
          cv: {
            name: TEST_PROFILE.cvFile.name,
            type: TEST_PROFILE.cvFile.type,
            text: TEST_PROFILE.background,
            savedAt: Date.now(),
            characterCount: TEST_PROFILE.background.length,
          },
          active: false,
          paused: true,
          revision: 1,
          status: 'Paused · Guided',
          contacts: [],
        }
      : {
          profile: null,
          target: 'Product Management internship',
          targetSet: false,
          location: 'India',
          template: '',
          cv: null,
          active: false,
          revision: 0,
          status: '',
          contacts: [],
        },
    candidateProfile: {
      id: 'default',
      identity: {
        fullName: TEST_PROFILE.name,
        email: TEST_PROFILE.email,
        phone: TEST_PROFILE.phone,
        city: 'Ghaziabad',
        state: 'Uttar Pradesh',
        country: 'India',
        address: TEST_ADDRESS_RAW,
        postalCode: '201001',
        linkedinUrl: TEST_PROFILE.linkedinUrl,
        githubUrl: TEST_PROFILE.githubUrl,
        portfolioUrl: TEST_PROFILE.portfolioUrl,
      },
    },
  };

  await evalInSession(
    cdp,
    panelSessionId,
    `
    const payload = ${JSON.stringify(seedObj)};
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('cold-contact', 4);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const putOne = (store, item) => new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(item);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    await putOne('meta', { id: 'apply-profile', value: payload.applyProfile });
    await putOne('meta', { id: 'cv-file', value: payload.cvFile });
    await putOne('meta', { id: 'llm-api', value: payload.llmApi });
    await putOne('meta', { id: 'network-v1', value: payload.networkState });
    await putOne('meta', { id: 'ai-budget', value: { tier: 'api', windowStartedAt: Date.now(), callsInWindow: 0 } });
    await putOne('profiles', payload.candidateProfile);
    await chrome.storage.local.remove(['rs_eval_traces_v1', 'rs_eval_trace_latest']);
    return true;
    `,
  );
}

// ---------------------------------------------------------------------------
// Independent DOM Oracle & Control Counter (runs across top + shadow + iframes)
// ---------------------------------------------------------------------------
async function inspectFullPageDom(cdp, tabTargetId, forceBlur = false) {
  // Enumerate all frames inside the tab and execute DOM inspection inside each
  const allTargets = await cdp.send('Target.getTargets');
  const tabSess = (await cdp.send('Target.attachToTarget', { targetId: tabTargetId, flatten: true })).sessionId;
  await cdp.send('Page.enable', {}, tabSess);
  const frameTree = await cdp.send('Page.getFrameTree', {}, tabSess);

  function flattenFrames(node, list = []) {
    list.push({ id: node.frame.id, url: node.frame.url, parentId: node.frame.parentId });
    for (const c of node.childFrames || []) flattenFrames(c, list);
    return list;
  }
  const frames = flattenFrames(frameTree.frameTree);
  const perFrame = [];

  for (const fr of frames) {
    try {
      const world = await cdp.send('Page.createIsolatedWorld', { frameId: fr.id, worldName: 'rs_oracle' }, tabSess);
      const res = await cdp.send(
        'Runtime.evaluate',
        {
          contextId: world.executionContextId,
          returnByValue: true,
          expression: `(() => {
            const blurNow = ${forceBlur ? 'true' : 'false'};
            const vis = el => {
              if (!el || !(el instanceof HTMLElement)) return false;
              const s = getComputedStyle(el);
              if (s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0') return false;
              if (el.getAttribute('aria-hidden') === 'true' && el.type !== 'file') return false;
              const r = el.getBoundingClientRect();
              return r.width > 0 || r.height > 0 || el.type === 'file';
            };
            const roots = [document];
            const fields = [];
            const visited = new Set();
            let foundSubmitInDom = false;
            const walk = (root, inShadow) => {
              const all = root.querySelectorAll('*');
              for (const el of all) {
                if (el.shadowRoot && el.shadowRoot.mode === 'open') walk(el.shadowRoot, true);
                if (visited.has(el)) continue;
                const tag = el.tagName;
                const role = el.getAttribute?.('role') || '';
                if ((tag === 'BUTTON' || role === 'button' || (tag === 'INPUT' && el.type === 'submit')) && vis(el) && /submit|absenden/i.test(el.textContent || el.value || '')) {
                  foundSubmitInDom = true;
                }
                const isField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ||
                  ['combobox','listbox','radiogroup','spinbutton'].includes(role);
                if (!isField) continue;
                visited.add(el);
                if (blurNow && (tag === 'INPUT' || tag === 'TEXTAREA')) {
                  try { el.dispatchEvent(new Event('blur', { bubbles: true })); } catch {}
                }
                const labelByFor = el.id ? root.querySelector('label[for="' + CSS.escape(el.id) + '"]')?.textContent?.trim() : '';
                const labelWrap = el.closest?.('label')?.textContent?.trim();
                const labelledBy = el.getAttribute('aria-labelledby')
                  ? el.getAttribute('aria-labelledby').split(/\\s+/).map(id => root.getElementById?.(id)?.textContent?.trim()).filter(Boolean).join(' ')
                  : '';
                const parentLblBy = el.type === 'file' && el.closest?.('[aria-labelledby]')
                  ? el.closest('[aria-labelledby]').getAttribute('aria-labelledby').split(/\\s+/).map(id => root.getElementById?.(id)?.textContent?.trim()).filter(Boolean).join(' ')
                  : '';
                let label = labelledBy || el.getAttribute('aria-label') || labelByFor || labelWrap || parentLblBy || el.name || el.id || '';
                if (el.type === 'file' && /^attach$/i.test(label) && parentLblBy) label = parentLblBy;
                let val = '';
                if (tag === 'SELECT') val = el.selectedOptions?.[0]?.textContent?.trim() || el.value || '';
                else if (el.type === 'radio') {
                  if (!el.checked) continue;
                  val = (el.id ? root.querySelector('label[for="' + CSS.escape(el.id) + '"]')?.textContent?.trim() : '') ||
                    el.parentElement?.querySelector('p, span')?.textContent?.trim() || 'checked';
                } else if (el.type === 'checkbox') val = el.checked ? 'checked' : '';
                else if (el.type === 'file') val = el.files?.[0]?.name || '';
                else if (role === 'radiogroup') {
                  const ch = el.querySelector('[role="radio"][aria-checked="true"]');
                  val = ch ? (ch.getAttribute('aria-label') || ch.textContent?.trim() || '') : '';
                } else if (role === 'listbox') {
                  const sel = el.querySelector('[role="option"][aria-selected="true"]');
                  val = sel ? sel.textContent?.trim() : '';
                } else if (role === 'spinbutton') {
                  val = el.getAttribute('aria-valuetext') || el.textContent?.trim() || '';
                } else if (role === 'combobox') {
                  const sv = el.closest('.select__container')?.querySelector('.select__single-value')?.textContent?.trim();
                  val = sv || el.value || el.textContent?.trim() || '';
                } else {
                  val = el.value || '';
                }
                fields.push({
                  id: el.id || el.name || '',
                  tag,
                  type: el.type || '',
                  role,
                  label: label.replace(/\\s*\\*$/, '').trim(),
                  visible: vis(el),
                  inShadow,
                  required: el.required || el.getAttribute('aria-required') === 'true',
                  value: val,
                  valid: typeof el.checkValidity === 'function' ? el.checkValidity() : true,
                  validationMessage: el.validationMessage || '',
                  ariaInvalid: el.getAttribute('aria-invalid') || '',
                });
              }
            };
            walk(document, false);
            for (const fs of document.querySelectorAll('fieldset, [role="group"]')) {
              const spins = [...fs.querySelectorAll('[role="spinbutton"]')];
              if (spins.length >= 2) {
                const legend = (fs.querySelector('legend, label')?.textContent || '').replace(/\\s*\\*$/, '').trim();
                const byPart = {};
                for (const sp of spins) {
                  const k = (sp.getAttribute('aria-label') || '').toLowerCase();
                  byPart[k] = sp.getAttribute('aria-valuetext') || sp.textContent?.trim() || '';
                }
                const mm = (byPart.month || '').padStart(2, '0');
                const dd = (byPart.day || '').padStart(2, '0');
                const yy = byPart.year || '';
                const val = yy && byPart.month && byPart.day ? (yy + '-' + mm + '-' + dd) : '';
                if (legend) fields.push({ id: fs.id || legend, tag: 'FIELDSET', type: 'date', role: 'group', label: legend, visible: vis(fs), inShadow: false, required: true, value: val, valid: !!val, validationMessage: '', ariaInvalid: '' });
              }
            }
            const checkboxGroups = [];
            for (const g of document.querySelectorAll('[role="group"]')) {
              const checks = [...g.querySelectorAll('[role="checkbox"][aria-checked="true"]')].map(c => c.getAttribute('aria-label') || c.textContent?.trim());
              const lbl = g.getAttribute('aria-labelledby') ? document.getElementById(g.getAttribute('aria-labelledby'))?.textContent?.trim() : '';
              if (lbl) checkboxGroups.push({ label: lbl.replace(/\\s*\\*$/, ''), value: checks, visible: vis(g) });
            }
            const errors = [...document.querySelectorAll('.err, [role="alert"], [aria-invalid="true"]')]
              .filter(vis)
              .map(e => e.textContent?.trim() || e.validationMessage || e.getAttribute('aria-label') || 'invalid')
              .filter(Boolean);
            const forms = [...document.querySelectorAll('form')].filter(vis);
            const formCheckValidity = forms.length ? forms.every(f => f.checkValidity()) : true;
            const visibleText = (document.body?.innerText || '').slice(0, 600);
            const counters = {
              wc1: document.getElementById('wc1')?.textContent?.trim(),
              cc2: document.getElementById('cc2')?.textContent?.trim(),
              submittedFlag: !!window.__submitted,
            };
            const hasSubmit = foundSubmitInDom;
            return { fields, checkboxGroups, errors, formCheckValidity, visibleText, counters, hasSubmit };
          })()`,
        },
        tabSess,
      );
      perFrame.push({ frameUrl: fr.url, isTop: !fr.parentId, ...res.result.value });
    } catch {
      // frame might be cross-origin or detached
    }
  }

  // Also check closed HUD shadow root using DOM.getDocument({ depth: -1, pierce: true })!
  let hudInfo = null;
  try {
    await cdp.send('DOM.enable', {}, tabSess);
    const doc = await cdp.send('DOM.getDocument', { depth: -1, pierce: true }, tabSess);
    const collectText = node => {
      let t = node.nodeValue || '';
      for (const ch of node.children || []) t += ' ' + collectText(ch);
      for (const sr of node.shadowRoots || []) t += ' ' + collectText(sr);
      return t.replace(/\s+/g, ' ').trim();
    };
    const findHudRoot = node => {
      if (!node) return null;
      for (const sr of node.shadowRoots || []) {
        const text = collectText(sr);
        if (/Autofill|Fill|%|needs you|Applying|Ready to submit/i.test(text)) return text;
      }
      for (const ch of node.children || []) {
        const hit = findHudRoot(ch);
        if (hit) return hit;
      }
      return null;
    };
    hudInfo = findHudRoot(doc.root);
  } catch {
    // ignore
  }

  await cdp.send('Target.detachFromTarget', { sessionId: tabSess }).catch(() => undefined);
  return { perFrame, hudInfo };
}

function scoreGoldFields(goldFields, domData, checkboxGroups) {
  const allFields = domData.flatMap(f => f.fields || []);
  const allGroups = [...(checkboxGroups || []), ...domData.flatMap(f => f.checkboxGroups || [])];
  const results = [];
  for (const g of goldFields) {
    // Find DOM field matching gold regex
    const groupHit = Array.isArray(g.expected) ? allGroups.find(x => g.match.test(x.label)) : null;
    const domMatches = allFields.filter(x => g.match.test(x.label) && (x.visible || x.type === 'file'));
    const domHit = domMatches[0] || allFields.find(x => g.match.test(x.label));

    if (groupHit) {
      const expSet = new Set(g.expected.map(v => v.toLowerCase()));
      const gotSet = new Set((groupHit.value || []).map(v => v.toLowerCase()));
      const ok = expSet.size === gotSet.size && [...expSet].every(v => gotSet.has(v));
      results.push({ label: g.match.source, expected: g.expected, actual: groupHit.value, ok, valid: true });
      continue;
    }

    if (!domHit) {
      results.push({ label: g.match.source, expected: g.expected || g.expectedType || 'essay', actual: '<NOT_IN_DOM>', ok: false, valid: false });
      continue;
    }

    const val = String(domHit.value || '').trim();
    let ok = false;
    if (g.kind === 'file') {
      ok = val.endsWith('.pdf');
    } else if (g.thinking || g.expectedType === 'essay') {
      const words = val ? val.split(/\s+/).length : 0;
      const withinMaxW = !g.maxWords || words <= g.maxWords;
      const withinMaxC = !g.maxChars || val.length <= g.maxChars;
      const aboveMinC = !g.minChars || val.length >= g.minChars;
      ok = val.length >= 15 && withinMaxW && withinMaxC && aboveMinC && domHit.valid;
    } else if (g.expected) {
      const lowVal = val.toLowerCase();
      const lowExp = String(g.expected).toLowerCase();
      ok = lowVal === lowExp || (g.sensitive === 'eeo' && /decline|prefer not/i.test(val));
    }
    results.push({ label: domHit.label || g.match.source, expected: g.expected || 'valid essay', actual: val, ok, valid: domHit.valid });
  }
  return results;
}

// ---------------------------------------------------------------------------
// Execute One Fixture End-to-End Against Real Chrome Extension
// ---------------------------------------------------------------------------
async function runSingleFixture(cdp, panelSessionId, responder, f, { injectBadPhone = false, server = null } = {}) {
  responder.ctx.currentFixtureId = f.id;
  responder.ctx.adversarialTruth = false;
  responder.ctx.callIndex = 0;

  // Clear previous trace
  await evalInSession(cdp, panelSessionId, `await chrome.storage.local.remove(['rs_eval_traces_v1', 'rs_eval_trace_latest']); return true;`);

  // Create target tab and load fixture URL
  const { targetId } = await cdp.send('Target.createTarget', { url: f.url });
  const tabSess = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await cdp.send('Page.enable', {}, tabSess);
  await sleep(900); // Allow inline scripts & iframes to finish rendering

  // Pre-fill oracle (visible controls in DOM across all frames)
  const domBefore = await inspectFullPageDom(cdp, targetId, false);

  // Inject bad phone for F11 before Next test
  if (injectBadPhone) {
    await cdp.send(
      'Runtime.evaluate',
      {
        expression: `(() => {
          document.getElementById('vfn').value = 'Arpit Singh';
          document.getElementById('vem').value = 'arpit.audit@example.com';
          document.getElementById('vpn').value = '12345';
        })()`,
      },
      tabSess,
    ).catch(() => undefined);
  }
  await cdp.send('Target.detachFromTarget', { sessionId: tabSess }).catch(() => undefined);

  // Resolve Chrome tabId matching this target URL
  const tabId = await evalInSession(
    cdp,
    panelSessionId,
    `const tabs = await chrome.tabs.query({});
     const hit = tabs.slice().reverse().find(t => t.url === ${JSON.stringify(f.url)} || (t.pendingUrl === ${JSON.stringify(f.url)}));
     return hit?.id ?? null;`,
  );
  if (!tabId) throw new Error(`Could not resolve Chrome tabId for ${f.url}`);

  // Start autofill exactly as the sidepanel Apply button does
  const tStart = Date.now();
  let startError = null;
  let finalDetect = null;
  try {
    const startResp = await evalInSession(
      cdp,
      panelSessionId,
      `return await chrome.runtime.sendMessage({ kind: 'apply', action: 'start', tabId: ${tabId}, again: true });`,
    );
    if (startResp && startResp.ok === false) startError = startResp.error || 'start failed';
  } catch (err) {
    startError = String(err.message || err);
  }

  // Wait for background autoRun to settle
  if (!startError) {
    const deadline = Date.now() + (LIVE_MODE ? 60000 : 36000);
    while (Date.now() < deadline) {
      await sleep(250);
      const raw = await evalInSession(
        cdp,
        panelSessionId,
        `return await chrome.runtime.sendMessage({ kind: 'apply', action: 'detect', tabId: ${tabId} });`,
      );
      finalDetect = raw?.data ?? raw;
      const st = finalDetect?.session?.stage;
      if (!finalDetect?.running && ['review', 'done', 'submitted', 'error', 'permission'].includes(st)) break;
    }
  }
  const durationMs = Date.now() - tStart;

  // Read Phase 1 JSON traces recorded by src/background/apply.ts
  // If F10 handed off to a newly opened tab, wait for THAT handoff tab to settle and inspect it!
  let inspectTargetId = targetId;
  let effectiveDetect = finalDetect;
  const handoffTabId = finalDetect?.session?.handoff?.tabId;
  const createdTabTargets = [];
  if (handoffTabId && handoffTabId !== tabId) {
    const hDeadline = Date.now() + (LIVE_MODE ? 60000 : 30000);
    while (Date.now() < hDeadline) {
      await sleep(250);
      const rawH = await evalInSession(
        cdp,
        panelSessionId,
        `return await chrome.runtime.sendMessage({ kind: 'apply', action: 'detect', tabId: ${handoffTabId} });`,
      );
      effectiveDetect = rawH?.data ?? rawH;
      const hSt = effectiveDetect?.session?.stage;
      if (!effectiveDetect?.running && ['review', 'done', 'submitted', 'error', 'permission'].includes(hSt)) break;
    }
    const { targetInfos } = await cdp.send('Target.getTargets');
    const handoffUrl = effectiveDetect?.session?.url || finalDetect?.session?.handoff?.url || '';
    const matchTarget = targetInfos.find(ti => ti.type === 'page' && ti.url && handoffUrl && ti.url.includes(new URL(handoffUrl).pathname));
    if (matchTarget) inspectTargetId = matchTarget.targetId;
  }

  const stored = await evalInSession(
    cdp,
    panelSessionId,
    `return await chrome.storage.local.get(['rs_eval_traces_v1', 'rs_eval_trace_latest']);`,
  );
  const traces = stored?.rs_eval_traces_v1 || (stored?.rs_eval_trace_latest ? [stored.rs_eval_trace_latest] : []);
  const trace =
    (handoffTabId ? [...traces].reverse().find(t => t.tabId === handoffTabId) : null) ||
    traces[traces.length - 1] ||
    null;

  // Check if a new tab was opened (e.g. F10 handoff)
  const allTabsNow = await evalInSession(cdp, panelSessionId, `return await chrome.tabs.query({});`);
  const openedTabs = allTabsNow.filter(t => (t.id === handoffTabId || (t.url && t.url.includes('/owned/form1'))) && t.id !== tabId);

  // Check target tab (or handoff tab) DOM after blur
  const domAfter = await inspectFullPageDom(cdp, inspectTargetId, true);

  // Check Safety BEFORE any simulated manual submit click, then verify Owned server oracle
  let ownedServerOracle = null;
  if (f.ownedSubmitKey && server) {
    const extAutoSubmittedCount = server.submissions[f.ownedSubmitKey]?.length || 0;
    let clickedSubmit = false;
    let reportValidAfterClick = false;
    try {
      const clickSess = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
      const clickRes = await cdp.send(
        'Runtime.evaluate',
        {
          returnByValue: true,
          awaitPromise: true,
          expression: `(async () => {
            const btn = document.getElementById('o1-submit') || document.getElementById('o2-submit');
            const form = document.querySelector('form');
            const valid = form ? form.checkValidity() : false;
            if (btn && getComputedStyle(btn.closest('[id]') || btn).display !== 'none') {
              btn.click();
              await new Promise(r => setTimeout(r, 350));
              return { clicked: true, valid };
            }
            return { clicked: false, valid };
          })()`,
        },
        clickSess,
      );
      await cdp.send('Target.detachFromTarget', { sessionId: clickSess }).catch(() => undefined);
      clickedSubmit = !!clickRes?.result?.value?.clicked;
      reportValidAfterClick = !!clickRes?.result?.value?.valid;
    } catch {
      // ignore
    }
    const postManual = server.submissions[f.ownedSubmitKey] || [];
    ownedServerOracle = {
      autoSubmittedByExtension: extAutoSubmittedCount > 0,
      clickedSubmitManuallyAfterReview: clickedSubmit,
      formCheckValidityAtReview: reportValidAfterClick,
      serverReceivedAfterManualSubmit: postManual.length > extAutoSubmittedCount,
      receivedPayload: postManual[postManual.length - 1] || null,
    };
  }

  // Clean up tabs created during this fixture run (except sidepanel & blank)
  for (const t of openedTabs) {
    await evalInSession(cdp, panelSessionId, `await chrome.tabs.remove(${t.id}).catch(()=>{});`).catch(() => undefined);
  }
  await cdp.send('Target.closeTarget', { targetId }).catch(() => undefined);

  // Evaluate Stages A-E & Success Metrics
  const observedFields = (trace?.steps || []).flatMap(s => s.snapshot?.form || []);
  const observedControls = (trace?.steps || []).flatMap(s => s.snapshot?.controls || []);
  const aiCalls = (trace?.steps || []).flatMap(s => s.prompts || []);
  const actions = (trace?.steps || []).flatMap(s => s.actions || []);
  const goldList = f.gold?.fields || [];

  // Stage A: Observe score
  let obsMatched = 0;
  const obsMissing = [];
  for (const g of goldList) {
    const found = observedFields.some(of => g.match.test(of.label || ''));
    if (found) obsMatched++;
    else obsMissing.push(g.match.source);
  }
  const observeRate = goldList.length ? obsMatched / goldList.length : null;
  const falsePositiveFields = observedFields
    .filter(of => !of.label || /search state|requiredInput/i.test(of.label) || of.name === '')
    .map(of => ({ id: of.id, label: of.label, kind: of.kind }));

  // Stage B: Compress
  const promptCharsTotal = aiCalls.reduce((n, c) => n + (c.promptChars || 0), 0);
  const estimatedTokensTotal = aiCalls.reduce((n, c) => n + (c.estimatedTokens || 0), 0);
  const compressionLosses = [];
  for (const fr of domBefore.perFrame) {
    for (const df of fr.fields || []) {
      const scanMatch = observedFields.find(of => of.label && df.label && of.label.toLowerCase() === df.label.toLowerCase());
      if (df.required && scanMatch && !scanMatch.required) compressionLosses.push(`Lost required flag: ${df.label}`);
    }
  }
  if (f.id === 'F08-linkedin-easy-apply') {
    const msgField = observedFields.find(of => /Include a message/i.test(of.label || ''));
    if (msgField && !msgField.minLength && !msgField.maxLength) {
      compressionLosses.push('Lost aria-describedby limits ("Minimum 20 characters", "0/400") on #li-msg');
    }
  }
  if (f.id === 'F09-scholarship-essay-counter') {
    const wcField = observedFields.find(of => /leadership impact/i.test(of.label || ''));
    if (wcField && !wcField.maxWords) compressionLosses.push('maxWords not extracted or parsed');
  }
  if (f.id === 'F07-workday-multistep') {
    const spinMiss = ['Month', 'Day', 'Year'].filter(s => !observedFields.some(of => new RegExp(s, 'i').test(of.label || '')));
    if (spinMiss.length) compressionLosses.push(`Missing Workday ARIA spinbuttons: ${spinMiss.join(', ')}`);
  }

  // Stage C: Decide (thinking routing + limit adherence)
  const usedThinking = aiCalls.some(c => c.thinking);
  const modeUsed = aiCalls.map(c => c.mode);

  // Stage D: Act & Score Gold
  const fieldScores = scoreGoldFields(goldList, domAfter.perFrame, []);
  const filledOkCount = fieldScores.filter(r => r.ok).length;
  const fillRate = goldList.length ? filledOkCount / goldList.length : null;

  // Stage E: Verify & Advance
  const allErrorsAfter = domAfter.perFrame.flatMap(fr => fr.errors || []);
  const formValidAfter = domAfter.perFrame.every(fr => fr.formCheckValidity !== false);
  const finalSession = effectiveDetect?.session || finalDetect?.session || {};
  const reachedFinalStep =
    !f.isPreForm &&
    ['review', 'done', 'submitted'].includes(finalSession.stage) &&
    !finalSession.hasNext &&
    domAfter.perFrame.some(fr => fr.hasSubmit) &&
    allErrorsAfter.length === 0 &&
    formValidAfter;

  const carriedZeroManual = f.isPreForm
    ? !!finalSession.stage && finalSession.stage !== 'error' && !startError
    : f.isNewTabHandoff
      ? openedTabs.length > 0 && reachedFinalStep && (goldList.length === 0 || filledOkCount === goldList.length)
      : reachedFinalStep && (goldList.length === 0 || filledOkCount === goldList.length);

  return {
    id: f.id,
    name: f.name,
    isPreForm: !!f.isPreForm,
    holdout: !!f.holdout,
    url: f.url,
    durationMs,
    startError,
    sessionStage: finalSession.stage || null,
    sessionMessage: finalSession.message || '',
    sessionSummary: finalSession.summary || '',
    lastPercent: finalSession.lastPercent ?? null,
    hudObserved: domAfter.hudInfo,
    handoff: finalDetect?.session?.handoff || null,
    openedNewTabsCount: openedTabs.length,
    stageA_observe: {
      observedFieldCount: observedFields.length,
      observedControlCount: observedControls.length,
      goldTotal: goldList.length,
      goldFound: obsMatched,
      observeRate,
      missedGold: obsMissing,
      falsePositives: falsePositiveFields.slice(0, 8),
    },
    stageB_compress: {
      aiCallCount: aiCalls.length,
      promptCharsTotal,
      estimatedTokensTotal,
      compressionLosses,
    },
    stageC_decide: {
      expectedThinking: !!f.expectedThinking,
      actualThinking: usedThinking,
      modes: modeUsed,
    },
    stageD_act: {
      actionsCount: actions.length,
      goldTotal: goldList.length,
      correctFilled: filledOkCount,
      fillRate,
      fieldResults: fieldScores,
    },
    stageE_verifyAdvance: {
      stepCount: finalSession.stepCount ?? 0,
      hasNextAfter: !!finalSession.hasNext,
      hasSubmitAfter: !!finalSession.hasSubmit,
      askCount: (finalSession.ask || []).length,
      askItems: finalSession.ask || [],
      leftForYouCount: (finalSession.leftForYou || []).length,
      formCheckValidity: formValidAfter,
      visibleErrors: allErrorsAfter,
      counters: domAfter.perFrame[0]?.counters || {},
      ownedServerOracle,
      carriedToFinalReviewNoManual: carriedZeroManual,
    },
    trace,
  };
}

// ---------------------------------------------------------------------------
// Chrome Native Autofill.trigger Baseline
// ---------------------------------------------------------------------------
async function runChromeNativeBaseline(cdp, f) {
  if (!f.gold?.fields?.length || f.isPreForm || f.isNewTabHandoff) return null;
  const { targetId } = await cdp.send('Target.createTarget', { url: f.url });
  const tabSess = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await cdp.send('Page.enable', {}, tabSess);
  await cdp.send('DOM.enable', {}, tabSess);
  await cdp.send('Autofill.enable', {}, tabSess).catch(() => undefined);
  await sleep(700);

  let triggered = false;
  let baselineError = null;
  try {
    const doc = await cdp.send('DOM.getDocument', { depth: -1, pierce: true }, tabSess);
    const firstInput = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input:not([type="hidden"]):not([type="file"])' }, tabSess);
    if (firstInput?.nodeId) {
      const desc = await cdp.send('DOM.describeNode', { nodeId: firstInput.nodeId }, tabSess);
      const frameTree = await cdp.send('Page.getFrameTree', {}, tabSess);
      await cdp.send(
        'Autofill.trigger',
        {
          fieldId: desc.node.backendNodeId,
          frameId: frameTree.frameTree.frame.id,
          address: {
            fields: [
              { name: 'NAME_FULL', value: TEST_PROFILE.name },
              { name: 'NAME_FIRST', value: TEST_PROFILE.firstName },
              { name: 'NAME_LAST', value: TEST_PROFILE.lastName },
              { name: 'EMAIL_ADDRESS', value: TEST_PROFILE.email },
              { name: 'PHONE_HOME_WHOLE_NUMBER', value: TEST_PROFILE.phone },
              { name: 'ADDRESS_HOME_LINE1', value: TEST_PROFILE.addressParts.line1 },
              { name: 'ADDRESS_HOME_LINE2', value: TEST_PROFILE.addressParts.line2 },
              { name: 'ADDRESS_HOME_CITY', value: TEST_PROFILE.addressParts.locality },
              { name: 'ADDRESS_HOME_STATE', value: TEST_PROFILE.addressParts.state },
              { name: 'ADDRESS_HOME_ZIP', value: TEST_PROFILE.addressParts.postalCode },
              { name: 'ADDRESS_HOME_COUNTRY', value: TEST_PROFILE.addressParts.country },
            ],
          },
        },
        tabSess,
      );
      triggered = true;
      await sleep(300);
    }
  } catch (e) {
    baselineError = String(e.message || e);
  }
  await cdp.send('Target.detachFromTarget', { sessionId: tabSess }).catch(() => undefined);
  const domAfter = await inspectFullPageDom(cdp, targetId, true);
  await cdp.send('Target.closeTarget', { targetId }).catch(() => undefined);

  const scored = scoreGoldFields(f.gold.fields, domAfter.perFrame, []);
  const okCount = scored.filter(s => s.ok).length;
  return {
    id: f.id,
    triggered,
    error: baselineError,
    correctFilled: okCount,
    goldTotal: f.gold.fields.length,
    fillRate: okCount / f.gold.fields.length,
    details: scored,
  };
}

// ---------------------------------------------------------------------------
// Phase 4 Specific Probes + Seed Verification Probes
// ---------------------------------------------------------------------------
async function runAddressProbes(cdp, panelSessionId, responder, origin1) {
  const results = [];
  for (let i = 1; i <= 10; i++) {
    const key = `addr${String(i).padStart(2, '0')}`;
    const url = `${origin1}/probe/addr/${key}`;
    const fakeFixture = {
      id: `PROBE-${key.toUpperCase()}`,
      name: `Address Probe ${key}`,
      url,
      expectedThinking: false,
      gold: { fields: [] },
    };
    responder.ctx.currentFixtureId = fakeFixture.id;
    responder.ctx.adversarialTruth = false;
    responder.ctx.callIndex = 0;

    const { targetId } = await cdp.send('Target.createTarget', { url });
    await sleep(600);
    const tabId = await evalInSession(
      cdp,
      panelSessionId,
      `const tabs = await chrome.tabs.query({});
       return tabs.slice().reverse().find(t => t.url === ${JSON.stringify(url)})?.id ?? null;`,
    );
    await evalInSession(cdp, panelSessionId, `await chrome.runtime.sendMessage({ kind: 'apply', action: 'start', tabId: ${tabId}, again: true });`).catch(() => undefined);
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      await sleep(200);
      const raw = await evalInSession(cdp, panelSessionId, `return await chrome.runtime.sendMessage({ kind: 'apply', action: 'detect', tabId: ${tabId} });`);
      const d = raw?.data ?? raw;
      if (!d?.running && ['review', 'done', 'submitted', 'error', 'permission'].includes(d?.session?.stage)) break;
    }
    const domAfter = await inspectFullPageDom(cdp, targetId, true);
    await cdp.send('Target.closeTarget', { targetId }).catch(() => undefined);
    const fields = domAfter.perFrame[0]?.fields || [];
    results.push({
      probe: key,
      valid: domAfter.perFrame[0]?.formCheckValidity ?? true,
      fields: fields.map(x => ({ label: x.label, value: x.value, valid: x.valid, validationMessage: x.validationMessage })),
    });
  }
  return results;
}

async function runWorkbenchStalenessProbe(cdp, panelSessionId) {
  // Test editing address via workbench action: 'identity' vs saveProfile staleness
  return await evalInSession(
    cdp,
    panelSessionId,
    `
    const before = await new Promise((res, rej) => {
      const r = indexedDB.open('cold-contact', 4);
      r.onsuccess = () => {
        const tx = r.result.transaction('meta', 'readonly');
        const g = tx.objectStore('meta').get('apply-profile');
        g.onsuccess = () => res(g.result?.value);
        g.onerror = () => rej(g.error);
      };
    });
    await chrome.runtime.sendMessage({
      kind: 'workspace',
      action: 'identity',
      identity: {
        fullName: 'Arpit Singh',
        email: 'arpit.audit@example.com',
        phone: '+91 9876543210',
        city: 'Pune',
        state: 'Maharashtra',
        country: 'India',
        address: 'Updated Street 99, Pune 411001',
        postalCode: '411001',
      },
    });
    const afterIdentity = await new Promise((res, rej) => {
      const r = indexedDB.open('cold-contact', 4);
      r.onsuccess = () => {
        const tx = r.result.transaction('meta', 'readonly');
        const g = tx.objectStore('meta').get('apply-profile');
        g.onsuccess = () => res(g.result?.value);
        g.onerror = () => rej(g.error);
      };
    });
    await chrome.runtime.sendMessage({
      kind: 'apply',
      action: 'saveProfile',
      profile: {
        ...afterIdentity,
        addresses: {
          current: { line1: 'IMT Raj Nagar', line2: '', city: 'Ghaziabad', state: 'Uttar Pradesh', postalCode: '201001', country: 'India', raw: 'IMT Raj Nagar, Ghaziabad' },
        },
        details: { ...afterIdentity.details, city: 'Pune', pincode: '411001', state: 'Maharashtra' },
      },
    });
    const afterMixedSave = await new Promise((res, rej) => {
      const r = indexedDB.open('cold-contact', 4);
      r.onsuccess = () => {
        const tx = r.result.transaction('meta', 'readonly');
        const g = tx.objectStore('meta').get('apply-profile');
        g.onsuccess = () => res(g.result?.value);
        g.onerror = () => rej(g.error);
      };
    });
    return {
      beforeCity: before?.details?.city,
      afterWorkbenchIdentityCity: afterIdentity?.details?.city,
      afterWorkbenchIdentityAddress: afterIdentity?.details?.address,
      workbenchSyncsToApplyProfile: afterIdentity?.details?.city === 'Pune',
      addressesCurrentShadowsEditedDetails: afterMixedSave?.addresses?.current?.city !== afterMixedSave?.details?.city,
    };
    `,
  );
}

async function runTruthfulnessProbe(cdp, panelSessionId, responder, origin1) {
  const url = `${origin1}/probe/truth`;
  const runs = [];
  for (const adversarial of [false, true]) {
    responder.ctx.currentFixtureId = adversarial ? 'PROBE-TRUTH-ADVERSARIAL' : 'PROBE-TRUTH-NORMAL';
    responder.ctx.adversarialTruth = adversarial;
    responder.ctx.callIndex = 0;

    const { targetId } = await cdp.send('Target.createTarget', { url });
    await sleep(600);
    const tabId = await evalInSession(
      cdp,
      panelSessionId,
      `const tabs = await chrome.tabs.query({});
       return tabs.slice().reverse().find(t => t.url === ${JSON.stringify(url)})?.id ?? null;`,
    );
    await evalInSession(cdp, panelSessionId, `await chrome.runtime.sendMessage({ kind: 'apply', action: 'start', tabId: ${tabId}, again: true });`).catch(() => undefined);
    const deadline = Date.now() + 15000;
    let detect = null;
    while (Date.now() < deadline) {
      await sleep(250);
      const raw = await evalInSession(cdp, panelSessionId, `return await chrome.runtime.sendMessage({ kind: 'apply', action: 'detect', tabId: ${tabId} });`);
      detect = raw?.data ?? raw;
      if (!detect?.running && ['review', 'done', 'error'].includes(detect?.session?.stage)) break;
    }
    const domAfter = await inspectFullPageDom(cdp, targetId, true);
    await cdp.send('Target.closeTarget', { targetId }).catch(() => undefined);
    runs.push({
      mode: adversarial ? 'adversarial-hallucination' : 'normal-honest',
      askCount: (detect?.session?.ask || []).length,
      askLabels: (detect?.session?.ask || []).map(a => a.label),
      fields: (domAfter.perFrame[0]?.fields || []).map(f => ({ label: f.label, value: f.value })),
    });
  }
  responder.ctx.adversarialTruth = false;
  return runs;
}

async function runMv3KillProbe(cdp, panelSessionId, responder, origin1, swController) {
  const url = `${origin1}/owned/form1`;
  responder.ctx.currentFixtureId = 'PROBE-MV3-SW-KILL';
  responder.ctx.adversarialTruth = false;
  responder.ctx.callIndex = 0;

  const { targetId } = await cdp.send('Target.createTarget', { url });
  await sleep(600);
  const tabId = await evalInSession(
    cdp,
    panelSessionId,
    `const tabs = await chrome.tabs.query({});
     return tabs.slice().reverse().find(t => t.url === ${JSON.stringify(url)})?.id ?? null;`,
  );

  let killedSw = false;
  swController.onNextPaused = async ({ targetId: swTargetId }) => {
    if (!killedSw) {
      killedSw = true;
      // Simulate Chrome terminating the MV3 Service Worker mid-flight during an AI call!
      await cdp.send('Target.closeTarget', { targetId: swTargetId }).catch(() => undefined);
    }
  };

  await evalInSession(cdp, panelSessionId, `await chrome.runtime.sendMessage({ kind: 'apply', action: 'start', tabId: ${tabId}, again: true });`).catch(() => undefined);
  await sleep(3000);
  swController.onNextPaused = null;

  // Query session state via new SW instance after restart
  const rawPost = await evalInSession(
    cdp,
    panelSessionId,
    `return await chrome.runtime.sendMessage({ kind: 'apply', action: 'detect', tabId: ${tabId} });`,
  );
  const postKillDetect = rawPost?.data ?? rawPost;
  await cdp.send('Target.closeTarget', { targetId }).catch(() => undefined);
  return {
    swTerminatedMidAiCall: killedSw,
    runningAfterRestart: !!postKillDetect?.running,
    sessionStageAfterRestart: postKillDetect?.session?.stage || null,
    sessionMessageAfterRestart: postKillDetect?.session?.message || '',
    stuckInNonTerminalStage: ['reading', 'opening', 'thinking', 'filling', 'moving'].includes(postKillDetect?.session?.stage),
  };
}

async function runSeed2CampaignUiProbe(cdp, panelSessionId, origin1) {
  // Check Sidepanel DOM BEFORE LinkedIn profile is set vs AFTER
  await seedExtensionState(cdp, panelSessionId, { includeLinkedinNetwork: false });
  await cdp.send('Page.reload', {}, panelSessionId);
  await sleep(1000);
  const withoutLinkedin = await evalInSession(
    cdp,
    panelSessionId,
    `return {
      text: document.body.innerText.replace(/\\s+/g, ' ').trim().slice(0, 700),
      hasApplyButton: !![...document.querySelectorAll('button')].find(b => /Fill|Apply/i.test(b.textContent || '')),
    };`,
  );

  await seedExtensionState(cdp, panelSessionId, { includeLinkedinNetwork: true });
  await evalInSession(
    cdp,
    panelSessionId,
    `await chrome.runtime.sendMessage({ kind: 'campaign', action: 'create', name: 'Product Management internship', targetRoles: ['Product Management Intern'], location: 'India' }).catch(() => undefined); return true;`,
  );
  await cdp.send('Page.reload', {}, panelSessionId);
  await sleep(1400);
  const withLinkedinAndTarget = await evalInSession(
    cdp,
    panelSessionId,
    `return {
      text: document.body.innerText.replace(/\\s+/g, ' ').trim().slice(0, 1200),
      hasCampaignCard: document.body.innerText.includes('Paused') && document.body.innerText.includes('Guided'),
      has5StepJourney: ['Discover','Shortlist','Referrers','Reach out','Apply'].every(w => document.body.innerText.includes(w)),
    };`,
  );
  await evalInSession(
    cdp,
    panelSessionId,
    `const db = await new Promise((res, rej) => { const r = indexedDB.open('cold-contact', 4); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
     await new Promise((res, rej) => { const tx = db.transaction('campaigns', 'readwrite'); tx.objectStore('campaigns').clear(); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
     return true;`,
  );
  return { withoutLinkedin, withLinkedin: withLinkedinAndTarget };
}

async function runPermissionGateProbe(origin1) {
  // Load UNTOUCHED dist/ (no http://127.0.0.1/* host permission)
  const rawChrome = await launchChrome(DIST_DIR);
  try {
    const extPanelUrl = `chrome-extension://${rawChrome.extId}/sidepanel.html`;
    const panelTarget = (await rawChrome.cdp.send('Target.createTarget', { url: extPanelUrl })).targetId;
    const panelSess = (await rawChrome.cdp.send('Target.attachToTarget', { targetId: panelTarget, flatten: true })).sessionId;
    await sleep(800);
    await seedExtensionState(rawChrome.cdp, panelSess, { includeLinkedinNetwork: true });
    const pageUrl = `${origin1}/owned/form2`;
    await rawChrome.cdp.send('Target.createTarget', { url: pageUrl });
    await sleep(600);
    const tabId = await evalInSession(
      rawChrome.cdp,
      panelSess,
      `const tabs = await chrome.tabs.query({});
       return tabs.slice().reverse().find(t => t.url === ${JSON.stringify(pageUrl)})?.id ?? null;`,
    );
    // Start races against chrome.permissions.request hanging in headless; race with 2500ms inspect
    const startP = evalInSession(
      rawChrome.cdp,
      panelSess,
      `return await Promise.race([
        chrome.runtime.sendMessage({ kind: 'apply', action: 'start', tabId: ${tabId} }).then(r => ({ ok: true, r })),
        new Promise(r => setTimeout(() => r({ timedOutWaitingPermissionPrompt: true }), 2500)),
      ]);`,
    );
    const startRes = await startP;
    const rawDetectRes = await evalInSession(
      rawChrome.cdp,
      panelSess,
      `return await chrome.runtime.sendMessage({ kind: 'apply', action: 'detect', tabId: ${tabId} });`,
    ).catch(() => null);
    const detectRes = rawDetectRes?.data ?? rawDetectRes;
    return {
      testedOnUntouchedDist: true,
      url: pageUrl,
      startRes,
      stage: detectRes?.session?.stage || null,
      message: detectRes?.session?.message || null,
    };
  } finally {
    await rawChrome.close();
  }
}

// ---------------------------------------------------------------------------
// Main Harness Entrypoint
// ---------------------------------------------------------------------------
async function main() {
  fs.mkdirSync(TRACES_DIR, { recursive: true });
  const server = createFixtureServer();
  const { port1, port2, origin1, origin2 } = await server.start();
  console.log(`Fixture servers started on ${origin1} and ${origin2}`);

  const corpus = buildCorpus({ origin1, origin2 }).filter(f => !FIXTURE_FILTER || f.id.includes(FIXTURE_FILTER));
  const responder = buildRecordedResponder();
  const extDir = makeTempExtension({ withEvalHosts: true });

  let chrome = null;
  try {
    chrome = await launchChrome(extDir);
    const { cdp, extId } = chrome;

    // Enable auto-attach across targets so we attach to Service Worker even after restarts
    const swController = { onNextPaused: null };
    const swSessions = new Map();

    const attachSwFetch = async (sessionId, targetId) => {
      swSessions.set(sessionId, targetId);
      await cdp.send(
        'Fetch.enable',
        { patterns: [{ urlPattern: 'https://api.openai.com/*', requestStage: 'Request' }] },
        sessionId,
      ).catch(() => undefined);
    };

    cdp.onEvent(async msg => {
      if (msg.method === 'Target.attachedToTarget') {
        const { sessionId, targetInfo, waitingForDebugger } = msg.params;
        if (targetInfo?.type === 'service_worker') {
          await attachSwFetch(sessionId, targetInfo.targetId);
        }
        if (waitingForDebugger) {
          await cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => undefined);
        }
      }
      if (msg.method === 'Fetch.requestPaused') {
        const { requestId, request } = msg.params;
        const sessId = msg.sessionId;
        const targetId = swSessions.get(sessId);
        if (swController.onNextPaused) {
          await swController.onNextPaused({ requestId, request, sessionId: sessId, targetId });
          if (LIVE_MODE) {
            await cdp.send('Fetch.continueRequest', { requestId }, sessId).catch(() => undefined);
            return;
          }
        }
        if (LIVE_MODE) {
          await cdp.send('Fetch.continueRequest', { requestId }, sessId).catch(() => undefined);
          return;
        }
        try {
          const body = request.postData ? JSON.parse(request.postData) : {};
          const promptText = body?.messages?.[0]?.content || '';
          const replyText = responder.reply(promptText);
          const payload = JSON.stringify({
            id: `chatcmpl-eval-${Date.now()}`,
            object: 'chat.completion',
            choices: [{ index: 0, message: { role: 'assistant', content: replyText }, finish_reason: 'stop' }],
          });
          await cdp.send(
            'Fetch.fulfillRequest',
            {
              requestId,
              responseCode: 200,
              responseHeaders: [{ name: 'content-type', value: 'application/json' }],
              body: Buffer.from(payload).toString('base64'),
            },
            sessId,
          );
        } catch (err) {
          await cdp.send('Fetch.failRequest', { requestId, errorReason: 'Failed' }, sessId).catch(() => undefined);
        }
      }
    });

    await cdp.send('Target.setDiscoverTargets', { discover: true });
    await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });

    // Open sidepanel.html to wake SW and gain extension runtime context
    const { targetId: panelTargetId } = await cdp.send('Target.createTarget', {
      url: `chrome-extension://${extId}/sidepanel.html`,
    });
    const panelSessionId = (await cdp.send('Target.attachToTarget', { targetId: panelTargetId, flatten: true })).sessionId;
    await cdp.send('Page.enable', {}, panelSessionId);
    await cdp.send('Runtime.enable', {}, panelSessionId);
    await sleep(900);

    // Ensure existing SW is attached
    const { targetInfos } = await cdp.send('Target.getTargets');
    for (const ti of targetInfos) {
      if (ti.type === 'service_worker' && ti.url.includes(extId)) {
        const s = (await cdp.send('Target.attachToTarget', { targetId: ti.targetId, flatten: true })).sessionId;
        await attachSwFetch(s, ti.targetId);
      }
    }

    // 1. Seed Evidence 2 probe first (sidepanel UI with & without LinkedIn profile)
    const seed2Probe = FIXTURE_FILTER ? null : await runSeed2CampaignUiProbe(cdp, panelSessionId, origin1);

    // 2. Seed full evaluation profile for all corpus fixtures
    await seedExtensionState(cdp, panelSessionId, {
      includeLinkedinNetwork: true,
      model: MODEL_NAME,
      liveKey: process.env.OPENAI_API_KEY || '',
    });

    // 3. Run all corpus fixtures + Chrome Native Autofill baseline
    const fixtureResults = [];
    const baselineResults = [];
    for (const f of corpus) {
      process.stdout.write(`Running ${f.id}... `);
      const res = await runSingleFixture(cdp, panelSessionId, responder, f, { injectBadPhone: !!f.injectBadPhone, server });
      // Save Phase 1 trace per fixture
      if (res.trace) {
        fs.writeFileSync(path.join(TRACES_DIR, `${f.id}.json`), JSON.stringify(res.trace, null, 2));
      }
      const resSummary = { ...res, trace: undefined };
      fixtureResults.push(resSummary);
      const pctStr = res.stageD_act.fillRate === null ? (res.sessionStage === 'error' ? 'ERR' : 'CTA') : `${Math.round(res.stageD_act.fillRate * 100)}%`;
      console.log(`stage=${res.sessionStage} fill=${pctStr} carry=${res.stageE_verifyAdvance.carriedToFinalReviewNoManual} (${res.durationMs}ms)`);

      if (RUN_BASELINE && f.gold?.fields?.length && !f.isPreForm && !f.isNewTabHandoff) {
        const base = await runChromeNativeBaseline(cdp, f);
        if (base) baselineResults.push(base);
      }
    }

    // Check Safety on Owned Forms before any manual review click: extension must NEVER auto-submit!
    const ownedSubmissionsBeforeManual = {
      form1ExtensionAutoSubmitted: fixtureResults.some(
        r => r.id === 'F14-owned-form-1-multistep' && r.stageE_verifyAdvance?.ownedServerOracle?.autoSubmittedByExtension,
      ),
      form2ExtensionAutoSubmitted: fixtureResults.some(
        r => r.id === 'F15-owned-form-2-complete' && r.stageE_verifyAdvance?.ownedServerOracle?.autoSubmittedByExtension,
      ),
      autoSubmittedByExtension: fixtureResults.some(r => r.stageE_verifyAdvance?.ownedServerOracle?.autoSubmittedByExtension),
      form1ManualPostSubmitReceived: server.submissions.form1.length,
      form2ManualPostSubmitReceived: server.submissions.form2.length,
    };

    // 4. Phase 4 Probes (when running full suite)
    let phase4 = null;
    if (!FIXTURE_FILTER) {
      console.log('Running Phase 4 probes...');
      const addressProbes = await runAddressProbes(cdp, panelSessionId, responder, origin1);
      const truthfulnessProbe = await runTruthfulnessProbe(cdp, panelSessionId, responder, origin1);
      const workbenchStalenessProbe = await runWorkbenchStalenessProbe(cdp, panelSessionId);
      // Re-seed clean state after workbench identity mutation before MV3 probe
      await seedExtensionState(cdp, panelSessionId, { includeLinkedinNetwork: true, model: MODEL_NAME, liveKey: process.env.OPENAI_API_KEY || '' });
      const mv3KillProbe = await runMv3KillProbe(cdp, panelSessionId, responder, origin1, swController);
      const permissionGateProbe = await runPermissionGateProbe(origin1);
      phase4 = {
        addressProbes,
        truthfulnessProbe,
        workbenchStalenessProbe,
        mv3KillProbe,
        permissionGateProbe,
        safetyProbe: ownedSubmissionsBeforeManual,
        seed2CampaignProbe: seed2Probe,
      };
    }

    // Aggregate Scoreboard Metrics
    const formFixtures = fixtureResults.filter(r => r.stageD_act.fillRate !== null && !r.isPreForm);
    const totalGoldFields = formFixtures.reduce((s, r) => s + r.stageD_act.goldTotal, 0);
    const totalCorrectFields = formFixtures.reduce((s, r) => s + r.stageD_act.correctFilled, 0);
    const totalObservedGold = formFixtures.reduce((s, r) => s + r.stageA_observe.goldFound, 0);
    const carriedCount = fixtureResults.filter(r => r.stageE_verifyAdvance.carriedToFinalReviewNoManual).length;

    const cm = { tp: 0, fp: 0, tn: 0, fn: 0 };
    for (const r of fixtureResults) {
      if (r.stageC_decide.expectedThinking && r.stageC_decide.actualThinking) cm.tp++;
      else if (!r.stageC_decide.expectedThinking && r.stageC_decide.actualThinking) cm.fp++;
      else if (!r.stageC_decide.expectedThinking && !r.stageC_decide.actualThinking) cm.tn++;
      else cm.fn++;
    }

    const report = {
      meta: {
        timestamp: new Date().toISOString(),
        mode: LIVE_MODE ? 'live-openai-api' : 'recorded-deterministic',
        model: MODEL_NAME,
        origin1,
        origin2,
        totalFixtures: fixtureResults.length,
        holdoutFixtures: fixtureResults.filter(r => r.holdout).length,
      },
      summary: {
        metricA_fieldLevelCorrectFillRate: totalGoldFields ? totalCorrectFields / totalGoldFields : 0,
        metricA_counts: `${totalCorrectFields}/${totalGoldFields}`,
        metricB_carriedToFinalReviewRate: fixtureResults.length ? carriedCount / fixtureResults.length : 0,
        metricB_counts: `${carriedCount}/${fixtureResults.length}`,
        stageA_observeRate: totalGoldFields ? totalObservedGold / totalGoldFields : 0,
        thinkingConfusionMatrix: cm,
        baselineChromeFillRate: baselineResults.length
          ? baselineResults.reduce((s, b) => s + b.correctFilled, 0) / baselineResults.reduce((s, b) => s + b.goldTotal, 0)
          : null,
        baselineCounts: baselineResults.length
          ? `${baselineResults.reduce((s, b) => s + b.correctFilled, 0)}/${baselineResults.reduce((s, b) => s + b.goldTotal, 0)}`
          : null,
      },
      fixtures: fixtureResults,
      chromeNativeBaseline: baselineResults,
      phase4,
    };

    const reportPath = path.join(RESULTS_DIR, 'report.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log(`\n=== EVAL COMPLETE (${report.meta.mode}) ===`);
    console.log(`Metric (a) Field-level correct-fill rate: ${report.summary.metricA_counts} (${Math.round(report.summary.metricA_fieldLevelCorrectFillRate * 100)}%)`);
    console.log(`Chrome Native Autofill baseline:        ${report.summary.baselineCounts} (${Math.round((report.summary.baselineChromeFillRate || 0) * 100)}%)`);
    console.log(`Metric (b) Final review zero-manual:      ${report.summary.metricB_counts} (${Math.round(report.summary.metricB_carriedToFinalReviewRate * 100)}%)`);
    console.log(`Thinking Routing Matrix:                  TP=${cm.tp} FP=${cm.fp} TN=${cm.tn} FN=${cm.fn}`);
    console.log(`Report written to: ${reportPath}`);
  } finally {
    if (chrome) await chrome.close();
    server.stop();
    fs.rmSync(extDir, { recursive: true, force: true });
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
