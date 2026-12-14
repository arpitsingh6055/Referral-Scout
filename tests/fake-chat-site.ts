/**
 * Fake Gemini and Claude pages for the page-driver tests, built from the markup read on the live sites in December
 * 2026 (Claude from an existing conversation; Gemini signed out, its answer markup from its public element names).
 * They behave like the real editors where it matters: typed text lands as <p> paragraphs, Send appears only once the
 * text is there, the answer streams in pieces and is marked finished only at the end.
 */
import { expect, vi } from 'vitest';

export const ID = 'b'.repeat(64);
export const PROMPT = ['Return ONLY one JSON object.', '', '# Sources', '- CV: Product intern, 2025'].join('\n');
/** Every stage the driver reports, with whether the site still said it was writing at that moment. */
export const events: { stage: string; text?: string; error?: string; writing?: boolean; at?: number }[] = [];
export const page = { clicks: 0, modeClicks: 0, temporaryClicks: 0, sentAt: 0 };

type Site = 'gemini' | 'claude';

export function buildPage(site: Site): void {
  page.clicks = 0;
  page.modeClicks = 0;
  page.temporaryClicks = 0;
  events.length = 0;
  if (site === 'gemini')
    document.body.innerHTML = `
      <bard-sidenav><nav><a href="/app/old">An older chat</a></nav></bard-sidenav>
      <main><div id="chat-history"></div></main>
      <input-area-v2>
        <fieldset class="input-area-fieldset">
          <rich-textarea class="text-input-field_textarea ql-container ql-bubble">
            <div class="ql-editor ql-blank textarea" contenteditable="true" role="textbox" aria-label="Enter a prompt for Gemini"><p><br></p></div>
            <div class="ql-clipboard" contenteditable="true" tabindex="-1"></div>
          </rich-textarea>
          <button data-test-id="bard-mode-menu-button" aria-label="Open mode picker, currently Auto">Auto</button>
          <button aria-label="Dictate (^⇧D)"></button>
        </fieldset>
      </input-area-v2>
      <button aria-label="Temporary chat" aria-pressed="false"></button>`;
  else
    document.body.innerHTML = `
      <nav><a href="/chat/old">An older chat</a></nav>
      <main>
        <div data-testid="transcript-list"></div>
        <form><fieldset>
          <div data-testid="chat-input" contenteditable="true" role="textbox" class="tiptap ProseMirror" aria-label="Write your prompt to Claude"><p><br></p></div>
          <input id="chat-input-file-upload-onpage" data-testid="file-upload" type="file" hidden multiple>
          <button data-testid="chat-input-attach" aria-label="Add files, connectors, and more"></button>
          <button data-testid="model-selector-dropdown" aria-label="Model: Opus 5 Low">Opus 5 Low</button>
          <button data-testid="chat-input-send" aria-label="Send message" disabled></button>
        </fieldset></form>
      </main>
      <button aria-label="Use incognito"></button>`;
  wireMenus(site);
}

const editor = (site: Site) => document.querySelector<HTMLElement>(site === 'gemini' ? '.ql-editor' : '[data-testid="chat-input"]')!;

