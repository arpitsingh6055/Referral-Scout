/*
 * How the seeker sounds in every drafted message.
 *
 * The drafts read badly for one root reason: they pasted the LinkedIn headline into a sentence, producing
 * "I'm PGDM '28 @ IMT Ghaziabad | Incoming Intern @ TBX (formerly The Boston Consulting Group) | Ex-Accenture".
 * A headline is a list of labels written for a profile page. When people say the same facts out loud they use a
 * short comma list after a lead-in: "Quick background: PGDM '28 at IMT Ghaziabad, incoming intern at TBX,
 * ex-Accenture." That shape survives almost any headline, so it is the only one the templates and prompts use.
 */

/** Segment separators people use in headlines. A bare "/" is left alone because "ML / AI" is one segment. */
const SEPARATOR = /\s*(?:\|{1,2}|·|•|\s\/\/\s)\s*/;

/** Segments that say nothing a recipient can use, or that the message's own ask already says. */
const NOISE = [
  /#/,
  /\bopen to\b/i,
  /\bactively\b/i,
  /\b(?:looking|seeking|searching)\b/i,
  /\btop voice\b/i,
  /\blinkedin\b/i,
  /\bhelping\b/i,
  /\bpassionate\b/i,
  /\bhiring\b/i,
  /\bverif/i,
];

/**
 * Words that are job titles or descriptors rather than names. A leading run of them reads lower-case in the middle
 * of a sentence ("software engineer at Google", "incoming intern at TBX"); names and acronyms keep their case.
 */
const COMMON_WORD = new Set(
  (
    'incoming former final year student intern interns pursuing aspiring currently graduate fresher associate analyst engineer ' +
    'manager consultant developer designer senior junior lead product software data business marketing research summer ' +
    'founder co-founder cofounder program project operations strategy head of scientist specialist executive officer chief ' +
    'technology growth sales finance financial management trainee apprentice full stack full-stack backend frontend machine ' +
    'learning and & team principal staff assistant member analytics'
  ).split(/\s+/),
);

function lowerLeadingRun(segment: string): string {
  const words = segment.split(' ');
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (/^Ex-/.test(w)) {
      words[i] = 'ex-' + w.slice(3);
      break;
    }
    // All-caps tokens are acronyms (PGDM, SDE, MBA) and end the run with their case intact.
    if (w.length > 1 && w === w.toUpperCase()) break;
    if (!COMMON_WORD.has(w.toLowerCase())) break;
    words[i] = w.toLowerCase();
  }
  return words.join(' ');
}

function speakable(segment: string): string {
  const s = segment
    .replace(/\s*@\s*/g, ' at ')
    // Long parentheticals ("(formerly The Boston Consulting Group)") are profile-page detail; short ones ("(BCG)") stay.
    .replace(/\s*\(([^)]*)\)/g, (_whole, inner: string) => (inner.trim().split(/\s+/).length <= 3 ? ` (${inner.trim()})` : ''))
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:.\-–—]+|[\s,;:.\-–—]+$/g, '')
    .trim();
  return lowerLeadingRun(s);
}

/**
 * The seeker in a few spoken words, from their headline: "PGDM '28 at IMT Ghaziabad, incoming intern at TBX,
 * ex-Accenture". Empty when the headline has nothing usable, and callers then leave the line out entirely rather
 * than writing a vague one.
 */
export function selfIntro(headline: string | undefined, maxWords = 16): string {
  const parts: string[] = [];
  let words = 0;
  for (const raw of (headline ?? '').split(SEPARATOR)) {
    const segment = raw.trim();
    if (!segment || NOISE.some(re => re.test(segment))) continue;
    const spoken = speakable(segment);
    const count = spoken.split(/\s+/).filter(Boolean).length;
    if (!count || count > 12) continue; // a long segment is a tagline, not a fact
    if (parts.length && words + count > maxWords) break;
    parts.push(spoken);
    words += count;
    if (parts.length === 3) break;
  }
  return parts.join(', ');
}

export const firstNameOf = (name: string): string => name.trim().split(/\s+/)[0] ?? '';

/** Phrases that mark a draft as written by a tool. Shared by the prompts and by the tests that guard the templates. */
export const TOOL_PHRASES = [
  'I hope this message finds you well',
  'hope you’re doing well',
  "hope you're doing well",
  'I came across your profile',
  'I’m reaching out',
  "I'm reaching out",
  'just following up',
  'Looking forward to hearing from you',
  'Thanks in advance',
  'Any help would be appreciated',
  'caught my eye',
  'thrilled',
  'excited to apply',
  'express my interest',
];
