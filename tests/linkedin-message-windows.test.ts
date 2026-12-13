// @vitest-environment-options { "url": "https://www.linkedin.com/in/aditya/" }
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const URL_ = 'https://www.linkedin.com/in/aditya/';
let listener!: (input: unknown, sender: unknown, respond: (r: unknown) => void) => boolean | void;

/*
 * Reproduces the live failure of 28 November 2026. Aditya was a first-degree connection with an open thread, so
 * LinkedIn had two elements carrying his name: the expanded conversation and the collapsed bubble beside it. The
 * resolver accepted a match only when exactly one window was found, so two matches read the same as none and the
 * engine reported "the message window for this person did not open" while that window was plainly on screen. The
 * send was then retried every five minutes until he was filed as skipped — a person already connected, already
 * messaged.
 */
function profile(): HTMLElement {
  document.body.innerHTML = `<main><section><div componentkey="com.linkedin.sdui.profile.card.refXYZTopcard" class="i87k8o"><h2>Aditya Vishwakarma</h2><p>· 1st</p><p>Manager Talent Acquisition at MetaGo Health</p><p>Mumbai, India</p><p>·</p><p><a href="/in/aditya/overlay/contact-info/">Contact info</a></p><div id="actions"><a id="msg" href="/messaging/thread/x/">Message</a><button>More</button></div></div></section></main>`;
  return document.getElementById('actions')!;
}
function window_(options: {
  name: string;
  history?: boolean;
  composer?: boolean;
  collapsed?: boolean;
  day?: string;
  sendButton?: boolean;
}): void {
  const d = document.createElement('div');
  if (options.collapsed) d.className = 'msg-overlay-conversation-bubble';
  else {
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-label', 'Messaging');
  }
  d.innerHTML =
    `<header><h2 class="msg-overlay-bubble-header__title">${options.name}</h2></header>` +
    `<a href="/in/${options.name === 'Aditya Vishwakarma' ? 'aditya' : 'someone-else'}/">${options.name}</a>` +
    (options.day ? `<time class="msg-s-message-list__time-heading">${options.day}</time>` : '') +
    (options.history ? '<div class="msg-s-event-listitem__body">Hi Aditya, I’m exploring product management opportunities.</div>' : '') +
    (options.composer ? '<div class="msg-form__contenteditable" role="textbox" contenteditable="true"></div>' : '') +
    (options.sendButton ? '<button type="submit">Send</button>' : '');
  document.body.append(d);
  // Pressing Send posts the typed text as a new bubble, as LinkedIn does.
  d.querySelector('button[type="submit"]')?.addEventListener('click', () => {
    const editor = d.querySelector<HTMLElement>('.msg-form__contenteditable')!;
    const bubble = document.createElement('div');
    bubble.className = 'msg-s-event-listitem__body';
    bubble.textContent = editor.textContent ?? '';
    editor.textContent = '';
    d.insertBefore(bubble, editor);
  });
}
async function send(body = 'Following up on the Product Management Intern role.', quietDays = 0) {
  const cmd = {
    kind: 'network.page',
    requestId: crypto.randomUUID(),
    deadline: Date.now() + 60000,
    action: 'message',
    url: URL_,
    intentId: crypto.randomUUID(),
    body,
    noteMode: 'none',
    quietDays,
  };
  return new Promise<{ ok: boolean; data?: { state: string }; error?: string }>(resolve =>
    listener(cmd, { id: 'abc', url: 'chrome-extension://abc/service-worker.js', origin: 'chrome-extension://abc' }, resolve as never),
  );
}

beforeEach(async () => {
  vi.resetModules();
  delete (globalThis as { __referralScoutNetworkV1?: boolean }).__referralScoutNetworkV1;
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    return (this.closest('[hidden]') ? [] : [{}]) as unknown as DOMRectList;
  });
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    get(this: HTMLElement) {
      return this.textContent ?? '';
    },
  });
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'abc',
      getURL: (p: string) => `chrome-extension://abc/${p}`,
      onMessage: { addListener: vi.fn() },
      sendMessage: vi.fn().mockResolvedValue({ allowed: true }),
    },
  });
  await import('../src/content/network');
  listener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]![0] as typeof listener;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

