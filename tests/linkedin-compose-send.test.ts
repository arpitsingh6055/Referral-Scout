// @vitest-environment-options { "url": "https://www.linkedin.com/messaging/compose/?recipient=ACoAAexample&interop=msgOverlay" }
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/*
 * Reproduces the live failure of 12 December 2026. Shalin Bhansali was already a 1st-degree connection: his profile
 * shows Message and More, no Connect. "Message" is a link to /messaging/compose/, so the engine navigates there and
 * asks the page to finish the send ("composeSend"). The page handler waited for a PROFILE header first, which the
 * composer page never has, so every message to an existing connection failed after 15 seconds with
 * "Critical selector/state did not become ready".
 *
 * The page below is the composer's real structure, read from the live page that day: the editor and Send button sit
 * in a .msg-convo-wrapper, and the recipient is named only by links to /in/<name>/ (no msg-compose__profile-link).
 */
const URL_ = 'https://www.linkedin.com/in/shalin-bhansali/';
let listener!: (input: unknown, sender: unknown, respond: (r: unknown) => void) => boolean | void;
let delivered: string[] = [];

function composer(recipient = 'shalin-bhansali'): void {
  delivered = [];
  document.body.innerHTML = `<main><div class="msg__list-detail"><div class="msg-convo-wrapper msg-thread msg-compose-container">
    <a class="ember-view" href="/in/${recipient}/"><span>Status is offline</span></a>
    <a class="profile-card-one-to-one__profile-link" href="/in/${recipient}/">Shalin Bhansali</a>
    <ul class="msg-s-message-list-content"></ul>
    <div class="msg-form__contenteditable" role="textbox" contenteditable="true"><p><br></p></div>
    <button id="send">Send</button>
  </div></div></main>`;
  const editor = document.querySelector<HTMLElement>('.msg-form__contenteditable')!;
  document.getElementById('send')!.addEventListener('click', () => {
    const text = editor.textContent ?? '';
    delivered.push(text);
    document
      .querySelector('.msg-s-message-list-content')!
      .insertAdjacentHTML('beforeend', `<li class="msg-s-event-listitem"><p class="msg-s-event-listitem__body">${text}</p></li>`);
    editor.innerHTML = '<p><br></p>';
  });
}
async function composeSend(body: string) {
  const cmd = {
    kind: 'network.page',
    requestId: crypto.randomUUID(),
    deadline: Date.now() + 60000,
    action: 'composeSend',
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

it('sends to an existing connection on LinkedIn’s full-page composer, which has no profile header', async () => {
  composer();
  const started = Date.now();
  const reply = await composeSend('Hi Shalin, I saw the Product Intern role at IDfy and wanted to ask about it.');
  expect(reply.error).toBeUndefined();
  expect(reply).toMatchObject({ ok: true, data: { state: 'messaged' } });
  expect(delivered).toEqual(['Hi Shalin, I saw the Product Intern role at IDfy and wanted to ask about it.']);
  // It must not sit out a 15-second wait for a header that is never there.
  expect(Date.now() - started).toBeLessThan(10000);
}, 20000);

it('still refuses a composer opened for somebody else, and says nothing was sent', async () => {
  composer('someone-else');
  const reply = await composeSend('Hi Shalin.');
  expect(reply.ok).toBe(false);
  expect(reply.error).toMatch(/was NOT sent/);
  expect(reply.error).not.toMatch(/Critical selector/);
  expect(delivered).toEqual([]);
}, 30000);
