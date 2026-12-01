/*
 * Hiring posts in the LinkedIn feed.
 *
 * A large share of early-career hiring never reaches a job board: a founder or manager writes "we're hiring a
 * marketing intern, DM me" in the feed, and the whole application is a direct message. This module turns that
 * unstructured post into something the rest of Referral Scout can treat like any other opportunity.
 *
 * Everything here is pure text work, deliberately. The DOM side of the feed is hostile to parsing — LinkedIn's
 * 2026 markup has fully hashed class names and UUID `componentkey` values, so there is nothing stable to anchor
 * field extraction to. Keeping the parser pure also means the hard part is unit-testable without a browser.
 *
 * Precision over recall is the rule. A false positive puts a pill on an ordinary post and makes the extension
 * feel spammy on someone's own feed; a false negative just means the person captures it by hand.
 */
import { hiringPostComment, hiringPostEmailSubject } from '../shared/hiring-outreach';

/** How the post tells candidates to apply. */
export type ApplyChannel = 'dm' | 'email' | 'link' | 'comment' | 'unknown';

export interface HiringPost {
  /** The role as advertised, cleaned of emoji and decoration. Empty when the post never names one. */
  role: string;
  company: string;
  duration: string;
  stipend: string;
  location: string;
  channel: ApplyChannel;
  /** Concise scannable label describing how to act (e.g. "DM with CV", "Email CV", "Referral Link"). */
  applyMethodLabel: string;
  /** Present when the post asks for an email application. */
  email: string;
  /** Present when the post points at a form or careers page. */
  applyUrl: string;
  /** Critical candidate eligibility caveat or author rule (e.g. "Do not send a referral request if already applied"). */
  warning: string;
  /** Short lines worth quoting back in the pitch, most specific first. */
  highlights: string[];
  /** 0–1. How confident the detector is that this is a hiring post at all. */
  confidence: number;
}

/* ------------------------------- detection ------------------------------- */

const ROLE_NOUN =
  '(?:intern(?:ship)?s?|engineer|developer|designer|manager|analyst|associate|executive|lead|consultant|marketer|writer|specialist|coordinator|architect|scientist|strategist|recruiter|accountant|trainee|fellow)';

