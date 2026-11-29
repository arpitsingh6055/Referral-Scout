/**
 * Stage-aware thread analysis, realistic intent filtering, context chips, and anti-cliché fallback templates
 * for the LinkedIn Messaging Reply Copilot. Pure functions only so every rule is unit-tested.
 */

export const REPLY_INTENTS = [
  'Ask for Referral',
  'Share Job Link / ID',
  'Ask Who to Contact',
  'Gentle Follow-up',
  'Thank & Close',
] as const;

export type ReplyIntent = (typeof REPLY_INTENTS)[number];
export type ReplyTweak = 'shorter' | 'warmer';

export interface ReplyMessage {
  mine: boolean;
  text: string;
  at?: string | undefined;
}

export interface MatchedCompanyJob {
  title: string;
  company: string;
  url: string;
  id?: string | undefined;
  fitNote?: string | undefined;
}

export interface ThreadAnalysis {
  lastSender: 'me' | 'them' | 'none';
  hasTheirReply: boolean;
  cvSharedInChat: boolean;
  jobLinkSharedInChat: boolean;
  referralAskedInChat: boolean;
  didTheyAskForJobOrCv: boolean;
  didTheyAgree: boolean;
  didTheyRedirect: boolean;
  didTheyDeclineOrClose: boolean;
  hoursSinceLastMine: number | null;
  waitWarning: string | null;
  recommendedIntent: ReplyIntent | null;
  visibleIntents: ReplyIntent[];
}

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