/** The menus a page driver opens: Gemini's mode picker, Claude's model picker with its Effort submenu. */
function wireMenus(site: Site): void {
  const menu = (items: [string, () => void][], role = 'menuitemradio'): void => {
    document.querySelector('[role="menu"]')?.remove();
    const m = document.createElement('div');
    m.setAttribute('role', 'menu');
    for (const [label, pick] of items) {
      const item = document.createElement('div');
      item.setAttribute('role', role);
      item.textContent = label;
      item.addEventListener('click', () => {
        pick();
        if (role === 'menuitemradio') m.remove();
      });
      m.append(item);
    }
    document.body.append(m);
  };
  if (site === 'gemini') {
    const btn = document.querySelector<HTMLElement>('[data-test-id="bard-mode-menu-button"]')!;
    const set = (name: string) => {
      btn.textContent = name;
      btn.setAttribute('aria-label', `Open mode picker, currently ${name}`);
    };
    btn.addEventListener('click', () => {
      page.modeClicks++;
      menu([
        ['Auto Adapts to your needs', () => set('Auto')],
        ['Everyday help 4 Hydrogen', () => set('Everyday help')],
        ['Deeper analysis 4 Neon New', () => set('Deeper analysis')],
        ['Code & complex work 4 Carbon', () => set('Code & complex work')],
      ]);
    });
    const temp = document.querySelector<HTMLElement>('[aria-label="Temporary chat"]')!;
    temp.addEventListener('click', () => {
      page.temporaryClicks++;
      temp.setAttribute('aria-pressed', temp.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
    });
  } else {
    const btn = document.querySelector<HTMLElement>('[data-testid="model-selector-dropdown"]')!;
    btn.addEventListener('click', () => {
      page.modeClicks++;
      document.querySelector('[role="menu"]')?.remove();
      const m = document.createElement('div');
      m.setAttribute('role', 'menu');
      const effort = document.createElement('div');
      effort.setAttribute('role', 'menuitem');
      effort.textContent = 'Effort Low';
      effort.addEventListener('click', () => {
        const sub = document.createElement('div');
        sub.setAttribute('role', 'menu');
        for (const level of ['Low', 'Medium', 'High Recommended', 'Extra', 'Max']) {
          const item = document.createElement('div');
          item.setAttribute('role', 'menuitemradio');
          item.textContent = level;
          item.addEventListener('click', () => {
            const name = level.split(' ')[0];
            btn.textContent = `Opus 5 ${name}`;
            btn.setAttribute('aria-label', `Model: Opus 5 ${name}`);
            sub.remove();
            m.remove();
          });
          sub.append(item);
        }
        document.body.append(sub);
      });
      m.append(effort);
      document.body.append(m);
    });
    const incognito = document.querySelector<HTMLElement>('[aria-label="Use incognito"]')!;
    incognito.addEventListener('click', () => {
      page.temporaryClicks++;
      incognito.setAttribute('aria-label', 'Exit incognito');
    });
  }
}

/** jsdom has no layout, innerText or execCommand: these do what Chrome and the sites' editors do. */
export function installFakeBrowser(site: Site, answer: { thoughts?: string; parts: string[] }): void {
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    get(this: HTMLElement) {
      if (this.hidden || this.closest('[hidden]')) return '';
      const paragraphs = [...this.children].filter(c => c.tagName === 'P');
      return paragraphs.length ? paragraphs.map(p => p.textContent ?? '').join('\n\n') : (this.textContent ?? '');
    },
  });
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: (cmd: string, _ui: boolean, value: string) => {
      const box = editor(site);
      if (cmd === 'delete') {
        box.replaceChildren();
        return true;
      }
      box.replaceChildren(
        ...value.split('\n').map(l => {
          const p = document.createElement('p');
          p.textContent = l;
          return p;
        }),
      );
      box.classList.remove('ql-blank');
      setTimeout(() => enableSend(site, answer), 300);
      return true;
    },
  });
  vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
  // jsdom has no DataTransfer or ClipboardEvent; these carry a file the way Chrome's do. The fake pages ignore the
  // file, as signed-out Gemini does, unless a test makes them show it.
  class FakeDataTransfer {
    readonly list: File[] = [];
    readonly items = { add: (f: File) => this.list.push(f) };
    get files(): FileList {
      return this.list as unknown as FileList;
    }
  }
  vi.stubGlobal('DataTransfer', FakeDataTransfer);
  if (typeof ClipboardEvent === 'undefined')
    vi.stubGlobal(
      'ClipboardEvent',
      class extends Event {
        constructor(type: string, init: EventInit & { clipboardData?: unknown }) {
          super(type, init);
        }
      },
    );
  Object.defineProperty(HTMLInputElement.prototype, 'files', { configurable: true, get: () => [], set: () => undefined });
}

function enableSend(site: Site, answer: { thoughts?: string; parts: string[] }): void {
  let send: HTMLButtonElement | null;
  if (site === 'gemini') {
    send = document.querySelector('button[aria-label="Send message"]');
    if (!send) {
      send = document.createElement('button');
      send.className = 'send-button';
      send.setAttribute('aria-label', 'Send message');
      document.querySelector('fieldset')!.append(send);
      send.addEventListener('click', () => sendIt(site, answer));
    }
  } else {
    send = document.querySelector('[data-testid="chat-input-send"]');
    send!.disabled = false;
    if (!send!.dataset.wired) {
      send!.dataset.wired = '1';
      send!.addEventListener('click', () => sendIt(site, answer));
    }
  }
}

