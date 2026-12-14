/**
 * Visible, main-frame bridge to the AI chat website this tab shows (ChatGPT, Gemini or Claude). No API calls or
 * page-context injection: it types, presses Send and reads the answer as a person would, through the site's driver in
 * ./ai-sites.ts, and verifies each step by what is on screen.
 */
import { ATTACH_OPEN, inlineAttachment, type AttachedFile } from '../shared/attachment';
import { z } from 'zod';
import { describeMismatch, find, guard, insert, readEditor, sameText, sleep, visible, wait, send } from './dom';
import { DRIVERS, driverForPage, type ChatDriver } from './ai-sites';
import type { AiService } from '../shared/ai-sites';

let site: ChatDriver = driverForPage();

const documentId = crypto.randomUUID();
const start = Date.now();
const requests = new Map<
  string,
  {
    chunks: string[];
    total: number;
    state: string;
    text?: string;
    error?: string;
    running?: boolean;
    parentId?: string;
    thinking?: boolean;
    temporaryChat?: boolean;
  }
>();
let lastComposer: Element | null = null;
let composerSince = 0;

const composer = () => find(site.composer);
const area = (): HTMLElement | null => site.area(composer());
/** True once the site's message box is on screen and has stopped being replaced while the page starts. */
export function chatReady(): boolean {
  const input = composer();
  if (input !== lastComposer || document.readyState !== 'complete') {
    lastComposer = input;
    composerSince = Date.now();
    return false;
  }
  return (
    !!input &&
    input.isConnected &&
    visible(input) &&
    !input.hasAttribute('disabled') &&
    input.getAttribute('aria-disabled') !== 'true' &&
    Date.now() - start >= 1800 &&
    Date.now() - composerSince >= 1200
  );
}
const marker = (id: string) => `[REFERRAL_SCOUT_JOB:${id}]`;
const text = (e: HTMLElement): string => e.innerText || e.textContent || '';
const nodes = (selector: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(selector)].filter(visible);
export const chatGptReady = chatReady; // the name the ChatGPT tests know
const userTurns = () => nodes(site.userTurn);
const assistantTurns = () => nodes(site.assistantTurn);
const outsideConversation = (e: Element) => !!e.closest(site.outside);
/** Sites expose few stable attributes, so also find our message by its job marker text. */
function markerElement(id: string): HTMLElement | null {
  const needle = marker(id),
    walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.nodeValue?.includes('REFERRAL_SCOUT_JOB')) continue;
    // A site may split the marker across elements (<span>[REFERRAL_SCOUT_JOB</span>:id<span>]</span>): climb to the
    // nearest element that holds all of it.
    let el = n.parentElement;
    for (let depth = 0; el && depth < 5 && !(el.textContent ?? '').includes(needle); depth++) el = el.parentElement;
    if (el && (el.textContent ?? '').includes(needle) && !outsideConversation(el) && visible(el)) return el;
  }
  return null;
}
const turnFor = (id: string): HTMLElement | null => {
  const byAttribute = userTurns().find(e => text(e).includes(marker(id)));
  if (byAttribute) return byAttribute;
  const el = markerElement(id);
  return el ? (el.closest<HTMLElement>(site.turnWrapper) ?? el) : null;
};
const diagnose = (id: string): string =>
  `marker on page: ${text(document.body).includes(marker(id)) ? 'yes' : 'no'}; user turns found by attribute: ${userTurns().length}; assistant turns found by attribute: ${assistantTurns().length}`;
