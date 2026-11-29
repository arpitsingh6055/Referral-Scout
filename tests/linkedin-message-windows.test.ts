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
function window_(options: { name: string; history?: boolean; composer?: boolean; collapsed?: boolean }): void {
  const d = document.createElement('div');
  if (options.collapsed) d.className = 'msg-overlay-conversation-bubble';
  else {
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-label', 'Messaging');
  }
  d.innerHTML =
    `<header><h2 class="msg-overlay-bubble-header__title">${options.name}</h2></header>` +
    `<a href="/in/${options.name === 'Aditya Vishwakarma' ? 'aditya' : 'someone-else'}/">${options.name}</a>` +
    (options.history ? '<div class="msg-s-event-listitem__body">Hi Aditya, I’m exploring product management opportunities.</div>' : '') +
    (options.composer ? '<div class="msg-form__contenteditable" role="textbox" contenteditable="true"></div>' : '');
  document.body.append(d);
}
async function send(body = 'Following up on the Product Management Intern role.') {
  const cmd = {
    kind: 'network.page',
    requestId: crypto.randomUUID(),
    deadline: Date.now() + 60000,
    action: 'message',
    url: URL_,
    intentId: crypto.randomUUID(),
    body,
    noteMode: 'none',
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

it('refuses LinkedIn messaging automation when an existing conversation window is open under Gate 1', async () => {
  profile();
  window_({ name: 'Aditya Vishwakarma', history: true, composer: true });
  window_({ name: 'Aditya Vishwakarma', collapsed: true });
  const reply = await send();
  expect(reply.ok).toBe(false);
  expect(reply.error ?? '').toMatch(/disabled in Referral Scout v0\.62\.0/i);
});

it('does not claim the window failed to open when a conversation is already in progress', async () => {
  profile();
  window_({ name: 'Aditya Vishwakarma', history: true, composer: true });
  window_({ name: 'Aditya Vishwakarma', collapsed: true });
  const reply = await send();
  expect(reply.error ?? '').not.toMatch(/did not open/i);
});

it('blocks messaging DOM interaction across multiple LinkedIn windows under Gate 1', async () => {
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
  expect(reply.error ?? '').toMatch(/disabled in Referral Scout v0\.62\.0/i);
}, 30000);
