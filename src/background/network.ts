import { searchOutcome } from '../shared/referral-progress';
import { devLog, devScope } from '../shared/devlog';
import { z } from 'zod';
import { LINKEDIN_JOBS_KEY, linkedinJobsOn } from '../shared/job-sites';
import { jobKey, searchInbox } from '../shared/journey';
import {
  legacyNoteTemplate,
  profileUrl,
  fitNote,
  ACCEPTANCE_SWEEP,
  directMessage,
  DAY,
  MAX_REVIEW_QUEUE,
  SHORTLIST_BACKLOG,
  defaultSettings,
  emptyNetwork,
  networkKey,
  networkProfileSchema,
  nextContact,
  renderNote,
  introduction,
  withinActiveHours,
  type NetworkState,
  type NetworkContact,
  repliesFrom,
  inConversation,
  releaseStuckMessages,
  recommendedPicks,
  QUIET_CHAT_DAYS,
  countSearch,
  pickable,
  dueReminders,
} from '../shared/network';
import { classify, geoFor, normalizeCompany, planSearch, companyOf } from '../shared/targeting';
import { deriveRunSummary } from '../shared/run-summary';
import { companyFromCurrent } from '../parsers/network';
import { read, write, mutate } from '../storage/state';
import { acquire, release, renew } from './lease';
import {
  humanizeCompanyName,
  humanizeJobTitle,
  referralAsk,
  referralNote,
  referralPlan,
  referralSearchUrl,
  rankReferral,
  schoolsOf,
  type ReferralJob,
  pickCompany,
  type referralJobInput,
} from '../shared/referral';
import {
  employmentIntent,
  employmentMismatch,
  companyPlanPrompt,
  fallbackTitles,
  fill,
  planFromReply,
  planPrompt,
  rulesPlan,
  scoreJob,
  shortlist,
  HELD_BACK_SHOWN,
  MAX_PAGES_PER_TERM,
  PAGE_CEILING,
  PRETICKED,
  rankPrompt,
  rankFromReply,
  clampDescription,
  RANK_ONE_PASS,
  RANK_TARGET,
  PRIORITY_FIT,
  type JobRank,
  type FoundJob,
  sizeForType,
  sizeOf,
  strategiesFromReply,
  withRecruiters,
  mergeFoundJob,
  type CompanyStrategy,
} from '../shared/jobsearch';
import { matchSpecializations, SPECIALIZATIONS } from '../shared/specializations';
import { seekerEvidence, suggestSpecializationsFromProfile, type SeekerSource } from '../shared/seeker';
import { extractJson } from '../parsers/json';
import {
  networkCommand,
  networkTab,
  readyNetworkTab,
  closeWorkWindow,
  readPagesInParallel,
  PARALLEL_PAGES,
  holdTab,
  showHeldTab,
} from './network-browser';
import { prepareIntroduction, prepareInvitation } from './network-ai';
import { askAi } from './ai';
import { appendOutreachWhy, anonymizeRecipientKey } from './outreach-ledger';
import { validateOutboundMessage } from '../shared/outreach-validator';
import { PLATFORM_LIMITS } from '../shared/race';
import { perContactAllowed } from '../shared/ai-budget';
import { aiBudget } from './ai-budget-store';
import { publishActiveMission } from '../shared/progress-store';
import { hashText, registry, searchAll, type Health, type RawJobCard, type SourceRun, type SourceId } from '../connectors/job-sources';
import { isJobSiteUrl, readJobSiteDescription, signedInSiteAdapters } from './job-sites';
import { workerCeiling } from './memory-governor';
import { loadSeenIndex, markPresented, markReposts, triageFound } from './job-memory';

/** Saved settings with defaults filled in. Templates are the default for the first note; v0.10.0 briefly defaulted to ChatGPT, so existing installs are moved back once. A later choice is kept. */
function settingsOf(s: NetworkState): NonNullable<NetworkState['settings']> {
  return {
    ...defaultSettings,
    ...s.settings,
    roles: s.settings?.roles?.length ? s.settings.roles : [s.target],
    ...(s.aiDefaultV3 ? {} : { aiMode: 'template' as const }),
    ...(!s.noteV2 && s.settings?.noteTemplate === legacyNoteTemplate ? { noteTemplate: defaultSettings.noteTemplate } : {}),
    ...(s.hoursV2 ? {} : { activeHours: null }),
    // The default went from 15 to 30 a day; an install still on the old default follows it once, a chosen value is kept.
    // The old default caps are cleared once (no limits of the extension's own); a number someone chose is kept.
    ...(!s.limitsV3 && (s.settings?.dailyInvites === 15 || s.settings?.dailyInvites === 30) ? { dailyInvites: null } : {}),
    ...(!s.limitsV3 && s.settings?.weeklyInvites === 80 ? { weeklyInvites: null } : {}),
    ...(!s.limitsV3 && s.settings?.dailyMessages === 20 ? { dailyMessages: null } : {}),
  };
}
/**
 * People set aside before 0.70.0 with LinkedIn's raw timeout ("LinkedIn took too long to respond…") get words that say
 * what to do. Try again is safe for them: it reads the chat or the profile first and never sends twice.
 */
function plainTimeouts(contacts: NetworkContact[]): NetworkContact[] {
  for (const p of contacts)
    if (p.state === 'attention' && /took too long to respond/i.test(p.reason))
      p.reason =
        'LinkedIn stopped responding last time, so it is not clear whether anything went out. Press Try again: the chat or profile is checked first, and nothing is ever sent twice.';
  return contacts;
}
export async function getNetwork(): Promise<NetworkState> {
  const old = await read<NetworkState>(networkKey);
  if (!old) return emptyNetwork();
  // In-place legacy migration removes old binary CV caches without deleting history.
  const cv = old.cv
    ? {
        ...old.cv,
        name: old.cv.name,
        type: old.cv.type,
        text: old.cv.text || '',
        characterCount: old.cv.characterCount ?? old.cv.text?.length ?? 0,
      }
    : null;
  if (cv && 'data' in cv) delete (cv as typeof cv & { data?: unknown }).data;
  return { ...old, cv, settings: settingsOf(old), contacts: plainTimeouts(releaseStuckMessages(old.contacts ?? [])) };
}
function announceImportantStatus(previous: string | undefined, next: string | undefined): void {
  if (!next || next === previous) return;
  const important =
    /your linkedin profile is saved|jobs found at|no matching jobs were found|your turn:|message is ready for your approval|messages are ready for your approval|could not|not signed in|different linkedin account|failed|interrupted|needs your attention/i.test(
      next,
    );
  if (!important) return;
  const title =
    /jobs found at/i.test(next) || /no matching jobs/i.test(next)
      ? 'Job search update'
      : /your linkedin profile is saved/i.test(next)
        ? 'LinkedIn profile imported'
        : /your turn:|approval|attention/i.test(next)
          ? 'Referral Scout needs you'
          : 'Referral Scout update';
  try {
    const tone = /could not|failed|interrupted|not signed in|different linkedin/i.test(next)
      ? 'error'
      : /no matching jobs/i.test(next)
        ? 'info'
        : 'success';
    const message = { kind: 'ui.toast', tone, title, message: next };
    const system = (): void => {
      // Only important milestones reach the operating system, and only when no extension surface acknowledged
      // the floating toast. This avoids duplicate notifications while the person is actively using the product.
      if (chrome.notifications?.create)
        void chrome.notifications
          .create(`referral-scout-${Date.now()}`, {
            type: 'basic',
            iconUrl: chrome.runtime.getURL('icons/icon128.png'),
            title,
            message: next.slice(0, 240),
            priority: 1,
          })
          .catch(() => undefined);
    };
    void chrome.runtime
      .sendMessage(message)
      .then(response => {
        if (!(response as { shown?: boolean } | undefined)?.shown) system();
      })
      .catch(system);
  } catch {
    /* Tests and restricted browser contexts may not expose notification APIs. */
  }
}

/**
 * Drops people who were skipped more than two months ago.
 *
 * The whole outreach record is re-serialized on every mutation and there are close to a hundred mutation sites, so
 * a contact list that only ever grows is paid for on every tick of the engine. Skipped people are dead ends by
 * definition; they are kept long enough for the UI to still explain what happened. This runs once per
 * service-worker generation rather than inside `updateNetwork`, because pruning during a live mutation can remove
 * the very contact an operation is working on.
 */
export async function pruneSkippedContacts(now = Date.now()): Promise<number> {
  let dropped = 0;
  await updateNetwork(current => {
    const kept = current.contacts.filter(p => {
      if (p.state !== 'skipped') return true;
      const at = Math.max(p.messagedAt ?? 0, p.requestedAt ?? 0, p.addedAt ?? 0);
      return !at || now - at < 60 * DAY; // undated records cannot be aged out, so they stay
    });
    dropped = current.contacts.length - kept.length;
    if (dropped) current.contacts = kept;
    return current;
  });
  return dropped;
}
export async function updateNetwork(fn: (s: NetworkState) => NetworkState): Promise<NetworkState> {
  const previous = await read<NetworkState>(networkKey).catch(() => undefined);
  const state = await mutate<NetworkState>(networkKey, old => {
    const base = old ?? emptyNetwork();
    base.actions = (base.actions ?? []).filter(a => Date.now() - a.at < 35 * DAY); // limits only look back 7 days
    const cv = base.cv
      ? {
          ...base.cv,
          name: base.cv.name,
          type: base.cv.type,
          text: base.cv.text || '',
          characterCount: base.cv.characterCount ?? base.cv.text?.length ?? 0,
        }
      : null;
    if (cv && 'data' in cv) delete (cv as typeof cv & { data?: unknown }).data;
    const before = base.status;
    const settings = settingsOf(base);
    // One-time: drafts still waiting for approval were written with the old closing line; write them again.
    if (!base.noteV2 && base.profile)
      for (const p of base.contacts ?? [])
        if (p.state === 'review' && p.approvalKind === 'connect' && settings.aiMode === 'template')
          p.invitationNote = renderNote(settings, base.target, p, base.profile.name);
    const next = fn({ ...base, cv, settings });
    next.noteV2 = true;
    next.aiDefaultV3 = true;
    next.paceV2 = true;
    next.hoursV2 = true;
    next.limitsV2 = true;
    next.limitsV3 = true;
    // Every new status line is also kept in a short activity log the side panel can show.
    if (next.status && next.status !== before)
      next.log = [
        ...(next.log ?? []),
        {
          at: Date.now(),
          text: next.status,
          kind: /attention|could not|not signed in|usage limit|paused|limit reached|failed|interrupted|different linkedin account/i.test(
            next.status,
          )
            ? ('warn' as const)
            : /saved|sent|started|confirmed|accepted|recovered|validated/i.test(next.status)
              ? ('ok' as const)
              : ('info' as const),
        },
      ].slice(-500);
    const derived = deriveRunSummary(next);
    if (derived) next.lastRun = derived;
    return next;
  });
  void showTurn(state);
  void syncMissionFromNetwork(state);
  void notifyRunMilestone(previous, state);
  announceImportantStatus(previous?.status, state.status);
  return state;
}

function notifyRunMilestone(prev: NetworkState | undefined, curr: NetworkState): void {
  if (typeof chrome === 'undefined' || !chrome.notifications?.create) return;
  if (prev?.jobSearch?.status === 'finding' && curr.jobSearch?.status === 'choosing') {
    const count = curr.jobSearch.found.length;
    void chrome.notifications
      .create('rs-discovery-complete', {
        type: 'basic',
        iconUrl: 'icons/icon128.png',
        title: count ? `Found ${count} matching ${count === 1 ? 'job' : 'jobs'}` : 'Job search finished',
        message: count
          ? 'Open Referral Scout to see the best matches first. Apply, ask for a referral, or set aside any of them, at your own pace.'
          : 'No matching jobs were found this time. Open Referral Scout to adjust your titles or location.',
      })
      .catch(() => undefined);
    return;
  }
  const prevOpen = (prev?.referralJobs ?? []).filter(j => j.finishedAt === undefined).length;
  const currOpen = (curr.referralJobs ?? []).filter(j => j.finishedAt === undefined).length;
  if (prev && prevOpen > 0 && currOpen === 0 && (curr.referralJobs ?? []).length > 0) {
    const people = curr.contacts.filter(p => !!p.referralJob && ['shortlisted', 'review', 'connected'].includes(p.state)).length;
    void chrome.notifications
      .create('rs-referrers-complete', {
        type: 'basic',
        iconUrl: 'icons/icon128.png',
        title: people ? `${people} ${people === 1 ? 'referrer' : 'referrers'} ready` : 'Referrer search finished',
        message: people
          ? 'Review drafts or apply to your shortlisted jobs in Referral Scout.'
          : 'You can still apply directly to your shortlisted jobs in Referral Scout.',
      })
      .catch(() => undefined);
  }
}

function syncMissionFromNetwork(s: NetworkState): Promise<unknown> {
  const pending = turnCount(s);
  if (s.jobSearch?.status === 'finding') {
    const r = s.jobSearch.ranking;
    const totalTerms = s.plan?.terms.length ?? 0;
    const pct = r?.total
      ? Math.max(10, Math.min(98, Math.round((r.done / r.total) * 100)))
      : totalTerms
        ? Math.max(10, Math.min(95, Math.round((s.jobSearch.cursor / totalTerms) * 100)))
        : 28;
    return publishActiveMission({
      currentStage: 'job_search',
      activeRoute: 'jobs',
      stageLabel: r ? 'Scoring LinkedIn Jobs' : 'Scanning LinkedIn Jobs',
      liveSummary: `${s.jobSearch.found.length} jobs found${r ? ` · scored ${r.done}/${r.total}` : ''}`,
      percent: pct,
      active: true,
      pendingBlockerCount: pending,
      recommendedSurface: 'linkedin_tab',
    });
  }
  const inbox = searchInbox(s);
  if (inbox?.unseen) {
    return publishActiveMission({
      currentStage: 'job_shortlist',
      activeRoute: 'jobs',
      stageLabel: 'Shortlisting Matched Jobs',
      liveSummary: `${inbox.undecided} roles ready for review`,
      percent: 72,
      active: true,
      pendingBlockerCount: pending,
      recommendedSurface: 'workbench',
    });
  }
  const waitingReferrals = (s.referralJobs ?? []).some(j => !j.finishedAt);
  if (pending > 0 || s.active || waitingReferrals) {
    return publishActiveMission({
      currentStage: pending > 0 ? 'referrals_turn' : 'outreach_running',
      activeRoute: pending > 0 ? 'referrals' : 'people',
      stageLabel: pending > 0 ? 'Waiting on Your Pick' : 'Finding & Messaging Referrers',
      liveSummary: s.status || `${pending} items waiting for review`,
      percent: pending > 0 ? 78 : 85,
      active: Boolean(s.active || waitingReferrals),
      pendingBlockerCount: pending,
      recommendedSurface: 'linkedin_tab',
    });
  }
  return publishActiveMission({
    currentStage: 'overview',
    activeRoute: 'overview',
    stageLabel: 'Campaign Ready',
    liveSummary: s.status || 'Open Dashboard or Side Panel to continue',
    percent: s.profile ? 100 : 25,
    active: false,
    pendingBlockerCount: 0,
    recommendedSurface: 'workbench',
  });
}
/** How many things are waiting for the person: approvals, people needing attention, a question, companies to choose. */
export function turnCount(s: NetworkState): number {
  if (s.paused) return 0;
  const approvals = s.contacts.filter(p => p.state === 'review' && !p.approved).length,
    attention = s.contacts.filter(p => p.state === 'attention').length,
    questions = (s.referralJobs ?? []).filter(j => j.waiting && j.finishedAt === undefined).length,
    choose = searchInbox(s)?.unseen ? 1 : 0;
  return approvals + attention + questions + choose + dueReminders(s).length;
}
let shownTurn = -1;
/**
 * The toolbar icon shows a count while something waits for the person, so they notice it with the panel closed
 * (choosing companies, approving messages, answering a question), and the icon's tooltip says what it is.
 */
