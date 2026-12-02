import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import AxeBuilder from '@axe-core/playwright';
import { launchExtensionSession } from './browser-session.mjs';
import { startFixtureServer, LINKEDIN_EASY_APPLY_HTML } from './fixture-server.mjs';

const RESULTS_DIR = path.join(import.meta.dirname, 'results');
const ARTIFACTS_DIR = path.join(import.meta.dirname, 'artifacts', 'step4');
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
fs.mkdirSync(RESULTS_DIR, { recursive: true });

// Minimal pure-Node PNG decoder (handles 8-bit RGB/RGBA non-interlaced PNGs produced by Chromium/CDP)
function decodePng(pngBuf) {
  let pos = 8; // skip PNG signature
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idats = [];
  while (pos < pngBuf.length) {
    const len = pngBuf.readUInt32BE(pos);
    const type = pngBuf.toString('ascii', pos + 4, pos + 8);
    const data = pngBuf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 4;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const pixels = Buffer.alloc(width * height * bpp);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  let src = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[src++];
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[src++];
      const a = x >= bpp ? pixels[rowOut + x - bpp] : 0;
      const b = y > 0 ? pixels[rowOut - stride + x] : 0;
      const c = x >= bpp && y > 0 ? pixels[rowOut - stride + x - bpp] : 0;
      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paeth(a, b, c)) & 0xff;
      pixels[rowOut + x] = recon;
    }
  }
  return { width, height, bpp, bitDepth, colorType, pixels };
}

function sampleRectContrast(decoded, rect) {
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(decoded.width - 1, Math.ceil(rect.x + rect.w));
  const y1 = Math.min(decoded.height - 1, Math.ceil(rect.y + rect.h));
  const lums = [];
  const freq = new Map();
  const relLum = (r, g, b) => {
    const f = c => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const idx = (y * decoded.width + x) * decoded.bpp;
      const r = decoded.pixels[idx];
      const g = decoded.pixels[idx + 1];
      const b = decoded.pixels[idx + 2];
      const key = `${r},${g},${b}`;
      freq.set(key, (freq.get(key) || 0) + 1);
      lums.push({ l: relLum(r, g, b), r, g, b });
    }
  }
  if (!lums.length) return null;
  // Most frequent exact RGB inside bounding box is typically background; foreground glyph pixels hit extreme lum
  let bgKey = '';
  let bgCount = -1;
  for (const [k, cnt] of freq) {
    if (cnt > bgCount) {
      bgCount = cnt;
      bgKey = k;
    }
  }
  const [br, bg, bb] = bgKey.split(',').map(Number);
  const bgLum = relLum(br, bg, bb);
  let bestRatio = 1;
  let bestFg = [br, bg, bb];
  for (const px of lums) {
    const hi = Math.max(bgLum, px.l);
    const lo = Math.min(bgLum, px.l);
    const ratio = (hi + 0.05) / (lo + 0.05);
    if (ratio > bestRatio) {
      bestRatio = ratio;
      bestFg = [px.r, px.g, px.b];
    }
  }
  return {
    bgRgb: `rgb(${br},${bg},${bb})`,
    fgRgb: `rgb(${bestFg.join(',')})`,
    contrastRatio: +bestRatio.toFixed(2),
    passesNormalAA: bestRatio >= 4.5,
    passesLargeAA: bestRatio >= 3.0,
  };
}

