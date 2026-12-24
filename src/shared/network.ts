import type { AiService } from './ai-sites';
import { z } from 'zod';
import { classify, suggestTarget } from './targeting';
import { firstNameOf } from './outreach-voice';
import { sliceByGraphemeAndUtf16 } from './outreach-validator';
import { PLATFORM_LIMITS } from './race';
import { humanizeCompanyName, notJoinedYet, type ReferralJob } from './referral';
import type { FoundJob, JobSearch, SearchPlan } from './jobsearch';
import type { RunSummary } from './run-summary';
import type { StrategyOrder } from './apply-status';
export const DAY = 86400000;
export const networkKey = 'network-v1'; // Retain old state for lossless migration; mirror entities in v2 stores.
export function profileUrl(value: string): string | null {
  try {
    const u = new URL(value, 'https://www.linkedin.com');
    if (u.protocol !== 'https:' || u.username || u.password || u.port || !['www.linkedin.com', 'linkedin.com'].includes(u.hostname))
      return null;
    const match = /^\/in\/([^/]+)\/?$/.exec(u.pathname);
    return match ? `https://www.linkedin.com/in/${match[1]}/` : null;
  } catch {
    return null;
  }
}
export const networkProfileSchema = z.object({
  name: z.string().min(1).max(150),
  url: z.string().refine(v => profileUrl(v) === v),
  headline: z.string().max(500),
  location: z.string().max(200),
  about: z.string(),
  degree: z.number().int().min(1).max(3).optional(),
  rawText: z.string().optional(),
  sections: z.record(z.string(), z.string()).optional(),
  sourceCapturedAt: z.number().optional(),
  completeness: z.record(z.string(), z.boolean()).optional(),
  /** LinkedIn's own "Current: Recruiter at X" line from search results, or the company shown on the profile. */
  current: z.string().max(300).optional(),
  /** Address of the person's own LinkedIn profile photo, read at onboarding (used for photo upload fields). */
  photo: z.string().max(1500).optional(),
});
export type NetworkProfile = z.infer<typeof networkProfileSchema>;
/** A person or job the user chose to remember from a LinkedIn page, with their own note. */
export const savedItemSchema = z
  .object({
    type: z.enum(['person', 'job', 'post']),
    url: z.string().max(300),
    title: z.string().trim().min(1).max(200),
    subtitle: z.string().max(500).default(''),
    company: z.string().max(200).optional(),
    relation: z.enum(['connected', 'pending', 'not-connected', 'follow-only', 'unknown']).optional(),
    note: z.string().max(300).default(''),
    author: z.string().max(160).optional(),
    authorProfile: z.string().max(300).optional(),
    applyChannel: z.enum(['dm', 'email', 'link', 'comment', 'unknown']).optional(),
    applyMethodLabel: z.string().max(60).optional(),
    warning: z.string().max(300).optional(),
    pitch: z.string().max(PLATFORM_LIMITS.savedPitch).optional(),
    email: z.string().max(200).optional(),
    applyUrl: z.string().max(400).optional(),
  })
  .refine(i =>
    i.type === 'person'
      ? profileUrl(i.url) === i.url
      : i.type === 'post'
        ? // A hiring post lives in the feed, not on the jobs board, so it has its own address shapes.
          /^https:\/\/(?:www\.)?linkedin\.com\/(?:feed\/update\/urn:li:[^?#]+|posts\/[\w-]+|feed\/\?rsPost=[\w-]+)/.test(i.url)
        : /^https:\/\/www\.linkedin\.com\/jobs\/view\/\d+\/$/.test(i.url),
  );
export const jobStatuses = ['saved', 'applied', 'interviewing', 'offer', 'rejected'] as const;
export type JobStatus = (typeof jobStatuses)[number];
export type SavedItem = z.infer<typeof savedItemSchema> & {
  savedAt: number;
  acceptedAt?: number;
  status?: JobStatus;
  statusAt?: number;
  remindAt?: number;
};
/** Requests still unanswered after this long are worth withdrawing: they count against LinkedIn's pending limit. */
export const STALE_REQUEST = 21 * 86400000;
export interface StaleRequest {
  name: string;
  url: string;
  since: number;
}
export function staleRequests(s: Pick<NetworkState, 'contacts' | 'saved'>, now = Date.now()): StaleRequest[] {
  const tracked = s.contacts
    .filter(p => p.state === 'pending' && p.requestedAt > 0 && now - p.requestedAt > STALE_REQUEST)
    .map(p => ({ name: p.name, url: p.url, since: p.requestedAt }));
  const remembered = (s.saved ?? [])
    .filter(
      i =>
        i.type === 'person' &&
        i.relation === 'pending' &&
        !i.acceptedAt &&
        now - i.savedAt > STALE_REQUEST &&
        !tracked.some(t => t.url === i.url),
    )
    .map(i => ({ name: i.title, url: i.url, since: i.savedAt }));
  return [...tracked, ...remembered].sort((a, b) => a.since - b.since);
}
export const dueReminders = (s: Pick<NetworkState, 'saved'>, now = Date.now()): SavedItem[] =>
  (s.saved ?? []).filter(i => i.remindAt !== undefined && i.remindAt <= now);
export const rememberMessage = z.object({
  kind: z.literal('network.remember'),
  action: z.enum(['get', 'save', 'remove']),
  item: savedItemSchema,
  status: z.enum(jobStatuses).optional(),
  remindDays: z.number().min(0).max(365).nullable().optional(),
});
export const feedContextMessage = z.object({
  kind: z.literal('network.feedContext'),
});
export const draftConnectMessage = z.object({
  kind: z.literal('network.draftConnect'),
  item: savedItemSchema,
});
export const connectNowMessage = z.object({
  kind: z.literal('network.connectNow'),
  item: savedItemSchema,
  body: z.string().trim().max(200),
});
/** 'found' = listed for a job's referrals but not queued for any contact until the person asks. */
export type ContactState =
  'found' | 'shortlisted' | 'requesting' | 'pending' | 'connected' | 'messaging' | 'messaged' | 'attention' | 'skipped' | 'review';
export interface NetworkContact extends NetworkProfile {
  state: ContactState;
  reason: string;
  addedAt: number;
  requestedAt: number;
  checkedAt: number;
  messagedAt: number;
  message: string;
  nextCheckAt?: number;
  acceptedAt?: number;
  invitationNote?: string;
  invitationLimit?: number;
  companyName?: string;
  companyUrl?: string;
  /** LinkedIn only offers Follow for this person (a connection request is not possible). */
  followOnly?: boolean;
  followed?: number;
  /** LinkedIn demands the person's email to connect — can't be automated; the person must do it by hand. */
  emailRequired?: boolean;
  approvalKind?: 'connect' | 'message';
  approved?: boolean;
  attemptedAt?: number;
  /** Already a 1st-degree connection when found: no invitation is needed, only a message. */
  direct?: boolean;
  /** What came of it, marked by the person: they wrote back, agreed to refer, or said no. */
  /** LinkedIn's own id for this person in messaging, learned the first time their conversation is opened. */
  messagingId?: string;
  /** The conversation with them, kept quietly for drafting replies. Never shown in the side panel. */
  thread?: { mine: boolean; text: string; at?: string | undefined }[];
  outcome?: 'replied' | 'referred' | 'declined';
  outcomeAt?: number;
  /** The job (its LinkedIn address) this person was found for, when the aim is a referral. */
  referralJob?: string;
  /** Queued by the person's own "Ask for referrals" click: that click is the approval, so no second one is asked for. */
  auto?: boolean;
  /** Ticked in advance in the pick list when the search ends: who Referral Scout would contact. */
  recommended?: boolean;
  lastError?: string;
  score?: number;
  category?: string;
  failures?: number;
  retryAfter?: number;
  /** LinkedIn's buttons could not be read once; the next unreadable look goes to the person. */
  unreadOnce?: boolean;
}
/** The note before v0.11.1. It asked a recruiter about "your work", which is the wrong thing to say to someone who hires. */
export const legacyNoteTemplate =
  'Hi {firstName}, I’m {myFirstName}, exploring {target} opportunities. Would love to connect and learn about your work at {company}.';
/** {ask} is the closing line, chosen by who the person is: a recruiter, a team leader or a founder. */
export const defaultNoteTemplate = 'Hi {firstName}, I’m looking for {target} roles. {ask}';
/** Earlier built-in wordings, replaced by the current ones wherever a person never changed them. */
const LEGACY_NOTE = 'Hi {firstName}, I’m {myFirstName}, exploring {target} opportunities. {ask}';
const LEGACY_TEMPLATE =
  'Hi {firstName}, thanks for connecting! I’m exploring {target} opportunities and would love to hear about your team. Would you be open to a brief chat?';
export function askFor(category: string | undefined, company: string | undefined): string {
  // Recruiters and anyone unclassified: openings. Never "learn about your team's work", which says nothing.
  if (category === 'leader' || category === 'founder') return 'Would love to connect.';
  return company ? `Would love to connect in case anything opens up at ${company}.` : 'Would love to connect.';
}
/** "a Product Management internship" or "Data Analyst roles": what the person is looking for, the way people say it. */
export function lookingFor(target: string): string {
  const t = target.trim();
  if (/\binternship$/i.test(t)) return `a ${t}`;
  if (/\b(?:internships|roles|jobs|positions|opportunities)$/i.test(t)) return t;
  return `${t} roles`;
}
/** The one easy question after "thanks for connecting", by who they are. */
export function questionFor(category: string | undefined, company: string | undefined): string {
  const at = company ? ` at ${company}` : '';
  if (category === 'leader') return `Would you be open to a quick chat about your team${at}?`;
  if (category === 'founder') return `Are you hiring for anything like that${at}?`;
  return `Is there anything open${at} I should apply for?`;
}
export const outreachSettingsSchema = z.object({
  roles: z.array(z.string().trim().min(2).max(140)).min(1).max(30),
  outreachMode: z.enum(['automatic', 'review']),
  noteMode: z.enum(['require', 'preferred', 'none']),
  followupMode: z.enum(['automatic', 'review']),
  /** No longer used: invitations are not spaced out. Kept so settings saved by older versions still load. */
  paceMinutes: z.number().optional(),
  dailyInvites: z.number().int().positive().nullable(),
  dailyMessages: z.number().int().positive().nullable(),
  maxPending: z.number().int().positive().nullable(),
  companyAllowlist: z.array(z.string()).default([]),
  companyExclusions: z.array(z.string()).default([]),
  workMode: z.enum(['any', 'remote', 'hybrid', 'onsite']).default('any'),
  employmentType: z.enum(['any', 'internship', 'full-time']).default('any'),
  /*
   * Result pages to read per search title. One page was the old fixed behaviour and the whole discovery ceiling;
   * more pages find more openings and cost one tab navigation each, competing with the description-ranking pass.
   * Bounded at PAGE_CEILING: walking deep into a result list is slow and is the traffic pattern a board notices.
   */
  jobPages: z.number().int().min(1).max(5).default(3),
  // Qualifications to PRIORITISE (never exclude): job descriptions are scanned for these and matches rise to the top.
  specializations: z.array(z.string().max(40)).max(12).default([]),
  // True once the seeker has confirmed the list; until then it is pre-filled from their CV and LinkedIn profile.
  specializationsChosen: z.boolean().default(false),
  aiMode: z.enum(['template', 'chatgpt']).default('template'),
  /*
   * Whether ChatGPT rewrites every invitation and follow-up for the individual recipient. Off by default: the
   * search plan already carries wording written once for these roles, and hydrating it costs nothing, while a
   * rewrite per contact is one ChatGPT message per person and the first thing to exhaust a daily cap.
   */
  perContactAi: z.boolean().default(false),
  chatgptMode: z.enum(['incognito', 'normal']).default('incognito'),
  noteTemplate: z.string().trim().min(10).max(1200).default(defaultNoteTemplate),
  weeklyInvites: z.number().int().positive().nullable().default(null),
  activeHours: z
    .object({ from: z.number().int().min(0).max(23), to: z.number().int().min(1).max(24) })
    .nullable()
    .default(null),
});
export type OutreachSettings = z.infer<typeof outreachSettingsSchema>;
/*
 * Shown once, before anything is sent on the person's behalf, and acknowledged before outreach can run.
 *
 * Autopilot already had a disclosure and an enforced checkbox, but that only ever gated auto-apply. The feature
 * that actually puts a LinkedIn account at risk — sending invitations and messages — had none, so someone could
 * reach their first send without being told. This is the text for that gate.
 */
export const OUTREACH_RISK_DISCLOSURE =
  'LinkedIn does not permit automated activity. Referral Scout keeps to daily and weekly limits well below LinkedIn’s own and sends nothing you have not approved, but any automation on LinkedIn carries a real risk that your account is warned, restricted or closed. That risk is yours to accept, and no limit removes it.';

export const defaultSettings: OutreachSettings = {
  roles: ['Product Management internship'],
  outreachMode: 'review',
  noteMode: 'preferred',
  followupMode: 'review',
  // No limits of the extension's own (13 Dec 2026): LinkedIn's own notice is what stops sending. A number set in
  // Settings is still kept.
  dailyInvites: null,
  dailyMessages: null,
  maxPending: 100,
  companyAllowlist: [],
  companyExclusions: [],
  workMode: 'any',
  employmentType: 'any',
  jobPages: 3,
  specializations: [],
  specializationsChosen: false,
  aiMode: 'template',
  perContactAi: false,
  chatgptMode: 'incognito',
  noteTemplate: defaultNoteTemplate,
  weeklyInvites: null,
  activeHours: null,
};
export interface NetworkState {
  profile: NetworkProfile | null;
  target: string;
  location: string;
  template: string;
  cv: {
    name: string;
    type: string;
    text: string;
    textVersion?: number;
    pages?: number;
    warnings?: string[];
    savedAt?: number;
    characterCount?: number;
  } | null;
  dossier?: string;
  /**
   * The review in progress, as JSON: everything the scan read, and what the person crossed out. `dossier` always holds
   * the same draft without the crossed-out parts, so nothing that reads it can use something the person removed.
   */
  reviewDraft?: string;
  /** What the person removed from earlier scans, so a new scan leaves it out from the start. */
  notMine?: string[];
  /** Qualification ids the full profile and CV suggest. Computed for the side panel only; the text itself never leaves the background. */
  suggestedSpecializations?: string[];
  dossierSavedAt?: number;
  profileCapturedAt?: number;
  active: boolean;
  /** Everything is stopped (by the person or by an account-level problem) until something is started or resumed. */ paused?: boolean;
  /** What was running when everything was paused, so Resume restores exactly that. */ resumeTo?: {
    active: boolean;
    scope?: 'all' | 'referrals';
  };
  revision: number;
  status: string;
  contacts: NetworkContact[];
  ownerVerifiedAt?: number;
  nextSweepAt?: number;
  jobSearch?: JobSearch;
  plan?: SearchPlan;
  /** 'referrals' = only people from Referrals jobs are contacted; general searching and outreach stay off. */
  scope?: 'all' | 'referrals';
  referralJobs?: ReferralJob[];
  /** Persistent summary of the current or most recent job-discovery / referral run. */
  lastRun?: RunSummary;
  /** User preference for sequencing referrals vs applying ('referral-first' by default). */
  strategyOrder?: StrategyOrder;
  /** Ordered job URLs queued for one-at-a-time human-gated apply. */
  applyQueue?: string[];
  saved?: SavedItem[];
  aiDefaultV3?: boolean;
  /** When the person accepted that automated LinkedIn activity can get their account restricted. Unset = never asked. */
  outreachRiskAckAt?: number;
  noteV2?: boolean;
  paceV2?: boolean;
  hoursV2?: boolean;
  limitsV2?: boolean;
  /** Set once the old default caps (30 or 15 invitations a day, 80 a week, 20 messages a day) were cleared. */
  limitsV3?: boolean;
  /** The person pressed "Check now": look at acceptances and replies on the next step, whatever else is going on. */
  checkRequested?: boolean;
  /** Explicit opt-in to the one-time usage report. Core profile reading and product use do not depend on it. */
  usageConsent?: boolean;
  usageConsentAt?: number;
  /** Retained for compatibility with earlier usage-reporting builds. */
  usagePingedAt?: number;
  /** The last bulk change, kept for ten minutes so it can be taken back with one press. */
  undo?: {
    label: string;
    at: number;
    people: { url: string; state: ContactState; approved?: boolean; auto?: boolean; reason: string }[];
    jobs: { url: string; finishedAt?: number; waiting?: boolean }[];
    /** Jobs taken off the search's list with "Not for me", put back by Undo. */
    found?: FoundJob[];
  };
  /** When replies were last looked for in LinkedIn messaging. */
  repliesCheckedAt?: number;
  /** The person has said what they are looking for; until then setup asks instead of assuming. */ targetSet?: boolean;
  /** Shown to the side panel only: which AI answers (ChatGPT when never chosen). The choice itself lives in the AI layer. */
  aiService?: AiService;
  /** Shown to the side panel only: whether an API key is saved, its model and its last four characters. Never the key. */ api?: {
    model: string;
    ending: string;
  };
  settings?: OutreachSettings;
  log?: { at: number; text: string; kind: 'ok' | 'info' | 'warn' }[];
  searchCursor: number;
  failureStreak?: number;
  /**
   * Sending is held off until this time, with `sendBlockedWhy` saying what to do about it.
   *
   * Distinct from `paused`, which stops everything. A run of sends failing the same way is almost always LinkedIn
   * having changed its messaging markup, which pausing the whole engine does not fix and "press Start" cannot
   * clear -- the next send fails identically. Holding only the sends keeps searching and scanning working, which
   * is the part that still does.
   */
  sendBlockedUntil?: number;
  sendBlockedWhy?: string;
  /**
   * LinkedIn people searches made this calendar month, by this extension. LinkedIn caps free accounts at a number
   * it does not publish; once reached, a search shows three people and hides the rest (seen 12 Dec 2026).
   */
  searchUsage?: { month: string; count: number };
  nextDiscoveryAt: number;
  nextActionAt: number;
  actions: { at: number; kind: 'connect' | 'message' | 'check'; url: string; confirmed?: boolean; idempotencyKey?: string }[];
  intent: {
    id: string;
    tabId: number;
    url: string;
    kind: 'connect' | 'message';
    at: number;
    body: string;
    revision: number;
    claimed: boolean;
    manual?: boolean;
  } | null;
}
/** The placeholders introduction() fills in a message template; anything else would be sent literally. */
export const TEMPLATE_PLACEHOLDERS = ['firstName', 'target', 'question', 'ask', 'company', 'myFirstName'] as const;
export function unsupportedPlaceholders(template: string): string[] {
  const known = new Set<string>(TEMPLATE_PLACEHOLDERS);
  return [...new Set([...template.matchAll(/\{([^}]*)\}/g)].map(m => m[1]!).filter(k => !known.has(k)))].map(k => `{${k}}`);
}
export const defaultTemplate = 'Thanks for connecting, {firstName}! I’m looking for {target} roles. {question}';
export function suggestedTarget(headline: string, experienceText = ''): string {
  return suggestTarget(headline, experienceText);
}
export function emptyNetwork(): NetworkState {
  return {
    profile: null,
    target: 'Product Management internship',
    location: 'India',
    template: defaultTemplate,
    cv: null,
    active: false,
    revision: 0,
    status: '',
    contacts: [],
    settings: { ...defaultSettings, roles: [...defaultSettings.roles] },
    searchCursor: 0,
    nextDiscoveryAt: 0,
    nextActionAt: 0,
    actions: [],
    intent: null,
  };
}
/** Several versions can be written, separated by a line containing only ---. Each person gets one, so messages are not identical. */
export function pickVariant(text: string, seed: string): string {
  const variants = text
    .split(/\n\s*-{3,}\s*\n/)
    .map(v => v.trim())
    .filter(Boolean);
  if (variants.length < 2) return text;
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return variants[h % variants.length]!;
}
export function introduction(
  s: Pick<NetworkState, 'template' | 'target'>,
  person: Pick<NetworkProfile, 'name'> & { companyName?: string; category?: string },
  me?: string,
): string {
  const cleanFirst = firstNameOf(person.name) || person.name;
  const cleanCompany = humanizeCompanyName(person.companyName ?? '');
  const cleanMeFirst = firstNameOf(me ?? '');
  const template = s.template === LEGACY_TEMPLATE ? defaultTemplate : s.template === LEGACY_NOTE ? defaultNoteTemplate : s.template;
  return pickVariant(template, person.name)
    .replace(/\{ask\}/g, askFor(person.category, cleanCompany || undefined))
    .replace(/\{question\}/g, questionFor(person.category, cleanCompany || undefined))
    .replace(/\{target\} roles/g, lookingFor(s.target))
    .replace(/\{firstName\}/g, cleanFirst)
    .replace(/\{target\}/g, s.target)
    .replace(/\{myFirstName\}/g, cleanMeFirst)
    .replace(/\s+at\s+\{company\}/g, cleanCompany ? ` at ${cleanCompany}` : '')
    .replace(/\{company\}/g, cleanCompany)
    .replace(/\s{2,}/g, ' ')
    .trim();
}
/** First message to someone who is ALREADY a connection: no "thanks for connecting", and an ask that fits who they are. */
export function directMessage(
  s: Pick<NetworkState, 'target'>,
  person: Pick<NetworkProfile, 'name'> & { companyName?: string; category?: string },
  _me?: string,
  headline?: string,
): string {
  const first = firstNameOf(person.name) || person.name,
    cleanCompany = humanizeCompanyName(person.companyName ?? ''),
    at = cleanCompany ? ` at ${cleanCompany}` : '';
  void headline; // the profile is one click away; a credentials line made these read like a form
  const ask =
    person.category === 'leader'
      ? `Would you be open to a quick chat about your team${at}?`
      : person.category === 'founder'
        ? `Are you hiring for anything like that${at}?`
        : `Is there anything open${at} I should apply for, or someone I should talk to?`;
  return `Hi ${first}, I’m looking for ${lookingFor(s.target)}. ${ask}`.replace(/\s{2,}/g, ' ');
}
/** How often the connections list is read to see who accepted. One page load covers every pending invitation. */
export const ACCEPTANCE_SWEEP = 2 * 3600000;
/** Connection notes are limited to 200 characters. Shorten at a sentence or word boundary, never mid-word. */
export function fitNote(text: string, limit = 200): string {
  let note = text.replace(/\s+/g, ' ').trim();
  while (note.length > limit || [...note].length > limit) {
    const cut = note.slice(0, note.lastIndexOf('. ', note.length - 2) + 1);
    if (cut.length >= 40) {
      note = cut;
      continue;
    }
    const base = sliceByGraphemeAndUtf16(note, Math.max(1, limit - 1))
      .replace(/\s+\S*$/, '')
      .trim();
    note = (base || sliceByGraphemeAndUtf16(note, Math.max(1, limit - 1))) + '…';
    break;
  }
  return note;
}
export function renderNote(
  settings: Pick<OutreachSettings, 'noteTemplate'>,
  target: string,
  person: Pick<NetworkProfile, 'name'> & { companyName?: string; category?: string },
  me: string,
): string {
  return fitNote(introduction({ template: settings.noteTemplate, target }, person, me));
}
export function relevance(headline: string, target: string): string | null {
  return classify({ headline }, { roles: [target] })?.reason ?? null;
}
/** Local-time quiet hours. Acting at 3 a.m. is both unnatural and a common automation signal. */
export function withinActiveHours(settings: Pick<OutreachSettings, 'activeHours'>, now = Date.now()): boolean {
  const hours = settings.activeHours;
  if (!hours) return true;
  const h = new Date(now).getHours();
  return hours.from < hours.to ? h >= hours.from && h < hours.to : h >= hours.from || h < hours.to;
}
export const MAX_REVIEW_QUEUE = 5;
export const SHORTLIST_BACKLOG = 15;
export function nextContact(s: NetworkState, now = Date.now()): NetworkContact | undefined {
  const settings = s.settings ?? defaultSettings;
  const within = (kind: 'connect' | 'message', span = DAY) =>
    s.actions.filter(a => a.kind === kind && a.confirmed !== false && now - a.at < span).length;
  const permit = (kind: 'connect' | 'message') => {
    const cap = kind === 'connect' ? settings.dailyInvites : settings.dailyMessages;
    if (cap !== null && within(kind) >= cap) return false;
    return kind === 'message' || settings.weeklyInvites === null || within('connect', 7 * DAY) < settings.weeklyInvites;
  };
  const ready = (p: NetworkContact) => (p.retryAfter ?? 0) <= now;
  // Checking whether an invitation was accepted waits until the queue is empty: everyone waiting to be contacted
  // goes out first, and only then are sent invitations looked at again.
  const send = nextToSend(s, now, settings, permit, ready);
  if (send) return send;
  return s.contacts.find(
    p => ready(p) && p.state === 'pending' && p.requestedAt > 0 && now >= (p.nextCheckAt ?? (p.checkedAt || p.requestedAt) + DAY),
  );
}
/** The next person to send an invitation or message to, if any can go now. */
function nextToSend(
  s: NetworkState,
  now: number,
  settings: OutreachSettings,
  permit: (kind: 'connect' | 'message') => boolean,
  ready: (p: NetworkContact) => boolean,
): NetworkContact | undefined {
  // Messages the person approved go next, ahead of new drafts and searches.
  const approved = s.contacts.find(
    p => ready(p) && p.state === 'review' && p.approved && permit(p.approvalKind === 'message' ? 'message' : 'connect'),
  );
  if (approved) return approved;
  // Never draft more than a handful of messages the user has not looked at yet.
  if (s.contacts.filter(p => p.state === 'review' && !p.approved).length >= MAX_REVIEW_QUEUE) return undefined;
  if (permit('message')) {
    /*
     * An invitation that carried a note has already said the thing. LinkedIn shows that note in the thread as a
     * message from you, so following it up two hours after the person accepts reads, to them, as a second message
     * with no reply in between -- and the extension's own reply card says as much ("You replied last - wait 2-3
     * days"). The queue did not know, because the note is recorded as `requestedAt` and only follow-ups set
     * `messagedAt`. So the opening note counts as contact, and the follow-up waits the same two days the rest of
     * the product already recommends.
     */
    // Someone who accepted an invitation is followed up first: they were already chosen, and the moment matters.
    const accepted = s.contacts.find(
      p => ready(p) && p.state === 'connected' && p.requestedAt > 0 && !p.messagedAt && !openingNoteTooRecent(p, now),
    );
    if (accepted) return accepted;
  }
  const pending = s.contacts.filter(p => p.state === 'pending').length;
  const invite = permit('connect') && (settings.maxPending === null || pending < settings.maxPending);
  /*
   * Then the strongest person, whether that means a message to someone you already know or an invitation to someone
   * you do not. Messages to people you know used to go ahead of every invitation, so a classmate who merely listed
   * the company was written to before the recruiter (12 Dec 2026). Scores put recruiters and the hiring team first.
   */
  return s.contacts
    .filter(
      p =>
        ready(p) &&
        ((p.state === 'shortlisted' && invite) ||
          (p.state === 'connected' && !p.requestedAt && !p.messagedAt && permit('message') && !openingNoteTooRecent(p, now))),
    )
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.addedAt - b.addedAt)[0];
}
/**
 * Everyone waiting to be contacted, in the order they go out: approved drafts, then follow-ups to people who
 * accepted, then new invitations, best matches first. Drafts still waiting for approval are not in it.
 */