async function showTurn(s: NetworkState): Promise<void> {
  const n = turnCount(s);
  if (n === shownTurn || typeof chrome === 'undefined' || !chrome.action?.setBadgeText) return;
  shownTurn = n;
  await chrome.action.setBadgeText({ text: n ? String(Math.min(n, 99)) : '' }).catch(() => undefined);
  await chrome.action.setBadgeBackgroundColor?.({ color: '#d97706' })?.catch(() => undefined);
  await chrome.action
    .setTitle({ title: n ? `Referral Scout: ${n} ${n === 1 ? 'thing needs' : 'things need'} you` : 'Open Referral Scout' })
    .catch(() => undefined);
}
let running: Promise<void> | null = null,
  controller: AbortController | null = null;
export async function pauseNetwork(reason = 'Paused. Your saved people and progress are kept.'): Promise<void> {
  // Remember what was running, once: a second pause (or an error after a pause) must not overwrite it.
  await updateNetwork(s => ({
    ...s,
    ...(s.paused ? {} : { resumeTo: { active: s.active, ...(s.scope ? { scope: s.scope } : {}) } }),
    active: false,
    paused: true,
    revision: s.revision + 1,
    status: reason,
  }));
  controller?.abort();
  // -1 means "no LinkedIn tab": Chrome rejects a negative tab id before any promise exists, so it is never passed on.
  const tab = await read<number>('network-tab');
  if (typeof tab === 'number' && tab >= 0)
    await Promise.resolve()
      .then(() => chrome.tabs.sendMessage(tab, { kind: 'network.cancel' }))
      .catch(() => undefined);
  await closeWorkWindow().catch(() => undefined); // nothing runs while paused, so the background window goes away too
}
/** Aborts and awaits any active outreach/search tick and resets badge state before wiping local data. */
export async function resetNetworkRuntime(): Promise<void> {
  await pauseNetwork('Deleting local data…');
  await running?.catch(() => undefined);
  again = false;
  worked = false;
  await showTurn(emptyNetwork());
}
export async function currentRun(revision: number, signal: AbortSignal): Promise<NetworkState> {
  signal.throwIfAborted();
  const s = await getNetwork();
  if (!s.active || s.revision !== revision) throw new Error('Outreach was paused.');
  return s;
}
export async function recoverNetwork(): Promise<void> {
  await updateNetwork(s => {
    for (const p of s.contacts) {
      if (p.state === 'requesting') {
        // Look at the profile again: Pending means it went out, otherwise it is sent then. Never twice.
        p.attemptedAt = s.intent?.at ?? Date.now();
        p.state = 'review';
        p.approvalKind = 'connect';
        p.approved = true;
        p.retryAfter = Date.now() + 60000;
        p.reason = 'The browser stopped during this invitation. Checking whether it went out; it will not be sent twice.';
      } else if (p.state === 'messaging') {
        p.state = 'attention';
        p.reason = 'The browser stopped while this message was being sent. Open the conversation to check; it will not be sent again.';
      }
    }
    s.intent = null;
    s.status = 'Picked up after an interruption. Outreach continues.';
    return s;
  });
}
/**
 * A contact is worked on for a while (its profile opened, a message drafted, an invitation sent) from a copy taken
 * when the work began. Meanwhile the person may have changed the same contact in the panel (marked "Will refer me",
 * edited the draft, approved it) or a check may have recorded an acceptance. Saving the whole copy back would erase
 * those changes, so only the fields this work actually changed are written onto the stored contact.
 */
const snapshots = new WeakMap<NetworkContact, NetworkContact>();
function remember(p: NetworkContact): void {
  snapshots.set(p, structuredClone(p));
}
export function mergeContact(stored: NetworkContact, worked: NetworkContact, before: NetworkContact | undefined): NetworkContact {
  if (!before) return worked;
  const next: Record<string, unknown> = { ...stored };
  const a = before as unknown as Record<string, unknown>,
    b = worked as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (JSON.stringify(a[key]) === JSON.stringify(b[key])) continue;
    if (b[key] === undefined) delete next[key];
    else next[key] = b[key];
  }
  return next as unknown as NetworkContact;
}
async function saveContact(person: NetworkContact): Promise<void> {
  const before = snapshots.get(person);
  await updateNetwork(s => {
    s.contacts = s.contacts.map(p => {
      if (p.url !== person.url) return p;
      // Skipped by the person while this work ran: their decision stands.
      if (p.state === 'skipped' && before?.state !== 'skipped') return p;
      return mergeContact(p, person, before);
    });
    s.intent = null;
    return s;
  });
  remember(person);
}
function permittedCompany(name: string, s: NetworkState): boolean {
  const settings = s.settings ?? defaultSettings,
    low = name.toLowerCase();
  return (
    !settings.companyExclusions.some(c => low.includes(c.toLowerCase())) &&
    (!settings.companyAllowlist.length || settings.companyAllowlist.some(c => low.includes(c.toLowerCase())))
  );
}
const PER_COMPANY = 3; // never pile several invitations onto one company
const KIND_LABEL = { campus: 'campus recruiters', recruiter: 'recruiters', leader: 'team leaders', founder: 'founders' } as const;
async function discover(s: NetworkState, signal: AbortSignal): Promise<void> {
  const roles = s.settings?.roles ?? [s.target];
  const plan = planSearch(roles, s.location, s.searchCursor);
  if (!plan) {
    await updateNetwork(c => ({
      ...c,
      searchCursor: 0,
      nextDiscoveryAt: Date.now() + 6 * 3600000,
      status:
        'Every search for your current targets has been checked. Add roles or change the location to find more people; searching starts over in 6 hours.',
    }));
    return;
  }
  const url = new URL('https://www.linkedin.com/search/results/people/');
  url.searchParams.set('keywords', plan.combo.keywords);
  url.searchParams.set('page', String(plan.page));
  // LinkedIn's own degree filter: 2nd and 3rd+ can be invited; 1st-degree people are already connections and can be messaged straight away.
  url.searchParams.set('network', JSON.stringify(['F', 'S', 'O']));
  url.searchParams.set('origin', 'FACETED_SEARCH');
  const geo = geoFor(s.location);
  if (geo) url.searchParams.set('geoUrn', JSON.stringify([geo])); // LinkedIn's Locations filter
  const label = `${KIND_LABEL[plan.combo.kind]} for ${plan.combo.role} (page ${plan.page})`;
  await note(s, `Searching LinkedIn for ${label}…`);
  await updateNetwork(c => {
    countSearch(c);
    return c;
  });
  const tab = await networkTab(url.href, signal);
  const { people, limited } = readSearch(await networkCommand(tab, { action: 'search' }, signal));
  if (limited) {
    // Shown, not assumed: the tab stays as LinkedIn left it, for the person to read.
    await holdTab(tab);
    await updateNetwork(c => ({
      ...c,
      nextDiscoveryAt: Date.now() + 6 * 3600000,
      status: 'LinkedIn showed a search-limit notice on the search page. The tab is kept open so you can see it.',
    }));
  }
  await currentRun(s.revision, signal);
  let added = 0,
    rejected = 0;
  await updateNetwork(current => {
    if (!current.active || current.revision !== s.revision) return current;
    const perCompany = new Map<string, number>();
    for (const c of current.contacts) {
      const n = normalizeCompany(c.companyName ?? companyOf(c.headline) ?? '');
      if (n) perCompany.set(n, (perCompany.get(n) ?? 0) + 1);
    }
    for (const person of people) {
      if (person.url === current.profile?.url || current.contacts.some(c => c.url === person.url)) continue;
      const direct = person.degree === 1;
      const verdict = classify(
        { headline: person.headline, location: person.location, ...(person.degree && !direct ? { degree: person.degree } : {}) },
        { roles: current.settings?.roles ?? [current.target], location: current.location },
      );
      if (!verdict) {
        rejected++;
        continue;
      }
      // LinkedIn's own "Current: Recruiter at X" line is more reliable than guessing the employer from the headline.
      const company = companyFromCurrent(person.current) ?? verdict.company;
      const key = normalizeCompany(company ?? '');
      if (key && (perCompany.get(key) ?? 0) >= PER_COMPANY) {
        rejected++;
        continue;
      }
      if (!permittedCompany(company ?? person.headline, current)) {
        rejected++;
        continue;
      }
      if (key) perCompany.set(key, (perCompany.get(key) ?? 0) + 1);
      current.contacts.push({
        ...person,
        reason: direct ? `${verdict.reason}. Already your connection, so a message can go straight to them.` : verdict.reason,
        score: verdict.score + (direct ? 15 : 0),
        category: verdict.category,
        ...(direct ? { direct: true } : {}),
        state: direct ? 'connected' : 'shortlisted',
        addedAt: Date.now(),
        requestedAt: 0,
        checkedAt: 0,
        messagedAt: 0,
        message: '',
        ...(company ? { companyName: company } : {}),
      });
      added++;
    }
    current.searchCursor++;
    current.nextDiscoveryAt = Date.now() + (people.length ? 20000 : 45000) + Math.floor(Math.random() * 20000);
    current.status = `Searched ${label}: saved ${added} new ${added === 1 ? 'person' : 'people'}, skipped ${rejected} that did not fit.`;
    return current;
  });
}
const PENDING_EXPIRY = 30 * DAY,
  OWNER_RECHECK = 6 * 3600000;
/**
 * The search for one job is complete (or was stopped): everyone found waits in a pick list, with Referral Scout's
 * choice ticked, and nothing is sent until the person presses Contact. `send` skips the list and queues the choice at
 * once, for the person's own "only the people I know" decision, which is already a choice of who to ask.
 */
export function queueBest(current: NetworkState, job: ReferralJob, send = false): void {
  const chosen = new Set(recommendedPicks(current.contacts, job));
  const open = current.contacts.filter(p => p.referralJob === job.url && pickable(p));
  for (const p of open) {
    if (send && chosen.has(p.url)) {
      p.state = p.direct ? 'connected' : 'shortlisted';
      p.auto = true;
      delete p.recommended;
      continue;
    }
    p.state = 'found';
    delete p.auto;
    if (chosen.has(p.url)) p.recommended = true;
    else delete p.recommended;
  }
  if (send || !open.length) delete job.picking;
  else job.picking = true;
}
const jobRowSchema = z.object({
  id: z.string().regex(/^\d+$/),
  title: z.string(),
  company: z.string(),
  location: z.string(),
  insight: z.string(),
  promoted: z.boolean().optional(),
  /** What the card itself said: already applied, poster reading applications, how old the posting is. */
  signals: z
    .object({
      applied: z.boolean().optional(),
      viewed: z.boolean().optional(),
      saved: z.boolean().optional(),
      easyApply: z.boolean().optional(),
      activelyReviewing: z.boolean().optional(),
      earlyApplicant: z.boolean().optional(),
      verified: z.boolean().optional(),
      postedAgeMs: z.number().nonnegative().optional(),
    })
    .optional(),
});
/** One step of a job search per turn: first the plan (once per set of target roles), then one LinkedIn job search per planned title. */
/** LinkedIn sometimes shows its own "Verify in 2 minutes" prompt where the headline is; that is not something to tell ChatGPT about the person. */
const headlineOf = (s: NetworkState): string => {
  const h = s.profile?.headline ?? '';
  return /^verify\b|verification/i.test(h) ? '' : h;
};
/** Everything the extension holds about the seeker's own background: the full LinkedIn profile and the CV. */
const profileSource = (s: NetworkState): SeekerSource => ({
  headline: headlineOf(s),
  location: s.profile?.location,
  about: s.profile?.about,
  sections: s.profile?.sections,
  rawText: s.profile?.rawText,
  cvText: s.cv?.text,
});
/* Planning prompts wait at most 40 s for ChatGPT to accept the question and 2 minutes in all; each stage is shown as it happens. */
const AI_STAGES: Record<string, string> = {
  queued: 'opening ChatGPT',
  tab_opened: 'ChatGPT page is loading',
  send_clicked: 'question sent',
  user_turn_verified: 'question received',
  assistant_streaming: 'ChatGPT is writing its answer',
  completion_verified: 'answer finished, reading it',
  response_extracted: 'answer read',
};
/*
 * Limits for the three background calls that ask ChatGPT to judge rather than to format: planning the search,
 * ranking a batch of jobs against the person's background, and planning who to approach at a company.
 *
 * `thinking` is asked for and not assumed. `askChatGpt` only turns thinking on when `limits.thinking` is set --
 * left undefined it falls through to `!!limits?.thinking`, which is false -- and this object never set it, so
 * every one of these ran in the instant mode. Ranking sixteen jobs against a CV is the single hardest judgement
 * the extension makes and it was the one being asked off the cuff. `thinkingAllowed` still caps the request by
 * plan, so a free account is unaffected and only Go and Plus actually get it.
 *
 * Thinking answers take longer to come back, so the ceiling moves with it rather than timing out the very call
 * it was asked for.
 */
/** Developer mode: the job search a ChatGPT call belongs to, and its step (the title's number; ranking comes last). */
let devSearch: { run: string; step?: number } | undefined;
const planLimits = (what: string, thinking = true) => ({
  ...(devSearch ? { dev: { ...devSearch, title: what } } : {}),
  startMs: 40_000,
  totalMs: thinking ? 180_000 : 120_000,
  thinking,
  onStage: (stage: string): void => {
    const label = AI_STAGES[stage];
    if (label) void updateNetwork(c => ({ ...c, status: `${what}: ${label}…` })).catch(() => undefined);
  },
});
/** Job descriptions already read, by job id, so a repeat search does not open the same job pages again. */
const DESC_CACHE = 'job-descriptions',
  // How many retries in a row may come back empty before the batch stops retrying: a run of empty pages is a
  // changed page shape, not a slow render, and each further attempt costs a page load to learn the same thing.
  RETRY_GIVE_UP = 3,
  DESC_TTL = 14 * DAY,
  DESC_KEEP = 300;
/**
 * How many descriptions to gather straight from the results page, per page of results and per whole search.
 *
 * Reading them here is close to free: the list is already open and selecting a card swaps the detail pane in
 * place, so nothing navigates, where the ranking pass pays a full page load per job. The budget is the shortlist
 * cap rather than a round number, because the ranking pass reads the shortlist and `shortlist` returns at most
 * `MAX_COMPANIES * 2` jobs. Harvesting more cannot be used; harvesting fewer sends the ranking pass back to the
 * slow path. Whatever is gathered lands in the same fourteen-day cache the ranking pass reads.
 *
 * WHICH cards are taken matters more than how many, and getting it wrong is what made this feel broken. The
 * ranking pass reads the shortlist: the best-scoring job per company, taken across every page of every term.
 * Harvesting the first cards of a page instead gathered a different set — several jobs from one company where
 * the shortlist keeps one, and nothing at all from any page after the budget ran out — so the ranking pass found
 * little of what it needed in the cache and re-read it a page load at a time. Selection here now mirrors the
 * shortlist: score order, one company at a time. The score needs only the card (title, insight, promoted), so
 * this costs nothing beyond what was already parsed.
 */
const HARVEST_PER_PAGE = 100,
  HARVEST_PER_SEARCH = 1000;
/**
 * The most one page of LinkedIn results gets to show its descriptions (19 Dec 2026, the person's choice). A
 * working list reads a description in about a second, so 25 jobs take well under this. Running over it means
 * something is wrong on the page, most often LinkedIn having signed the person out.
 */
const LIST_READ_MS = 90_000;
/** Said when the list read ran out of time; it names a sign-out so the search stops and waits for the person. */
const LIST_STUCK =
  'LinkedIn did not show the job descriptions within 1.5 minutes. The LinkedIn tab is left open for you: check it, you may have been signed out. Sign in there, then start the search again.';
type DescCache = Record<string, { text: string; closed?: boolean; at: number }>;
async function saveDescriptions(cache: DescCache): Promise<void> {
  const fresh = Object.entries(cache)
    .filter(([, v]) => Date.now() - v.at < DESC_TTL)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, DESC_KEEP);
  await write(DESC_CACHE, Object.fromEntries(fresh));
}
/* ---------- LinkedIn as a registered source adapter ---------- */
/**
 * The production LinkedIn search, behind the source-adapter contract.
 *
 * It used to sit here as a direct `networkTab` + `networkCommand` pair, with the adapter layer in
 * `connectors/job-sources` fully written, tested, and called from nowhere but its own test file. Two
 * implementations of one job is how they drift: the adapter grew pagination and a health model that the product
 * never got. This is now the only path, so a second source is a registry entry rather than a second engine.
 *
 * `collect` is the one piece that cannot live in the connector layer: it needs the work window and the content
 * script. It loads one result page and reads its cards. Everything above it — which terms, how many pages, when a
 * term is exhausted, how duplicates are dropped — belongs to the adapter and is testable without a browser.
 */
