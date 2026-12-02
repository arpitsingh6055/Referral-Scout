import fs from 'node:fs';
import path from 'node:path';
import { launchExtensionSession } from './browser-session.mjs';
import { startFixtureServer } from './fixture-server.mjs';

const ARTIFACTS_DIR = path.join(import.meta.dirname, 'artifacts', 'step2');
const RESULTS_DIR = path.join(import.meta.dirname, 'results');
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

const fixtures = await startFixtureServer();
const session = await launchExtensionSession({ chatgptDelayMs: 500 });
const { context, extId } = session;

try {
  const wbPage = await context.newPage();
  await wbPage.setViewportSize({ width: 1280, height: 860 });
  await wbPage.goto(`chrome-extension://${extId}/workbench.html`, { waitUntil: 'networkidle' });
  await wbPage.locator('input[placeholder*="Product Management"]').fill('Product Management Intern');
  await wbPage.locator('input[placeholder*="India"]').fill('Ghaziabad, India');
  await wbPage.getByRole('button', { name: 'Create my campaign' }).click();
  await wbPage.waitForTimeout(600);
  await wbPage.getByRole('button', { name: 'Profile & Answers' }).click();
  await wbPage.waitForTimeout(400);
  await wbPage.getByRole('button', { name: /I've signed in — read profile/i }).click();
  await wbPage.waitForTimeout(3000);

  // Capture all Workbench screens now that Profile & Campaign are ready
  const wbTabs = ['Overview', 'Jobs', 'People', 'Pipeline', 'Needs you', 'Profile & Answers', 'Settings & Help'];
  const wbDump = {};
  for (const name of wbTabs) {
    await wbPage.getByRole('button', { name, exact: true }).first().click({ timeout: 3000 }).catch(() => undefined);
    await wbPage.waitForTimeout(350);
    await wbPage.screenshot({ path: path.join(ARTIFACTS_DIR, `wb-${name.toLowerCase().replace(/\W+/g, '-')}.png`), fullPage: true });
    wbDump[name] = await wbPage.evaluate(() => ({
      url: location.href,
      text: document.body.innerText.slice(0, 1200),
      buttons: [...document.querySelectorAll('button')].map(b => (b.innerText || '').trim()).filter(Boolean),
    }));
  }

  // Open a real /workday job page in a tab FIRST so Sidepanel can also see an active application tab!
  const jobPage = await context.newPage();
  await jobPage.goto(`${fixtures.baseUrl}/workday`, { waitUntil: 'load' });
  await jobPage.bringToFront();

  // Open Sidepanel and click EVERY bottom nav tab (`Home`, `Jobs`, `People`, `Saved`, `Activity`) with exact:true
  const panelPage = await context.newPage();
  await panelPage.setViewportSize({ width: 420, height: 820 });
  await panelPage.goto(`chrome-extension://${extId}/sidepanel.html`, { waitUntil: 'networkidle' });
  await panelPage.waitForTimeout(600);
  const spTabs = ['Home', 'Jobs', 'People', 'Saved', 'Activity'];
  const spDump = {};
  for (const name of spTabs) {
    await panelPage.getByRole('button', { name, exact: true }).last().click({ timeout: 3000 }).catch(() => undefined);
    await panelPage.waitForTimeout(350);
    await panelPage.screenshot({ path: path.join(ARTIFACTS_DIR, `sp-${name.toLowerCase()}.png`), fullPage: true });
    spDump[name] = await panelPage.evaluate(() => ({
      text: document.body.innerText.slice(0, 1500),
      buttons: [...document.querySelectorAll('button, input, textarea')].map(b => ({
        tag: b.tagName,
        text: (b.innerText || b.value || '').trim(),
        placeholder: b.getAttribute('placeholder'),
      })),
    }));
  }

  fs.writeFileSync(path.join(RESULTS_DIR, 'step2-unlocked-surfaces.json'), JSON.stringify({ wbDump, spDump }, null, 2));
  console.log('PROBE TABS COMPLETE:', {
    wbTabsCaptured: Object.keys(wbDump),
    spJobsButtons: spDump.Jobs?.buttons?.map(b => b.text || b.placeholder),
    wbJobsButtons: wbDump.Jobs?.buttons,
    wbPipelineButtons: wbDump.Pipeline?.buttons,
  });
} finally {
  await session.close();
  await fixtures.close();
}
