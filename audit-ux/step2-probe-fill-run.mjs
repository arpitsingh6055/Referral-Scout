import fs from 'node:fs';
import path from 'node:path';
import { launchExtensionSession } from './browser-session.mjs';
import { startFixtureServer, LINKEDIN_EASY_APPLY_HTML } from './fixture-server.mjs';

const RESULTS_DIR = path.join(import.meta.dirname, 'results');
const ARTIFACTS_DIR = path.join(import.meta.dirname, 'artifacts', 'step2');
const cvPath = path.join(ARTIFACTS_DIR, 'sample-cv.pdf');

const fixtures = await startFixtureServer();
const session = await launchExtensionSession({ chatgptDelayMs: 600 });
session.setLinkedInRoute('https://www.linkedin.com/jobs/view/9001001/', () => LINKEDIN_EASY_APPLY_HTML);

// Smart ChatGPT responder that parses the page controls listed in the prompt (if structured) and logs everything
session.setChatGptResponder(promptText => {
  return JSON.stringify({
    fill: [],
    files: [],
    ask: [],
  });
});

const { context, extId, cdp } = session;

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

  // Fill Candidate Profile fields + upload CV
  const fillProfileStatus = await wbPage.evaluate(() => {
    const inputs = [...document.querySelectorAll('input, textarea')];
    const byPrev = lbl => inputs.find(i => (i.previousElementSibling?.innerText || '').trim().toLowerCase().startsWith(lbl.toLowerCase()));
    const set = (el, val) => {
      if (!el) return false;
      el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    };
    return {
      email: set(byPrev('Email'), 'arpit.singh.imt@example.com'),
      phone: set(byPrev('Phone'), '+91 9811122233'),
      city: set(byPrev('Current city'), 'Ghaziabad'),
      state: set(byPrev('State'), 'Uttar Pradesh'),
      country: set(byPrev('Country'), 'India'),
      address: set(byPrev('Address'), 'The Institute of Management Technology (IMT), Raj Nagar, Hapur Road, Post Box No. 137'),
      pin: set(byPrev('PIN'), '201001'),
    };
  });
  await wbPage.getByRole('button', { name: 'Save', exact: true }).first().click();
  await wbPage.waitForTimeout(400);
  await wbPage.locator('#profile-cv-file').setInputFiles(cvPath);
  await wbPage.waitForTimeout(1500);
  const profileTextAfterCv = await wbPage.evaluate(() => document.body.innerText.slice(0, 1400));

  // Open Workday tab & attach native Side Panel
  const wdPage = await context.newPage();
  await wdPage.setViewportSize({ width: 1280, height: 860 });
  await wdPage.goto(`${fixtures.baseUrl}/workday`, { waitUntil: 'load' });
  await wdPage.bringToFront();

  await wbPage.evaluate(async () => {
    const btn = document.createElement('button');
    btn.id = '__probe_sp2';
    btn.onclick = async () => {
      const tabs = await chrome.tabs.query({});
      const wd = tabs.find(t => t.url && t.url.includes('/workday'));
      await chrome.tabs.update(wd.id, { active: true });
      await chrome.sidePanel.open({ tabId: wd.id });
    };
    document.body.appendChild(btn);
  });
  await wbPage.locator('#__probe_sp2').click();
  await new Promise(r => setTimeout(r, 1200));

  const targets = await cdp.send('Target.getTargets');
  const spTarget = targets.targetInfos.find(t => t.url.includes('sidepanel.html'));
  const { sessionId: spSid } = await cdp.send('Target.attachToTarget', { targetId: spTarget.targetId, flatten: true });
  await cdp.send('Runtime.enable', {}, spSid);

  const spStateOnWorkdayWithCv = (
    await cdp.send(
      'Runtime.evaluate',
      {
        expression: `(() => ({
          text: document.body.innerText,
          buttons: [...document.querySelectorAll('button')]
            .filter(b => b.getBoundingClientRect().height > 0 && getComputedStyle(b).display !== 'none')
            .map(b => ({ text: (b.innerText || '').trim(), cls: b.className })),
        }))()`,
        returnByValue: true,
      },
      spSid,
    )
  ).result.value;

  const shot1 = await cdp.send('Page.captureScreenshot', { format: 'png' }, spSid).catch(() => null);
  if (shot1?.data) fs.writeFileSync(path.join(ARTIFACTS_DIR, 'sp-workday-with-cv.png'), Buffer.from(shot1.data, 'base64'));

  // Click Fill / Allow CTA in Sidepanel on Workday!
  const clickAllowOrFill = (
    await cdp.send(
      'Runtime.evaluate',
      {
        expression: `(() => {
          const b = [...document.querySelectorAll('button')]
            .filter(el => el.getBoundingClientRect().height > 0 && getComputedStyle(el).display !== 'none')
            .find(el => /allow|fill/i.test(el.innerText || ''));
          if (!b) return null;
          b.click();
          return b.innerText.trim();
        })()`,
        returnByValue: true,
      },
      spSid,
    )
  ).result.value;

  // Note: Workday is http://127.0.0.1 which isn't pre-granted optional host permission!
  // Let's also check permission state & what happens on LinkedIn Easy Apply (already host-permitted in manifest!)
  await new Promise(r => setTimeout(r, 1200));
  const spAfterWorkdayClick = (
    await cdp.send(
      'Runtime.evaluate',
      {
        expression: `(() => ({
          text: document.body.innerText,
          buttons: [...document.querySelectorAll('button')]
            .filter(b => b.getBoundingClientRect().height > 0 && getComputedStyle(b).display !== 'none')
            .map(b => ({ text: (b.innerText || '').trim(), cls: b.className })),
        }))()`,
        returnByValue: true,
      },
      spSid,
    )
  ).result.value;

  // Switch to LinkedIn Easy Apply tab and click Fill!
  const liPage = await context.newPage();
  await liPage.setViewportSize({ width: 1280, height: 860 });
  await liPage.goto('https://www.linkedin.com/jobs/view/9001001/', { waitUntil: 'networkidle' });
  await liPage.bringToFront();
  await new Promise(r => setTimeout(r, 1000));

  const spStateOnLiBeforeFill = (
    await cdp.send(
      'Runtime.evaluate',
      {
        expression: `(() => ({
          text: document.body.innerText,
          buttons: [...document.querySelectorAll('button')]
            .filter(b => b.getBoundingClientRect().height > 0 && getComputedStyle(b).display !== 'none')
            .map(b => ({ text: (b.innerText || '').trim(), cls: b.className })),
        }))()`,
        returnByValue: true,
      },
      spSid,
    )
  ).result.value;
  const shot2 = await cdp.send('Page.captureScreenshot', { format: 'png' }, spSid).catch(() => null);
  if (shot2?.data) fs.writeFileSync(path.join(ARTIFACTS_DIR, 'sp-li-with-cv.png'), Buffer.from(shot2.data, 'base64'));

  // Click Fill on LinkedIn WITHOUT clicking Easy Apply first (to see error/behaviour!), then WITH Easy Apply open!
  const clickLiNoModal = (
    await cdp.send(
      'Runtime.evaluate',
      {
        expression: `(() => {
          const b = [...document.querySelectorAll('button')]
            .filter(el => el.getBoundingClientRect().height > 0 && getComputedStyle(el).display !== 'none')
            .find(el => /fill|apply/i.test(el.innerText || ''));
          if (!b) return null;
          b.click();
          return b.innerText.trim();
        })()`,
        returnByValue: true,
      },
      spSid,
    )
  ).result.value;

  await new Promise(r => setTimeout(r, 4500));
  const spAfterLiFill = (
    await cdp.send(
      'Runtime.evaluate',
      {
        expression: `(() => ({
          text: document.body.innerText,
          buttons: [...document.querySelectorAll('button')]
            .filter(b => b.getBoundingClientRect().height > 0 && getComputedStyle(b).display !== 'none')
            .map(b => ({ text: (b.innerText || '').trim(), cls: b.className })),
        }))()`,
        returnByValue: true,
      },
      spSid,
    )
  ).result.value;
  const shot3 = await cdp.send('Page.captureScreenshot', { format: 'png' }, spSid).catch(() => null);
  if (shot3?.data) fs.writeFileSync(path.join(ARTIFACTS_DIR, 'sp-li-after-fill.png'), Buffer.from(shot3.data, 'base64'));

  const liDomAfterFill = await liPage.evaluate(() => ({
    modalOpen: !!document.querySelector('.jobs-easy-apply-modal'),
    values: [...document.querySelectorAll('input, select, textarea')].map(el => ({ id: el.id, name: el.name, value: el.value })),
  }));

  fs.writeFileSync(
    path.join(RESULTS_DIR, 'step2-probe-fill-run.json'),
    JSON.stringify(
      {
        fillProfileStatus,
        profileTextAfterCv,
        spStateOnWorkdayWithCv,
        clickAllowOrFill,
        spAfterWorkdayClick,
        spStateOnLiBeforeFill,
        clickLiNoModal,
        spAfterLiFill,
        liDomAfterFill,
        capturedPrompts: session.state.capturedPrompts,
      },
      null,
      2,
    ),
  );
  console.log('PROBE FILL RUN COMPLETE');
  console.log('Workday buttons w/ CV:', spStateOnWorkdayWithCv.buttons.map(b => b.text));
  console.log('clickAllowOrFill:', clickAllowOrFill);
  console.log('LinkedIn buttons w/ CV:', spStateOnLiBeforeFill.buttons.map(b => b.text));
  console.log('clickLiNoModal:', clickLiNoModal);
  console.log('capturedPrompts count:', session.state.capturedPrompts.length);
  console.log('liDomAfterFill:', liDomAfterFill);
} finally {
  await session.close();
  await fixtures.close();
}
