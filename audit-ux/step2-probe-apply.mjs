import fs from 'node:fs';
import path from 'node:path';
import { launchExtensionSession } from './browser-session.mjs';
import { startFixtureServer } from './fixture-server.mjs';
import { SessionTracer } from './tracer.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const ARTIFACTS_DIR = path.join(import.meta.dirname, 'artifacts', 'step2');
const RESULTS_DIR = path.join(import.meta.dirname, 'results');
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
fs.mkdirSync(RESULTS_DIR, { recursive: true });

const fixtures = await startFixtureServer();
const session = await launchExtensionSession({ chatgptDelayMs: 600 });
const { context, extId, state } = session;

try {
  const wbPage = await context.newPage();
  await wbPage.setViewportSize({ width: 1280, height: 860 });
  await wbPage.goto(`chrome-extension://${extId}/workbench.html`, { waitUntil: 'networkidle' });
  await wbPage.waitForTimeout(500);

  // Create campaign first
  await wbPage.locator('input[placeholder*="Product Management"]').fill('Product Management Intern');
  await wbPage.locator('input[placeholder*="India"]').fill('Ghaziabad, India');
  await wbPage.getByRole('button', { name: 'Create my campaign' }).click();
  await wbPage.waitForTimeout(700);

  // Read LinkedIn profile via real button click on Overview ("Connect LinkedIn First ->") or Profile & Answers
  await wbPage.getByRole('button', { name: 'Profile & Answers' }).click();
  await wbPage.waitForTimeout(500);
  await wbPage.getByRole('button', { name: /I've signed in — read profile/i }).click();
  await wbPage.waitForTimeout(5500);
  await wbPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'probe-wb-profile-read-success.png'), fullPage: true });
  const wbTextAfterRead = await wbPage.evaluate(() => document.body.innerText.slice(0, 1200));

  // Open Sidepanel and inspect unlocked controls!
  const panelPage = await context.newPage();
  await panelPage.setViewportSize({ width: 420, height: 820 });
  await panelPage.goto(`chrome-extension://${extId}/sidepanel.html`, { waitUntil: 'networkidle' });
  await panelPage.waitForTimeout(800);
  await panelPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'probe-sidepanel-unlocked.png'), fullPage: true });

  const panelObs = await panelPage.evaluate(() => ({
    text: document.body.innerText,
    buttons: [...document.querySelectorAll('button, a, select, input')].map(b => ({
      tag: b.tagName,
      text: (b.innerText || b.value || '').trim(),
      placeholder: b.getAttribute('placeholder'),
      id: b.id,
      disabled: b.hasAttribute('disabled'),
    })),
  }));

  // Open /workday tab as active page
  const jobPage = await context.newPage();
  await jobPage.setViewportSize({ width: 1280, height: 860 });
  await jobPage.goto(`${fixtures.baseUrl}/workday`, { waitUntil: 'load' });
  await jobPage.bringToFront();

  // Attach tracer and check Sidepanel Fill button!
  const tracer = new SessionTracer(panelPage, extId);
  await tracer.attachStorageListener();
  tracer.startPolling(200);

  const fillBtn = panelPage.locator('button', { hasText: /fill/i }).first();
  const hasFillBtn = (await fillBtn.count()) > 0;
  let afterFillText = '';
  if (hasFillBtn) {
    await fillBtn.click();
    await panelPage.waitForTimeout(9000);
    await panelPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'probe-sidepanel-after-fill.png'), fullPage: true });
    afterFillText = await panelPage.evaluate(() => document.body.innerText);
  }

  const snap = await tracer.snapshotIdb();
  tracer.stopPolling();

  fs.writeFileSync(
    path.join(RESULTS_DIR, 'step2-apply-probe.json'),
    JSON.stringify(
      {
        wbTextAfterRead,
        panelObs,
        hasFillBtn,
        afterFillText,
        capturedPrompts: state.capturedPrompts,
        externalRequests: state.externalRequests,
        snap,
        trace: tracer.summary(),
      },
      null,
      2,
    ),
  );

  console.log('STEP 2 APPLY PROBE OK:', {
    profileReadOk: wbTextAfterRead.includes('Arpit Singh'),
    panelButtons: panelObs.buttons.map(b => b.text).filter(Boolean),
    hasFillBtn,
    capturedPromptsCount: state.capturedPrompts.length,
    apps: snap?.applications,
    exceptions: snap?.exceptions,
  });
} finally {
  await session.close();
  await fixtures.close();
}
