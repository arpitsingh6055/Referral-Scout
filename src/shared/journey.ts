/**
 * One job, one story.
 *
 * Referral Scout keeps what it knows about a vacancy in five places: the search results (`jobSearch.found`), the jobs
 * the person asked referrals for (`referralJobs`), the jobs they saved from LinkedIn (`saved`), the jobs queued for
 * applying (`applyQueue`) and the people found for each job (`contacts[].referralJob`). Every screen used to read one
 * of those lists on its own, so the same job showed up as a "company" on one screen, a "referral" on another and not
 * at all on a third, and no screen could say where the person stood with it.
 *
 * This module joins them into one `JobJourney` per vacancy, keyed by its address, with the stage the person is at and
 * the single next step that moves it on. Both the side panel and the dashboard draw from it, so they always agree.
 *
 * The journeys it models are the three ways people actually use the product:
 *   - apply straight away (the main path);
 *   - ask for a referral first, then apply once someone has answered;
 *   - save a job now and decide later.
 * Applying is never locked behind a referral: every stage before "applied" offers Apply.
 */

import type { NetworkContact, NetworkState, SavedItem } from './network';
import { isScored, orderFit, unscoredReason, type FoundJob } from './jobsearch';
import type { ReferralJob } from './referral';

export type JourneyStage = 'new' | 'saved' | 'asking' | 'talking' | 'referred' | 'applying' | 'applied';

/** What the person should do next with this job, in their words. `kind` decides which button the screens draw. */
export interface NextStep {
  kind: 'apply' | 'approve' | 'pick' | 'wait' | 'reply' | 'track' | 'decide';
  label: string;
  why: string;
}

export interface ReferralSummary {
  /** A referral search was started for this job. */
  asked: boolean;
  /** The search for people is still running. */
  searching: boolean;
  /** The search is done and waits for the person to pick who to contact. */
  picking: boolean;
  people: number;
  /** Drafts waiting for the person's approval before anything is sent. */
  toApprove: number;
  /** Invitations or messages sent and not answered yet. */
  waiting: number;
  replied: number;
  referred: number;
  declined: number;
  /** The person who agreed to refer, or replied, first: named on screen because a name is what the person remembers. */
  champion?: string | undefined;
}

export interface JobJourney {
  key: string;
  url: string;
  title: string;
  company: string;
  location: string;
  /** 0-100 when the search ranked it. */
  fit?: number | undefined;
  why?: string | undefined;
  /** Its place among the others when the score does not decide: the score itself, or how close the title is to the search. */
  order?: number | undefined;
  easyApply: boolean;
  postedAt?: number | undefined;
  saved: boolean;
  savedAt?: number | undefined;
  note?: string | undefined;
  queued: boolean;
  /** On the last search's list, so it can be set aside with "Not for me". */
  fromSearch?: boolean | undefined;
  appliedAt?: number | undefined;
  /** Where the person stands after applying, when they tracked it (interviewing, offer, rejected). */
  outcome?: 'interviewing' | 'offer' | 'rejected' | undefined;
  referral: ReferralSummary;
  people: NetworkContact[];
  stage: JourneyStage;
  next: NextStep;
  /** Most recent thing that happened, for ordering. */
  touchedAt: number;
}

export const STAGE_LABEL: Record<JourneyStage, string> = {
  new: 'New match',
  saved: 'Saved',
  asking: 'Asking for a referral',
  talking: 'In conversation',
  referred: 'Referral agreed',
  applying: 'Ready to apply',
  applied: 'Applied',
};

/** One stop on a drawn route. `agreed` is a finished stop that is good news: someone will refer the person. */
export interface Waypoint {
  label: string;
  detail?: string;
  state: 'done' | 'agreed' | 'now' | 'todo' | 'skipped';
  /** The part of the page this stop leads to, where the stops are links. */
  target?: string;
}

/**
 * A stable key for a vacancy, so one job found by search, saved from its page and applied to on the company's site is
 * still one job. LinkedIn addresses carry the job's number in two shapes (`/jobs/view/123/` and `?currentJobId=123`).
 */
