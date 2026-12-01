/**
 * Length limits, measured rather than hoped for.
 *
 * A form states its limit in three different places and only one of them is machine-readable. `maxlength` is an
 * attribute; "0/400" is a counter rendered beside the box; "in a maximum of 250 words" is a sentence in the label.
 * The third kind was invisible to the extension, and nothing anywhere counted a word, so a 400-word answer to a
 * 250-word question was filled in and reported as done.
 *
 * Everything here is pure, so the counting a real application depends on is tested without a page.
 */

export interface LengthLimits {
  maxChars?: number;
  minChars?: number;
  maxWords?: number;
  minWords?: number;
}

/** Words as a person or a form would count them: runs of non-space, with stray punctuation not counting alone. */
export function countWords(text: string): number {
  return (text ?? '')
    .trim()
    .split(/\s+/)
    .filter(word => /[\p{L}\p{N}]/u.test(word)).length;
}

/** Characters as `maxlength` counts them: everything, spaces included. */
export const countChars = (text: string): number => (text ?? '').length;

const MAX_WORDS =
  /\b(?:max(?:imum)?|up\s*to|no\s*more\s*than|not\s*more\s*than|within|limit(?:ed)?\s*to|at\s*most|under|below)\b[^.\n]{0,24}?(\d{1,5})\s*(?:-|–|to)?\s*\d{0,5}\s*words?\b/i;
const MIN_WORDS = /\b(?:min(?:imum)?|at\s*least|no\s*fewer\s*than|not\s*less\s*than|more\s*than)\b[^.\n]{0,24}?(\d{1,5})\s*words?\b/i;
/** "250 words or fewer", "250 word limit", "(250 words)". */
const MAX_WORDS_TRAILING = /\b(\d{1,5})\s*words?\s*(?:or\s*(?:fewer|less)|limit|max(?:imum)?)\b/i;
const BARE_WORDS = /\(\s*(\d{2,5})\s*words?\s*\)|\b(\d{2,5})\s*words?\b/i;
/** A range: "200-250 words", "write 200 to 250 words". */
const WORD_RANGE = /\b(\d{1,5})\s*(?:-|–|to)\s*(\d{1,5})\s*words?\b/i;

const MAX_CHARS = /\b(?:max(?:imum)?|up\s*to|no\s*more\s*than|within|limit(?:ed)?\s*to|at\s*most)\b[^.\n]{0,24}?(\d{1,6})\s*characters?\b/i;
const MIN_CHARS = /\b(?:min(?:imum)?|at\s*least|no\s*fewer\s*than)\b[^.\n]{0,24}?(\d{1,6})\s*characters?\b/i;
const CHAR_RANGE = /\b(\d{1,6})\s*(?:-|–|to)\s*(\d{1,6})\s*characters?\b/i;
/** A live counter the site renders beside the box: "0/400". Not a page/step/word count ("1/4 pages", "0 / 150 words"). */
const COUNTER = /\b\d{1,6}\s*\/\s*(\d{2,6})\b(?!\s*(?:pages?|steps?|questions?|words?))/i;

const num = (value: string | undefined): number | undefined => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n < 1_000_000 ? n : undefined;
};

/**
 * Every limit a piece of visible text states. Ranges set both ends. A bare "(250 words)" is read as a maximum,
 * which is what a form means by it; a stated minimum always wins over that reading.
 */