const collectLinkedinCards = (
  onPage: (page: number, count: number) => Promise<unknown> | void,
  harvest: { left: number; companies: Set<string> },
  rank: (row: { title: string; insight: string; promoted?: boolean | undefined }) => number,
): ((url: string, query: unknown, signal: AbortSignal) => Promise<RawJobCard[]>) => {
  let page = 0;
  return async (url, _query, signal) => {
    void _query;
    const tab = await networkTab(url, signal);
    const rows = z.array(jobRowSchema).parse(await networkCommand(tab, { action: 'jobs' }, signal));
    await onPage(page++, rows.length);
    /*
     * Gather the descriptions now, while this page of results is the page on screen.
     *
     * They used to be fetched much later, by the ranking pass, one tab and one full page load per job. Doing it
     * here costs no navigation at all — the cards are right there and selecting one swaps the pane beside them —
     * and the ranking pass then finds almost everything it needs already cached.
     *
     * Failure is not worth stopping a search over: the ranking pass can still open anything missing the old way,
     * so a harvest that fails leaves the search exactly as well off as it was before this existed.
     */
    if (harvest.left > 0 && rows.length) {
      // Score order, one company at a time: the same two rules the shortlist applies, so what is gathered here is
      // what the ranking pass will ask for. A company is only struck off once a description actually came back,
      // so a card that refuses to render does not quietly take its company's place in the budget.
      const want = Math.min(HARVEST_PER_PAGE, harvest.left);
      const heldCache: DescCache = (await read<DescCache>(DESC_CACHE).catch(() => undefined)) ?? {};
      const byId = new Map<string, string>();
      const wanted: string[] = [];
      const onThisPage = new Set<string>();
      for (const row of rows
        .map((row, at) => ({ row, at, score: rank(row) }))
        .sort((a, b) => b.score - a.score || a.at - b.at)
        .map(x => x.row)) {
        if (wanted.length >= want) break;
        // Every job on the page is read now (15 Dec 2026), not one per company; only a description read in the
        // last fourteen days is skipped.
        const held = heldCache[row.id];
        if (held && Date.now() - held.at < DESC_TTL && (held.text || held.closed)) continue;
        const key = normalizeCompany(row.company);
        if (key) {
          onThisPage.add(key);
          byId.set(row.id, key);
        }
        wanted.push(row.id);
      }
      let stuck = false;
      try {
        const gathered = z
          .array(z.object({ id: z.string(), text: z.string().default(''), closed: z.boolean().optional() }))
          .parse(await networkCommand(tab, { action: 'jobTexts', ids: wanted }, signal, LIST_READ_MS));
        // Not one description out of several: the page is not the results list it was a moment ago.
        if (wanted.length >= 3 && !gathered.some(g => g.text || g.closed)) stuck = true;
        const cache: DescCache = (await read<DescCache>(DESC_CACHE)) ?? {};
        let kept = 0;
        for (const entry of gathered) {
          if (!entry.text && !entry.closed) continue; // not on this page, or it would not render
          cache[entry.id] = {
            text: clampDescription(entry.text),
            ...(entry.closed ? { closed: true } : {}),
            at: Date.now(),
          };
          const key = byId.get(entry.id);
          if (key) harvest.companies.add(key);
          kept++;
        }
        if (kept) {
          harvest.left -= kept;
          await saveDescriptions(cache).catch(() => undefined);
        }
      } catch (error) {
        if (signal.aborted) throw error;
        stuck = true; // ran past LIST_READ_MS, or the page stopped answering
      }
      if (stuck) {
        // The tab is kept exactly as it is and brought forward, so the person can see what LinkedIn is showing.
        await holdTab(tab).catch(() => undefined);
        await showHeldTab(tab).catch(() => undefined);
        throw new Error(LIST_STUCK);
      }
    }
    return rows.map(r => ({
      sourceJobId: r.id,
      title: r.title,
      company: r.company,
      location: r.location,
      url: `https://www.linkedin.com/jobs/view/${r.id}/`,
      snippet: r.insight,
      /*
       * The card's own age, handed over as text so `toJob` dates it the same way it dates every other source.
       * Without this `postedAt` was never set for a LinkedIn job, so "Sort: Newest" had nothing to sort by and a
       * posting from two months ago was presented exactly like one from an hour ago.
       */
      ...(r.signals?.postedAgeMs !== undefined ? { postedAt: Date.now() - r.signals.postedAgeMs } : {}),
      ...(r.signals?.easyApply ? { extra: { easyApply: 'true' } } : {}),
      ...(r.signals
        ? {
            signals: {
              ...(r.signals.applied ? { applied: true } : {}),
              ...(r.signals.viewed ? { viewed: true } : {}),
              ...(r.signals.saved ? { saved: true } : {}),
              ...(r.signals.activelyReviewing ? { activelyReviewing: true } : {}),
              ...(r.signals.earlyApplicant ? { earlyApplicant: true } : {}),
              ...(r.signals.verified ? { verified: true } : {}),
            },
          }
        : {}),
      // `extra` is the contract's place for a board's own flags. The promoted flag drives `PROMOTED_PENALTY`
      // downstream, so it has to survive the round trip through the canonical card shape.
      ...(r.promoted ? { extra: { promoted: 'true' } } : {}),
    }));
  };
};

/**
 * LinkedIn reports ready without a probe of its own. A sign-in check would cost a tab navigation on every search
 * to learn what the search itself reveals a moment later, and an unnecessary page load is exactly the traffic this
 * extension is careful about. A real failure surfaces as the run's own error instead.
 */
const linkedinHealth = async (): Promise<Health> => ({
  state: 'ready',
  message: 'Searching LinkedIn in your own signed-in session.',
  lastCheckedAt: Date.now(),
});

/** A card as the adapter returns it, back in the shape the existing ranking and shortlist pipeline expects. */
const cardToFound = (
  card: RawJobCard,
  term: string,
  roles: string[],
  terms: string[],
  source: { id: string; name: string } = { id: 'linkedin', name: 'LinkedIn' },
): FoundJob => {
  const promoted = card.extra?.promoted === 'true';
  const insight = card.snippet ?? '';
  return {
    // Another board's number is kept apart from LinkedIn's, so Naukri's 301225 is never mistaken for LinkedIn's.
    id: source.id === 'linkedin' ? (card.sourceJobId ?? hashText(card.url)) : `${source.id}:${card.sourceJobId ?? hashText(card.url)}`,
    ...(source.id === 'linkedin' ? {} : { source: source.id, sourceName: source.name }),
    url: card.url,
    title: card.title,
    company: card.company,
    location: card.location ?? '',
    insight,
    term,
    forRoles: [...roles],
    ...(card.postedAt ? { postedAt: card.postedAt } : {}),
    ...(card.signals || card.extra?.easyApply
      ? { signals: { ...(card.signals ?? {}), ...(card.extra?.easyApply === 'true' ? { easyApply: true } : {}) } }
      : {}),
    picked: false,
    ...(promoted ? { promoted } : {}),
    score: scoreJob({ title: card.title, insight, ...(promoted ? { promoted } : {}) }, roles, terms),
  };
};

/** How many pages to walk per term: the person's setting if they have one, clamped to the hard ceiling. */
const pagesPerTerm = (s: NetworkState): number => {
  const wanted = s.settings?.jobPages;
  if (typeof wanted !== 'number' || !Number.isFinite(wanted)) return MAX_PAGES_PER_TERM;
  return Math.max(1, Math.min(Math.round(wanted), PAGE_CEILING));
};

/**
 * Description hashes for listings already read, so identity resolution can tell a reposted opening from a fresh one
 * and spot a description that has changed. Only listings whose page has actually been read have one; a job card
 * carries no description, so most candidates arrive without a hash and are matched on the stronger signals instead.
 */
const hashesFrom = (cache: DescCache): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [id, entry] of Object.entries(cache)) if (entry?.text) out[id] = hashText(entry.text);
  return out;
};

/** The job search step under way, so "Stop here and choose" can cut it off instead of waiting for it to end. */
let searchStep: AbortController | null = null;
/**
 * Cuts off the job search step that is running: the title being searched on every site, the descriptions being
 * read, or the ranking call. The search's own state (set by the caller) then says what comes next: the list is
 * ranked from what was found, or shown straight away when ranking was what was stopped. Until 13 Dec 2026 the
 * button only marked the search to stop after the current title, which on three sites took over a minute, and the
 * person pressed it four times thinking it had not worked.
 */
