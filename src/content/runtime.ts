/*
 * The content script that runs on LinkedIn and ChatGPT.
 *
 * Two kinds of module live here. The message handlers (network, gmail, network-ai) do the work the background asks
 * for in the extension's own work tabs and must always be present, setup or not: reading the person's own profile
 * is itself one of the setup steps. The on-page controls (Remember, referral buttons, the reply copilot, hiring-post
 * bars and the progress HUD) are only installed once first-run setup is finished. Until then a LinkedIn tab shows
 * one "Finish setup" entry instead, and it swaps to the full controls the moment setup completes, with no reload.
 */
import './network';
import './gmail';
import './network-ai';
import { startRememberControls } from './remember';
import { startReplyCopilot } from './reply';
import { initInPageWayfindingHud } from './floating-hud';
import { startHiringPostCapture } from './hiring-post';
import { startAutoApplyButton } from './auto-apply-button';
import { removeSetupEntry, showSetupEntry } from './setup-entry';
import { isSetupStatus, SETUP_STATUS_KEY, type SetupStatus } from '../shared/setup-status';

const onLinkedIn = location.hostname.endsWith('linkedin.com') && window.top === window;

let controlsStarted = false;
function startControls(): void {
  if (controlsStarted) return;
  controlsStarted = true;
  removeSetupEntry();
  initInPageWayfindingHud();
  startRememberControls();
  startReplyCopilot();
  // "Auto apply" beside LinkedIn's Easy Apply / Apply on a job (14 Dec 2026).
  if (onLinkedIn) startAutoApplyButton();
  // Feed hiring posts: only on LinkedIn, only in the top frame, and guarded so a re-injected script does not
  // install a second observer on the same tab.
  const hiringGuard = globalThis as typeof globalThis & { __referralScoutHiringPosts?: boolean };
  if (!hiringGuard.__referralScoutHiringPosts && onLinkedIn) {
    hiringGuard.__referralScoutHiringPosts = true;
    startHiringPostCapture();
  }
}

function apply(status: SetupStatus): void {
  if (status.complete) startControls();
  else if (!controlsStarted) showSetupEntry(status);
}

/** Asks the background to compute (and mirror) the answer when there is no mirror yet, as on a first run. */
async function askBackground(): Promise<SetupStatus | undefined> {
  try {
    const reply = (await chrome.runtime.sendMessage({ type: 'HUD_ACTION_SETUP_STATUS' })) as { setup?: unknown } | undefined;
    return isSetupStatus(reply?.setup) ? reply.setup : undefined;
  } catch {
    return undefined;
  }
}

const runtimeGuard = globalThis as typeof globalThis & { __referralScoutSurfaces?: boolean };
if (onLinkedIn && !runtimeGuard.__referralScoutSurfaces && typeof chrome !== 'undefined' && chrome.storage?.local) {
  runtimeGuard.__referralScoutSurfaces = true;
  void (async () => {
    let status: SetupStatus | undefined;
    try {
      const stored = (await chrome.storage.local.get(SETUP_STATUS_KEY))[SETUP_STATUS_KEY];
      if (isSetupStatus(stored)) status = stored;
    } catch {
      /* fall through to the background */
    }
    status ??= await askBackground();
    /*
     * If neither answers, the extension is mid-reload or broken. Showing the full controls then would be the
     * wrong failure for a new install, and hiding them would be the wrong one for an existing user; the entry is
     * the safer of the two because it only ever opens the dashboard.
     */
    apply(status ?? { complete: false, remaining: ['consent', 'goal'], at: Date.now() });
  })();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(SETUP_STATUS_KEY in changes)) return;
    const next = changes[SETUP_STATUS_KEY]?.newValue;
    if (isSetupStatus(next)) apply(next);
  });
} else if (!onLinkedIn) {
  // ChatGPT and other hosts never show the LinkedIn controls; the progress HUD there keeps its old behaviour.
  initInPageWayfindingHud();
}
