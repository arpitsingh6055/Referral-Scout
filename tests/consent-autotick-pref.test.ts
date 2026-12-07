import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDatabase, closeDatabase } from '../src/storage/database';
import { read } from '../src/storage/state';
import { CONSENT_AUTOTICK_PREF } from '../src/shared/setup-status';

/**
 * The privacy step asks "may autofill tick employer terms boxes?" before any campaign exists, but the rule lives on
 * the campaign. It used to be held only in page memory: the saved summary said "you tick them" straight after the
 * person switched it on, and a reload lost it. These pin the fix: the answer is stored at once and the first
 * campaign starts with it.
 */

type Listener = (input: unknown, sender: unknown, respond: (r: unknown) => void) => boolean;
let listener: Listener | undefined;

beforeEach(() => {
  listener = undefined;
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'test-extension',
      getURL: (p: string) => `chrome-extension://test-extension/${p}`,
      onMessage: { addListener: (fn: Listener) => (listener = fn) },
    },
    alarms: { create: () => undefined, clear: async () => true, get: async () => undefined, onAlarm: { addListener: () => undefined } },
    storage: { local: { get: async () => ({}), set: async () => undefined }, onChanged: { addListener: () => undefined } },
    tabs: { query: async () => [], create: async () => ({ id: 1 }), sendMessage: async () => ({ ok: true }) },
    scripting: { executeScript: async () => [] },
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.resetModules();
  await clearDatabase();
  await closeDatabase();
});

async function send(
  request: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string; view?: { campaign?: { application: { allowConsentAutoTick?: boolean } } } }> {
  if (!listener) (await import('../src/background/campaign')).registerCampaignMessages();
  return new Promise(resolve => {
    listener!(
      { kind: 'campaign', ...request },
      { id: 'test-extension', url: 'chrome-extension://test-extension/workbench.html' },
      resolve as (r: unknown) => void,
    );
  });
}

describe('terms-box choice made before a campaign exists', () => {
  it('is stored instead of being refused for want of a campaign', async () => {
    const reply = await send({ action: 'rules', allowConsentAutoTick: true });
    expect(reply.ok).toBe(true);
    expect(await read<boolean>(CONSENT_AUTOTICK_PREF)).toBe(true);
  });

  it('is copied into the first campaign', async () => {
    await send({ action: 'rules', allowConsentAutoTick: true });
    const created = await send({ action: 'create', name: 'PM search', targetRoles: ['Product Manager'], location: 'Bengaluru' });
    expect(created.ok).toBe(true);
    expect(created.view?.campaign?.application.allowConsentAutoTick).toBe(true);
  });

  it('leaves the safe default (off) when the person never chose', async () => {
    const created = await send({ action: 'create', name: 'PM search', targetRoles: ['Product Manager'], location: 'Bengaluru' });
    expect(created.view?.campaign?.application.allowConsentAutoTick).toBe(false);
  });

  it('still refuses other rule changes until a campaign exists', async () => {
    const reply = await send({ action: 'rules', concurrency: 1 });
    expect(reply.ok).toBe(false);
  });
});