function sendIt(site: Site, answer: { thoughts?: string; parts: string[] }): void {
  page.clicks++;
  page.sentAt = Date.now();
  const typed = editor(site).innerText;
  editor(site).replaceChildren();
  const stop = document.createElement('button');
  stop.setAttribute('aria-label', 'Stop response');
  document.querySelector('fieldset')!.append(stop);
  let reply: HTMLElement;
  if (site === 'gemini') {
    const turn = document.createElement('div');
    turn.className = 'conversation-container';
    turn.innerHTML = `<user-query><div class="user-query-container"></div></user-query><model-response><model-thoughts></model-thoughts><message-content><div class="markdown"></div></message-content></model-response>`;
    turn.querySelector('.user-query-container')!.textContent = typed;
    turn.querySelector('model-thoughts')!.textContent = answer.thoughts ?? '';
    document.querySelector('#chat-history')!.append(turn);
    // The chat list names the new chat by its first line, which is the job marker: never the conversation.
    const title = document.createElement('a');
    title.textContent = typed.split('\n')[0]!;
    document.querySelector('bard-sidenav nav')!.prepend(title);
    reply = turn.querySelector('.markdown')!;
  } else {
    const list = document.querySelector('[data-testid="transcript-list"]')!;
    const user = document.createElement('div');
    user.setAttribute('data-testid', 'transcript-row');
    user.innerHTML = '<div data-testid="user-message"></div>';
    user.querySelector('[data-testid="user-message"]')!.textContent = typed;
    const bot = document.createElement('div');
    bot.setAttribute('data-testid', 'transcript-row');
    bot.innerHTML = `<div data-testid="assistant-message" data-is-streaming="true"><h3>Claude responded: </h3><div><div data-testid="TurnStatus" data-state="running">${answer.thoughts ?? 'Thinking'}</div><div data-reply-words="true"><div><div data-cds="Prose" class="prose"><div class="standard-markdown"></div></div></div></div></div></div>`;
    list.append(user, bot);
    const title = document.createElement('a');
    title.textContent = typed.split('\n')[0]!;
    document.querySelector('nav')!.prepend(title);
    reply = bot.querySelector('.standard-markdown')!;
  }
  answer.parts.forEach((part, i) => {
    setTimeout(
      () => {
        reply.textContent = part;
        if (i === answer.parts.length - 1)
          setTimeout(() => {
            stop.remove();
            document.querySelector('[data-is-streaming]')?.setAttribute('data-is-streaming', 'false');
            document.querySelector('[data-testid="TurnStatus"]')?.setAttribute('data-state', 'done');
          }, 2500);
      },
      800 * (i + 1),
    );
  });
}

let listener!: (input: unknown, sender: unknown, respond: (r: unknown) => void) => boolean | void;

/** Loads the page driver into the fake page and hands it one task, as the background does. */
export async function runTask(options: { thinking?: boolean; temporaryChat?: boolean; ms?: number; prompt?: string } = {}): Promise<void> {
  vi.resetModules();
  delete (globalThis as { __referralScoutAiV1?: boolean }).__referralScoutAiV1;
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'abc',
      getURL: (s: string) => `chrome-extension://abc/${s}`,
      onMessage: { addListener: vi.fn() },
      sendMessage: vi.fn(async (m: { kind: string; stage?: string; text?: string; error?: string }) => {
        if (m.kind === 'network.ai.event')
          events.push({
            stage: m.stage!,
            ...(m.text ? { text: m.text } : {}),
            ...(m.error ? { error: m.error } : {}),
            at: Date.now(),
            writing:
              !!document.querySelector('button[aria-label="Stop response"]') || !!document.querySelector('[data-is-streaming="true"]'),
          });
      }),
    },
  });
  await import('../src/content/network-ai');
  listener = vi.mocked(chrome.runtime.onMessage.addListener).mock.calls[0]![0] as typeof listener;
  const send = (msg: object) => {
    const reply = vi.fn();
    listener({ kind: 'network.ai', id: ID, ...msg }, { id: 'abc' }, reply);
    return reply;
  };
  const begin = {
    action: 'begin',
    total: 1,
    ...(options.thinking !== undefined ? { thinking: options.thinking } : {}),
    ...(options.temporaryChat !== undefined ? { temporaryChat: options.temporaryChat } : {}),
  };
  expect(send(begin)).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
  expect(send({ action: 'part', index: 0, chunk: options.prompt ?? PROMPT })).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
  expect(send({ action: 'execute' })).toHaveBeenCalledWith(expect.objectContaining({ ok: true, state: 'running' }));
  await vi.advanceTimersByTimeAsync(options.ms ?? 40000);
}
/** What the page answers to a ping. */
export function ping(): Record<string, unknown> {
  const reply = vi.fn();
  listener({ kind: 'network.ai.ping' }, { id: 'abc' }, reply);
  return reply.mock.calls[0]![0] as Record<string, unknown>;
}
