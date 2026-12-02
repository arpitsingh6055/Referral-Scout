import fs from 'node:fs';
import path from 'node:path';
import { launchExtensionSession } from './browser-session.mjs';
import { startFixtureServer, LINKEDIN_EASY_APPLY_HTML } from './fixture-server.mjs';

const RESULTS_DIR = path.join(import.meta.dirname, 'results');
const ARTIFACTS_DIR = path.join(import.meta.dirname, 'artifacts', 'step2');
const cvPath = path.join(ARTIFACTS_DIR, 'sample-cv.pdf');

const fixtures = await startFixtureServer();
const session = await launchExtensionSession({ chatgptDelayMs: 900 });
session.setLinkedInRoute('https://www.linkedin.com/jobs/view/9001001/', () => LINKEDIN_EASY_APPLY_HTML);

// Realistic responder that reads IDs / labels from prompt and returns valid JSON
session.setChatGptResponder(promptText => {
  const fill = [];
  if (/ea-yrs|years of experience/i.test(promptText)) {
    // find candidate id/key from prompt lines
    const m = promptText.match(/([a-z0-9_:-]*ea-yrs[^\s,\]]*)/i) || promptText.match(/\b(f\d+)\b[^\n]*years of experience/i);
    if (m) fill.push({ id: m[1], value: '2' });
  }
  return JSON.stringify({ fill, files: [], ask: [] });
});

const { context, extId, cdp } = session;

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
  await wbPage.waitForTimeout(2600);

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

  // Open LinkedIn Easy Apply
  const liPage = await context.newPage();
  await liPage.setViewportSize({ width: 1280, height: 860 });
  await liPage.goto('https://www.linkedin.com/jobs/view/9001001/', { waitUntil: 'networkidle' });
  await liPage.bringToFront();

  // Open Sidepanel attached to liPage
  await wbPage.evaluate(async () => {
    window.__openSp = async () => {
      const tabs = await chrome.tabs.query({});
      const li = tabs.find(t => t.url && t.url.includes('linkedin.com/jobs/view/9001001'));
      await chrome.tabs.update(li.id, { active: true });
      await chrome.sidePanel.open({ tabId: li.id });
    };
  });
  await wbPage.evaluate(() => window.__openSp());
  await new Promise(r => setTimeout(r, 1200));

  const targets = await cdp.send('Target.getTargets');
  const spTarget = targets.targetInfos.find(t => t.url.includes('sidepanel.html'));
  const { sessionId: spSid } = await cdp.send('Target.attachToTarget', { targetId: spTarget.targetId, flatten: true });
  await cdp.send('Runtime.enable', {}, spSid);

  // Trusted mouse click on "Save and fill this application"
  const clickedLiBtn = await cdpClickButton(spSid, /^Save and fill this application$/i);

  // Wait up to 20s for capturedPrompts or idle/review state
  const timeline = [];
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 500));
    const snap = (
      await cdp.send(
        'Runtime.evaluate',
        {
          expression: `document.body.innerText.replace(/\\s+/g, ' ').trim().slice(0, 350)`,
          returnByValue: true,
        },
        spSid,
      )
    ).result.value;
    const modal = await liPage.evaluate(() => ({
      stepHead: document.querySelector('h3')?.innerText || null,
      vals: [...document.querySelectorAll('input, select, textarea')].map(el => ({ id: el.id, name: el.name, type: el.type, val: el.value, checked: el.checked })),
    }));
    timeline.push({ t: (i + 1) * 500, prompts: session.state.capturedPrompts.length, sp: snap, modal });
    if (session.state.capturedPrompts.length > 0 && /review|pause|submit|finished|stopped/i.test(snap)) break;
  }

  // Test Workday trusted mouse click on "Allow on ... and fill" -> check permissions
  const wdPage = await context.newPage();
  await wdPage.setViewportSize({ width: 1280, height: 860 });
  await wdPage.goto(`${fixtures.baseUrl}/workday`, { waitUntil: 'load' });
  await wdPage.bringToFront();
  await new Promise(r => setTimeout(r, 1000));

  const clickedWdBtn = await cdpClickButton(spSid, /^Allow on .* and fill$/i);
  await new Promise(r => setTimeout(r, 2500));
  const wdCheck = await wbPage.evaluate(async () => ({
    perms: await chrome.permissions.getAll(),
  }));
  const spAfterWd = (
    await cdp.send(
      'Runtime.evaluate',
      {
        expression: `document.body.innerText`,
        returnByValue: true,
      },
      spSid,
    )
  ).result.value;

  fs.writeFileSync(
    path.join(RESULTS_DIR, 'step2-probe-chatgpt-prompt.json'),
    JSON.stringify(
      {
        clickedLiBtn,
        capturedPrompts: session.state.capturedPrompts,
        timeline: timeline.filter((x, i, a) => i === 0 || x.sp !== a[i - 1].sp || x.prompts !== a[i - 1].prompts),
        clickedWdBtn,
        wdCheck,
        spAfterWd,
      },
      null,
      2,
    ),
  );
  console.log('PROBE PROMPT COMPLETE');
  console.log('clickedLiBtn:', clickedLiBtn);
  console.log('capturedPrompts count:', session.state.capturedPrompts.length);
  console.log('clickedWdBtn:', clickedWdBtn, 'perms:', wdCheck.perms.origins);
  if (session.state.capturedPrompts[0]) {
    console.log('PROMPT[0] sample:\n', session.state.capturedPrompts[0].prompt.slice(0, 1000));
  }
} finally {
  await session.close();
  await fixtures.close();
}