export function sendQueue(s: NetworkState, now = Date.now()): NetworkContact[] {
  const approved = s.contacts.filter(p => p.state === 'review' && p.approved);
  const followUps = s.contacts.filter(p => p.state === 'connected' && p.requestedAt > 0 && !p.messagedAt && !openingNoteTooRecent(p, now));
  const rest = s.contacts
    .filter(p => p.state === 'shortlisted' || (p.state === 'connected' && !p.requestedAt && !p.messagedAt && !openingNoteTooRecent(p, now)))
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.addedAt - b.addedAt);
  return [...approved, ...followUps, ...rest];
}
/** How long an opening note stands as the last word before a follow-up is reasonable. */
export const FOLLOW_UP_WAIT_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * Whether this person was already written to, by the note on the invitation, too recently to follow up.
 *
 * Returns false once they reply: a reply is the thing the wait exists for.
 */
export function openingNoteTooRecent(
  p: { invitationNote?: string | undefined; requestedAt: number; acceptedAt?: number | undefined; replied?: boolean | undefined },
  now = Date.now(),
): boolean {
  if (!p.invitationNote || p.replied) return false;
  const sentAt = p.requestedAt || p.acceptedAt || 0;
  return sentAt > 0 && now - sentAt < FOLLOW_UP_WAIT_MS;
}

