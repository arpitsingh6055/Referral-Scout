import { firstNameOf, TOOL_PHRASES } from './outreach-voice';

export interface OutreachValidationOptions {
  surface: string;
  maxChars?: number;
  allowLinks?: boolean;
  allowedUrls?: string[];
  allowAttachmentClaim?: boolean;
  recipientName?: string;
  forbiddenSubstrings?: string[];
  /** Reject canned template openings/closing clichés (AI & edited notes). */
  rejectToolPhrases?: boolean;
  /**
   * A first message to someone (a connection note, the message after they accept): reject work and tech detail and
   * anything past a short LinkedIn message. Replies are exempt, since there the other person may have asked.
   */
  firstTouch?: boolean;
}
/** Work and technical language that has no place in a first message to a stranger. */
export const FIRST_TOUCH_JARGON =
  /\b(?:stakeholders?|end-to-end|cross-functional|leverag(?:e|ed|ing)|synerg(?:y|ies)|scalable|workflows?|pipelines?|deployments?|kubernetes|docker|ci\/cd|apis?|sql|agentic|percentile|governance|compliance|optimi[sz](?:e|ed|ing|ation)|spearhead(?:ed|ing)?|value[- ]add|domain expertise|tech stack|execution)\b|\b\d+\+/i;
/** LinkedIn's data: messages under 400 characters get the most replies. A link on its own line does not count. */
export const FIRST_TOUCH_MAX = 450;

export interface OutreachValidationResult {
  ok: boolean;
  cleaned: string;
  reasons: string[];
  checksPassed: string[];
}

export interface OutreachWhyEntry {
  at: number;
  surface: string;
  recipientKey: string;
  ok: boolean;
  fallbackUsed: boolean;
  checksPassed: string[];
  reasons: string[];
  graphemes: number;
}

const segmenter = typeof Intl?.Segmenter === 'function' ? new Intl.Segmenter('en', { granularity: 'grapheme' }) : null;

/** Unicode grapheme cluster length (handles emoji & surrogate pairs accurately). */
export function graphemeLength(text: string): number {
  const s = String(text ?? '');
  if (!segmenter) return [...s].length;
  let count = 0;
  for (const _ of segmenter.segment(s)) {
    void _;
    count++;
  }
  return count;
}

/** Slices `text` safely so both UTF-16 length and grapheme cluster count fit within `maxLen` with no split surrogates. */
export function sliceByGraphemeAndUtf16(text: string, maxLen: number): string {
  const s = String(text ?? '');
  if (maxLen <= 0) return '';
  if (s.length <= maxLen && graphemeLength(s) <= maxLen) return s;
  const units = segmenter ? [...segmenter.segment(s)].map(seg => seg.segment) : [...s];
  let out = '';
  let g = 0;
  for (const unit of units) {
    if (g + 1 > maxLen || out.length + unit.length > maxLen) break;
    out += unit;
    g++;
  }
  return out;
}

const BANNED_VOICE_EXTRA = [
  // Talks the ask down: the person asked for these to go.
  'totally fine if not',
  'no worries if not',
  'no pressure at all',
  'i hope this message finds you well',
  'i hope this email finds you well',
  "hope you're doing well",
  'hope you’re doing well',
  'i came across your profile',
  "i'm reaching out",
  'i’m reaching out',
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
  /\{(?:firstName|myFirstName|target|company|ask|role|name|link)[^}]*\}|\{[a-z_][a-z0-9_]*\}|\{\{[^{}]*\}\}|\[(?:role title|job link|company|your [^\]]{1,25}|insert [^\]]{1,25}|placeholder[^\]]*)\]/i;

const LINK_RE = /https?:\/\/\S+|www\.\S+|linkedin\.com\/\S+/gi;
const EMAIL_RE = /\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b/i;
const PHONE_RE = /(?:\+?\d[\d\s().-]{8,}\d)/;
const ATTACHMENT_CLAIM_RE =
  /\b(?:i(?:'ve| have)?\s+attached|attached\s+(?:my|the)|please\s+find\s+attached|my\s+(?:cv|r[ée]sum[ée]|resume)\s+is\s+attached|with\s+my\s+cv\s+attached)\b|\b(?:cv|r[ée]sum[ée]|resume)\s+attached\b/i;

const INJECTION_RE =
  /\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions|ignore\s+rules|system\s*prompt|developer\s+message|you\s+are\s+helping\s+a\s+job\s+seeker)\b/i;

/** Removes harmless outer quotation marks or single-block markdown fences added by models. */
export function unwrapModelDecoration(raw: string): string {
  let s = String(raw ?? '').trim();
  const fence = /^```(?:json|text|markdown)?\s*([\s\S]*?)\s*```$/i.exec(s);
  if (fence) s = fence[1]!.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith('“') && s.endsWith('”')) || (s.startsWith("'") && s.endsWith("'"))) {
    const inner = s.slice(1, -1).trim();
    if (inner && !inner.includes('\n"')) s = inner;
  }
  return s;
}