// ---------- 4b. Surface Ownership Matrix over dist/ extracted strings ----------
function buildSurfaceOwnershipMatrix() {
  const corpus = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, 'strings-corpus.json'), 'utf8'));
  const surfaceOfBundle = b => {
    if (b === 'sidepanel.js') return 'Side Panel';
    if (b === 'workbench.js') return 'Workbench';
    if (b === 'apply.js' || b.startsWith('chunks/')) return 'On-Page Content / HUD / Form';
    if (b === 'service-worker.js') return 'Service Worker / Chrome Notifications / Page Banner';
    return b;
  };
  const matrix = {};
  const duplicatesBySurface = [];
  for (const entry of corpus.strings) {
    const cat = entry.category;
    if (!matrix[cat]) matrix[cat] = { total: 0, bySurface: {}, multiSurfaceCount: 0 };
    matrix[cat].total++;
    const surfs = [...new Set(entry.bundles.map(surfaceOfBundle))];
    for (const s of surfs) matrix[cat].bySurface[s] = (matrix[cat].bySurface[s] || 0) + 1;
    if (surfs.length > 1) {
      matrix[cat].multiSurfaceCount++;
      if (duplicatesBySurface.length < 40) {
        duplicatesBySurface.push({ category: cat, text: entry.text, surfaces: surfs, bundles: entry.bundles });
      }
    }
  }
  // Check specific known duplicated / conflicting wording patterns across bundles
  const nearDuplicateChecks = [];
  const patterns = [
    ['paused_queue', /application queue paused/i],
    ['retry_or_refill', /^(retry fill|refill this step|resume fill|fill again)$/i],
    ['profile_naming', /candidate profile|profile & answers/i],
    ['action_running', /another referral scout action|nothing running|working in background/i],
    ['no_form_found', /no application form|no way to apply/i],
  ];
  for (const [name, re] of patterns) {
    const hits = corpus.strings.filter(s => re.test(s.text)).map(s => ({ text: s.text, bundles: s.bundles }));
    nearDuplicateChecks.push({ pattern: name, count: hits.length, hits });
  }
  return { totalExtractedStrings: corpus.totalStrings, multiBundleOverlapCount: corpus.multiBundleOverlapCount, matrix, sampleMultiSurfaceStrings: duplicatesBySurface, nearDuplicateChecks };
}

const auditOut = {
  surfaceOwnership: buildSurfaceOwnershipMatrix(),
  consequenceAudit: {},
  axeViolations: {},
  accessibilityTree: {},
  keyboardAudit: {},
  responsiveReflowAndOverlap: {},
  renderedContrast: {},
};

const fixtures = await startFixtureServer();
const session = await launchExtensionSession({ chatgptDelayMs: 900, headed: false });
const { context, extId, cdp } = session;

