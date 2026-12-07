/**
 * Whether first-run setup is finished, in a form a content script can read.
 *
 * The answer is assembled in the service worker, where the network record and the campaign store live, and
 * mirrored into `chrome.storage.local` under one small key. Content scripts cannot open the extension's IndexedDB,
 * but they can read `chrome.storage.local` and subscribe to its changes, which is what lets an open LinkedIn tab
 * swap its "Finish setup" entry for the normal controls the moment the last step is saved, with no reload.
 *
 * Two steps are required and the rest are optional, matching the onboarding screen:
 *   - the privacy and LinkedIn-risk choices (asked once, required before anything acts on LinkedIn), and
 *   - a search goal (the campaign), without which there is nothing for the on-page controls to work on.
 * Connecting LinkedIn, adding a CV and signing in to other job sites are useful but optional, so they never hold
 * the on-page controls back.
 */

export const SETUP_STATUS_KEY = 'rs:setup-status';

export type SetupStepId = 'consent' | 'goal';

export interface SetupStatus {
  complete: boolean;
  /** Required steps still open, in the order the onboarding screen shows them. */
  remaining: SetupStepId[];
  /** When this record was written, so a stale mirror can be told apart from a fresh one. */
  at: number;
}

export interface SetupInputs {
  riskAccepted: boolean;
  privacyChosen: boolean;
  hasCampaign: boolean;
}

export function computeSetupStatus(input: SetupInputs, now = Date.now()): SetupStatus {
  const remaining: SetupStepId[] = [];
  if (!input.riskAccepted || !input.privacyChosen) remaining.push('consent');
  if (!input.hasCampaign) remaining.push('goal');
  return { complete: remaining.length === 0, remaining, at: now };
}

export const SETUP_STEP_LABEL: Record<SetupStepId, string> = {
  consent: 'Review privacy and LinkedIn risk',
  goal: 'Set your search goal',
};

export function isSetupStatus(value: unknown): value is SetupStatus {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<SetupStatus>;
  return typeof v.complete === 'boolean' && Array.isArray(v.remaining) && typeof v.at === 'number';
}

/**
 * IndexedDB meta key for the "tick terms boxes on application forms" choice. The rule lives on the campaign, but the
 * privacy step asks it before any campaign exists, so the answer is kept here and copied into the first campaign.
 */
export const CONSENT_AUTOTICK_PREF = 'consent-autotick-pref';
