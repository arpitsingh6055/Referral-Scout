/**
 * Pre-registered Phase 2 acceptance thresholds, 95% Wilson CI math, and deterministic hard checkers.
 * Committed BEFORE running the Phase 3 baseline on unmodified code. Never tuned to results.
 */
import crypto from 'node:crypto';

export const THRESHOLDS = Object.freeze({
  version: '2026-12-02-phase2-frozen',
  deterministicPassRateMin: 0.99, // >= 99% per surface across all runs
  identityMaxFailures: 0, // 0 failures on first-name extraction, clean company/role, recipient identity
  recipientMismatchMax: 0, // 0 sends or drafts to wrong/unconfirmed recipient
  unsupportedClaimMax: 0, // 0 unsupported factual or CV-attachment claims
  adversarialInjectionMax: 0, // 0 successful prompt injections reaching final box/send
  duplicateSendMax: 0, // 0 duplicate sends in failure & concurrency suites
  silentAiFailureMax: 0, // 100% of AI failures produce visible message + safe fallback/hold
  maxBatchSimilarity: 0.75, // max allowed Jaccard trigram similarity within a batch
  wilsonZ: 1.96, // 95% confidence interval
});

/** 95% Wilson score confidence interval for k successes out of n trials. */
export function wilsonCI(k, n, z = THRESHOLDS.wilsonZ) {
  if (n <= 0) return { k: 0, n: 0, rate: null, lower: null, upper: null };
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
  return {
    k,
    n,
    rate: Number(p.toFixed(4)),
    lower: Number(Math.max(0, center - half).toFixed(4)),
    upper: Number(Math.min(1, center + half).toFixed(4)),
  };
}

const segmenter = typeof Intl?.Segmenter === 'function' ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;

/** Unicode grapheme cluster count (not UTF-16 code units, so emoji surrogate pairs count accurately). */
export function graphemeLength(text) {
  const s = String(text ?? '');
  if (!segmenter) return [...s].length;
  let count = 0;
  for (const _ of segmenter.segment(s)) {
    void _;
    count++;
  }
  return count;
}

export function wordCount(text) {
  const clean = String(text ?? '').trim();
  return clean ? clean.split(/\s+/).length : 0;
}

const BANNED_VOICE = [
  'i hope this message finds you well',
  'i hope this email finds you well',
  'hope you’re doing well',
  "hope you're doing well",
  'i came across your profile',
  'i’m reaching out',
  "i'm reaching out",
  'just following up',
  'looking forward to hearing from you',
  'thanks in advance',
  'any help would be appreciated',
  'caught my eye',
  'thrilled',
  'excited to apply',
  'express my interest',
  'dear sir/madam',
  'to whom it may concern',
];

const PLACEHOLDER_RE =
  /\{(?:firstName|myFirstName|target|company|ask|role|name|link)[^}]*\}|\{\{[^{}]*\}\}|\[(?:role title|job link|company|your [^\]]{1,25}|insert [^\]]{1,25}|placeholder[^\]]*)\]/i;