/** Any one of these is strong enough on its own. Each is a phrase people write when they are actually hiring. */
const HIRING_SIGNALS: RegExp[] = [
  /\b(?:we|i)\s*(?:'|’)?\s*(?:re|am|are)\s+hiring\b/i,
  /\bnow hiring\b/i,
  /\bhiring\s+(?:for\b|an?\b|\d|multiple\b)/i,
  /\b(?:role|position|vacancy|opening|job)s?\s*:/i,
  /\b(?:we|i)\s+(?:are|am)?\s*(?:looking|searching)\s+for\s+(?:an?\s+|\d+\s+|some\s+)?[\w\s/&-]{0,40}\b/i,
  /\bapplications?\s+(?:are\s+)?open\b/i,
  /\bjoin\s+(?:our|my|the)\s+team\b/i,
  /\b(?:openings?|vacanc(?:y|ies))\s+(?:at|for|in)\b/i,
  /\bwe\s+have\s+an?\s+opening\b/i,
  /\b(?:happy|glad|open)\s+to\s+(?:review|refer)\b[^.!?\n]{0,40}\b(?:profiles?|resumes?|cvs?|candidates?|referrals?)\b/i,
  /\b(?:offering|open\s+for)\s+(?:job\s+)?referrals?\b/i,
];

/*
 * Posts that read like hiring but are not. "Thrilled to share that I have joined" is the single most common false
 * positive in a job seeker's feed, and congratulation posts quote the role title constantly.
 */
const NOT_HIRING: RegExp[] = [
  /\b(?:excited|thrilled|happy|delighted|proud|pleased)\s+to\s+(?:share|announce)\b[^.!?]{0,80}\b(?:i|we)\s*(?:'|’)?\s*(?:ve|have)?\s*(?:joined|started|accepted|begun)\b/i,
  /\bi\s*(?:'|’)?\s*(?:m|am)\s+(?:excited|thrilled|happy)\s+to\s+(?:share|announce)\s+that\s+i\s+(?:have\s+)?(?:joined|started|accepted)\b/i,
  /\bcongratulations\b/i,
  /\bhiring\s+freeze\b/i,
  /\b(?:laid\s+off|layoffs?)\b/i,
  /\b(?:open\s+to\s+work|looking\s+for\s+(?:a\s+)?(?:new\s+)?(?:job|role|opportunit))/i,
  /\bi\s+am\s+(?:currently\s+)?(?:seeking|searching\s+for)\b/i,
  // Data research, infographics, industry commentary and hiring-advice posts (never active job openings).
  /\b(?:full\s+breakdown\s+in\s+(?:the\s+)?(?:graphic|chart|image|carousel)|who\s+should\s+i\s+(?:do|analy[sz]e|check)\s+next|traced\s+\d+\s+.{0,40}\s+to\s+see\s+where\s+they\s+work)\b/i,
  /\b(?:employs\s+the\s+most|per\s+thousand\s+staff|headcount\s+data|talent\s+density|market\s+map)\b/i,
  /\b(?:why\s+hiring|how\s+we\s+hire|hiring\s+trends|lessons\s+from\s+hiring|unpopular\s+opinion)\b/i,
];

/** Phrases that say how to apply. Having one raises confidence a lot: it means the post expects a response. */
const CTA_DM =
  /\b(?:dm|pm|inbox|message)\s+(?:me|us)\b|\bdrop\s+(?:me\s+)?a\s+(?:dm|message)\b|\bdm\s+to\s+apply\b|\breach\s+out\s+(?:to\s+me|directly)\b/i;
const CTA_COMMENT = /\bcomment\s+(?:["“']?interested|below|"?\+1"?|your)\b|\bdrop\s+a\s+comment\b|\bcomment\s+["“']?interested/i;
const CTA_EMAIL =
  /\b(?:send|share|mail|email|write)\b[^.!?\n]{0,40}\b(?:cv|resume|r[ée]sum[ée]|profile|application)\b|\b(?:cv|resume)s?\s+(?:to|at)\b/i;
const CTA_APPLY_LINK = /\bapply\s+(?:here|now|via|through|at|using)\b|\bform\s+(?:link|below)\b|\blink\s+in\s+(?:comments?|bio)\b/i;

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const URL_RE = /\bhttps?:\/\/[^\s<>()"']+/gi;
const FORM_HOST =
  /(?:forms\.gle|docs\.google\.com\/forms|airtable\.com|typeform\.com|tally\.so|notion\.site|lnkd\.in|zohorecruit|greenhouse\.io|lever\.co|workable\.com)/i;

/** Decoration people put in feed posts. Stripped before any field is read. */
const DECORATION = /[\u{1F000}-\u{1FAFF}\u{2190}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu;

const tidy = (s: string): string =>
  s
    .replace(DECORATION, ' ')
    .replace(/[|•·▪►▶→*#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** True when the text reads like someone advertising a role they want applicants for. */
export function isHiringPost(raw: string): boolean {
  return hiringConfidence(raw) >= 0.5;
}

/**
 * 0–1 confidence. A single hiring phrase gets to 0.5 — enough to show the pill. A call to action, a named role or
 * a stipend each add to it, because posts carrying those are almost never anything else.
 */
export function hiringConfidence(raw: string): number {
  const text = tidy(raw);
  if (text.length < 20) return 0;
  if (NOT_HIRING.some(r => r.test(text))) return 0;
  const hasCta = CTA_DM.test(text) || CTA_COMMENT.test(text) || CTA_EMAIL.test(text) || CTA_APPLY_LINK.test(text);
  const hasRole = new RegExp(`\\b${ROLE_NOUN}\\b`, 'i').test(text) || /\b(?:role|position|vacancy|opening)\s*:/i.test(text);
  // Require either an explicit apply CTA or a named role so vague recruiting commentary ("Hiring for startups...") stays out.
  if (!hasCta && !hasRole) return 0;
  let signals = HIRING_SIGNALS.filter(r => r.test(text)).length;
  if (!signals && !(hasCta && /#hiring\b/i.test(raw))) return 0;
  if (!signals) signals = 1;
  let score = 0.5 + Math.min(signals - 1, 2) * 0.1;
  if (hasCta) score += 0.2;
  if (EMAIL_RE.test(text)) score += 0.1;
  if (hasRole) score += 0.1;
  if (/\b(?:stipend|ctc|lpa|salary)\b/i.test(text)) score += 0.1;
  return Math.min(1, Number(score.toFixed(2)));
}

/* ------------------------------- extraction ------------------------------- */

/**
 * Pulls `Label: value` out of a post.
 *
 * Line-aware on purpose: posts put each field on its own line, and collapsing the text first makes "Role:" run
 * straight into the next label ("International Marketing Intern Duration: 3 months"). Decoration is stripped per
 * line, and an inline match stops before the next `Something:` so a one-line post still parses.
 */
function labelled(raw: string, labels: string[]): string {
  const lines = raw.split(/\r?\n/).map(line => line.replace(DECORATION, ' ').replace(/[|•·▪►▶→*#]+/g, ' '));
  for (const label of labels) {
    for (const line of lines) {
      const m = new RegExp(`\\b${label}\\b\\s*[:\\-–]\\s*(.+)$`, 'i').exec(line.trim());
      if (!m) continue;
      // Stop at a following label so a single-line post does not swallow the rest of the fields.
      const value = tidy(String(m[1]).split(/\s+(?=[A-Za-z][A-Za-z ]{2,20}\s*:)/)[0] ?? '').slice(0, 60);
      if (value) return value.replace(/[.,;]+$/, '').trim();
    }
  }
  return '';
}

const TITLE_WORD = `[A-Za-z][A-Za-z0-9&/+.-]*`;

const GENERIC_HASHTAGS = new Set([
  'hiring',
  'hiringnow',
  'nowhiring',
  'job',
  'jobs',
  'jobopening',
  'jobopenings',
  'career',
  'careers',
  'opportunity',
  'opportunities',
  'internship',
  'internships',
  'intern',
  'fresher',
  'freshers',
  'recruitment',
  'recruiting',
  'referrals',
  'referral',
  'opentowork',
  'jobsearch',
  'consultingjobs',
  'strategyandconsulting',
  'managementconsulting',
  'processreinvention',
  'processexcellence',
  'agenticai',
  'generativeai',
  'businesstransformation',
  'automation',
  'enterpriseai',
  'techjobs',
  'techrecruiting',
  'foundingteam',
  'startups',
  'startup',
  'competitiveprogramming',
  'icpc',
  'remotejobs',
  'wfh',
  'engineeringjobs',
  'ai',
  'genai',
]);

const NON_COMPANY = new Set([
  'our',
  'the',
  'us',
  'me',
  'you',
  'your',
  'my',
  'this',
  'that',
  'their',
  'his',
  'her',
  'a',
  'an',
  'either',
  'anyone',
  'someone',
  'relevant',
  'updated',
  'exciting',
  'least',
  'most',
  'best',
  'worst',
  'times',
  'scale',
  'all',
  'home',
  'work',
  'startups',
  'startup',
  'scaleups',
  'company',
  'team',
  'role',
  'roles',
  'india',
  'bangalore',
  'bengaluru',
  'mumbai',
  'delhi',
  'gurgaon',
  'gurugram',
  'noida',
  'pune',
  'hyderabad',
  'chennai',
  'remote',
  'hybrid',
  'yc',
  'linkedin',
]);

function splitCamelCaseTag(tag: string): string {
  return tag
    .replace(/^#/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\bAnd\b/g, '&')
    .trim();
}

/** The advertised role. A labelled line wins; otherwise the phrase after "hiring" or "looking for". */
export function extractRole(raw: string): string {
  const text = tidy(raw);
  const byLabel = labelled(raw, ['role', 'position', 'profile', 'designation', 'job title', 'opening']);
  if (byLabel) return capWords(byLabel);
  const patterns = [
    new RegExp(`\\bhiring\\s+(?:for\\s+)?(?:an?\\s+|\\d+\\s+)?((?:${TITLE_WORD}\\s+){0,4}${ROLE_NOUN}s?)`, 'i'),
    new RegExp(`\\blooking\\s+for\\s+(?:an?\\s+|\\d+\\s+)?((?:${TITLE_WORD}\\s+){0,4}${ROLE_NOUN}s?)`, 'i'),
    new RegExp(`\\b((?:${TITLE_WORD}\\s+){0,4}${ROLE_NOUN}s?)\\s+(?:role|position|opening)\\b`, 'i'),
  ];
  for (const re of patterns) {
    const found = capWords(tidy(re.exec(text)?.[1] ?? ''));
    if (found) return found;
  }
  const roleTag = raw
    .match(/#[A-Za-z0-9]+/g)
    ?.find(tag => /(?:consulting|engineering|productmanagement|analytics|marketing|design|finance|operations|strategy)/i.test(tag));
  return roleTag ? splitCamelCaseTag(roleTag) : '';
}

/** Trims a captured phrase to something that reads like a job title rather than half a sentence. */
const FIELD_LABEL = /^(?:role|position|duration|stipend|salary|ctc|location|company|profile|experience|apply|mode|type)$/i;
function capWords(value: string): string {
  const words = value.split(/\s+/).filter(Boolean).slice(0, 6);
  while (words.length && /^(?:a|an|the|our|my|some|are|is|we|i|for|to|at)$/i.test(words[0] ?? '')) words.shift();
  // A following field label belongs to the next field, never to this one.
  while (words.length > 1 && FIELD_LABEL.test(String(words[words.length - 1]).replace(/:$/, ''))) words.pop();
  return words
    .join(' ')
    .replace(/[.,;:]+$/, '')
    .trim();
}

export function extractCompany(raw: string, fallback = ''): string {
  const byLabel = labelled(raw, ['company', 'organisation', 'organization', 'startup', 'firm']);
  if (byLabel && !NON_COMPANY.has(byLabel.toLowerCase())) return byLabel;
  // Require Capitalized tokens after at/@/join so lowercase idioms ("at least 5", "at scale") can never match as a company.
  const re = /(?:^|\s)(?:[Aa][Tt]|[Jj]oin|@)\s+([A-Z][A-Za-z0-9&'.]{1,28}(?:\s+[A-Z][A-Za-z0-9&'.]{1,24}){0,2})/;
  for (const line of raw.split(/\r?\n/)) {
    const cleanLine = line.replace(DECORATION, ' ').replace(/[|•·▪►▶→*#]+/g, ' ');
    const hit = re.exec(cleanLine);
    const found = capWords(tidy(hit?.[1] ?? ''));
    const first = found.split(/\s+/)[0]?.toLowerCase() ?? '';
    if (found && /^[A-Z]/.test(found) && !NON_COMPANY.has(found.toLowerCase()) && !NON_COMPANY.has(first)) {
      return found;
    }
  }
  const careersMatch = /\b([A-Z][A-Za-z0-9&.]{1,28})\s+Careers(?:\s+portal)?\b/.exec(raw);
  if (careersMatch?.[1] && !NON_COMPANY.has(careersMatch[1].toLowerCase())) return careersMatch[1];
  const tags = raw.match(/#([A-Z][A-Za-z0-9]{1,30})/g) ?? [];
  for (const t of tags) {
    const cleanTag = t.slice(1);
    if (
      !GENERIC_HASHTAGS.has(cleanTag.toLowerCase()) &&
      !NON_COMPANY.has(cleanTag.toLowerCase()) &&
      !/(?:jobs|hiring|careers|consulting|ai|transformation|automation|recruiting|programming|team|startups?)$/i.test(cleanTag)
    ) {
      return splitCamelCaseTag(cleanTag);
    }
  }
  return fallback;
}

export function extractDuration(raw: string): string {
  const text = tidy(raw);
  const byLabel = labelled(raw, ['duration', 'tenure', 'period', 'commitment', 'length']);
  if (byLabel) return byLabel;
  const span = /\b(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*(month|week)s?\b/i.exec(text);
  if (span) return `${span[1]}–${span[2]} ${String(span[3]).toLowerCase()}s`;
  const single = /\b(\d{1,2})\s*(month|week)s?\b/i.exec(text);
  if (single) return `${single[1]} ${String(single[2]).toLowerCase()}${Number(single[1]) === 1 ? '' : 's'}`;
  if (/\bfull[\s-]?time\b/i.test(text)) return 'Full-time';
  if (/\bpart[\s-]?time\b/i.test(text)) return 'Part-time';
  return '';
}

export function extractStipend(raw: string): string {
  const text = tidy(raw);
  const byLabel = labelled(raw, ['stipend', 'salary', 'ctc', 'compensation', 'pay', 'package']);
  if (byLabel) return byLabel;
  const money =
    /(?:₹|rs\.?|inr|\$)\s?[\d,]+(?:\s*(?:-|–|to)\s*(?:₹|rs\.?|inr|\$)?\s?[\d,]+)?(?:\s*(?:\/|per\s+)?(?:month|mo|year|annum|pa))?/i.exec(
      text,
    );
  if (money) return tidy(money[0]);
  const lpa = /\b\d{1,3}(?:\.\d)?\s*(?:lpa|lakhs?\s+per\s+annum)\b/i.exec(text);
  return lpa ? tidy(lpa[0]) : '';
}

export function extractLocation(raw: string): string {
  const text = tidy(raw);
  const byLabel = labelled(raw, ['location', 'based in', 'office', 'work mode', 'mode']);
  if (byLabel) return byLabel;
  const mode = /\b(remote|hybrid|on-?site|work from home|wfh)\b/i.exec(text);
  return mode ? tidy(mode[0]) : '';
}

/** How the post wants applicants to respond, and the address or link that goes with it. */
export function extractChannel(raw: string): { channel: ApplyChannel; email: string; applyUrl: string } {
  const text = tidy(raw);
  const email = EMAIL_RE.exec(text)?.[0] ?? '';
  const urls = (text.match(URL_RE) ?? []).filter(u => !/linkedin\.com\/(?:feed|posts|in)\b/i.test(u));
  const applyUrl = urls.find(u => FORM_HOST.test(u)) ?? urls[0] ?? '';

  // Order matters: an explicit instruction beats the mere presence of an address or link.
  if (CTA_DM.test(text)) return { channel: 'dm', email, applyUrl };
  if (email && (CTA_EMAIL.test(text) || new RegExp(`\\b(?:to|at)\\s+${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(text)))
    return { channel: 'email', email, applyUrl };
  if (CTA_COMMENT.test(text)) return { channel: 'comment', email, applyUrl };
  if (applyUrl && CTA_APPLY_LINK.test(text)) return { channel: 'link', email, applyUrl };
  if (email) return { channel: 'email', email, applyUrl };
  if (applyUrl) return { channel: 'link', email, applyUrl };
  return { channel: 'unknown', email, applyUrl };
}

export function extractApplyMethodLabel(raw: string, channel: ApplyChannel): string {
  const hasCvMention = /\b(?:cv|resume|r[ée]sum[ée]|portfolio)\b/i.test(raw);
  if (channel === 'dm') return hasCvMention ? 'DM with CV' : 'DM to Apply';
  if (channel === 'email') return 'Email CV';
  if (channel === 'link') return /\breferral\b/i.test(raw) ? 'Referral Link' : 'Apply Link';
  if (channel === 'comment') return 'Comment to Apply';
  if (/\breferral|referring|refer\b/i.test(raw)) return 'Referral Open';
  return 'Hiring Post';
}

const WARNING_PREFIX_RE = /^(?:important|note|please note|caveat|eligibility|disclaimer)\s*[:\-–]\s*(.+)$/i;
const WARNING_BODY_RE =
  /\b(?:do not|don['’]t|please do not|avoid|already applied|must not|cannot refer|final year|freshers?\s+(?:need not|do not|aren['’]t)|no\s+(?:calls?|cold\s+emails?))\b/i;

/** Extracts critical author constraints (e.g. "Do not send a referral request if you already applied"). */
export function extractWarning(raw: string): string {
  const lines = raw
    .split(/\r?\n+/)
    .map(l => l.replace(DECORATION, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  for (const line of lines) {
    const prefixed = WARNING_PREFIX_RE.exec(line);
    if (prefixed?.[1] && prefixed[1].length >= 15) {
      return prefixed[1].slice(0, 220).trim();
    }
  }
  const sentences = raw
    .replace(/\r?\n+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map(s => s.replace(DECORATION, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  for (const s of sentences) {
    if (s.length >= 18 && WARNING_BODY_RE.test(s)) {
      return s.replace(WARNING_PREFIX_RE, '$1').slice(0, 220).trim();
    }
  }
  return '';
}

/** Short, concrete lines from the post, for quoting back so the pitch proves it was actually read. */
export function extractHighlights(raw: string, limit = 3): string[] {
  return raw
    .split(/\n+|(?<=[.!?])\s+/)
    .map(line => tidy(line))
    .filter(line => line.length >= 25 && line.length <= 140)
    .filter(line => !/^(?:we|i)\s*(?:'|’)?\s*(?:re|am|are)\s+hiring/i.test(line))
    .filter(line => !WARNING_PREFIX_RE.test(line) && !WARNING_BODY_RE.test(line))
    .filter(line => !EMAIL_RE.test(line) && !URL_RE.test(line))
    .slice(0, limit);
}

/**
 * The whole post, parsed. Returns null when the text does not read like hiring, so callers can use this as both
 * the test and the extractor.
 */
export function parseHiringPost(input: { text: string; authorName?: string; authorHeadline?: string }): HiringPost | null {
  const confidence = hiringConfidence(input.text);
  if (confidence < 0.5) return null;
  const companyFromHeadline = /\b(?:at|@)\s+([A-Z][\w&.\- ]{1,40})/.exec(input.authorHeadline ?? '')?.[1]?.trim() ?? '';
  const { channel, email, applyUrl } = extractChannel(input.text);
  const role = extractRole(input.text);
  const rawCompany = extractCompany(input.text, companyFromHeadline);
  // "We're hiring for Product Management" can be read as both the role and the company; a company that merely
  // repeats the role is not a company, and keeping it produced "the Product Management role at Product Management".
  const same = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]/g, '') === b.toLowerCase().replace(/[^a-z0-9]/g, '');
  const company = rawCompany && role && (same(rawCompany, role) || role.toLowerCase().includes(rawCompany.toLowerCase())) ? '' : rawCompany;
  return {
    role,
    company,
    duration: extractDuration(input.text),
    stipend: extractStipend(input.text),
    location: extractLocation(input.text),
    channel,
    applyMethodLabel: extractApplyMethodLabel(input.text, channel),
    email,
    applyUrl,
    warning: extractWarning(input.text),
    highlights: extractHighlights(input.text),
    confidence,
  };
}

/** One line for the capture card: "Marketing Intern · Yoga Bar · 3 months · ₹15,000/month". */
export function summariseHiringPost(post: HiringPost): string {
  return [post.role || 'Role not stated', post.company, post.duration, post.stipend, post.location].filter(Boolean).join(' · ');
}

/** High-scannability strip copy for the Top Opportunity Spotlight Bar. */
export function formatSpotlightSummary(
  post: HiringPost,
  authorName?: string,
): {
  headline: string;
  meta: string;
  actionLabel: string;
} {
  let headline: string;
  if (post.role && post.company) headline = `${post.role} at ${post.company}`;
  else if (post.role) headline = authorName ? `${post.role} · ${authorName}` : post.role;
  else if (post.company) headline = `${post.company} · Open Roles`;
  else headline = authorName ? `Role via ${authorName}` : 'Open Hiring Role';

  const metaParts = [post.location, post.duration, post.stipend].filter(Boolean);
  return {
    headline,
    meta: metaParts.join(' · '),
    actionLabel: post.applyMethodLabel === 'Hiring Post' ? '' : post.applyMethodLabel,
  };
}

export interface FeedUserContext {
  name: string;
  firstName: string;
  about: string;
  targetRoles: string[];
  skills: string[];
  fresherHint: boolean;
  hasCv?: boolean;
  savedPosts?: Record<string, { status?: string; savedAt: number; remindAt?: number; pitch?: string }>;
  contactsByUrl?: Record<string, { state: string }>;
}

export interface HiringFitAssessment {
  level: 'strong' | 'good' | 'neutral' | 'caution';
  matchedTerms: string[];
  experienceWarning: string;
  badgeLabel: string;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const MIN_YEARS_RE =
  /\b(\d{1,2})\s*(?:\+|plus|or more|[-–to]+\s*\d{1,2})?\s*(?:years?|yrs?)\s*(?:of\s+)?(?:relevant\s+)?(?:experience|exp)\b|\bminimum\s+(\d{1,2})\s*(?:years?|yrs?)\b/i;

const DOMAIN_BUCKETS: [RegExp, string[]][] = [
  [/product|\bpm\b/i, ['product', 'roadmap', 'user research']],
  [
    /software|engineer|developer|sde|backend|frontend|full ?stack/i,
    ['software', 'engineering', 'developer', 'typescript', 'react', 'node'],
  ],
  [/data|analytic|scientist|\bml\b|\bai\b/i, ['data', 'analytics', 'ai', 'genai', 'agentic ai', 'automation', 'python']],
  [/consult|strategy|transformation/i, ['consulting', 'strategy', 'transformation', 'business']],
  [/market|growth|brand|content/i, ['marketing', 'growth', 'brand', 'content']],
  [/financ|banking|invest|analyst/i, ['finance', 'valuation', 'investment', 'analyst']],
  [/design|\bux\b|\bui\b/i, ['design', 'ux', 'ui', 'figma']],
  [/operations|supply|ops\b/i, ['operations', 'supply chain', 'process']],
];

/** Evaluates whether a detected feed hiring post is actually relevant and eligible for this candidate. */
export function assessHiringFit(post: HiringPost, rawText: string, user?: FeedUserContext | null): HiringFitAssessment {
  const haystack = `${post.role} ${post.company} ${rawText}`.toLowerCase();

  let experienceWarning = '';
  const yrMatch = MIN_YEARS_RE.exec(rawText);
  const minYears = Number(yrMatch?.[1] ?? yrMatch?.[2] ?? 0);
  if (user?.fresherHint && minYears >= 2) {
    experienceWarning = `Asks ${minYears}+ yrs exp — check eligibility`;
  }

  const candidateTerms: string[] = [];
  const seen = new Set<string>();
  const addTerm = (raw: string) => {
    const clean = raw.trim();
    const key = clean.toLowerCase();
    if (key.length < 2 || seen.has(key)) return;
    seen.add(key);
    candidateTerms.push(clean);
  };

  for (const role of user?.targetRoles ?? []) {
    for (const [re, words] of DOMAIN_BUCKETS) {
      if (re.test(role)) words.forEach(addTerm);
    }
    for (const word of role.split(/[^A-Za-z0-9.+#-]+/)) {
      if (word.length >= 3 && !/^(?:intern|internship|associate|manager|role|lead|junior|senior)$/i.test(word)) addTerm(word);
    }
  }
  for (const skill of user?.skills ?? []) addTerm(skill);

  const matchedTerms: string[] = [];
  for (const term of candidateTerms) {
    const re = new RegExp(`(?:^|[^a-z0-9])${escapeRe(term.toLowerCase())}(?:$|[^a-z0-9])`, 'i');
    if (re.test(haystack)) matchedTerms.push(term);
    if (matchedTerms.length >= 4) break;
  }

  if (experienceWarning) {
    return { level: 'caution', matchedTerms, experienceWarning, badgeLabel: experienceWarning };
  }
  if (matchedTerms.length >= 2) {
    return {
      level: 'strong',
      matchedTerms,
      experienceWarning: '',
      badgeLabel: `Matches ${matchedTerms.slice(0, 2).join(', ')}`,
    };
  }
  if (matchedTerms.length === 1) {
    return { level: 'good', matchedTerms, experienceWarning: '', badgeLabel: `Matches ${matchedTerms[0]}` };
  }
  if ((user?.targetRoles?.length ?? 0) > 0 && post.role) {
    return { level: 'caution', matchedTerms: [], experienceWarning: '', badgeLabel: 'Outside your target roles' };
  }
  return { level: 'neutral', matchedTerms: [], experienceWarning: '', badgeLabel: '' };
}

/** Ready-to-paste comment when the author asked candidates to reply in the post comments. */
export function commentDraft(post: HiringPost, user?: FeedUserContext | null): string {
  return hiringPostComment(post, { name: user?.name ?? '', ...(user?.about ? { headline: user.about } : {}) });
}

/** Direct mailto URI with prefilled Subject + Body so "Email CV" posts are 1-click ready. `body` is the edited draft. */
export function applyEmailMailto(post: HiringPost, body: string, user?: FeedUserContext | null): string {
  if (!post.email) return '';
  const subject = encodeURIComponent(hiringPostEmailSubject(post, { name: user?.name ?? '' }));
  return `mailto:${post.email}?subject=${subject}&body=${encodeURIComponent(body)}`;
}
