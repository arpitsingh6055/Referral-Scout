/**
 * One page driver per AI chat website: where its message box, buttons, messages and answer are, how it shows that it
 * is still writing, and how to switch its thinking and temporary-chat settings. `network-ai.ts` runs the same careful
 * steps on every site (type, verify, send, verify the send, read the settled answer) through these drivers.
 *
 * Each driver was written from the live site, read in December 2026 without sending anything: ChatGPT (signed in),
 * Claude (signed in, an existing conversation for the message markup) and Gemini (signed out). Where a site gave no
 * firm hook, the driver uses roles and labels, and the shared steps still verify every action by what is on screen.
 */
import { find, sleep, visible } from './dom';
import { selectors } from '../shared/selectors.config';
import { AI_SITES, aiServiceForHost, type AiService } from '../shared/ai-sites';

export type Report = (stage: 'thinking_verified' | 'thinking_unverified' | 'thinking_skipped') => Promise<void>;

export interface ChatDriver {
  service: AiService;
  name: string;
  composer: readonly string[];
  /** The box around the message box that holds its buttons and file inputs. */
  area(editor: HTMLElement | null): HTMLElement | null;
  /** The person's own messages and the AI's answers, as rendered in the conversation. */
  userTurn: string;
  assistantTurn: string;
  /** What a found job marker is climbed to, to get the whole message. */
  turnWrapper: string;
  /** Parts of the page that are never the conversation: the chat list, the message box, headers. */
  outside: string;
  /** The answer itself inside an answer turn, never its reasoning summary or status line. */
  replyBlocks: readonly string[];
  /** Words the site puts before an answer for screen readers. */
  saidPrefix: RegExp;
  send: readonly string[];
  stop: readonly string[];
  /** True while the site is still writing this answer. */
  streaming(reply: HTMLElement): boolean;
  login: readonly string[];
  challenge: readonly string[];
  /** Addresses that are a sign-in or a check, not a chat. */
  blockedPath: RegExp;
  /** The file inputs of the message box, the one that takes a plain text file first. */
  fileInputs(area: HTMLElement): HTMLInputElement[];
  /** Turns the site's thinking setting on or off. Absent: the site has none to set. */
  thinking?(want: boolean, signal: AbortSignal, report: Report): Promise<void>;
  /** The site's own no-history chat switch. */
  temporary?: { button(): HTMLElement | null; active(): boolean };
}

const text = (e: HTMLElement): string => e.innerText || e.textContent || '';
const label = (e: Element): string => `${e.getAttribute('aria-label') ?? ''} ${(e as HTMLElement).innerText ?? e.textContent ?? ''}`.trim();
const menuItems = (): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitem"],[role="menuitemradio"],[role="option"]')].filter(visible);
const escape = (): void => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
};
/** A switch is on when the page says so: pressed, selected, checked, or a label that offers to turn it off. */
const switchedOn = (b: HTMLElement | null): boolean =>
  !!b &&
  (b.getAttribute('aria-pressed') === 'true' ||
    b.getAttribute('aria-checked') === 'true' ||
    (b.hasAttribute('data-selected') && b.getAttribute('data-selected') !== 'false') ||
    /\b(turn off|exit|leave|stop using)\b/i.test(b.getAttribute('aria-label') ?? ''));
const buttonLabelled = (re: RegExp): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>('button, [role="button"]')]
    .filter(visible)
    .find(b => re.test(b.getAttribute('aria-label') ?? '')) ?? null;
const textInputFirst = (inputs: HTMLInputElement[]): HTMLInputElement[] => [
  ...inputs.filter(i => !i.accept),
  ...inputs.filter(i => i.accept && /text\/|\.txt|\*\/\*/i.test(i.accept)),
];

/* ---------- ChatGPT ---------- */

