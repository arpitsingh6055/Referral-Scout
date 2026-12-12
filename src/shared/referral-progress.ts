/**
 * Where one referral search stands, in the person's words, for every surface that shows it.
 *
 * After an application is sent, Referral Scout looks for people at the company and reaches out to the strongest few.
 * All of that used to be visible only as one changing status line, and only while nothing else (a job search's
 * results) took its place, so the person could not tell whether anything was happening (12 Dec 2026). This reads the
 * same fields the engine itself moves forward (`network.ts`: referralScan, planCompanies, queueBest, processContact)
 * and never guesses: a phase is only named when the state that the engine checks for it is present.
 */
import { pickable, searchLimited, type NetworkContact, type NetworkState } from './network';
import type { ReferralJob } from './referral';

export type ReferralPhase =
  | 'queued' // another company is being searched first
  | 'paused' // outreach is paused: nothing moves until it is resumed
  | 'reading' // opening the job page for the company and LinkedIn's own suggestions
  | 'company' // finding the company on LinkedIn, so only people who work there now are searched
  | 'planning' // asking ChatGPT who is worth asking at this company
  | 'searching' // running the planned searches, one per turn
  | 'decide' // you already know people there: ask only them, or look wider
  | 'pick' // the search is done: you pick who to contact
  | 'limited' // LinkedIn's monthly search limit: waits for the reset
  | 'reaching' // the search is done; the strongest are being invited or messaged
  | 'done'; // nothing left to send; replies are watched

/** The five steps shown as a track. Each is done, happening now, or still to come. */
export const REFERRAL_STEPS = ['Find people', 'Pick the strongest', 'Reach out', 'They accept', 'Replies'] as const;
export type StepState = 'done' | 'now' | 'todo';

export interface ReferralProgress {
  url: string;
  company: string;
  title: string;
  applied?: number | undefined;
  phase: ReferralPhase;
  /** One line: what is happening right now. */
  headline: string;
  /** One line under it: what comes next, or what the person can do. */
  detail: string;
  /** The planned searches, when known: done so far and the total. */
  search?: { done: number; total: number } | undefined;
  /** 0-100, for a progress bar. Searching fills the first half; reaching out the second. */
  percent: number;
  steps: StepState[];
  counts: {
    found: number;
    /** Chosen to be contacted, nothing sent yet. */
    lined: number;
    toApprove: number;
    invited: number;
    accepted: number;
    messaged: number;
    replied: number;
    referred: number;
  };
  /** Something only the person can do. */
  needs?: 'decide' | 'pick' | 'approve' | 'resume' | 'attention' | 'limited' | undefined;
  /** People still open to be picked, and how many of them Referral Scout ticked. */
  pickable: number;
  recommended: number;
  /** True while a "Find better referrers" search can be started: none is running. */
  canFindBetter: boolean;
  /** Companies searched before this one. */
  ahead: number;
  error?: string | undefined;
  finishedAt?: number | undefined;
}

const LINED: NetworkContact['state'][] = ['shortlisted', 'connected', 'requesting', 'messaging'];