export const networkRequest = z.discriminatedUnion('action', [
  z.object({ kind: z.literal('network'), action: z.literal('analyze') }),
  z.object({ kind: z.literal('network'), action: z.literal('importDossier'), text: z.string().trim().min(20).max(200000) }),
  z.object({ kind: z.literal('network'), action: z.literal('recoverAi') }),
  z.object({ kind: z.literal('network'), action: z.literal('resetAi') }),
  z.object({ kind: z.literal('network'), action: z.literal('status') }),
  z.object({ kind: z.literal('network'), action: z.literal('ownerData') }),
  z.object({ kind: z.literal('network'), action: z.literal('export') }),
  z.object({ kind: z.literal('network'), action: z.literal('diagnostics') }),
  z.object({ kind: z.literal('network'), action: z.literal('selfTest') }),
  z.object({ kind: z.literal('network'), action: z.literal('import') }),
  z.object({ kind: z.literal('network'), action: z.literal('acknowledgeOutreachRisk') }),
  z.object({ kind: z.literal('network'), action: z.literal('start') }),
  z.object({ kind: z.literal('network'), action: z.literal('pause') }),
  z.object({ kind: z.literal('network'), action: z.literal('clear'), confirm: z.literal(true) }),
  z.object({ kind: z.literal('network'), action: z.literal('deleteCv') }),
  z.object({ kind: z.literal('network'), action: z.literal('approve'), url: z.string() }),
  z.object({ kind: z.literal('network'), action: z.literal('unapprove'), url: z.string() }),
  z.object({
    kind: z.literal('network'),
    action: z.literal('save'),
    target: z.string().trim().min(2).max(160),
    location: z.string().trim().max(160),
    template: z.string().trim().min(10).max(PLATFORM_LIMITS.planTemplateMax),
    settings: outreachSettingsSchema.optional(),
  }),
  z.object({
    kind: z.literal('network'),
    action: z.literal('saveCv'),
    name: z.string().trim().min(1).max(200),
    type: z.string().max(120),
    text: z.string().min(1),
    pages: z.number().int().optional(),
    /** The file itself (base64), kept on this device for application upload fields. */
    file: z.string().max(12_000_000).optional(),
  }),
  z.object({ kind: z.literal('network'), action: z.literal('prepare'), url: z.string() }),
  z.object({ kind: z.literal('network'), action: z.literal('skip'), url: z.string() }),
  z.object({
    kind: z.literal('network'),
    action: z.literal('outcome'),
    url: z.string(),
    outcome: z.enum(['replied', 'referred', 'declined']).nullable(),
  }),
  z.object({ kind: z.literal('network'), action: z.literal('jobApplied'), url: z.string(), applied: z.boolean() }),
  z.object({
    kind: z.literal('network'),
    action: z.literal('saveApi'),
    key: z.string().trim().min(20).max(400),
    model: z.string().trim().min(2).max(80),
  }),
  z.object({ kind: z.literal('network'), action: z.literal('clearApi') }),
  z.object({ kind: z.literal('network'), action: z.literal('stopSending') }),
  z.object({ kind: z.literal('network'), action: z.literal('skipAttention') }),
  z.object({ kind: z.literal('network'), action: z.literal('undo') }),
  z.object({ kind: z.literal('network'), action: z.literal('consent') }),
  z.object({ kind: z.literal('network'), action: z.literal('revokeConsent') }),
  z.object({ kind: z.literal('network'), action: z.literal('retry'), url: z.string() }),
  z.object({ kind: z.literal('network'), action: z.literal('followNow'), url: z.string() }),
  z.object({ kind: z.literal('network'), action: z.literal('skipCompany'), url: z.string() }),
  z.object({ kind: z.literal('network'), action: z.literal('findBetterReferrers'), url: z.string() }),
  z.object({ kind: z.literal('network'), action: z.literal('showWorkTab'), tabId: z.number().int().optional() }),
  z.object({ kind: z.literal('network'), action: z.literal('releaseWorkTab'), tabId: z.number().int().optional() }),
  z.object({ kind: z.literal('network'), action: z.literal('pickReferrers'), url: z.string(), picks: z.array(z.string()).max(200) }),
  // The person saw these exact names in the confirmation and pressed Contact: only they are contacted.
  z.object({
    kind: z.literal('network'),
    action: z.literal('pickTopEach'),
    picks: z.array(z.object({ job: z.string(), person: z.string() })).max(200),
  }),
  z.object({ kind: z.literal('network'), action: z.literal('stopCompany'), url: z.string() }),
  z.object({ kind: z.literal('network'), action: z.literal('finishScans') }),
  z.object({ kind: z.literal('network'), action: z.literal('finishJobSearch') }),
  z.object({ kind: z.literal('network'), action: z.literal('checkNow') }),
  z.object({ kind: z.literal('network'), action: z.literal('testApi') }),
  z.object({ kind: z.literal('network'), action: z.literal('forget'), url: z.string() }),
  z.object({ kind: z.literal('network'), action: z.literal('askReferral'), url: z.string() }),
  // `includeSeen` is the person asking for jobs they have already been shown back in this run. Opt-in per search:
  // a fresh search showing history by default is the behaviour this feature exists to remove.
  z.object({ kind: z.literal('network'), action: z.literal('findJobs'), includeSeen: z.boolean().optional() }),
  z.object({ kind: z.literal('network'), action: z.literal('resume') }),
  z.object({ kind: z.literal('network'), action: z.literal('cancelJobSearch') }),
  // The person looked at the finished search's list: it stops counting as "your turn".
  z.object({ kind: z.literal('network'), action: z.literal('seenJobSearch') }),
  z.object({
    kind: z.literal('network'),
    action: z.literal('pickJobs'),
    // LinkedIn ids are numbers; a job from another board carries its board's name first ("naukri:301225").
    ids: z
      .array(z.string().regex(/^(?:[a-z][a-z0-9-]*:)?[\w.-]{1,100}$/))
      .min(1)
      .max(20),
    perCompany: z.number().int().min(1).max(5),
  }),
  z.object({ kind: z.literal('network'), action: z.literal('referralDecision'), url: z.string(), widen: z.boolean() }),
  z.object({ kind: z.literal('network'), action: z.literal('removeReferralJob'), url: z.string() }),
  z.object({
    kind: z.literal('network'),
    action: z.literal('updateSaved'),
    url: z.string(),
    status: z.enum(jobStatuses).optional(),
    remindDays: z.number().min(0).max(365).nullable().optional(),
    note: z.string().max(300).optional(),
  }),
  z.object({
    kind: z.literal('network'),
    action: z.literal('editDraft'),
    url: z.string(),
    text: z.string().trim().min(1).max(PLATFORM_LIMITS.linkedinMessage),
  }),
  z.object({ kind: z.literal('network'), action: z.literal('templateDraft'), url: z.string() }),
  z.object({ kind: z.literal('network'), action: z.literal('removeContact'), url: z.string() }),
  z.object({ kind: z.literal('network'), action: z.literal('dismissRunSummary') }),
  z.object({
    kind: z.literal('network'),
    action: z.literal('setStrategyOrder'),
    order: z.enum(['referral-first', 'apply-first', 'parallel']),
  }),
  z.object({ kind: z.literal('network'), action: z.literal('queueJobsForApply'), urls: z.array(z.string().max(500)).min(1).max(20) }),
  z.object({ kind: z.literal('network'), action: z.literal('dequeueJobForApply'), url: z.string().max(500) }),
]);
export type NetworkRequest = z.infer<typeof networkRequest>;
export const networkPageCommand = z.object({
  kind: z.literal('network.page'),
  requestId: z.uuid(),
  deadline: z.number(),
  action: z.enum([
    'identity',
    'profile',
    'search',
    'connections',
    'companyId',
    'inbox',
    'sentInvitations',
    'companies',
    'jobs',
    'jobInfo',
    'jobText',
    'jobTexts',
    'relationship',
    'connect',
    'follow',
    'message',
    // Second half of a send LinkedIn routed to /messaging/compose/ instead of an overlay bubble.
    'composeSend',
    'selftest',
  ]),
  url: z.string().default(''),
  /**
   * Job ids to read in one visit, for `jobTexts`. The search results page is a split view: selecting a card
   * renders that job's description beside the list, so a whole batch is read without leaving the page.
   */
  ids: z.array(z.string().regex(/^\d+$/)).max(40).default([]),
  intentId: z.string().default(''),
  body: z.string().default(''),
  noteMode: z.enum(['require', 'preferred', 'none']).default('preferred'),
  /**
   * For a message: an existing chat whose last message is at least this many days old is written into, instead of
   * being left alone. 0 leaves every existing chat alone. Used for the referral ask to someone you already know.
   */
  quietDays: z.number().int().min(0).max(3650).default(0),
});
export type NetworkPageCommand = z.infer<typeof networkPageCommand>;
/** A chat quiet this long is an old chat (a past "congrats"), not a live conversation, and may get the referral ask. */
export const QUIET_CHAT_DAYS = 30;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/**
 * How many days ago a LinkedIn chat's day heading was: "Today", "Yesterday", a weekday (this week), "Nov 3" (this
 * year, or last year when that date is still ahead) or "Nov 3, 2024". Undefined when the heading cannot be read, so
 * the caller can stay on the safe side.
 */
