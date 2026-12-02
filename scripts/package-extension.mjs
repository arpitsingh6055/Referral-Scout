import { access, copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { unzipSync, zipSync } from 'fflate';

const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8'));
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
assert.equal(manifest.version, pkg.version, 'Run pnpm build so dist/manifest.json matches package.json version.');

await access('dist/workbench.html');
await access('dist/sidepanel.html');
await rm('referral-scout.zip.pending', { force: true });

const files = {};
async function collect(dir, prefix = '') {
  const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      await collect(full, rel);
      continue;
    }
    files[rel] = new Uint8Array(await readFile(full));
  }
}
await collect('dist');
await writeFile('referral-scout.zip.pending', zipSync(files, { level: 9 }));

await access('referral-scout.zip.pending');
await rm('referral-scout.zip', { force: true });
await rename('referral-scout.zip.pending', 'referral-scout.zip');

await mkdir('release', { recursive: true });
const releasePath = `release/referral-scout-v${manifest.version}-chrome-edge.zip`;
await copyFile('referral-scout.zip', releasePath);

const zipBytes = await readFile('referral-scout.zip');
const zipEntries = Object.keys(unzipSync(zipBytes));
for (const required of [
  'manifest.json',
  'service-worker.js',
  'sidepanel.html',
  'workbench.html',
  'health.js',
  'apply.js',
  'icons/icon128.png',
]) {
  assert.ok(zipEntries.includes(required), `Archive missing required root entry ${required}`);
}
assert.ok(
  !zipEntries.some(e => e.endsWith('.map') || /(?:^|\/)(?:\.DS_Store|Thumbs\.db)$/i.test(e)),
  'Archive contains forbidden dev/OS files',
);
const zipStat = await stat('referral-scout.zip');
const sha256 = createHash('sha256').update(zipBytes).digest('hex');

console.log(`Created referral-scout.zip & ${releasePath} (v${manifest.version}, ${(zipStat.size / 1024).toFixed(1)} kB, sha256:${sha256})`);
