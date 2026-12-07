/**
 * Keeps the content-script-readable mirror of "is setup finished" (see shared/setup-status) up to date.
 *
 * It is recomputed whenever the workbench reads its view, after the steps that can finish setup, on start-up, and
 * on demand from a content script that finds no mirror yet (a first run, or a profile upgraded from a version that
 * never wrote one). Writing only when the answer changed keeps `storage.onChanged` quiet in every open tab.
 */

import { activeCampaign } from '../shared/persistence/campaign-store';
import { computeSetupStatus, isSetupStatus, SETUP_STATUS_KEY, type SetupStatus } from '../shared/setup-status';
import { getNetwork } from './network';

export async function readSetupInputs(): Promise<{ riskAccepted: boolean; privacyChosen: boolean; hasCampaign: boolean }> {
  const [network, campaign] = await Promise.all([getNetwork().catch(() => null), activeCampaign().catch(() => undefined)]);
  return {
    riskAccepted: !!network?.outreachRiskAckAt,
    privacyChosen: network?.usageConsent !== undefined,
    hasCampaign: !!campaign,
  };
}

export async function refreshSetupStatus(): Promise<SetupStatus> {
  const next = computeSetupStatus(await readSetupInputs());
  try {
    const stored = (await chrome.storage.local.get(SETUP_STATUS_KEY))[SETUP_STATUS_KEY];
    const same = isSetupStatus(stored) && stored.complete === next.complete && stored.remaining.join() === next.remaining.join();
    if (!same) await chrome.storage.local.set({ [SETUP_STATUS_KEY]: next });
  } catch {
    /* storage unavailable in tests: the computed answer is still returned */
  }
  return next;
}