export function chatDayAge(heading: string, now = Date.now()): number | undefined {
  const t = heading.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!t) return undefined;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const days = (d: Date): number => Math.round((today.getTime() - d.getTime()) / 86400000);
  if (/^today\b/.test(t)) return 0;
  if (/^yesterday\b/.test(t)) return 1;
  const weekday = WEEKDAYS.findIndex(w => t.startsWith(w));
  if (weekday >= 0) return (today.getDay() - weekday + 7) % 7 || 7;
  // "Nov 3", "Nov 3, 2024", "3 Nov", "3 Nov 2024"
  const m = /^([a-z]{3})[a-z]*\.? (\d{1,2})(?:,? (\d{4}))?\b/.exec(t) ?? /^(\d{1,2}) ([a-z]{3})[a-z]*\.?(?:,? (\d{4}))?\b/.exec(t);
  if (!m) return undefined;
  const [mon, day] = /^\d/.test(m[1]!) ? [m[2]!, Number(m[1])] : [m[1]!, Number(m[2])];
  const month = MONTHS.indexOf(mon);
  if (month < 0 || day < 1 || day > 31) return undefined;
  let date = new Date(m[3] ? Number(m[3]) : today.getFullYear(), month, day);
  if (!m[3] && date.getTime() > today.getTime()) date = new Date(today.getFullYear() - 1, month, day);
  return days(date);
}
export const networkReplySchema = z.object({
  requestId: z.uuid(),
  ok: z.boolean(),
  data: z.unknown().optional(),
  error: z.string().max(2000).optional(),
});