export function limitsFromText(text: string): LengthLimits {
  const out: LengthLimits = {};
  const source = (text ?? '').replace(/\s+/g, ' ');
  if (!source) return out;

  const wordRange = WORD_RANGE.exec(source);
  if (wordRange) {
    const low = num(wordRange[1]);
    const high = num(wordRange[2]);
    if (low !== undefined && high !== undefined && high >= low) {
      out.minWords = low;
      out.maxWords = high;
    }
  }
  const maxWords = num(MAX_WORDS.exec(source)?.[1]) ?? num(MAX_WORDS_TRAILING.exec(source)?.[1]);
  if (maxWords !== undefined) out.maxWords = maxWords;
  const minWords = num(MIN_WORDS.exec(source)?.[1]);
  if (minWords !== undefined) out.minWords = minWords;
  if (out.maxWords === undefined && out.minWords === undefined) {
    const bare = BARE_WORDS.exec(source);
    const only = num(bare?.[1]) ?? num(bare?.[2]);
    if (only !== undefined) out.maxWords = only;
  }

  const charRange = CHAR_RANGE.exec(source);
  if (charRange) {
    const low = num(charRange[1]);
    const high = num(charRange[2]);
    if (low !== undefined && high !== undefined && high >= low) {
      out.minChars = low;
      out.maxChars = high;
    }
  }
  const maxChars = num(MAX_CHARS.exec(source)?.[1]) ?? num(COUNTER.exec(source)?.[1]);
  if (maxChars !== undefined) out.maxChars = maxChars;
  const minChars = num(MIN_CHARS.exec(source)?.[1]);
  if (minChars !== undefined) out.minChars = minChars;

  // A word limit and a character limit that disagree wildly (a "250 words" note beside a maxlength of 300) means the
  // character cap is the real one and the word note is advice; both are kept, and the validator honours whichever
  // binds first.
  return out;
}

export type LimitRule = 'max_words' | 'min_words' | 'max_chars' | 'min_chars';
export interface LimitViolation {
  rule: LimitRule;
  measured: number;
  allowed: number;
}

/** Every limit this text breaks, measured. Empty when it fits. */
export function limitViolations(text: string, limits: LengthLimits): LimitViolation[] {
  const out: LimitViolation[] = [];
  const words = countWords(text);
  const chars = countChars(text);
  if (limits.maxWords !== undefined && words > limits.maxWords) out.push({ rule: 'max_words', measured: words, allowed: limits.maxWords });
  if (limits.minWords !== undefined && words < limits.minWords) out.push({ rule: 'min_words', measured: words, allowed: limits.minWords });
  if (limits.maxChars !== undefined && chars > limits.maxChars) out.push({ rule: 'max_chars', measured: chars, allowed: limits.maxChars });
  if (limits.minChars !== undefined && chars < limits.minChars) out.push({ rule: 'min_chars', measured: chars, allowed: limits.minChars });
  return out;
}

/** The band an answer should land in: 80% to 100% of a maximum, so a small reformat cannot push it over. */
export function targetBand(limits: LengthLimits): { unit: 'words' | 'characters'; low: number; high: number } | undefined {
  if (limits.maxWords !== undefined)
    return { unit: 'words', low: Math.max(limits.minWords ?? 0, Math.floor(limits.maxWords * 0.8)), high: limits.maxWords };
  if (limits.maxChars !== undefined)
    return { unit: 'characters', low: Math.max(limits.minChars ?? 0, Math.floor(limits.maxChars * 0.8)), high: limits.maxChars };
  return undefined;
}

/** Cuts text to a word budget at a sentence end where possible, never mid-word. Last resort only. */
export function trimToWords(text: string, maxWords: number): string {
  const words = text.trim().split(/\s+/);
  if (countWords(text) <= maxWords) return text;
  const kept = words.slice(0, maxWords).join(' ');
  const sentence = Math.max(kept.lastIndexOf('. '), kept.lastIndexOf('! '), kept.lastIndexOf('? '));
  if (sentence > kept.length * 0.5) return kept.slice(0, sentence + 1).trim();
  return kept.replace(/[,;:\s]+$/, '');
}

/** One line for the person: what the limit is and where the answer stands against it. */
export function limitLine(text: string, limits: LengthLimits): string {
  if (limits.maxWords !== undefined) return `${countWords(text)} of ${limits.maxWords} words`;
  if (limits.maxChars !== undefined) return `${countChars(text)} of ${limits.maxChars} characters`;
  if (limits.minWords !== undefined) return `${countWords(text)} words (at least ${limits.minWords})`;
  if (limits.minChars !== undefined) return `${countChars(text)} characters (at least ${limits.minChars})`;
  return '';
}