const chatgpt: ChatDriver = {
  service: 'chatgpt',
  name: 'ChatGPT',
  composer: selectors.chatgpt.composer,
  area: editor => (editor?.closest('form') as HTMLElement | null) ?? document.querySelector<HTMLElement>('form[data-chatgpt-composer]'),
  // Older ChatGPT builds mark turns with data-message-author-role / data-turn; the November 2026 build has neither and
  // marks the user's bubble with data-user-message-bubble and the answer with data-response-body.
  userTurn: '[data-message-author-role="user"], [data-turn="user"], [data-user-message-bubble]',
  assistantTurn: '[data-message-author-role="assistant"], [data-turn="assistant"], [data-response-body]',
  turnWrapper: '[data-message-author-role], [data-turn], [data-user-message-bubble], article',
  outside: 'form, nav, aside, header, [contenteditable="true"]',
  // The November 2026 build renders the answer in [data-dil-response]; read only that, never the thinking summary.
  replyBlocks: ['[data-dil-response]', '.markdown, [data-message-content]'],
  saidPrefix: /^ChatGPT said:\s*/i,
  send: selectors.chatgpt.send,
  stop: selectors.chatgpt.stop,
  streaming: reply =>
    !!reply.closest('[data-talvt-turn-state]:not([data-talvt-turn-state="complete"])') ||
    !!reply.querySelector('[data-talvt-turn-state]:not([data-talvt-turn-state="complete"]), [aria-busy="true"], .result-streaming') ||
    reply.getAttribute('aria-busy') === 'true',
  login: selectors.chatgpt.login,
  challenge: selectors.chatgpt.challenge,
  blockedPath: /\/auth\/|\/login|\/challenge/,
  // The general "add files" input takes any type (no accept); the others are for images only (checked live, Dec 2026).
  fileInputs: area => textInputFirst([...area.querySelectorAll<HTMLInputElement>('input[type="file"]')]),
  /**
   * ChatGPT's "Think" switch (checked live, November 2026: a composer button labelled "Think" with aria-pressed).
   * Accounts that show an effort or model menu instead get "Medium" picked when it is offered.
   */
  async thinking(want, signal, report) {
    const toggle = (): HTMLElement | undefined =>
      [...document.querySelectorAll<HTMLElement>('main button, form button')]
        .filter(visible)
        .find(b => /^think(ing)?$/i.test((b.innerText || b.getAttribute('aria-label') || '').trim()) && b.hasAttribute('aria-pressed'));
    const t = toggle();
    if (t) {
      if ((t.getAttribute('aria-pressed') === 'true') !== want) {
        t.click();
        await sleep(600, signal);
      }
      const on = toggle()?.getAttribute('aria-pressed') === 'true';
      if (want) await report(on ? 'thinking_verified' : 'thinking_unverified');
      return;
    }
    if (!want) return;
    const menu = find(selectors.chatgpt.thinking);
    if (menu) {
      menu.click();
      await sleep(500, signal);
      const medium = find(selectors.chatgpt.thinkingMedium) ?? menuItems().find(e => /\bmedium\b/i.test(e.textContent ?? ''));
      if (medium) {
        medium.click();
        await sleep(400, signal);
        await report('thinking_verified');
        return;
      }
      escape();
    }
    await report('thinking_skipped');
  },
  temporary: {
    button: () =>
      find(selectors.chatgpt.temporary) ??
      [...document.querySelectorAll<HTMLElement>('button')]
        .filter(visible)
        .find(
          b => /temporary\s*chat/i.test(b.getAttribute('aria-label') ?? '') || !!b.querySelector('use[href*="codex-icon-incognito"]'),
        ) ??
      null,
    active() {
      try {
        if (AI_SITES.chatgpt.temporaryInUrl?.(new URL(location.href))) return true;
      } catch {
        /* malformed address */
      }
      return switchedOn(this.button());
    },
  },
};

/* ---------- Gemini ---------- */

