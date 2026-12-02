import fs from 'node:fs';
import path from 'node:path';
import { launchExtensionSession } from './browser-session.mjs';
import { startFixtureServer } from './fixture-server.mjs';

const RESULTS_DIR = path.join(import.meta.dirname, 'results');
const ARTIFACTS_DIR = path.join(import.meta.dirname, 'artifacts', 'step2');

function buildCleanSampleCvPdf() {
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
  return Buffer.from(pdf, 'utf8');
}

const cvPath = path.join(ARTIFACTS_DIR, 'sample-cv.pdf');
fs.writeFileSync(cvPath, buildCleanSampleCvPdf());

const fixtures = await startFixtureServer();
const session = await launchExtensionSession({ chatgptDelayMs: 900 });
const { context, extId, cdp } = session;

// Realistic ChatGPT responder that reads FORM FIELDS and PAGE BUTTONS from promptText
session.setChatGptResponder(promptText => {
  const fieldsMatch = promptText.match(/FORM FIELDS:\s*(\[[\s\S]*?\])\s*\nFORM HTML/);
  const btnsMatch = promptText.match(/PAGE BUTTONS:\s*(\[[\s\S]*?\])\s*\n/);
  let fields = [];
  let buttons = [];
  try {
    if (fieldsMatch) fields = JSON.parse(fieldsMatch[1]);
  } catch {
    fields = [];
  }
  try {
    if (btnsMatch) buttons = JSON.parse(btnsMatch[1]);
  } catch {
    buttons = [];
  }

  const fill = [];
  const files = [];
  for (const f of fields) {
    const lbl = `${f.label || ''} ${f.section || ''}`.toLowerCase();
    if (f.kind === 'file') {
      files.push({ id: f.id, file: 'cv' });
    } else if (/full name|^name$/.test(lbl.trim()) || /your name|full name/.test(lbl)) {
      fill.push({ id: f.id, value: 'Arpit Singh', source: 'profile', confidence: 'high', why: 'Applicant name' });
    } else if (/email/.test(lbl)) {
      fill.push({ id: f.id, value: 'arpit.singh.imt@example.com', source: 'profile', confidence: 'high', why: 'Applicant email' });
    } else if (/phone|mobile/.test(lbl)) {
      fill.push({ id: f.id, value: '+91 9811122233', source: 'profile', confidence: 'high', why: 'Applicant phone' });
    } else if (/address line 1|street/.test(lbl)) {
      fill.push({ id: f.id, value: 'The Institute of Management Technology (IMT), Raj Nagar, Hapur Road', source: 'profile', confidence: 'high', why: 'Street address' });
    } else if (/address line 2|post box|apt|suite/.test(lbl)) {
      fill.push({ id: f.id, value: 'Post Box No. 137', source: 'profile', confidence: 'high', why: 'Post Box line 2' });
    } else if (/city/.test(lbl)) {
      fill.push({ id: f.id, value: 'Ghaziabad', source: 'profile', confidence: 'high', why: 'Applicant city' });
    } else if (/state|province/.test(lbl)) {
      if (f.options?.length) {
        const up = f.options.find(o => /uttar pradesh/i.test(o)) || f.options[0];
        fill.push({ id: f.id, value: up, source: 'profile', confidence: 'high', why: 'Matched state option' });
      } else {
        fill.push({ id: f.id, value: 'Uttar Pradesh', source: 'profile', confidence: 'high', why: 'Applicant state' });
      }
    } else if (/pin|postal|zip/.test(lbl)) {
      fill.push({ id: f.id, value: '201001', source: 'profile', confidence: 'high', why: 'PIN code' });
    } else if (/country/.test(lbl)) {
      fill.push({ id: f.id, value: 'India', source: 'profile', confidence: 'high', why: 'Applicant country' });
    } else if (/authoriz|authorized|legally/.test(lbl)) {
      fill.push({ id: f.id, value: f.options?.find(o => /^yes/i.test(o)) || 'Yes', source: 'profile', confidence: 'high', why: 'Authorized in India' });
    } else if (/years of.*experience/.test(lbl)) {
      fill.push({ id: f.id, value: '0', source: 'derived', evidence: ['Associate Product Intern, FinEdge Systems (May 2025 - Aug 2025)'], confidence: 'medium', why: 'Full-time years rounded down' });
    } else if (f.kind === 'textarea' || /essay|cover|why|impressive|product|tell us|describe/.test(lbl)) {
      // ~125 words strictly under 150 word limit
      const text =
        'At FinEdge Systems during my Summer 2025 Associate Product Intern stint, I led the onboarding activation redesign across 4,000 weekly signups and lifted completion conversion by 14 percent. Users stalled at manual KYC verification, so I ran 12 usability interviews and built SQL and Python funnel dashboards to pinpoint drop-off screens. I removed two redundant fields, clarified document error states, and validated the streamlined flow through controlled release telemetry. Now pursuing my PGDM at IMT Ghaziabad alongside a Computer Science engineering degree from Delhi Technological University, I combine SQL and Python analysis, Figma prototyping, and A/B testing discipline to diagnose user friction quickly and ship measurable product improvements.';
      const wc = text.trim().split(/\s+/).length;
      fill.push({
        id: f.id,
        value: text,
        source: 'generated',
        evidence: [
          'Associate Product Intern, FinEdge Systems (May 2025 - Aug 2025): Led onboarding activation redesign growing conversion by 14 percent across 4000 weekly signups',
          'Conducted 12 user usability interviews to simplify KYC verification steps',
        ],
        counts: { words: wc, chars: text.length },
        confidence: 'high',
        why: 'Evidence-backed product answer within word limit',
      });
    } else if (f.options?.length) {
      fill.push({ id: f.id, value: f.options[0], source: 'profile', confidence: 'medium', why: 'Selected matching option' });
    }
  }

  let next;
  const saveContinue = buttons.find(b => /save and continue|next/i.test(b.text || b.label || ''));
  const submitBtn = buttons.find(b => /submit/i.test(b.text || b.label || ''));
  if (saveContinue) {
    next = { id: saveContinue.id, why: 'Advance to next step' };
  } else if (submitBtn) {
    next = { id: submitBtn.id, final: true, why: 'Final submit button' };
  }
  return JSON.stringify({
    fill,
    files,
    ask: [],
    summary: 'Application step',
    job: { title: 'Product Management Intern', company: 'FinEdge' },
    phase: 'form',
    ...(next ? { next } : {}),
  });
});

