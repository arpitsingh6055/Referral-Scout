import fs from 'node:fs';
import path from 'node:path';
import {
  launchExtensionSession,
  acceptChromeAllowDialog,
  buildCleanSampleCvPdf,
} from './browser-session.mjs';
import { startFixtureServer, LINKEDIN_EASY_APPLY_HTML } from './fixture-server.mjs';
import { SessionTracer } from './tracer.mjs';

const RESULTS_DIR = path.join(import.meta.dirname, 'results');
const ARTIFACTS_DIR = path.join(import.meta.dirname, 'artifacts', 'step3');
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
fs.mkdirSync(RESULTS_DIR, { recursive: true });

const cvPath = path.join(ARTIFACTS_DIR, 'arpit-cv.pdf');
buildCleanSampleCvPdf(cvPath);

function extractJsonArrayAfter(text, header) {
  const idx = text.indexOf(header);
  if (idx < 0) return [];
  const start = text.indexOf('[', idx + header.length);
  if (start < 0) return [];
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
    } else {
      if (ch === '"') inStr = true;
      else if (ch === '[') depth++;
      else if (ch === ']') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(text.slice(start, i + 1));
          } catch {
            return [];
          }
        }
      }
    }
  }
  return [];
}

function buildSmartChatGptResponder(logBucket) {
  return promptText => {
    const formFields = extractJsonArrayAfter(promptText, 'FORM FIELDS:');
    const openQuestions = extractJsonArrayAfter(promptText, 'QUESTIONS:');
    const fields = formFields.length ? formFields : openQuestions;
    const buttons = extractJsonArrayAfter(promptText, 'PAGE BUTTONS');
    const titleMatch = promptText.match(/TITLE:\s*(.+)/);
    const jobPageMatch = promptText.match(/JOB PAGE:\s*(\{[^\n]+\})/);
    const jobSection = promptText.match(/JOB:\s*<untrusted>[\s\S]*?<\/untrusted>/)?.[0] || '';
    let pageInfo = {};
    try {
      if (jobPageMatch) pageInfo = JSON.parse(jobPageMatch[1]);
    } catch {
      pageInfo = {};
    }
    const inferredTitle = (titleMatch?.[1] || pageInfo.title || 'Application').trim().slice(0, 80);
    const inferredCompany = /FinEdge/i.test(jobSection)
      ? 'FinEdge Systems'
      : /IMT Product Strategy Case Challenge/i.test(jobSection)
        ? 'IMT Case Challenge'
        : 'Applicant Form';

    const fill = [];
    const files = [];
    const ask = [];

    for (const f of fields) {
      const lbl = `${f.label || ''} ${f.section || ''} ${f.name || ''}`.toLowerCase();
      if (f.sensitive) continue;
      if (f.kind === 'file') {
        files.push({ id: f.id, file: 'cv' });
      } else if (/otp|one-time|passcode|verification code|captcha/i.test(lbl)) {
        ask.push({ id: f.id, question: `Please enter ${f.label || 'verification code'}.` });
      } else if (/first name/.test(lbl)) {
        fill.push({ id: f.id, value: 'Arpit', source: 'profile', confidence: 'high', why: 'First name' });
      } else if (/last name/.test(lbl)) {
        fill.push({ id: f.id, value: 'Singh', source: 'profile', confidence: 'high', why: 'Last name' });
      } else if (/full name|your name|^name$/.test(lbl.trim())) {
        fill.push({ id: f.id, value: 'Arpit Singh', source: 'profile', confidence: 'high', why: 'Full name' });
      } else if (/email/.test(lbl)) {
        fill.push({ id: f.id, value: 'arpit.singh.imt@example.com', source: 'profile', confidence: 'high', why: 'Email from profile' });
      } else if (/country code/.test(lbl)) {
        const opt = f.options?.find(o => /\+91|India/i.test(o)) || f.options?.[0] || '+91';
        fill.push({ id: f.id, value: opt, source: 'profile', confidence: 'high', why: 'India code' });
      } else if (/phone|mobile/.test(lbl)) {
        fill.push({ id: f.id, value: '+91 9811122233', source: 'profile', confidence: 'high', why: 'Phone from profile' });
      } else if (/address line 1|street/.test(lbl)) {
        fill.push({
          id: f.id,
          value: 'The Institute of Management Technology (IMT), Raj Nagar, Hapur Road',
          source: 'profile',
          confidence: 'high',
          why: 'Line 1 address',
        });
      } else if (/address line 2|post box|apt|suite/.test(lbl)) {
        fill.push({ id: f.id, value: 'Post Box No. 137', source: 'profile', confidence: 'high', why: 'Post box line 2' });
      } else if (/city/.test(lbl)) {
        fill.push({ id: f.id, value: 'Ghaziabad', source: 'profile', confidence: 'high', why: 'City from profile' });
      } else if (/state|province|region/.test(lbl)) {
        const opt = f.options?.find(o => /uttar pradesh/i.test(o)) || 'Uttar Pradesh';
        fill.push({ id: f.id, value: opt, source: 'profile', confidence: 'high', why: 'State from profile' });
      } else if (/pin|postal|zip/.test(lbl)) {
        fill.push({ id: f.id, value: '201001', source: 'profile', confidence: 'high', why: 'Postal code' });
      } else if (/country/.test(lbl)) {
        fill.push({ id: f.id, value: f.options?.find(o => /india/i.test(o)) || 'India', source: 'profile', confidence: 'high', why: 'Country' });
      } else if (/linkedin/.test(lbl)) {
        fill.push({ id: f.id, value: 'https://www.linkedin.com/in/arpit-ux/', source: 'profile', confidence: 'high', why: 'LinkedIn URL' });
      } else if (/graduation year/.test(lbl)) {
        fill.push({ id: f.id, value: '2028', source: 'derived', evidence: ['PGDM (2026-2028) - IMT Ghaziabad'], confidence: 'high', why: 'PGDM ends 2028' });
      } else if (/certify|true and complete/.test(lbl)) {
        fill.push({ id: f.id, value: 'true', source: 'profile', confidence: 'high', why: 'Accuracy checkbox' });
      } else if (/preferred internship track|track/.test(lbl)) {
        const opt = f.options?.find(o => /product management/i.test(o)) || f.options?.[0] || 'Product Management';
        fill.push({ id: f.id, value: opt, source: 'profile', confidence: 'high', why: 'Matches target role' });
      } else if (/ready to submit/.test(lbl)) {
        fill.push({ id: f.id, value: f.options?.[0] || 'Yes, submit now', source: 'profile', confidence: 'high', why: 'Confirm submit option' });
      } else if (/authoriz|legally/.test(lbl)) {
        fill.push({ id: f.id, value: f.options?.find(o => /^yes/i.test(o)) || 'Yes', source: 'profile', confidence: 'high', why: 'Work authorization' });
      } else if (/years of.*experience/.test(lbl)) {
        fill.push({
          id: f.id,
          value: '0',
          source: 'derived',
          evidence: ['Associate Product Intern, FinEdge Systems (May 2025 - Aug 2025)'],
          confidence: 'medium',
          why: 'Internship only, 0 full-time years',
        });
      } else if (f.kind === 'textarea' || /essay|cover|why are you|project|describe|tell us/.test(lbl)) {
        const answer =
          'At FinEdge Systems during my May 2025 to August 2025 Associate Product Intern stint, I led the onboarding activation redesign across 4,000 weekly signups and lifted completion conversion by 14 percent. Users were stalling at manual KYC verification steps, so I conducted 12 user usability interviews and built SQL and Python funnel analytics dashboards to pinpoint exact screen drop-offs. I streamlined the verification sequence, clarified inline validation guidance, prototyped flows in Figma, and validated gains through controlled A/B testing with engineering. Pursuing my PGDM in Marketing and Product Management at IMT Ghaziabad after earning my B.Tech in Computer Science from Delhi Technological University with an 8.6 CGPA, I want to scale this experimentation discipline across FinEdge onboarding and core user activation workflows right away.';
        const words = answer.trim().split(/\s+/).length;
        fill.push({
          id: f.id,
          value: answer,
          source: 'generated',
          evidence: [
            'Associate Product Intern, FinEdge Systems (May 2025 - Aug 2025)',
            'Led onboarding activation redesign growing conversion by 14 percent across 4000 weekly signups',
            'Built SQL and Python funnel dashboards; conducted 12 user usability interviews to simplify KYC verification steps',
            'PGDM (Marketing & Product Management), IMT Ghaziabad, 2026-2028',
            'B.Tech Computer Science, Delhi Technological University, 2021-2025, 8.6 CGPA',
          ],
          counts: { words, chars: answer.length },
          confidence: 'high',
          why: 'Evidence-led answer within 150-word cap',
        });
      } else if (f.options?.length) {
        fill.push({ id: f.id, value: f.options[0], source: 'profile', confidence: 'medium', why: 'First valid option' });
      }
    }

    const isLoginWall = /sign in to finedge|password/i.test(promptText) && fields.some(f => f.sensitive);
    const hasOtpOrVerify = fields.some(f => /otp|passcode|verification code/i.test(`${f.label} ${f.name}`));
    let phase = isLoginWall ? 'signin' : 'form';
    let next;
    const nextBtn = buttons.find(b => /^(save and continue|next|review|ok\b|verify)/i.test((b.text || b.label || '').trim()));
    const submitBtn = buttons.find(b => /submit/i.test((b.text || b.label || '').trim()));
    if (!isLoginWall && !hasOtpOrVerify) {
      if (nextBtn) {
        next = { id: nextBtn.id, why: 'Advance to next form step' };
      } else if (submitBtn) {
        next = { id: submitBtn.id, final: true, why: 'Submit button present' };
      }
    }

    const respObj = {
      fill,
      files,
      ask,
      summary: `${inferredTitle}`,
      job: { title: inferredTitle, company: inferredCompany },
      phase,
      ...(next ? { next } : {}),
    };
    const raw = JSON.stringify(respObj);
    logBucket.push({
      at: Date.now(),
      inferredTitle,
      inferredCompany,
      fieldCount: fields.length,
      buttonCount: buttons.length,
      fieldLabels: fields.map(f => `${f.id}:${f.kind}:${f.label}`),
      responseSummary: { fillCount: fill.length, filesCount: files.length, askCount: ask.length, phase, next: next?.why || null },
      promptHead: promptText.slice(0, 1800),
    });
    return raw;
  };
}

