import { readFile, access, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8'));

assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.version, pkg.version, `Version mismatch: dist/manifest.json (${manifest.version}) !== package.json (${pkg.version})`);
assert.ok(!('key' in manifest), 'manifest.json must not include a hardcoded public "key" for Store publishing');
assert.ok(manifest.homepage_url && /^https:\/\//.test(manifest.homepage_url), 'manifest homepage_url must be an https:// URL');
assert.ok(manifest.minimum_chrome_version, 'minimum_chrome_version must be set');
assert.ok(manifest.name && manifest.name.length <= 75, 'manifest name must be <= 75 chars');
assert.ok(
  manifest.short_name && manifest.short_name.length <= 12,
  `manifest short_name (${manifest.short_name}) must be <= 12 chars for Edge/Chrome store compliance`,
);
assert.ok(manifest.description && manifest.description.length <= 132, 'manifest description must be <= 132 chars for store compliance');
assert.equal(
  manifest.content_security_policy?.extension_pages,
  "script-src 'self'; object-src 'none'; base-uri 'none'",
  'Strict MV3 CSP must be preserved',
);
assert.ok(!(manifest.permissions ?? []).includes('power'), 'Unused power permission must not be requested');
assert.deepEqual(manifest.host_permissions, [
  'https://www.linkedin.com/*',
  'https://linkedin.com/*',
  'https://chatgpt.com/*',
  // Gmail is driven through the person's own signed-in tab rather than the Gmail API: its restricted read scopes
  // would require a third-party security assessment before the extension could ship.
  'https://mail.google.com/*',
]);
// Nothing broad is granted at install. Optional sites are asked for one at a time, when the person acts: the OpenAI API
// when they save an API key, LinkedIn's image server when they choose to use their profile photo, the usage endpoint
// only if they switch usage counting on, and one job site's address when they press "Fill this application" there
// (the pattern only allows asking; each site is its own grant).
assert.deepEqual(
  manifest.optional_host_permissions ?? [],
  [
    'https://api.openai.com/*',
    // Gemini or Claude when the person picks that AI (their website, or their own API key for it).
    'https://gemini.google.com/*',
    'https://claude.ai/*',
    'https://generativelanguage.googleapis.com/*',
    'https://api.anthropic.com/*',
    'https://media.licdn.com/*',
    'https://referral-scout.vercel.app/*',
    'https://*/*',
    'http://*/*',
  ],
  'Unexpected optional website access',
);
assert.ok(!(manifest.host_permissions ?? []).some(h => h.includes('*://*') || h === '<all_urls>'), 'Broad access must never be required');

for (const size of ['16', '32', '48', '128']) {
  const iconRel = manifest.icons?.[size];
  assert.ok(iconRel, `Missing icon size ${size} in manifest.json`);
  const iconBuf = await readFile(`dist/${iconRel}`);
  assert.ok(iconBuf.length >= 24 && iconBuf.toString('ascii', 1, 4) === 'PNG', `Icon ${iconRel} must be a valid PNG`);
  const w = iconBuf.readUInt32BE(16);
  const h = iconBuf.readUInt32BE(20);
  const expected = Number(size);
  assert.ok(w === expected && h === expected, `Icon ${iconRel} must be ${expected}x${expected} px (got ${w}x${h})`);
}

for (const file of [
  manifest.background.service_worker,
  manifest.side_panel.default_path,
  ...manifest.content_scripts.flatMap(s => s.js),
  ...Object.values(manifest.icons ?? {}),
  ...Object.values(manifest.action?.default_icon ?? {}),
  'apply.js',
  // The workbench is an extension-hosted page, not a separate web app: it must ship inside the package.
  'workbench.html',
  'workbench.js',
  // The Auto apply button LinkedIn job pages show in a frame.
  ...manifest.web_accessible_resources.flatMap(r => r.resources),
]) {
  await access(`dist/${file}`);
}

let hasPdfWorker = false;
async function inspect(dir) {
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const file = `${dir}/${item.name}`;
    if (item.isDirectory()) {
      await inspect(file);
      continue;
    }
    assert.ok(!file.endsWith('.map'), `Source map leaked into dist package: ${file}`);
    assert.ok(item.name !== '.DS_Store' && item.name !== 'Thumbs.db', `OS junk file leaked into dist package: ${file}`);
    if (/pdf\.worker\.min.*\.mjs$/.test(item.name)) hasPdfWorker = true;
    if (file.endsWith('.js')) {
      const code = await readFile(file, 'utf8');
      assert(!/\beval\s*\(|new\s+Function\s*\(|import\s*\(\s*['"]https?:/.test(code), `Unsafe code in ${file}`);
      assert(!/https?:\/\/(?:localhost|127\.0\.0\.1)\b/i.test(code), `Dev localhost URL leaked into ${file}`);
    }
    if (file.endsWith('.html')) {
      const html = await readFile(file, 'utf8');
      assert(!/<script[^>]+src=["']https?:/i.test(html), `External remote script tag forbidden in MV3: ${file}`);
      assert(!/https?:\/\/(?:localhost|127\.0\.0\.1)\b/i.test(html), `Dev localhost URL leaked into ${file}`);
    }
  }
}
await inspect('dist');
assert.ok(hasPdfWorker, 'Bundled PDF.js worker asset missing from dist/assets/');

// Store visual asset compliance check (Chrome Web Store requires non-transparent screenshots; Edge requires 300x300 store logo).
for (const dir of ['docs/screenshots', 'docs/store-assets']) {
  try {
    const shots = await readdir(dir);
    for (const name of shots) {
      if (!name.endsWith('.png')) continue;
      const buf = await readFile(`${dir}/${name}`);
      if (buf.length >= 26 && buf.toString('ascii', 1, 4) === 'PNG') {
        const w = buf.readUInt32BE(16);
        const h = buf.readUInt32BE(20);
        const colorType = buf.readUInt8(25);
        if (name === 'edge-store-logo-300.png') {
          assert.ok(w === 300 && h === 300, `${dir}/${name} must be 300x300 (got ${w}x${h})`);
          continue;
        }
        assert.ok(
          colorType !== 4 && colorType !== 6,
          `Screenshot ${dir}/${name} contains alpha channel (colorType=${colorType}); Chrome Web Store rejects transparent PNGs.`,
        );
        if (dir === 'docs/store-assets') {
          assert.ok(
            (w === 1280 && h === 800) || (w === 640 && h === 400),
            `Store asset ${dir}/${name} must be 1280x800 or 640x400 (got ${w}x${h}).`,
          );
        }
      }
    }
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
}

for (const installer of ['install/install-mac.sh', 'install/install-windows.ps1']) {
  const script = await readFile(installer, 'utf8');
  assert.ok(script.includes(pkg.version), `Installer ${installer} is out of sync with version ${pkg.version}`);
}

/*
 * A service worker may not call import() after its initial evaluation, and Vite wraps every dynamic import in
 * __vitePreload, whose failure handler calls window.dispatchEvent. In a worker that ReferenceError replaces the
 * real error, so the user is told "window is not defined" while the actual cause stays hidden. `modulePreload:
 * false` removes the polyfill but not the wrapper, so it does not prevent this — only keeping dynamic imports out
 * of the worker's graph does. Three of them sat in the autofill path and broke it in exactly that way.
 */
const workerGraph = new Set();
async function collectGraph(file) {
  if (workerGraph.has(file)) return;
  workerGraph.add(file);
  const code = await readFile(`dist/${file}`, 'utf8');
  for (const match of code.matchAll(/from\s*["'`](\.\/[^"'`]+\.js)["'`]/g)) {
    const dep = match[1].replace(/^\.\//, file.includes('/') ? `${file.slice(0, file.lastIndexOf('/'))}/` : '');
    await collectGraph(dep).catch(() => undefined);
  }
}
await collectGraph(manifest.background.service_worker);
for (const file of workerGraph) {
  const code = await readFile(`dist/${file}`, 'utf8');
  assert.ok(
    !/[^.\w]import\s*\(/.test(code),
    `${file} is in the service-worker graph and contains a dynamic import(). A worker cannot run one, and Vite's preload wrapper reports the failure as "window is not defined". Use a static import instead.`,
  );
}

console.log(
  `MV3 build v${manifest.version} verified: entry points, icons, short_name (${manifest.short_name}), PDF worker, CSP, zero source maps or unsafe code, no dynamic import() in the ${workerGraph.size}-file service-worker graph.`,
);
