import { z } from 'zod';
import {
  legacyNoteTemplate,
  DAY,
  defaultSettings,
  emptyNetwork,
  networkKey,
  renderNote,
  type NetworkState,
  type NetworkContact,
  dueReminders,
} from '../shared/network';
import { deriveRunSummary } from '../shared/run-summary';
import { read, mutate } from '../storage/state';
import { acquire, release, renew } from './lease';
import { LinkedInRestrictedError } from '../shared/linkedin-boundary';
import { type referralJobInput } from '../shared/referral';
import { closeWorkWindow } from './network-browser';
import { publishActiveMission } from '../shared/progress-store';

/** Saved settings with defaults filled in. Templates are the default for the first note; v0.10.0 briefly defaulted to ChatGPT, so existing installs are moved back once. A later choice is kept. */
function settingsOf(s: NetworkState): NonNullable<NetworkState['settings']> {
  return {
    ...defaultSettings,
    ...s.settings,
    roles: s.settings?.roles?.length ? s.settings.roles : [s.target],
    ...(s.aiDefaultV3 ? {} : { aiMode: 'template' as const }),
    ...(s.paceV2 ? {} : { paceMinutes: defaultSettings.paceMinutes }),
    ...(!s.noteV2 && s.settings?.noteTemplate === legacyNoteTemplate ? { noteTemplate: defaultSettings.noteTemplate } : {}),
    ...(s.hoursV2 ? {} : { activeHours: null }),
    // The default went from 15 to 30 a day; an install still on the old default follows it once, a chosen value is kept.
    ...(!s.limitsV2 && s.settings?.dailyInvites === 15 ? { dailyInvites: 30 } : {}),
  };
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
  return { ...old, cv, settings: settingsOf(old) };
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
        ? 'Profile update'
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
        title: count ? `Found ${count} matching ${count === 1 ? 'company' : 'companies'}` : 'Job search finished',
        message: count
          ? 'Open Referral Scout to review your shortlist and pick where to ask for referrals or apply.'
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
      stageLabel: r ? 'Scoring Shortlisted Jobs' : 'Scanning Portal Jobs',
      liveSummary: `${s.jobSearch.found.length} jobs found${r ? ` · scored ${r.done}/${r.total}` : ''}`,
      percent: pct,
      active: true,
      pendingBlockerCount: pending,
      recommendedSurface: 'workbench',
    });
  }
  if (s.jobSearch?.status === 'choosing' && s.jobSearch.found.length) {
    return publishActiveMission({
      currentStage: 'job_shortlist',
      activeRoute: 'jobs',
      stageLabel: 'Shortlisting Matched Jobs',
      liveSummary: `${s.jobSearch.found.length} roles ready for review`,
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
      stageLabel: pending > 0 ? 'Waiting on Your Pick' : 'Manual Referral Workspace',
      liveSummary: s.status || `${pending} items waiting for review`,
      percent: pending > 0 ? 78 : 85,
      active: Boolean(s.active || waitingReferrals),
      pendingBlockerCount: pending,
      recommendedSurface: 'workbench',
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
    choose = s.jobSearch?.status === 'choosing' && s.jobSearch.found.length ? 1 : 0;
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
    // Gate 1 v0.62.0 compliance boundary: automated LinkedIn ticks, scraping, invitations, and messages are disabled.
    const s = await getNetwork();
    if (s.active || s.jobSearch?.status === 'finding' || s.checkRequested) {
      await updateNetwork(c => {
        const next = {
          ...c,
          active: false,
          paused: true,
          status:
            'Automated LinkedIn discovery and outreach are paused/disabled under v0.62.0 compliance. Use Multi-Portal Discovery or manual workspace workflows.',
        };
        delete next.checkRequested;
        if (next.jobSearch?.status === 'finding') {
          next.jobSearch = { ...next.jobSearch, status: 'choosing' };
        }
        return next;
      });
    }
    return;
  } catch (error) {
    if (!abort.signal.aborted) await pauseNetwork(error instanceof Error ? error.message : String(error));
  } finally {
    clearInterval(renewal);
    controller = null;
    await release(owner);
  }
}
let again = false;
export async function networkTick(): Promise<void> {
  if (running) {
    again = true;
    return;
  }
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
}

/**
 * Disabled under Gate 1 (LinkedIn referral scraping & automated outreach boundary).
 * Preserves saved records while refusing to launch background LinkedIn searches.
 */
export async function queueReferral(
  _job: z.infer<typeof referralJobInput> & { infoTried?: boolean; applied?: number },
  _mode: 'referral' | 'connections',
): Promise<{ ok: boolean; message: string; resumed?: boolean }> {
  return { ok: false, message: new LinkedInRestrictedError('people-search-dom').message };
}
