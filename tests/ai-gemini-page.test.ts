// @vitest-environment-options { "url": "https://gemini.google.com/app" }
/** The Gemini page driver, on a fake Gemini page built from its live markup (see fake-chat-site.ts). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildPage, events, installFakeBrowser, page, ping, runTask } from './fake-chat-site';
import { withAttachment } from '../src/shared/attachment';

const ANSWER = '{"schemaVersion":2,"summary":"Product intern"}';
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  buildPage('gemini');
  // The reasoning summary holds JSON-looking text too: it must never be read as the answer.
  installFakeBrowser('gemini', { thoughts: 'Considering {"draft":true}', parts: ['{"schemaVersion":2,', ANSWER] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

it('types into Gemini’s editor (not its hidden clipboard box), sends once and reads only the answer', async () => {
  await runTask();
  const stages = events.map(e => e.stage);
  expect(stages).toEqual(
    expect.arrayContaining(['prompt_inserted', 'insertion_verified', 'send_clicked', 'user_turn_verified', 'response_extracted']),
  );
  expect(stages).not.toContain('failed');
  expect(page.clicks).toBe(1);
  const extracted = events.find(e => e.stage === 'response_extracted');
  expect(extracted?.text).toBe(ANSWER);
  expect(document.querySelector('.ql-clipboard')!.textContent).toBe('');
  expect(ping()).toMatchObject({ ok: true, site: 'gemini' });
});

it('waits while Gemini is still writing, even after a pause, and never takes half an answer', async () => {
  installFakeBrowser('gemini', { parts: ['{"schemaVersion":2,"summary":'] });
  await runTask({ ms: 12000 });
  expect(events.map(e => e.stage)).not.toContain('response_extracted');
});

it('keeps Gemini on Auto for every task, and puts it back to Auto when another mode was left on', async () => {
  await runTask({ thinking: true });
  expect(events.map(e => e.stage)).toContain('thinking_verified');
  expect(page.modeClicks).toBe(0); // already on Auto: the picker is not touched
  const picker = () => document.querySelector('[data-test-id="bard-mode-menu-button"]')!;
  expect(picker().getAttribute('aria-label')).toMatch(/currently Auto/);

  for (const thinking of [true, false]) {
    buildPage('gemini');
    picker().dispatchEvent(new MouseEvent('click'));
    [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(e => /Deeper/.test(e.textContent!))!.click();
    await runTask({ thinking });
    expect(picker().getAttribute('aria-label')).toMatch(/currently Auto/);
    expect(events.find(e => e.stage === 'response_extracted')?.text).toBe(ANSWER);
  }
});

it('switches on Gemini’s temporary chat when asked, once', async () => {
  await runTask({ temporaryChat: true });
  expect(events.map(e => e.stage)).toContain('temporary_chat_verified');
  expect(page.temporaryClicks).toBe(1);
  expect(document.querySelector('[aria-label="Temporary chat"]')!.getAttribute('aria-pressed')).toBe('true');
});

it('refuses to send into a Gemini chat that already has someone else’s conversation', async () => {
  document.querySelector('#chat-history')!.innerHTML =
    '<div class="conversation-container"><user-query><div class="user-query-container">hi</div></user-query><model-response><message-content><div class="markdown">hello</div></message-content></model-response></div>';
  await runTask();
  expect(events.find(e => e.stage === 'failed')?.error).toMatch(/This Gemini conversation is not empty/);
  expect(page.clicks).toBe(0);
});

it('stops on a Gemini usage-limit notice and says it was Gemini', async () => {
  const alert = document.createElement('div');
  alert.setAttribute('role', 'alert');
  alert.textContent = "You've reached your limit for Deeper analysis. Try again later.";
  document.body.append(alert);
  await runTask();
  expect(events.find(e => e.stage === 'failed')?.error).toMatch(/Gemini reports a usage limit/);
  expect(page.clicks).toBe(0);
});

it('puts the page file in the message when Gemini takes no files (signed out), and sends the whole of it', async () => {
  // The fake page has a file box that ignores files, as signed-out Gemini does.
  const input = document.createElement('input');
  input.type = 'file';
  input.className = 'hidden-file-input';
  document.querySelector('fieldset')!.append(input);
  const prompt = withAttachment('Fill this form. The page is in the attached file.', {
    name: 'application-page.txt',
    text: 'First name [[f1]]\nEmail [[f2]]',
  });
  await runTask({ prompt, ms: 60000 });
  const stages = events.map(e => e.stage);
  expect(stages).toContain('file_inlined');
  expect(stages).not.toContain('file_attached');
  expect(stages).not.toContain('failed');
  expect(page.clicks).toBe(1);
  const sent = document.querySelector('.user-query-container')!.textContent!;
  expect(sent).toContain('ATTACHED FILE application-page.txt:');
  expect(sent).toContain('Email [[f2]]');
  expect(events.find(e => e.stage === 'response_extracted')?.text).toBe(ANSWER);
});

it('attaches the page file through Gemini’s file box and sees Gemini’s chip, which shows the name without “.txt”', async () => {
  const input = document.createElement('input');
  input.type = 'file';
  input.className = 'hidden-file-input';
  document.querySelector('fieldset')!.append(input);
  // As on the live page: the chip reads "TXT" and "application-page" in two spans.
  Object.defineProperty(input, 'files', {
    configurable: true,
    get: () => [],
    set: (files: File[]) => {
      const chip = document.createElement('uploader-file-preview');
      chip.innerHTML = `<gem-attachment><span class="gem-attachment-extension-label">TXT</span><span class="gem-attachment-text">${files[0]!.name.replace(/\.txt$/, '')}</span></gem-attachment>`;
      document.querySelector('fieldset')!.append(chip);
    },
  });
  const prompt = withAttachment('Fill this form. The page is in the attached file.', {
    name: 'application-page.txt',
    text: 'Email [[f2]]',
  });
  await runTask({ prompt });
  const stages = events.map(e => e.stage);
  expect(stages).toContain('file_attached');
  expect(stages).not.toContain('file_inlined');
  expect(document.querySelector('.user-query-container')!.textContent).not.toContain('Email [[f2]]');
  expect(events.find(e => e.stage === 'response_extracted')?.text).toBe(ANSWER);
});

it('removes a page file left in Gemini’s box by an earlier try, so only this page is sent', async () => {
  const fieldset = document.querySelector('fieldset')!;
  const chip = (name: string): HTMLElement => {
    const el = document.createElement('uploader-file-preview');
    el.innerHTML = `<gem-attachment><span class="gem-attachment-extension-label">TXT</span><span class="gem-attachment-text">${name}</span><gem-icon-button class="gem-attachment-close-button"><button></button></gem-icon-button></gem-attachment>`;
    el.querySelector('button')!.addEventListener('click', () => el.remove());
    fieldset.append(el);
    return el;
  };
  chip('application-page');
  chip('application-page (1)');
  const input = document.createElement('input');
  input.type = 'file';
  input.className = 'hidden-file-input';
  fieldset.append(input);
  Object.defineProperty(input, 'files', { configurable: true, get: () => [], set: () => chip('application-page') });
  const prompt = withAttachment('Fill this form.', { name: 'application-page.txt', text: 'Email [[f2]]' });
  await runTask({ prompt });
  expect(events.map(e => e.stage)).toContain('file_attached');
  expect([...document.querySelectorAll('.gem-attachment-text')].map(e => e.textContent)).toEqual(['application-page']);
});
