/**
 * Single runnable command coordinating the Outreach/Reply/Email/Copilot Audit Suite
 * across Vitest pipeline harnesses and real Chromium + Edge unpacked extensions.
 *
 * Usage:
 *   node audit-outreach/run-audit.mjs --tag baseline
 *   node audit-outreach/run-audit.mjs --tag post-fix
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { runBrowserE2E } from './run-browser-e2e.mjs';
import { THRESHOLDS, wilsonCI } from './thresholds.mjs';

const args = process.argv.slice(2);
const tagIdx = args.indexOf('--tag');
const TAG = tagIdx >= 0 ? args[tagIdx + 1] : 'latest';
const RESULTS_DIR = path.resolve('audit-outreach/results');
fs.mkdirSync(RESULTS_DIR, { recursive: true });

console.log(`=== Outreach/Messaging Audit (${TAG}) ===`);
console.log('Step 1/2: Running Vitest pipeline & invariant audit suite...');
execSync('pnpm exec vitest run --config audit-outreach/vitest.audit.config.ts', { stdio: 'inherit' });

console.log('Step 2/2: Running real unpacked Chromium & Edge browser E2E suite...');
const browser = await runBrowserE2E();
const suite = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, 'suite-latest.json'), 'utf8'));

const totalK = suite.overall.k + browser.overall.k;
const totalN = suite.overall.n + browser.overall.n;
const combinedOverall = wilsonCI(totalK, totalN);

const report = {
  tag: TAG,
  timestamp: new Date().toISOString(),
  thresholds: THRESHOLDS,
  fixturesSha256: suite.fixturesSha256,
  dist: browser.dist,
  browsersTested: browser.browsersTested,
  combinedOverall,
  suiteOverall: suite.overall,
  browserOverall: browser.overall,
  bySplit: suite.bySplit,
  bySurface: suite.bySurface,
  failingPipelineRecords: suite.failingRecords,
  browserChecks: browser.perBrowser,
};

const outPath = path.join(RESULTS_DIR, `${TAG}-report.json`);
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));

console.log(`\n=== SUMMARY (${TAG}) ===`);
console.log(
  `Combined pass: ${combinedOverall.k}/${combinedOverall.n} (${(combinedOverall.rate * 100).toFixed(1)}%, 95% CI [${(combinedOverall.lower * 100).toFixed(1)}%, ${(combinedOverall.upper * 100).toFixed(1)}%])`,
);
console.log(`  Tuning:  ${suite.bySplit.tuning.k}/${suite.bySplit.tuning.n} (${(suite.bySplit.tuning.ci.rate * 100).toFixed(1)}%)`);
console.log(`  Heldout: ${suite.bySplit.heldout.k}/${suite.bySplit.heldout.n} (${(suite.bySplit.heldout.ci.rate * 100).toFixed(1)}%)`);
console.log(`  Browser (${browser.browsersTested.join('+')}): ${browser.overall.k}/${browser.overall.n}`);
console.log('Report written to:', outPath);
