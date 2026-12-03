/*
 * Runtime verification of discovery memory in a real browser: real Chromium (or Edge, via CHROME_PATH), real
 * IndexedDB, real DOM, and the project's own modules as the bundler emits them — not test doubles.
 *
 * It covers the v4 to v5 upgrade over a seeded database, the search-to-search suppression cycle, survival across a
 * reload, and the text the person actually reads, printing each observed value so a report can cite it.
 *
 * What it does NOT cover, and no claim should pretend otherwise: the LinkedIn scrape, the ChatGPT ranking pass and
 * the extension's own service-worker lifecycle. Those need a signed-in browser profile and a human at the keyboard.
 *
 *   pnpm build && npx vite build -c runtime-harness/vite.config.ts && node scripts/runtime-check.mjs
 */
/*
 * Playwright and a Chromium binary are not project dependencies: this check is run deliberately, not as part of
 * `pnpm check`. Install them where you run it (`npm i -g playwright && npx playwright install chromium`) or point
 * CHROME_PATH at an existing Chromium or Edge build.
 */
import { createRequire } from 'node:module';
const require_ = createRequire(import.meta.url);
/** Resolves playwright wherever it is: project, global, or a path in PLAYWRIGHT_PATH. */
const loadChromium = async () => {
  for (const spec of [process.env.PLAYWRIGHT_PATH, 'playwright', 'playwright-core'].filter(Boolean)) {
    try {
      const mod = await import(require_.resolve(spec));
      return mod.chromium ?? mod.default?.chromium;
    } catch {
      /* try the next place */
    }
  }
  return undefined;
};
const chromium = await loadChromium();
if (!chromium) {
  console.error('runtime-check needs playwright and a Chromium build. Install it (npm i -g playwright) or set PLAYWRIGHT_PATH.');
  process.exit(2);
}
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = new URL('../runtime-dist/', import.meta.url).pathname.replace(/\/$/, '');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const rel = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  // Served so the browser's own favicon request does not land in the console transcript as a product error.
  if (rel === '/favicon.ico') {
    res.writeHead(200, { 'content-type': 'image/x-icon' });
    return res.end();
  }
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) {
    res.writeHead(404);
    return res.end('no');
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(4173, r));

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  args: ['--no-sandbox'],
});
const page = await browser.newPage();
const consoleErrors = [];
page.on('console', m => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('pageerror', e => consoleErrors.push(String(e)));
await page.goto('http://localhost:4173/', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.RS);

const log = [];
const say = (label, value) => {
  log.push({ label, value });
  console.log(`\n### ${label}\n${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}`);
};

say('browser', await page.evaluate(() => navigator.userAgent));

/* ---- 1. before: a v4 database with the person's records ---- */
await page.evaluate(() => window.RS.wipe());
await page.evaluate(() => window.RS.seedV4());
say(
  'BEFORE — v4 database as shipped',
  await page.evaluate(async () => {
    const db = await new Promise(r => {
      const q = indexedDB.open(window.RS.DB_NAME, 4);
      q.onsuccess = () => r(q.result);
    });
    const out = { version: db.version, hasSeenJobs: db.objectStoreNames.contains('seenJobs') };
    db.close();
    return out;
  }),
);

/* ---- 2. the upgrade ---- */
say('UPGRADE — opened by the new build', await page.evaluate(() => window.RS.openAndDescribe()));
say(
  "AFTER UPGRADE — the person's records",
  await page.evaluate(async () => ({
    jobs: await window.RS.readStore('jobs'),
    applications: await window.RS.countStore('applications'),
    facts: await window.RS.countStore('facts'),
    contacts: await window.RS.countStore('contacts'),
    seenJobs: (await window.RS.allSeenJobs()).length,
  })),
);

/* ---- 3. search 1: A, B, C ---- */
const mk = (id, company) => ({
  id,
  url: `https://www.linkedin.com/jobs/view/${id}/`,
  title: 'Product Manager',
  company,
  location: 'Bengaluru, Karnataka, India',
  insight: '',
  term: 'product management',
  score: 50,
  picked: false,
});
const S1 = await page.evaluate(
  ([a, b, c]) => window.RS.search([a, b, c], { runId: 'run-1' }),
  [mk('1001', 'Acme'), mk('1002', 'Globex'), mk('1003', 'Initech')],
);
say('SEARCH 1 — first discovery', S1);
say(
  'PERSISTED presentation events after search 1',
  await page.evaluate(async () =>
    (await window.RS.allSeenJobs()).map(r => ({
      id: r.id,
      company: r.company,
      presentedCount: r.presentedCount,
      runs: r.presentedRuns,
      firstPresentedAt: !!r.firstPresentedAt,
    })),
  ),
);

/* ---- 4. search 2: B, C, D (overlapping) ---- */
const S2 = await page.evaluate(
  ([b, c, d]) => window.RS.search([b, c, d], { runId: 'run-2' }),
  [mk('1002', 'Globex'), mk('1003', 'Initech'), mk('1004', 'Umbrella')],
);
say('SEARCH 2 — overlapping: suppressed ids and newly presented ids', S2);

/* ---- 5. search 3 ---- */
const S3 = await page.evaluate(
  ([a, b, c, d, e]) => window.RS.search([a, b, c, d, e], { runId: 'run-3' }),
  [mk('1001', 'Acme'), mk('1002', 'Globex'), mk('1003', 'Initech'), mk('1004', 'Umbrella'), mk('1005', 'Stark')],
);
say('SEARCH 3 — only the genuinely new one', S3);

/* ---- 6. tracking-URL variant ---- */
say(
  'TRACKING URL variant of an already-shown job',
  await page.evaluate(() =>
    window.RS.search(
      [
        {
          id: '1001',
          url: 'https://www.linkedin.com/jobs/view/1001/?refId=abc&trackingId=xyz&position=4',
          title: 'Product Manager',
          company: 'Acme',
          location: 'Bengaluru, Karnataka, India',
          insight: '',
          term: 'pm',
          score: 50,
          picked: false,
        },
      ],
      { runId: 'run-4' },
    ),
  ),
);

/* ---- 7. restart: close the database, reopen, search again ---- */
await page.evaluate(() => window.RS.closeDatabase());
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => !!window.RS);
const S5 = await page.evaluate(
  ([a, b, c, d, e, f]) => window.RS.search([a, b, c, d, e, f], { runId: 'run-5' }),
  [mk('1001', 'Acme'), mk('1002', 'Globex'), mk('1003', 'Initech'), mk('1004', 'Umbrella'), mk('1005', 'Stark'), mk('1006', 'Wayne')],
);
say('AFTER PAGE RELOAD (stands in for a browser restart) — history survived', S5);