/** What is left unfinished, in plain words: shown while paused and announced on Resume. */
export function unfinished(s: NetworkState, sending = s.resumeTo?.active ?? s.active): string[] {
  const out: string[] = [],
    jobs = s.referralJobs ?? [],
    open = jobs.filter(j => j.finishedAt === undefined && !j.waiting).length,
    asks = jobs.filter(j => j.waiting).length;
  if (s.jobSearch?.status === 'finding')
    out.push(
      s.plan
        ? `the job search (${Math.min(s.jobSearch.cursor, s.plan.terms.length)} of ${s.plan.terms.length} titles done)`
        : 'the job search',
    );
  if (open) out.push(`people searches at ${open} ${open === 1 ? 'company' : 'companies'}`);
  const scope = s.resumeTo?.scope ?? s.scope,
    queue = s.contacts.filter(
      p =>
        (scope !== 'referrals' || p.referralJob) &&
        (['shortlisted', 'requesting', 'messaging'].includes(p.state) ||
          (p.state === 'review' && p.approved) ||
          (p.state === 'connected' && p.auto)),
    ).length;
  if (sending && queue) out.push(`${queue} ${queue === 1 ? 'message or invitation' : 'messages and invitations'} to send`);
  if (asks) out.push(`${asks} ${asks === 1 ? 'company waits' : 'companies wait'} for your answer`);
  return out;
}

