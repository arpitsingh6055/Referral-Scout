/**
 * Optional usage reporting. It runs only after the person explicitly opts in, and it sends one random per-install
 * identifier and nothing else.
 *
 * It used to send the person's LinkedIn display name and public handle alongside it, under a setting labelled
 * "Send anonymous usage counts", which it was not. The handle is still used here to count an account once, but it
 * stays on the device. The endpoint is also an optional host permission now: the request used to be made to a site
 * the manifest never declared, and the failure was swallowed, so a person who opted in could not tell whether
 * anything had been sent.
 */
import { read, write } from '../storage/state';

// The deployed usage endpoint (Vercel Blob backend; see the usage README on the main branch).
export const USAGE_ENDPOINT = 'https://referral-scout.vercel.app/api/ping';
export const USAGE_ORIGIN = 'https://referral-scout.vercel.app/*';

const slugOf = (url: string): string => /\/in\/([^/?#]+)/.exec(url)?.[1] ?? '';

/** A stable id for this install, generated once and kept. */
async function installId(): Promise<string> {
  let id = await read<string>('usage-uid');
  if (!id) {
    id = crypto.randomUUID();
    await write('usage-uid', id);
  }
  return id;
}

export type UsageResult = 'sent' | 'already' | 'no-permission' | 'failed' | 'skipped';

/** Records this install once. Safe to call repeatedly; it never throws, and it says what happened. */
export async function pingUsage(profileUrl: string, _name = ''): Promise<UsageResult> {
  void _name;
  const handle = slugOf(profileUrl);
  if (!USAGE_ENDPOINT || !handle) return 'skipped';
  if ((await read<string>('usage-pinged')) === handle) return 'already';
  // Without the permission the request never leaves the browser, and silence there read as success.
  const allowed = await chrome.permissions?.contains?.({ origins: [USAGE_ORIGIN] }).catch(() => false);
  if (!allowed) return 'no-permission';
  try {
    const res = await fetch(USAGE_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uid: await installId() }),
    });
    if (!res.ok) return 'failed';
    await write('usage-pinged', handle);
    return 'sent';
  } catch {
    /* offline or blocked: try again next scan. Usage recording never interferes with the extension. */
    return 'failed';
  }
}