/* ---- 8. same ids again: nothing new at all ---- */
const S6 = await page.evaluate(
  ([a, b, c]) => window.RS.search([a, b, c], { runId: 'run-6' }),
  [mk('1001', 'Acme'), mk('1002', 'Globex'), mk('1003', 'Initech')],
);
say('SEARCH 6 — every result already shown', S6);

/* ---- 9. the rendered UI, read out of a real DOM ---- */
say(
  'RENDERED — "all previously shown" state',
  await page.evaluate(
    s =>
      window.RS.renderChooser({
        status: 'choosing',
        cursor: 0,
        startedAt: 1,
        found: [],
        seen: s.summary,
        heldBack: [
          {
            title: 'Product Manager',
            company: 'Acme',
            why: 'Already shown to you in an earlier search.',
            verdict: 'seen',
            url: 'https://x/1',
          },
        ],
      }),
    S6,
  ),
);
say(
  'RENDERED — new opportunities, with the count of what was excluded',
  await page.evaluate(
    ([job, s]) =>
      window.RS.renderChooser({ status: 'choosing', cursor: 0, startedAt: 1, found: [{ ...job, picked: true }], seen: s, heldBack: [] }),
    [
      mk('1004', 'Umbrella'),
      {
        considered: 18,
        suppressed: 12,
        counts: { new: 6, seen: 12, updated: 0, reposted: 0, 'possible-duplicate': 0 },
        includeSeen: false,
      },
    ],
  ),
);

/* ---- 10. includeSeen ---- */
say(
  'INCLUDE SEEN — the person asks for history back',
  await page.evaluate(
    ([a, b, c]) => window.RS.search([a, b, c], { includeSeen: true, runId: 'run-7' }),
    [mk('1001', 'Acme'), mk('1002', 'Globex'), mk('1003', 'Initech')],
  ),
);

/* ---- 11. final state + console ---- */
say(
  'AFTER — final database state',
  await page.evaluate(async () => ({
    version: (await window.RS.openAndDescribe()).version,
    seenJobs: (await window.RS.allSeenJobs()).map(r => ({ id: r.id, presentedCount: r.presentedCount, repostCount: r.repostCount })),
    jobsStoreUntouched: await window.RS.readStore('jobs'),
    facts: await window.RS.countStore('facts'),
  })),
);
say('BROWSER CONSOLE errors', consoleErrors.length ? consoleErrors : 'none');

fs.writeFileSync(new URL('../runtime-transcript.json', import.meta.url), JSON.stringify(log, null, 2));
await browser.close();
server.close();
console.log('\n=== transcript written ===');