const parseClock = (raw: string): { h: number; m: number } | null => {
  const m = /(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(raw);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const ap = (m[3] ?? '').toUpperCase();
  if (ap === 'PM' && h < 12) h += 12;
  if (ap === 'AM' && h === 12) h = 0;
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return { h, m: min };
};

/** Best-effort parse of LinkedIn message timestamp labels ("TODAY 12:49 AM", "Nov 27 10:12 PM", "THURSDAY 4:36 PM"). */
export function parseMessageHoursAgo(at: string | undefined, now = new Date()): number | null {
  const raw = (at ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  const clock = parseClock(raw);

  if (/\btoday\b/i.test(raw) || /^\d{1,2}:\d{2}\s*(?:AM|PM)$/i.test(raw)) {
    if (!clock) return 1;
    const msgDate = new Date(now);
    msgDate.setHours(clock.h, clock.m, 0, 0);
    const diff = (now.getTime() - msgDate.getTime()) / 3600000;
    return diff >= -1 ? Math.max(0, diff) : 12;
  }

  if (/\byesterday\b/i.test(raw)) {
    const msgDate = new Date(now);
    msgDate.setDate(msgDate.getDate() - 1);
    if (clock) msgDate.setHours(clock.h, clock.m, 0, 0);
    return Math.max(12, (now.getTime() - msgDate.getTime()) / 3600000);
  }

  const weekdayMatch = /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i.exec(raw);
  if (weekdayMatch) {
    const targetDay = WEEKDAYS[weekdayMatch[1]!.toLowerCase()]!;
    const daysAgo = (now.getDay() - targetDay + 7) % 7 || 7;
    const msgDate = new Date(now);
    msgDate.setDate(msgDate.getDate() - daysAgo);
    if (clock) msgDate.setHours(clock.h, clock.m, 0, 0);
    return Math.max(24, (now.getTime() - msgDate.getTime()) / 3600000);
  }

  const monthMatch = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:,?\s+(\d{4}))?/i.exec(raw);
  if (monthMatch) {
    const month = MONTHS[monthMatch[1]!.toLowerCase()]!;
    const day = Number(monthMatch[2]);
    const year = monthMatch[3] ? Number(monthMatch[3]) : now.getFullYear();
    const msgDate = new Date(year, month, day, clock?.h ?? 12, clock?.m ?? 0, 0, 0);
    if (!monthMatch[3] && msgDate.getTime() - now.getTime() > 2 * 86400000) {
      msgDate.setFullYear(year - 1);
    }
    return Math.max(0, (now.getTime() - msgDate.getTime()) / 3600000);
  }

  return null;
}

const CV_SHARED_RE = /\b(?:cv|résumé|resume)\b|\[sent attachment|\[attachment:/i;
const JOB_LINK_SHARED_RE = /linkedin\.com\/jobs\/view\/\d+|https?:\/\/\S+\/jobs?\b|\b(?:job|req)\s*(?:id|#)\s*[:#-]?\s*[a-z0-9-]{3,}/i;
const REFERRAL_ASKED_RE = /\b(?:refer(?:ral|ring|red)?|opportunit(?:y|ies)|openings?|internship|apply(?:ing)?|role\s+at)\b/i;

const ASKED_FOR_JOB_OR_CV_RE =
  /\b(?:send|share|attach|drop|mail|forward)\b[^.?!]{0,35}\b(?:cv|résumé|resume|link|role|opening|job|id)\b|\b(?:which|what)\s+(?:role|position|opening|job)\b|\b(?:job\s*(?:id|link|url)|req\s*id|role\s*link)\b/i;
const AGREED_RE =
  /\b(?:sure|happy\s+to|of\s+course|gladly|yes[,!]?\s*(?:i\s+can|send|share)|referred\s+you|i'?ll\s+refer|send\s+it\s+over)\b/i;
const REDIRECT_RE =
  /\b(?:reach\s+out\s+to|contact|connect\s+with|message|write\s+to|careers?\s*(?:page|portal|site)|apply\s+(?:on|via|through|at))\b/i;
const DECLINE_RE =
  /\b(?:no\s+(?:openings?|vacancies|roles)|not\s+hiring|currently\s+(?:full|frozen|paused)|position\s+(?:has\s+been\s+)?filled|already\s+(?:referred|submitted)|can'?t\s+(?:help|refer)|cannot\s+(?:help|refer))\b/i;

/** Analyzes live messages and metadata to produce stage-aware pills, wait warnings, and prompt signals. */
export function analyzeThreadState(
  messages: ReplyMessage[],
  opts: { hasMatchedJob?: boolean; lastContactedDaysAgo?: number | undefined; category?: string | undefined; now?: Date } = {},
): ThreadAnalysis {
  const last = messages.at(-1);
  const lastSender: 'me' | 'them' | 'none' = !last ? 'none' : last.mine ? 'me' : 'them';
  const hasTheirReply = messages.some(m => !m.mine);
  const cvSharedInChat = messages.some(m => m.mine && CV_SHARED_RE.test(m.text));
  const jobLinkSharedInChat = messages.some(m => m.mine && JOB_LINK_SHARED_RE.test(m.text));
  const referralAskedInChat = messages.some(m => m.mine && REFERRAL_ASKED_RE.test(m.text));

  const theirMessages = messages.filter(m => !m.mine);
  const lastTheirs = theirMessages.at(-1)?.text ?? '';
  const recentTheirs = theirMessages
    .slice(-2)
    .map(m => m.text)
    .join(' ');

  const didTheyAskForJobOrCv = ASKED_FOR_JOB_OR_CV_RE.test(recentTheirs);
  const didTheyDeclineOrClose = !!lastTheirs && DECLINE_RE.test(lastTheirs);
  const didTheyAgree = !!lastTheirs && !didTheyDeclineOrClose && AGREED_RE.test(lastTheirs);
  const didTheyRedirect = !!lastTheirs && !didTheyDeclineOrClose && REDIRECT_RE.test(lastTheirs);

  const lastMineMsg = [...messages].reverse().find(m => m.mine);
  const parsedHours = lastMineMsg ? parseMessageHoursAgo(lastMineMsg.at, opts.now ?? new Date()) : null;
  const hoursSinceLastMine =
    parsedHours !== null
      ? parsedHours
      : lastSender === 'me' && opts.lastContactedDaysAgo !== undefined
        ? opts.lastContactedDaysAgo * 24
        : null;

  const waitWarning =
    lastSender === 'me' && hoursSinceLastMine !== null && hoursSinceLastMine < 48
      ? 'You replied last • Wait 2–3 days before following up'
      : null;

  const hasJob = !!opts.hasMatchedJob;
  const visibleIntents: ReplyIntent[] = [];

  if (didTheyDeclineOrClose) {
    visibleIntents.push('Thank & Close');
  } else {
    if (!referralAskedInChat || lastSender === 'them') {
      visibleIntents.push('Ask for Referral');
    }
    if ((hasJob && !jobLinkSharedInChat) || didTheyAskForJobOrCv) {
      visibleIntents.push('Share Job Link / ID');
    }
    if (!didTheyAgree) {
      visibleIntents.push('Ask Who to Contact');
    }
    if (lastSender === 'me' && hoursSinceLastMine !== null && hoursSinceLastMine >= 72) {
      visibleIntents.push('Gentle Follow-up');
    }
    if (hasTheirReply) {
      visibleIntents.push('Thank & Close');
    }
  }

  if (!visibleIntents.length) {
    visibleIntents.push('Ask for Referral', 'Thank & Close');
  }

  let recommendedIntent: ReplyIntent | null = null;
  if (didTheyDeclineOrClose) {
    recommendedIntent = 'Thank & Close';
  } else if (didTheyAgree && (didTheyAskForJobOrCv || hasJob) && !jobLinkSharedInChat) {
    recommendedIntent = 'Share Job Link / ID';
  } else if (didTheyAgree) {
    recommendedIntent = 'Thank & Close';
  } else if (didTheyAskForJobOrCv && visibleIntents.includes('Share Job Link / ID')) {
    recommendedIntent = 'Share Job Link / ID';
  } else if (lastSender === 'me' && hoursSinceLastMine !== null && hoursSinceLastMine >= 72) {
    recommendedIntent = 'Gentle Follow-up';
  } else if (lastSender === 'them' && (opts.category === 'founder' || !hasJob) && !referralAskedInChat) {
    recommendedIntent = 'Ask Who to Contact';
  } else if (lastSender === 'them' && !referralAskedInChat) {
    recommendedIntent = 'Ask for Referral';
  }

  return {
    lastSender,
    hasTheirReply,
    cvSharedInChat,
    jobLinkSharedInChat,
    referralAskedInChat,
    didTheyAskForJobOrCv,
    didTheyAgree,
    didTheyRedirect,
    didTheyDeclineOrClose,
    hoursSinceLastMine,
    waitWarning,
    recommendedIntent,
    visibleIntents,
  };
}

/** Extracts a LinkedIn numeric job id from a job URL when available. */
export const jobIdOf = (url: string): string | undefined => /\/jobs\/view\/(\d+)/.exec(url)?.[1];

/** Infers a concise contact role label from category and headline for the prompt. */
export function inferRecipientRole(category: string | undefined, headline: string): string {
  if (category === 'founder' || /\b(?:co-?founder|founder|ceo|managing director)\b/i.test(headline)) return 'Founder / Executive';
  if (category === 'recruiter' || /\b(?:recruit|talent|hr\b|hrbp|people\s+(?:partner|ops|team))\b/i.test(headline)) return 'Recruiter / TA';
  if (category === 'leader' || /\b(?:head|director|vp|vice president|manager|lead)\b/i.test(headline)) return 'Hiring / Team Lead';
  return 'Team Member';
}

/** Local zero-API fallback templates when ChatGPT is unavailable or rate-limited. */
export function fallbackReply(input: {
  firstName: string;
  company?: string | undefined;
  intent?: ReplyIntent | string | undefined;
  job?: MatchedCompanyJob | undefined;
  cvSharedInChat: boolean;
  includeCv: boolean;
  tweak?: ReplyTweak | undefined;
}): string {
  const { firstName, company, intent, job, cvSharedInChat, includeCv, tweak } = input;
  const co = company || job?.company || 'your team';
  const rolePhrase = job ? `the ${job.title} role at ${co}` : `relevant openings at ${co}`;
  const jobRef = job ? `${job.url}${job.id ? ` (Job ID: ${job.id})` : ''}` : '';
  const cvClause = !cvSharedInChat && includeCv ? " I've attached my CV for quick context." : '';
  const shorter = tweak === 'shorter';
  const warmer = tweak === 'warmer';

  switch (intent) {
    case 'Share Job Link / ID':
      if (job && jobRef) {
        return shorter
          ? `Thanks, ${firstName}! Here's the role: ${jobRef}.${cvClause}`
          : `Thanks, ${firstName}! The opening is ${job.title} at ${co}: ${jobRef}.${cvClause}`;
      }
      return `Thanks, ${firstName}! I'm looking at [role title / link] at ${co}.${cvClause}`;

    case 'Ask Who to Contact':
      return shorter
        ? `Thanks, ${firstName}. Who on the ${co} team handles ${job ? job.title : 'these'} roles?${cvClause}`
        : `${warmer ? `Appreciate the reply, ${firstName}!` : `Hi ${firstName},`} would you happen to know who handles hiring for ${rolePhrase}, or if I could connect with them directly?${cvClause}`;

    case 'Gentle Follow-up':
      return shorter
        ? `Hi ${firstName}, following up briefly on ${rolePhrase} — happy to share any details if needed.`
        : `Hi ${firstName}, checking back once on ${rolePhrase}. Let me know if there's any update or someone else I should reach out to.`;

    case 'Thank & Close':
      return warmer
        ? `Thanks so much for letting me know, ${firstName}! Really appreciate your time — hope we stay in touch.`
        : `Thanks for the update, ${firstName}! Appreciate your time.`;

    case 'Ask for Referral':
    default:
      if (shorter) {
        return `Thanks, ${firstName}. Would you be open to referring me for ${rolePhrase}?${jobRef ? ` ${jobRef}` : ''}${cvClause}`;
      }
      return `${warmer ? `Glad to connect, ${firstName}! ` : ''}I'm applying for ${rolePhrase}${jobRef ? ` (${jobRef})` : ''} — would you be open to referring me or pointing me to the right person?${cvClause}`;
  }
}
