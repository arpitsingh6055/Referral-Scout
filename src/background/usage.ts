import { read } from '../storage/state';

/**
 * One optional usage counter for anonymous adoption metrics. Off unless opted in during setup/settings.
 * v0.62.0: Sends ONLY a random local install UUID and extension version — never name or LinkedIn profile handle.
 */
export const USAGE_ENDPOINT = 'https://referral-scout.vercel.app/api/ping';
const USAGE_KEY = 'network.usage.v1';

interface UsageState {
  consent: boolean;
  uid: string;
  sentAt: number;
}

const uid = (): string => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export async function pingUsage(_unusedFirst?: string, _unusedSecond?: string): Promise<void> {
  if (!USAGE_ENDPOINT) return;
  const u = await read<UsageState>(USAGE_KEY);
  if (!u?.consent || u.sentAt) return;
  const version = (globalThis as { chrome?: typeof chrome }).chrome?.runtime?.getManifest?.().version ?? '0.62.0';
  try {
    await fetch(USAGE_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ uid: u.uid || uid(), version, at: new Date().toISOString() }),
    });
  } catch {
    // Never interrupt setup or surface an error for an optional counter.
  }
}
