import fs from 'node:fs';
import path from 'node:path';
import { launchExtensionSession } from './browser-session.mjs';
import { startFixtureServer, LINKEDIN_EASY_APPLY_HTML } from './fixture-server.mjs';

const RESULTS_DIR = path.join(import.meta.dirname, 'results');
const ARTIFACTS_DIR = path.join(import.meta.dirname, 'artifacts', 'step2');
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

const fixtures = await startFixtureServer();
const session = await launchExtensionSession({ chatgptDelayMs: 600 });
session.setLinkedInRoute('https://www.linkedin.com/jobs/view/9001001/', () => LINKEDIN_EASY_APPLY_HTML);

const { context, extId } = session;

try {
  const wbPage = await context.newPage();
  await wbPage.setViewportSize({ width: 1280, height: 860 });
  await wbPage.goto(`chrome-extension://${extId}/workbench.html`, { waitUntil: 'networkidle' });

  await wbPage.locator('input[placeholder*="Product Management"]').fill('Product Management Intern');
  await wbPage.locator('input[placeholder*="India"]').fill('Ghaziabad, India');
  await wbPage.getByRole('button', { name: 'Create my campaign' }).click();
  await wbPage.waitForTimeout(400);
  await wbPage.getByRole('button', { name: 'Profile & Answers' }).click();
  await wbPage.waitForTimeout(200);
  await wbPage.getByRole('button', { name: /I've signed in — read profile/i }).click();
  await wbPage.waitForTimeout(2600);

  // 1. Inspect Workbench -> Pipeline inputs and buttons
  await wbPage.getByRole('button', { name: 'Pipeline', exact: true }).first().click();
  await wbPage.waitForTimeout(500);
  const pipelineDom = await wbPage.evaluate(() => ({
    text: document.body.innerText.slice(0, 2000),
    controls: [...document.querySelectorAll('button, input, textarea, select')]
      .filter(el => el.offsetParent !== null)
      .map(el => ({
        tag: el.tagName,
        type: el.getAttribute('type'),
        placeholder: el.getAttribute('placeholder'),
        text: (el.innerText || el.value || '').trim(),
      })),
  }));

  // 2. Open LinkedIn Easy Apply job page and check injected extension UI / buttons
  const liJobPage = await context.newPage();
  await liJobPage.setViewportSize({ width: 1280, height: 860 });
  await liJobPage.goto('https://www.linkedin.com/jobs/view/9001001/', { waitUntil: 'networkidle' });
  await liJobPage.waitForTimeout(1200);
  const liInjected = await liJobPage.evaluate(() => ({
    title: document.title,
    bodyButtons: [...document.querySelectorAll('button')].map(b => ({ text: (b.innerText || '').trim(), id: b.id, cls: b.className })),
    shadowHosts: [...document.querySelectorAll('*')].filter(el => el.shadowRoot).map(el => ({
      tag: el.tagName,
      id: el.id,
      cls: el.className,
      shadowText: el.shadowRoot.innerHTML.slice(0, 600),
    })),
  }));
  await liJobPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'probe-li-job-page.png'), fullPage: true });

  // 3. Open native Chrome Side Panel via chrome.sidePanel.open while liJobPage is active!
  await wbPage.evaluate(async () => {
    const btn = document.createElement('button');
    btn.id = '__probe_open_sp';
    btn.textContent = 'Open SP Probe';
    btn.onclick = async () => {
      try {
        const tabs = await chrome.tabs.query({});
        const targetTab = tabs.find(t => t.url && t.url.includes('linkedin.com/jobs/view/9001001'));
        if (targetTab) {
          await chrome.tabs.update(targetTab.id, { active: true });
          await chrome.sidePanel.open({ tabId: targetTab.id });
          window.__spOpenRes = { ok: true, targetTabId: targetTab.id };
        }
      } catch (e) {
        window.__spOpenRes = { ok: false, err: String(e) };
      }
    };
    document.body.appendChild(btn);
  });
  await wbPage.locator('#__probe_open_sp').click();
  await new Promise(r => setTimeout(r, 1200));
  const spOpenRes = await wbPage.evaluate(() => window.__spOpenRes);

  // See if sidepanel.html is now open inside context.pages() or CDP targets!
  const cdpTargets = await session.cdp.send('Target.getTargets');
  const spTarget = cdpTargets.targetInfos.find(t => t.url.includes('sidepanel.html'));
  const playPages = context.pages().map(p => ({ url: p.url() }));

  let sidepanelSnapshot = null;
  if (spTarget) {
    // Check Playwright pages or attach via CDP to inspect rendered DOM inside real native sidePanel!
    const { sessionId } = await session.cdp.send('Target.attachToTarget', { targetId: spTarget.targetId, flatten: true });
    await session.cdp.send('Runtime.enable', {}, sessionId);
    const evalRes = await session.cdp.send(
      'Runtime.evaluate',
      {
        expression: `(() => ({
          url: location.href,
          text: document.body.innerText,
          buttons: [...document.querySelectorAll('button')]
            .filter(b => b.getBoundingClientRect().height > 0 && getComputedStyle(b).display !== 'none')
            .map(b => ({ text: (b.innerText || '').trim(), cls: b.className })),
          inputs: [...document.querySelectorAll('input, textarea')]
            .filter(b => b.getBoundingClientRect().height > 0)
            .map(b => ({ placeholder: b.getAttribute('placeholder'), value: b.value })),
        }))()`,
        returnByValue: true,
      },
      sessionId,
    );
    sidepanelSnapshot = evalRes.result?.value || evalRes;

    // Try CaptureScreenshot via CDP Page.captureScreenshot of real native Side Panel!
    const shot = await session.cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId).catch(() => null);
    if (shot?.data) {
      fs.writeFileSync(path.join(ARTIFACTS_DIR, 'probe-native-sidepanel-on-li.png'), Buffer.from(shot.data, 'base64'));
    }

    // Now focus Workday page in the same tab window, wait 800ms, and re-check Side Panel!
    const wdPage = await context.newPage();
    await wdPage.setViewportSize({ width: 1280, height: 860 });
    await wdPage.goto(`${fixtures.baseUrl}/workday`, { waitUntil: 'load' });
    await wdPage.bringToFront();
    await new Promise(r => setTimeout(r, 1200));

    const evalWd = await session.cdp.send(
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
      sessionId,
    );
    const shotWd = await session.cdp.send('Page.captureScreenshot', { format: 'png' }, sessionId).catch(() => null);
    if (shotWd?.data) {
      fs.writeFileSync(path.join(ARTIFACTS_DIR, 'probe-native-sidepanel-on-workday.png'), Buffer.from(shotWd.data, 'base64'));
    }
    sidepanelSnapshot = { onLinkedInJob: sidepanelSnapshot, onWorkday: evalWd.result?.value || evalWd };
  }

  fs.writeFileSync(
    path.join(RESULTS_DIR, 'step2-probe-fill-flows.json'),
    JSON.stringify({ pipelineDom, liInjected, spOpenRes, spTarget, playPages, sidepanelSnapshot }, null, 2),
  );
  console.log('PROBE FILL FLOWS COMPLETE');
  console.log('spOpenRes:', spOpenRes);
  console.log('spTarget:', spTarget?.url, spTarget?.type);
  console.log('onLinkedInJob buttons:', sidepanelSnapshot?.onLinkedInJob?.buttons?.map(b => b.text));
  console.log('onWorkday buttons:', sidepanelSnapshot?.onWorkday?.buttons?.map(b => b.text));
} finally {
  await session.close();
  await fixtures.close();
}