export function jobKey(url: string): string {
  const id = url.match(/linkedin\.com\/jobs\/view\/(?:[^\/?#]*-)?(\d+)/)?.[1] ?? url.match(/[?&]currentJobId=(\d+)/)?.[1];
  if (id) return `li:${id}`;
  try {
    const u = new URL(url);
    /*
     * Some sites name the job in the query, not the path: every Google Jobs listing is google.com/search, which
     * made all of them one job on the Jobs list (15 Dec 2026: five Google jobs found, "1 to decide").
     */
    for (const param of ['htidocid', 'jk', 'vjk', 'gh_jid']) {
      const v = u.searchParams.get(param);
      if (v) return `${`${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}`.toLowerCase()}?${param}=${v}`;
    }
    return `${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

const ANSWERED: NetworkContact['state'][] = ['pending', 'requesting', 'messaging', 'messaged'];

function referralOf(people: NetworkContact[], job: ReferralJob | undefined): ReferralSummary {
  const referred = people.filter(p => p.outcome === 'referred');
  const replied = people.filter(p => p.outcome === 'replied' || (p.thread ?? []).some(m => !m.mine));
  const champion = referred[0]?.name ?? replied[0]?.name;
  return {
    asked: !!job || people.some(p => p.state !== 'found' && p.state !== 'skipped'),
    searching: !!job && job.finishedAt === undefined && !job.waiting,
    picking: !!job?.picking,
    people: people.filter(p => p.state !== 'skipped').length,
    toApprove: people.filter(p => p.state === 'review' && !p.approved).length,
    waiting: people.filter(p => ANSWERED.includes(p.state) && !p.outcome).length,
    replied: replied.length,
    referred: referred.length,
    declined: people.filter(p => p.outcome === 'declined').length,
    ...(champion ? { champion } : {}),
  };
}

function stageOf(j: Pick<JobJourney, 'appliedAt' | 'queued' | 'saved' | 'referral'>): JourneyStage {
  if (j.appliedAt) return 'applied';
  if (j.referral.referred) return 'referred';
  if (j.referral.replied) return 'talking';
  if (j.queued) return 'applying';
  if (j.referral.asked) return 'asking';
  if (j.saved) return 'saved';
  return 'new';
}

function nextOf(j: Omit<JobJourney, 'next'>): NextStep {
  const r = j.referral;
  // A finished referral search waits for the person to pick who to contact, whatever stage the job is at.
  if (r.picking && !r.toApprove)
    return {
      kind: 'pick',
      label: 'Pick who to contact',
      why: `${r.people} ${r.people === 1 ? 'person' : 'people'} found at ${j.company}. Nothing is sent until you pick.`,
    };
  switch (j.stage) {
    case 'applied':
      // Applying is not the end of the referral half: drafts may wait for approval and people may still be searched.
      // These used to be hidden behind "Track the outcome" once a job was applied (12 Dec 2026).
      if (r.toApprove)
        return {
          kind: 'approve',
          label: `Approve ${r.toApprove} message${r.toApprove === 1 ? '' : 's'}`,
          why: 'You applied. Nothing is sent to the people found there until you approve it.',
        };
      if (!j.outcome && r.asked && !r.replied && (r.searching || r.waiting))
        return {
          kind: 'wait',
          label: 'Track the outcome',
          why: r.searching
            ? `You applied. Finding people at ${j.company} who can refer you.`
            : `You applied. Waiting on ${r.waiting} ${r.waiting === 1 ? 'person' : 'people'} at ${j.company}.`,
        };
      return j.outcome
        ? { kind: 'track', label: 'Update status', why: `You marked this ${j.outcome === 'interviewing' ? 'as interviewing' : j.outcome}.` }
        : {
            kind: 'track',
            label: 'Track the outcome',
            why: r.champion
              ? `Let ${r.champion} know you applied, then mark interviews or offers here.`
              : 'Mark interviews or offers here.',
          };
    case 'referred':
      return {
        kind: 'apply',
        label: 'Apply now',
        why: `${r.champion ?? 'Someone'} agreed to refer you. Apply now and tell them once it is sent.`,
      };
    case 'talking':
      return {
        kind: 'reply',
        label: 'Apply now',
        why: `${r.champion ?? 'Someone'} replied. Keep the conversation going, and apply when you are ready.`,
      };
    case 'applying':
      return { kind: 'apply', label: 'Apply now', why: 'In your apply queue. Referral Scout fills the form; you press Submit.' };
    case 'asking':
      if (r.toApprove)
        return {
          kind: 'approve',
          label: `Approve ${r.toApprove} message${r.toApprove === 1 ? '' : 's'}`,
          why: 'Nothing is sent until you approve it.',
        };
      return {
        kind: 'wait',
        label: 'Apply now',
        why: r.searching
          ? 'Looking for people who can refer you. You can apply now or wait for a reply.'
          : r.waiting
            ? `Waiting on ${r.waiting} ${r.waiting === 1 ? 'person' : 'people'}. You can apply now or wait for a reply.`
            : 'No answer yet. You can apply now or wait for a reply.',
      };
    case 'saved':
      return { kind: 'decide', label: 'Apply now', why: 'Apply directly, or ask someone there for a referral first.' };
    default:
      return { kind: 'apply', label: 'Apply now', why: 'Apply directly, ask someone there for a referral first, or save it for later.' };
  }
}

/** The heading over `why`: only a scored job is said to match. */
export const matchHeading = (j: Pick<JobJourney, 'fit'>): string =>
  typeof j.fit === 'number' ? 'Why it matches you' : 'How it compares with your search';

export interface JourneyInput {
  network: Pick<NetworkState, 'contacts' | 'jobSearch' | 'referralJobs' | 'saved' | 'applyQueue'>;
  /** Applications sent with the panel's help, newest first. */
  history?: readonly { title: string; company: string; url: string; at: number }[] | undefined;
}

/** Every job the person has met, one entry each, most actionable first. */
export function journeys({ network, history = [] }: JourneyInput): JobJourney[] {
  const byKey = new Map<string, Omit<JobJourney, 'stage' | 'next' | 'referral' | 'people'> & { referralJob?: ReferralJob }>();
  const upsert = (url: string, seed: { title: string; company: string; location?: string }, at: number) => {
    const key = jobKey(url);
    let j = byKey.get(key);
    if (!j) {
      j = {
        key,
        url,
        title: seed.title,
        company: seed.company,
        location: seed.location ?? '',
        easyApply: false,
        saved: false,
        queued: false,
        touchedAt: at,
      };
      byKey.set(key, j);
    }
    if (!j.title && seed.title) j.title = seed.title;
    if (!j.company && seed.company) j.company = seed.company;
    if (!j.location && seed.location) j.location = seed.location;
    j.touchedAt = Math.max(j.touchedAt, at);
    return j;
  };

  // While a new search runs, the last one's undecided jobs wait in `carried`: they stay on screen meanwhile.
  const found: FoundJob[] = [...(network.jobSearch?.found ?? []), ...(network.jobSearch?.carried ?? [])];
  for (const f of found) {
    if (f.closed) continue;
    const j = upsert(f.url, f, f.postedAt ?? network.jobSearch?.startedAt ?? 0);
    j.fromSearch = true;
    if (isScored(f)) j.fit = f.fit;
    // Saved before 0.76.1, with a degree word as the whole reason: say what the title says instead.
    const why = f.fitSource === 'specialization' ? unscoredReason(f.title, f.forRoles ?? [], f.matched) : f.why;
    if (why) j.why = why;
    if (isScored(f) || f.forRoles?.length) j.order = orderFit(f);
    if (f.signals?.easyApply) j.easyApply = true;
    if (f.postedAt) j.postedAt = f.postedAt;
    if (f.signals?.applied) j.appliedAt = j.appliedAt ?? network.jobSearch?.startedAt ?? 1;
  }
  for (const s of (network.saved ?? []) as SavedItem[]) {
    if (s.type !== 'job') continue;
    // A saved job's subtitle reads "Company · Location".
    const [subCompany = '', subLocation = ''] = s.subtitle.split(' · ');
    const j = upsert(s.url, { title: s.title, company: s.company || subCompany, location: subLocation }, s.savedAt);
    j.saved = true;
    j.savedAt = s.savedAt;
    if (s.note) j.note = s.note;
    if (s.status && s.status !== 'saved') {
      j.appliedAt = j.appliedAt ?? s.statusAt ?? s.savedAt;
      if (s.status !== 'applied') j.outcome = s.status;
    }
  }
  for (const r of network.referralJobs ?? []) {
    const j = upsert(r.url, r, r.addedAt);
    j.referralJob = r;
    if (r.fitNote && !j.why) j.why = r.fitNote;
    if (r.applied) j.appliedAt = r.applied;
  }
  for (const url of network.applyQueue ?? []) {
    const j = byKey.get(jobKey(url));
    if (j) j.queued = true;
  }
  for (const h of history) {
    const j = byKey.get(jobKey(h.url)) ?? upsert(h.url, h, h.at);
    j.appliedAt = Math.max(j.appliedAt ?? 0, h.at);
  }

  const peopleByKey = new Map<string, NetworkContact[]>();
  for (const p of network.contacts) {
    if (!p.referralJob) continue;
    const key = jobKey(p.referralJob);
    peopleByKey.set(key, [...(peopleByKey.get(key) ?? []), p]);
  }

  const out: JobJourney[] = [];
  for (const { referralJob, ...j } of byKey.values()) {
    const people = peopleByKey.get(j.key) ?? [];
    const referral = referralOf(people, referralJob);
    const touchedAt = Math.max(j.touchedAt, ...people.map(p => Math.max(p.outcomeAt ?? 0, p.messagedAt, p.requestedAt)));
    const partial = { ...j, people, referral, touchedAt };
    const stage = stageOf(partial);
    const full = { ...partial, stage };
    out.push({ ...full, next: nextOf(full) });
  }
  return out.sort((a, b) => urgency(b) - urgency(a) || (b.order ?? 0) - (a.order ?? 0) || b.touchedAt - a.touchedAt);
}

/** How much a job is waiting on the person right now. Things only they can unblock come first. */
export function urgency(j: JobJourney): number {
  const base: Record<JourneyStage, number> = { referred: 90, talking: 80, applying: 70, asking: 40, saved: 35, new: 30, applied: 0 };
  return base[j.stage] + (j.next.kind === 'approve' ? 25 : 0);
}

/** The groups the screens show, in order. Each job is in exactly one. */
export const GROUPS = [
  {
    id: 'act',
    label: 'Needs you',
    hint: 'A referral agreed, a reply, a message to approve, or an application queued.',
    stages: ['referred', 'talking', 'applying'],
  },
  { id: 'new', label: 'To decide', hint: 'Apply, ask for a referral, or save for later.', stages: ['new', 'saved'] },
  { id: 'asking', label: 'Asking for a referral', hint: 'People at the company are being contacted.', stages: ['asking'] },
  { id: 'applied', label: 'Applied', hint: 'Sent. Track interviews and offers here.', stages: ['applied'] },
] as const satisfies readonly { id: string; label: string; hint: string; stages: readonly JourneyStage[] }[];
export type GroupId = (typeof GROUPS)[number]['id'];
/** A job waiting for the person's approval needs them too, whatever its stage, so it counts under "Needs you". */
export const groupOf = (j: JobJourney): GroupId =>
  j.next.kind === 'approve' && j.stage !== 'applied'
    ? 'act'
    : GROUPS.find(g => (g.stages as readonly JourneyStage[]).includes(j.stage))!.id;

/** Which milestones are done, current or still to come, for the three-step track. */
export function milestoneStates(j: JobJourney): ('done' | 'now' | 'todo' | 'skipped')[] {
  const save: 'done' | 'todo' | 'skipped' = j.saved ? 'done' : j.stage === 'new' ? 'todo' : 'skipped';
  const ref: 'done' | 'now' | 'todo' | 'skipped' =
    j.referral.referred || j.referral.replied ? 'done' : j.referral.asked ? 'now' : j.appliedAt ? 'skipped' : 'todo';
  const apply: 'done' | 'now' | 'todo' = j.appliedAt ? 'done' : j.stage === 'referred' || j.stage === 'applying' ? 'now' : 'todo';
  return [save, ref, apply];
}

/**
 * The job as a route: from where the person found it, through someone inside, to the company. Exactly one stop is
 * "now" until the job is applied to. A job nobody was asked about has not lost a step, so its middle stop only counts
 * as skipped once the person has moved on to applying.
 */
export function waypoints(j: JobJourney, ago: (at: number) => string): Waypoint[] {
  const [, ref, apply] = milestoneStates(j);
  const { referral: r } = j;
  const talking = !j.appliedAt && ref === 'done' && !r.referred;
  const middle: Waypoint['state'] = r.referred
    ? 'agreed'
    : talking || ref === 'now'
      ? 'now'
      : ref === 'todo' && apply === 'now'
        ? 'skipped'
        : ref!;
  const last: Waypoint['state'] = apply === 'now' && middle === 'now' ? 'todo' : apply!;
  const start: Waypoint['state'] = middle === 'todo' && last === 'todo' ? 'now' : 'done';
  return [
    {
      label: j.saved ? 'Saved' : 'Found',
      detail: j.saved && j.savedAt ? ago(j.savedAt) : j.postedAt ? `Posted ${ago(j.postedAt)}` : start === 'now' ? 'Yours to decide' : '',
      state: start,
    },
    r.champion
      ? { label: r.champion, detail: r.referred ? 'Will refer you' : 'Replied to you', state: middle }
      : { label: 'Someone inside', detail: r.asked ? referralLine(r) : 'Not asked, optional', state: middle },
    {
      label: j.company || 'The company',
      detail: j.appliedAt ? `Applied ${ago(j.appliedAt)}` : j.queued ? 'In your apply queue' : 'Not applied yet',
      state: last,
    },
  ];
}

/** Short status line for a milestone, e.g. "2 asked · 1 replied". */
export function referralLine(r: ReferralSummary): string {
  if (!r.asked) return 'Not asked';
  if (r.referred) return `${r.champion ?? 'Someone'} will refer you`;
  if (r.replied) return `${r.champion ?? 'Someone'} replied`;
  if (r.toApprove) return `${r.toApprove} to approve`;
  if (r.searching && !r.people) return 'Finding people…';
  return (
    [r.people ? `${r.people} ${r.people === 1 ? 'person' : 'people'}` : '', r.waiting ? `${r.waiting} waiting` : '']
      .filter(Boolean)
      .join(' · ') || 'Asked'
  );
}

/* ---------- the selected job, shared by the side panel and the dashboard ---------- */

/**
 * Both surfaces are pages of the same extension, so they share `localStorage` and each hears the other's writes
 * through the `storage` event. Picking a job on the dashboard therefore shows it in the side panel, and the reverse.
 */
export const SELECTED_JOB_KEY = 'rs-selected-job';
export function readSelectedJob(): string {
  try {
    return localStorage.getItem(SELECTED_JOB_KEY) ?? '';
  } catch {
    return '';
  }
}
export function writeSelectedJob(key: string): void {
  try {
    if (key) localStorage.setItem(SELECTED_JOB_KEY, key);
    else localStorage.removeItem(SELECTED_JOB_KEY);
  } catch {
    // Private windows can refuse storage; the selection then lasts for this page only.
  }
}

/* ---------- the five steps of filling one application ---------- */

/** The parts of a fill session the step guide reads; structurally a subset of the background's `ApplySession`. */
export interface GuideSession {
  stage: string;
  ask: unknown[];
  leftForYou: unknown[];
  filled: { ok: boolean; confidence: string }[];
  hasNext: boolean;
  hasSubmit: boolean;
}
/**
 * Which of the five steps (open, fill, answer, check, submit) the application in a tab is on, counted from 0.
 * Questions for the person come before checking, and Submit is only "now" on the form's last page.
 */
export function guideStep(s: GuideSession | null | undefined): { now: number; questions: number; toCheck: number } {
  if (!s) return { now: 0, questions: 0, toCheck: 0 };
  const busy = ['reading', 'opening', 'thinking', 'filling', 'moving'].includes(s.stage);
  const questions = s.ask.length + s.leftForYou.length;
  const toCheck = s.filled.filter(f => !f.ok || f.confidence === 'low').length;
  const final = s.hasSubmit && !s.hasNext && s.stage === 'review';
  const now = busy ? 1 : questions ? 2 : toCheck ? 3 : final ? 4 : s.hasNext ? 1 : 3;
  return { now, questions, toCheck };
}

/**
 * The application this tab just sent, when the session for it is over: the newest entry in the history, sent in the
 * last half hour, and this tab is on the same site or on a thank-you page. Without this, closing the card on a
 * "Thank you for applying" page put "Fill this application" right back, as if nothing had been sent.
 */
export function justApplied<H extends { url: string; at: number }>(d: { url: string; history: H[] }, now = Date.now()): H | null {
  const last = d.history[0];
  if (!last || now - last.at > 30 * 60_000) return null;
  const hostOf = (u: string): string => {
    try {
      return new URL(u).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  };
  const confirmation = /\/(thank|thanks|thank-?you|confirm|confirmation|success|submitted|complete|completed|applied)\b/i.test(
    (() => {
      try {
        return new URL(d.url).pathname;
      } catch {
        return '';
      }
    })(),
  );
  const sameSite = !!hostOf(d.url) && hostOf(d.url) === hostOf(last.url);
  return confirmation || sameSite ? last : null;
}

/*
 * A finished search is an inbox, not a gate.
 *
 * Until December 2026 a finished search stayed "your turn" for as long as a single job it found was left in the list:
 * Home showed only "See the new jobs", the pill said "Your turn", the toolbar kept a badge, and a new search wiped the
 * list. Someone who looked at the results and applied to two of them could not move on without deciding on all the
 * rest. Now the list is something to work through at the person's pace: it is "your turn" only until they have looked
 * at it once, every job can be set aside with "Not for me", and a new search keeps whatever is still undecided.
 */

/** Jobs from the search list the person has not acted on: not applied, saved, queued, or asked about. */
export function undecidedFound(network: JourneyInput['network']): FoundJob[] {
  const search = network.jobSearch;
  if (!search) return [];
  const list = search.status === 'finding' ? (search.carried ?? []) : search.found;
  const open = new Set(
    journeys({ network })
      .filter(j => j.stage === 'new')
      .map(j => j.key),
  );
  return list.filter(f => !f.closed && open.has(jobKey(f.url)));
}

export interface SearchInbox {
  /** Jobs the last search found that are still open. */
  found: number;
  /** Of those, the ones not acted on yet. */
  undecided: number;
  /** True while a finished search has not been looked at: the only time it is the person's turn. */
  unseen: boolean;
  finishedAt?: number;
}
export function searchInbox(network: JourneyInput['network']): SearchInbox | null {
  const search = network.jobSearch;
  if (!search || search.status === 'finding') return null;
  const found = search.found.filter(f => !f.closed).length;
  const undecided = undecidedFound(network).length;
  return {
    found,
    undecided,
    unseen: undecided > 0 && !search.seenAt,
    ...(search.finishedAt ? { finishedAt: search.finishedAt } : {}),
  };
}

/**
 * The ids a job's description is kept under: the search's own id for it (`google:…`, `naukri:…`), and LinkedIn's
 * job number for a LinkedIn link. Descriptions are read while the search runs and kept in `job-descriptions`.
 */
export function descriptionIds(s: NetworkState, j: Pick<JobJourney, 'key' | 'url'>): string[] {
  const ids: string[] = [];
  const found = (s.jobSearch?.found ?? []).find(f => jobKey(f.url) === j.key);
  if (found?.id) ids.push(found.id);
  const linkedin = /\/jobs\/view\/(?:[^/?#]*-)?(\d+)/.exec(j.url)?.[1] ?? /[?&]currentJobId=(\d+)/.exec(j.url)?.[1];
  if (linkedin) ids.push(linkedin);
  return ids;
}
