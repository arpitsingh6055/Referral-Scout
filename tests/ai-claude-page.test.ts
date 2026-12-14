// @vitest-environment-options { "url": "https://claude.ai/new" }
/** The Claude page driver, on a fake claude.ai page built from its live markup (see fake-chat-site.ts). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildPage, events, installFakeBrowser, page, ping, runTask } from './fake-chat-site';

const ANSWER = '{"schemaVersion":2,"summary":"Product intern"}';
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  buildPage('claude');
  installFakeBrowser('claude', { thoughts: 'Weighing {"x":1}', parts: ['{"schemaVersion":2,', ANSWER] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

it('types into Claude’s editor, sends once and reads the answer without its status line or heading', async () => {
  await runTask();
  const stages = events.map(e => e.stage);
  expect(stages).toEqual(
    expect.arrayContaining(['prompt_inserted', 'insertion_verified', 'send_clicked', 'user_turn_verified', 'response_extracted']),
  );
  expect(stages).not.toContain('failed');
  expect(page.clicks).toBe(1);
  expect(events.find(e => e.stage === 'response_extracted')?.text).toBe(ANSWER);
  expect(ping()).toMatchObject({ ok: true, site: 'claude' });
});

it('waits for Claude to mark the answer finished: a complete JSON object while data-is-streaming is true is not taken', async () => {
  // The answer is complete 0.8 s after sending, but Claude keeps data-is-streaming="true" for 2.5 s more.
  installFakeBrowser('claude', { parts: [ANSWER] });
  await runTask();
  const extracted = events.find(e => e.stage === 'response_extracted');
  expect(extracted?.text).toBe(ANSWER);
  expect(extracted?.writing).toBe(false);
});

it('raises a Low effort to Medium for a task that should think, and leaves the person’s effort alone otherwise', async () => {
  await runTask({ thinking: true });
  expect(events.map(e => e.stage)).toContain('thinking_verified');
  expect(document.querySelector('[data-testid="model-selector-dropdown"]')!.getAttribute('aria-label')).toBe('Model: Opus 5 Medium');

  buildPage('claude');
  await runTask({ thinking: false });
  expect(page.modeClicks).toBe(0);
  expect(document.querySelector('[data-testid="model-selector-dropdown"]')!.getAttribute('aria-label')).toBe('Model: Opus 5 Low');
});

it('switches on Claude’s incognito chat when asked', async () => {
  await runTask({ temporaryChat: true });
  expect(events.map(e => e.stage)).toContain('temporary_chat_verified');
  expect(page.temporaryClicks).toBe(1);
});

it('does not send when Claude is on its sign-in page', async () => {
  const link = document.createElement('a');
  link.href = '/login';
  link.textContent = 'Log in';
  document.body.append(link);
  await runTask();
  expect(events.find(e => e.stage === 'failed')?.error).toMatch(/Sign in to Claude/);
  expect(page.clicks).toBe(0);
});
