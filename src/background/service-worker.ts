import { openDatabase, compactStores } from '../storage/database';
import { registerAiMessages, pruneAiJobs } from './network-ai';
import { registerNetworkMessages } from './network-messages';
import { registerApplyMessages } from './apply';
import { updateNetwork, pruneSkippedContacts } from './network';
import { registerCampaignMessages, migrateAnswerBank } from './campaign';
import { migrateV4ToV5 } from './migration-v5';
import { migrateV5ToV6 } from './migration-v6';
import { migrateV6ToV7 } from './migration-v7';
import { migrateV7ToV8 } from './migration-v8';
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
registerNetworkMessages();
registerAiMessages();
registerApplyMessages();
registerCampaignMessages();
registerGmailMessages();
registerRunner();
registerSurfaces();
registerSurfaceMessages();
registerHudActionMessages();
registerSidePanelLifecycle();
registerWorkspaceMessages();
// Clicking an important background notification takes the person back into the workbench; notifications are
// otherwise passive and never perform a consequential action on their own.
chrome.notifications?.onClicked.addListener(notificationId => {
  void chrome.notifications.clear(notificationId);
  void openWorkbench('overview');
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'network-tick') void chrome.alarms.clear('network-tick');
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
  await chrome.storage.sync.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  // Fresh installs open the side panel first; the full workbench remains one click away for setup and detailed review.
  await applySurfaceBehaviour();
  await installMenus();
  await openDatabase();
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
  await chrome.alarms.clear('campaign-tick');
  await chrome.alarms.clear('cv-progress');
  await chrome.alarms.clear('network-tick');
  chrome.power.releaseKeepAwake();
  await recoverQueue().catch(() => undefined);
  await migrateAnswerBank().catch(() => undefined);
  await migrateV4ToV5().catch(() => undefined);
  await migrateV5ToV6().catch(() => undefined);
  await migrateV6ToV7().catch(() => undefined);
  await migrateV7ToV8().catch(() => undefined);
  await ensureRunnerAlarm();
}
// After an install or update, ensure optional AI web session tabs (never LinkedIn) have the current runtime script
// only when the user has already granted host permission to that origin.
const CONTENT_HOSTS = ['https://chatgpt.com/*'];
async function injectOpenTabs(): Promise<void> {
  const tabs = await chrome.tabs.query({ url: CONTENT_HOSTS }).catch(() => []);
  await Promise.all(
    tabs.map(async tab => {
      if (tab.id === undefined || tab.discarded || !tab.url) return;
      const origin = `${new URL(tab.url).origin}/*`;
      const allowed = (await chrome.permissions?.contains?.({ origins: [origin] }).catch(() => false)) ?? false;
      if (!allowed) return;
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['health.js'] }).catch(() => undefined);
    }),
  );
}
chrome.runtime.onInstalled.addListener(() => {
  void injectOpenTabs();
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
    .then(() => tick())
    .catch(console.error);
});
void initialize().catch(console.error);
