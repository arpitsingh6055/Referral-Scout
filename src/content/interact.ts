/**
 * How the extension touches a page: clicks, keys, typing and choosing from lists, done the way a browser does them
 * for a person, so that React, Angular, Vue and hand-written widgets all see the events they listen for.
 *
 * Measured on live application pages on 7 Dec 2026, most failures were not about finding the field but about the
 * events sent to it. Greenhouse's dropdowns open on mouseup and keyup, never on mousedown; Lever's and
 * SmartRecruiters' city boxes clear typed text unless a suggestion is chosen; a tab whose window does not have focus
 * (the side panel has it) never fires focus events, so widgets that open "on focus" stayed shut. Everything here
 * sends the full sequence and then checks what the page shows rather than trusting that an event landed.
 */
import { matchOption } from '../shared/normalize';

export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

export function isVisible(el: Element): boolean {
  const h = el as HTMLElement;
  if (!h.isConnected || h.hidden || h.closest('[hidden],[aria-hidden="true"]')) return false;
  const style = getComputedStyle(h);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  if (typeof h.checkVisibility === 'function') return h.checkVisibility() && h.getClientRects().length > 0;
  // Without checkVisibility (older engines, test DOMs), a hidden ancestor still hides it.
  for (let p = h.parentElement, i = 0; p && i < 25; p = p.parentElement, i++) if (getComputedStyle(p).display === 'none') return false;
  return h.getClientRects().length > 0;
}

/** Polls until the check returns something truthy, or the time is up. */
export async function waitFor<T>(check: () => T | null | undefined | false, timeout = 1500, every = 80): Promise<T | null> {
  const end = Date.now() + timeout;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() >= end) return null;
    await sleep(every);
  }
}

/** Waits until the page stops changing (no DOM mutations for quietMs), up to max. */
export function settle(root: Node, quietMs = 500, max = 5000): Promise<void> {
  return new Promise(resolve => {
    let timer = setTimeout(done, quietMs);
    const hard = setTimeout(done, max);
    const mo = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(done, quietMs);
    });
    function done() {
      mo.disconnect();
      clearTimeout(timer);
      clearTimeout(hard);
      resolve();
    }
    mo.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
  });
}

/* ---------- focus ---------- */
/**
 * Focuses a control so that its own focus handlers run. When the page's window does not have system focus (the
 * person just pressed a button in the side panel), Chrome moves `activeElement` but fires no focus events at all,
 * and a widget that opens or validates "on focus" never hears it. Those events are sent by hand in that case.
 */
export function focusEl(el: HTMLElement): void {
  const doc = el.ownerDocument;
  try {
    el.focus({ preventScroll: true });
  } catch {
    /* some hosts throw for non-focusable nodes */
  }
  if (!doc.hasFocus()) {
    el.dispatchEvent(new FocusEvent('focus', { bubbles: false, composed: true }));
    el.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
  }
}
export function blurEl(el: HTMLElement): void {
  const doc = el.ownerDocument;
  const real = doc.hasFocus() && doc.activeElement === el;
  if (real) el.blur();
  else {
    el.dispatchEvent(new FocusEvent('blur', { bubbles: false, composed: true }));
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
  }
}