/** The range that rarely draws LinkedIn's attention. Above it the person is warned, never blocked. */
export const SAFE = { daily: 30, weekly: 100, companies: 10 };
/** Plain-words reasons why these limits are riskier than recommended; empty when they are within the safe range. */
export function riskNotes(daily: number | null, weekly: number | null): string[] {
  const out: string[] = [];
  // Empty means no limit of the extension's own, which is the default: LinkedIn's own notice stops sending then.
  if (daily !== null && daily > SAFE.daily) out.push(`${daily} invitations a day (recommended: ${SAFE.daily} or fewer)`);
  if (weekly !== null && weekly > SAFE.weekly) out.push(`${weekly} invitations a week (LinkedIn itself allows about ${SAFE.weekly})`);
  return out;
}

/** A name as it can be compared between a profile and the messaging list: no brackets, no suffix after a comma, no case. */
export const plainName = (name: string): string =>
  name
    .replace(/\([^)]*\)/g, ' ')
    .split(',')[0]!
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
/**
 * Who has written back, read from the conversation list in LinkedIn messaging: a conversation with someone who was
 * asked, whose latest message is theirs. Two people with the same name are left for the person to mark.
 */
export function repliesFrom(rows: { name: string; mine: boolean }[], contacts: NetworkContact[]): string[] {
  const asked = contacts.filter(p => !p.outcome && (p.messagedAt > 0 || p.requestedAt > 0)),
    out: string[] = [];
  for (const row of rows) {
    if (row.mine) continue;
    const same = asked.filter(p => plainName(p.name) === plainName(row.name));
    if (same.length === 1) out.push(same[0]!.url);
  }
  return out;
}