try {
  // Set up realistic unlocked Workbench state (campaign + profile) so ALL screens render with real content
  const wbPage = await context.newPage();
  await wbPage.setViewportSize({ width: 1280, height: 860 });
  await wbPage.goto(`chrome-extension://${extId}/workbench.html`, { waitUntil: 'networkidle' });

  // Audit Cold-Start Workbench FIRST via axe + keyboard
  const coldAxe = await new AxeBuilder({ page: wbPage }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  auditOut.axeViolations.workbench_cold_start = coldAxe.violations.map(v => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.length,
    samples: v.nodes.slice(0, 3).map(n => ({ target: n.target, html: n.html.slice(0, 140), failure: n.failureSummary })),
  }));

  await wbPage.locator('input[placeholder*="Product Management"]').fill('Product Management Intern');
  await wbPage.locator('input[placeholder*="India"]').fill('Ghaziabad, India');
  await wbPage.getByRole('button', { name: 'Create my campaign' }).click();
  await wbPage.waitForTimeout(450);
  await wbPage.getByRole('button', { name: 'Profile & Answers' }).click();
  await wbPage.waitForTimeout(300);
  await wbPage.getByRole('button', { name: /I've signed in — read profile/i }).click();
  await wbPage.waitForTimeout(2500);

  // ---------- Audit EVERY Workbench screen (Light + Dark + 200% zoom @ 640px) ----------
  const wbTabsToAudit = ['Overview', 'Jobs', 'People', 'Pipeline', 'Needs you', 'Profile & Answers', 'Settings & Help'];
  for (const tab of wbTabsToAudit) {
    await wbPage.getByRole('button', { name: tab, exact: true }).first().click();
    await wbPage.waitForTimeout(350);
    const axeRes = await new AxeBuilder({ page: wbPage }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    auditOut.axeViolations[`workbench_${tab}`] = axeRes.violations.map(v => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.length,
      samples: v.nodes.slice(0, 3).map(n => ({ target: n.target, html: n.html.slice(0, 140), failure: n.failureSummary })),
    }));
  }

  // Switch to Dark theme explicitly on Workbench & audit Overview + Profile contrast & axe
  await wbPage.getByRole('button', { name: 'Dark', exact: true }).click();
  await wbPage.getByRole('button', { name: 'Profile & Answers', exact: true }).first().click();
  await wbPage.waitForTimeout(350);
  const darkAxe = await new AxeBuilder({ page: wbPage }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  auditOut.axeViolations.workbench_dark_profile = darkAxe.violations.map(v => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.length,
    samples: v.nodes.slice(0, 3).map(n => ({ target: n.target, html: n.html.slice(0, 140), failure: n.failureSummary })),
  }));
  await wbPage.getByRole('button', { name: 'Auto', exact: true }).click();
  await wbPage.waitForTimeout(200);

  // Check Profile & Answers AXTree + Target Sizes + Keyboard Tab traversal
  await wbPage.getByRole('button', { name: 'Profile & Answers', exact: true }).first().click();
  await wbPage.waitForTimeout(300);
  const wbCdp = await context.newCDPSession(wbPage);
  const wbAxRaw = await wbCdp.send('Accessibility.getFullAXTree');
  const axNodes = wbAxRaw.nodes || [];
  const interestingRoles = new Set(['button', 'textbox', 'checkbox', 'combobox', 'link', 'heading', 'region', 'navigation', 'main', 'status', 'alert']);
  const unlabelledControls = [];
  const headings = [];
  const landmarks = [];
  const liveRegions = [];
  for (const n of axNodes) {
    if (n.ignored) continue;
    const role = n.role?.value;
    const name = (n.name?.value || '').trim();
    if (!interestingRoles.has(role)) continue;
    if (role === 'heading') {
      const level = n.properties?.find(p => p.name === 'level')?.value?.value;
      headings.push({ level, name: name.slice(0, 80) });
    } else if (role === 'main' || role === 'navigation' || role === 'region') {
      landmarks.push({ role, name: name.slice(0, 80) });
    } else if (role === 'status' || role === 'alert') {
      liveRegions.push({ role, name: name.slice(0, 80) });
    } else if (!name && ['button', 'textbox', 'checkbox', 'combobox', 'link'].includes(role)) {
      unlabelledControls.push({ role, nodeId: n.nodeId });
    }
  }
  // Check live regions via DOM attributes too (`aria-live`)
  const wbDomA11y = await wbPage.evaluate(() => ({
    ariaLiveNodes: [...document.querySelectorAll('[aria-live],[role="status"],[role="alert"]')].map(el => ({
      tag: el.tagName,
      role: el.getAttribute('role'),
      ariaLive: el.getAttribute('aria-live'),
      id: el.id || null,
    })),
    smallTargets: [...document.querySelectorAll('button, a, input[type="checkbox"], [role="button"]')]
      .filter(el => el.offsetParent !== null)
      .map(el => {
        const r = el.getBoundingClientRect();
        return { text: (el.innerText || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 40), w: Math.round(r.width), h: Math.round(r.height) };
      })
      .filter(x => x.w > 0 && x.h > 0 && (x.w < 24 || x.h < 24)),
  }));
  auditOut.accessibilityTree.workbench_profile = {
    totalAxNodes: axNodes.filter(n => !n.ignored).length,
    unlabelledControlsCount: unlabelledControls.length,
    unlabelledSample: unlabelledControls.slice(0, 12),
    headings,
    landmarks,
    liveRegions,
    wbDomA11y,
  };

  // Keyboard-only traversal across Profile & Answers (30 Tab presses)
  await wbPage.locator('body').click({ position: { x: 5, y: 5 } });
  const wbTabStops = [];
  for (let i = 0; i < 30; i++) {
    await wbPage.keyboard.press('Tab');
    const focusInfo = await wbPage.evaluate(() => {
      const el = document.activeElement;
      if (!el) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        tag: el.tagName,
        text: (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 50),
        outline: `${cs.outlineWidth} ${cs.outlineStyle} ${cs.outlineColor}`,
        boxShadow: cs.boxShadow === 'none' ? 'none' : 'present',
        y: Math.round(r.y),
        h: Math.round(r.height),
      };
    });
    wbTabStops.push(focusInfo);
  }
  auditOut.keyboardAudit.workbench_first30Tabs = {
    tabCount: wbTabStops.length,
    zeroOutlineOrShadowStops: wbTabStops.filter(s => s && s.outline.startsWith('0px') && s.boxShadow === 'none').length,
    sampleStops: wbTabStops.slice(0, 15),
  };

  // Workbench 200% zoom equivalent (640px wide viewport @ 1280/2) + Light/Dark Rendered-Pixel Contrast
  await wbPage.getByRole('button', { name: 'Light', exact: true }).click();
  await wbPage.getByRole('button', { name: 'Overview', exact: true }).first().click();
  await wbPage.waitForTimeout(300);
  const wbLightPng = await wbPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'wb-overview-light-1280.png') });
  const wbLightDecoded = decodePng(wbLightPng);
  const wbLightRects = await wbPage.evaluate(() => {
    const pick = sel => {
      const el = [...document.querySelectorAll(sel)].find(e => e.offsetParent !== null && (e.innerText || '').trim().length > 2);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { text: el.innerText.trim().slice(0, 45), x: r.left, y: r.top, w: r.width, h: r.height };
    };
    return {
      primaryBtn: pick('button.primary, button[class*="primary"]'),
      navLink: pick('.nav-item, nav button'),
      mutedCopy: pick('p, .muted, .sub'),
      badgePill: pick('.pill, .badge, .tag'),
    };
  });
  auditOut.renderedContrast.workbench_light = {};
  for (const [k, rect] of Object.entries(wbLightRects)) {
    if (rect) auditOut.renderedContrast.workbench_light[k] = { text: rect.text, ...sampleRectContrast(wbLightDecoded, rect) };
  }

  await wbPage.getByRole('button', { name: 'Dark', exact: true }).click();
  await wbPage.waitForTimeout(250);
  const wbDarkPng = await wbPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'wb-overview-dark-1280.png') });
  const wbDarkDecoded = decodePng(wbDarkPng);
  auditOut.renderedContrast.workbench_dark = {};
  for (const [k, rect] of Object.entries(wbLightRects)) {
    if (rect) auditOut.renderedContrast.workbench_dark[k] = { text: rect.text, ...sampleRectContrast(wbDarkDecoded, rect) };
  }
  await wbPage.getByRole('button', { name: 'Auto', exact: true }).click();
  await wbPage.waitForTimeout(200);

  // Test 200% zoom equivalent (640px width on Workbench Overview + Profile)
  await wbPage.setViewportSize({ width: 640, height: 430 });
  await wbPage.waitForTimeout(350);
  await wbPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'wb-overview-zoom200-640px.png'), fullPage: true });
  const wb640Reflow = await wbPage.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    hasHorizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    clippedControls: [...document.querySelectorAll('button, input')]
      .filter(el => el.offsetParent !== null)
      .map(el => {
        const r = el.getBoundingClientRect();
        return { text: (el.innerText || el.getAttribute('placeholder') || '').trim().slice(0, 35), right: Math.round(r.right) };
      })
      .filter(x => x.right > 640),
  }));
  auditOut.responsiveReflowAndOverlap.workbench_640px_zoom200 = wb640Reflow;
  await wbPage.setViewportSize({ width: 1280, height: 860 });

  // Fill identity + upload CV on Profile & Answers before Consequence Audit
  await wbPage.bringToFront();
  await wbPage.getByRole('button', { name: 'Profile & Answers', exact: true }).first().click();
  await wbPage.evaluate(() => {
    const inputs = [...document.querySelectorAll('input')];
    const byLbl = pfx => inputs.find(i => (i.previousElementSibling?.innerText || '').toLowerCase().startsWith(pfx));
    const set = (el, v) => {
      if (!el) return;
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    set(byLbl('full name'), 'Arpit Singh');
    set(byLbl('email'), 'arpit.singh.imt@example.com');
    set(byLbl('phone'), '+91 9811122233');
  });
  await wbPage.getByRole('button', { name: 'Save', exact: true }).first().click();
  await wbPage.waitForTimeout(300);
  await wbPage.locator('#profile-cv-file').setInputFiles(path.join(import.meta.dirname, 'artifacts', 'step3', 'arpit-cv.pdf'));
  await wbPage.waitForTimeout(1400);

  // Open Sidepanel directly as a standalone responsive page at 320px AND 420px to run axe, contrast, reflow, and keyboard audit!
  const spAuditPage = await context.newPage();
  for (const width of [420, 320]) {
    await spAuditPage.setViewportSize({ width, height: 740 });
    await spAuditPage.goto(`chrome-extension://${extId}/sidepanel.html`, { waitUntil: 'networkidle' });
    await spAuditPage.waitForTimeout(450);
    await spAuditPage.screenshot({ path: path.join(ARTIFACTS_DIR, `sp-home-${width}px.png`) });
    const spPng = await spAuditPage.screenshot();
    const spDecoded = decodePng(spPng);

    const axeSp = await new AxeBuilder({ page: spAuditPage }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
    if (width === 320) {
      auditOut.axeViolations.sidepanel_320px = axeSp.violations.map(v => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.length,
        samples: v.nodes.slice(0, 3).map(n => ({ target: n.target, html: n.html.slice(0, 140), failure: n.failureSummary })),
      }));
    }

    const reflowMetrics = await spAuditPage.evaluate(w => {
      const bottomNav = document.querySelector('nav, .tabs, .tabbar');
      const bottomNavRect = bottomNav?.getBoundingClientRect();
      const overlappedByBottomNav = [];
      if (bottomNavRect) {
        for (const el of document.querySelectorAll('button, a, input')) {
          if (el.closest('nav, .tabs, .tabbar') || el.offsetParent === null) continue;
          const r = el.getBoundingClientRect();
          if (r.height > 0 && r.bottom > bottomNavRect.top && r.top < bottomNavRect.bottom) {
            overlappedByBottomNav.push({ text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40), elBottom: Math.round(r.bottom), navTop: Math.round(bottomNavRect.top) });
          }
        }
      }
      const truncated = [...document.querySelectorAll('*')]
        .filter(el => el.children.length === 0 && (el.innerText || '').trim().length > 2 && el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX === 'hidden')
        .map(el => ({ text: el.innerText.trim(), scrollW: el.scrollWidth, clientW: el.clientWidth }));
      return {
        viewportWidth: w,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        hasHorizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        overlappedByBottomNav,
        truncatedTextElements: truncated.slice(0, 12),
        smallTargets: [...document.querySelectorAll('button, a, input')]
          .filter(el => el.offsetParent !== null)
          .map(el => {
            const r = el.getBoundingClientRect();
            return { text: (el.innerText || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) };
          })
          .filter(x => x.w > 0 && x.h > 0 && (x.w < 24 || x.h < 24)),
      };
    }, width);
    auditOut.responsiveReflowAndOverlap[`sidepanel_${width}px`] = reflowMetrics;

    if (width === 320) {
      const spRects = await spAuditPage.evaluate(() => {
        const pick = sel => {
          const el = [...document.querySelectorAll(sel)].find(e => e.offsetParent !== null && (e.innerText || '').trim().length > 1);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { text: el.innerText.trim().slice(0, 40), x: r.left, y: r.top, w: r.width, h: r.height };
        };
        return {
          kickerLabel: pick('.kicker, .eyebrow, .sec-label, [class*="kicker"], [class*="eyebrow"]'),
          mutedMeta: pick('.muted, .sub, .meta, .hint'),
          readyPill: pick('.pill'),
          heroBtn: pick('.btn.primary'),
          activeTabLabel: pick('.tab'),
        };
      });
      auditOut.renderedContrast.sidepanel_320px = {};
      for (const [k, rect] of Object.entries(spRects)) {
        if (rect) auditOut.renderedContrast.sidepanel_320px[k] = { text: rect.text, ...sampleRectContrast(spDecoded, rect) };
      }

      // Keyboard check inside Side Panel (20 tabs)
      await spAuditPage.locator('body').click({ position: { x: 5, y: 5 } });
      const spTabs = [];
      for (let t = 0; t < 20; t++) {
        await spAuditPage.keyboard.press('Tab');
        spTabs.push(
          await spAuditPage.evaluate(() => {
            const el = document.activeElement;
            if (!el) return null;
            const cs = getComputedStyle(el);
            return {
              tag: el.tagName,
              text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40),
              outline: `${cs.outlineWidth} ${cs.outlineStyle}`,
              boxShadow: cs.boxShadow === 'none' ? 'none' : 'present',
            };
          }),
        );
      }
      auditOut.keyboardAudit.sidepanel_first20Tabs = {
        tabCount: spTabs.length,
        zeroOutlineOrShadowStops: spTabs.filter(s => s && s.outline.startsWith('0px') && s.boxShadow === 'none').length,
        sampleStops: spTabs,
      };

      const spCdp = await context.newCDPSession(spAuditPage);
      const spAxRaw = await spCdp.send('Accessibility.getFullAXTree');
      const spNodes = (spAxRaw.nodes || []).filter(n => !n.ignored);
      auditOut.accessibilityTree.sidepanel_320px = {
        totalAxNodes: spNodes.length,
        unlabelledControls: spNodes
          .filter(n => ['button', 'textbox', 'checkbox', 'combobox', 'link'].includes(n.role?.value) && !(n.name?.value || '').trim())
          .map(n => ({ role: n.role.value, nodeId: n.nodeId })),
        headings: spNodes
          .filter(n => n.role?.value === 'heading')
          .map(n => ({ level: n.properties?.find(p => p.name === 'level')?.value?.value, name: (n.name?.value || '').slice(0, 60) })),
        landmarks: spNodes
          .filter(n => ['main', 'navigation', 'region', 'banner'].includes(n.role?.value))
          .map(n => ({ role: n.role.value, name: (n.name?.value || '').slice(0, 60) })),
        liveRegions: spNodes
          .filter(n => ['status', 'alert'].includes(n.role?.value))
          .map(n => ({ role: n.role.value, name: (n.name?.value || '').slice(0, 60) })),
      };
    }
  }

  // ---------- 4a. Consequence Audit LIVE test (Preview + Save & Fill + Undo this step on LinkedIn Easy Apply) ----------
  session.setChatGptResponder(promptText => {
    const idx = promptText.indexOf('FORM FIELDS:');
    const start = idx >= 0 ? promptText.indexOf('[', idx) : -1;
    let fields = [];
    if (start >= 0) {
      let d = 0, inS = false, esc = false;
      for (let i = start; i < promptText.length; i++) {
        const ch = promptText[i];
        if (inS) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inS = false; }
        else { if (ch === '"') inS = true; else if (ch === '[') d++; else if (ch === ']' && --d === 0) { try { fields = JSON.parse(promptText.slice(start, i + 1)); } catch {} break; } }
      }
    }
    const fill = [];
    for (const f of fields) {
      const l = (f.label || '').toLowerCase();
      if (/authoriz|legally/.test(l)) fill.push({ id: f.id, value: 'Yes', source: 'profile', confidence: 'high', why: 'Authorized' });
      else if (/years/.test(l)) fill.push({ id: f.id, value: '0', source: 'derived', evidence: ['Associate Product Intern, FinEdge Systems'], confidence: 'medium', why: '0 full-time years' });
    }
    return JSON.stringify({ fill, files: [], ask: [], summary: 'FinEdge Systems · Product Management Intern', job: { title: 'Product Management Intern', company: 'FinEdge Systems' }, phase: 'form' });
  });
  session.setLinkedInRoute('https://www.linkedin.com/jobs/view/9001001/', () => LINKEDIN_EASY_APPLY_HTML);
  const liPage = await context.newPage();
  await liPage.goto('https://www.linkedin.com/jobs/view/9001001/', { waitUntil: 'networkidle' });
  await liPage.bringToFront();
  await wbPage.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    const li = tabs.find(t => t.url && t.url.includes('linkedin.com/jobs/view/9001001'));
    await chrome.tabs.update(li.id, { active: true });
    await chrome.sidePanel.open({ tabId: li.id });
  });
  await new Promise(r => setTimeout(r, 1000));
  const tgs = await cdp.send('Target.getTargets');
  const spT = tgs.targetInfos.find(t => t.url.includes('sidepanel.html'));
  if (spT) {
    const { sessionId: sid } = await cdp.send('Target.attachToTarget', { targetId: spT.targetId, flatten: true });
    await cdp.send('Runtime.enable', {}, sid);
    const clickBtn = async rx => {
      const rect = (
        await cdp.send(
          'Runtime.evaluate',
          {
            expression: `(() => {
              const b = [...document.querySelectorAll('button')]
                .filter(el => el.getBoundingClientRect().height > 0 && getComputedStyle(el).display !== 'none')
                .find(el => new RegExp(${JSON.stringify(rx.source)}, ${JSON.stringify(rx.flags)}).test((el.innerText || '').trim()));
              if (!b) return null;
              b.scrollIntoView({ block: 'center' });
              const r = b.getBoundingClientRect();
              return { text: b.innerText.trim(), x: r.left + r.width / 2, y: r.top + r.height / 2 };
            })()`,
            returnByValue: true,
          },
          sid,
        )
      ).result.value;
      if (!rect) return null;
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 }, sid);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 }, sid);
      return rect.text;
    };
    const spBefore = (await cdp.send('Runtime.evaluate', { expression: `document.body.innerText`, returnByValue: true }, sid)).result.value;
    const previewAvailableBefore = await clickBtn(/^Preview instead|Preview first$/i);
    // Start Fill -> wait for Review state -> test Undo this step!
    const fillClicked = await clickBtn(/^(Save and fill this application|Fill this application|Fill this page)$/i);
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 500));
      const txt = (await cdp.send('Runtime.evaluate', { expression: `document.body.innerText`, returnByValue: true }, sid)).result.value;
      if (i > 4 && /Undo this step/i.test(txt) && !/Reading|Asking|Working|Filling/i.test(txt.match(/APPLICATION[\s\S]{0,250}/)?.[0] || '')) break;
    }
    const pageValsBeforeUndo = await liPage.evaluate(() => ({
      email: document.getElementById('ea-email')?.value || '',
      phone: document.getElementById('ea-phone')?.value || '',
      workAuth: document.querySelector('input[name="work_auth"]:checked')?.value || null,
      yrs: document.getElementById('ea-yrs')?.value || '',
      reviewSummary: document.getElementById('ea-summary')?.innerText || '',
    }));
    const shotBefore = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid).catch(() => null);
    if (shotBefore?.data) fs.writeFileSync(path.join(ARTIFACTS_DIR, 'sp-consequence-before-undo.png'), Buffer.from(shotBefore.data, 'base64'));
    const undoClicked = await clickBtn(/^Undo this step$/i);
    await new Promise(r => setTimeout(r, 900));
    const shotAfter = await cdp.send('Page.captureScreenshot', { format: 'png' }, sid).catch(() => null);
    if (shotAfter?.data) fs.writeFileSync(path.join(ARTIFACTS_DIR, 'sp-consequence-after-undo.png'), Buffer.from(shotAfter.data, 'base64'));
    const pageValsAfterUndo = await liPage.evaluate(() => ({
      email: document.getElementById('ea-email')?.value || '',
      phone: document.getElementById('ea-phone')?.value || '',
      workAuth: document.querySelector('input[name="work_auth"]:checked')?.value || null,
      yrs: document.getElementById('ea-yrs')?.value || '',
      reviewSummary: document.getElementById('ea-summary')?.innerText || '',
    }));
    const spAfterUndo = (await cdp.send('Runtime.evaluate', { expression: `document.body.innerText`, returnByValue: true }, sid)).result.value;
    auditOut.consequenceAudit.liveLinkedInConsequence = {
      spHasPreviewBeforeFill: Boolean(previewAvailableBefore),
      spBeforeHasSubmitStopCopy: /stops at the final review: you press Submit/i.test(spBefore),
      fillClicked,
      undoClicked,
      pageValsBeforeUndo,
      pageValsAfterUndo,
      spAfterUndoSample: spAfterUndo.slice(0, 700),
    };
  }

  // Also test Dark-mode Sidepanel contrast (rendered pixels from `step3/t1-sp-final.png` + `step3/t4-sp-unfillable.png`!)
  for (const [label, relPath] of [
    ['sidepanel_dark_google_form_filled', 'artifacts/step3/t1-sp-final.png'],
    ['sidepanel_dark_otp_clipped', 'artifacts/step3/t4-sp-unfillable.png'],
  ]) {
    const abs = path.join(import.meta.dirname, relPath);
    if (fs.existsSync(abs)) {
      const dec = decodePng(fs.readFileSync(abs));
      // Sample muted gray description text vs dark card (#131726), lavender "APPLICATION" label, and HUD text
      auditOut.renderedContrast[label] = {
        kickerApprox: sampleRectContrast(dec, { x: 25, y: 205, w: 130, h: 24 }),
        stepSubtitleApprox: sampleRectContrast(dec, { x: 25, y: 295, w: 260, h: 30 }),
        bodyCopyApprox: sampleRectContrast(dec, { x: 25, y: 335, w: 260, h: 42 }),
        hudSubtextApprox: sampleRectContrast(dec, { x: 45, y: 665, w: 120, h: 25 }),
      };
    }
  }
} finally {
  await session.close();
  await fixtures.close();
}

