import type { OutreachWhyEntry } from '../shared/outreach-validator';
import { mutate } from '../storage/state';

const LEDGER_KEY = 'outreach-why';
const MAX_LEDGER_ENTRIES = 200;

/** Derives an opaque short key so ledger diagnostics never store raw recipient email addresses or full URLs. */
export function anonymizeRecipientKey(urlOrEmail: string): string {
  const s = String(urlOrEmail ?? '')
    .trim()
    .toLowerCase();
  if (!s) return 'unknown';
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `r-${(h >>> 0).toString(16)}`;
}

/** Records a redacted "why this message" audit entry in local IndexedDB (never leaves the device). */
export async function appendOutreachWhy(entry: Omit<OutreachWhyEntry, 'at'>): Promise<void> {
  try {
    await mutate<OutreachWhyEntry[]>(LEDGER_KEY, old => {
      const next: OutreachWhyEntry = { at: Date.now(), ...entry };
      return [...(Array.isArray(old) ? old : []), next].slice(-MAX_LEDGER_ENTRIES);
    });
  } catch {
    // Telemetry ledger writes must never break sending/drafting flows if storage is closing in a test tear-down.
  }
}