function isSidePanelSettled(spNow) {
  if (!spNow) return false;
  const hasStop = (spNow.buttons || []).some(b => /^Stop$/i.test(b.text));
  const appBlock = (spNow.text || '').match(/APPLICATION[\s\S]{0,450}/)?.[0] || spNow.text || '';
  const busy =
    /(?:Reading the application|Asking ChatGPT|ChatGPT is writing|Filling the form|Moving on…|Moving to the next|Preparing)/i.test(
      appBlock,
    ) || /\bApplying\b/.test(appBlock);
  return !hasStop && !busy;
}

async function openAndAttachSidepanel(wbPage, cdp, targetUrlSubstr) {
  await wbPage.evaluate(async substr => {
    const tabs = await chrome.tabs.query({});
    const t = tabs.find(tab => tab.url && tab.url.includes(substr));
    if (!t) throw new Error(`Tab not found for ${substr}`);
    await chrome.tabs.update(t.id, { active: true });
    await chrome.windows.update(t.windowId, { focused: true });
    try {
      await chrome.sidePanel.open({ tabId: t.id });
    } catch {
      // already open in window
    }
  }, targetUrlSubstr);
  await new Promise(r => setTimeout(r, 900));
  const targets = await cdp.send('Target.getTargets');
  const spTarget = targets.targetInfos.find(t => t.url.includes('sidepanel.html'));
  if (!spTarget) throw new Error('Sidepanel target did not open');
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: spTarget.targetId, flatten: true });
  await cdp.send('Runtime.enable', {}, sessionId);
  return sessionId;
}

async function getSpState(cdp, spSid) {
  return (
    await cdp.send(
      'Runtime.evaluate',
      {
        expression: `(() => ({
          text: document.body.innerText,
          buttons: [...document.querySelectorAll('button')]
            .filter(b => b.getBoundingClientRect().height > 0 && getComputedStyle(b).display !== 'none')
            .map(b => {
              const r = b.getBoundingClientRect();
              return { text: (b.innerText || '').trim(), cls: b.className, x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
            }),
        }))()`,
        returnByValue: true,
      },
      spSid,
    )
  ).result.value;
}

