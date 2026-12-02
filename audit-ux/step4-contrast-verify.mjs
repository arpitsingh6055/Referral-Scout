import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import AxeBuilder from '@axe-core/playwright';
import { launchExtensionSession } from './browser-session.mjs';

const RESULTS_DIR = path.join(import.meta.dirname, 'results');
const ARTIFACTS_DIR = path.join(import.meta.dirname, 'artifacts', 'step4');

function decodePng(pngBuf) {
  let pos = 8, width = 0, height = 0, colorType = 6;
  const idats = [];
  while (pos < pngBuf.length) {
    const len = pngBuf.readUInt32BE(pos);
    const type = pngBuf.toString('ascii', pos + 4, pos + 8);
    const data = pngBuf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); colorType = data[9]; }
    else if (type === 'IDAT') idats.push(data);
    else if (type === 'IEND') break;
  }
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 4;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const pixels = Buffer.alloc(width * height * bpp);
  const paeth = (a, b, c) => {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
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
      pixels[rowOut + x] = filter === 0 ? val : filter === 1 ? (val + a) & 255 : filter === 2 ? (val + b) & 255 : filter === 3 ? (val + ((a + b) >> 1)) & 255 : (val + paeth(a, b, c)) & 255;
    }
  }
  return { width, height, bpp, pixels };
}

function sampleContrast(dec, rect) {
  const x0 = Math.max(0, Math.floor(rect.x)), y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(dec.width - 1, Math.ceil(rect.x + rect.w)), y1 = Math.min(dec.height - 1, Math.ceil(rect.y + rect.h));
  const relLum = (r, g, b) => {
    const f = c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const freq = new Map();
  const lums = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * dec.width + x) * dec.bpp;
      const r = dec.pixels[i], g = dec.pixels[i + 1], b = dec.pixels[i + 2];
      const k = `${r},${g},${b}`;
      freq.set(k, (freq.get(k) || 0) + 1);
      lums.push({ l: relLum(r, g, b), r, g, b });
    }
  }
  if (!lums.length) return null;
  let bgKey = '', bestCnt = -1;
  for (const [k, c] of freq) if (c > bestCnt) { bestCnt = c; bgKey = k; }
  const [br, bg, bb] = bgKey.split(',').map(Number);
  const bgLum = relLum(br, bg, bb);
  let bestRatio = 1, bestFg = [br, bg, bb];
  for (const px of lums) {
    const ratio = (Math.max(bgLum, px.l) + 0.05) / (Math.min(bgLum, px.l) + 0.05);
    if (ratio > bestRatio) { bestRatio = ratio; bestFg = [px.r, px.g, px.b]; }
  }
  return { bgRgb: `rgb(${br},${bg},${bb})`, fgRgb: `rgb(${bestFg.join(',')})`, contrastRatio: +bestRatio.toFixed(2), passesNormalAA: bestRatio >= 4.5, passesLargeAA: bestRatio >= 3.0 };
}

const session = await launchExtensionSession({ headed: false });
const { context, extId } = session;
const out = {};

try {
  const wbPage = await context.newPage();
  await wbPage.setViewportSize({ width: 1280, height: 860 });
  await wbPage.goto(`chrome-extension://${extId}/workbench.html`, { waitUntil: 'networkidle' });
  await wbPage.locator('input[placeholder*="Product Management"]').fill('Product Management Intern');
  await wbPage.locator('input[placeholder*="India"]').fill('Ghaziabad, India');
  await wbPage.getByRole('button', { name: 'Create my campaign' }).click();
  await wbPage.waitForTimeout(450);

  // Measure EXACT contrast of muted labels / violet kickers / ghost CTAs on Light & Dark Sidepanel
  const spPage = await context.newPage();
  for (const scheme of ['light', 'dark']) {
    await spPage.emulateMedia({ colorScheme: scheme });
    await spPage.setViewportSize({ width: 320, height: 740 });
    await spPage.goto(`chrome-extension://${extId}/sidepanel.html`, { waitUntil: 'networkidle' });
    await spPage.waitForTimeout(450);
    const png = await spPage.screenshot({ path: path.join(ARTIFACTS_DIR, `sp-home-320-${scheme}.png`) });
    const dec = decodePng(png);
    const axe = await new AxeBuilder({ page: spPage }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();

    const targets = await spPage.evaluate(() => {
      const items = [];
      for (const el of document.querySelectorAll('h1, h2, h3, p, span, div, button, summary')) {
        if (el.children.length > 0 || el.offsetParent === null) continue;
        const t = (el.innerText || '').trim();
        if (!t || t.length < 2) continue;
        const r = el.getBoundingClientRect();
        if (r.top < 0 || r.bottom > 740 || r.width < 4 || r.height < 4) continue;
        items.push({ text: t.slice(0, 45), tag: el.tagName, cls: String(el.className || ''), x: r.left, y: r.top, w: r.width, h: r.height });
      }
      return items;
    });

    const sampled = targets.map(t => ({ text: t.text, cls: t.cls, ...sampleContrast(dec, t) }));
    const failures = sampled.filter(x => !x.passesNormalAA);
    out[`sidepanel_${scheme}_320px`] = {
      axeViolations: axe.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help, samples: v.nodes.slice(0, 3).map(n => n.html.slice(0, 120)) })),
      totalTextNodesSampled: sampled.length,
      renderedContrastBelow4_5: failures,
      passingSamples: sampled.filter(x => x.passesNormalAA).slice(0, 8),
    };
  }

  // Also check heading structure across Workbench Overview & Profile (are section titles divs instead of h2/h3?)
  await wbPage.bringToFront();
  await wbPage.getByRole('button', { name: 'Profile & Answers', exact: true }).first().click();
  await wbPage.waitForTimeout(300);
  out.workbench_profile_semantics = await wbPage.evaluate(() => ({
    headings: [...document.querySelectorAll('h1,h2,h3,h4,[role="heading"]')].map(h => ({ tag: h.tagName, level: h.getAttribute('aria-level'), text: h.innerText.trim().slice(0, 60) })),
    visualCardTitles: [...document.querySelectorAll('.card-title, .section-title, h2, h3, legend, strong')]
      .filter(el => el.offsetParent !== null)
      .slice(0, 20)
      .map(el => ({ tag: el.tagName, cls: el.className, text: el.innerText.trim().slice(0, 50) })),
    checkboxTargetSizes: [...document.querySelectorAll('input[type="checkbox"]')].map(el => {
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), nearText: el.parentElement?.innerText?.trim().slice(0, 50) };
    }),
  }));
} finally {
  await session.close();
}

const existing = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, 'step4-audit.json'), 'utf8'));
existing.verifiedContrastAndSemantics = out;
fs.writeFileSync(path.join(RESULTS_DIR, 'step4-audit.json'), JSON.stringify(existing, null, 2));
console.log('VERIFIED CONTRAST & SEMANTICS:');
console.log('Dark 320px axe:', out.sidepanel_dark_320px.axeViolations);
console.log('Dark 320px contrast <4.5:', out.sidepanel_dark_320px.renderedContrastBelow4_5);
console.log('Light 320px contrast <4.5:', out.sidepanel_light_320px.renderedContrastBelow4_5);
console.log('WB headings:', out.workbench_profile_semantics.headings);
console.log('WB visualCardTitles:', out.workbench_profile_semantics.visualCardTitles.slice(0, 10));
