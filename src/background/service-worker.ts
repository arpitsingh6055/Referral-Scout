import { openDatabase, compactStores } from '../storage/database';
import { registerAiMessages, pruneAiJobs } from './ai';
import { syncAiSiteScripts } from './ai/site-scripts';
import { registerNetworkMessages } from './network-messages';
import { registerApplyMessages, reconcileStaleApplySessions, startApplyOnTab } from './apply';
import { networkTick, updateNetwork, pruneSkippedContacts } from './network';
import { registerCampaignMessages, migrateAnswerBank } from './campaign';
import { migrateV4ToV5 } from './migration-v5';
import { migrateV5ToV6 } from './migration-v6';
import { migrateV6ToV7 } from './migration-v7';
import { registerGmailMessages } from './gmail';
import {
  applySurfaceBehaviour,
  installMenus,
  openWorkbench,
  registerHudActionMessages,
  registerSidePanelLifecycle,
  registerSurfaceMessages,
  registerSurfaces,
} from './surfaces';
import { registerWorkspaceMessages } from './workspace';
import { registerRunner, ensureRunnerAlarm, recoverQueue, tick, abortAll } from './runner';
import { refreshSetupStatus } from './setup-status';
import { registerJobSiteMessages, registerJobSiteWatchers } from './job-sites';
import { registerJourneyMessages } from './journey-actions';
registerNetworkMessages();
registerAiMessages();
// Gemini's and Claude's page driver follows the sites the person has allowed.
void syncAiSiteScripts();
chrome.permissions?.onAdded?.addListener(() => void syncAiSiteScripts());
chrome.permissions?.onRemoved?.addListener(() => void syncAiSiteScripts());
registerApplyMessages();
registerCampaignMessages();
registerGmailMessages();
registerRunner();
registerSurfaces();
registerSurfaceMessages();
registerHudActionMessages();
registerSidePanelLifecycle();
registerWorkspaceMessages();
registerJobSiteMessages();
registerJobSiteWatchers();
registerJourneyMessages();
/*
 * The "is setup finished" mirror that LinkedIn tabs read. Rather than threading a refresh through every handler
 * that can finish a step, it is recomputed shortly after any message that could have changed the answer. The
 * debounce collapses the burst of messages one "Accept and continue" click sends into one write.
 */
let setupRefresh: ReturnType<typeof setTimeout> | undefined;
const SETUP_AFFECTING = new Set(['acknowledgeOutreachRisk', 'consent', 'revokeConsent', 'create', 'update', 'delete', 'reset']);
chrome.runtime.onMessage.addListener((input: unknown) => {
  const m = input as { kind?: unknown; action?: unknown } | null;
  if (!m || typeof m !== 'object') return false;
  const relevant =
    (m.kind === 'network' && typeof m.action === 'string' && SETUP_AFFECTING.has(m.action)) ||
    (m.kind === 'campaign' && typeof m.action === 'string' && m.action !== 'view') ||
    (m.kind === 'workspace' && m.action === 'reset');
  if (!relevant) return false;
  clearTimeout(setupRefresh);
  setupRefresh = setTimeout(() => void refreshSetupStatus().catch(() => undefined), 900);
  return false;
});
// Clicking an important background notification takes the person back into the workbench; notifications are
// otherwise passive and never perform a consequential action on their own.
chrome.notifications?.onClicked.addListener(notificationId => {
  void chrome.notifications.clear(notificationId);
  void openWorkbench('overview');
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'network-tick') void networkTick();
});
/*
 * Keyboard shortcuts. There were none, on a tool whose whole point is getting through many applications: every
 * action cost a trip to the toolbar. Both do exactly what their button does, and neither can send anything.
 */
chrome.commands?.onCommand.addListener(command => {
  if (command === 'open-referral-scout') {
    void openWorkbench('overview');
    return;
  }
  if (command !== 'fill-this-application') return;
  void (async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id === undefined) return;
    await startApplyOnTab(tab.id);
  })().catch(() => undefined);
});
import { liveWorkerTabCount, reapOrphanWorkTabs, releaseIdleRenderers } from './network-browser';
import { enableSessionPersistence, registerPressureRelief, snapshot } from './memory-governor';

let starting: Promise<void> | undefined;

/** Runs once per service-worker generation; onInstalled, onStartup and the module's own call share one run. */
function initialize(): Promise<void> {
  starting ??= start().catch(error => {
    starting = undefined;
    throw error;
  });
  return starting;
}