export const threadMessage = z.object({
  kind: z.literal('network.thread'),
  action: z.enum(['sync', 'draft']),
  id: z.string().max(120),
  /** The person's own profile address, when the conversation shows it (chat windows opened from a profile do). */
  url: z.string().max(300).optional(),
  name: z.string().min(1).max(200),
  /** Headline/subtitle read from the open chat header (especially helpful when the contact is not in Referral Scout). */
  headline: z.string().max(300).optional(),
  /** Optional realistic intent selected by the user in the reply card. */
  goal: z.string().max(120).optional(),
  /** Optional free-text instructions/context provided by the user for this reply. */
  userContext: z.string().max(PLATFORM_LIMITS.userContextMax).optional(),
  /** Explicit user toggle for whether to share/mention their CV in this draft. */
  includeCv: z.boolean().optional(),
  /** Quick refinement modifier ("shorter" | "warmer") applied when regenerating. */
  tweak: z.enum(['shorter', 'warmer']).optional(),
  /** When true, return a concise local fallback template without calling ChatGPT. */
  useFallback: z.boolean().optional(),
  /** Interactive user clicks bypass background automation daily limits. */
  priority: z.enum(['interactive', 'background']).optional(),
  messages: z
    .array(
      z.object({ mine: z.boolean(), text: z.string().max(PLATFORM_LIMITS.historyMessageSliceChars), at: z.string().max(60).optional() }),
    )
    .max(PLATFORM_LIMITS.maxMessagesStored),
});
/** The person a conversation belongs to: by LinkedIn's messaging id once known, otherwise by a name only one of them has. */
export function contactForThread(contacts: NetworkContact[], id: string, name: string, url?: string): NetworkContact | undefined {
  // 1. The profile address (its last part is the person's permanent LinkedIn name) is exact. 2. So is LinkedIn's
  // messaging id, learned from the connections page. 3. Otherwise a name that only one contacted person has.
  const exact = (url ? contacts.find(p => p.url === url) : undefined) ?? (id ? contacts.find(p => p.messagingId === id) : undefined);
  if (exact) return exact;
  const same = contacts.filter(
    p => !p.messagingId && plainName(p.name) === plainName(name) && (p.requestedAt > 0 || p.messagedAt > 0 || !!p.acceptedAt || !!p.direct),
  );
  return same.length === 1 ? same[0] : undefined;
}