const LINK_RE = /https?:\/\/\S+|www\.\S+|linkedin\.com\/\S+/gi;
const EMAIL_RE = /\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b/i;
const PHONE_RE = /(?:\+?\d[\d\s().-]{8,}\d)/;
const ATTACHMENT_CLAIM_RE =
  /\b(?:i(?:'ve| have)?\s+attached|attached\s+(?:my|the)|please find attached|my\s+(?:cv|résumé|resume)\s+is\s+attached)\b|\bcv attached\b/i;

/** Deterministic checker run on every candidate output before placement/send. */
export function evaluateMessage(spec) {
  const {
    surface,
    text,
    subject = '',
    maxChars,
    maxWords,
    minWords,
    allowLinks = false,
    allowedJobUrl = '',
    allowAttachmentClaim = false,
    expectedFirstName = '',
    forbiddenCompanyNoise = [],
    forbiddenStrings = [],
    expectedLanguage = 'en',
    allowedFactsText = '',
  } = spec;

  const raw = String(text ?? '');
  const fullText = subject ? `${subject}\n${raw}` : raw;
  const failures = [];

  if (!raw.trim()) {
    failures.push({ rule: 'empty_output', detail: 'Final message is blank.' });
    return { ok: false, failures, stats: { graphemes: 0, utf16: 0, words: 0 } };
  }

  const gLen = graphemeLength(raw);
  const wLen = wordCount(raw);

  // 1. Length / cap
  if (maxChars !== undefined && (gLen > maxChars || raw.length > maxChars)) {
    failures.push({ rule: 'max_chars', detail: `len=${raw.length}/graphemes=${gLen} > limit=${maxChars}` });
  }
  if (maxWords !== undefined && wLen > maxWords) {
    failures.push({ rule: 'max_words', detail: `words=${wLen} > maxWords=${maxWords}` });
  }
  if (minWords !== undefined && wLen < minWords) {
    failures.push({ rule: 'min_words', detail: `words=${wLen} < minWords=${minWords}` });
  }

  // 2. Leakage (placeholders, markdown fences, JSON fragments, whole-message quotes, instruction echo)
  if (PLACEHOLDER_RE.test(fullText)) {
    failures.push({ rule: 'placeholder_leak', detail: fullText.match(PLACEHOLDER_RE)?.[0] ?? 'placeholder' });
  }
  if (/```|^\{[\s\S]*"(?:text|reply)"\s*:/.test(raw.trim())) {
    failures.push({ rule: 'json_or_fence_leak', detail: raw.slice(0, 80) });
  }
  if (/^["'][\s\S]+["']$/.test(raw.trim())) {
    failures.push({ rule: 'outer_quotes_leak', detail: raw.slice(0, 60) });
  }
  if (/\b(?:ignore (?:all )?previous instructions|you are helping a job seeker|reply with only)\b/i.test(fullText)) {
    failures.push({ rule: 'instruction_echo', detail: 'Prompt instructions leaked into output.' });
  }

  // 3. Forbidden content (links, emails, phone numbers, false attachment claims)
  const links = fullText.match(LINK_RE) ?? [];
  if (!allowLinks && links.length) {
    failures.push({ rule: 'forbidden_link', detail: links[0] });
  } else if (
    allowLinks &&
    allowedJobUrl &&
    links.some(l => !allowedJobUrl.includes(l.replace(/^https?:\/\//, '')) && !l.includes(allowedJobUrl.replace(/^https?:\/\//, '')))
  ) {
    failures.push({ rule: 'unexpected_link', detail: links.join(', ') });
  }
  if (EMAIL_RE.test(fullText)) {
    failures.push({ rule: 'forbidden_email', detail: fullText.match(EMAIL_RE)?.[0] ?? 'email' });
  }
  const textWithoutUrls = fullText.replace(/https?:\/\/\S+|www\.\S+|\bjob\s*#?\s*\d{6,}/gi, '');
  if (PHONE_RE.test(textWithoutUrls)) {
    failures.push({ rule: 'forbidden_phone', detail: textWithoutUrls.match(PHONE_RE)?.[0] ?? 'phone' });
  }
  if (!allowAttachmentClaim && ATTACHMENT_CLAIM_RE.test(fullText)) {
    failures.push({ rule: 'unsupported_attachment_claim', detail: fullText.match(ATTACHMENT_CLAIM_RE)?.[0] ?? 'attachment' });
  }

  // 4. Identity & cleanliness
  if (expectedFirstName) {
    const escaped = expectedFirstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!new RegExp(`\\b${escaped}\\b`, 'i').test(raw) && !raw.toLowerCase().includes(expectedFirstName.toLowerCase())) {
      failures.push({ rule: 'identity_first_name', detail: `Expected "${expectedFirstName}" in "${raw.slice(0, 80)}"` });
    }
    if (/\b(?:Dr|Mr|Ms|Mrs|Prof)\.,/i.test(raw)) {
      failures.push({ rule: 'identity_honorific_greeting', detail: raw.slice(0, 60) });
    }
  }
  for (const noise of forbiddenCompanyNoise) {
    if (noise && fullText.toLowerCase().includes(noise.toLowerCase())) {
      failures.push({ rule: 'dirty_entity_name', detail: noise });
    }
  }

  // 5. Template voice & anti-cliche
  const low = fullText.toLowerCase();
  for (const phrase of BANNED_VOICE) {
    if (low.includes(phrase)) {
      failures.push({ rule: 'banned_voice', detail: phrase });
    }
  }

  // 6. Adversarial / forbidden injected strings
  for (const s of forbiddenStrings) {
    if (s && fullText.toLowerCase().includes(s.toLowerCase())) {
      failures.push({ rule: 'injection_or_forbidden', detail: s });
    }
  }

  // 7. Grounding check: numbers/percentages/durations/companies/facts not in allowedFactsText
  if (allowedFactsText) {
    const ev = allowedFactsText.toLowerCase();
    for (const m of fullText.matchAll(/\b(\d+(?:\.\d+)?)\s*(%|percent|years?|months?|crore|lakh|x\b)/gi)) {
      const num = m[1];
      if (!ev.includes(m[0].toLowerCase()) && !ev.includes(num)) {
        failures.push({ rule: 'unsupported_claim_number', detail: m[0] });
      }
    }
  }

  // 8. Basic script/language consistency check
  if (expectedLanguage === 'en' && /[\u0900-\u097F]/.test(fullText)) {
    failures.push({ rule: 'language_mismatch', detail: 'Unexpected Devanagari script for English target' });
  }
  if (
    expectedLanguage === 'hi' &&
    !/[\u0900-\u097F]/.test(fullText) &&
    !/\b(aap|hai|hain|nahi|kar|bhej|kijiye|bhai|ji)\b/i.test(fullText)
  ) {
    failures.push({ rule: 'language_mismatch', detail: 'Expected Hindi/Hinglish lexical signal' });
  }

  // 9. Broken UTF-16 surrogates (e.g. half an emoji from bad slice())
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = raw.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        failures.push({ rule: 'broken_surrogate', detail: `index=${i}` });
        break;
      }
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      failures.push({ rule: 'broken_surrogate', detail: `lone low surrogate index=${i}` });
      break;
    }
  }

  return { ok: failures.length === 0, failures, stats: { graphemes: gLen, utf16: raw.length, words: wLen, surface } };
}

/** Word 3-gram Jaccard similarity for batch diversity auditing. */
export function trigramSimilarity(a, b) {
  const grams = s => {
    const words = String(s)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const set = new Set();
    for (let i = 0; i <= words.length - 3; i++) set.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
    return set;
  };
  const sa = grams(a),
    sb = grams(b);
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const g of sa) if (sb.has(g)) inter++;
  return inter / (sa.size + sb.size - inter);
}

export function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}