export function cutJobSearchStep(): void {
  searchStep?.abort(new Error('Stopped by you.'));
}
async function findJobsStep(s: NetworkState, signal: AbortSignal): Promise<void> {
  const step = new AbortController();
  const onTick = (): void => step.abort(signal.reason);
  signal.addEventListener('abort', onTick, { once: true });
  searchStep = step;
  try {
    await findJobsStepInner(s, step.signal);
  } catch (error) {
    // Cut off by the person: not a failure. The next step builds the list from what was found.
    if (!(step.signal.aborted && !signal.aborted)) throw error;
  } finally {
    signal.removeEventListener('abort', onTick);
    if (searchStep === step) searchStep = null;
    // Calls made after the search (planning referrals, writing notes) are not part of it.
    devSearch = undefined;
    devScope.current = undefined;
  }
}
async function findJobsStepInner(s: NetworkState, signal: AbortSignal): Promise<void> {
  const roles = s.settings?.roles?.length ? s.settings.roles : [s.target],
    search = s.jobSearch!;
  // Developer mode: every entry of this search goes in one folder, named by when it started (kept across restarts).
  const devRun = `search-${new Date(search.startedAt).toISOString().slice(0, 16).replace(/[:T]/g, '-')}`;
  devSearch = { run: devRun, step: s.plan ? search.cursor : 0 };
  devScope.current = devSearch;
  // A plan from ChatGPT made before notes carried a line of background is made again once, to get that line.
  if (!s.plan || s.plan.forRoles !== roles.join('|') || (s.plan.source === 'chatgpt' && s.plan.background === undefined)) {
    await note(
      s,
      'Planning your search: asking ChatGPT for similar job titles (up to 3 minutes; a built-in list is used if it does not answer)…',
    );
    let plan = rulesPlan(roles),
      why = '';
    try {
      plan = planFromReply(
        extractJson(
          await askAi(
            planPrompt(
              roles,
              s.location,
              `${headlineOf(s)}. ${(s.cv?.text || s.profile?.about || '').slice(0, PLATFORM_LIMITS.planAboutChars)}`,
            ),
            signal,
            'LEGACY',
            s.profile!.url,
            '',
            planLimits('Planning your search'),
          ),
        ),
        roles,
      );
    } catch (error) {
      why = error instanceof Error ? error.message : String(error);
      if (signal.aborted) throw error;
    }
    void devLog({
      kind: 'search-plan',
      title: `${plan.source} · ${plan.terms.length} titles`,
      run: devRun,
      body: { roles, location: s.location, employmentType: s.settings?.employmentType, plan, chatGptUnavailable: why || undefined },
    });
    await updateNetwork(c => ({
      ...c,
      plan,
      status:
        plan.source === 'chatgpt'
          ? `Search planned with ChatGPT. Job titles to search: ${plan.terms.join(', ')}.`
          : `ChatGPT was not available (${why.slice(0, 110) || 'no reply'}), so the built-in plan is used. Job titles to search: ${plan.terms.join(', ')}.`,
    }));
    return;
  }
  const term = s.plan.terms[search.cursor];
  if (term === undefined) {
    /*
     * Discovery memory, before ranking rather than after.
     *
     * This is the fix for repeat exposure. Until now the only history consulted here was `referralJobs` — the jobs
     * the person ticked — so a job they looked at and walked away from had nothing recording that it had ever been
     * shown, and came back in every later search. `triageFound` checks what was actually presented.
     *
     * It runs before the ranking pass on purpose: reading and scoring a job description costs a page load and a
     * ChatGPT call, and spending either on a job about to be hidden is waste the person pays for in time.
     *
     * `referralJobs` stays in the `shortlist` call below. It answers a different question — which companies are
     * already being worked — and removing it would resurrect jobs already in the referral pipeline.
     */
    const descCacheForMemory: DescCache = (await read<DescCache>(DESC_CACHE)) ?? {};
    const seenIndex = await loadSeenIndex();
    const memory = triageFound(search.found, seenIndex, {
      ...(search.includeSeen ? { includeSeen: true } : {}),
      descriptionHashes: hashesFrom(descCacheForMemory),
    });
    for (const job of memory.fresh) {
      const verdict = memory.verdicts[job.id];
      if (verdict === 'possible-duplicate') job.seen = verdict;
      else delete job.seen;
    }
    const list = shortlist(memory.fresh, [], s.referralJobs ?? []);
    devSearch = { run: devRun, step: s.plan.terms.length };
    devScope.current = devSearch;
    void devLog({
      kind: 'screened',
      title: `${search.found.length} found · ${memory.held.length} held back as seen · ${list.length} to rank`,
      run: devRun,
      step: s.plan.terms.length,
      body: {
        found: search.found.length,
        summary: memory.summary,
        heldBackAsAlreadySeen: memory.held.map(h => ({ title: h.job.title, company: h.job.company, url: h.job.url, ...h.classification })),
        notShortlisted: memory.fresh
          .filter(f => !list.some(l => l.id === f.id))
          .map(f => ({ title: f.title, company: f.company, url: f.url, why: 'company already in your referral list, or a duplicate' })),
        toRank: list.map(f => ({ id: f.id, title: f.title, company: f.company, url: f.url, score: f.score, source: f.source })),
      },
    });
    // A repost that was held back still has its history brought forward, so it is never counted as a first sighting.
    await markReposts(memory.held).catch(() => undefined);
    // The seeker's own choice wins; until they make one, use what their full profile and CV say they hold.
    const chosenSpecs = s.settings?.specializations ?? [];
    const specs =
      s.settings?.specializationsChosen || chosenSpecs.length ? chosenSpecs : suggestSpecializationsFromProfile(profileSource(s));
    const specLabels = specs.length ? SPECIALIZATIONS.filter(x => specs.includes(x.id)).map(x => x.short) : [];
    const intent = employmentIntent(s.settings?.employmentType, roles);
    const drop = new Map<string, string>();
    const closedIds = new Set<string>();
    let why = '';

    if (list.length) {
      // Deep qualification ranking. Employment type is settled first (deterministic) so a batch never spends ChatGPT
      // on a wrong-type role. Then the FULL descriptions are read in small batches, each batch both removing adverts
      // and scoring fit; more batches are pulled, best-scored jobs first, until enough jobs are prioritised.
      if (intent !== 'any')
        for (const j of list) {
          const reason = employmentMismatch(j.title, intent);
          if (reason) drop.set(j.id, reason);
        }
      const candidates = list.filter(x => !drop.has(x.id)); // best organic score first
      // One pass for every plan: the best RANK_ONE_PASS jobs are read and ranked in a single thinking call.
      const maxBatches = 1;
      const total = Math.min(candidates.length, RANK_ONE_PASS);
      // The whole background - every LinkedIn section and the CV - so ChatGPT can weigh a degree against what the person has actually done.
      const evidence = seekerEvidence(profileSource(s));
      const cache: DescCache = (await read<DescCache>(DESC_CACHE)) ?? {};
      const stopRequested = async (): Promise<boolean> => !!(await read<NetworkState>(networkKey))?.jobSearch?.rankStop;
      const progress = (done: number): Promise<unknown> =>
        updateNetwork(c => {
          if (c.jobSearch?.status === 'finding') c.jobSearch.ranking = { done, total };
          return c;
        });
      let prioritized = 0,
        batch = 0,
        idx = 0,
        read_ = 0,
        stopped = false;
      await progress(0);
      while (!stopped && idx < candidates.length && batch < maxBatches && prioritized < RANK_TARGET) {
        signal.throwIfAborted();
        const slice = candidates.slice(idx, idx + total);
        idx += total;
        batch += 1;
        const descriptions: Record<string, string> = {};
        const attempted = new Set<string>(); // job ids whose description was read, or tried
        const keep = (job: FoundJob, res: { text?: string; closed?: boolean } | undefined): void => {
          if (res?.closed) {
            closedIds.add(job.id);
            drop.set(job.id, 'Not currently accepting applications.');
            cache[job.id] = { text: clampDescription(res.text ?? ''), closed: true, at: Date.now() };
            return;
          }
          if (!res?.text) return;
          descriptions[job.id] = clampDescription(res.text);
          cache[job.id] = { text: descriptions[job.id]!, at: Date.now() };
        };
        // Already read in an earlier search: no page needed.
        const toFetch: FoundJob[] = [];
        for (const job of slice) {
          const hit = cache[job.id];
          if (hit && Date.now() - hit.at < DESC_TTL) {
            if (hit.closed) {
              closedIds.add(job.id);
              drop.set(job.id, 'Not currently accepting applications.');
            } else {
              descriptions[job.id] = hit.text;
            }
            attempted.add(job.id);
            read_ += 1;
          } else if (!isJobSiteUrl(job.url)) {
            /*
             * A LinkedIn job's description is read inside the search list, beside the card, while the search runs.
             * Its own page is never opened one by one before ranking (the person's standing rule, 19 Dec 2026): a
             * job the list could not show is ranked on its title and what the card said.
             */
            attempted.add(job.id);
            read_ += 1;
          } else toFetch.push(job);
        }
        await progress(read_);
        // The rest are read PARALLEL_PAGES at a time, each in its own tab of the work window; the tabs close afterwards.
        if (toFetch.length) {
          await note(
            s,
            `Reading job descriptions to rank them against your qualifications: ${read_} of ${total} done, ${Math.min(PARALLEL_PAGES, toFetch.length)} at a time…`,
          );
          const byUrl = new Map(toFetch.map(job => [job.url, job]));
          await readPagesInParallel(
            toFetch.map(job => job.url),
            async (tab, url) =>
              isJobSiteUrl(url)
                ? await readJobSiteDescription(tab, signal)
                : ((await networkCommand(tab, { action: 'jobText', url }, signal)) as { text?: string; closed?: boolean } | undefined),
            signal,
            {
              // Pages on other job sites have no content script to wait for; they only need to finish loading.
              ready: async (tab, url, sig) => {
                if (!isJobSiteUrl(url)) return readyNetworkTab(tab, sig);
              },
              shouldStop: stopRequested,
              onDone: async (url, res) => {
                const job = byUrl.get(url)!;
                keep(job, res);
                attempted.add(job.id);
                read_ += 1;
                await progress(read_);
                await note(s, `Reading job descriptions to rank them against your qualifications: ${read_} of ${total} done…`);
              },
            },
          );
          /*
           * LinkedIn can hold back rendering in a hidden tab, so a page that came back empty gets one more try in
           * the main work tab, the one in front inside the work window.
           *
           * Two things keep this from becoming the invisible stall it once was. It says what it is doing: these
           * retries run one at a time in a single reused tab, and while they ran silently the panel kept showing
           * the last status, so a working engine looked frozen for minutes on end. And it gives up as a group:
           * when the first few in a row come back empty, the page shape has changed and the rest will be empty
           * too, so retrying all of them spends a page load each to learn the same thing. That is what happened
           * when the description block lost its stable key: every page came back empty, every one was retried,
           * and a batch spent about four silent minutes to end up ranking on titles alone.
           */
          // Only LinkedIn pages are retried: the retry reuses the LinkedIn work tab, and other sites render normally.
          const retries = toFetch.filter(
            job => attempted.has(job.id) && !descriptions[job.id] && !closedIds.has(job.id) && !isJobSiteUrl(job.url),
          );
          let emptyRun = 0;
          for (const [i, job] of retries.entries()) {
            if (await stopRequested()) break;
            if (emptyRun >= RETRY_GIVE_UP) {
              await note(
                s,
                `${retries.length - i} job descriptions could not be read; ranking those on their titles. This usually means LinkedIn changed the page.`,
              );
              break;
            }
            await note(s, `Re-reading a job description LinkedIn did not render: ${i + 1} of ${retries.length}…`);
            try {
              const tab = await networkTab(job.url, signal);
              keep(
                job,
                (await networkCommand(tab, { action: 'jobText', url: job.url }, signal)) as { text?: string; closed?: boolean } | undefined,
              );
            } catch (error) {
              if (signal.aborted) throw error; // still unreadable: ranked from its title alone
            }
            emptyRun = descriptions[job.id] ? 0 : emptyRun + 1;
          }
        }
        if (await stopRequested()) stopped = true;
        const readJobs = slice.filter(job => attempted.has(job.id) && !closedIds.has(job.id));
        await saveDescriptions(cache).catch(() => undefined);
        if (!readJobs.length) continue;
        // Stopped while reading: the list is shown now, ranked on what is known, without waiting minutes for ChatGPT.
        if (await stopRequested()) {
          why = 'Stopped by you before ranking.';
          break;
        }
        void devLog({
          kind: 'descriptions',
          title: `${readJobs.length} read for ranking`,
          run: devRun,
          step: s.plan.terms.length,
          body: readJobs.map(j => ({ id: j.id, title: j.title, company: j.company, url: j.url, description: descriptions[j.id] ?? '' })),
        });
        await note(
          s,
          `Asking ChatGPT to rank all ${readJobs.length} jobs against your background in one pass (thinking, up to 6 minutes)…`,
        );
        let batchRemove = new Map<string, string>(),
          rank = new Map<string, JobRank>();
        try {
          const raw = extractJson(
            await askAi(
              rankPrompt(readJobs, roles, s.location, s.settings?.employmentType, specLabels, descriptions, evidence, true),
              signal,
              'RANK_JOBS',
              s.profile!.url,
              '',
              { ...planLimits(`Ranking ${readJobs.length} jobs`), startMs: 90_000, totalMs: 6 * 60_000 },
            ),
          );
          ({ remove: batchRemove, rank } = rankFromReply(
            raw,
            readJobs.map(j => j.id),
            specLabels,
          ));
        } catch (error) {
          why = error instanceof Error ? error.message : String(error);
          if (signal.aborted) throw error;
        }
        void devLog({
          kind: 'ranked',
          title: `${rank.size} scored · ${batchRemove.size} removed${why ? ' · ChatGPT failed' : ''}`,
          run: devRun,
          step: s.plan.terms.length,
          body: {
            ...(why ? { chatGptError: why } : {}),
            removed: [...batchRemove].map(([id, reason]) => ({ id, title: readJobs.find(j => j.id === id)?.title, reason })),
            scores: [...rank].map(([id, r]) => ({ id, title: readJobs.find(j => j.id === id)?.title, ...r })),
          },
        });
        for (const job of readJobs) {
          if (batchRemove.has(job.id)) {
            drop.set(job.id, batchRemove.get(job.id)!);
            continue;
          }
          const r = rank.get(job.id);
          const byKeyword = matchSpecializations(`${job.title}\n${descriptions[job.id] ?? ''}`, specs);
          // ChatGPT's score weighs the whole background against the whole description, so it is trusted as given.
          // The keyword match only stands in when ChatGPT did not score this job (unavailable, or it skipped it).
          let fit: number | undefined = r?.fit;
          let basis = r && r.basis !== 'none' ? r.basis : undefined;
          if (!r && byKeyword.length) {
            fit = 75;
            basis = 'degree';
          }
          const quals = [...new Set([...(r?.quals ?? []), ...byKeyword])];
          if (fit !== undefined) job.fit = fit;
          else delete job.fit;
          if (r) job.fitSource = 'chatgpt';
          else if (byKeyword.length) job.fitSource = 'specialization';
          else delete job.fitSource;
          if (basis) job.basis = basis;
          if (quals.length) job.matched = quals;
          if (r?.why) job.why = r.why;
          else if (byKeyword.length) job.why = `The description asks for ${byKeyword.join(', ')}`;
          if (fit !== undefined && fit >= PRIORITY_FIT) {
            job.prioritized = true;
            prioritized += 1;
          }
        }
      }
    }

    const kept = list.filter(x => !drop.has(x.id));
    // Always order and preselect the best organic candidates, even when no manual specialisation was chosen.
    // ChatGPT still ranks against the full CV/LinkedIn evidence; if it is unavailable, the transparent title score
    // is only a provisional ordering, never presented as an assessed fit.
    kept.sort((a, b) => Number(!!b.prioritized) - Number(!!a.prioritized) || (b.fit ?? -1) - (a.fit ?? -1) || b.score - a.score);
    kept.forEach((j, i) => {
      j.picked = i < PRETICKED && (!!j.prioritized || j.score > 0);
    });
    void devLog({
      kind: 'search-result',
      title: `${kept.length} shown · ${drop.size} dropped`,
      run: devRun,
      step: s.plan.terms.length,
      body: {
        shown: kept.map((j, i) => ({
          rank: i + 1,
          title: j.title,
          company: j.company,
          url: j.url,
          source: j.source,
          fit: j.fit,
          fitSource: j.fitSource,
          prioritized: j.prioritized,
          picked: j.picked,
          titleScore: j.score,
          why: j.why,
          matched: j.matched,
        })),
        dropped: list.filter(x => drop.has(x.id)).map(x => ({ title: x.title, company: x.company, url: x.url, why: drop.get(x.id) })),
        closed: [...closedIds],
        ...(why ? { chatGptProblem: why } : {}),
      },
    });
    await updateNetwork(c => {
      const j = c.jobSearch;
      if (!j || j.status !== 'finding') return c;
      // The previous search's undecided jobs go back on the list, after the new ones, never twice.
      const fresh = new Set(kept.map(x => jobKey(x.url)));
      j.found = [...kept, ...(j.carried ?? []).filter(x => !fresh.has(jobKey(x.url)) && !kept.some(k => k.id === x.id))];
      delete j.carried;
      j.finishedAt = Date.now();
      delete j.seenAt;
      j.dropped = list.filter(x => drop.has(x.id)).map(x => ({ title: x.title, company: x.company, why: drop.get(x.id)! }));
      j.seen = memory.summary;
      j.heldBack = memory.held.slice(0, HELD_BACK_SHOWN).map(h => ({
        title: h.job.title,
        company: h.job.company,
        why: h.classification.reason,
        verdict: h.classification.verdict,
        url: h.job.url,
      }));
      j.status = 'choosing';
      delete j.ranking;
      delete j.rankStop;
      const closedCount = closedIds.size;
      const aiRemoved = drop.size - closedCount;
      const closedNote = closedCount
        ? ` Removed ${closedCount} closed ${closedCount === 1 ? 'job' : 'jobs'} not accepting applications.`
        : '';
      const checked = aiRemoved
        ? `${closedNote} ChatGPT removed ${aiRemoved} ${aiRemoved === 1 ? 'advert or poor match' : 'adverts or poor matches'}.`
        : why
          ? `${closedNote} ChatGPT could not check the list, so it is unfiltered.`
          : closedNote;
      const prioritizedCount = kept.filter(x => x.prioritized).length;
      const priorityNote = prioritizedCount ? ` ${prioritizedCount} fit your qualification and are at the top.` : '';
      const heldCount = memory.summary.suppressed;
      // When a search finds only jobs the person has already judged, saying "nothing found" would be a lie that
      // reads as a broken search. The count is what makes the empty list make sense.
      const seenNote = heldCount
        ? ` ${heldCount} ${heldCount === 1 ? 'was' : 'were'} already shown to you and ${heldCount === 1 ? 'is' : 'are'} not repeated here.`
        : '';
      c.status = j.found.length
        ? `${j.found.length} new ${j.found.length === 1 ? 'opportunity' : 'opportunities'} at ${j.found.length === 1 ? 'a company' : 'separate companies'}.${seenNote}${checked}${priorityNote} Open Jobs and confirm which ones to pursue.`
        : heldCount
          ? `No new opportunities this time.${seenNote} Open Jobs to review what was found before, or widen your target roles or location in Settings.`
          : 'No matching jobs were found. Try other target roles or a wider location in Settings.';
      return c;
    });
    /*
     * The one moment a listing becomes "presented" (State C): it is in the list the person was asked to choose from.
     *
     * Deliberately after the list is published, not before. A service worker that dies in the gap means a job is
     * offered twice, which costs a glance; recording first and dying before publishing would hide a job the person
     * never saw, which costs them the job. Replaying the same run id is a no-op, so the retry that follows a death
     * mid-write cannot double-count. Nothing is recorded while scraping, so an interrupted search marks nothing.
     */
    await markPresented(kept, String(search.startedAt), { descriptionHashes: hashesFrom(descCacheForMemory) }).catch(() => undefined);
    return;
  }
  const pages = pagesPerTerm(s);
  // Other job sites the person turned on and is signed in to search the same term in the same tick, queued behind
  // the shared tab ceiling. Sites that are off, signed out or no longer accessible are simply not in this list.
  const others = await signedInSiteAdapters().catch(() => []);
  // LinkedIn's job list can be switched off in "Search on", but only while another site is there to search instead.
  const storedLinkedin = await Promise.resolve()
    .then(() => chrome.storage.local.get(LINKEDIN_JOBS_KEY))
    .then(got => (got as Record<string, unknown> | undefined)?.[LINKEDIN_JOBS_KEY])
    .catch(() => undefined);
  const useLinkedin = linkedinJobsOn(storedLinkedin, others.length);
  const siteIds: SourceId[] = [...(useLinkedin ? (['linkedin'] as const) : []), ...others.map(a => a.id)];
  const where = !useLinkedin
    ? listNames(others.map(a => a.name))
    : others.length
      ? `LinkedIn and ${listNames(others.map(a => a.name))}`
      : 'LinkedIn jobs';
  await note(s, `Searching ${where} for “${term}” (${search.cursor + 1} of ${s.plan.terms.length})…`);
  /*
   * One term per engine tick, through the adapter registry.
   *
   * The tick model is kept deliberately: `cursor` is persisted, so a service worker that dies mid-search resumes
   * at the term it was on rather than starting the whole search again. The adapter is therefore handed a
   * single-term query and walks that term's pages, instead of being asked to loop every term in one call.
   */
  // One budget for the whole search run, so later terms cannot each spend a fresh allowance.
  /*
   * Companies whose description is already held, so a later term does not spend the budget on a company the
   * ranking pass can already read from the cache.
   *
   * It is built from the cache and not from the list of companies found, which is the distinction that matters:
   * a company can be found on an early page and never gathered, because the per-page cap stopped first. Striking
   * it off on sight would deny it a description for the rest of the search even though it may be exactly what
   * the shortlist keeps.
   */
  const heldDescriptions: DescCache = (await read<DescCache>(DESC_CACHE)) ?? {};
  const harvest = {
    left: Math.max(0, HARVEST_PER_SEARCH - (search.harvested ?? 0)),
    companies: new Set(
      search.found
        .filter(f => heldDescriptions[f.id])
        .map(f => normalizeCompany(f.company))
        .filter(Boolean),
    ),
  };
  const spendable = harvest.left;
  const adapters = registry({
    collectLinkedin: collectLinkedinCards(
      async (page, count) => {
        if (page > 0) await note(s, `“${term}”: reading page ${page + 1} of up to ${pages} (${count} more listings)…`);
      },
      harvest,
      row => scoreJob(row, roles, s.plan!.terms),
    ),
    linkedinHealth,
    others,
    enabled: siteIds,
  });
  // Tab sources queue behind the live worker ceiling, which is recomputed from free memory. One source today, but
  // the limit is what makes adding a second one safe rather than a cause of tab thrashing.
  const ceiling = await workerCeiling(0).catch(() => 1);
  let runs: SourceRun[] = [];
  try {
    // What the other job sites are asked for: their own filters do the first pass (LinkedIn's search is unchanged).
    const wanted = employmentIntent(s.settings?.employmentType, roles);
    const sitePrefs = {
      intern: wanted === 'internship',
      entry: wanted === 'internship' || roles.some(r => /\b(fresher|entry|graduate|junior|trainee|new grad|associate)\b/i.test(r)),
      days: 30,
    };
    void devLog({
      kind: 'search-query',
      title: `“${term}” · ${[...(useLinkedin ? ['LinkedIn'] : []), ...others.map(a => a.name)].join(', ')}`,
      run: devRun,
      step: search.cursor,
      body: {
        term,
        termNumber: search.cursor + 1,
        of: s.plan.terms.length,
        location: s.location,
        maxPages: pages,
        sitePrefs,
        sites: siteIds,
      },
    });
    runs = await searchAll(adapters, { terms: [term], location: s.location, maxPages: pages, sitePrefs }, signal, {
      tabConcurrency: Math.max(1, ceiling),
      // Reading every description on every page takes a few minutes per title; the 90-second default threw away
      // every listing LinkedIn had already read (15 Dec 2026).
      timeoutMs: 15 * 60_000,
    });
    for (const run of runs)
      void devLog({
        kind: 'listings',
        title: `“${term}” · ${run.source} · ${run.cards.length} listings · ${run.outcome}`,
        run: devRun,
        step: search.cursor,
        body: { source: run.source, outcome: run.outcome, error: run.error, health: run.health, tookMs: run.tookMs, listings: run.cards },
      });
  } catch (error) {
    if (signal.aborted) throw error;
    runs = [];
  }
  const linkedin = runs.find(r => r.source === 'linkedin');
  /*
   * `searchAll` turns a thrown adapter into a failed run so one source cannot end a search. Two failures still
   * have to escape: an aborted search, and an account-level problem such as LinkedIn demanding verification, which
   * no amount of retrying other terms will fix and which the person has to be told about.
   */
  if (linkedin?.error) {
    if (signal.aborted) throw new Error(linkedin.error);
    if (ACCOUNT_LEVEL.test(linkedin.error)) throw new Error(linkedin.error);
  }
  const cards = linkedin?.cards ?? [];
  const failure = linkedin && linkedin.outcome !== 'ok' ? linkedin : undefined;
  const otherRuns = runs.filter(r => r.source !== 'linkedin');
  const siteDescriptions: DescCache = {};
  const nameOf = new Map(others.map(a => [a.id as string, a.name]));
  await updateNetwork(c => {
    const j = c.jobSearch;
    if (!j || j.status !== 'finding') return c;
    const terms = c.plan?.terms ?? [];
    let added = 0,
      merged = 0,
      read = cards.length;
    for (const card of cards) {
      const outcome = mergeFoundJob(j.found, cardToFound(card, term, roles, terms));
      if (outcome === 'added') added++;
      else if (outcome === 'merged') merged++;
    }
    // LinkedIn first, so that a vacancy on both keeps the LinkedIn copy the referral pipeline can start from.
    const perSite: string[] = [];
    for (const run of otherRuns) {
      const name = nameOf.get(run.source) ?? run.source;
      read += run.cards.length;
      let siteAdded = 0;
      for (const card of run.cards) {
        const found = cardToFound(card, term, roles, terms, { id: run.source, name });
        // Google and Unstop hand over the whole description with the listing: kept, so ranking needs no page load.
        if (card.extra?.description && card.extra.description.length > 150)
          siteDescriptions[found.id] = { text: clampDescription(card.extra.description), at: Date.now() };
        const outcome = mergeFoundJob(j.found, found);
        if (outcome === 'added') siteAdded++;
        else if (outcome === 'merged') merged++;
      }
      added += siteAdded;
      perSite.push(run.outcome === 'ok' ? `${name} ${run.cards.length}` : `${name} unavailable`);
    }
    j.cursor++;
    j.harvested = (j.harvested ?? 0) + (spendable - harvest.left);
    const sites = perSite.length ? ` (LinkedIn ${cards.length}, ${perSite.join(', ')})` : '';
    const mergedNote = merged ? `, ${merged} also listed on another site` : '';
    // An empty result and a broken source read the same in a count, so the failure is named rather than implied.
    c.status = failure
      ? `“${term}” could not be read on LinkedIn: ${failure.health.message}${perSite.length ? ` Other sites: ${perSite.join(', ')}.` : ''} Moving on to the next title.`
      : `“${term}”: ${read} ${read === 1 ? 'listing' : 'listings'} read${sites}` +
        `${added === read ? '' : `, ${added} new`}${mergedNote}.`;
    return c;
  });
  if (Object.keys(siteDescriptions).length)
    await saveDescriptions({ ...((await read<DescCache>(DESC_CACHE)) ?? {}), ...siteDescriptions }).catch(() => undefined);
}
const listNames = (names: string[]): string =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
/** One ChatGPT prompt for every company still waiting for a plan: who is worth asking for a referral at each. */
async function planCompanies(s: NetworkState, jobs: ReferralJob[], signal: AbortSignal): Promise<void> {
  const roles = s.settings?.roles?.length ? s.settings.roles : [s.target];
  await note(s, `Asking ChatGPT who can refer you at ${jobs.length === 1 ? jobs[0]!.company : `${jobs.length} companies`}…`);
  let found = new Map<string, CompanyStrategy>(),
    why = '';
  try {
    found = strategiesFromReply(
      extractJson(
        await askAi(
          companyPlanPrompt(
            jobs.map(j => ({ company: j.company, title: j.title, size: j.sizeText, fit: j.fitNote })),
            roles,
            `${headlineOf(s)}. ${(s.cv?.text || s.profile?.about || '').slice(0, PLATFORM_LIMITS.planAboutChars)}`,
          ),
          signal,
          'LEGACY',
          s.profile!.url,
          '',
          planLimits('Planning who to ask'),
        ),
      ),
    );
  } catch (error) {
    why = error instanceof Error ? error.message : String(error);
    if (signal.aborted) throw error;
  }
  await updateNetwork(c => {
    let planned = 0;
    for (const j of c.referralJobs ?? [])
      if (jobs.some(x => x.url === j.url)) {
        j.strategyTried = true;
        const st = found.get(normalizeCompany(j.company));
        if (st) {
          j.strategy = st;
          planned++;
        }
      }
    c.status = planned
      ? `ChatGPT planned who to ask at ${planned} ${planned === 1 ? 'company' : 'companies'}.`
      : `ChatGPT was not available (${why.slice(0, 110) || 'no usable reply'}). Built-in rules by company size are used instead.`;
    return c;
  });
}
/** One search of a job's referral plan per turn; the next follows a few seconds later. */
async function referralScan(s: NetworkState, job: ReferralJob, signal: AbortSignal): Promise<void> {
  // A job taken from a search list: open the job itself once for its company page and LinkedIn's own suggested people.
  // (Only a LinkedIn job page can be opened here; a job applied for on a company's site goes straight to the company lookup.)
  // This also runs when the company page is already known (a job sent from the application panel brings it): the job
  // page is the only place LinkedIn lists its own "People you can reach out to", often a school alum.
  if (
    !job.infoTried &&
    !job.suggested?.length &&
    (!job.companyUrl || job.mode === 'referral') &&
    /^https:\/\/www\.linkedin\.com\/jobs\/view\//.test(job.url)
  ) {
    await note(s, `${job.company}: opening the ${job.title} job…`);
    const infoSchema = z.object({
      companyUrl: z.string().nullable(),
      location: z.string(),
      suggested: z.array(
        z.object({ url: z.string(), name: z.string(), headline: z.string(), degree: z.number().optional(), alum: z.boolean().optional() }),
      ),
    });
    const got: { info?: z.infer<typeof infoSchema> } = {};
    try {
      const tab = await networkTab(job.url, signal);
      got.info = infoSchema.parse(await networkCommand(tab, { action: 'jobInfo' }, signal));
    } catch (error) {
      const m = error instanceof Error ? error.message : String(error);
      if (signal.aborted || ACCOUNT_LEVEL.test(m)) throw error;
    }
    await updateNetwork(current => {
      const saved = current.referralJobs?.find(j => j.url === job.url),
        info = got.info;
      if (saved) {
        saved.infoTried = true;
        if (!saved.companyUrl && info?.companyUrl && /^https:\/\/www\.linkedin\.com\/company\/[^/?#]+\/$/.test(info.companyUrl))
          saved.companyUrl = info.companyUrl;
        if (info?.suggested.length)
          saved.suggested = info.suggested.slice(0, 10).map(p => ({
            url: p.url,
            name: p.name,
            headline: p.headline,
            ...(p.degree ? { degree: p.degree } : {}),
            ...(p.alum ? { alum: true } : {}),
          }));
        if (info?.location && !saved.location) saved.location = info.location;
      }
      return current;
    });
    return;
  }
  // The job did not give the company page: find it through LinkedIn's company search, so the Current company filter can still be used.
  if (!job.companyUrl && !job.lookupTried) {
    await note(s, `${job.company}: looking up the company page on LinkedIn…`);
    let url: string | null = null;
    try {
      const tab = await networkTab(
        `https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(job.company)}`,
        signal,
      );
      url = pickCompany(
        z
          .array(z.object({ name: z.string(), url: z.string(), lines: z.array(z.string()) }))
          .parse(await networkCommand(tab, { action: 'companies' }, signal)),
        job.company,
        job.location,
      );
    } catch (error) {
      const m = error instanceof Error ? error.message : String(error);
      if (signal.aborted || ACCOUNT_LEVEL.test(m)) throw error;
    }
    await updateNetwork(current => {
      const saved = current.referralJobs?.find(j => j.url === job.url);
      if (saved) {
        saved.lookupTried = true;
        if (url) saved.companyUrl = url;
        else
          current.status = `${job.company}: no LinkedIn company page with exactly that name. People are searched by name and kept only if they work there now.`;
      }
      return current;
    });
    return;
  }
  // First, once: read the company's LinkedIn number from its page, so every search can use the Current company filter.
  if (job.companyUrl && !job.companyId && !job.idTried) {
    await note(s, `${job.company}: finding the company on LinkedIn…`);
    let id: string | null = null,
      sizeText = '';
    try {
      const tab = await networkTab(job.companyUrl, signal);
      const read = z
        .object({ id: z.string().nullable(), size: z.string().optional() })
        .parse(await networkCommand(tab, { action: 'companyId' }, signal));
      id = read.id;
      sizeText = read.size ?? '';
    } catch (error) {
      const m = error instanceof Error ? error.message : String(error);
      if (signal.aborted || ACCOUNT_LEVEL.test(m)) throw error;
    }
    await updateNetwork(current => {
      const saved = current.referralJobs?.find(j => j.url === job.url);
      if (saved) {
        saved.idTried = true;
        if (id) saved.companyId = id;
        if (sizeText) {
          saved.sizeText = sizeText.slice(0, 60);
          saved.size = sizeOf(sizeText);
        }
        current.status = id
          ? `${saved.company}: found. Searching only people who work there now.`
          : `${saved.company}: company filter unavailable, searching by name instead.`;
      }
      return current;
    });
    return;
  }
  // Which titles to look for depends on the company's size: the planned list when there is one, built-in rules otherwise.
  // ChatGPT's plan for this company when there is one; otherwise the planned list for a company of this size, or built-in rules.
  const size = job.size ?? (job.strategy ? sizeForType[job.strategy.type] : undefined),
    avoid = job.strategy?.avoid ?? [];
  const titles =
    job.companyId && (job.strategy || size)
      ? withRecruiters(job.strategy?.titles ?? (s.plan?.titles ?? fallbackTitles([job.title]))[size!])
      : undefined;
  const plan = referralPlan(job, titles, schoolsOf(s.profile?.sections?.education)),
    step = plan[job.cursor],
    verified = !!job.companyId;
  let people: z.infer<typeof networkProfileSchema>[] = [],
    failed = '',
    limited = false,
    tabId: number | undefined;
  // Every search runs, even one run before for this job: a repeat can find someone new (12 Dec 2026).
  if (step) {
    // The plan is saved before its first search, so the panel lists every search from the start, not only after one.
    const labels = plan.map(x => x.label);
    await updateNetwork(c => {
      const saved = c.referralJobs?.find(j => j.url === job.url);
      if (saved) {
        saved.planLabels = labels;
        saved.planLength = plan.length;
      }
      return { ...c, status: `${job.company}: searching ${step.label} (step ${job.cursor + 1} of ${plan.length})…` };
    });
    try {
      await updateNetwork(c => {
        countSearch(c);
        return c;
      });
      tabId = await networkTab(referralSearchUrl(step, job.companyId), signal);
      ({ people, limited } = readSearch(await networkCommand(tabId, { action: 'search' }, signal)));
      if (limited) await holdTab(tabId);
    } catch (error) {
      failed = error instanceof Error ? error.message : String(error);
      // Keep the page as LinkedIn left it, so the person can see what was on it.
      if (tabId !== undefined && !signal.aborted) await holdTab(tabId).catch(() => undefined);
      if (signal.aborted || ACCOUNT_LEVEL.test(failed)) throw error; // signed out or a security check: stop and say so
    }
  }
  await updateNetwork(current => {
    const saved = current.referralJobs?.find(j => j.url === job.url);
    if (!saved) return current; // removed while searching
    const queue = saved.mode === 'referral';
    let added = 0,
      listed = 0;
    // LinkedIn's own suggestions from the job page are ranked by the same rules, once. LinkedIn lists them because
    // they work at the hiring company (checked live: "Product Leader", no company in the headline, school alum), so
    // they count as verified like a Current company search; the school flag is carried over.
    const offered = (saved.suggested ?? []).flatMap(o => {
      const url = profileUrl(o.url);
      return url
        ? [
            {
              url,
              name: o.name,
              headline: o.headline,
              location: '',
              about: '',
              ...(o.degree ? { degree: o.degree } : {}),
              alum: o.alum === true,
              offered: true,
            },
          ]
        : [];
    });
    delete saved.suggested;
    saved.infoTried = true; // the job page's people are in; no need to open it again
    const alumni = new Set(offered.filter(o => o.alum).map(o => o.url));
    for (const row of [
      ...people.map(p => ({ ...p, alum: !!step?.alum || alumni.has(p.url), offered: false })),
      ...offered.filter(o => !people.some(p => p.url === o.url)),
    ]) {
      const { alum, offered: fromLinkedIn, ...person } = row;
      if (person.url === current.profile?.url) continue;
      const verdict = rankReferral(
        { ...person, alum },
        { ...saved, ...(size ? { size } : {}) },
        verified || fromLinkedIn,
        titles ?? [],
        avoid,
      );
      if (!verdict) continue;
      // "Find better referrers" keeps only the people who decide.
      if (saved.focus === 'deciders' && !['recruiter', 'leader', 'senior', 'founder'].includes(verdict.kind)) continue;
      const direct = person.degree === 1,
        state = 'found' as const; // everyone is listed first; the strongest are queued together once the search is complete
      const existing = current.contacts.find(c => c.url === person.url);
      if (existing) {
        // Someone already on the list is tied to this job only if nothing has been sent to them yet.
        if (existing.referralJob === saved.url) listed++;
        if (
          existing.referralJob ||
          existing.requestedAt ||
          existing.messagedAt ||
          !['found', 'shortlisted', 'skipped', 'connected', 'review'].includes(existing.state)
        )
          continue;
        Object.assign(existing, {
          referralJob: saved.url,
          score: verdict.score,
          reason: verdict.reason,
          category: verdict.kind,
          companyName: saved.company,
          message: '',
          state,
          ...(direct ? { direct: true } : {}),
        });
        delete existing.invitationNote;
        delete existing.approvalKind;
        delete existing.approved;
        added++;
        continue;
      }
      current.contacts.push({
        ...person,
        reason: verdict.reason,
        score: verdict.score,
        category: verdict.kind,
        companyName: saved.company,
        referralJob: saved.url,
        ...(direct ? { direct: true } : {}),
        state,
        addedAt: Date.now(),
        requestedAt: 0,
        checkedAt: 0,
        messagedAt: 0,
        message: '',
      });
      added++;
    }
    // A short page means there is no next page of the same search: skip its further pages.
    let skip = 0;
    if (step && people.length < 10)
      while (plan[saved.cursor + 1 + skip]?.page && plan[saved.cursor + 1 + skip]!.keywords === step.keywords) skip++;
    const skipNext = skip > 0;
    if (step)
      saved.searchLog = [
        ...(saved.searchLog ?? []).filter(e => e.step !== saved.cursor),
        {
          step: saved.cursor,
          label: step.label,
          seen: people.length,
          added,
          listed,
          ...(failed ? { failed: failed.slice(0, 160) } : {}),
          ...(skipNext && !failed ? { skippedNext: true } : {}),
          ...(skip ? { skipped: skip } : {}),
          ...(limited ? { limited: true } : {}),
          ...((failed || limited) && tabId !== undefined ? { tab: tabId } : {}),
          at: Date.now(),
        },
      ].slice(-20);
    // LinkedIn showed a search-limit notice: this company's search ends here with what was found. Nothing else is
    // refused in advance; the next search shows whatever LinkedIn shows.
    saved.cursor = limited ? plan.length : saved.cursor + 1 + skip;
    saved.planLength = plan.length;
    saved.planLabels = plan.map(x => x.label);
    saved.found += added;
    // The search used to stop after the people you know and wait for you to choose between them and a wider search,
    // before any recruiter had been looked for. It now always runs to the end and ranks everyone together: people
    // you know who decide come first, then recruiters and senior managers, then everyone else (12 Dec 2026).
    if (saved.cursor >= plan.length) {
      saved.finishedAt = Date.now();
      if (queue) queueBest(current, saved);
      current.status = searchOutcome(saved);
    } else
      current.status = failed
        ? `${saved.company}: one search could not be read (${failed.slice(0, 120)}). Carrying on.`
        : `${saved.company}: ${added} found in ${step?.label ?? 'this search'}. Next search in a few seconds.`;
    return current;
  });
}
/** A people search's answer: the people read, and whether LinkedIn's monthly search limit showed on the page. */
function readSearch(raw: unknown): { people: z.infer<typeof networkProfileSchema>[]; limited: boolean } {
  const got = z
    .union([z.array(networkProfileSchema), z.object({ people: z.array(networkProfileSchema), limited: z.boolean() })])
    .parse(raw);
  return Array.isArray(got) ? { people: got, limited: false } : got;
}
/** Looks at LinkedIn messaging once and marks everyone who has written back. Reading only; a failure here stops nothing. */
async function checkReplies(signal: AbortSignal): Promise<number> {
  let rows: { name: string; mine: boolean }[] = [];
  try {
    const tab = await networkTab('https://www.linkedin.com/messaging/', signal);
    rows = z.array(z.object({ name: z.string(), mine: z.boolean() })).parse(await networkCommand(tab, { action: 'inbox' }, signal));
  } catch (error) {
    const m = error instanceof Error ? error.message : String(error);
    if (signal.aborted || ACCOUNT_LEVEL.test(m)) throw error;
    await updateNetwork(c => ({ ...c, repliesCheckedAt: Date.now() }));
    return 0;
  }
  let found = 0;
  await updateNetwork(c => {
    const urls = repliesFrom(rows, c.contacts);
    for (const p of c.contacts)
      if (urls.includes(p.url)) {
        p.outcome = 'replied';
        p.outcomeAt = Date.now();
        inConversation(p); // they wrote back: no automatic follow-up, and no "needs you"
        found++;
      }
    c.repliesCheckedAt = Date.now();
    if (found) c.status = `${found} ${found === 1 ? 'person has' : 'people have'} replied. Open People, Replied to see who.`;
    return c;
  });
  return found;
}
/** `onRequest`: asked for with "Check now", so it runs even while sending is off. It only reads. */
/**
 * Reads the invitations still waiting on LinkedIn. Someone marked "invited" here who is neither a connection nor on
 * that list any more was withdrawn or declined: they are closed, so they stop showing as waiting or as stale.
 * Nothing is concluded unless the whole list was read.
 */
async function closeGoneInvitations(connected: Set<string>, signal: AbortSignal): Promise<number> {
  let sent: { urls: string[]; complete: boolean };
  try {
    const tab = await networkTab('https://www.linkedin.com/mynetwork/invitation-manager/sent/', signal);
    sent = z
      .object({ urls: z.array(z.string()), complete: z.boolean() })
      .parse(await networkCommand(tab, { action: 'sentInvitations' }, signal));
  } catch (error) {
    const m = error instanceof Error ? error.message : String(error);
    if (signal.aborted || ACCOUNT_LEVEL.test(m)) throw error;
    return 0;
  }
  if (!sent.complete) return 0;
  const waiting = new Set(sent.urls);
  let closed = 0;
  await updateNetwork(c => {
    const now = Date.now();
    for (const p of c.contacts)
      if (p.state === 'pending' && p.requestedAt > 0 && now - p.requestedAt > 15 * 60000 && !connected.has(p.url) && !waiting.has(p.url)) {
        p.state = 'skipped';
        p.reason = 'The invitation is no longer waiting on LinkedIn: it was withdrawn or declined.';
        closed++;
      }
    return c;
  });
  return closed;
}
async function sweepAcceptances(s: NetworkState, signal: AbortSignal, onRequest = false): Promise<void> {
  await note(s, 'Checking your connections list for people who accepted…');
  const tab = await networkTab('https://www.linkedin.com/mynetwork/invite-connect/connections/', signal);
  const page = z
    .union([z.array(z.string()), z.object({ urls: z.array(z.string()), ids: z.record(z.string(), z.string()).default({}) })])
    .parse(await networkCommand(tab, { action: 'connections' }, signal));
  const connected = new Set(Array.isArray(page) ? page : page.urls),
    ids = Array.isArray(page) ? {} : page.ids;
  if (onRequest) signal.throwIfAborted();
  else await currentRun(s.revision, signal);
  await updateNetwork(current => {
    const names: string[] = [],
      now = Date.now();
    // Learn LinkedIn's messaging id for everyone on the list, so their conversation is recognised exactly later.
    for (const p of current.contacts) {
      const known = ids[p.url];
      if (known) p.messagingId = known;
    }
    // Someone who needed attention but is a connection now has accepted after all.
    for (const p of current.contacts)
      if (p.state === 'attention' && p.requestedAt > 0 && connected.has(p.url)) {
        p.state = 'connected';
        p.acceptedAt = now;
        p.reason = 'Accepted your invitation. A follow-up message is next.';
        names.push(p.name);
      }
    for (const p of current.contacts)
      if (p.state === 'pending' && p.requestedAt > 0 && connected.has(p.url)) {
        p.state = 'connected';
        p.acceptedAt = now;
        p.checkedAt = now;
        p.reason = 'Accepted your invitation. A follow-up message is next.';
        names.push(p.name);
      }
    for (const item of current.saved ?? [])
      if (item.type === 'person' && item.relation === 'pending' && connected.has(item.url)) {
        item.relation = 'connected';
        item.acceptedAt = now;
        names.push(item.title);
      }
    current.nextSweepAt = now + ACCEPTANCE_SWEEP + Math.floor(Math.random() * 600000);
    current.status = names.length
      ? `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''} accepted your invitation.`
      : 'No new acceptances since the last check. Checking again in about 2 hours.';
    return current;
  });
  if ((await getNetwork()).contacts.some(p => p.state === 'pending' && p.requestedAt > 0)) await closeGoneInvitations(connected, signal);
}
/** Re-checks of invitations already sent are spaced out, so a laptop waking up never fires a burst of page loads. Sending is not. */
async function pace(minMs: number, maxMs: number): Promise<void> {
  await updateNetwork(c => ({
    ...c,
    nextActionAt: Math.max(c.nextActionAt, Date.now() + minMs + Math.floor(Math.random() * (maxMs - minMs))),
  }));
}
/**
 * Account-level signals pause everything. Anything else is about one contact. A page that was slow to load ("did not
 * finish loading") is not account-level: it used to pause all outreach for one slow page, and is now retried.
 */
const ACCOUNT_LEVEL =
  /HALT:|sign in to linkedin|signed out|signed-in linkedin account|different linkedin account|checkpoint|outreach (?:was|is|has been) paused|no longer authorized/i;
const MAX_ATTEMPTS = 2;
/** Errors raised before anything is submitted that are about this recipient only. */
const RECIPIENT_ONLY =
  /Connect is unavailable on this recipient|requires a recipient email|Message button is unavailable|already have a conversation|unsent draft|already contains a draft|permits \d+ characters|open profile changed/i;
export async function processContact(s: NetworkState, p: NetworkContact, signal: AbortSignal, approved = false): Promise<void | false> {
  /*
   * The backstop, and it sits before anything touches LinkedIn. `start` refuses without the acknowledgement, but
   * a draft approved in an earlier session could otherwise reach a send without one. Checking here rather than
   * next to the send means an unacknowledged campaign does not even open the person's profile.
   */
  if (!s.outreachRiskAckAt) {
    await pauseNetwork(
      'Outreach is paused until you accept that automated LinkedIn activity can get your account restricted. Open Mission in the dashboard to read it and continue.',
    );
    return false;
  }
  remember(p); // the copy this work starts from; only what it changes is saved back
  let failed = false;
  void failed;
  await note(s, `Opening ${p.name}'s profile…`);
  const tab = await networkTab(p.url, signal);
  const relation = z
    .object({ state: z.enum(['connected', 'pending', 'not-connected', 'follow-only', 'unknown']) })
    .parse(await networkCommand(tab, { action: 'relationship', url: p.url }, signal));
  await currentRun(s.revision, signal);
  const now = Date.now();
  p.checkedAt = now;
  if (approved) delete p.approved;
  if (relation.state !== 'unknown') delete p.unreadOnce;
  if (relation.state === 'pending') {
    if (!p.requestedAt && p.attemptedAt) {
      // The earlier send did go through after all.
      p.requestedAt = p.attemptedAt;
      delete p.attemptedAt;
      delete p.approvalKind;
      delete p.retryAfter;
      p.failures = 0;
      p.state = 'pending';
      p.nextCheckAt = now + 3 * DAY;
      p.reason = 'Invitation sent (confirmed on a second look). The first acceptance check is in 24 hours.';
      await updateNetwork(current => {
        const action = current.actions.find(a => a.url === p.url && a.kind === 'connect' && a.confirmed === false);
        if (action) action.confirmed = true;
        current.status = `Invitation to ${p.name} confirmed.`;
        return current;
      });
    } else if (!p.requestedAt) {
      p.state = 'skipped';
      p.reason = 'A request existed before this campaign; it was not adopted as an extension send.';
    } else if (now - p.requestedAt > PENDING_EXPIRY) {
      p.state = 'skipped';
      p.reason =
        'No response after 30 days. LinkedIn may still show it as pending: consider withdrawing it under My Network, Manage, Sent, which also frees your pending count.';
    } else {
      p.state = 'pending';
      p.nextCheckAt = now + 3 * DAY;
      p.reason = 'Invitation sent. Your connections list is checked every 2 hours for an acceptance.';
    }
    await saveContact(p);
    await pace(40000, 90000);
    return;
  }
  if (p.attemptedAt && relation.state === 'not-connected') {
    delete p.attemptedAt;
    await updateNetwork(current => {
      current.actions = current.actions.filter(a => !(a.url === p.url && a.kind === 'connect' && a.confirmed === false));
      return current;
    });
  } // it was not sent; send it now
  if (relation.state !== 'connected' && p.direct && !p.requestedAt) {
    delete p.direct;
    p.state = 'shortlisted';
  } // not a connection after all: invite them like anyone else
  if (relation.state === 'connected' && !p.requestedAt && !p.direct && p.referralJob) {
    /*
     * Found for a job, and it turns out you are already connected (search read the degree wrong, or they connected
     * since). Someone you already know at the company is the best person to ask, so ask them by message instead of
     * dropping them. It follows your outreach setting: in review mode it waits for your approval.
     */
    p.direct = true;
    p.state = 'connected';
  }
  if (relation.state === 'connected' && !p.requestedAt && !p.direct) {
    p.state = 'skipped';
    p.reason = 'Already connected before this campaign. No artificial acceptance event was created.';
    await saveContact(p);
    return;
  }
  if (p.requestedAt && relation.state !== 'connected') {
    p.state = relation.state === 'unknown' || relation.state === 'not-connected' ? 'attention' : 'pending';
    p.reason = 'A known invitation is not visibly pending or accepted. Check it manually; do not invite again.';
    p.nextCheckAt = now + DAY;
    await saveContact(p);
    return;
  }
  if (p.requestedAt && relation.state === 'connected' && p.state === 'connected' && p.acceptedAt) {
    /* already recorded by the connections check */
  } else if (p.requestedAt && relation.state === 'connected' && !p.acceptedAt) {
    p.acceptedAt = now;
    p.state = 'connected';
    p.reason = 'First-degree connection confirmed after this campaign’s tracked invitation.';
    await saveContact(p);
  }
  const kind = relation.state === 'connected' ? 'message' : 'connect';
  if (kind === 'message' && p.messagedAt) return;
  if (kind === 'connect' && relation.state === 'follow-only') {
    // LinkedIn offers only Follow for this person (a creator / follow-first profile). Connecting is not possible;
    // this is not a failure to retry. Surface it with the real options instead of a vague error.
    p.state = 'attention';
    p.followOnly = true;
    const first = p.name.split(/\s+/)[0] || 'this person';
    p.reason = `LinkedIn showed only Follow for ${first} when checked: no Connect in the header or under More. If you see Connect on their profile, press Try again.`;
    await saveContact(p);
    return;
  }
  if (kind === 'connect' && relation.state === 'unknown' && !p.unreadOnce) {
    // LinkedIn's buttons had not painted (a slow page, a window in the background). That says nothing about the
    // person, so look again later before asking anyone: most such profiles show Connect on the second look.
    p.unreadOnce = true;
    p.retryAfter = now + 20 * 60000;
    p.reason = 'LinkedIn’s buttons had not loaded for this person. Looking again in 20 minutes.';
    await saveContact(p);
    return;
  }
  if (kind === 'connect' && relation.state === 'unknown') {
    p.state = 'attention';
    delete p.followOnly;
    p.reason = 'Could not read LinkedIn’s buttons for this person — the page may not have finished loading. Open it, or try again.';
    await saveContact(p);
    return;
  }
  const fresh = await currentRun(s.revision, signal);
  const settings = fresh.settings ?? defaultSettings;
  const cap = kind === 'connect' ? settings.dailyInvites : settings.dailyMessages;
  if (cap !== null && fresh.actions.filter(a => a.kind === kind && a.confirmed !== false && now - a.at < DAY).length >= cap) {
    await updateNetwork(current => ({ ...current, status: `Your configured ${kind} daily threshold was reached. No action taken.` }));
    return;
  }
  if (!p.rawText || kind === 'message') {
    const data = networkProfileSchema.parse(await networkCommand(tab, { action: 'profile', url: p.url }, signal));
    // The scraped page must be the intended recipient. Never let it rewrite the recipient's identity.
    if (data.url !== p.url) {
      p.state = 'attention';
      p.reason = 'LinkedIn showed a different profile than the intended recipient. Nothing was sent.';
      await saveContact(p);
      return;
    }
    const { url: scrapedUrl, ...facts } = data;
    void scrapedUrl;
    Object.assign(p, facts);
  }
  const me = fresh.profile!.name;
  const tier = (await aiBudget()).tier;
  // Found for a specific job: the wording is about that job and a referral, not general networking.
  const job = p.referralJob ? fresh.referralJobs?.find(j => j.url === p.referralJob) : undefined;
  /*
   * Wording written for this company comes first, then the wording planned for the whole search, then the built-in
   * text. A contact found by general networking rather than against a job used to skip this and ask ChatGPT to
   * write a note for that one person — one message per contact, and the quickest way to exhaust a daily cap on a
   * campaign with fifty of them. The search plan's wording was already written once for these roles and takes the
   * same placeholders, so it is hydrated here too; ChatGPT is asked per person only when explicitly turned on.
   */
  const wording = job
    ? {
        note: job.strategy?.note ?? fresh.plan?.note,
        ask: job.strategy?.ask ?? fresh.plan?.ask,
        followUp: job.strategy?.followUp ?? fresh.plan?.followUp,
      }
    : settings.perContactAi && perContactAllowed(tier)
      ? undefined
      : { note: fresh.plan?.note, ask: fresh.plan?.ask, followUp: fresh.plan?.followUp };
  const words =
    job || wording
      ? {
          firstName: p.name.split(/\s+/)[0] || p.name,
          myFirstName: me.split(/\s+/)[0] || me,
          title: humanizeJobTitle(job?.title ?? settings.roles?.[0] ?? fresh.target),
          company: humanizeCompanyName(job?.company ?? p.companyName ?? ''),
          jobUrl: job?.url ?? '',
          background: fresh.plan?.background ?? '',
        }
      : undefined;
  // ChatGPT personalisation is optional. If it is off, or fails, the user's own template is used so outreach never stalls.
  const draft = async (ai: () => Promise<string>, template: () => string): Promise<string> => {
    if (settings.aiMode !== 'chatgpt') return template();
    try {
      await note(fresh, `Asking ChatGPT to write a message for ${p.name}…`);
      const text = await ai();
      await currentRun(s.revision, signal);
      return text;
    } catch (error) {
      if (signal.aborted || /paused/i.test(String(error))) throw error;
      // Never fail silently: say why ChatGPT was not used, then carry on with the template.
      const why = error instanceof Error ? error.message : String(error);
      const reason = /sign in to chatgpt/i.test(why)
        ? 'ChatGPT is not signed in. Sign in at chatgpt.com to get personalised messages.'
        : /usage limit/i.test(why)
          ? 'ChatGPT has reached its usage limit.'
          : `ChatGPT could not write this message (${why.slice(0, 160)}).`;
      await updateNetwork(c => ({ ...c, status: `${reason} Your template was used for ${p.name} instead.` }));
      return template();
    }
  };
  if (kind === 'connect' && settings.noteMode !== 'none' && !p.invitationNote)
    // A note for a job always takes the same plain shape: the role, a few words of background, "Would love to connect!".
    p.invitationNote = job
      ? fitNote(referralNote(job, p, me, 200, fresh.profile?.headline, fresh.plan?.background))
      : wording?.note
        ? fitNote(fill(wording.note, words!))
        : await draft(
            () => prepareInvitation(fresh, p, 200, signal),
            () => renderNote(settings, fresh.target, p, me),
          );
  if (kind === 'message' && !p.message)
    p.message = job
      ? (p.direct ? wording?.ask : wording?.followUp)
        ? fill((p.direct ? wording!.ask : wording!.followUp)!, words!)
        : referralAsk(job, p, me, !p.direct, fresh.profile?.headline)
      : p.direct
        ? directMessage(fresh, p, me, fresh.profile?.headline)
        : wording?.followUp
          ? fill(wording.followUp, words!)
          : await draft(
              () => prepareIntroduction(fresh, p, signal),
              () => introduction(fresh, p, me),
            );

  // Validate ALL outbound drafts identically before entering review/approved/send (AI, job, wording, or template).
  const candidateBody = kind === 'connect' ? (p.invitationNote ?? '') : p.message;
  if (kind === 'message' || settings.noteMode !== 'none') {
    const check = validateOutboundMessage(candidateBody, {
      surface: kind === 'connect' ? 'process_invitation' : 'process_message',
      maxChars: kind === 'connect' ? PLATFORM_LIMITS.linkedinInviteFree : PLATFORM_LIMITS.linkedinMessage,
      allowLinks: kind === 'message' && !!job,
      ...(kind === 'message' && job?.url ? { allowedUrls: [job.url] } : {}),
      allowAttachmentClaim: false,
      rejectToolPhrases: settings.aiMode === 'chatgpt' && !wording,
    });
    if (check.ok) {
      if (kind === 'connect') p.invitationNote = check.cleaned;
      else p.message = check.cleaned;
      void appendOutreachWhy({
        surface: kind === 'connect' ? 'process_invitation' : 'process_message',
        recipientKey: anonymizeRecipientKey(p.url),
        ok: true,
        fallbackUsed: false,
        checksPassed: check.checksPassed,
        reasons: [],
        graphemes: check.cleaned.length,
      });
    } else {
      const safeFallback =
        kind === 'connect'
          ? job
            ? fitNote(referralNote(job, p, me, 200, fresh.profile?.headline, fresh.plan?.background))
            : renderNote(settings, fresh.target, p, me)
          : job
            ? referralAsk(job, p, me, !p.direct, fresh.profile?.headline)
            : p.direct
              ? directMessage(fresh, p, me, fresh.profile?.headline)
              : introduction(fresh, p, me);
      const recheck = validateOutboundMessage(safeFallback, {
        surface: kind === 'connect' ? 'process_invitation_fallback' : 'process_message_fallback',
        maxChars: kind === 'connect' ? PLATFORM_LIMITS.linkedinInviteFree : PLATFORM_LIMITS.linkedinMessage,
        allowLinks: kind === 'message' && !!job,
        ...(kind === 'message' && job?.url ? { allowedUrls: [job.url] } : {}),
        allowAttachmentClaim: false,
        recipientName: p.name,
        rejectToolPhrases: false,
      });
      void appendOutreachWhy({
        surface: kind === 'connect' ? 'process_invitation' : 'process_message',
        recipientKey: anonymizeRecipientKey(p.url),
        ok: recheck.ok,
        fallbackUsed: true,
        checksPassed: recheck.checksPassed,
        reasons: check.reasons,
        graphemes: recheck.cleaned.length,
      });
      if (!recheck.ok) {
        p.state = 'attention';
        p.reason = `Draft failed safety validation (${check.reasons[0] ?? recheck.reasons[0] ?? 'invalid text'}). Edit manually before sending.`;
        await saveContact(p);
        return;
      }
      if (kind === 'connect') p.invitationNote = recheck.cleaned;
      else p.message = recheck.cleaned;
    }
  }
  // A message to someone already in your network is first contact, like an invitation, so it follows the same
  // choice: sent at once when invitations are, otherwise waiting for approval. It used to always wait, which put
  // every existing connection under "Needs you" even for people who had chosen automatic outreach (Dec 2026).
  const review = kind === 'connect' || p.direct ? settings.outreachMode === 'review' : settings.followupMode === 'review';
  if (review && !approved && !p.auto) {
    p.state = 'review';
    p.approvalKind = kind;
    p.reason =
      kind === 'connect'
        ? 'Invitation ready. Approve to send.'
        : p.direct
          ? 'Already your connection. Message ready; approve to send.'
          : 'They accepted. Follow-up message ready; approve to send.';
    await saveContact(p);
    return;
  }
  if (approved && p.approvalKind !== kind) throw new Error('Approval does not match the intended action.');
  const intent: NonNullable<NetworkState['intent']> = {
    id: crypto.randomUUID(),
    tabId: tab,
    url: p.url,
    kind,
    at: Date.now(),
    body: kind === 'connect' ? (p.invitationNote ?? '') : p.message,
    revision: s.revision,
    claimed: false,
  };
  p.state = kind === 'connect' ? 'requesting' : 'messaging';
  delete p.approvalKind;
  await updateNetwork(current => {
    if (!current.active || current.revision !== s.revision) throw new Error('Outreach was paused.');
    current.contacts = current.contacts.map(c => (c.url === p.url ? mergeContact(c, p, snapshots.get(p)) : c));
    current.intent = intent;
    // No waiting between people: invitations go out one after another, the way a person sends several in a minute.
    // The daily, weekly and pending limits are what bound how many go out.
    current.nextActionAt = 0;
    current.actions.push({
      at: intent.at,
      kind,
      url: p.url,
      confirmed: false,
      idempotencyKey: `${fresh.profile!.url}|${p.url}|${kind}|${p.requestedAt || intent.at}`,
    });
    return current;
  });
  remember(p);
  try {
    // The referral ask to someone you already know may go into an old chat (a past "congrats"); a chat active in the
    // last 30 days is a live conversation and is left to you.
    const quietDays = kind === 'message' && p.referralJob && p.direct && !p.requestedAt ? QUIET_CHAT_DAYS : 0;
    const outcome = z
      .object({
        state: z.enum(['pending', 'connected', 'messaged', 'conversation', 'compose']),
        noteSent: z.boolean().optional(),
        to: z.string().optional(),
      })
      .parse(
        await networkCommand(
          tab,
          { action: kind, url: p.url, intentId: intent.id, body: intent.body, noteMode: settings.noteMode, quietDays },
          signal,
        ),
      );
    /*
     * LinkedIn's SDUI profile routes "Message" to /messaging/compose/ instead of opening an overlay bubble, and a
     * synthetic click on that anchor does nothing, so the page half of the send cannot complete where it started.
     * The engine drives the navigation itself — same tab, so the intent's tab binding and single claim still hold —
     * and re-issues the send on the composer, where the recipient is confirmed again before anything is typed.
     */
    const result =
      outcome.state === 'compose'
        ? z.object({ state: z.enum(['messaged', 'conversation']), noteSent: z.boolean().optional() }).parse(
            await (async () => {
              const to = new URL(outcome.to ?? '', 'https://www.linkedin.com');
              if (to.origin !== 'https://www.linkedin.com' || !/^\/messaging\/(compose|thread)\//.test(to.pathname))
                throw new Error('LinkedIn offered an unexpected message destination, so nothing was sent.');
              await chrome.tabs.update(tab, { url: to.href });
              await readyNetworkTab(tab, signal);
              return networkCommand(tab, { action: 'composeSend', url: p.url, intentId: intent.id, body: intent.body, quietDays }, signal);
            })(),
          )
        : outcome;
    if (kind === 'connect' && result.state !== 'pending') throw new Error('The invitation did not produce a confirmed Pending indicator.');
    if (kind === 'message' && result.state === 'conversation') {
      // Already in touch with this person: nothing was typed or sent, and nothing automatic will be.
      inConversation(p);
      p.reason = quietDays
        ? `You messaged each other in the last ${quietDays} days, so nothing was added to that conversation. Ask them yourself in LinkedIn.`
        : 'You already have a conversation with them, so nothing was sent. Continue it yourself in LinkedIn.';
      await updateNetwork(current => {
        current.actions = current.actions.filter(a => !(a.at === intent.at && a.url === p.url && a.kind === kind)); // not a send: it does not count against the daily limit
        return current;
      });
    } else if (kind === 'message' && result.state !== 'messaged') throw new Error('The sent message bubble could not be confirmed.');
    else if (kind === 'connect') {
      p.requestedAt = Date.now();
      p.nextCheckAt = p.requestedAt + 3 * DAY;
      p.state = 'pending';
      p.reason = `Invitation confirmed Pending${result.noteSent === false && settings.noteMode !== 'none' ? ' (sent without a note: LinkedIn did not offer one)' : ''}. The first acceptance check is in 24 hours.`;
    } else {
      p.messagedAt = Date.now();
      p.state = 'messaged';
      p.reason = 'New follow-up bubble verified in the correct LinkedIn conversation.';
    }
    await updateNetwork(current => {
      const action = current.actions.find(a => a.at === intent.at && a.url === p.url && a.kind === kind);
      if (action) action.confirmed = true;
      return current;
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    p.lastError = message;
    if (/weekly invitation limit/i.test(message)) {
      // LinkedIn refused before sending. Put this person back in the queue and wait for the quota to reset.
      p.state = 'shortlisted';
      p.reason = 'LinkedIn’s weekly invitation limit was reached before this invitation was sent. It will be retried after the pause.';
      await updateNetwork(current => {
        current.actions = current.actions.filter(a => !(a.at === intent.at && a.url === p.url && a.kind === kind));
        return current;
      });
      await pauseNetwork('LinkedIn says you reached its weekly invitation limit. Outreach is paused; resume in a few days.');
    } else if (/requires a recipient email/i.test(message)) {
      // LinkedIn wants the person's email to let you connect. It cannot be automated, and retrying never helps, so
      // surface it for the person to do by hand instead of skipping it silently or retrying forever.
      p.state = 'attention';
      p.emailRequired = true;
      p.reason = `LinkedIn is asking for ${p.name.split(/\s+/)[0] || 'this person'}’s email to confirm the connection, which can’t be automated. Open their profile to connect by hand, or skip.`;
      await updateNetwork(current => {
        current.actions = current.actions.filter(a => !(a.at === intent.at && a.url === p.url && a.kind === kind));
        current.status = `${p.name}: LinkedIn requires their email to connect. Moved to Needs you.`;
        return current;
      });
    } else if (/more than one linkedin message window/i.test(message)) {
      // Retrying resolves nothing here: the same windows will still be there in five minutes. Hand it over
      // instead of burning attempts and finally filing a connected person as skipped.
      p.state = 'attention';
      p.reason = `${message} Open the conversation in LinkedIn and send it yourself, or close the spare message window and press Try again.`;
      await updateNetwork(current => {
        current.actions = current.actions.filter(a => !(a.at === intent.at && a.url === p.url && a.kind === kind));
        current.status = `${p.name}: more than one message window matched, so nothing was sent. Moved to Needs you.`;
        return current;
      });
    } else if (RECIPIENT_ONLY.test(message)) {
      // Nothing was submitted and the problem is this one profile: skip them and keep going.
      p.state = 'skipped';
      p.reason = `${message} Skipped; the campaign continues with the next person.`;
      await updateNetwork(current => {
        current.actions = current.actions.filter(a => !(a.at === intent.at && a.url === p.url && a.kind === kind));
        current.status = `Skipped ${p.name}: ${message}`;
        return current;
      });
    } else if (ACCOUNT_LEVEL.test(message)) {
      // About the account or the browser, not this person: keep them approved and stop until it is sorted out.
      p.state = 'review';
      p.approvalKind = kind;
      p.approved = true;
      p.reason = 'Waiting to be sent once outreach resumes.';
      await updateNetwork(current => {
        current.actions = current.actions.filter(a => !(a.at === intent.at && a.url === p.url && a.kind === kind));
        return current;
      });
      await saveContact(p);
      await pauseNetwork(message.replace(/^HALT:\s*/, ''));
      return false;
    } else {
      failed = true;
      p.failures = (p.failures ?? 0) + 1;
      // Only errors raised before the Send click are certain. Anything else (a lost reply, a timeout) might have gone out.
      /*
       * A message is claimed immediately before Send is clicked (see typeIntoConversationAndSend). An unclaimed
       * intent therefore proves nothing went out, whatever the error said. Without this, an error raised before
       * anything was typed (seen 12 Dec 2026: "Critical selector/state did not become ready" on the compose page)
       * parked an existing connection under "Needs you" as "check whether it was sent", forever.
       */
      const latest = kind === 'message' ? (await getNetwork()).intent : undefined;
      const pressed = kind === 'message' ? latest?.id === intent.id && !!latest.claimed : true;
      const unsure =
        pressed &&
        !/No invitation was sent|no request was submitted|was NOT sent|nothing was sent|no longer authorized|left untouched|is unavailable|before sending|could not be verified\.$/i.test(
          message,
        );
      if (unsure && kind === 'connect') {
        // Send was pressed but LinkedIn was slow to show Pending. Look again shortly: if it is pending it counts as sent, if not it is sent then. Never twice.
        p.attemptedAt = intent.at;
        p.state = 'review';
        p.approvalKind = kind;
        p.approved = true;
        p.retryAfter = Date.now() + 2 * 60000;
        p.reason = 'LinkedIn was slow to confirm this invitation. Checking again in 2 minutes; it will not be sent twice.';
      } else if (unsure && p.failures < MAX_ATTEMPTS) {
        /*
         * Send may have been pressed. The next attempt reads the chat first: if this exact message is in it, it counts
         * as sent and nothing is typed; if any recent message is there, nothing is typed either. So looking again is
         * safe, and the person is not handed a technical error to sort out (13 Dec 2026).
         */
        p.attemptedAt = intent.at;
        p.state = 'review';
        p.approvalKind = kind;
        p.approved = true;
        p.retryAfter = Date.now() + 2 * 60000;
        p.reason =
          'LinkedIn stopped responding while the message was being sent. Checking the chat again in 2 minutes; it will never be sent twice.';
      } else if (unsure) {
        // Still unclear after several looks: left for the person. Everyone else carries on.
        p.state = 'attention';
        p.reason = `LinkedIn did not let us confirm whether the message to ${p.name.split(/\s+/)[0] || 'them'} went out. Open the conversation: if it is there, nothing more is needed; if not, press Try again.`;
      } else if (p.failures >= MAX_ATTEMPTS) {
        p.state = 'skipped';
        p.reason = `Could not be sent after ${MAX_ATTEMPTS} tries (${message}). Skipped; nothing was sent to this person.`;
      } else {
        // Certainly not sent: try again by itself in a few minutes, already approved.
        p.state = 'review';
        p.approvalKind = kind;
        p.approved = true;
        p.retryAfter = Date.now() + 5 * 60000;
        p.reason = /stopped responding/i.test(message)
          ? 'LinkedIn stopped responding, so nothing was sent. Trying again in 5 minutes.'
          : `Did not go through (${message}). Trying again in 5 minutes.`;
      }
      /*
       * One person's failure is that person's, and only theirs: it is retried or set aside above, and everyone else
       * carries on. Sending used to be held for an hour after three failures in a row, which stopped outreach for
       * people LinkedIn would have accepted (seen Dec 2026: errors on profiles the person then connected with by hand).
       */
      await updateNetwork(current => {
        if (!unsure) current.actions = current.actions.filter(a => !(a.at === intent.at && a.url === p.url && a.kind === kind));
        current.status = `Could not send to ${p.name}: ${message} Carrying on with the others.`;
        return current;
      });
      await saveContact(p);
      return false;
    }
  }
  await saveContact(p);
}
/** Why nothing can be sent right now, in plain words. */
function idleReason(s: NetworkState, now = Date.now()): string | null {
  const st = s.settings ?? defaultSettings,
    count = (k: 'connect' | 'message', span: number) =>
      s.actions.filter(a => a.kind === k && a.confirmed !== false && now - a.at < span).length;
  if (s.contacts.filter(p => p.state === 'review' && !p.approved).length >= MAX_REVIEW_QUEUE)
    return `${MAX_REVIEW_QUEUE} drafts are waiting for your review. Approve or skip them to continue.`;
  if (!s.contacts.some(p => p.state === 'shortlisted' || (p.state === 'connected' && !p.messagedAt))) return null;
  if (st.dailyInvites !== null && count('connect', DAY) >= st.dailyInvites)
    return `Daily invitation limit reached (${st.dailyInvites}). Outreach continues automatically within 24 hours.`;
  if (st.weeklyInvites !== null && count('connect', 7 * DAY) >= st.weeklyInvites)
    return `Weekly invitation limit reached (${st.weeklyInvites}), which protects your LinkedIn account. Outreach continues automatically.`;
  if (st.maxPending !== null && s.contacts.filter(p => p.state === 'pending').length >= st.maxPending)
    return `${st.maxPending} invitations are still pending. Outreach waits for responses.`;
  return null;
}
/** Update the status line only when it changed, so idle ticks do not rewrite storage. */
async function note(s: NetworkState, status: string): Promise<void> {
  if (s.status !== status) await updateNetwork(c => ({ ...c, status }));
}
let worked = false;
let lastWasSearch = false;
async function run(): Promise<void> {
  const owner = crypto.randomUUID();
  if (!(await acquire(owner))) return;
  const abort = new AbortController();
  controller = abort;
  const renewal = setInterval(() => {
    void renew(owner).then(ok => {
      if (!ok) abort.abort();
    });
  }, 20000);
  try {
    const s = await getNetwork();
    if (!s.profile) return;
    // Paused means everything: searches and reading as well as sending. Starting or resuming anything lifts it.
    if (s.paused) return;
    // "Check now": acceptances and replies are looked at straight away, whatever else is queued.
    if (s.checkRequested) {
      worked = true;
      await updateNetwork(c => {
        delete c.checkRequested;
        return c;
      });
      if (s.contacts.some(p => p.state === 'pending' && p.requestedAt > 0)) await sweepAcceptances(s, abort.signal, true);
      const replies = await checkReplies(abort.signal);
      const accepted = (await getNetwork()).contacts.filter(p => p.acceptedAt).length - s.contacts.filter(p => p.acceptedAt).length;
      await updateNetwork(c => ({
        ...c,
        status: `Checked just now: ${accepted} new ${accepted === 1 ? 'acceptance' : 'acceptances'}, ${replies} new ${replies === 1 ? 'reply' : 'replies'}.`,
      }));
      return;
    }
    // Searching and sending take turns, so people already found are contacted while other companies are still being searched.
    const scoped = s.scope === 'referrals' ? { ...s, contacts: s.contacts.filter(p => p.referralJob) } : s;
    const sendDue =
      s.active &&
      !s.intent &&
      withinActiveHours(s.settings ?? defaultSettings) &&
      Date.now() >= s.nextActionAt &&
      !!nextContact(scoped) &&
      !idleReason(scoped);
    if (!(sendDue && lastWasSearch)) {
      // A referral search was asked for by a click on a job page, so it runs straight away, even while outreach is paused or outside active hours. It only reads.
      if (s.jobSearch?.status === 'finding') {
        lastWasSearch = true;
        worked = true;
        await findJobsStep(s, abort.signal);
        return;
      }
      // Before a company is searched: one prompt covering every company that has no plan yet. Only when the company next
      // in line needs one: a search the person just asked for ("Find better referrers" puts it first) used to wait
      // behind a ChatGPT question about other companies while the panel said it was searching (12 Dec 2026).
      const head = (s.referralJobs ?? []).find(j => j.finishedAt === undefined && !j.waiting);
      const unplanned = (s.referralJobs ?? [])
        .filter(j => j.finishedAt === undefined && j.mode === 'referral' && !j.strategy && !j.strategyTried)
        .slice(0, 20);
      if (head && unplanned.includes(head)) {
        lastWasSearch = true;
        worked = true;
        await planCompanies(s, unplanned, abort.signal);
        return;
      }
      const scan = head;
      if (scan) {
        lastWasSearch = true;
        worked = true;
        try {
          await referralScan(s, scan, abort.signal);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (abort.signal.aborted || ACCOUNT_LEVEL.test(message)) throw error;
          // One company that cannot be read must not block the others or a new job search: retry twice, then close it with what was found.
          await updateNetwork(c => {
            const j = (c.referralJobs ?? []).find(x => x.url === scan.url);
            if (!j) return c;
            j.failures = (j.failures ?? 0) + 1;
            if (j.failures >= 3) {
              j.finishedAt = Date.now();
              j.error = message.slice(0, 200);
              if (j.mode === 'referral') queueBest(c, j);
              c.status = `${j.company}: LinkedIn pages could not be read after three tries, so this company is closed with what was found. The other companies carry on.`;
            } else c.status = `${j.company}: a page did not load properly. Trying again (${j.failures} of 3).`;
            return c;
          });
        }
        return;
      }
    }
    lastWasSearch = false;
    // Acceptances and replies are looked at only when nothing else is going on: no job search, no company being
    // searched, nobody waiting to be contacted. (Or straight away when "Check LinkedIn now" is pressed, above.)
    const searching = s.jobSearch?.status === 'finding' || (s.referralJobs ?? []).some(j => j.finishedAt === undefined && !j.waiting),
      reachingOut = s.active && !!nextContact(scoped) && !idleReason(scoped);
    if (!searching && !reachingOut) {
      const waiting =
          s.contacts.some(p => p.state === 'pending' && p.requestedAt > 0) ||
          (s.saved ?? []).some(i => i.type === 'person' && i.relation === 'pending'),
        awaitingReply = s.contacts.some(p => p.messagedAt > 0 && !p.outcome),
        sweepDue = waiting && Date.now() >= (s.nextSweepAt ?? 0),
        repliesDue = awaitingReply && Date.now() - (s.repliesCheckedAt ?? 0) > 2 * 60 * 60000;
      if (sweepDue || repliesDue) {
        worked = true;
        if (sweepDue) await sweepAcceptances(s, abort.signal, true);
        if (awaitingReply) await checkReplies(abort.signal);
        return;
      }
    }
    if (!s.active) {
      await closeWorkWindow().catch(() => undefined);
      return;
    } // all searches done and sending is off: tidy up
    // A send that was cut off (browser closed, tab crashed) is sorted out by itself and outreach carries on.
    if (s.intent || s.contacts.some(p => ['requesting', 'messaging'].includes(p.state))) {
      await recoverNetwork();
      worked = true;
      return;
    }
    const settings = s.settings ?? defaultSettings;
    if (!withinActiveHours(settings)) {
      await note(
        s,
        `Quiet hours: outreach resumes at ${String(settings.activeHours!.from).padStart(2, '0')}:00 local time. Nothing is wrong.`,
      );
      return;
    }
    // Confirm a few times a day that the same LinkedIn account is still signed in before acting on its behalf.
    if (Date.now() - (s.ownerVerifiedAt ?? 0) > OWNER_RECHECK) {
      const tab = await networkTab('https://www.linkedin.com/in/me/', abort.signal);
      const { url } = z.object({ url: z.string() }).parse(await networkCommand(tab, { action: 'identity' }, abort.signal));
      if (url !== s.profile.url)
        throw new Error(
          'A different LinkedIn account is signed in. Sign in as the account you set up, or clear saved data and read the new profile.',
        );
      await updateNetwork(c => ({ ...c, ownerVerifiedAt: Date.now() }));
      return;
    }
    // In referrals-only running, general contacts are left exactly as they are.
    const referralsOnly = s.scope === 'referrals',
      view = referralsOnly ? { ...s, contacts: s.contacts.filter(p => p.referralJob) } : s;
    const person = nextContact(view);
    if (person) {
      if (Date.now() < s.nextActionAt) return;
      worked = true;
      try {
        const ok = await processContact(s, person, abort.signal, person.state === 'review' && person.approved === true);
        if (ok !== false && s.failureStreak) await updateNetwork(c => ({ ...c, failureStreak: 0 }));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (abort.signal.aborted || ACCOUNT_LEVEL.test(message)) throw error;
        // One unreadable or unusable profile never stops the campaign, and is not retried forever.
        await updateNetwork(c => {
          const p = c.contacts.find(x => x.url === person.url);
          c.intent = null;
          if (p) {
            p.failures = (p.failures ?? 0) + 1;
            p.lastError = message;
            if (p.failures >= MAX_ATTEMPTS) {
              p.state = 'attention';
              p.reason = `Could not be processed twice: ${message} Open the profile in LinkedIn to check it.`;
            } else p.retryAfter = Date.now() + 30 * 60000;
          }
          c.status = `Could not process ${person.name}: ${message} Moving on.`;
          return c;
        });
      }
      return;
    }
    const queued = view.contacts.filter(p => p.state === 'shortlisted').length;
    const why = idleReason(view);
    if (why) {
      await note(s, why);
      return;
    }
    if (queued >= SHORTLIST_BACKLOG) {
      await note(s, `${queued} people are queued. Searching pauses until the queue shrinks.`);
      return;
    }
    if (referralsOnly) {
      /*
       * Status is one field and the last writer wins, so a run that ended on "Could not send to …" used to sign
       * off with a sentence shaped like success. Anything unresolved is named here instead of being papered over.
       */
      const needsYou = view.contacts.filter(p => p.state === 'attention').length,
        retrying = view.contacts.filter(p => (p.retryAfter ?? 0) > Date.now() && !!p.lastError).length;
      const outstanding = needsYou
        ? `${needsYou} ${needsYou === 1 ? 'person needs' : 'people need'} you. `
        : retrying
          ? `Retrying ${retrying === 1 ? 'one person' : `${retrying} people`} shortly. `
          : '';
      await note(
        s,
        view.contacts.some(p => p.state === 'pending')
          ? `${outstanding}Referral invitations are out. Acceptances are checked every 2 hours.`
          : outstanding
            ? `${outstanding}Nothing else is waiting to go out.`
            : 'Referral outreach is up to date.',
      );
      return;
    }
    if (Date.now() >= s.nextDiscoveryAt) {
      worked = true;
      await discover(s, abort.signal);
    }
  } catch (error) {
    /*
     * A failed tick used to pause the entire campaign, whatever had failed.
     *
     * One page that did not render, one ChatGPT call that timed out, one transient LinkedIn hiccup — any of them
     * stopped everything and waited for the person to come back and press Resume. In practice that meant resuming
     * after almost every stretch of processing, which is not a safety feature, it is the engine giving up on work
     * it could simply have retried on the next tick a minute later.
     *
     * The two categories this file already distinguishes elsewhere are the right ones. An account-level problem —
     * a checkpoint, a sign-out, a verification demand — will not fix itself and must stop and say so. Anything
     * else is retried, waiting a little longer after each failure in a row so a broken page is not hammered.
     * `failureStreak` only sets that wait; it is cleared on the first success.
     */
    if (!abort.signal.aborted) {
      const message = error instanceof Error ? error.message : String(error);
      if (ACCOUNT_LEVEL.test(message)) await pauseNetwork(message);
      else {
        // Never a stop: the next try waits a little longer each time (2, 4, 8 … up to 15 minutes), and the first
        // success resets it. Only an account-level problem (above) pauses outreach.
        await updateNetwork(c => {
          const streak = (c.failureStreak ?? 0) + 1;
          const wait = Math.min(15, 2 ** streak) * 60_000;
          c.failureStreak = streak;
          c.nextActionAt = Math.max(c.nextActionAt, Date.now() + wait);
          c.status = `${message} Trying again in ${Math.round(wait / 60_000)} minutes.`;
          return c;
        }).catch(() => undefined);
      }
    }
  } finally {
    clearInterval(renewal);
    controller = null;
    await release(owner);
  }
}
let again = false;
export async function networkTick(): Promise<void> {
  // A request that arrives while a step is still winding down (Pause, then Resume straight away) is not dropped: it runs right after.
  if (running) {
    again = true;
    return;
  }
  worked = false;
  running = run();
  try {
    await running;
  } finally {
    running = null;
  }
  if (again) {
    again = false;
    setTimeout(() => {
      void networkTick();
    }, 300);
    return;
  }
  // The alarm only fires once a minute. When a step just finished and more can be done, carry straight on to the
  // next person instead of leaving the person staring at an idle screen.
  if (worked && typeof chrome !== 'undefined' && chrome.alarms?.onAlarm)
    setTimeout(
      () => {
        void networkTick();
      },
      1000 + Math.floor(Math.random() * 1000),
    );
}

/**
 * Adds a job to the referral pipeline: find the people at that company who can refer the person, and reach out to them
 * (each invitation still waits for approval unless the person chose automatic sending). Used by the "Ask for referrals"
 * buttons on LinkedIn and after an application is sent from the panel. Asking again for a finished job searches again.
 */
export async function queueReferral(
  job: z.infer<typeof referralJobInput> & { infoTried?: boolean; applied?: number },
  mode: 'referral' | 'connections',
): Promise<{ ok: boolean; message: string; resumed?: boolean }> {
  if (!(await getNetwork()).profile) return { ok: false, message: 'Open Referral Scout and read your LinkedIn profile first.' };
  let message = '';
  let resumed = false;
  await updateNetwork(s => {
    const list = s.referralJobs ?? (s.referralJobs = []),
      old = list.find(j => j.url === job.url);
    if (!old) {
      list.unshift({ ...job, mode, addedAt: Date.now(), cursor: 0, found: 0, searchStartedAt: Date.now() });
      s.referralJobs = list; // every job is kept: dropping old ones lost their people and progress
      message = 'Finding people who can refer you. Follow it on Home.';
    } else if (old.mode === 'connections' && mode === 'referral') {
      // Already listed the connections; now also look wider and reach out.
      old.mode = 'referral';
      old.cursor = 0;
      delete old.finishedAt;
      message = 'Reaching out. Follow it on Home.';
    } else if (old.finishedAt) {
      // Asked again: search again from the start (new people join, and the search itself may have improved).
      old.cursor = 0;
      old.found = s.contacts.filter(p => p.referralJob === job.url).length;
      old.searchStartedAt = Date.now();
      delete old.searchLog;
      delete old.planLabels;
      delete old.picking;
      delete old.focus;
      delete old.finishedAt;
      delete old.idTried;
      message = 'Searching again. Follow it on Home.';
    } else message = 'Already searching. Follow it on Home.';
    if (old && job.companyUrl && !old.companyUrl) old.companyUrl = job.companyUrl;
    if (old && job.suggested) old.suggested = job.suggested;
    if (old && job.applied && !old.applied) old.applied = job.applied;
    s.status = `${job.company}: ${mode === 'referral' ? 'looking for people who can refer you for' : 'listing your connections for'} ${job.title}.`;
    // "Ask for referrals" means act now. If outreach is paused, switch on referral outreach only; general outreach stays off.
    if (mode === 'referral' && !s.active) {
      resumed = !!s.paused;
      s.active = true;
      s.revision++;
      s.scope = 'referrals';
    }
    return s;
  });
  void updateNetwork(s => {
    delete s.paused;
    return s;
  }).then(() => networkTick());
  return { ok: true, message, resumed };
}