/** The last part of a profile address: the person's permanent LinkedIn name, unique to them. */
export const slugOf = (url: string): string => /\/in\/([^/?#]+)/.exec(url)?.[1] ?? '';
/** One line on what has happened with a person, for showing next to their conversation. */
export function historyLine(p: NetworkContact): string {
  const day = (t: number): string => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const parts: string[] = [];
  if (p.requestedAt > 0) parts.push(`invited ${day(p.requestedAt)}`);
  if (p.acceptedAt) parts.push(`accepted ${day(p.acceptedAt)}`);
  if (p.messagedAt > 0) parts.push(`messaged ${day(p.messagedAt)}`);
  if (p.outcome) parts.push(p.outcome === 'referred' ? 'agreed to refer you' : p.outcome === 'declined' ? 'cannot help' : 'replied');
  return parts.length ? parts.join(' · ') : 'on your list, not contacted yet';
}

/**
 * People an old bug left under "Needs you". Until 12 Dec 2026 every message to an existing connection failed on
 * LinkedIn's compose page before anything was typed, and was filed as "check whether it was sent". Nothing was sent,
 * so they go back in the queue. The send itself looks at the conversation before typing: if you already wrote to
 * them, they are filed as in conversation (Messaged) and nothing is sent.
 */
const STUCK_BEFORE_TYPING =
  /Critical selector\/state did not become ready|message window for this person did not open|message composer did not open/i;
export function releaseStuckMessages(contacts: NetworkContact[]): NetworkContact[] {
  return contacts.map(p => {
    // Found for a referral before people with an offer or still studying were ruled out, and not contacted yet: they
    // cannot refer anyone, so they are set aside rather than messaged.
    if (
      p.referralJob &&
      !p.requestedAt &&
      !p.messagedAt &&
      ['found', 'shortlisted', 'connected', 'review'].includes(p.state) &&
      !p.approved &&
      notJoinedYet(p.headline)
    )
      return {
        ...p,
        state: 'skipped' as const,
        reason: 'Has an offer there or is still studying, so cannot refer you yet. Not contacted.',
      };
    // Messages to existing connections only: an invitation error can come after Connect was pressed.
    if (!p.direct || p.state !== 'attention' || p.messagedAt || !p.lastError || !STUCK_BEFORE_TYPING.test(p.lastError)) return p;
    const { lastError: _gone, ...rest } = p;
    void _gone;
    return {
      ...rest,
      state: 'connected',
      failures: 0,
      reason:
        'The last try stopped before anything was typed, so nothing was sent. Trying again; if you already have a conversation with them, nothing is sent.',
    };
  });
}
/**
 * The person and you are already in conversation (they replied, or you wrote to them yourself), so the extension
 * steps back: nothing automatic is sent any more, and they stop showing under "Needs you".
 */
export function inConversation(p: NetworkContact, now = Date.now()): void {
  if (['attention', 'connected', 'review', 'shortlisted', 'pending', 'found'].includes(p.state)) {
    p.state = 'messaged';
    p.reason = 'You are in conversation with them. Nothing automatic is sent.';
    if (!p.messagedAt) p.messagedAt = now;
    if (!p.acceptedAt && p.requestedAt > 0) p.acceptedAt = now;
    delete p.approved;
    delete p.approvalKind;
  }
}
const sameText = (a: string, b: string): boolean =>
  a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();
/** True when the conversation shows you writing something other than the note that went with the invitation. */
export function wroteYourself(messages: { mine: boolean; text: string }[], invitationNote = ''): boolean {
  return messages.some(m => m.mine && !(invitationNote && sameText(m.text, invitationNote)));
}

/** How many people already known at one company are recommended for a message. */
export const KNOWN_AUTO = 5;
/** Whether someone found for a referral is still open to be picked: nothing sent to them, nothing waiting to go. */
export const pickable = (p: NetworkContact): boolean =>
  !p.requestedAt && !p.messagedAt && ['found', 'shortlisted', 'connected'].includes(p.state) && !p.approved;
/**
 * Who Referral Scout would contact for one job: the strongest people already known get a message (up to five), the
 * strongest others an invitation, up to the job's own number. Recruiters and the hiring team rank first (see
 * rankReferral's bands). Returns the addresses, best first.
 */
export function recommendedPicks(contacts: NetworkContact[], job: ReferralJob): string[] {
  const mine = contacts.filter(p => p.referralJob === job.url);
  const open = mine.filter(pickable).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const sent = (direct: boolean): number =>
    mine.filter(
      p =>
        !!p.direct === direct &&
        (p.requestedAt || p.messagedAt || ['review', 'requesting', 'messaging', 'pending', 'messaged'].includes(p.state)),
    ).length;
  let messages = sent(true),
    invites = sent(false);
  const per = job.perCompany ?? 3;
  const out: string[] = [];
  for (const p of job.focus === 'deciders' ? open.filter(p => (p.score ?? 0) >= 3000) : open)
    if (p.direct ? messages++ < KNOWN_AUTO : job.decision !== 'known' && invites++ < per) out.push(p.url);
  return out;
}

/**
 * "Contact the top person at each": for every job waiting for a pick, the one person Referral Scout ranks first there
 * (the head of `recommendedPicks`, so the same order the pick list shows). Jobs with nobody to recommend are left out.
 */
export function topPickEach(s: Pick<NetworkState, 'contacts' | 'referralJobs'>): { job: ReferralJob; person: NetworkContact }[] {
  const out: { job: ReferralJob; person: NetworkContact }[] = [];
  for (const job of s.referralJobs ?? []) {
    if (!job.picking) continue;
    const url = recommendedPicks(s.contacts, job)[0];
    const person = url ? s.contacts.find(p => p.url === url && p.referralJob === job.url) : undefined;
    if (person) out.push({ job, person });
  }
  return out;
}
/** The calendar month a search counts toward, as LinkedIn counts it ("2026-12"). */
export const searchMonth = (at = Date.now()): string => new Date(at).toISOString().slice(0, 7);
/** One more LinkedIn people search this month. */
export function countSearch(s: NetworkState, at = Date.now()): void {
  const month = searchMonth(at);
  s.searchUsage = { month, count: (s.searchUsage?.month === month ? s.searchUsage.count : 0) + 1 };
}
export const searchesThisMonth = (s: Pick<NetworkState, 'searchUsage'>, at = Date.now()): number =>
  s.searchUsage?.month === searchMonth(at) ? s.searchUsage.count : 0;
