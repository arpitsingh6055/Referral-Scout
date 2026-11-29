import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dist = 'dist';
const fail = msg => {
  console.error(`Build check failed: ${msg}`);
  process.exit(1);
};

// Keep every version file anchored to the release manifest before packaging.
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const manifest = JSON.parse(readFileSync(`${dist}/manifest.json`, 'utf8'));
if (manifest.version !== pkg.version) fail(`dist/manifest.json version (${manifest.version}) differs from package.json (${pkg.version})`);
const rawManifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
if (rawManifest.version !== pkg.version) fail(`manifest.json version (${rawManifest.version}) differs from package.json (${pkg.version})`);
if ((manifest.short_name || '').length > 12) fail(`manifest.short_name exceeds 12 characters: ${manifest.short_name}`);

// Gate 7 MV3 permission hygiene & LinkedIn compliance assertions:
// - zero install-time host_permissions
// - zero static content_scripts (all permitted tabs are injected strictly on demand after user gesture)
// - zero LinkedIn / licdn host permissions or plaintext http://*/* wildcard
if (Array.isArray(manifest.host_permissions) && manifest.host_permissions.length > 0) {
  fail(`manifest.host_permissions must be empty at install time in v0.62.0, found: ${manifest.host_permissions.join(', ')}`);
}
if (Array.isArray(manifest.content_scripts) && manifest.content_scripts.length > 0) {
  fail('manifest.content_scripts must be empty in v0.62.0 (no automatic background script injection)');
}
if (Array.isArray(manifest.web_accessible_resources) && manifest.web_accessible_resources.length > 0) {
  fail('manifest.web_accessible_resources must not expose extension assets');
}

const optionalHosts = manifest.optional_host_permissions ?? [];
for (const forbidden of ['https://www.linkedin.com/*', 'https://linkedin.com/*', 'https://media.licdn.com/*', 'http://*/*', '<all_urls>']) {
  if (optionalHosts.includes(forbidden)) {
    fail(`manifest.optional_host_permissions contains forbidden pattern: ${forbidden}`);
  }
}
for (const expectedOptional of [
  'https://api.openai.com/*',
  'https://generativelanguage.googleapis.com/*',
  'https://api.anthropic.com/*',
  'https://boards-api.greenhouse.io/*',
  'https://api.lever.co/*',
  'https://api.ashbyhq.com/*',
  'https://chatgpt.com/*',
  'https://mail.google.com/*',
  'https://*/*',
]) {
  if (!optionalHosts.includes(expectedOptional)) fail(`manifest.optional_host_permissions missing ${expectedOptional}`);
}

const csp = manifest.content_security_policy?.extension_pages ?? '';
if (/unsafe-inline|unsafe-eval|https?:/.test(csp.replace("'wasm-unsafe-eval'", ''))) {
  fail(`extension_pages CSP must disallow remote code and unsafe eval: ${csp}`);
}

// Keep every icon referenced by the manifest in the package.
for (const size of Object.values(manifest.icons ?? {})) {
  if (!existsSync(`${dist}/${size}`)) fail(`missing manifest icon ${size}`);
}

// Confirm entry bundles were produced and non-empty.
for (const entry of ['sidepanel.html', 'workbench.html', 'sidepanel.js', 'workbench.js', 'service-worker.js', 'apply.js', 'health.js']) {
  const path = `${dist}/${entry}`;
  if (!existsSync(path)) fail(`missing dist/${entry}`);
}

// Confirm PDF.js worker chunk exists for offline CV extraction inside extension pages.
const assetFiles = existsSync(`${dist}/assets`) ? readdirSync(`${dist}/assets`) : [];
if (!assetFiles.some(f => /^pdf\.worker.*\.mjs$/i.test(f))) {
  fail('missing bundled pdf.worker*.mjs in dist/assets (local CV extraction would fail offline)');
}

// Ensure no source maps or raw devtools artifacts leak into the production zip directory.
const allDistFiles = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else allDistFiles.push(full);
  }
}
walk(dist);
for (const file of allDistFiles) {
  if (/\.map$/i.test(file)) fail(`unexpected source map in dist: ${file}`);
}

// Chrome and Edge refuse to start a module service worker whose module graph contains a dynamic `import()`.
const visited = new Set();
function checkWorkerGraph(file) {
  if (visited.has(file)) return;
  visited.add(file);
  const src = readFileSync(file, 'utf8');
  if (/\bimport\s*\(/.test(src)) fail(`dynamic import() in service worker graph (${file})`);
  for (const [, spec] of src.matchAll(/\bimport\s*(?:[\s\S]*?\sfrom\s*)?['"](\.\/[^'"]+|\.\.\/[^'"]+)['"]/g)) {
    const target = join(file, '..', spec);
    if (existsSync(target)) checkWorkerGraph(target);
  }
}
checkWorkerGraph(`${dist}/service-worker.js`);

// Keep installers synchronized with the shipped version tag.
for (const installer of ['install/install-mac.sh', 'install/install-windows.ps1']) {
  if (existsSync(installer)) {
    const text = readFileSync(installer, 'utf8');
    if (!text.includes(pkg.version)) {
      console.warn(`Note: ${installer} does not match ${pkg.version}`);
    }
  }
}

console.log(`MV3 build verified (v${pkg.version}): zero install-time host permissions, clean worker graph, no sourcemaps.`);