const RATE_LIMIT_BANNER_RE =
  /\b(?:you['’]?ve reached (?:your|our|the)(?:\s+[\w-]+){0,4}\s+limit|our systems have detected unusual activity|too many requests|http\s*429|rate limit(?: has been)? reached|usage cap reached|message cap reached|out of (?:free )?messages)\b|\busage limit\b.*\b(?:try again|later|upgrade|reset)\b/i;

function isInsideIgnoredRegion(el: Element): boolean {
  return !!el.closest(`nav, aside, ${site.userTurn}`);
}

/**
 * Checks the site's visible alert/toast/error banners (and disabled/missing composer callouts) for genuine rate-limit
 * notices, ignoring chat sidebars, user prompts, and normal conversation prose.
 */
function detectRateLimitBanner(): string | null {
  const errorSelectors =
    '[role="alert"], [data-testid*="error"], .text-token-text-error, [class*="toast"], [class*="error"], [class*="banner"], [class*="callout"]';
  for (const el of nodes(errorSelectors)) {
    if (isInsideIgnoredRegion(el)) continue;
    if (RATE_LIMIT_BANNER_RE.test(text(el))) return `${site.name} reports a usage limit. No retry was sent.`;
  }
  const activeComposer = composer();
  const composerBlocked =
    !activeComposer || activeComposer.getAttribute('aria-disabled') === 'true' || activeComposer.hasAttribute('disabled');
  if (composerBlocked) {
    for (const el of nodes('main [role="status"], main p, main span, form p, form span')) {
      if (isInsideIgnoredRegion(el)) continue;
      if (el.closest(site.assistantTurn)) continue;
      if (RATE_LIMIT_BANNER_RE.test(text(el))) return `${site.name} reports a usage limit. No retry was sent.`;
    }
  }
  return null;
}

const errorPage = (): string | null => {
  if (site.blockedPath.test(location.pathname) || find(site.challenge) || (site.login.length && find(site.login)))
    return `Sign in to ${site.name} or resolve its challenge in the visible tab.`;
  return detectRateLimitBanner();
};
async function progress(id: string, stage: string, extra: { text?: string; error?: string } = {}): Promise<void> {
  const job = requests.get(id);
  if (job) {
    job.state = stage;
    if (extra.text !== undefined) job.text = extra.text;
    if (extra.error) job.error = extra.error;
  }
  await send({ kind: 'network.ai.event', id, documentId, stage, ...extra }).catch(() => undefined);
}
function relevantAssistant(user: HTMLElement): HTMLElement | null {
  // Only take the first assistant turn following OUR verified user turn, never an older response.
  const byAttribute = assistantTurns().find(
    a => !!(user.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) && !a.contains(user),
  );
  if (byAttribute) return byAttribute;
  // Fallback without attributes: the reply is the next block after our message that carries JSON.
  for (let el: HTMLElement | null = user, depth = 0; el && el !== document.body && depth < 8; el = el.parentElement, depth++) {
    for (let sib = el.nextElementSibling as HTMLElement | null; sib; sib = sib.nextElementSibling as HTMLElement | null) {
      if (sib.matches('form, fieldset') || sib.querySelector('form, fieldset, [contenteditable="true"]')) return null;
      if (visible(sib) && text(sib).includes('{') && !text(sib).includes(marker(idOf(user)))) return sib;
    }
  }
  return null;
}
const idOf = (user: HTMLElement): string => /\[REFERRAL_SCOUT_JOB:([a-f0-9]{64})\]/.exec(text(user))?.[1] ?? '';
function replyValue(node: HTMLElement): string {
  // A reply can hold several content blocks (an empty "thinking" block first, then the answer): read all of them, not
  // the first. The site's driver lists where the answer is, best first; its reasoning summary is never read.
  let blocks: HTMLElement[] = [];
  for (const q of site.replyBlocks) {
    blocks = [...node.querySelectorAll<HTMLElement>(q)].filter(b => !b.parentElement?.closest(q));
    if (blocks.some(b => text(b).trim())) break;
  }
  const joined = blocks
    .map(b => text(b).trim())
    .filter(Boolean)
    .join('\n');
  return (joined || text(node)).replace(site.saidPrefix, '').trim();
}
/**
 * The reply read by position alone, for when ChatGPT's markup gives no usable hooks: everything on the page between
 * the end of our own prompt and the message box. It does not depend on attributes, class names or how deeply the
 * turns are nested, only on the order of the text.
 */
function replyByPosition(user: HTMLElement, prompt: string): string {
  const tail = prompt.replace(/\s+/g, '').slice(-60);
  if (tail.length < 20) return '';
  const form = area(),
    range = document.createRange();
  range.setStartBefore(user);
  if (form && user.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING) range.setEndBefore(form);
  else range.setEndAfter(document.body.lastChild ?? document.body);
  const all = range.toString(),
    map: number[] = [];
  let packed = '';
  for (let i = 0; i < all.length; i++)
    if (!/\s/.test(all[i]!)) {
      packed += all[i];
      map.push(i);
    }
  const at = packed.lastIndexOf(tail);
  if (at < 0) return '';
  return all
    .slice(map[at + tail.length - 1]! + 1)
    .trim()
    .replace(site.saidPrefix, '')
    .trim();
}
/** True once the text holds one complete JSON object: the answer has fully arrived, whatever the Stop button says. */
function completeJson(value: string): boolean {
  const from = value.indexOf('{'),
    to = value.lastIndexOf('}');
  if (from < 0 || to <= from) return false;
  try {
    JSON.parse(value.slice(from, to + 1));
    return true;
  } catch {
    return false;
  }
}
const OURS = '[REFERRAL_SCOUT_JOB:';
/** Empties the message box. Only ever used on text this extension typed itself. */
function clearComposer(editor: HTMLElement): void {
  if (!document.hidden) editor.focus({ preventScroll: true });
  if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
    insert(editor, '');
    return;
  }
  const range = document.createRange();
  range.selectNodeContents(editor);
  const selection = getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  document.execCommand('delete');
  if (readEditor(editor).trim()) {
    editor.replaceChildren();
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
  }
}
const notSend = /dictate|voice|attach|add files|model|mode|stop|microphone|photo|search|think/i;
const notStop = /read|aloud|speech|voice|dictat/i;
/** The site's Stop-generating button (never the message bar's "Stop reading aloud" control). */
function stopButton(): HTMLElement | null {
  for (const q of site.stop) {
    const e = [...document.querySelectorAll<HTMLElement>(q)].find(b => visible(b) && !notStop.test(b.getAttribute('aria-label') ?? ''));
    if (e) return e;
  }
  const form = area();
  if (!form) return null;
  return (
    [...form.querySelectorAll<HTMLElement>('button')].filter(visible).find(b => {
      const label = b.getAttribute('aria-label') ?? '';
      return /\b(stop|cancel|interrupt)\b/i.test(label) && !notStop.test(label);
    }) ?? null
  );
}
function isReplyStreaming(reply: HTMLElement | null): boolean {
  return !!reply && site.streaming(reply);
}
/** Send button of the message box. Sites expose few test hooks, so fall back to aria-labels and the submit button. */
function sendButton(): HTMLElement | null {
  const direct = find(site.send);
  if (direct) return direct;
  const form = area();
  if (!form) return null;
  const buttons = [...form.querySelectorAll<HTMLElement>('button')].filter(visible);
  return (
    buttons.find(b => /^\s*send\b/i.test(b.getAttribute('aria-label') ?? '')) ??
    buttons.find(b => b.getAttribute('type') === 'submit' && !notSend.test(b.getAttribute('aria-label') ?? '')) ??
    null
  );
}
/** Sets the site's thinking setting before a prompt is pasted; the stage says whether it could be confirmed. */
async function setThinking(id: string, want: boolean, signal: AbortSignal): Promise<void> {
  if (!site.thinking) {
    if (want) await progress(id, 'thinking_skipped');
    return;
  }
  await site.thinking(want, signal, stage => progress(id, stage));
}
const findTemporaryButton = (): HTMLElement | null => site.temporary?.button() ?? null;
const isTemporaryChatActive = (): boolean => !!site.temporary?.active();

/**
 * Switches on the site's own temporary chat (ChatGPT's "Temporary chat", Gemini's "Temporary chat", Claude's
 * incognito) when present, so automated searches and drafts do not clutter the person's chat history.
 */
async function setTemporaryChat(id: string, want: boolean, signal: AbortSignal): Promise<void> {
  if (isTemporaryChatActive() === want) {
    await progress(id, 'temporary_chat_verified');
    return;
  }
  const btn = findTemporaryButton();
  if (!btn) {
    await progress(id, 'temporary_chat_skipped');
    return;
  }
  btn.click();
  await sleep(500, signal);
  await wait(() => chatReady(), signal, 5000).catch(() => undefined);
  await progress(id, isTemporaryChatActive() === want ? 'temporary_chat_verified' : 'temporary_chat_skipped');
}
/**
 * Attaches a file to the message, the way a person pastes or drops one: through the composer's own file input, or a
 * paste of the file when that input is missing. Waits until the site shows the file and lets the message be sent,
 * which is when its upload has finished. Long page captures go this way, so nothing is cut to fit the message box.
 */
async function attachFile(id: string, file: AttachedFile, signal: AbortSignal): Promise<boolean> {
  const editor = composer();
  const form = area();
  if (!editor || !form)
    throw new Error(`${site.name} message box was not found, so the page file could not be attached. Nothing was sent.`);
  const blob = new File([file.text], file.name, { type: 'text/plain' });
  // Sites show the file as a chip: ChatGPT and Claude with its full name; Gemini (live, December 2026) splits it into
  // an "TXT" label and "application-page", so the name without its extension counts too.
  const base = file.name.replace(/\.[a-z0-9]+$/i, '');
  const chips = (): HTMLElement[] => [...form.querySelectorAll<HTMLElement>(site.attachmentNames ?? '[data-never]')];
  // A page file left in the box by an earlier try ("application-page", "application-page (1)") is removed first, so
  // the message carries one copy of this page, never an older one.
  for (const old of chips().filter(e => (e.textContent ?? '').trim().startsWith(base))) {
    const chip = old.closest('uploader-file-preview, gem-attachment') ?? old.parentElement;
    // The real <button> inside Gemini's close control: a selector list would return its wrapper first, which ignores clicks.
    (
      chip?.querySelector<HTMLElement>('.gem-attachment-close-button button') ??
      chip?.querySelector<HTMLElement>('button[aria-label*="Remove" i], .gem-attachment-close-button')
    )?.click();
  }
  if (chips().some(e => (e.textContent ?? '').trim().startsWith(base))) await sleep(800, signal);
  const before = chips().length;
  const shown = (): boolean =>
    (form.textContent ?? '').includes(file.name) ||
    !!form.querySelector(`[title="${CSS.escape(file.name)}"]`) ||
    chips().some(e => (e.textContent ?? '').trim() === base) ||
    chips().length > before;
  const input = site.fileInputs(form)[0];
  if (input) {
    const dt = new DataTransfer();
    dt.items.add(blob);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  if (!(await wait(() => (shown() ? true : null), signal, 4000).catch(() => null))) {
    const dt = new DataTransfer();
    dt.items.add(blob);
    editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }
  // Signed out, Gemini takes no files at all, and a site may ignore a paste a script makes. The caller then puts the
  // file's text in the message itself, which every site accepts.
  if (!(await wait(() => (shown() ? true : null), signal, 20000).catch(() => null))) return false;
  await progress(id, 'file_attached');
  return true;
}
/** Splits a prompt into the words typed in the message box and the file attached to it (see `withAttachment`). */
function splitAttachment(prompt: string): { typed: string; file?: AttachedFile } {
  const at = prompt.indexOf(ATTACH_OPEN);
  if (at < 0) return { typed: prompt };
  const rest = prompt.slice(at + ATTACH_OPEN.length);
  const nameEnd = rest.indexOf('\n');
  return { typed: prompt.slice(0, at).trimEnd(), file: { name: rest.slice(0, nameEnd).trim(), text: rest.slice(nameEnd + 1) } };
}
async function perform(id: string, whole: string, parentId?: string, thinking?: boolean, temporaryChat?: boolean): Promise<void> {
  const signal = new AbortController().signal;
  let clicked = false; // once Send was pressed, a failure may hide a real submission
  const { typed: prompt, file } = splitAttachment(whole);
  let full = `${marker(id)}\n${prompt}`;
  try {
    await progress(id, 'current_document_ready');
    await wait(() => chatReady() || turnFor(id), signal, 60000);
    if (errorPage()) throw new Error(errorPage()!);
    let user = turnFor(id);
    if (!user) {
      if (parentId) {
        if (!turnFor(parentId))
          throw new Error('The original task conversation is not visible. Repair cannot be submitted in a different chat.');
      } else if (userTurns().length || assistantTurns().length)
        throw new Error(
          `This ${site.name} conversation is not empty and does not contain this job. Open a fresh chat; nothing was submitted.`,
        );
      await wait(() => chatReady(), signal, 30000);
      if (!parentId && temporaryChat !== undefined) await setTemporaryChat(id, temporaryChat, signal);
      await progress(id, 'composer_stable');
      if (thinking !== undefined) await setThinking(id, thinking, signal);
      const editor = composer();
      if (!editor) throw new Error(`${site.name} message box disappeared.`);
      const leftover = readEditor(editor).trim();
      if (leftover) {
        // A prompt this extension typed earlier but never sent (sites restore unsent text) is safe to remove. Anything else belongs to the person.
        if (!leftover.includes(OURS))
          throw new Error(
            `${site.name} has unsent text in its message box that this extension did not write. Send or delete it in ${site.name}, then try again.`,
          );
        clearComposer(editor);
        await sleep(400, signal);
        if (readEditor(composer() ?? editor).trim())
          throw new Error(
            `An earlier unsent prompt could not be cleared from ${site.name}. Delete the text in ${site.name}’s message box, then try again.`,
          );
      }
      if (file && !(await attachFile(id, file, signal))) {
        // Not attached: the same text goes in the message, under the file's name, so nothing is left out.
        full = `${marker(id)}\n${inlineAttachment(whole)}`;
        await progress(id, 'file_inlined');
      }
      insert(composer() ?? editor, full);
      await progress(id, 'prompt_inserted');
      // Rich editors re-render a long paste asynchronously. Poll for the complete text rather than
      // judging a single 250 ms snapshot, and compare whitespace-insensitively (paragraph breaks are
      // re-rendered as blank lines). Nothing is sent unless the complete prompt is really there.
      const verify = () => {
        const active = composer();
        return active && active.isConnected && sameText(readEditor(active), full) ? active : null;
      };
      await wait(verify, signal, 8000).catch(() => {
        const active = composer();
        const detail = active ? describeMismatch(readEditor(active), full) : 'composer not found';
        throw new Error(`The complete prompt did not survive ${site.name} hydration. It was NOT sent. (${detail})`);
      });
      await sleep(600, signal); // the editor must still hold the full text after it settles
      if (!verify())
        throw new Error(`The complete prompt did not survive ${site.name} hydration. It was NOT sent. (text changed after insertion)`);
      await progress(id, 'insertion_verified');
      const send = await wait(
        () => {
          if (turnFor(id)) return { previousSend: true };
          if (!verify()) return null;
          const b = sendButton();
          return b && !b.hasAttribute('disabled') && b.getAttribute('aria-disabled') !== 'true' ? b : null;
        },
        signal,
        15000,
      ).catch(() => {
        const labels = [...(area()?.querySelectorAll<HTMLElement>('button') ?? [])]
          .filter(visible)
          .map(b => b.getAttribute('aria-label') || text(b).trim())
          .filter(Boolean)
          .slice(0, 8)
          .join(' | ');
        throw new Error(
          `${site.name} Send button was not found or stayed disabled. Visible composer buttons: ${labels || 'none'}. The prompt was NOT sent.`,
        );
      });
      if (send instanceof HTMLElement) {
        if (!verify()) throw new Error('Composer changed immediately before Send.');
        clicked = true;
        send.click();
        await progress(id, 'send_clicked');
        // Some layouts ignore a scripted click on the arrow. If the prompt is still sitting there after a few seconds, press Enter instead.
        await wait(() => turnFor(id) || !verify(), signal, 4000).catch(() => undefined);
        if (!turnFor(id) && verify()) {
          const active = composer()!;
          if (!document.hidden) active.focus({ preventScroll: true });
          for (const type of ['keydown', 'keypress', 'keyup'] as const)
            active.dispatchEvent(
              new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }),
            );
          const form = active.closest('form');
          await sleep(1500, signal);
          if (!turnFor(id) && verify() && form) form.requestSubmit?.();
        }
      }
      // The click alone is not proof of a submission.
      user = await wait(() => turnFor(id), signal, 60000).catch(() => {
        throw new Error(`Send result cannot be verified (${diagnose(id)}). Inspect the ${site.name} tab; do not retry blindly.`);
      });
    }
    await progress(id, 'user_turn_verified');
    let last = '',
      changed = Date.now(),
      began = Date.now(),
      missingSince = 0,
      streamingReported = false;
    while (Date.now() - began < 600000) {
      guard(signal);
      if (errorPage()) throw new Error(errorPage()!);
      const currentUser = turnFor(id);
      // Sites redraw the conversation when they move from the new-chat page to the chat's own address (and while a
      // thinking answer is replaced by the final one): the sent message is briefly missing. Only a long absence counts.
      if (!currentUser) {
        missingSince ||= Date.now();
        if (Date.now() - missingSince > 20000) throw new Error('The verified user turn disappeared; conversation may have changed.');
        await sleep(500, signal);
        continue;
      }
      missingSince = 0;
      const reply = relevantAssistant(currentUser);
      const nowText = (reply ? replyValue(reply) : '') || replyByPosition(currentUser, prompt);
      if (nowText !== last) {
        last = nowText;
        changed = Date.now();
        if (last && !streamingReported) {
          streamingReported = true;
          await progress(id, 'assistant_streaming');
        }
      }
      // Finished once a complete JSON object has settled, or after generation has genuinely stopped (no Stop button or
      // active streaming state). Never truncate an incomplete JSON response while the site is still streaming or thinking.
      const still = Date.now() - changed;
      const jsonDone = completeJson(last);
      const looksLikeIncompleteJson = last.includes('{') && !jsonDone;
      const streaming = isReplyStreaming(reply);
      const generating = !!stopButton() || streaming;
      if (
        last &&
        (reply ? reply.isConnected : true) &&
        ((jsonDone && !streaming && still >= 1500) ||
          (!generating && !looksLikeIncompleteJson && still >= 2500) ||
          (!generating && looksLikeIncompleteJson && still >= 15000))
      ) {
        await progress(id, 'completion_verified');
        await progress(id, 'response_extracted', { text: last });
        return;
      }
      await sleep(500, signal);
    }
    throw new Error(`${site.name} response did not finish in the visible tab. The task remains resumable; no second prompt was sent.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Never leave our own unsent prompt behind: sites restore it in every new chat and it would block the next task.
    try {
      const box = composer();
      if (box && readEditor(box).includes(OURS) && !turnFor(id)) clearComposer(box);
    } catch {
      /* best effort */
    }
    await progress(id, clicked && /cannot be verified|disappeared|changed/i.test(message) ? 'uncertain' : 'failed', {
      error: message.slice(0, 1000),
    });
  }
}

const begin = z.object({
  kind: z.literal('network.ai'),
  action: z.enum(['begin', 'part', 'execute', 'status']),
  id: z.string().regex(/^[a-f0-9]{64}$/),
  index: z.number().int().min(0).optional(),
  total: z.number().int().positive().max(500).optional(),
  parentId: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  chunk: z.string().max(30000).optional(),
  thinking: z.boolean().optional(),
  temporaryChat: z.boolean().optional(),
});
const secureSender = (sender: chrome.runtime.MessageSender) =>
  sender.id === chrome.runtime.id &&
  !sender.tab &&
  (sender.frameId ?? 0) === 0 &&
  (!sender.url || sender.url === chrome.runtime.getURL('service-worker.js'));
// One listener per page, even when the driver is put into a tab that already has it.
const aiGuard = globalThis as typeof globalThis & { __referralScoutAiV1?: boolean };
if (window.top === window && chrome.runtime?.onMessage && !aiGuard.__referralScoutAiV1) {
  aiGuard.__referralScoutAiV1 = true;
  chrome.runtime.onMessage.addListener((input: unknown, sender, respond) => {
    if (!secureSender(sender)) return false;
    if (input && typeof input === 'object' && 'kind' in input && input.kind === 'network.ai.ping') {
      respond({ ok: true, ready: chatReady(), documentId, url: location.href, site: site.service });
      return false;
    }
    const parsed = begin.safeParse(input);
    if (!parsed.success) return false;
    const { id, action } = parsed.data;
    if (action === 'status') {
      const record = requests.get(id);
      const turn = turnFor(id),
        reply = turn ? relevantAssistant(turn) : null,
        replyText = reply ? replyValue(reply) : '';
      const finished = !!reply && !!replyText && !isReplyStreaming(reply) && (completeJson(replyText) || !stopButton());
      respond({
        state: record?.state ?? (turn ? 'submitted' : 'unknown'),
        text: record?.text,
        error: record?.error,
        documentId,
        foundUserTurn: !!turn,
        ...(finished ? { replyText } : {}),
      });
      return false;
    }
    if (action === 'begin') {
      if (!parsed.data.total) {
        respond({ ok: false });
        return false;
      }
      const record = requests.get(id);
      if (!record || !record.running)
        requests.set(id, {
          chunks: Array(parsed.data.total).fill(''),
          total: parsed.data.total,
          state: 'receiving',
          ...(parsed.data.parentId ? { parentId: parsed.data.parentId } : {}),
          ...(parsed.data.thinking !== undefined ? { thinking: parsed.data.thinking } : {}),
          ...(parsed.data.temporaryChat !== undefined ? { temporaryChat: parsed.data.temporaryChat } : {}),
        });
      respond({ ok: true, documentId });
      return false;
    }
    if (action === 'part') {
      const record = requests.get(id),
        i = parsed.data.index;
      if (!record || i === undefined || i >= record.total || parsed.data.chunk === undefined || record.running) {
        respond({ ok: false });
        return false;
      }
      record.chunks[i] = parsed.data.chunk;
      respond({ ok: true, index: i, documentId });
      return false;
    }
    const record = requests.get(id);
    if (!record || record.chunks.some(c => !c) || record.running) {
      respond({ ok: false, reason: 'Missing ordered chunks or job is already running' });
      return false;
    }
    record.running = true;
    void perform(id, record.chunks.join(''), record.parentId, record.thinking, record.temporaryChat);
    respond({ ok: true, state: 'running', documentId });
    return false;
  });
}

if (window.top === window) void send({ kind: 'network.ai.hello', documentId, url: location.href }).catch(() => undefined);

/** For tests only. */
export const __test = {
  turnFor,
  relevantAssistant,
  replyValue,
  userTurns,
  assistantTurns,
  findTemporaryButton,
  isTemporaryChatActive,
  detectRateLimitBanner,
  isReplyStreaming,
  sendButton,
  stopButton,
  composer,
  errorPage,
  /** Runs the page as if it were this site. */
  useSite(service: AiService) {
    site = DRIVERS[service];
  },
};
