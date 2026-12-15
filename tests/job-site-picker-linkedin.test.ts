// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';

const store: Record<string, unknown> = {};
beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  for (const k of Object.keys(store)) delete store[k];
  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      local: {
        get: vi.fn(async (k: string) => (k in store ? { [k]: store[k] } : {})),
        set: vi.fn(async (o: Record<string, unknown>) => Object.assign(store, o)),
      },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    permissions: { contains: vi.fn(async () => true), request: vi.fn(async () => true) },
    runtime: { sendMessage: vi.fn(async () => ({ ok: true })) },
  };
});

it('lets LinkedIn be switched off and on from the side panel when Google Jobs is on', async () => {
  const { jobSitePicker } = await import('../src/ui/job-site-picker');
  const root = jobSitePicker();
  document.body.append(root);
  await new Promise(r => setTimeout(r, 0));
  await new Promise(r => setTimeout(r, 0));
  const chip = (): HTMLButtonElement =>
    [...root.querySelectorAll<HTMLButtonElement>('.site-chip')].find(c => c.textContent === 'LinkedIn')!;
  expect(chip().tagName).toBe('BUTTON');
  expect(chip().getAttribute('aria-pressed')).toBe('true');
  chip().click();
  expect(chip().getAttribute('aria-pressed')).toBe('false');
  expect(store['rs:linkedin-jobs']).toBe(false);
  chip().click();
  expect(chip().getAttribute('aria-pressed')).toBe('true');
  expect(store['rs:linkedin-jobs']).toBe(true);
});

it('lets LinkedIn be switched off even with no other site on, and says LinkedIn will still be searched', async () => {
  store['rs:job-sites'] = { google: { enabled: false, session: 'signed-in' } };
  const { jobSitePicker } = await import('../src/ui/job-site-picker');
  const root = jobSitePicker();
  document.body.append(root);
  for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r, 0));
  const chip = (): HTMLButtonElement =>
    [...root.querySelectorAll<HTMLButtonElement>('.site-chip')].find(c => c.textContent === 'LinkedIn')!;
  chip().click();
  expect(chip().getAttribute('aria-pressed')).toBe('false');
  expect(root.textContent).toContain('No job site is on');
});
