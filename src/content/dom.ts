import { selectors, siteForHost } from '../shared/selectors.config';
/**
 * Messages to the extension from a page script. After the extension is reloaded or updated, scripts already running in
 * open tabs lose chrome.runtime entirely; calling it then throws a TypeError in the page. This returns a rejected
 * promise with the browser's own wording instead, which callers already turn into "refresh the tab".
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- callers type the reply where they use it, as with chrome.runtime.sendMessage
export function send<T = any>(message: unknown): Promise<T> {
  try {
    const runtime = (globalThis as { chrome?: typeof chrome }).chrome?.runtime;
    if (!runtime?.sendMessage) return Promise.reject(new Error('Extension context invalidated.'));
    return runtime.sendMessage(message) as Promise<T>;
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new Error(String(e)));
  }
}
export const visible = (e: Element): boolean => {
  const s = getComputedStyle(e);
  if (s.display === 'none' || s.visibility === 'hidden') return false;
  if (e.getClientRects().length > 0) return true;
  return s.display === 'contents' && [...e.children].some(visible);
};
export function find(variants: readonly string[], root: ParentNode = document): HTMLElement | null {
  for (const q of variants) {
    const e = [...root.querySelectorAll<HTMLElement>(q)].find(visible);
    if (e) return e;
  }
  return null;
}
function collectShadowRoots(root: ParentNode, found: ParentNode[], seen: Set<ParentNode>): void {
  for (const el of root.querySelectorAll('*')) {
    const sr = el.shadowRoot;
    if (sr && !seen.has(sr)) {
      seen.add(sr);
      found.push(sr);
      collectShadowRoots(sr, found, seen);
    }
  }
}
/** LinkedIn draws its messaging window, and some dialogs, inside open shadow roots that document.querySelector cannot see. */
export function roots(): ParentNode[] {
  const found: ParentNode[] = [document];
  const seen = new Set<ParentNode>(found);
  for (const host of document.querySelectorAll("#interop-outlet, [data-testid='interop-shadowdom']")) {
    if (host.shadowRoot && !seen.has(host.shadowRoot)) {
      seen.add(host.shadowRoot);
      found.push(host.shadowRoot);
    }
  }
  collectShadowRoots(document, found, seen);
  return found;
}
export function queryAll<T extends HTMLElement = HTMLElement>(selector: string): T[] {
  return roots().flatMap(r => [...r.querySelectorAll<T>(selector)]);
}
export function guard(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('Paused', 'AbortError');
  const site = siteForHost(location.hostname);
  if (!site) throw new Error('HALT: Unrecognized site');
  if (find(selectors[site].challenge) || /checkpoint|challenge/.test(location.pathname))
    throw new Error('HALT: CAPTCHA or checkpoint detected');
  if (site === 'linkedin' && find(selectors.linkedin.login)) throw new Error('HALT: Signed out');
  if (site === 'gmail' && find(selectors.gmail.login)) throw new Error('HALT: Signed out of Google');
  /*
   * On ChatGPT (and Gemini and Claude) a status region is also where the conversation itself is announced, including the reply being
   * written and its reasoning. A reply about an application form that mentioned "verify you are human" or a "rate
   * limit" stopped the fill with "Site security or rate-limit warning" (13 Dec 2026). The conversation is the
   * applicant's content, never a warning from the site: ChatGPT's own limits are read by the ChatGPT script's
   * error check, which looks for its exact wording.
   */
  const inConversation = (e: Element): boolean =>
    (site === 'chatgpt' || site === 'gemini' || site === 'claude') &&
    !!e.closest(
      '[data-message-author-role], [data-message-id], article, [data-testid^="conversation-turn"], main, user-query, model-response, [data-testid="user-message"], [data-testid="assistant-message"]',
    );
  const notices = queryAll('[role="alert"], [role="alertdialog"], [role="status"]')
    .filter(visible)
    .filter(e => !inConversation(e))
    .map(e => (e as HTMLElement).innerText)
    .join(' ');
  if (/unusual activity|suspicious activity|sending limit|too many requests|rate limit|verify you are human/i.test(notices))
    throw new Error('HALT: Site security or rate-limit warning');
  // LinkedIn shows its invitation quota as a dialog, not an alert.
  const dialogs = queryAll('[role="dialog"]')
    .filter(visible)
    .map(e => (e as HTMLElement).innerText)
    .join(' ');
  if (/weekly invitation limit|reached the weekly|invitation limit/i.test(`${notices} ${dialogs}`))
    throw new Error(
      'HALT: LinkedIn weekly invitation limit reached. Nothing more is sent until it resets; pushing past it is what draws a restriction.',
    );
  if (/unusual activity|verify you are human|too many requests/i.test(document.title))
    throw new Error(
      'HALT: LinkedIn is showing a security or rate-limit check on your account. Everything is stopped. Open LinkedIn yourself and clear the check, then leave automation off for a day or two before resuming: repeated checks are how accounts get restricted.',
    );
}
export async function sleep(ms: number, signal: AbortSignal): Promise<void> {
  for (let left = ms; left > 0; left -= 250) {
    guard(signal);
    await new Promise(r => setTimeout(r, Math.min(left, 250)));
  }
}
/**
 * Polls `read()` until it returns something truthy, woken early by DOM changes.
 *
 * One observer serves the whole wait. It used to be built and thrown away on every 250 ms tick, watching the entire
 * document for `childList`, `subtree`, `characterData` AND `attributes` — the most expensive configuration there is,
 * on a page that mutates constantly. Every hover and lazy-load fired the callback and ran `read()`, which is a DOM
 * query, and each batch allocated a fresh set of MutationRecords. `characterData` and `attributes` are gone too: the
 * 250 ms timer below already covers the slow cases they caught (a button losing `disabled`, say), so the cost of
 * watching for them continuously bought at most a quarter-second of latency.
 */