const GEMINI_MODE = '[data-test-id="bard-mode-menu-button"], button[aria-label*="mode picker" i]';
const gemini: ChatDriver = {
  service: 'gemini',
  name: 'Gemini',
  // A Quill editor inside <rich-textarea>. Quill keeps a second, hidden contenteditable (.ql-clipboard): never that one.
  composer: [
    'rich-textarea .ql-editor[contenteditable="true"]',
    'div.ql-editor[role="textbox"][contenteditable="true"]',
    '[contenteditable="true"][aria-label*="prompt for Gemini" i]',
  ],
  area: editor =>
    (editor?.closest('input-area-v2, .input-area-container, fieldset, form') as HTMLElement | null) ??
    document.querySelector<HTMLElement>('input-area-v2, .input-area-container'),
  userTurn: 'user-query, .user-query-container',
  assistantTurn: 'model-response',
  turnWrapper: 'user-query, .user-query-container, model-response, .conversation-container',
  outside:
    'form, nav, aside, header, [contenteditable="true"], rich-textarea, input-area-v2, bard-sidenav, side-navigation-v2, mat-sidenav, conversations-list, [role="navigation"]',
  // The answer is <message-content> (its markdown inside); the reasoning summary is <model-thoughts>, outside it.
  replyBlocks: ['message-content .markdown', 'message-content', '.model-response-text'],
  saidPrefix: /^(Gemini said:?|Show thinking)\s*/i,
  send: ['button[aria-label="Send message"]', 'button.send-button', 'button[data-test-id="send-button"]', 'button[aria-label^="Send" i]'],
  stop: ['button[aria-label="Stop response"]', 'button[aria-label*="Stop" i]', 'button.stop'],
  streaming: reply =>
    reply.getAttribute('aria-busy') === 'true' ||
    !!reply.querySelector('[aria-busy="true"], .processing-state, .loading-content-spinner-container, [data-test-id="loading"]'),
  login: [],
  challenge: ['iframe[src*="recaptcha"]', 'form[action*="sorry" i]'],
  blockedPath: /^\/sorry\b/,
  fileInputs: area =>
    textInputFirst([
      ...area.querySelectorAll<HTMLInputElement>('input[type="file"]'),
      ...document.querySelectorAll<HTMLInputElement>('input[type="file"].hidden-file-input'),
    ]).filter((v, i, all) => all.indexOf(v) === i && !/^image\/\*,video/.test(v.accept)),
  /**
   * Gemini's mode picker (live, December 2026): Auto, "Everyday help" (fast), "Deeper analysis" (thinks), and
   * "Code & complex work". A task that should think gets Deeper analysis; a task that should be quick goes back to
   * Auto when it finds Deeper analysis on, so one long task never makes the next one slow. A mode the person picked
   * for code is left as it is.
   */
  async thinking(want, signal, report) {
    const picker = (): HTMLElement | null => find([GEMINI_MODE]);
    const current = (): string => label(picker() ?? document.body);
    const btn = picker();
    if (!btn) {
      if (want) await report('thinking_skipped');
      return;
    }
    const deep = /deeper|neon|thinking/i;
    if (want ? deep.test(current()) || /code & complex|carbon/i.test(current()) : !deep.test(current())) {
      if (want) await report('thinking_verified');
      return;
    }
    btn.click();
    await sleep(700, signal);
    const option = menuItems().find(e => (want ? deep : /^\s*auto\b/i).test(e.textContent ?? ''));
    if (!option) {
      escape();
      if (want) await report('thinking_skipped');
      return;
    }
    option.click();
    await sleep(600, signal);
    if (want) await report(deep.test(current()) ? 'thinking_verified' : 'thinking_unverified');
  },
  temporary: {
    button: () =>
      find(['button[data-test-id="temp-chat-button"]', 'button[aria-label*="Temporary chat" i]']) ?? buttonLabelled(/temporary chat/i),
    active() {
      const b = this.button();
      return switchedOn(b) || !!document.querySelector('.temporary-chat-header, [data-test-id="temporary-chat-banner"]');
    },
  },
};

/* ---------- Claude ---------- */

