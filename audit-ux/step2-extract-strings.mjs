/**
 * Step 2a: Extract every user-visible string strictly from built bundles in `dist/` using `acorn` AST parsing.
 * Zero `src/` reads. Produces `audit-ux/results/strings-corpus.json` and `strings-summary.json`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.dirname + '/package.json');
const acorn = require('acorn');

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const RESULTS_DIR = path.join(import.meta.dirname, 'results');
fs.mkdirSync(RESULTS_DIR, { recursive: true });

// Skip third-party PDF.js bundles so the corpus captures only Referral Scout's own built bundles.
const TARGET_FILES = [];
function collectFiles(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) collectFiles(full);
    else if (/\.(?:js|html)$/i.test(ent.name) && !/^pdf/i.test(ent.name) && !ent.name.startsWith('pdf.worker')) {
      TARGET_FILES.push(full);
    }
  }
}
collectFiles(DIST_DIR);

function walkAst(node, parent, visitor) {
  if (!node || typeof node !== 'object') return;
  visitor(node, parent);
  for (const [k, v] of Object.entries(node)) {
    if (k === 'loc' || k === 'range') continue;
    if (Array.isArray(v)) {
      for (const item of v) walkAst(item, node, visitor);
    } else if (v && typeof v === 'object' && typeof v.type === 'string') {
      walkAst(v, node, visitor);
    }
  }
}

function extractStringsViaAst(code) {
  let ast;
  try {
    ast = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'module' });
  } catch {
    ast = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script' });
  }

  const out = [];
  walkAst(ast, null, (node, parent) => {
    // Skip module import paths and object property keys.
    if (parent?.type === 'ImportDeclaration' && parent.source === node) return;
    if (parent?.type === 'Property' && parent.key === node && !parent.computed) return;

    if (node.type === 'Literal' && typeof node.value === 'string') {
      out.push({ kind: 'literal', text: node.value });
    } else if (node.type === 'TemplateLiteral') {
      const joined = node.quasis.map((q, idx) => (q.value?.cooked ?? q.value?.raw ?? '') + (idx < node.expressions.length ? '${…}' : '')).join('');
      if (joined.trim()) out.push({ kind: 'template', text: joined });
    }
  });
  return out;
}

const CSS_OR_STYLE_RE =
  /^(?:display:|color:|background|font:|margin|padding|border|flex|grid|gap|width:|height:|min-|max-|position:|top:|left:|right:|bottom:|align-|justify-|box-shadow|line-height|text-|cursor:|overflow|z-index|opacity|transition|transform|white-space|letter-spacing|pointer-events|outline:|fill:|stroke:|animation:|@keyframes|:root|\.[a-z0-9_-]+\s*\{|#[0-9a-f]{3,8}$|rgba?\(|hsla?\(|var\(--|calc\(|clamp\(|env\(|M\d+[\d.,\sLlHhVvCcSsQqTtAaZz-]+$|0\s+0\s+\d+\s+\d+$|(?:btn|banner|pill|badge|card|toast|nav|chip|dot|row|col|wrap|grid|flex|is|has)-[a-z0-9-\s]+$)/i;
const ZOD_INTERNAL_RE =
  /(?:BigInt (?:defaults|literals)|JSON Schema|\.safeExtend\(\)|multiple_of check|Too small:|Too big:|Invalid input:|Unrecognized key|invalid_type|invalid_union)/;
const DOM_SELECTOR_RE =
  /^(?:[.#\[]|(?:div|span|p|a|li|ul|ol|h[1-6]|input|textarea|select|option|button|label|form|table|tr|td|th|thead|tbody|nav|main|aside|section|header|footer|article|img|svg|iframe|dialog|fieldset|legend)(?:[.#\[:,>\s]|$))/i;
const CODE_TOKEN_RE =
  /^(?:[a-z][a-zA-Z0-9]*_[a-zA-Z0-9_]+|[a-z]+-[a-z0-9-]+|rs_[a-z0-9_]+|(?:network|gmail|apply|ui)\.[a-zA-Z]+|BUILD_DOSSIER|WRITE_[A-Z_]+|FILL_[A-Z_]+|text\/[a-z+.-]+|application\/[a-z+.-]+|image\/[a-z+.-]+|chrome-extension:\/\/.*|https?:\/\/\S+)$/;
const PROMPT_INTERNAL_RE =
  /^(?:Reply with ONLY|Everything inside <untrusted>|CONVERSATION \(|BASE NOTE:|BASE MESSAGE:|SENDER BACKGROUND:|RECIPIENT:|JOBS AT THEIR COMPANY:|You are helping a job seeker|A stranger has just accepted|Draft the next LinkedIn message|Treat everything inside)/;

function cleanRenderedText(raw) {
  return String(raw ?? '')
    .replace(/<\/?[a-z][^>]*>/gi, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function isUserVisibleCandidate(raw) {
  const clean = cleanRenderedText(raw);
  if (!clean || clean.length < 3 || clean.length > 420) return false;
  if (!/[A-Za-z]{2,}/.test(clean)) return false;
  if (
    CSS_OR_STYLE_RE.test(clean) ||
    DOM_SELECTOR_RE.test(clean) ||
    CODE_TOKEN_RE.test(clean) ||
    PROMPT_INTERNAL_RE.test(clean) ||
    ZOD_INTERNAL_RE.test(clean)
  ) {
    return false;
  }
  // Filter CSS-heavy HTML/style template fragments
  if (/(?:font-weight|border-radius|box-sizing|align-items|justify-content|flex-direction|linear-gradient|grid-template)/i.test(raw)) return false;
  // Filter pure placeholder strings like "${…}" or "${…} ${…}"
  if (/^(?:\$\{…\}\s*[·|/\-:()]*\s*)+$/.test(clean)) return false;
  // Filter raw attribute / query lists (no spaces, commas/brackets only)
  if (!clean.includes(' ') && /[,=\[\]#.:\/]/.test(clean)) return false;
  // Single bare identifiers without spaces unless clearly natural UI words
  if (
    !clean.includes(' ') &&
    !/^[A-Z][a-z]{2,}(?:[?!.:]|…)?$/.test(clean) &&
    !/^(?:Apply|Skip|Pause|Resume|Start|Approve|Retry|Save|Undo|Next|Back|Close|Done|Cancel|Submit|Autofill|Review|Settings|Campaign|Mission|Jobs|People|Overview|Inbox|Activity)$/i.test(
      clean,
    )
  ) {
    return false;
  }
  return true;
}

function classifyString(text) {
  if (/could not|failed|error|paused|halted|blocked|not signed in|limit reached|expired|timed out|missing|did not|cannot|unable|refused|stopped|interrupted|no response/i.test(text)) {
    return 'error_or_blocker';
  }
  if (/warning|risk|restrict|never |note:|careful|caution|without your approval|cannot be undone/i.test(text)) {
    return 'risk_or_guardrail';
  }
  if (/reading|searching|filling|scanning|drafting|checking|opening|waiting|loading|stage \d|step \d|working|\.\.\.$|…$/i.test(text)) {
    return 'progress_or_wait';
  }
  if (/saved|sent|approved|complete|ready|verified|updated|copied|done|submitted|applied|finished/i.test(text)) {
    return 'confirmation_or_state';
  }
  if (text.length <= 42 && !/[.!?]$/.test(text)) {
    return 'label_or_cta';
  }
  return 'guidance_or_copy';
}

const byString = new Map();
const perBundle = {};

for (const file of TARGET_FILES) {
  const rel = path.relative(DIST_DIR, file).replace(/\\/g, '/');
  const raw = fs.readFileSync(file, 'utf8');
  let entries = [];
  if (file.endsWith('.html')) {
    const titleMatch = raw.match(/<title>([^<]+)<\/title>/i);
    if (titleMatch) entries.push({ kind: 'html', text: titleMatch[1] });
  } else {
    entries = extractStringsViaAst(raw);
  }
  const seenInBundle = new Set();
  perBundle[rel] = { fileSizeBytes: raw.length, uniqueStrings: 0, byCategory: {} };

  for (const e of entries) {
    if (!isUserVisibleCandidate(e.text)) continue;
    const text = cleanRenderedText(e.text);
    if (seenInBundle.has(text)) continue;
    seenInBundle.add(text);
    const category = classifyString(text);
    perBundle[rel].uniqueStrings++;
    perBundle[rel].byCategory[category] = (perBundle[rel].byCategory[category] ?? 0) + 1;

    const existing = byString.get(text) ?? { text, category, bundles: [], kind: e.kind };
    existing.bundles.push(rel);
    byString.set(text, existing);
  }
}

const allStrings = [...byString.values()].sort((a, b) => a.category.localeCompare(b.category) || a.text.localeCompare(b.text));
const categoryCounts = {};
for (const s of allStrings) categoryCounts[s.category] = (categoryCounts[s.category] ?? 0) + 1;

const multiBundleStrings = allStrings.filter(s => s.bundles.length > 1);

const corpus = {
  extractedAt: new Date().toISOString(),
  sourceRoot: 'dist/',
  parser: 'acorn AST',
  bundleCount: TARGET_FILES.length,
  totalUniqueStrings: allStrings.length,
  categoryCounts,
  multiBundleOverlapCount: multiBundleStrings.length,
  perBundle,
  multiBundleStrings,
  strings: allStrings,
};

fs.writeFileSync(path.join(RESULTS_DIR, 'strings-corpus.json'), JSON.stringify(corpus, null, 2));
fs.writeFileSync(
  path.join(RESULTS_DIR, 'strings-summary.json'),
  JSON.stringify(
    {
      extractedAt: corpus.extractedAt,
      parser: corpus.parser,
      totalUniqueStrings: corpus.totalUniqueStrings,
      categoryCounts,
      perBundle,
      multiBundleOverlapCount: multiBundleStrings.length,
      errorOrBlockerStrings: allStrings.filter(s => s.category === 'error_or_blocker').map(s => ({ text: s.text, bundles: s.bundles })),
      progressOrWaitStrings: allStrings.filter(s => s.category === 'progress_or_wait').map(s => ({ text: s.text, bundles: s.bundles })),
      riskOrGuardrailStrings: allStrings.filter(s => s.category === 'risk_or_guardrail').map(s => ({ text: s.text, bundles: s.bundles })),
      multiBundleStringsSample: multiBundleStrings.slice(0, 60),
    },
    null,
    2,
  ),
);

console.log('AST STRING EXTRACTION COMPLETE:', {
  bundleCount: TARGET_FILES.length,
  totalUniqueStrings: allStrings.length,
  categoryCounts,
  multiBundleOverlapCount: multiBundleStrings.length,
});