/* ---------- pointer ---------- */
function centre(el: Element): { clientX: number; clientY: number } {
  const r = el.getBoundingClientRect();
  return { clientX: Math.round(r.left + Math.min(r.width / 2, 40)), clientY: Math.round(r.top + r.height / 2) };
}
function mouse(el: Element, type: string, extra: MouseEventInit = {}): boolean {
  const init: PointerEventInit = {
    bubbles: !/enter|leave/.test(type),
    cancelable: true,
    composed: true,

    button: 0,
    buttons: /down|move|over|enter/.test(type) && !/up/.test(type) ? (type.endsWith('down') ? 1 : 0) : 0,
    detail: type === 'click' || type.endsWith('down') || type.endsWith('up') ? 1 : 0,
    ...centre(el),
    ...extra,
  };
  if (type.startsWith('pointer') && typeof PointerEvent === 'function')
    return el.dispatchEvent(new PointerEvent(type, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  return el.dispatchEvent(new MouseEvent(type, init));
}
/** Moves the pointer over an element (menus highlight an option on hover; react-select focuses it on move). */
export function hover(el: Element): void {
  for (const t of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']) mouse(el, t);
}
/** Scrolls an element into view at once (a smooth-scrolling page would otherwise still be moving). */
export function reveal(el: Element): void {
  try {
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' as ScrollBehavior });
  } catch {
    el.scrollIntoView?.();
  }
}
const FOCUSABLE = 'input, textarea, select, button, a[href], [tabindex], [contenteditable="true"]';
/**
 * A full click as a person makes it: hover, press, focus, release, click. Some widgets open on mousedown, some on
 * mouseup, some on click, and React's own handlers need the events to bubble from the right node.
 */
export function realClick(el: HTMLElement, opts: { noScroll?: boolean } = {}): void {
  if (!opts.noScroll) reveal(el);
  hover(el);
  mouse(el, 'pointerdown');
  const allowed = mouse(el, 'mousedown');
  // A page that cancels mousedown is keeping focus where it is (react-select does this on its menu).
  if (allowed) {
    const target = (el.matches(FOCUSABLE) ? el : el.closest<HTMLElement>(FOCUSABLE)) ?? null;
    if (target) focusEl(target);
  }
  mouse(el, 'pointerup');
  mouse(el, 'mouseup');
  // el.click() runs the browser's own activation (ticking a checkbox, following a label to its input) as well.
  if (typeof el.click === 'function') el.click();
  else mouse(el, 'click');
}

/* ---------- keys ---------- */
const KEY_CODES: Record<string, number> = {
  Enter: 13,
  Escape: 27,
  Tab: 9,
  Backspace: 8,
  ' ': 32,
  ArrowDown: 40,
  ArrowUp: 38,
  ArrowLeft: 37,
  ArrowRight: 39,
  Home: 36,
  End: 35,
};
const CODES: Record<string, string> = { ' ': 'Space' };
export function key(el: Element, k: string, phases: ('keydown' | 'keypress' | 'keyup')[] = ['keydown', 'keyup']): boolean {
  const keyCode = KEY_CODES[k] ?? (k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0);
  const code = CODES[k] ?? (k.length === 1 ? (/[a-z]/i.test(k) ? `Key${k.toUpperCase()}` : /\d/.test(k) ? `Digit${k}` : '') : k);
  let ok = true;
  for (const type of phases) {
    const ev = new KeyboardEvent(type, { key: k, code, keyCode, which: keyCode, bubbles: true, cancelable: true, composed: true });
    ok = el.dispatchEvent(ev) && ok;
  }
  return ok;
}
export function pressKey(el: Element, k: string): boolean {
  return key(el, k, k.length === 1 || k === 'Enter' ? ['keydown', 'keypress', 'keyup'] : ['keydown', 'keyup']);
}

/* ---------- typing ---------- */
type TextControl = HTMLInputElement | HTMLTextAreaElement;
export function setNative(el: TextControl | HTMLSelectElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  // The prototype's setter, not the element's: React and others replace the element's own `value` property to track
  // changes, and writing through it would tell them nothing changed.
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}
function inputEvent(el: Element, type: 'beforeinput' | 'input', data: string | null, inputType: string): boolean {
  return el.dispatchEvent(new InputEvent(type, { bubbles: true, cancelable: type === 'beforeinput', composed: true, data, inputType }));
}
function selectAll(el: TextControl): void {
  try {
    el.select();
  } catch {
    try {
      el.setSelectionRange(0, el.value.length);
    } catch {
      /* email and number boxes have no selection API */
    }
  }
}
/**
 * The browser's own editing command. Its input events are trusted, so it works with every framework and every
 * input mask the way a person's typing does; it returns false (and does nothing) where the browser will not run it.
 */
function execInsert(el: TextControl, text: string): boolean {
  const doc = el.ownerDocument;
  if (doc.activeElement !== el) return false;
  const before = el.value;
  try {
    const ok = text ? doc.execCommand('insertText', false, text) : doc.execCommand('delete', false);
    return ok && el.value !== before;
  } catch {
    return false;
  }
}
/**
 * Types text into a box, replacing what is there. Short text goes key by key (key events, then the browser's own
 * insert, falling back to the native setter and an input event), which satisfies masks, counters and lists that
 * search as you type. Long text goes in as one paste.
 */
export async function typeInto(el: TextControl, text: string, opts: { perKey?: boolean; keyDelay?: number } = {}): Promise<void> {
  focusEl(el);
  if (el.value) {
    selectAll(el);
    if (!execInsert(el, '')) {
      setNative(el, '');
      inputEvent(el, 'input', null, 'deleteContentBackward');
    }
  }
  // Date, number and colour boxes throw away a half-typed value ("2" is not a date), so they take the whole value.
  const whole = el instanceof HTMLInputElement && /^(date|month|week|time|datetime-local|number|range|color)$/.test(el.type);
  const perKey = !whole && (opts.perKey ?? text.length <= 60);
  if (!perKey) {
    key(el, 'v', ['keydown']);
    if (!execInsert(el, text)) {
      inputEvent(el, 'beforeinput', text, 'insertFromPaste');
      setNative(el, text);
      inputEvent(el, 'input', text, 'insertFromPaste');
    }
    key(el, 'v', ['keyup']);
    return;
  }
  for (const ch of text) {
    key(el, ch, ['keydown', 'keypress']);
    if (!execInsert(el, ch)) {
      inputEvent(el, 'beforeinput', ch, 'insertText');
      setNative(el, el.value + ch);
      inputEvent(el, 'input', ch, 'insertText');
    }
    key(el, ch, ['keyup']);
    if (opts.keyDelay) await sleep(opts.keyDelay);
  }
}
/** Ends an edit the way leaving a box does: change, then blur. */
export function commit(el: HTMLElement): void {
  el.dispatchEvent(new Event('change', { bubbles: true }));
  blurEl(el);
}

/* ---------- lists of choices ---------- */
/** Anything a list of choices is built from: ARIA options, react-select, and the common hand-made suggestion lists. */
export const OPTION_LIKE = [
  '[role="option"]',
  '[id*="-option-"]',
  '[class*="__option"]',
  '[role="menuitem"]',
  '[role="menuitemradio"]',
  '.pac-item',
  '.autocomplete-suggestion',
  '.ui-menu-item',
  '.dropdown-item',
  '[class*="suggestion" i] li',
  '[class*="suggestion" i] > div',
  '[class*="dropdown-results" i] > *',
  '[class*="result-item" i]',
  '[data-automation-id="promptOption"]',
  '[data-automation-id*="menuItem"]',
].join(', ');
const NOT_A_CHOICE =
  /^(no (options?|results?|matches?)( found)?|loading|searching|type to search|start typing|no location found|nothing found|please enter|enter at least)/i;
export function optionText(o: Element): string {
  return clean(o.getAttribute('aria-label')) || clean((o as HTMLElement).innerText || o.textContent);
}
/** The visible choices inside a list root (or the whole page), innermost only, without "Loading…" and the like. */
export function choicesIn(root: ParentNode, exclude?: Set<Element>): HTMLElement[] {
  const all = [...root.querySelectorAll<HTMLElement>(OPTION_LIKE)];
  return all.filter(
    o =>
      !(exclude && exclude.has(o)) &&
      !o.closest('select, datalist') &&
      isVisible(o) &&
      o.getAttribute('aria-disabled') !== 'true' &&
      !o.querySelector(OPTION_LIKE) &&
      optionText(o).length > 0 &&
      optionText(o).length < 300 &&
      !NOT_A_CHOICE.test(optionText(o)),
  );
}
/** Choices visible before opening a list, so a list already open elsewhere is never mistaken for this one. */
export function visibleChoices(doc: Document): Set<Element> {
  return new Set(choicesIn(doc));
}
/** The list a control owns or points at, when it says so. */
export function ownedList(el: Element): Element | null {
  const doc = el.ownerDocument;
  const root = el.getRootNode() as Document | ShadowRoot;
  for (const attr of ['aria-controls', 'aria-owns']) {
    for (const id of (el.getAttribute(attr) ?? '').split(/\s+/).filter(Boolean)) {
      const found = root.getElementById?.(id) ?? doc.getElementById(id);
      if (found) return found;
    }
  }
  const inner = el.querySelector('input[aria-controls], input[aria-owns]');
  return inner && inner !== el ? ownedList(inner) : null;
}
/** The choices that belong to this control: its own list if it names one, else ones that appeared near it. */
export function choicesFor(el: Element, before: Set<Element>): HTMLElement[] {
  const list = ownedList(el);
  if (list && isVisible(list)) {
    const own = choicesIn(list);
    if (own.length) return own;
    // A list of plain children with no option markup (some hand-made menus).
    const kids = [...list.children].filter(
      (k): k is HTMLElement => k instanceof HTMLElement && isVisible(k) && !!optionText(k) && !NOT_A_CHOICE.test(optionText(k)),
    );
    if (kids.length) return kids;
  }
  const fresh = choicesIn(el.ownerDocument, before);
  if (!fresh.length) return [];
  // Several lists may be on screen; keep the ones closest to the control.
  const r = el.getBoundingClientRect();
  const near = fresh.filter(o => {
    const q = o.getBoundingClientRect();
    return q.top > r.top - 500 && q.top < r.bottom + 600;
  });
  return near.length ? near : fresh;
}
/** Waits for a list's choices to appear and stop changing (lists that search as you type load in steps). */
export async function stableChoices(get: () => HTMLElement[], timeout = 2500): Promise<HTMLElement[]> {
  const end = Date.now() + timeout;
  let last = '';
  let same = 0;
  let got: HTMLElement[] = [];
  while (Date.now() < end) {
    got = get();
    const sig = got.map(optionText).join('|');
    if (got.length && sig === last) {
      if (++same >= 2) return got;
    } else same = 0;
    last = sig;
    await sleep(120);
  }
  return got;
}
/** Chooses one option of an open list like a person: hover it, then press and release on it. */
export function chooseOption(opt: HTMLElement): void {
  opt.scrollIntoView?.({ block: 'nearest' });
  hover(opt);
  mouse(opt, 'pointerdown');
  mouse(opt, 'mousedown');
  mouse(opt, 'pointerup');
  mouse(opt, 'mouseup');
  opt.click();
}
export function bestChoice(value: string, opts: HTMLElement[]): HTMLElement | undefined {
  const texts = opts.map(optionText);
  const hit = matchOption(value, texts);
  return hit === undefined ? undefined : opts[texts.indexOf(hit)];
}
/** Words that should surface an option in a list that searches as you type, best first. */
export function queriesFor(value: string): string[] {
  const v = clean(value);
  const noParen = clean(v.replace(/\([^)]*\)/g, ' '));
  const first = noParen.split(/\s*[,|/–-]\s*/)[0] ?? noParen;
  const word = noParen.split(/[\s,(/-]+/).find(w => w.length > 2) ?? '';
  return [...new Set([v, noParen, first, word].map(q => q.slice(0, 40)).filter(q => q.length > 1))];
}

/**
 * Whether a control now shows a choice: the words of the option, or (for lists that show a short form, such as
 * "+91" for "India +91") any part of it, in the control, its input, or the box around it.
 */
export function showsChoice(control: Element, chosen: string, value: string): boolean {
  // The widest box around the control that is still only this control (react-select nests an "input-container"
  // inside its "control"; the choice is shown in a sibling of the former).
  let box: Element = control;
  for (let n = control.parentElement, i = 0; n && i < 5; n = n.parentElement, i++) {
    if (n.matches('form, fieldset, body, [role="group"], [role="dialog"]')) break;
    if (n.querySelectorAll('input:not([type="hidden"]), select, textarea, [role="combobox"]').length > 1) break;
    if (n.querySelector('label') && !control.closest('label')) break;
    box = n;
  }
  const shown = [
    clean((box as HTMLElement).innerText ?? box.textContent),
    clean((control as HTMLInputElement).value),
    clean((box.querySelector('input:not([type="hidden"])') as HTMLInputElement | null)?.value),
    clean(control.getAttribute('aria-label')),
    clean(control.getAttribute('data-value')),
  ]
    .join(' ')
    .toLowerCase();
  if (!shown) return false;
  const c = chosen.toLowerCase();
  if (c && shown.includes(c.slice(0, 40))) return true;
  if (value && shown.includes(value.toLowerCase().slice(0, 40))) return true;
  // A short form of the option ("+91", "Bengaluru" for "Bengaluru, Karnataka, India").
  const parts = c.split(/\s*[,|()]\s*|\s{2,}|\s(?=\+)/).filter(p => p.length >= 2);
  return parts.some(p => shown.includes(p));
}

/** Closes an open list: Escape first, then a press outside it (what "click away" handlers listen for). */
export async function closeList(anchor: HTMLElement, isOpen: () => boolean): Promise<void> {
  if (!isOpen()) return;
  pressKey(anchor, 'Escape');
  await sleep(120);
  if (!isOpen()) return;
  const root = anchor.ownerDocument.documentElement;
  for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup'])
    root.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, composed: true, clientX: 1, clientY: 1 }));
  await sleep(120);
}