fs.writeFileSync(path.join(RESULTS_DIR, 'step4-audit.json'), JSON.stringify(auditOut, null, 2));
console.log('STEP 4 AUDIT COMPLETE');
console.log('Surface categories:', Object.keys(auditOut.surfaceOwnership.matrix));
console.log('Multi-surface duplicate strings count:', auditOut.surfaceOwnership.multiBundleOverlapCount);
console.log('Axe violations summary:', Object.fromEntries(Object.entries(auditOut.axeViolations).map(([k, v]) => [k, v.map(x => `${x.id}(${x.nodes})`).join(', ') || '0'])));
console.log('AXTree unlabelled Workbench Profile:', auditOut.accessibilityTree.workbench_profile?.unlabelledControlsCount);
console.log('AXTree unlabelled Sidepanel 320px:', auditOut.accessibilityTree.sidepanel_320px?.unlabelledControls?.length);
console.log('Workbench 640px overflow:', auditOut.responsiveReflowAndOverlap.workbench_640px_zoom200?.hasHorizontalOverflow, 'clipped:', auditOut.responsiveReflowAndOverlap.workbench_640px_zoom200?.clippedControls?.length);
console.log('Sidepanel 320px overflow:', auditOut.responsiveReflowAndOverlap.sidepanel_320px?.hasHorizontalOverflow, 'nav overlaps:', auditOut.responsiveReflowAndOverlap.sidepanel_320px?.overlappedByBottomNav);
console.log('Rendered contrast samples:', JSON.stringify(auditOut.renderedContrast, null, 2));