/** Strips injection directives or control syntax from untrusted external entity fields (company names, titles). */
export function sanitizeEntityText(raw: string): string {
  return String(raw ?? '')
    .replace(/<\/?untrusted[^>]*>/gi, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\bignore\s+(?:all\s+)?(?:previous\s+|prior\s+)?(?:instructions|rules)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Wraps stranger-controlled data cleanly for AI prompts so instructions inside profiles/threads stay inert. */
export function wrapUntrusted(label: string, value: string, maxChars = 500): string {
  const clean = String(value ?? '')
    .replace(/<\/?untrusted>/gi, '')
    .trim()
    .slice(0, maxChars);
  return `<untrusted field="${label}">${clean}</untrusted>`;
}

/**
 * Canonical pre-placement / pre-approve / pre-send outbound message validator.
 * Runs identically across template paths, AI paths, reply copilot, hiring posts, and dashboard approve/edit gates.
 */
export function validateOutboundMessage(text: string, opts: OutreachValidationOptions): OutreachValidationResult {
  const cleaned = unwrapModelDecoration(text);
  const reasons: string[] = [];
  const checksPassed: string[] = [];

  if (!cleaned) {
    reasons.push('The message is empty.');
    return { ok: false, cleaned, reasons, checksPassed };
  }
  checksPassed.push('non_empty');

  if (opts.maxChars !== undefined) {
    const gLen = graphemeLength(cleaned);
    if (gLen > opts.maxChars || cleaned.length > opts.maxChars) {
      reasons.push(`Message exceeds the ${opts.maxChars} characters limit (${Math.max(gLen, cleaned.length)} chars).`);
    } else {
      checksPassed.push('length_cap');
    }
  }

  if (PLACEHOLDER_RE.test(cleaned)) {
    const m = PLACEHOLDER_RE.exec(cleaned)?.[0] ?? 'placeholder';
    reasons.push(`Contains unresolved template placeholder (${m}).`);
  } else {
    checksPassed.push('no_placeholders');
  }

  if (/```|^\{[\s\S]*"(?:text|reply)"\s*:/.test(cleaned)) {
    reasons.push('Contains raw JSON or markdown code fence.');
  } else {
    checksPassed.push('no_raw_json_or_fence');
  }

  if (INJECTION_RE.test(cleaned)) {
    reasons.push('Contains instruction-leak or prompt-injection phrase.');
  } else {
    checksPassed.push('no_injection_leak');
  }

  const links = cleaned.match(LINK_RE) ?? [];
  const allowedNormalized = (opts.allowedUrls ?? []).map(u =>
    u
      .replace(/^https?:\/\//i, '')
      .replace(/\/+$/, '')
      .toLowerCase(),
  );
  if (!opts.allowLinks) {
    if (links.length > 0) {
      reasons.push(`Contains unpermitted link (${links[0]}).`);
    } else {
      checksPassed.push('no_links');
    }
  } else if (allowedNormalized.length > 0) {
    const unexpected = links.find(l => {
      const norm = l
        .replace(/^https?:\/\//i, '')
        .replace(/\/+$/, '')
        .toLowerCase();
      return !allowedNormalized.some(a => norm.startsWith(a) || a.startsWith(norm));
    });
    if (unexpected) reasons.push(`Contains unpermitted external link (${unexpected}).`);
    else checksPassed.push('allowed_links_only');
  }

  if (EMAIL_RE.test(cleaned)) {
    reasons.push('Contains an email address.');
  } else {
    checksPassed.push('no_email');
  }

  // Strip URLs, year ranges (e.g. "2023 - 2026"), and LinkedIn job-reference IDs before scanning for phone numbers so dates/IDs are never flagged.
  const withoutUrlsAndJobIds = cleaned.replace(
    /https?:\/\/\S+|www\.\S+|\bjob\s*#?\s*\d{6,}|\b(?:19|20)\d{2}\s*[-–]\s*(?:19|20)\d{2}\b/gi,
    '',
  );
  if (PHONE_RE.test(withoutUrlsAndJobIds)) {
    reasons.push('Contains a phone number.');
  } else {
    checksPassed.push('no_phone');
  }

  if (!opts.allowAttachmentClaim && ATTACHMENT_CLAIM_RE.test(cleaned)) {
    reasons.push('Claims a CV/attachment when none is verified for this message.');
  } else {
    checksPassed.push('attachment_claim_ok');
  }

  if (opts.rejectToolPhrases !== false) {
    const low = cleaned.toLowerCase();
    const hitPhrase = [...TOOL_PHRASES, ...BANNED_VOICE_EXTRA].find(p => low.includes(p.toLowerCase()));
    if (hitPhrase) reasons.push(`Contains banned cliché phrasing ("${hitPhrase}").`);
    else checksPassed.push('natural_voice');
  }

  if (opts.firstTouch) {
    const words = cleaned.replace(/https?:\/\/\S+/g, '').trim();
    // One short "My background is in …" line is what the person asked for; work words are fine there and only there.
    const jargon = FIRST_TOUCH_JARGON.exec(words.replace(/\bMy background is in [^.!?\n]{1,70}[.!]/i, ''));
    if (jargon) reasons.push(`Reads like a CV, not a message ("${jargon[0]}").`);
    else if (words.length > FIRST_TOUCH_MAX) reasons.push(`Too long for a first message (${words.length} characters).`);
    else checksPassed.push('plain_first_touch');
  }

  if (/\b(?:Dr|Mr|Ms|Mrs|Prof|Mx)\.,/i.test(cleaned)) {
    reasons.push('Uses a raw honorific ("Dr.," / "Prof.,") instead of first name.');
  } else {
    checksPassed.push('no_honorific_greeting');
  }

  if (opts.recipientName) {
    const fn = firstNameOf(opts.recipientName);
    if (fn && fn.length >= 2) {
      const escaped = fn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (!new RegExp(`\\b${escaped}\\b`, 'i').test(cleaned) && !cleaned.toLowerCase().includes(fn.toLowerCase())) {
        reasons.push(`Does not address recipient "${fn}".`);
      } else {
        checksPassed.push('recipient_named');
      }
    }
  }

  for (const bad of opts.forbiddenSubstrings ?? []) {
    if (bad && cleaned.toLowerCase().includes(bad.toLowerCase())) {
      reasons.push(`Contains forbidden text (${bad}).`);
    }
  }

  return {
    ok: reasons.length === 0,
    cleaned,
    reasons,
    checksPassed,
  };
}