async function cdpClickButton(spSid, regex) {
  const rect = (
    await cdp.send(
      'Runtime.evaluate',
      {
        expression: `(() => {
          const b = [...document.querySelectorAll('button')]
            .filter(el => el.getBoundingClientRect().height > 0 && getComputedStyle(el).display !== 'none')
            .find(el => new RegExp(${JSON.stringify(regex.source)}, ${JSON.stringify(regex.flags)}).test((el.innerText || '').trim()));
          if (!b) return null;
          b.scrollIntoView({ block: 'center', inline: 'center' });
          const r = b.getBoundingClientRect();
          return { text: (b.innerText || '').trim(), x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`,
        returnByValue: true,
      },
      spSid,
    )
  ).result.value;
  if (!rect) return null;
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 }, spSid);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 }, spSid);
  return rect.text;
}

try {
  // Grant http://127.0.0.1/* via chrome://extensions developerPrivate API (same API Chrome Extensions settings page uses)
  const extMgr = await context.newPage();
  await extMgr.goto(`chrome://extensions/?id=${extId}`, { waitUntil: 'networkidle' });
  const permGrantResult = await extMgr.evaluate(async id => {
    try {
      await new Promise((res, rej) => {
        chrome.developerPrivate.addHostPermission(id, 'http://127.0.0.1/*', () => {
          if (chrome.runtime.lastError) rej(new Error(chrome.runtime.lastError.message));
          else res();
        });
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, err: String(e) };
    }
  }, extId);
  console.log('permGrantResult via chrome://extensions:', permGrantResult);
  await extMgr.close();

  const wbPage = await context.newPage();
  await wbPage.setViewportSize({ width: 1280, height: 860 });
  await wbPage.goto(`chrome-extension://${extId}/workbench.html`, { waitUntil: 'networkidle' });
  await wbPage.locator('input[placeholder*="Product Management"]').fill('Product Management Intern');
  await wbPage.locator('input[placeholder*="India"]').fill('Ghaziabad, India');
  await wbPage.getByRole('button', { name: 'Create my campaign' }).click();
  await wbPage.waitForTimeout(400);
  await wbPage.getByRole('button', { name: 'Profile & Answers' }).click();
  await wbPage.waitForTimeout(300);
  await wbPage.getByRole('button', { name: /I've signed in — read profile/i }).click();
  await wbPage.waitForTimeout(2500);
  await wbPage.evaluate(() => {
    const inputs = [...document.querySelectorAll('input, textarea')];
    const byPrev = lbl => inputs.find(i => (i.previousElementSibling?.innerText || '').trim().toLowerCase().startsWith(lbl.toLowerCase()));
    const set = (el, val) => {
      if (!el) return;
      el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    set(byPrev('Email'), 'arpit.singh.imt@example.com');
    set(byPrev('Phone'), '+91 9811122233');
    set(byPrev('Current city'), 'Ghaziabad');
    set(byPrev('State'), 'Uttar Pradesh');
    set(byPrev('Country'), 'India');
    set(byPrev('Address'), 'The Institute of Management Technology (IMT), Raj Nagar, Hapur Road, Post Box No. 137');
    set(byPrev('PIN'), '201001');
  });
  await wbPage.getByRole('button', { name: 'Save', exact: true }).first().click();
  await wbPage.waitForTimeout(300);
  await wbPage.locator('#profile-cv-file').setInputFiles(cvPath);
  await wbPage.waitForTimeout(1500);

  // Navigate to Workday
  const wdPage = await context.newPage();
  await wdPage.setViewportSize({ width: 1280, height: 860 });
  await wdPage.goto(`${fixtures.baseUrl}/workday`, { waitUntil: 'load' });
  await wdPage.bringToFront();

  await wbPage.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    const wd = tabs.find(t => t.url && t.url.includes('/workday'));
    await chrome.tabs.update(wd.id, { active: true });
    await chrome.sidePanel.open({ tabId: wd.id });
  });
  await new Promise(r => setTimeout(r, 1200));

  const targets = await cdp.send('Target.getTargets');
  const spTarget = targets.targetInfos.find(t => t.url.includes('sidepanel.html'));
  const { sessionId: spSid } = await cdp.send('Target.attachToTarget', { targetId: spTarget.targetId, flatten: true });
  await cdp.send('Runtime.enable', {}, spSid);

  const spBefore = (await cdp.send('Runtime.evaluate', { expression: `document.body.innerText`, returnByValue: true }, spSid)).result.value;
  const clickedBtn = await cdpClickButton(spSid, /Save and fill|Fill this|Apply on/i);

  // Poll up to 25s
  const timeline = [];
  for (let i = 0; i < 50; i++) {
    await new Promise(r => setTimeout(r, 500));
    const sp = (await cdp.send('Runtime.evaluate', { expression: `document.body.innerText`, returnByValue: true }, spSid)).result.value;
    const wdState = await wdPage.evaluate(() => ({
      step1Hidden: document.getElementById('step-1')?.classList.contains('hidden'),
      step2Hidden: document.getElementById('step-2')?.classList.contains('hidden'),
      step3Hidden: document.getElementById('step-3')?.classList.contains('hidden'),
      addr1: document.getElementById('wd-addr1')?.value,
      addr2: document.getElementById('wd-addr2')?.value,
      city: document.getElementById('wd-city')?.value,
      state: document.getElementById('wd-state-val')?.value,
      pin: document.getElementById('wd-pin')?.value,
      essay: document.getElementById('wd-essay')?.value,
      wc: document.getElementById('wd-wc')?.innerText,
      reviewText: document.getElementById('review-box')?.innerText,
    }));
    timeline.push({ t: (i + 1) * 500, prompts: session.state.capturedPrompts.length, appCard: sp.match(/APPLICATION[\s\S]{0,400}/)?.[0] || sp.slice(0, 250), wdState });
    if (/Ready to submit|Stopped|review|Submitted|Needs you/i.test(wdState.step3Hidden === false ? 'review' : sp.match(/APPLICATION[\s\S]{0,300}/)?.[0] || '')) {
      if (i > 4 && /Ready|Finish|Check|Nothing running|Review/i.test(sp.match(/APPLICATION[\s\S]{0,300}/)?.[0] || '')) break;
    }
  }

  await wdPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'probe-workday-filled.png'), fullPage: true });
  const shotSp = await cdp.send('Page.captureScreenshot', { format: 'png' }, spSid).catch(() => null);
  if (shotSp?.data) fs.writeFileSync(path.join(ARTIFACTS_DIR, 'probe-sp-after-workday.png'), Buffer.from(shotSp.data, 'base64'));

  fs.writeFileSync(
    path.join(RESULTS_DIR, 'step2-probe-workday-fill.json'),
    JSON.stringify({ permGrantResult, spBefore, clickedBtn, timeline: timeline.filter((x, i, a) => i === 0 || JSON.stringify(x.wdState) !== JSON.stringify(a[i - 1].wdState) || x.appCard !== a[i - 1].appCard), prompts: session.state.capturedPrompts }, null, 2),
  );
  console.log('WORKDAY FILL PROBE COMPLETE:', { permGrantResult, clickedBtn, promptsCount: session.state.capturedPrompts.length, finalWd: timeline.at(-1)?.wdState });
} finally {
  await session.close();
  await fixtures.close();
}