const CLAUDE_MODEL = '[data-testid="model-selector-dropdown"]';
const claude: ChatDriver = {
  service: 'claude',
  name: 'Claude',
  composer: [
    '[data-testid="chat-input"][contenteditable="true"]',
    'div.ProseMirror[contenteditable="true"][role="textbox"]',
    '[contenteditable="true"][aria-label*="prompt to Claude" i]',
  ],
  area: editor => (editor?.closest('fieldset, form') as HTMLElement | null) ?? document.querySelector<HTMLElement>('fieldset'),
  userTurn: '[data-testid="user-message"]',
  assistantTurn: '[data-testid="assistant-message"]',
  turnWrapper: '[data-testid="user-message"], [data-testid="transcript-row"]',
  outside: 'form, fieldset, nav, aside, header, [contenteditable="true"], [data-testid="chat-header"]',
  // The answer is the prose under [data-reply-words]; the status line ("Thought for 4s") and the hidden
  // "Claude responded:" heading sit beside it.
  replyBlocks: [
    '[data-reply-words] .standard-markdown',
    '[data-reply-words] [data-cds="Prose"]',
    '[data-reply-words]',
    '.font-claude-response',
  ],
  saidPrefix: /^Claude responded:\s*/i,
  send: ['button[data-testid="chat-input-send"]', 'button[aria-label="Send message"]', 'button[aria-label^="Send" i]'],
  stop: ['button[data-testid="stop-button"]', 'button[aria-label="Stop response"]', 'button[aria-label*="Stop" i]'],
  // Claude marks every answer with data-is-streaming while it is written (live, December 2026).
  streaming: reply =>
    (reply.closest('[data-is-streaming]') ?? reply).getAttribute('data-is-streaming') === 'true' ||
    !!reply.querySelector('[data-is-streaming="true"]') ||
    reply.querySelector('[data-testid="TurnStatus"]')?.getAttribute('data-state') === 'running',
  login: ['a[href="/login"]', 'button[data-testid="login-button"]'],
  challenge: ['iframe[src*="challenges.cloudflare.com"]', '#challenge-running', '#challenge-stage'],
  blockedPath: /^\/(login|signup|magic-link)\b/,
  fileInputs: area =>
    textInputFirst([
      ...area.querySelectorAll<HTMLInputElement>('input[type="file"]'),
      ...document.querySelectorAll<HTMLInputElement>('input[data-testid="file-upload"]'),
    ]).filter((v, i, all) => all.indexOf(v) === i),
  /**
   * Claude thinks on its own and its effort is a menu under the model picker (live, December 2026: Low, Medium,
   * High, Extra, Max). Only a Low effort is raised to Medium when the task should think; the person's own higher
   * setting is never lowered.
   */
  async thinking(want, signal, report) {
    if (!want) return;
    const picker = find([CLAUDE_MODEL]);
    if (!picker) return report('thinking_skipped');
    if (!/\blow\b/i.test(label(picker))) return report('thinking_verified');
    picker.click();
    await sleep(700, signal);
    const effort = menuItems().find(e => /^\s*effort\b/i.test(e.textContent ?? ''));
    if (effort) {
      for (const type of ['pointerenter', 'pointermove', 'mouseenter', 'mousemove'] as const)
        effort.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, { bubbles: true }));
      effort.click();
      await sleep(700, signal);
    }
    const medium = menuItems().find(e => /^\s*medium\b/i.test(e.textContent ?? ''));
    if (!medium) {
      escape();
      escape();
      return report('thinking_skipped');
    }
    medium.click();
    await sleep(600, signal);
    escape();
    await report(/\bmedium\b/i.test(label(find([CLAUDE_MODEL]) ?? document.body)) ? 'thinking_verified' : 'thinking_unverified');
  },
  temporary: {
    button: () => find(['button[aria-label*="incognito" i]', 'a[aria-label*="incognito" i]']),
    active() {
      return (
        switchedOn(this.button()) || /incognito/i.test(location.search) || !!document.querySelector('[data-testid*="incognito-banner" i]')
      );
    },
  },
};

export const DRIVERS: Record<AiService, ChatDriver> = { chatgpt, gemini, claude };
/** The driver of the site this page is on; ChatGPT's for any other page, as before Gemini and Claude existed. */
export const driverForPage = (): ChatDriver => DRIVERS[aiServiceForHost(location.hostname) ?? 'chatgpt'];
export const textOf = text;