it('recognises an existing conversation when LinkedIn shows two windows for the same person', async () => {
  profile();
  window_({ name: 'Aditya Vishwakarma', history: true, composer: true });
  window_({ name: 'Aditya Vishwakarma', collapsed: true });
  const reply = await send();
  expect(reply).toMatchObject({ ok: true, data: { state: 'conversation' } });
});

it('does not claim the window failed to open when a conversation is already in progress', async () => {
  profile();
  window_({ name: 'Aditya Vishwakarma', history: true, composer: true });
  window_({ name: 'Aditya Vishwakarma', collapsed: true });
  const reply = await send();
  expect(reply.error ?? '').not.toMatch(/did not open/i);
});

it('refuses in plain words when two windows disagree about whose they are, instead of saying nothing opened', async () => {
  profile();
  window_({ name: 'Aditya Vishwakarma', composer: true });
  const other = document.createElement('div');
  other.setAttribute('role', 'dialog');
  other.setAttribute('aria-label', 'Messaging');
  other.innerHTML =
    '<header><h2 class="msg-overlay-bubble-header__title">Viraj Yashwantrao</h2></header><a href="/in/aditya/">Aditya Vishwakarma</a><div class="msg-form__contenteditable" role="textbox" contenteditable="true"></div>';
  document.body.append(other);
  const reply = await send();
  expect(reply.ok).toBe(false);
  expect(reply.error ?? '').toMatch(/more than one linkedin message window/i);
}, 30000);

/*
 * 13 Dec 2026: a referral ask to someone you already know was never sent if you had ever messaged them, even a
 * "congrats" a year ago. A chat quiet for 30 days or more now gets the ask; a recent one is still left to you.
 */
it('adds the referral ask to a chat that has been quiet for 30 days or more', async () => {
  profile();
  window_({ name: 'Aditya Vishwakarma', history: true, composer: true, day: 'Mar 3, 2025', sendButton: true });
  const reply = await send('Hi Aditya, would you refer me for the Product Intern role at MetaGo?', 30);
  expect(reply).toMatchObject({ ok: true, data: { state: 'messaged' } });
  expect(document.body.textContent).toContain('would you refer me for the Product Intern role');
});

it('leaves a chat active in the last 30 days alone, and an old chat too when the command does not allow it', async () => {
  profile();
  window_({ name: 'Aditya Vishwakarma', history: true, composer: true, day: 'Today', sendButton: true });
  expect(await send('Hi Aditya, would you refer me?', 30)).toMatchObject({ ok: true, data: { state: 'conversation' } });
  document.body.innerHTML = '';
  profile();
  window_({ name: 'Aditya Vishwakarma', history: true, composer: true, day: 'Mar 3, 2025', sendButton: true });
  expect(await send('Hi Aditya, would you refer me?', 0)).toMatchObject({ ok: true, data: { state: 'conversation' } });
  expect(document.body.textContent).not.toContain('would you refer me');
});

/*
 * 13 Dec 2026: after LinkedIn stopped responding mid-send, the message is looked at again by itself. If the earlier
 * attempt did go out, the chat holds the exact message: that counts as sent, and nothing is typed a second time.
 */
it('counts a message already in the chat as sent, and never types it twice', async () => {
  profile();
  window_({ name: 'Aditya Vishwakarma', history: true, composer: true, day: 'Today', sendButton: true });
  const body = 'Hi Aditya, I’m exploring product management opportunities.';
  expect(await send(body, 0)).toMatchObject({ ok: true, data: { state: 'messaged' } });
  expect(document.querySelectorAll('.msg-s-event-listitem__body')).toHaveLength(1);
  expect(document.querySelector<HTMLElement>('.msg-form__contenteditable')!.textContent).toBe('');
}, 30000);