async function start(): Promise<void> {
  await chrome.storage.session?.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })?.catch?.(() => undefined);
  // Fresh installs open the side panel first; the full workbench remains one click away for setup and detailed review.
  await applySurfaceBehaviour();
  await installMenus();
  await openDatabase();
  await reconcileStaleApplySessions().catch(() => 0);
  // Saved people, jobs and answers live in the browser's local database; this keeps the browser from clearing it to
  // free space (unlimitedStorage exempts the extension's storage from eviction).
  await navigator.storage?.persist?.().catch(() => false);
  await pruneAiJobs().catch(() => 0);
  // Pages the previous generation left loaded cost 150-350 MB each and nothing else sweeps them until the person
  // pauses. Nothing of ours is running yet, so this is the safe moment to clear them.
  await reapOrphanWorkTabs().catch(() => 0);
  // Keeps the append-only stores inside their caps, so `all('events')` and friends can never grow without limit.
  await compactStores().catch(() => 0);
  await pruneSkippedContacts().catch(() => 0);
  /*
   * When the machine first reports critical memory pressure, give back what is held for convenience rather than
   * for work: the idle about:blank renderer, and the storage the next full-store read would have allocated.
   * Registered here so the governor never has to import the tab layer that consults it.
   */
  // Only the worker keeps the shared memory state; the workbench reads memory for its own display and no more.
  enableSessionPersistence();
  registerPressureRelief(
    async () => {
      await releaseIdleRenderers().catch(() => false);
      await compactStores().catch(() => 0);
    },
    /*
     * `constrained` is the steady state on a small machine, not an exception, so relief there must not tax the
     * work itself. The spare about:blank tab is only given back when nothing is running: with a worker tab live,
     * the window is in use and closing anything in it would make the next page pay to recreate it. Gated on live
     * tabs rather than on an idle timer because this fires once per tier entry, so a timer would never elapse.
     */
    async () => {
      if (liveWorkerTabCount() > 0) return;
      await releaseIdleRenderers().catch(() => false);
    },
  );
  // One reading now, so the first batch decides on the real machine rather than on the fallback ceiling.
  await snapshot().catch(() => undefined);
  // Updating must never resume the retired Gmail / AI campaign.
  await chrome.alarms.clear('campaign-tick');
  await chrome.alarms.clear('cv-progress');
  if (!(await chrome.alarms.get('network-tick'))) await chrome.alarms.create('network-tick', { periodInMinutes: 1 });
  // The application queue outlives this service worker. Anything the previous generation left mid-form is handed
  // back before the runner claims anything new, so a restart can never leave two workers on one application.
  await recoverQueue().catch(() => undefined);
  await migrateAnswerBank().catch(() => undefined);
  await migrateV4ToV5().catch(() => undefined);
  await migrateV5ToV6().catch(() => undefined);
  await migrateV6ToV7().catch(() => undefined);
  // LinkedIn/CV captures remain source evidence only. Candidate profile records are created only from an
  // explicitly approved ChatGPT reconciliation draft.
  await ensureRunnerAlarm();
  await refreshSetupStatus().catch(() => undefined);
}
// After an install or update, tabs that were already open keep running the old content script, or none at all: the
// browser injects the content script only on a fresh navigation. Put the current content script into those tabs now
// so LinkedIn and ChatGPT work right away, without the person refreshing every open tab after a reload or update.
// Gmail is deliberately absent: `gmailTab()` finds or opens the tab and `ensureScript()` pings before injecting,
// so Gmail pays nothing until the person actually uses an email flow.
const CONTENT_HOSTS = ['https://www.linkedin.com/*', 'https://linkedin.com/*', 'https://chatgpt.com/*'];
async function injectOpenTabs(): Promise<void> {
  const tabs = await chrome.tabs.query({ url: CONTENT_HOSTS }).catch(() => []);
  await Promise.all(
    tabs.map(async tab => {
      if (tab.id === undefined || tab.discarded) return;
      // A reload or update gives the tab a fresh isolated world, so this runs the new script once; a tab that
      // somehow still has it is guarded by the content script itself. Tabs we cannot script are skipped.
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['health.js'] }).catch(() => undefined);
    }),
  );
}
// Put the content script into one tab only if it is not already answering there. Blind re-injection would re-run
// the content modules and register a second copy of their message listeners, so a ping guards it: an up-to-date tab
// replies and is left alone; a tab without the script (opened before this extension loaded, then navigated in-app)
// gets it. This is what makes the messaging card appear on in-app navigation without a manual refresh.
async function ensureContentScript(tabId: number): Promise<void> {
  try {
    const pong = (await chrome.tabs.sendMessage(tabId, { kind: 'network.ping' })) as { ok?: boolean } | undefined;
    if (pong?.ok) return;
  } catch {
    // No receiver in this tab: inject below.
  }
  await chrome.scripting.executeScript({ target: { tabId }, files: ['health.js'] }).catch(() => undefined);
}
// LinkedIn is a single-page app, so moving into Messaging (clicking the Message icon or a conversation) can change
// the tab's URL without a page load. Ensure the content script is present whenever a tab reaches Messaging.
const MESSAGING = /^https:\/\/(www\.)?linkedin\.com\/messaging(\/|$)/;
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  const url = info.url ?? tab.url ?? '';
  if (MESSAGING.test(url)) void ensureContentScript(tabId);
});
// Installing or updating never pauses anything: a new install simply has nothing running, and an update carries on.
// Earlier versions paused here on every reload, which left a "Resume" button on a panel that had never been started.
chrome.runtime.onInstalled.addListener(() => {
  void injectOpenTabs();
  // A test build (0.72.x, developer mode) could keep a log of every fill on this device. That build is gone: its
  // switch and log are deleted here, so nothing it recorded stays behind.
  void chrome.storage.local.remove('rs-dev-mode').catch(() => undefined);
  try {
    indexedDB.deleteDatabase('rs-devlog');
  } catch {
    /* never created */
  }
  void initialize()
    .then(() =>
      updateNetwork(s => {
        if (s.paused && /^Ready when you are\./.test(s.status)) {
          delete s.paused;
          delete s.resumeTo;
          s.status = '';
        }
        return s;
      }),
    )
    .catch(console.error);
});
chrome.runtime.onStartup.addListener(() => {
  // Tab ids start again after a restart, so every in-flight worker from the last session is already invalid.
  abortAll();
  void initialize()
    .then(() => Promise.all([networkTick(), tick()]))
    .catch(console.error);
});
void initialize().catch(console.error);
