import fs from 'node:fs';
import path from 'node:path';
import { launchExtensionSession } from './browser-session.mjs';
import { startFixtureServer, LINKEDIN_EASY_APPLY_HTML } from './fixture-server.mjs';

const RESULTS_DIR = path.join(import.meta.dirname, 'results');
const ARTIFACTS_DIR = path.join(import.meta.dirname, 'artifacts', 'step2');
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

// Minimal valid 1-page PDF containing Arpit Singh's CV text (extractable by PDF.js!)
function buildSampleCvPdf() {
  const lines = [
    'Arpit Singh',
    'PGDM (2026-2028), Institute of Management Technology (IMT) Ghaziabad',
    'Address: The Institute of Management Technology (IMT), Raj Nagar, Hapur Road, Post Box No. 137, Ghaziabad, Uttar Pradesh 201001, India',
    'Email: arpit.singh.imt@example.com | Phone: +91 9811122233',
    'Experience: Associate Product Intern at FinEdge Systems (May 2025 - Aug 2025).',
    'Led onboarding activation redesign improving conversion by 14 percent across 4000 weekly signups.',
    'Built funnel analytics dashboards using SQL and Python; ran 12 user usability tests.',
  ];
  const streamText = lines
    .map((l, idx) => `BT /F1 11 Tf 40 ${760 - idx * 20} Td (${l.replace(/[()\\]/g, '')}) Tj ET`)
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
fs.writeFileSync(cvPath, buildSampleCvPdf());

const fixtures = await startFixtureServer();
const session = await launchExtensionSession({ chatgptDelayMs: 600 });
session.setLinkedInRoute('https://www.linkedin.com/jobs/view/9001001/', () => LINKEDIN_EASY_APPLY_HTML);

const { context, extId } = session;

try {
  const wbPage = await context.newPage();
  await wbPage.setViewportSize({ width: 1280, height: 860 });
  await wbPage.goto(`chrome-extension://${extId}/workbench.html`, { waitUntil: 'networkidle' });

  // Complete cold-start campaign + read LinkedIn profile + upload CV + save Profile & Answers
  await wbPage.locator('input[placeholder*="Product Management"]').fill('Product Management Intern');
  await wbPage.locator('input[placeholder*="India"]').fill('Ghaziabad, India');
  await wbPage.getByRole('button', { name: 'Create my campaign' }).click();
  await wbPage.waitForTimeout(400);

  await wbPage.getByRole('button', { name: 'Profile & Answers' }).click();
  await wbPage.waitForTimeout(300);
  await wbPage.getByRole('button', { name: /I've signed in — read profile/i }).click();
  await wbPage.waitForTimeout(2600);

  // Inspect Workbench Profile inputs + CV upload control
  const wbProfileControls = await wbPage.evaluate(() => ({
    inputs: [...document.querySelectorAll('input, textarea, select')].map((el, i) => ({
      i,
      tag: el.tagName,
      type: el.getAttribute('type'),
      id: el.id || null,
      placeholder: el.getAttribute('placeholder'),
      value: el.value,
      prevLabel: el.previousElementSibling?.innerText?.trim() || null,
      parentText: el.parentElement?.innerText?.split('\n')[0]?.trim() || null,
    })),
    buttons: [...document.querySelectorAll('button')].map(b => ({
      text: (b.innerText || '').trim(),
      visible: b.offsetParent !== null,
    })),
  }));

  // Upload sample CV if file input exists on Profile & Answers
  const fileCount = await wbPage.locator('input[type="file"]').count();
  if (fileCount > 0) {
    await wbPage.locator('input[type="file"]').first().setInputFiles(cvPath);
    await wbPage.waitForTimeout(1200);
  }

  // Open Sidepanel in a regular tab AND capture complete section/view DOM structure
  const spPage = await context.newPage();
  await spPage.setViewportSize({ width: 420, height: 820 });
  await spPage.goto(`chrome-extension://${extId}/sidepanel.html`, { waitUntil: 'networkidle' });
  await spPage.waitForTimeout(600);

  const spDomMap = await spPage.evaluate(() => {
    const out = { bodyClass: document.body.className, sections: [], navButtons: [], hiddenPanels: [] };
    for (const b of document.querySelectorAll('button')) {
      const r = b.getBoundingClientRect();
      out.navButtons.push({
        text: (b.innerText || '').trim(),
        id: b.id || null,
        cls: b.className || null,
        ariaLabel: b.getAttribute('aria-label'),
        dataAttrs: Object.fromEntries([...b.attributes].filter(a => a.name.startsWith('data-')).map(a => [a.name, a.value])),
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        visible: r.width > 0 && r.height > 0 && getComputedStyle(b).display !== 'none',
      });
    }
    for (const el of document.querySelectorAll('main > *, section, [id*="panel"], [id*="tab"], [id*="view"], [id*="apply"], [class*="view"], [class*="tab"]')) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      out.hiddenPanels.push({
        tag: el.tagName,
        id: el.id || null,
        cls: String(el.className || '').slice(0, 80),
        display: cs.display,
        hiddenAttr: el.hasAttribute('hidden'),
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        textSample: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 140),
      });
    }
    return out;
  });

  // Also test clicking nav buttons via bounding coordinates / DOM inspection
  const clickResults = {};
  for (const label of ['Home', 'Jobs', 'People', 'Saved', 'Activity']) {
    const clicked = await spPage.evaluate(lbl => {
      const btns = [...document.querySelectorAll('button')].filter(b => (b.innerText || '').trim() === lbl);
      const target = btns.find(b => b.getBoundingClientRect().height > 0) || btns[0];
      if (!target) return { found: false };
      target.click();
      return { found: true, id: target.id, cls: target.className };
    }, label);
    await spPage.waitForTimeout(300);
    clickResults[label] = await spPage.evaluate(() => ({
      activeButtons: [...document.querySelectorAll('button')]
        .filter(b => b.className.includes('active') || b.getAttribute('aria-selected') === 'true' || b.getAttribute('aria-pressed') === 'true')
        .map(b => ({ text: (b.innerText || '').trim(), cls: b.className })),
      visibleButtons: [...document.querySelectorAll('button')]
        .filter(b => {
          const r = b.getBoundingClientRect();
          const cs = getComputedStyle(b);
          return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden';
        })
        .map(b => (b.innerText || '').trim())
        .filter(Boolean),
      visibleText: document.body.innerText.replace(/\s+/g, ' ').trim().slice(0, 500),
    }));
    clickResults[label].clickMeta = clicked;
  }

  // Test: open chrome.sidePanel OR separate window while LinkedIn Easy Apply or /workday is active tab!
  const jobPage = await context.newPage();
  await jobPage.setViewportSize({ width: 1280, height: 860 });
  await jobPage.goto(`${fixtures.baseUrl}/workday`, { waitUntil: 'load' });

  // Use spPage background API (chrome.windows.create popup for sidepanel.html) while jobPage is active in main window
  const mainWinInfo = await spPage.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    const workdayTab = tabs.find(t => t.url && t.url.includes('/workday'));
    if (workdayTab) {
      await chrome.tabs.update(workdayTab.id, { active: true });
      await chrome.windows.update(workdayTab.windowId, { focused: true });
    }
    const popupWin = await chrome.windows.create({
      url: chrome.runtime.getURL('sidepanel.html'),
      type: 'popup',
      width: 440,
      height: 860,
    });
    return {
      workdayTab: workdayTab ? { id: workdayTab.id, windowId: workdayTab.windowId, url: workdayTab.url } : null,
      popupWinId: popupWin.id,
      allTabs: tabs.map(t => ({ id: t.id, windowId: t.windowId, active: t.active, url: t.url })),
    };
  });

  await new Promise(r => setTimeout(r, 1200));
  const popupPanelPage = context.pages().find(p => p.url().includes('sidepanel.html') && p !== spPage);
  let popupApplyState = null;
  if (popupPanelPage) {
    // Re-focus workday tab first or query Jobs tab inside popupPanelPage
    await popupPanelPage.evaluate(() => {
      const jobsBtn = [...document.querySelectorAll('button')].find(b => (b.innerText || '').trim() === 'Jobs');
      if (jobsBtn) jobsBtn.click();
    }).catch(() => undefined);
    await popupPanelPage.waitForTimeout(500);
    popupApplyState = await popupPanelPage.evaluate(() => ({
      visibleButtons: [...document.querySelectorAll('button')]
        .filter(b => b.getBoundingClientRect().height > 0 && getComputedStyle(b).display !== 'none')
        .map(b => (b.innerText || '').trim())
        .filter(Boolean),
      visibleText: document.body.innerText.replace(/\s+/g, ' ').trim().slice(0, 1200),
      allApplyLikeButtons: [...document.querySelectorAll('button')]
        .filter(b => /fill|apply|save|resume|retry|queue/i.test(b.innerText || ''))
        .map(b => ({ text: (b.innerText || '').trim(), display: getComputedStyle(b).display, parentId: b.closest('[id]')?.id || null })),
    }));
    await popupPanelPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'sp-popup-jobs-with-workday.png'), fullPage: true });
  }

  // Also check if Workbench -> Jobs or Workbench -> Overview has "Open application" or manual URL add, OR what `sidepanel.html` shows on Saved/Jobs
  await wbPage.bringToFront();
  await wbPage.getByRole('button', { name: 'Jobs', exact: true }).first().click().catch(() => undefined);
  await wbPage.waitForTimeout(400);
  const wbJobsText = await wbPage.evaluate(() => ({
    text: document.body.innerText.slice(0, 1200),
    buttons: [...document.querySelectorAll('button')].filter(b => b.offsetParent !== null).map(b => (b.innerText || '').trim()),
  }));

  fs.writeFileSync(
    path.join(RESULTS_DIR, 'step2-probe-fill-ui.json'),
    JSON.stringify({ wbProfileControls, fileCount, spDomMap, clickResults, mainWinInfo, popupApplyState, wbJobsText }, null, 2),
  );
  console.log('PROBE FILL UI COMPLETE');
  console.log('fileCount:', fileCount);
  console.log('navButtons visible count:', spDomMap.navButtons.filter(b => b.visible).length);
  console.log('clickResults Jobs visibleButtons:', clickResults.Jobs?.visibleButtons);
  console.log('clickResults Saved visibleButtons:', clickResults.Saved?.visibleButtons);
  console.log('popupApplyState allApplyLikeButtons:', popupApplyState?.allApplyLikeButtons);
} finally {
  await session.close();
  await fixtures.close();
}