export async function wait<T>(read: () => T | null | undefined | false, signal: AbortSignal, timeout = 20000): Promise<T> {
  const end = Date.now() + timeout;
  const root = document.documentElement ?? document.body;
  let wake: (() => void) | null = null;
  const observer =
    typeof MutationObserver === 'function' && root
      ? new MutationObserver(() => {
          if (read()) wake?.();
        })
      : null;
  observer?.observe(root, { childList: true, subtree: true });
  try {
    while (Date.now() < end) {
      guard(signal);
      const value = read();
      if (value) return value;
      const remaining = Math.max(20, end - Date.now());
      // Event-driven wakeup keeps `active: false` background tabs responsive despite 1Hz timer throttling.
      await new Promise<void>(resolve => {
        let settled = false;
        const done = (): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          wake = null;
          signal.removeEventListener('abort', done);
          resolve();
        };
        wake = done;
        const timer = setTimeout(done, Math.min(250, remaining));
        signal.addEventListener('abort', done, { once: true });
      });
    }
  } finally {
    observer?.disconnect();
  }
  throw new Error('Critical selector/state did not become ready');
}
/** Whitespace-insensitive form. Rich editors (ProseMirror, Gmail, LinkedIn) re-render newlines as
 * paragraphs, so innerText legitimately differs from the typed text in blank lines only. */
export const canon = (s: string): string =>
  s
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/** Letters and digits only. Composer markdown can drop or restyle punctuation (#, *, -, backticks) without losing content. */
const core = (s: string): string => s.replace(/[^\p{L}\p{N}]+/gu, '');
export function sameText(actual: string, expected: string): boolean {
  if (canon(actual) === canon(expected)) return true;
  const a = core(actual),
    b = core(expected);
  return b.length > 0 && a === b;
}
/** Short, content-free description of how two texts differ, for diagnosable errors. */
export function describeMismatch(actual: string, expected: string): string {
  const a = canon(actual),
    b = canon(expected);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return `expected ${b.length} chars, editor holds ${a.length}, first difference at character ${i}`;
}
function pasteText(editor: HTMLElement, value: string): boolean {
  // Build the event in the editor's own realm: a framework inside an iframe checks clipboardData with its own
  // DataTransfer, so a top-frame one would be rejected.
  const win = editor.ownerDocument.defaultView ?? window;
  const DT = win.DataTransfer;
  const CE = win.ClipboardEvent;
  if (typeof DT !== 'function' || typeof CE !== 'function') return false;
  try {
    const data = new DT();
    data.setData('text/plain', value);
    return !editor.dispatchEvent(new CE('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  } catch {
    return false;
  }
}
function selectAll(editor: HTMLElement): void {
  const doc = editor.ownerDocument;
  const range = doc.createRange();
  range.selectNodeContents(editor);
  // Inside a shadow root the selection belongs to that root (Chromium); inside an iframe, to the frame's own window.
  const root = editor.getRootNode() as Node & { getSelection?: () => Selection | null };
  const selection = root.getSelection?.() ?? doc.defaultView?.getSelection() ?? getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}
export function insert(editor: HTMLElement, value: string): void {
  if (!document.hidden) editor.focus({ preventScroll: true });
  if (editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement) {
    const proto = editor instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(editor, value);
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
  } else {
    // The editor may live in a same-origin iframe (the full messaging view), so act through its own document/window.
    const doc = editor.ownerDocument;
    const win = doc.defaultView ?? window;
    const ok = () => sameText(readEditor(editor), value);
    // 1) The browser's own text insertion keeps framework editors (ProseMirror) in sync.
    selectAll(editor);
    if (typeof doc.execCommand === 'function') doc.execCommand('insertText', false, value);
    // 2) A synthetic plain-text paste is what ProseMirror-style editors handle natively.
    if (!ok()) {
      selectAll(editor);
      pasteText(editor, value);
    }
    // 3) Last resort for simple contenteditables only. Frameworks may discard this, so callers still verify.
    if (!ok()) {
      editor.replaceChildren(
        ...value.split('\n').flatMap((line, i) => (i ? [doc.createElement('br'), doc.createTextNode(line)] : [doc.createTextNode(line)])),
      );
      const IE = win.InputEvent ?? InputEvent;
      editor.dispatchEvent(new IE('input', { bubbles: true, inputType: 'insertText', data: value }));
    }
  }
}
export const normalize = (s: string) =>
  s
    .replace(/\r\n/g, '\n')
    .replace(/\u00a0/g, ' ')
    .trim();
export const readEditor = (e: HTMLElement) => (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement ? e.value : e.innerText);