function counts(people: NetworkContact[]): ReferralProgress['counts'] {
  const replied = people.filter(p => p.outcome === 'replied' || p.outcome === 'referred' || (p.thread ?? []).some(m => !m.mine));
  return {
    found: people.filter(p => p.state !== 'skipped').length,
    lined: people.filter(p => LINED.includes(p.state) && !p.requestedAt && !p.messagedAt).length,
    toApprove: people.filter(p => p.state === 'review' && !p.approved).length,
    invited: people.filter(p => p.requestedAt > 0).length,
    accepted: people.filter(p => !!p.acceptedAt).length,
    messaged: people.filter(p => p.messagedAt > 0).length,
    replied: replied.length,
    referred: people.filter(p => p.outcome === 'referred').length,
  };
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export function referralProgress(
  s: Pick<NetworkState, 'contacts' | 'referralJobs' | 'paused' | 'active' | 'jobSearch' | 'searchLimitUntil'>,
  job: ReferralJob,
): ReferralProgress {
  const people = s.contacts.filter(p => p.referralJob === job.url);
  const c = counts(people);
  const open = (s.referralJobs ?? []).filter(j => j.finishedAt === undefined && !j.waiting);
  // The engine works on the first unfinished company in the list (network.ts, `scan`); the rest wait their turn.
  const ahead = Math.max(
    0,
    open.findIndex(j => j.url === job.url),
  );
  const total = job.planLength;
  const search = total ? { done: Math.min(job.cursor, total), total } : undefined;
  const at = job.company;
  const linkedinJob = /^https:\/\/www\.linkedin\.com\/jobs\/view\//.test(job.url);
  const attention = people.some(p => p.state === 'attention');

  let phase: ReferralPhase;
  if (job.finishedAt === undefined) {
    if (job.waiting) phase = 'decide';
    else if (s.paused || !s.active) phase = 'paused';
    else if (searchLimited(s)) phase = 'limited';
    else if (ahead > 0 || s.jobSearch?.status === 'finding') phase = 'queued';
    else if (!job.infoTried && !job.suggested?.length && (!job.companyUrl || job.mode === 'referral') && linkedinJob) phase = 'reading';
    else if (!job.companyId && !job.idTried) phase = 'company';
    else if (job.mode === 'referral' && !job.strategy && !job.strategyTried) phase = 'planning';
    else phase = 'searching';
  } else if (job.picking) phase = 'pick';
  else phase = c.lined || c.toApprove || people.some(p => p.state === 'requesting' || p.state === 'messaging') ? 'reaching' : 'done';

  const searchDone = job.finishedAt !== undefined;
  const reached = c.invited + c.messaged > 0;
  const steps: StepState[] = [
    searchDone ? 'done' : 'now',
    !searchDone ? 'todo' : phase === 'pick' ? 'now' : 'done',
    !searchDone || phase === 'pick' ? 'todo' : reached && !c.lined && !c.toApprove ? 'done' : 'now',
    c.accepted || c.messaged ? 'done' : c.invited ? 'now' : 'todo',
    c.replied ? 'done' : c.messaged ? 'now' : 'todo',
  ];
  // The bar: searching is the first half (by planned searches when known), reaching out the second.
  const searchShare = searchDone ? 1 : search ? search.done / Math.max(1, search.total) : 0.05;
  const reachShare = !searchDone ? 0 : c.replied ? 1 : c.accepted || c.messaged ? 0.8 : reached ? 0.5 : 0.1;
  const percent = Math.round(searchShare * 50 + reachShare * 50);

  let headline: string, detail: string;
  let needs: ReferralProgress['needs'];
  switch (phase) {
    case 'paused':
      headline = `Paused before finishing ${at}`;
      detail = 'Outreach is paused, so the search for people waits. Resume to carry on where it stopped.';
      needs = 'resume';
      break;
    case 'queued':
      headline = `Waiting its turn`;
      detail =
        s.jobSearch?.status === 'finding'
          ? 'Your job search runs first; this company is searched right after.'
          : `${plural(ahead, 'company', 'companies')} ahead. Companies are searched one at a time.`;
      break;
    case 'reading':
      headline = `Opening the job at ${at}`;
      detail = 'For the company page and the people LinkedIn suggests for this job.';
      break;
    case 'company':
      headline = `Finding ${at} on LinkedIn`;
      detail = 'So only people who work there now are searched.';
      break;
    case 'planning':
      headline = 'Planning who to ask';
      detail = `ChatGPT picks the roles worth asking at ${at}. Built-in rules are used if it is not available.`;
      break;
    case 'searching':
      if (job.focus === 'deciders') {
        headline = search
          ? `Finding recruiters and senior managers: step ${Math.min(search.done + 1, search.total)} of ${search.total}`
          : 'Finding recruiters and senior managers';
        detail =
          'Only people who can move your application. Each search and what it finds is listed below; you pick who to contact when it ends.';
        break;
      }
      headline = search ? `Searching LinkedIn: step ${Math.min(search.done + 1, search.total)} of ${search.total}` : 'Searching LinkedIn';
      detail = c.found
        ? `${plural(c.found, 'person', 'people')} found so far. When the search ends you pick who to contact.`
        : 'People you know there first, then recruiters and senior managers, then alumni of your school and the team.';
      break;
    case 'limited': {
      const until = new Date(s.searchLimitUntil!).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
      headline = `Waiting for LinkedIn's search limit to reset on ${until}`;
      detail = `LinkedIn limits how many people searches a free account makes each month, and this month's are used up: a search now shows three people and hides the rest. ${c.found ? `${plural(c.found, 'person', 'people')} found so far: pick from them now, or the search carries on after the reset.` : 'The search carries on after the reset.'}`;
      needs = 'limited';
      break;
    }
    case 'pick': {
      const open = people.filter(pickable),
        rec = open.filter(p => p.recommended).length;
      headline = `Pick who to contact at ${at}`;
      detail = `${plural(open.length, 'person', 'people')} found. ${rec ? `${rec} ticked for you, recruiters and the hiring team first. ` : ''}Nothing is sent until you press Contact.`;
      needs = 'pick';
      break;
    }
    case 'decide':
      headline = `You already know ${plural(job.known ?? c.found, 'person', 'people')} at ${at}`;
      detail = 'Ask only them, or also look for recruiters and the hiring team.';
      needs = 'decide';
      break;
    case 'reaching':
      headline = c.toApprove
        ? `${plural(c.toApprove, 'message')} to approve`
        : c.lined
          ? `Reaching out to ${plural(c.lined + c.invited + c.messaged, 'person', 'people')}`
          : `Sending now`;
      detail = c.toApprove
        ? 'Nothing is sent until you approve it.'
        : `One at a time, within your daily limit.${c.invited ? ` ${c.invited} invited so far.` : ''}`;
      if (c.toApprove) needs = 'approve';
      break;
    default:
      if (c.referred) {
        headline = `${people.find(p => p.outcome === 'referred')?.name ?? 'Someone'} will refer you`;
        detail = job.applied ? 'Thank them, and let them know you have applied.' : 'Thank them, and apply when you are ready.';
      } else if (c.replied) {
        headline = `${plural(c.replied, 'reply', 'replies')}`;
        detail = 'Continue the conversation in LinkedIn messaging.';
      } else if (!c.found) {
        headline = `Nobody suitable found at ${at}`;
        detail = job.error ? 'LinkedIn pages could not be read. Try again later.' : 'LinkedIn showed few people from this company.';
      } else if (c.invited || c.messaged) {
        headline = `Waiting for answers`;
        detail = `${plural(c.invited, 'invitation')} sent${c.accepted ? `, ${c.accepted} accepted` : ''}${c.messaged ? `, ${plural(c.messaged, 'message')} sent` : ''}. Replies are checked every few hours.`;
      } else {
        headline = `${plural(c.found, 'person', 'people')} found`;
        detail = 'Nobody was contacted yet. Open the job to choose who to ask.';
      }
  }
  // Drafts can wait for approval while other searches still run: that is the person's to do whatever the phase.
  if (!needs && c.toApprove) {
    needs = 'approve';
    if (phase !== 'reaching') detail = `${detail} ${plural(c.toApprove, 'message')} already waiting for your approval.`;
  }
  if (!needs && attention) needs = 'attention';
  return {
    url: job.url,
    company: at,
    title: job.title,
    applied: job.applied,
    phase,
    headline,
    detail,
    search,
    percent,
    steps,
    counts: c,
    needs,
    ahead,
    pickable: people.filter(pickable).length,
    recommended: people.filter(p => pickable(p) && p.recommended).length,
    canFindBetter: !(job.focus === 'deciders' && job.finishedAt === undefined) && !job.waiting,
    error: job.error,
    finishedAt: job.finishedAt,
  };
}

/**
 * The referral searches worth showing: every one still running, and finished ones while anything is still moving
 * (people lined up or waiting for approval, invitations not yet answered) or that changed in the last three days.
 * Newest first.
 */
export function activeReferrals(
  s: Pick<NetworkState, 'contacts' | 'referralJobs' | 'paused' | 'active' | 'jobSearch' | 'searchLimitUntil'>,
  now = Date.now(),
): ReferralProgress[] {
  return (s.referralJobs ?? [])
    .filter(j => j.mode === 'referral')
    .map(j => referralProgress(s, j))
    .filter(
      p => p.phase !== 'done' || (p.counts.invited > p.counts.accepted && !p.counts.replied) || now - (p.finishedAt ?? 0) < 3 * 86400000,
    );
}

/** What a finished search did, in one sentence: what was new, what could not be read, and what to do next. */
export function searchOutcome(job: ReferralJob): string {
  const log = job.searchLog ?? [],
    unread = log.filter(e => e.failed).length,
    added = log.reduce((n, e) => n + e.added, 0),
    seen = log.reduce((n, e) => n + e.seen, 0),
    who = job.focus === 'deciders' ? 'recruiters or senior managers' : 'people';
  const read = unread ? ` ${unread} of ${log.length} LinkedIn searches could not be read.` : '';
  if (log.some(e => e.limited))
    return `${job.company}: LinkedIn's monthly search limit was reached, so it showed only a few people and hid the rest. ${added} new ${added === 1 ? 'person' : 'people'} found before that.${job.picking ? ' Pick who to contact from the people found.' : ''} Searching resumes when the limit resets on the 1st.`;
  if (log.length && unread === log.length)
    return `${job.company}: none of the ${log.length} LinkedIn searches could be read, so nothing new was found. Open LinkedIn to check you are signed in, then try again.`;
  if (!added)
    return `${job.company}: no new ${who} found. LinkedIn showed ${seen} ${seen === 1 ? 'person' : 'people'}; all were already listed or did not fit.${read}${job.picking ? ' Pick who to contact from the people listed.' : ''}`;
  return `${job.company}: ${added} new ${added === 1 ? 'person' : 'people'} found for ${job.title}.${read}${job.picking ? ' Pick who to contact.' : ''}`;
}