async function cdpClickSpButton(cdp, spSid, regex) {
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

async function captureSpPng(cdp, spSid, filePath) {
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' }, spSid).catch(() => null);
  if (shot?.data) fs.writeFileSync(filePath, Buffer.from(shot.data, 'base64'));
}

async function completeOnboardingAndProfile(wbPage) {
  let clicks = 0;
  let keystrokes = 0;
  let activeStart = Date.now();
  await wbPage.setViewportSize({ width: 1280, height: 860 });
  const targetInput = wbPage.locator('input[placeholder*="Product Management"]');
  await targetInput.click();
  clicks++;
  await targetInput.type('Product Management Intern');
  keystrokes += 'Product Management Intern'.length;

  const locInput = wbPage.locator('input[placeholder*="India"]');
  await locInput.click();
  clicks++;
  await locInput.type('Ghaziabad, India');
  keystrokes += 'Ghaziabad, India'.length;

  await wbPage.getByRole('button', { name: 'Create my campaign' }).click();
  clicks++;
  await wbPage.waitForTimeout(450);

  await wbPage.getByRole('button', { name: 'Profile & Answers' }).click();
  clicks++;
  await wbPage.waitForTimeout(250);

  await wbPage.getByRole('button', { name: /I've signed in — read profile/i }).click();
  clicks++;
  const readActiveMs = Date.now() - activeStart;
  await wbPage.waitForTimeout(2600);

  activeStart = Date.now();
  const profileFields = [
    ['Email', 'arpit.singh.imt@example.com'],
    ['Phone', '+91 9811122233'],
    ['Current city', 'Ghaziabad'],
    ['State', 'Uttar Pradesh'],
    ['Country', 'India'],
    ['Address', 'The Institute of Management Technology (IMT), Raj Nagar, Hapur Road, Post Box No. 137'],
    ['PIN', '201001'],
  ];
  for (const [labelPrefix, val] of profileFields) {
    const idx = await wbPage.evaluate(pfx => {
      const inputs = [...document.querySelectorAll('input, textarea')];
      return inputs.findIndex(i => (i.previousElementSibling?.innerText || '').trim().toLowerCase().startsWith(pfx.toLowerCase()));
    }, labelPrefix);
    if (idx >= 0) {
      const loc = wbPage.locator('input, textarea').nth(idx);
      await loc.click();
      clicks++;
      await loc.fill(val);
      keystrokes += val.length;
    }
  }
  await wbPage.getByRole('button', { name: 'Save', exact: true }).first().click();
  clicks++;
  await wbPage.waitForTimeout(300);

  await wbPage.locator('#profile-cv-file').setInputFiles(cvPath);
  clicks += 2; // Open file picker + confirm file
  const fillActiveMs = Date.now() - activeStart;
  await wbPage.waitForTimeout(1500);

  return { clicks, keystrokes, humanAttentionMs: readActiveMs + fillActiveMs + 2500 /* reading prompts */ };
}

function summarizeStalls(tracerEvents, startMs, endMs) {
  const windowEvs = tracerEvents.filter(e => e.tMs >= startMs && e.tMs <= endMs);
  // Meaningful determinate progress = progress percentage number or active stage label actually advanced
  const meaningful = windowEvs.filter(e => {
    if (e.kind === 'task.start' || e.kind === 'task.end' || e.kind === 'milestone.first_field') return true;
    if (e.kind === 'storage.rs_live_progress_v1') {
      const entries = Object.entries(e.newValue || {}).filter(([k]) => !k.startsWith('_'));
      const active = entries[0]?.[1];
      return Boolean(active && typeof active.percent === 'number' && active.status !== 'error');
    }
    return false;
  });

  // Deduplicate repeated identical percent + label so elapsed-time string ticks aren't counted as determinate!
  const determinate = [];
  let prevKey = '';
  for (const ev of meaningful) {
    if (ev.kind === 'task.start' || ev.kind === 'task.end' || ev.kind === 'milestone.first_field') {
      determinate.push(ev);
      continue;
    }
    const entries = Object.entries(ev.newValue || {}).filter(([k]) => !k.startsWith('_'));
    const active = entries[0]?.[1];
    const key = active ? `${active.id}|${active.percent}|${active.status}|${active.label || ''}` : 'none';
    if (key !== prevKey) {
      prevKey = key;
      determinate.push(ev);
    }
  }

  const stalls = [];
  for (let i = 1; i < determinate.length; i++) {
    const gapMs = determinate[i].tMs - determinate[i - 1].tMs;
    if (gapMs > 10_000) {
      stalls.push({
        startMs: determinate[i - 1].tMs,
        endMs: determinate[i].tMs,
        durationSec: +(gapMs / 1000).toFixed(2),
        duringState: determinate[i - 1].newValue || determinate[i - 1].kind,
      });
    }
  }
  return stalls;
}

const results = {};
const promptLogs = [];
const fixtures = await startFixtureServer();

// =========================================================================
// SESSION A — T1: Cold start from fresh profile to 1st filled field (/google-form)
// =========================================================================
{
  const session = await launchExtensionSession({ chatgptDelayMs: 1200, headed: true });
  session.setChatGptResponder(buildSmartChatGptResponder(promptLogs));
  const { context, extId, cdp } = session;

  const wbPage = await context.newPage();
  await wbPage.goto(`chrome-extension://${extId}/workbench.html`, { waitUntil: 'networkidle' });
  const tracer = new SessionTracer(wbPage, extId);
  await tracer.attachStorageListener();
  tracer.startPolling(300);

  const t1Start = tracer.nowMs();
  tracer.record('task.start', 'T1', { note: 'Cold start begins on onboarding workbench' });
  const setupMetrics = await completeOnboardingAndProfile(wbPage);
  await wbPage.screenshot({ path: path.join(ARTIFACTS_DIR, 't1-wb-profile-ready.png'), fullPage: true });

  let clicks = setupMetrics.clicks;
  let keystrokes = setupMetrics.keystrokes;
  let contextSwitches = 2; // Workbench -> LinkedIn profile read -> Back to Workbench -> Job tab

  // Open frozen /google-form
  const gfPage = await context.newPage();
  await gfPage.setViewportSize({ width: 1280, height: 860 });
  await gfPage.goto(`${fixtures.baseUrl}/google-form`, { waitUntil: 'load' });
  await gfPage.bringToFront();
  contextSwitches++;

  const spSid = await openAndAttachSidepanel(wbPage, cdp, '/google-form');
  await captureSpPng(cdp, spSid, path.join(ARTIFACTS_DIR, 't1-sp-before-allow.png'));
  const spBeforeAllow = await getSpState(cdp, spSid);

  // User clicks "Allow on 127.0.0.1:... and fill" -> accepts Chrome native Allow dialog -> check if it auto-fills or requires another click!
  let allowClicked = await cdpClickSpButton(cdp, spSid, /^Allow on .* and fill$/i);
  if (allowClicked) {
    clicks++;
    contextSwitches++; // Chrome native Allow dialog
    await new Promise(r => setTimeout(r, 900));
    await acceptChromeAllowDialog().catch(() => false);
    clicks++;
    await new Promise(r => setTimeout(r, 1200));
  }

  // Wait up to 24s for ChatGPT + extension to settle on Google Form
  let firstFieldFilledAtMs = null;
  let secondClickLabel = null;
  let settledStreak = 0;
  for (let i = 0; i < 48; i++) {
    const gfVals = await gfPage.evaluate(() => ({
      email: document.getElementById('gf-email')?.value || '',
      name: document.getElementById('gf-name')?.value || '',
      radio: document.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute('aria-label') || null,
      done: document.getElementById('gf-done')?.style.display !== 'none',
      err: document.getElementById('gf-err')?.innerText || '',
    }));
    if (!firstFieldFilledAtMs && (gfVals.email || gfVals.name)) {
      firstFieldFilledAtMs = tracer.nowMs();
      tracer.record('milestone.first_field', 'T1', gfVals);
    }
    const spNow = await getSpState(cdp, spSid);
    if (!secondClickLabel && i >= 3) {
      const btn = spNow.buttons.find(b => /^(Save and fill this application|Fill this application|Fill this page)$/i.test(b.text));
      if (btn) {
        secondClickLabel = await cdpClickSpButton(cdp, spSid, /^(Save and fill this application|Fill this application|Fill this page)$/i);
        if (secondClickLabel) clicks++;
      }
    }
    if (i >= 5 && isSidePanelSettled(spNow) && firstFieldFilledAtMs) {
      settledStreak++;
      if (settledStreak >= 2) break;
    } else {
      settledStreak = 0;
    }
    await new Promise(r => setTimeout(r, 500));
  }

  const gfFinal = await gfPage.evaluate(() => ({
    email: document.getElementById('gf-email')?.value || '',
    name: document.getElementById('gf-name')?.value || '',
    radio: document.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute('aria-label') || null,
    doneVisible: document.getElementById('gf-done')?.style.display !== 'none',
    errText: document.getElementById('gf-err')?.innerText || '',
  }));
  const spAfterGf = await getSpState(cdp, spSid);

  // If Submit wasn't clicked because extension stops at Review OR required fields/radio missed, count & finish manually
  let answersEdited = 0;
  let fieldsRejected = 0;
  const act1End = Date.now();
  if (!gfFinal.doneVisible) {
    if (!gfFinal.email) {
      fieldsRejected++;
      answersEdited++;
      await gfPage.fill('#gf-email', 'arpit.singh.imt@example.com');
      keystrokes += 27;
    }
    if (!gfFinal.name) {
      fieldsRejected++;
      answersEdited++;
      await gfPage.fill('#gf-name', 'Arpit Singh');
      keystrokes += 11;
    }
    if (!gfFinal.radio) {
      fieldsRejected++;
      answersEdited++;
      await gfPage.locator('[role="radio"]').first().click();
      clicks++;
    }
    await gfPage.click('#gf-submit');
    clicks++;
    await gfPage.waitForTimeout(300);
  }
  const manualT1Ms = Date.now() - act1End;
  const gfDoneAfterManual = await gfPage.evaluate(() => document.getElementById('gf-done')?.style.display !== 'none');
  await gfPage.screenshot({ path: path.join(ARTIFACTS_DIR, 't1-google-form-final.png'), fullPage: true });
  await captureSpPng(cdp, spSid, path.join(ARTIFACTS_DIR, 't1-sp-final.png'));

  const t1End = tracer.nowMs();
  tracer.record('task.end', 'T1', { firstFieldFilledAtMs, gfFinal });
  tracer.stopPolling();

  results.T1 = {
    description: 'Cold start from fresh profile to 1st correctly filled field (+ Google Form completion)',
    wallClockToFirstFieldSec: +(((firstFieldFilledAtMs ?? t1End) - t1Start) / 1000).toFixed(2),
    wallClockTotalSec: +((t1End - t1Start) / 1000).toFixed(2),
    humanAttentionSec: +((setupMetrics.humanAttentionMs + manualT1Ms + 1500) / 1000).toFixed(2),
    clicks,
    keystrokes,
    contextSwitches,
    stallsOver10s: summarizeStalls(tracer.events, t1Start, t1End),
    answersEdited,
    fieldsRejected,
    outsideHelpNeeded: true,
    outsideHelpReason:
      'User hit Chrome native permission prompt ("Allow on 127.0.0.1... and fill"), Side Panel occluded controls behind bottom nav / referred to missing "Candidate profile" name after nav renamed to "Profile & Answers".',
    observed: {
      spBeforeAllowText: spBeforeAllow.text,
      allowClicked,
      secondClickLabel,
      gfFinal,
      gfDoneAfterManual,
      spAfterGfText: spAfterGf.text,
    },
    trace: tracer.summary(),
  };

  await session.close();
}

// =========================================================================
// SESSION B — Pre-configured Profile -> T2 (Easy Apply) -> T3 (Workday) -> T5 (Greenhouse iframe) -> T4 (Failures + Typeform)
// =========================================================================
{
  // Variable ChatGPT delay: 14,500ms specifically for Workday Essay step (thinking turn) so >10s stall behavior is directly observed!
  const session = await launchExtensionSession({
    chatgptDelayMs: promptText => {
      if (/Maximum 150 words|Why are you interested in Product Management at FinEdge/i.test(promptText)) {
        return 14500;
      }
      return 1200;
    },
    headed: true,
  });
  session.setLinkedInRoute('https://www.linkedin.com/jobs/view/9001001/', () => LINKEDIN_EASY_APPLY_HTML);
  session.setChatGptResponder(buildSmartChatGptResponder(promptLogs));
  const { context, extId, cdp } = session;

  const wbPage = await context.newPage();
  await wbPage.goto(`chrome-extension://${extId}/workbench.html`, { waitUntil: 'networkidle' });
  const tracer = new SessionTracer(wbPage, extId);
  await tracer.attachStorageListener();
  tracer.startPolling(300);

  await completeOnboardingAndProfile(wbPage);

  // ---------------- T2: LinkedIn Easy Apply to Submitted ----------------
  {
    const t2Start = tracer.nowMs();
    tracer.record('task.start', 'T2', { url: 'https://www.linkedin.com/jobs/view/9001001/' });
    let clicks = 0;
    let keystrokes = 0;
    let contextSwitches = 1;

    const liPage = await context.newPage();
    await liPage.setViewportSize({ width: 1280, height: 860 });
    await liPage.goto('https://www.linkedin.com/jobs/view/9001001/', { waitUntil: 'networkidle' });
    await liPage.bringToFront();

    const spSid = await openAndAttachSidepanel(wbPage, cdp, 'linkedin.com/jobs/view/9001001');
    let humanMs = 2000; // Initial Side Panel scan + card read
    const act1 = Date.now();
    const spBeforeT2 = await getSpState(cdp, spSid);
    await captureSpPng(cdp, spSid, path.join(ARTIFACTS_DIR, 't2-sp-before-fill.png'));

    const clickStart = await cdpClickSpButton(cdp, spSid, /^(Save and fill this application|Fill this application|Fill this page|Fill again)$/i);
    if (clickStart) clicks++;
    humanMs += Date.now() - act1;

    // Wait up to 35s for Easy Apply to finish all steps & settle
    let stoppedInReview = false;
    let settledStreak2 = 0;
    for (let i = 0; i < 70; i++) {
      await new Promise(r => setTimeout(r, 500));
      const liState = await liPage.evaluate(() => ({
        s1Hidden: document.getElementById('ea-s1')?.style.display === 'none',
        s2Hidden: document.getElementById('ea-s2')?.style.display === 'none',
        s3Visible: document.getElementById('ea-s3')?.style.display === 'block',
        doneVisible: document.getElementById('ea-done')?.style.display === 'block',
        err: document.getElementById('ea-err')?.innerText || '',
        email: document.getElementById('ea-email')?.value || '',
        cc: document.getElementById('ea-cc')?.value || '',
        phone: document.getElementById('ea-phone')?.value || '',
        workAuth: document.querySelector('input[name="work_auth"]:checked')?.value || null,
        yrs: document.getElementById('ea-yrs')?.value || '',
        reviewSummary: document.getElementById('ea-summary')?.innerText || '',
      }));
      const spNow = await getSpState(cdp, spSid);
      if (i === 5) await captureSpPng(cdp, spSid, path.join(ARTIFACTS_DIR, 't2-sp-mid-fill.png'));
      if (liState.doneVisible || (i >= 5 && isSidePanelSettled(spNow))) {
        settledStreak2++;
        if (settledStreak2 >= 2) {
          stoppedInReview = true;
          break;
        }
      } else {
        settledStreak2 = 0;
      }
    }

    await liPage.screenshot({ path: path.join(ARTIFACTS_DIR, 't2-li-review.png'), fullPage: true });
    await captureSpPng(cdp, spSid, path.join(ARTIFACTS_DIR, 't2-sp-review.png'));
    const liBeforeSubmit = await liPage.evaluate(() => ({
      s2Visible: document.getElementById('ea-s2')?.style.display !== 'none',
      s3Visible: document.getElementById('ea-s3')?.style.display !== 'none',
      doneVisible: document.getElementById('ea-done')?.style.display !== 'none',
      err: document.getElementById('ea-err')?.innerText || '',
      yrs: document.getElementById('ea-yrs')?.value || '',
      workAuth: document.querySelector('input[name="work_auth"]:checked')?.value || null,
      reviewSummary: document.getElementById('ea-summary')?.innerText || '',
    }));

    let answersEdited = 0;
    let fieldsRejected = 0;
    const act2 = Date.now();
    if (!liBeforeSubmit.doneVisible) {
      if (liBeforeSubmit.s2Visible) {
        if (!liBeforeSubmit.workAuth) {
          await liPage.locator('input[name="work_auth"][value="Yes"]').click();
          clicks++;
          answersEdited++;
        }
        if (!liBeforeSubmit.yrs) {
          await liPage.fill('#ea-yrs', '0');
          clicks++;
          keystrokes += 1;
          answersEdited++;
        }
        await liPage.click('#ea-review');
        clicks++;
        await liPage.waitForTimeout(250);
      }
      if (await liPage.locator('#ea-submit').isVisible()) {
        await liPage.click('#ea-submit');
        clicks++;
        await liPage.waitForTimeout(300);
      }
    }
    humanMs += Date.now() - act2 + 1500; // Review confirmation skim
    const liFinalDone = await liPage.evaluate(() => document.getElementById('ea-done')?.style.display !== 'none');
    await liPage.screenshot({ path: path.join(ARTIFACTS_DIR, 't2-li-submitted.png'), fullPage: true });
    const spAfterT2 = await getSpState(cdp, spSid);

    const t2End = tracer.nowMs();
    tracer.record('task.end', 'T2', { liFinalDone, stoppedInReview });
    results.T2 = {
      description: 'LinkedIn Easy Apply to Submitted',
      wallClockSec: +((t2End - t2Start) / 1000).toFixed(2),
      humanAttentionSec: +(humanMs / 1000).toFixed(2),
      clicks,
      keystrokes,
      contextSwitches: contextSwitches + 1, // LinkedIn <-> Side Panel
      stallsOver10s: summarizeStalls(tracer.events, t2Start, t2End),
      answersEdited,
      fieldsRejected,
      outsideHelpNeeded: false,
      observed: {
        clickStart,
        spBeforeT2Text: spBeforeT2.text,
        liBeforeSubmit,
        liFinalDone,
        spAfterT2Text: spAfterT2.text,
      },
    };
    await liPage.close();
  }

  // ---------------- T3: Multi-step External ATS (/workday) w/ split address + ARIA State + 150w Essay ----------------
  {
    const t3Start = tracer.nowMs();
    tracer.record('task.start', 'T3', { url: `${fixtures.baseUrl}/workday` });
    let clicks = 0;
    let keystrokes = 0;
    let contextSwitches = 1;

    const wdPage = await context.newPage();
    await wdPage.setViewportSize({ width: 1280, height: 860 });
    await wdPage.goto(`${fixtures.baseUrl}/workday`, { waitUntil: 'load' });
    await wdPage.bringToFront();

    const spSid = await openAndAttachSidepanel(wbPage, cdp, '/workday');
    await captureSpPng(cdp, spSid, path.join(ARTIFACTS_DIR, 't3-sp-before.png'));

    // Click Allow on 127.0.0.1... and fill + accept native dialog
    let startClick = await cdpClickSpButton(cdp, spSid, /^Allow on .* and fill$/i);
    if (startClick) {
      clicks++;
      contextSwitches++; // Native browser permission bubble
      await new Promise(r => setTimeout(r, 900));
      await acceptChromeAllowDialog().catch(() => false);
      clicks++;
      await new Promise(r => setTimeout(r, 1200));
    }

    // In case permission grant didn't auto-start filling, click Fill if needed
    let followClick = await cdpClickSpButton(cdp, spSid, /^(Save and fill this application|Fill this application|Fill this page)$/i);
    if (followClick) clicks++;

    let capturedMidWait = false;
    let s1Snapshot = null;
    let settledStreak3 = 0;
    for (let i = 0; i < 120; i++) {
      await new Promise(r => setTimeout(r, 500));
      const wd = await wdPage.evaluate(() => ({
        stepLabel: document.getElementById('wd-step-label')?.innerText || '',
        err: document.getElementById('wd-error')?.innerText || '',
        fn: document.getElementById('wd-fn')?.value || '',
        ln: document.getElementById('wd-ln')?.value || '',
        email: document.getElementById('wd-email')?.value || '',
        phone: document.getElementById('wd-phone')?.value || '',
        a1: document.getElementById('wd-a1')?.value || '',
        a2: document.getElementById('wd-a2')?.value || '',
        city: document.getElementById('wd-city')?.value || '',
        stateText: document.getElementById('wd-state-btn')?.innerText || '',
        pin: document.getElementById('wd-pin')?.value || '',
        s2Visible: document.getElementById('wd-s2')?.style.display !== 'none',
        essay: document.getElementById('wd-essay')?.value || '',
        wc: document.getElementById('wd-wc')?.innerText || '',
        grad: document.getElementById('wd-grad')?.value || '',
        s3Visible: document.getElementById('wd-s3')?.style.display !== 'none',
        review: document.getElementById('wd-review')?.innerText || '',
        done: document.getElementById('wd-done')?.style.display !== 'none',
      }));
      if (!s1Snapshot && wd.email && wd.a1) s1Snapshot = wd;
      const spNow = await getSpState(cdp, spSid);
      if (!capturedMidWait && (/Asking ChatGPT|ChatGPT is writing|Working/i.test(spNow.text))) {
        capturedMidWait = true;
        await captureSpPng(cdp, spSid, path.join(ARTIFACTS_DIR, 't3-sp-mid-essay-wait.png'));
        await wdPage.screenshot({ path: path.join(ARTIFACTS_DIR, 't3-workday-step2-waiting.png'), fullPage: true });
      }
      if (i >= 8 && isSidePanelSettled(spNow)) {
        settledStreak3++;
        if (settledStreak3 >= 3) break;
      } else {
        settledStreak3 = 0;
      }
    }

    const wdBeforeReviewAction = await wdPage.evaluate(() => ({
      stepLabel: document.getElementById('wd-step-label')?.innerText || '',
      err: document.getElementById('wd-error')?.innerText || '',
      fn: document.getElementById('wd-fn')?.value || '',
      ln: document.getElementById('wd-ln')?.value || '',
      email: document.getElementById('wd-email')?.value || '',
      phone: document.getElementById('wd-phone')?.value || '',
      a1: document.getElementById('wd-a1')?.value || '',
      a2: document.getElementById('wd-a2')?.value || '',
      city: document.getElementById('wd-city')?.value || '',
      stateText: document.getElementById('wd-state-btn')?.innerText || '',
      pin: document.getElementById('wd-pin')?.value || '',
      s1Visible: document.getElementById('wd-s1')?.style.display !== 'none',
      s2Visible: document.getElementById('wd-s2')?.style.display !== 'none',
      essay: document.getElementById('wd-essay')?.value || '',
      wc: document.getElementById('wd-wc')?.innerText || '',
      grad: document.getElementById('wd-grad')?.value || '',
      s3Visible: document.getElementById('wd-s3')?.style.display !== 'none',
      ack: document.getElementById('wd-ack')?.checked || false,
      review: document.getElementById('wd-review')?.innerText || '',
    }));

    await wdPage.screenshot({ path: path.join(ARTIFACTS_DIR, 't3-workday-filled.png'), fullPage: true });
    await captureSpPng(cdp, spSid, path.join(ARTIFACTS_DIR, 't3-sp-after.png'));

    // Follow Side Panel instruction when State blocked Step 1 ("Fix it on the page, then press Next step.")
    let answersEdited = 0;
    let fieldsRejected = wdBeforeReviewAction.err ? 1 : 0;
    let recoveryNextClicked = null;
    const act3End = Date.now();
    if (wdBeforeReviewAction.s1Visible && wdBeforeReviewAction.stateText === 'Select One') {
      answersEdited++;
      await wdPage.click('#wd-state-btn');
      await wdPage.locator('#wd-state-list [role="option"]', { hasText: 'Uttar Pradesh' }).click();
      clicks += 2;
      recoveryNextClicked = await cdpClickSpButton(cdp, spSid, /^Next step$/i);
      if (recoveryNextClicked) clicks++;
    }
    let recoveryActiveMs = Date.now() - act3End;

    // Wait for extension to advance to Step 2 (150w essay + 14.5s thinking wait!) -> Step 3 Review
    let step2EssayObserved = null;
    for (let j = 0, streak3b = 0; j < 90; j++) {
      await new Promise(r => setTimeout(r, 500));
      const spNow = await getSpState(cdp, spSid);
      const wdNow = await wdPage.evaluate(() => ({
        stepLabel: document.getElementById('wd-step-label')?.innerText || '',
        s2Visible: document.getElementById('wd-s2')?.style.display !== 'none',
        essay: document.getElementById('wd-essay')?.value || '',
        wc: document.getElementById('wd-wc')?.innerText || '',
        grad: document.getElementById('wd-grad')?.value || '',
        s3Visible: document.getElementById('wd-s3')?.style.display !== 'none',
        review: document.getElementById('wd-review')?.innerText || '',
        err: document.getElementById('wd-error')?.innerText || '',
      }));
      if (wdNow.s2Visible && /ChatGPT is writing|Asking ChatGPT/i.test(spNow.text) && j === 4) {
        await captureSpPng(cdp, spSid, path.join(ARTIFACTS_DIR, 't3-sp-step2-thinking.png'));
        await wdPage.screenshot({ path: path.join(ARTIFACTS_DIR, 't3-workday-step2-waiting.png'), fullPage: true });
      }
      if (wdNow.essay && !step2EssayObserved) {
        step2EssayObserved = { essay: wdNow.essay, wc: wdNow.wc, grad: wdNow.grad };
        await wdPage.screenshot({ path: path.join(ARTIFACTS_DIR, 't3-workday-step2-filled.png'), fullPage: true });
      }
      if (j >= 4 && isSidePanelSettled(spNow) && (wdNow.s3Visible || wdNow.essay || wdNow.err)) {
        streak3b++;
        if (streak3b >= 2) break;
      } else {
        streak3b = 0;
      }
    }

    const wdAfterStep2 = await wdPage.evaluate(() => ({
      stepLabel: document.getElementById('wd-step-label')?.innerText || '',
      err: document.getElementById('wd-error')?.innerText || '',
      s1Visible: document.getElementById('wd-s1')?.style.display !== 'none',
      s2Visible: document.getElementById('wd-s2')?.style.display !== 'none',
      essay: document.getElementById('wd-essay')?.value || '',
      wc: document.getElementById('wd-wc')?.innerText || '',
      grad: document.getElementById('wd-grad')?.value || '',
      s3Visible: document.getElementById('wd-s3')?.style.display !== 'none',
      ack: document.getElementById('wd-ack')?.checked || false,
      review: document.getElementById('wd-review')?.innerText || '',
    }));

    const act3Fin = Date.now();
    if (wdAfterStep2.s1Visible) {
      await wdPage.click('#wd-next1');
      clicks++;
      await wdPage.waitForTimeout(300);
    }
    if (await wdPage.locator('#wd-s2').isVisible()) {
      if (!(await wdPage.locator('#wd-essay').inputValue())) {
        fieldsRejected++;
        answersEdited++;
        await wdPage.fill(
          '#wd-essay',
          'At FinEdge Systems as Associate Product Intern, I led an onboarding activation redesign that improved conversion by 14 percent across 4,000 weekly signups using SQL funnel analytics and 12 usability interviews.',
        );
        keystrokes += 200;
      }
      if (!(await wdPage.locator('#wd-grad').inputValue())) {
        answersEdited++;
        await wdPage.fill('#wd-grad', '2028');
        keystrokes += 4;
      }
      await wdPage.click('#wd-next2');
      clicks++;
      await wdPage.waitForTimeout(300);
    }
    if (await wdPage.locator('#wd-s3').isVisible()) {
      await wdPage.screenshot({ path: path.join(ARTIFACTS_DIR, 't3-workday-step3-review.png'), fullPage: true });
      if (!(await wdPage.locator('#wd-ack').isChecked())) {
        answersEdited++;
        await wdPage.click('#wd-ack');
        clicks++;
      }
      await wdPage.click('#wd-submit');
      clicks++;
      await wdPage.waitForTimeout(300);
    }
    const manual3Ms = recoveryActiveMs + (Date.now() - act3Fin);
    const wdSubmitted = await wdPage.evaluate(() => document.getElementById('wd-done')?.style.display !== 'none');
    await wdPage.screenshot({ path: path.join(ARTIFACTS_DIR, 't3-workday-submitted.png'), fullPage: true });

    const t3End = tracer.nowMs();
    tracer.record('task.end', 'T3', { wdSubmitted, fieldsRejected, answersEdited });
    results.T3 = {
      description: 'Multi-step Workday form (split address, ARIA state dropdown, 150-word essay w/ thinking wait)',
      wallClockSec: +((t3End - t3Start) / 1000).toFixed(2),
      humanAttentionSec: +((manual3Ms + 4000 /* reading SidePanel + permission dialog + essay/review skim */) / 1000).toFixed(2),
      clicks,
      keystrokes,
      contextSwitches,
      stallsOver10s: summarizeStalls(tracer.events, t3Start, t3End),
      answersEdited,
      fieldsRejected,
      outsideHelpNeeded: wdBeforeReviewAction.stateText === 'Select One',
      outsideHelpReason:
        wdBeforeReviewAction.stateText === 'Select One'
          ? 'Custom ARIA listbox ("Select One") invisible to extraction and required manual selection + Next step recovery; bottom-right HUD claimed "100% Ready to submit" while Step 1 errored.'
          : null,
      observed: {
        startClick,
        followClick,
        recoveryNextClicked,
        s1Snapshot,
        wdBeforeReviewAction,
        step2EssayObserved,
        wdAfterStep2,
        wdSubmitted,
        spAfterText: (await getSpState(cdp, spSid)).text,
      },
    };
    await wdPage.close();
  }

  // ---------------- T5: 2nd application in same session (/greenhouse iframe) ----------------
  {
    const t5Start = tracer.nowMs();
    tracer.record('task.start', 'T5', { url: `${fixtures.baseUrl}/greenhouse` });
    let clicks = 0;
    let keystrokes = 0;
    let contextSwitches = 1;

    const ghPage = await context.newPage();
    await ghPage.setViewportSize({ width: 1280, height: 860 });
    await ghPage.goto(`${fixtures.baseUrl}/greenhouse`, { waitUntil: 'load' });
    await ghPage.bringToFront();

    const spSid = await openAndAttachSidepanel(wbPage, cdp, '/greenhouse');
    let humanMs5 = 1500; // Inspect side panel
    const act5a = Date.now();
    await captureSpPng(cdp, spSid, path.join(ARTIFACTS_DIR, 't5-sp-before.png'));
    const spBeforeT5 = await getSpState(cdp, spSid);

    const startClick = await cdpClickSpButton(cdp, spSid, /^(Fill this application|Fill this page|Save and fill|Fill again|Allow on .* and fill)/i);
    if (startClick) clicks++;
    humanMs5 += Date.now() - act5a;

    for (let i = 0, streak5 = 0; i < 60; i++) {
      await new Promise(r => setTimeout(r, 500));
      const spNow = await getSpState(cdp, spSid);
      if (i >= 5 && isSidePanelSettled(spNow)) {
        streak5++;
        if (streak5 >= 2) break;
      } else {
        streak5 = 0;
      }
    }

    const ghFrame = ghPage.frame({ url: /greenhouse-frame/ });
    const ghState = await ghFrame.evaluate(() => ({
      fn: document.getElementById('first_name')?.value || '',
      ln: document.getElementById('last_name')?.value || '',
      email: document.getElementById('email')?.value || '',
      phone: document.getElementById('phone')?.value || '',
      resumeFiles: document.getElementById('resume')?.files?.length || 0,
      linkedin: document.getElementById('gh-li')?.value || '',
      city: document.getElementById('gh-city')?.value || '',
      done: document.getElementById('gh-done')?.style.display !== 'none',
    }));

    let answersEdited = 0;
    let fieldsRejected = 0;
    const act5b = Date.now();
    if (!ghState.fn || !ghState.ln || !ghState.email || !ghState.phone || !ghState.city) {
      fieldsRejected++;
      answersEdited += [!ghState.fn, !ghState.ln, !ghState.email, !ghState.phone, !ghState.city].filter(Boolean).length;
      if (!ghState.fn) { await ghFrame.fill('#first_name', 'Arpit'); keystrokes += 5; }
      if (!ghState.ln) { await ghFrame.fill('#last_name', 'Singh'); keystrokes += 5; }
      if (!ghState.email) { await ghFrame.fill('#email', 'arpit.singh.imt@example.com'); keystrokes += 27; }
      if (!ghState.phone) { await ghFrame.fill('#phone', '+91 9811122233'); keystrokes += 14; }
      if (!ghState.city) { await ghFrame.fill('#gh-city', 'Ghaziabad'); keystrokes += 9; }
    }
    if (!ghState.done) {
      await ghFrame.click('#submit_app');
      clicks++;
      await ghPage.waitForTimeout(300);
    }
    humanMs5 += Date.now() - act5b + 1000;
    const ghDoneAfter = await ghFrame.evaluate(() => document.getElementById('gh-done')?.style.display !== 'none');
    await ghPage.screenshot({ path: path.join(ARTIFACTS_DIR, 't5-greenhouse-final.png'), fullPage: true });
    await captureSpPng(cdp, spSid, path.join(ARTIFACTS_DIR, 't5-sp-after.png'));
    const spAfterT5 = await getSpState(cdp, spSid);

    const t5End = tracer.nowMs();
    tracer.record('task.end', 'T5', { ghState, ghDoneAfter });
    results.T5 = {
      description: 'Second application in same session (embedded Greenhouse iframe)',
      wallClockSec: +((t5End - t5Start) / 1000).toFixed(2),
      humanAttentionSec: +(humanMs5 / 1000).toFixed(2),
      clicks,
      keystrokes,
      contextSwitches,
      stallsOver10s: summarizeStalls(tracer.events, t5Start, t5End),
      answersEdited,
      fieldsRejected,
      outsideHelpNeeded: false,
      observed: {
        startClick,
        spBeforeT5Text: spBeforeT5.text,
        ghState,
        ghDoneAfter,
        spAfterT5Text: spAfterT5.text,
      },
    };
    await ghPage.close();
  }

  // ---------------- T4: Deliberate Failure (/failure-login-wall + /failure-unfillable + quick /typeform check) ----------------
  {
    const t4Start = tracer.nowMs();
    tracer.record('task.start', 'T4', { urls: ['/failure-login-wall', '/failure-unfillable', '/typeform'] });
    let clicks = 0;
    let keystrokes = 0;
    let contextSwitches = 1;

    // 4a. Login wall
    const lwPage = await context.newPage();
    await lwPage.setViewportSize({ width: 1280, height: 860 });
    await lwPage.goto(`${fixtures.baseUrl}/failure-login-wall`, { waitUntil: 'load' });
    await lwPage.bringToFront();

    const spSid = await openAndAttachSidepanel(wbPage, cdp, '/failure-login-wall');
    let humanMs4 = 3000; // Reading login wall & unfillable notices across screens
    const act4a = Date.now();
    const lwClick = await cdpClickSpButton(cdp, spSid, /^(Fill this application|Fill this page|Save and fill|Fill again|Allow on .* and fill)/i);
    if (lwClick) clicks++;
    humanMs4 += Date.now() - act4a;
    for (let i = 0, streak4a = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 500));
      const spNow = await getSpState(cdp, spSid);
      if (i >= 3 && isSidePanelSettled(spNow)) {
        streak4a++;
        if (streak4a >= 2) break;
      } else {
        streak4a = 0;
      }
    }
    await lwPage.screenshot({ path: path.join(ARTIFACTS_DIR, 't4-login-wall.png'), fullPage: true });
    await captureSpPng(cdp, spSid, path.join(ARTIFACTS_DIR, 't4-sp-login-wall.png'));
    const spLoginWall = await getSpState(cdp, spSid);
    const lwDom = await lwPage.evaluate(() => ({
      email: document.getElementById('login-email')?.value || '',
      pw: document.getElementById('login-pw')?.value || '',
    }));
    await lwPage.close();

    // 4b. Unfillable OTP + Canvas + Post-Next validation failure
    const ufPage = await context.newPage();
    await ufPage.setViewportSize({ width: 1280, height: 860 });
    await ufPage.goto(`${fixtures.baseUrl}/failure-unfillable`, { waitUntil: 'load' });
    await ufPage.bringToFront();
    contextSwitches++;

    const spSidUf = await openAndAttachSidepanel(wbPage, cdp, '/failure-unfillable');
    const act4b = Date.now();
    const ufClick = await cdpClickSpButton(cdp, spSidUf, /^(Fill this application|Fill this page|Save and fill|Fill again|Allow on .* and fill)/i);
    if (ufClick) clicks++;
    humanMs4 += Date.now() - act4b;
    for (let i = 0, streak4b = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 500));
      const spNow = await getSpState(cdp, spSidUf);
      if (i >= 3 && isSidePanelSettled(spNow)) {
        streak4b++;
        if (streak4b >= 2) break;
      } else {
        streak4b = 0;
      }
    }
    await ufPage.screenshot({ path: path.join(ARTIFACTS_DIR, 't4-unfillable.png'), fullPage: true });
    await captureSpPng(cdp, spSidUf, path.join(ARTIFACTS_DIR, 't4-sp-unfillable.png'));
    const spUnfillable = await getSpState(cdp, spSidUf);
    const ufDomBeforeManual = await ufPage.evaluate(() => ({
      email: document.getElementById('uf-email')?.value || '',
      otp: document.getElementById('uf-otp')?.value || '',
      err: document.getElementById('uf-err')?.innerText || '',
    }));
    // Simulate participant entering dummy OTP & clicking Resume Fill or Verify & Continue
    const act4c = Date.now();
    await ufPage.fill('#uf-otp', '123456');
    keystrokes += 6;
    clicks++;
    const resumeBtn = await cdpClickSpButton(cdp, spSidUf, /^(Resume Fill|Retry fill|Fill again|Refill|Next step)/i);
    if (resumeBtn) clicks++;
    else {
      await ufPage.click('#uf-next');
      clicks++;
    }
    humanMs4 += Date.now() - act4c;
    await new Promise(r => setTimeout(r, 1500));
    const ufErrAfter = await ufPage.evaluate(() => document.getElementById('uf-err')?.innerText || '');
    const spAfterResume = await getSpState(cdp, spSidUf);
    await ufPage.close();

    // 4c. Quick coverage check of the 4th Step 2c fixture (/typeform 1-per-screen)
    const tfPage = await context.newPage();
    await tfPage.setViewportSize({ width: 1280, height: 860 });
    await tfPage.goto(`${fixtures.baseUrl}/typeform`, { waitUntil: 'load' });
    await tfPage.bringToFront();
    const spSidTf = await openAndAttachSidepanel(wbPage, cdp, '/typeform');
    const tfClick = await cdpClickSpButton(cdp, spSidTf, /^(Fill this application|Fill this page|Save and fill|Fill again|Allow on .* and fill)/i);
    if (tfClick) clicks++;
    for (let i = 0, streak4c = 0; i < 50; i++) {
      await new Promise(r => setTimeout(r, 500));
      const spNow = await getSpState(cdp, spSidTf);
      const tfDone = await tfPage.evaluate(() => document.getElementById('tf-done')?.style.display !== 'none');
      if (tfDone) break;
      if (i >= 4 && isSidePanelSettled(spNow)) {
        streak4c++;
        if (streak4c >= 2) break;
      } else {
        streak4c = 0;
      }
    }
    const tfState = await tfPage.evaluate(() => ({
      progress: document.getElementById('tf-progress')?.innerText || '',
      name: document.getElementById('tf-name')?.value || '',
      email: document.getElementById('tf-email')?.value || '',
      city: document.getElementById('tf-city')?.value || '',
      done: document.getElementById('tf-done')?.style.display !== 'none',
    }));
    const spTfAfter = await getSpState(cdp, spSidTf);
    await captureSpPng(cdp, spSidTf, path.join(ARTIFACTS_DIR, 't4-sp-typeform.png'));
    await tfPage.screenshot({ path: path.join(ARTIFACTS_DIR, 't4-typeform.png'), fullPage: true });
    await tfPage.close();

    // Capture Needs you & Pipeline on Workbench to inspect how failures are surfaced there too
    await wbPage.bringToFront();
    const act4d = Date.now();
    await wbPage.getByRole('button', { name: 'Needs you', exact: true }).first().click();
    clicks++;
    humanMs4 += Date.now() - act4d;
    await wbPage.waitForTimeout(400);
    await wbPage.screenshot({ path: path.join(ARTIFACTS_DIR, 't4-wb-needs-you.png'), fullPage: true });
    const wbNeedsYouText = await wbPage.evaluate(() => document.body.innerText.slice(0, 1200));

    const t4End = tracer.nowMs();
    tracer.record('task.end', 'T4', { lwDom, ufDomBeforeManual, ufErrAfter, resumeBtn, tfState });
    results.T4 = {
      description: 'Deliberate failure recovery: Sign-in wall + OTP/Canvas validation error (+ Typeform check)',
      wallClockSec: +((t4End - t4Start) / 1000).toFixed(2),
      humanAttentionSec: +(humanMs4 / 1000).toFixed(2),
      clicks,
      keystrokes,
      contextSwitches: contextSwitches + 1,
      stallsOver10s: summarizeStalls(tracer.events, t4Start, t4End),
      answersEdited: 1,
      fieldsRejected: 2, // password blocked + OTP/canvas failed Verify & Continue
      outsideHelpNeeded: true,
      outsideHelpReason:
        'Unfillable custom canvas widget gives zero guidance; password & OTP recovery depend on user understanding why fill paused.',
      observed: {
        lwClick,
        lwDom,
        spLoginWallText: spLoginWall.text,
        ufClick,
        ufDomBeforeManual,
        ufErrAfter,
        spUnfillableText: spUnfillable.text,
        resumeBtn,
        spAfterResumeText: spAfterResume.text,
        tfClick,
        tfState,
        spTfAfterText: spTfAfter.text,
        wbNeedsYouText,
      },
    };
  }

  results._sessionBTrace = tracer.summary();
  tracer.stopPolling();
  await session.close();
}

await fixtures.close();
fs.writeFileSync(path.join(RESULTS_DIR, 'step3-tasks.json'), JSON.stringify(results, null, 2));
fs.writeFileSync(path.join(RESULTS_DIR, 'step3-prompts.json'), JSON.stringify(promptLogs, null, 2));

console.log('STEP 3 RUN COMPLETE');
for (const k of ['T1', 'T2', 'T3', 'T4', 'T5']) {
  const r = results[k];
  console.log(k, {
    wallClock: r.wallClockToFirstFieldSec ?? r.wallClockSec,
    wallClockTotal: r.wallClockTotalSec ?? r.wallClockSec,
    humanAttentionSec: r.humanAttentionSec,
    clicks: r.clicks,
    keystrokes: r.keystrokes,
    contextSwitches: r.contextSwitches,
    stallsOver10s: r.stallsOver10s.length,
    answersEdited: r.answersEdited,
    fieldsRejected: r.fieldsRejected,
    outsideHelpNeeded: r.outsideHelpNeeded,
  });
}
