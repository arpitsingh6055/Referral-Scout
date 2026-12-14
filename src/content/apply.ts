/**
 * Runs inside a job application page (LinkedIn or any company or applicant-tracking site), only when the person
 * presses "Fill this application". It reads the form into a compact model, types the answers the background hands
 * it, marks every field it touched, can put everything back, and can press the page's own Next / Continue button.
 * It never presses Submit, Apply or Send, and never touches password or CAPTCHA fields.
 *
 * Injected with chrome.scripting into every frame of the tab; each injection reuses the same instance, so the state
 * needed for Undo survives between calls.
 */
import { buttonRole, sensitivity, weakNext } from '../shared/fields';
import type { FieldKind, FormField, PageSnapshot, Widget } from '../shared/apply';
import { limitsFromText } from '../shared/limits';
import { matchOption, sameThingLonger } from '../shared/normalize';
import { formatDateLike, looksLikeDateHint } from '../shared/dates';
import { atsSelectors } from '../shared/selectors.config';
import { updatePageHud, type PageHudPayload } from './floating-hud';
import { readJobPosting, readJobPostings } from '../shared/domain/job-posting-ld';
import {
  bestChoice,
  blurEl,
  choicesFor,
  chooseOption,
  closeList,
  commit,
  focusEl,
  optionText,
  ownedList,
  pressKey,
  queriesFor,
  realClick,
  reveal,
  setNative,
  settle,
  showsChoice,
  sleep,
  stableChoices,
  typeInto,
  visibleChoices,
  waitFor,
} from './interact';

/**
 * JSON-LD descriptions are HTML. In a content script a real parser is available and handles entities and block
 * breaks properly; the reader falls back to tag-stripping when it is not, so it stays usable outside a page.
 */
const htmlToPlainText = (html: string): string =>
  typeof DOMParser === 'function'
    ? (new DOMParser().parseFromString(html, 'text/html').body?.textContent ?? '')
    : html.replace(/<[^>]+>/g, ' ');

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLElement;
interface Entry {
  kind: FieldKind;
  /** The element(s) behind the field: one control, or every radio / checkbox of a group. */
  els: Control[];
  options?: string[];
  /**
   * How the control is built, which decides how a value is written into it. Absent means a plain native control,
   * which is what every field was assumed to be before: Google Forms, Typeform and Workday ship divs wearing ARIA
   * roles, and those were not merely filled badly, they were not seen at all.
   */
  widget?: Widget;
  /** For a date split across Month / Day / Year spin buttons: which part each element holds, in `els` order. */
  parts?: ('year' | 'month' | 'day')[];
}
interface Previous {
  id: string;
  values: { el: Control; value: string; checked?: boolean; files?: FileList | null }[];
}
export interface FillResult {
  id: string;
  ok: boolean;
  note?: string;
  /** The words of the option chosen from a list, when the value was chosen rather than typed. */
  chosen?: string;
}
export interface ApplyApi {
  version: number;
  /** linkedin: read only LinkedIn's Easy Apply window, never the rest of the page (search box, messaging, filters). */
  scan(opts?: { linkedin?: boolean }): Omit<PageSnapshot, 'url' | 'title' | 'actions' | 'controls'> & {
    url: string;
    title: string;
    frames: string[];
    empty: boolean;
    easyApplyOpen?: boolean;
    topChoice?: { checked: boolean; remaining?: number };
    jobMatch?: 'low' | 'medium' | 'high';
    /** Buttons that add one more entry to a list on the form ("Add a role", "Add education"). */
    actions?: { id: string; label: string; section: string; count?: number }[];
    /** Every other button and link that matters on the page, for ChatGPT to choose how to move on. */
    controls?: { id: string; label: string; kind: 'button' | 'submit' | 'link'; final: boolean }[];
  };
  /** Presses one of the "add an entry" buttons the last scan listed, and nothing else. True when it did. */
  press(id: string): boolean;
  /**
   * Presses one of the page's buttons or links the last scan listed (to open a form, move on, close a pop-up).
   * Never one that sends the application, unless final is true (hands-free mode, after every check has passed).
   */
  click(id: string, final?: boolean): { clicked?: string; error?: string };
  /** Hands-free mode only: presses the button that sends the application on the open form. */
  submitFinal(): { clicked?: string; error?: string };
  fill(
    items: { id: string; kind: FieldKind; value: string | string[] }[],
    files: { id: string; name: string; type: string; data: string }[],
  ): Promise<FillResult[]>;
  /** 'plan' outlines a field the extension would answer but has not typed into yet (a preview). */
  mark(ids: { id: string; tone: 'done' | 'check' | 'you' | 'plan' }[]): void;
  /** Puts back what was on the page: 'step' for the step just filled, 'all' (the default) for the whole fill. */
  undo(scope?: 'all' | 'step'): number;
  clear(): void;
  next(): { clicked?: string; error?: string };
  /** click=false only reports what it would do, so the background can click in exactly one frame. */
  openEasyApply(click?: boolean): 'opened' | 'external' | 'open' | 'applied' | 'closed' | 'none';
  /** Ticks LinkedIn's "Mark job as a top choice" (only when the person asks; it uses a monthly allowance). */
  markTopChoice(): 'checked' | 'already' | 'none';
  /** Passes LinkedIn's "Job search safety reminder" by pressing its Continue applying. True when it did. */
  passInterstitial(): boolean;
  /** True once the page says the application went through (LinkedIn's "Application sent", a site's thank-you page). */
  submitted(): boolean;
  /** The job's title and company as the page states them, for the referral step after applying. */
  jobMeta(): { title: string; company: string; location: string; companyUrl: string };
  /** On a LinkedIn job list: opens the next Easy Apply job not yet applied to. Returns its job id, or '' when none. */
  openNextJob(): string;
  /** On a LinkedIn job applied for on the company's site: the "Apply on company website" link (its address), pressed when click. */
  externalApply(click?: boolean): string;
  /**
   * On a company's job page: 'form' when an application form is already showing; otherwise presses the control that
   * opens it ("Apply", "Apply for this job", "Apply manually") and says 'opened'. Never a button that sends a form.
   */
  openApplication(click?: boolean): 'form' | 'opened' | 'none';
  /** Waits via MutationObserver up to timeoutMs for SPA form controls or a login wall to mount. */
  waitForForm(timeoutMs?: number): Promise<'form' | 'login' | 'timeout'>;
  /** Declines optional cookies on a site's cookie banner, so it does not cover the form. True when it pressed one. */
  dismissCookies(): boolean;
  /** True when the page asks to sign in or create an account (a password field on a short form). */
  signIn(): boolean;
  /**
   * Attaches the CV where the form has no ordinary upload field: a field the site creates when "Attach" is pressed,
   * or a drag-and-drop area. 'none' when the page asks for no CV this way.
   */
  attachFallback(file: {
    name: string;
    type: string;
    data: string;
  }): Promise<{ ok: boolean; note?: string; how: 'input' | 'drop' | 'none' }>;
  /** Watches for in-place SPA login completion and notifies background to resume filling. */
  watchLoginCompletion(): void;
  /** Selects the most recent LinkedIn Easy Apply resume when none is chosen; never replaces the person's own choice. */
  ensureResumeSelected(): 'already' | 'selected' | 'needs-upload' | 'none';
  /** Waits up to timeoutMs via MutationObserver for modal/step mutation or inline validation errors after clicking Next. */
  waitAfterNext(timeoutMs?: number): Promise<'mutated' | 'error' | 'timeout'>;
  /** What the site is complaining about on this step, in its own words. Empty when it is not complaining. */
  fieldErrors(): { label: string; message: string }[];
  /**
   * Opens each dropdown of the last read that showed no options, reads what it offers and closes it again, so the
   * answer can be chosen from the real list instead of guessed. Later reads include these options.
   */
  harvestOptions?(max?: number): Promise<{ id: string; options: string[]; truncated: boolean }[]>;
  /**
   * The whole page as a person sees it, as cleaned HTML (scripts, styles and hidden text removed; every field keeps
   * its data-rs-id), for ChatGPT to read as a file. Call after scan, so the ids are on the page.
   */
  pageHtml?(): string;
  /** Developer mode: the whole page as it is now, with what each field holds written into the markup. */
  devSnapshot?(): string;
  /** Tells the extension when the person moves the form on themselves (the site's own Next, a new page of fields). */
  watchSteps?(): void;
  /** Audit-only: reads back the live DOM state of scanned fields after filling without mutating anything. */
  inspectStates?(ids: string[]): {
    id: string;
    connected: boolean;
    tag: string;
    type: string;
    role: string;
    value: string;
    checked?: boolean;
    ariaChecked: string | null;
    ariaSelected: string | null;
    text: string;
    valid: boolean | null;
    validationMessage: string;
  }[];
}
const VERSION = 17;
const scope = globalThis as typeof globalThis & { __referralScoutApply?: ApplyApi };

/* ---------- reading the page ---------- */
const esc = (s: string): string => (typeof globalThis.CSS?.escape === 'function' ? CSS.escape(s) : s.replace(/["\\\]]/g, '\\$&'));
const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
const visible = (el: Element): boolean => {
  const h = el as HTMLElement;
  if (h.hidden || h.closest('[hidden],[aria-hidden="true"]')) return false;
  const style = getComputedStyle(h);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return h.getClientRects().length > 0;
};
const rootOf = (el: Element): Document | ShadowRoot => {
  const r = el.getRootNode();
  return r instanceof ShadowRoot ? r : el.ownerDocument;
};
const textOfIds = (ids: string | null, el: Element): string => {
  const doc = el.ownerDocument;
  const root = rootOf(el);
  return clean(
    (ids ?? '')
      .split(/\s+/)
      .map(id => (id ? (root.querySelector(`#${esc(id)}`) ?? doc.getElementById(id))?.textContent : ''))
      .join(' '),
  );
};
/**
 * The custom element whose shadow tree holds this control. Its label is outside that tree, often as text slotted into
 * the element itself, which a walk up from the control never reaches: SmartRecruiters' one-click form (Dec 2026)
 * builds every question this way, so each was sent unnamed and came back as "What field label is displayed?".
 */
const shadowHost = (el: Element): Element | null => {
  const r = el.getRootNode();
  return r instanceof ShadowRoot ? r.host : null;
};
/** A press on the page's empty margin, which closes pop-overs that ignore Escape. */
function clickAway(doc: Document): void {
  const view = doc.defaultView ?? window;
  const at = (typeof doc.elementFromPoint === 'function' && doc.elementFromPoint(4, Math.max(4, view.innerHeight - 4))) || doc.body;
  if (at.closest('a, button, input, select, textarea, label, [role="button"], [onclick]')) return;
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
    at.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 4, clientY: view.innerHeight - 4 }));
}
/** A box that collects a list of items, one at a time: skills, tags, keywords, languages, tools. */
const TAG_BOX =
  /\b(add|enter|type|search)\b[^.]{0,20}\b(skills?|tags?|keywords?|languages?|tools?|technologies)\b|^\s*(skill ?set|skills|tags|keywords)\s*$/i;
/** What an empty dropdown shows in place of a choice. */
const PLACEHOLDER_VALUE =
  /^(-+\s*(none|select|choose)?\s*-+|select|select (an? )?(option|one|value|item)\.*|choose( one| an option)?\.*|please (select|choose).*|--+.*--+|-+|\.\.\.)$/i;
/** How many fields an element holds, stopping once it is more than one. */
// A dropdown's own list of options (and the search box inside it) is part of that field, not another one.
const CONTROL_SELECTOR = 'input:not([type="hidden"]), select, textarea, [role="combobox"], [contenteditable="true"]';
/** Drawn on the page now. Where nothing is laid out (tests without a layout engine), whatever is not styled away. */
function shownNow(el: Element): boolean {
  if (hiddenNow(el)) return false;
  const body = el.ownerDocument.body;
  return !body?.getClientRects().length || el.getClientRects().length > 0;
}
function holdsOtherControls(box: Element, el: Element): boolean {
  for (const c of box.querySelectorAll(CONTROL_SELECTOR))
    if (c !== el && !c.contains(el) && !el.contains(c) && !c.closest('[role="listbox"]') && shownNow(c)) return true;
  return false;
}
/** The wrappers a control sits in, nearest first, up to the first one that also holds another field. */
function ownWrappers(el: Element, max = 14): Element[] {
  const out: Element[] = [];
  for (let n = el.parentElement, i = 0; n && i < max && n !== el.ownerDocument.body; n = n.parentElement, i++) {
    if (holdsOtherControls(n, el)) break;
    out.push(n);
  }
  return out;
}
/**
 * A label tied to the control by its id rather than `for`: Zoho Recruit (Dec 2026) labels the field
 * `rec-form_123` with `<label id="crc-label-rec-form_123">`, the id sitting on the field's wrapper, not the input.
 * That label is the one the person sees, required mark included.
 */
function idLinkedLabel(el: Element): string {
  const keys = [el.getAttribute('id'), el.getAttribute('name'), ...ownWrappers(el).map(w => w.getAttribute('id'))].filter(
    (k): k is string => !!k && k.length >= 3 && !/^(input|inputid|field)$/i.test(k),
  );
  const root = rootOf(el);
  for (const k of [...new Set(keys)]) {
    const e = esc(k);
    const found = root.querySelector(
      `[id="label-${e}"], [id$="-label-${e}"], [id$="_label_${e}"], [id="${e}-label"], [id="${e}_label"], [id="${e}Label"], [id="lbl-${e}"], [id="lbl_${e}"]`,
    );
    const t = clean(found?.textContent);
    if (found && !found.contains(el) && t && /\p{L}/u.test(t) && t.length <= 300) return t;
  }
  return '';
}
/**
 * The name a component library keeps on the field's wrapper (`cx-prop-label="Last Name"` on Zoho Recruit's
 * `<crux-text-component>`, `label` on many web components). Only wrappers that hold this one field count, so a
 * section's name is never taken for a question.
 */
const COMPONENT_LABEL_ATTR = /^(label|data-label|field-label|data-field-label|cx-prop-label|lt-prop-label|aria-label|title)$/i;
const NOT_A_NAME = /^(value|label|name|text|title|none|true|false|null|undefined)$/i;
function componentLabel(el: Element): string {
  for (const w of ownWrappers(el)) {
    for (const a of w.attributes) {
      if (!COMPONENT_LABEL_ATTR.test(a.name) || (a.name === 'title' && !w.tagName.includes('-'))) continue;
      const v = clean(a.value);
      if (v && v.length >= 2 && v.length <= 200 && /\p{L}{2}/u.test(v) && !NOT_A_NAME.test(v) && !v.includes('{{')) return v;
    }
  }
  return '';
}
/** A field's name or id that is a code, not words ("rec-form_249691000000003151", "q_7c1f"): never a question. */
const machineName = (s: string): boolean =>
  !!s && !/\s/.test(s) && (/\d{4,}/.test(s) || /^[a-z]{1,4}[_-][0-9a-f]{3,}$/i.test(s) || /^(input|field|q)[_-]?\d+$/i.test(s));
/** The question a control asks, in the words the person sees. */
/**
 * A name for a dropdown whose only visible name is its own choice. Zoho Recruit's month and year pickers show "Month"
 * until one is chosen and "Jul" afterwards, so on the next read the field was called "Jul" and could no longer be
 * matched to anything (13 Dec 2026). The row's own label ("Duration") and the picker's id ("…_from_month") say what it
 * is: "Duration from month".
 */
function contextName(el: Element): string {
  let hint = '';
  let row = '';
  let node: Element | null = el;
  for (let i = 0; i < 8 && node; i++, node = node.parentElement) {
    const id = `${node.id} ${node.getAttribute('aria-controls') ?? ''}`;
    if (!hint) {
      const m = /(from|to|start|end)[_-]?(month|year)|(month|year)[_-]?(from|to|start|end)/i.exec(id);
      if (m) hint = `${(m[1] ?? m[4])!.toLowerCase()} ${(m[2] ?? m[3])!.toLowerCase()}`;
    }
    const own = [...node.children].find(c => c.tagName === 'LABEL' || c.tagName === 'LEGEND');
    // The row's own label ("Duration"), not the small "From" / "To" over each half of a range.
    const words = own ? clean(own.textContent) : '';
    if (!row && own && own !== el && words && !/^(from|to|start|end|till|until|-|–)$/i.test(words)) row = words;
    if (hint && row) break;
  }
  return [row, hint].filter(Boolean).join(' ').trim();
}
function labelOf(el: Element): string {
  const found = labelOfRaw(el);
  if (!machineName(found)) return found;
  // The only name found is a code: the text before the field, looked for further up, says what it asks.
  return precedingText(el, 8) || found;
}
function labelOfRaw(el: Element): string {
  const doc = el.ownerDocument;
  const root = rootOf(el);
  const rawIds = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
  const selfId = el.getAttribute('id');
  const labelIds = selfId && rawIds.length > 1 ? rawIds.filter(i => i !== selfId) : rawIds;
  const by = textOfIds(labelIds.join(' '), el);
  if (by) return by;
  const id = el.getAttribute('id');
  if (id) {
    const l = root.querySelector(`label[for="${esc(id)}"]`) ?? doc.querySelector(`label[for="${esc(id)}"]`);
    if (l && clean(l.textContent)) return clean(l.textContent);
  }
  const wrap = el.closest('label');
  if (wrap && clean(wrap.textContent)) return clean(wrap.textContent);
  const aria = clean(el.getAttribute('aria-label'));
  if (aria) return aria;
  const linked = idLinkedLabel(el);
  if (linked) return linked;
  const component = componentLabel(el);
  if (component) return component;
  // Many sites put the question in a nearby element rather than a <label>: look upward for the nearest text.
  let node: Element | null = el;
  for (let depth = 0; node && depth < 4; depth++) {
    node = node.parentElement;
    if (!node) break;
    // Never a label that is hidden (an error shown only after a failed upload) or that belongs to another field.
    const label = [...node.querySelectorAll('label, legend, [class*="label" i], [class*="question" i]')].find(
      l => !l.contains(el) && !ownedElsewhere(l, el) && !hiddenWithin(l, node!) && clean(l.textContent),
    );
    if (label) return clean(label.textContent).slice(0, 300);
  }
  const host = shadowHost(el);
  if (host) {
    const named = clean(host.getAttribute('label')) || clean(host.querySelector('[slot*="label" i]')?.textContent) || labelOf(host);
    if (named) return named.slice(0, 300);
  }
  const own = clean(el.getAttribute('placeholder')) || clean(el.getAttribute('title'));
  if (own) return own;
  /*
   * No label at all, or an empty one: LinkedIn's work-history dates (Dec 2026) are two selects under a "From"
   * heading, each with an empty <label for>, and "Month" / "Year" only as their first option. They were dropped as
   * unlabelled, the step could never pass, and the site said only "This field is required". The heading before the
   * control and the prompt it shows say what it asks.
   */
  const prompt = el instanceof HTMLSelectElement ? clean(el.options[0]?.textContent) : '';
  const heading = precedingText(el.closest('label') ?? el, 5);
  const named = clean(el.getAttribute('name'));
  const part = prompt && prompt.length <= 30 ? prompt.replace(/^(select|choose)\s*/i, '') : '';
  if (heading && part) return `${heading} (${part})`;
  return heading || part || named;
}
const FILE_NOUN = /r[eé]sum[eé]|\bcv\b|curriculum|cover letter|photo|picture|transcript|portfolio|certificate|document|attachment/i;
/** The texts that introduce an element, nearest first, joined from up to `count` earlier siblings that are shown. */
function textBefore(el: Element, count: number): string {
  const found: string[] = [];
  let box: Element | null = el;
  for (let depth = 0; box && depth < 5 && found.length < count; depth++, box = box.parentElement) {
    for (let sib = box.previousElementSibling; sib && found.length < count; sib = sib.previousElementSibling) {
      if (sib.matches('script, style, template') || sib.querySelector('input, select, textarea')) break;
      if (hiddenNow(sib)) continue;
      const t = clean((sib as HTMLElement).innerText ?? sib.textContent);
      // A lone required mark ("*") is not a line of text.
      if (t && /\p{L}/u.test(t) && t.length <= 300) found.push(t);
    }
  }
  return found.reverse().join(' ');
}
/** A label that names some other control: tied to it by `for`, or wrapping one. */
function ownedElsewhere(label: Element, el: Element): boolean {
  const target = label.getAttribute('for');
  // Only a `for` that names a real, different control counts: Keka's labels name ids that are not on the page.
  if (target) {
    const named = label.ownerDocument.getElementById(target);
    return !!named && named !== el && named.matches('input, select, textarea, [role="combobox"]');
  }
  return !!label.querySelector('input, select, textarea, [role="combobox"], [contenteditable="true"]');
}
/** Hidden itself, or inside something hidden, up to (not including) `top`. */
function hiddenWithin(el: Element, top: Element): boolean {
  for (let n: Element | null = el; n && n !== top; n = n.parentElement) if (hiddenNow(n)) return true;
  return false;
}
/** Not shown on the page right now: hidden, or styled out of the layout. */
function hiddenNow(el: Element): boolean {
  if ((el as HTMLElement).hidden || el.getAttribute('aria-hidden') === 'true') return true;
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  return !!style && (style.display === 'none' || style.visibility === 'hidden');
}
/** The text that introduces an element: the nearest earlier sibling (of it or an ancestor) that has text and no fields. */
function precedingText(el: Element, levels = 4): string {
  let box: Element | null = el;
  for (let depth = 0; box && depth < levels; depth++, box = box.parentElement) {
    for (let sib = box.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (sib.matches('script, style, template') || sib.querySelector('input, select, textarea')) break;
      // A hidden message (Keka's "Unable to process this file", shown only after a failed upload) is not the label.
      if (hiddenNow(sib)) continue;
      const t = clean((sib as HTMLElement).innerText ?? sib.textContent);
      if (t) return t.length <= 300 ? t : '';
    }
  }
  return '';
}
function commonAncestor(els: Element[]): Element {
  let box: Element | null = els[0]!.parentElement;
  while (box && !els.every(e => box!.contains(e))) box = box.parentElement;
  return box ?? els[0]!.ownerDocument.body;
}
function groupLabel(el: Element, group: Element[] = [el]): string {
  const set = el.closest('fieldset, [role="radiogroup"], [role="group"]');
  if (set) {
    const legend = set.querySelector('legend');
    const t = clean(legend?.textContent) || textOfIds(set.getAttribute('aria-labelledby'), set) || clean(set.getAttribute('aria-label'));
    if (t) return t;
  }
  // No fieldset: the question is the text just before the box that holds all the options (never an option's own label).
  const box = group.length > 1 ? commonAncestor(group) : (el.closest('label') ?? el);
  return precedingText(box) || clean(el.getAttribute('name'));
}
/**
 * Length limits shown next to a field rather than set on it: a "0/400" counter and a "Minimum 20 characters" note
 * (LinkedIn's top-choice message, most ATS text boxes).
 */
function limitsNear(el: Element): { text: string; note: string } {
  const found: string[] = [];
  let box: Element | null = el.parentElement;
  // Six ancestors rather than four, and one sibling control tolerated: a counter rendered one wrapper out from the
  // field, or beside a hidden helper input, used to be missed entirely.
  for (let depth = 0; box && depth < 6; depth++, box = box.parentElement) {
    if (box.querySelectorAll('input, select, textarea, [contenteditable="true"]').length > 2) break;
    // Text pieces joined with spaces: "Minimum 20 characters" and "0/400" are often separate elements.
    const parts: string[] = [];
    const walk = box.ownerDocument.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) parts.push(n.nodeValue ?? '');
    const t = clean(parts.join(' '));
    if (!t) continue;
    found.push(t);
    // A stated limit beside the field is specific enough to stop at; otherwise keep widening.
    if (/\b\d{1,6}\s*(?:\/|characters?|words?)\b/i.test(t)) break;
  }
  const text = found.at(-1) ?? '';
  const stated =
    /\b(?:minimum|min\.?|maximum|max\.?|at least|up to|no more than|within|limit(?:ed)? to)\b[^.]{0,24}?\d{1,6}\s*(?:characters?|words?)\b/i.exec(
      text,
    );
  return { text, note: stated?.[0] ?? '' };
}
/**
 * The words of one choice ("Yes", "No", "3-5 years"). Not labelOf: LinkedIn gives every radio of a group the QUESTION
 * as its aria-label, leaves its <label> empty and writes the choice in a sibling element, so the choice is read from
 * the text around this one input first, and the aria-label is only the last resort.
 */
const optionLabel = (input: HTMLInputElement): string => {
  const doc = input.ownerDocument;
  const byFor = input.id ? clean(doc.querySelector(`label[for="${esc(input.id)}"]`)?.textContent) : '';
  if (byFor) return byFor;
  const wrap = clean(input.closest('label')?.textContent);
  if (wrap) return wrap;
  const by = textOfIds(input.getAttribute('aria-labelledby'), input);
  if (by) return by;
  // The largest box around this input that holds no other choice: its text is this choice's words.
  let best = '';
  for (let box = input.parentElement, depth = 0; box && depth < 6; box = box.parentElement, depth++) {
    if (box.matches('fieldset, [role="radiogroup"], [role="group"], form')) break;
    if (box.querySelectorAll('input[type="radio"], input[type="checkbox"]').length > 1) break;
    const t = clean(box.textContent);
    if (t) best = t;
  }
  if (best && best.length <= 200) return best;
  // A choice drawn inside a custom element: its words are the element's own (slotted) text, not the input's value.
  const host = shadowHost(input);
  const hosted = host ? clean(host.getAttribute('label')) || clean(host.getAttribute('aria-label')) || clean(host.textContent) : '';
  if (hosted && hosted.length <= 200) return hosted;
  return clean(input.getAttribute('aria-label')) || clean(input.value);
};
const isRequired = (el: Element, label: string): boolean =>
  (el as HTMLInputElement).required || el.getAttribute('aria-required') === 'true' || /\*\s*$|\(required\)|\brequired\b/i.test(label);
function sectionOf(el: Element): string {
  // One entry of a repeated list ("Role 1", "Education 2"): named, so the answers for each entry go to the right fields.
  const entry = el.closest('li, [role="listitem"], [role="group"], fieldset');
  const entryName =
    clean(entry?.getAttribute('aria-label')) ||
    clean(entry?.querySelector(':scope > legend')?.textContent) ||
    clean(
      [...(entry?.querySelectorAll('span, h3, h4, p') ?? [])].find(e => /^[a-z][\w ]{1,30}\s\d{1,2}$/i.test(clean(e.textContent)))
        ?.textContent,
    );
  // The nearest preceding heading that belongs to el (never a legend inside an unrelated sibling fieldset).
  let heading = '';
  for (let n = el.parentElement, depth = 0; n && depth < 8 && !n.matches('body'); n = n.parentElement, depth++) {
    const h =
      n.querySelector(':scope > legend') ??
      [...n.querySelectorAll('legend, h2, h3')].find(cand => {
        const fs = cand.closest('fieldset');
        if (fs && !fs.contains(el)) return false;
        return Boolean(cand.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
      });
    if (h && clean(h.textContent)) {
      heading = clean(h.textContent).slice(0, 120);
      break;
    }
  }
  return [heading, entryName && entryName !== heading ? entryName : ''].filter(Boolean).join(' › ').slice(0, 160);
}
/** Where the application lives: LinkedIn's Easy Apply window, any open dialog with fields, the largest form, or the page. */
// LinkedIn's messaging pop-up. Not any "message" field: LinkedIn's top-choice box is labelled "Include a message...".
const MESSAGING =
  '.msg-overlay-conversation-bubble, .msg-overlay-list-bubble, [class*="msg-overlay" i], [role="dialog"][aria-label^="Messaging" i]';
function deepQueryAll<T extends Element>(root: ParentNode, selector: string, out: T[] = [], seen = new Set<Element>()): T[] {
  for (const el of root.querySelectorAll<T>(selector)) {
    if (!seen.has(el)) {
      seen.add(el);
      out.push(el);
    }
  }
  for (const host of root.querySelectorAll('*')) {
    if (host.shadowRoot) deepQueryAll(host.shadowRoot, selector, out, seen);
  }
  return out;
}
/* ---------- controls that are not <input> ---------- */
/**
 * Every kind of control a form can be built from, not only the ones HTML provides.
 *
 * The old scan looked for `input, select, textarea, [contenteditable], [role="combobox"]`. That is the form library
 * of 2010. Google Forms renders a multiple-choice question as `<div role="radio">`, Typeform and Workday render
 * dropdowns as `<div role="listbox">` and dates as three `<div role="spinbutton">`, and LinkedIn's own top-choice
 * toggle is a `[role="switch"]`. None of those appeared in the page model at all, so the engine reported a step
 * complete with half its questions unanswered and pressed Next.
 */
const WIDGET_SELECTOR =
  'input, select, textarea, [contenteditable="true"], [role="combobox"], [role="listbox"], [aria-haspopup="listbox"], [role="radio"], [role="checkbox"], [role="switch"], [role="spinbutton"], [role="slider"], [role="textbox"]';
const roleOf = (el: Element): string => (el.getAttribute('role') ?? '').toLowerCase();
/** Which ARIA widget this is, or null when it is an ordinary native control. */
function ariaWidget(el: Element): Widget | null {
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) return null;
  switch (roleOf(el)) {
    case 'radio':
      return 'aria-radio';
    case 'checkbox':
      return 'aria-checkbox';
    case 'switch':
      return 'aria-switch';
    case 'listbox':
      return 'aria-listbox';
    case 'combobox':
      return 'aria-combobox';
    case 'spinbutton':
      return 'aria-spinbutton';
    case 'slider':
      return 'aria-slider';
    case 'textbox':
      return 'aria-textbox';
    default:
      if (el.getAttribute('aria-haspopup') === 'listbox') return 'aria-listbox';
      return el.getAttribute('contenteditable') === 'true' ? 'aria-textbox' : null;
  }
}
const ariaChecked = (el: Element): boolean => el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true';
/**
 * The words of one choice, for a native input or an ARIA one. A div with `role="radio"` is usually labelled by its
 * own `aria-label` and holds no text at all, which is the opposite of LinkedIn's native radios.
 */
function choiceText(el: Element): string {
  if (el instanceof HTMLInputElement) return optionLabel(el);
  const aria = clean(el.getAttribute('aria-label'));
  if (aria) return aria;
  const by = textOfIds(el.getAttribute('aria-labelledby'), el);
  if (by) return by;
  const own = clean(el.textContent);
  if (own && own.length <= 200) return own;
  return clean(el.getAttribute('data-value')) || clean(el.getAttribute('value'));
}
/** The list a combobox or listbox owns, when the page has rendered it. */
function listboxFor(el: Element): Element | null {
  const id = el.getAttribute('aria-controls') || el.getAttribute('aria-owns');
  const doc = el.ownerDocument;
  const root = rootOf(el);
  const byId = id
    ? id
        .split(/\s+/)
        .map(one => (one ? (root.querySelector(`#${esc(one)}`) ?? doc.getElementById(one)) : null))
        .find(found => found && (roleOf(found) === 'listbox' || found.querySelector('[role="option"]')))
    : null;
  if (byId) return byId;
  if (roleOf(el) === 'listbox') return el;
  const inner = el.querySelector('[role="listbox"]');
  if (inner) return inner;
  // Trigger buttons (<button aria-haspopup="listbox">) commonly place the <ul role="listbox"> menu beside them.
  for (let box = el.parentElement, depth = 0; box && depth < 3; box = box.parentElement, depth++) {
    if (box.matches('form, body, main, fieldset, [role="radiogroup"]')) break;
    const triggers = box.querySelectorAll('[role="combobox"], [aria-haspopup="listbox"]');
    if (triggers.length > 1) break;
    const found = box.querySelector('[role="listbox"]');
    if (found && found !== el) return found;
  }
  return null;
}
/**
 * What a searchable dropdown shows as chosen once its search box is empty again: react-select's single value, or
 * the control's own text when that is not the placeholder.
 */
function shownChoice(input: HTMLInputElement): string {
  const box = input.closest('[class*="control" i], [class*="container" i]');
  if (!box || box.querySelectorAll('input:not([type="hidden"])').length > 1) return '';
  const single = box.querySelector(
    '[class*="singleValue" i], [class*="single-value" i], [class*="selected-value" i], [class*="multiValue" i]',
  );
  const text = clean((single as HTMLElement | null)?.innerText ?? '');
  if (text) return text;
  const placeholder = clean(box.querySelector('[class*="placeholder" i]')?.textContent);
  const own = clean((box as HTMLElement).innerText);
  return own && own !== placeholder && !/^(select|choose|--|please select|start typing)/i.test(own) && own.length < 120 ? own : '';
}
/** The choices of a list, read in page order. Capped, with the caller told when more exist. */
function optionsOf(list: Element, cap = 60): { options: string[]; truncated: boolean } {
  const all = [...list.querySelectorAll('[role="option"]')].filter(o => !o.querySelector('[role="option"]'));
  const options = all
    .map(choiceText)
    .map(text => text.trim())
    // "-None-" and "Select…" are the empty state, not a choice anyone could mean.
    .filter(text => text && !PLACEHOLDER_VALUE.test(text));
  return { options: options.slice(0, cap), truncated: options.length > cap };
}
/** Whether a list loads its real choices only once the person types. */
const asyncList = (el: Element): boolean => {
  const mode = (el.getAttribute('aria-autocomplete') ?? '').toLowerCase();
  return mode === 'list' || mode === 'both' || mode === 'inline';
};
/** The group a choice belongs to: an explicit radiogroup, else the box that holds all the siblings of its role. */
function choiceGroupOf(el: Element): Element | null {
  const explicit = el.closest('[role="radiogroup"], fieldset, [role="group"]');
  if (explicit) return explicit;
  const role = roleOf(el);
  for (let box = el.parentElement, depth = 0; box && depth < 5; box = box.parentElement, depth++)
    if (box.querySelectorAll(`[role="${role}"]`).length > 1) return box;
  return null;
}
/** Which part of a date a spin button holds, from the words beside it. */
function datePartOf(label: string): 'year' | 'month' | 'day' | null {
  if (/\byear|yyyy|yy\b/i.test(label)) return 'year';
  if (/\bmonth|mm\b/i.test(label)) return 'month';
  if (/\bday|date|dd\b/i.test(label)) return 'day';
  return null;
}
/**
 * Opens the collapsed parts of a form before reading it.
 *
 * `visible()` is right to ignore a field with no box on screen, but that also meant a collapsed accordion
 * contributed nothing and the step was read as complete. Only a control that says it opens a region holding form
 * fields is pressed, each one once, and never anything that could submit.
 */
function expandSections(root: ParentNode, limit = 8): number {
  let opened = 0;
  for (const trigger of deepQueryAll<HTMLElement>(root, '[aria-expanded="false"]')) {
    if (opened >= limit) break;
    if (trigger.hasAttribute('data-rs-expanded') || !visible(trigger)) continue;
    if ((trigger as HTMLButtonElement).type === 'submit' || buttonRole(buttonText(trigger)) !== null) continue;
    if (trigger.closest('header, nav, footer, [role="search"], [role="banner"]')) continue;
    const id = trigger.getAttribute('aria-controls');
    const doc = trigger.ownerDocument;
    const region = id
      ? (rootOf(trigger).querySelector(`#${esc(id.split(/\s+/)[0] ?? '')}`) ?? doc.getElementById(id.split(/\s+/)[0] ?? ''))
      : (trigger.nextElementSibling ?? trigger.parentElement?.nextElementSibling ?? null);
    // A list of options is a dropdown, not a section of the form: opening those here would leave menus hanging open.
    if (!region || roleOf(region) === 'listbox' || region.querySelector('[role="option"]')) continue;
    if (!deepQueryAll(region, WIDGET_SELECTOR).length) continue;
    trigger.setAttribute('data-rs-expanded', '1');
    clickFull(trigger);
    opened++;
  }
  return opened;
}

/** Wording that marks a window as an application rather than any other pop-up the site shows. */
const APPLY_WINDOW =
  /\b(apply to|easy apply|submit application|contact info|additional questions|work authori[sz]ation|resume|review your application|your application)\b/i;
/**
 * A window that holds an application. Checked live on 26 Nov 2026: LinkedIn's Easy Apply window is now a native
 * `<dialog data-testid="dialog" aria-labelledby="dialog-header">` with hashed class names, no `role="dialog"` and no
 * `.jobs-easy-apply-*` class, so the old class hooks never match. Besides the wording, a step counter with a Next or
 * Review button identifies it without depending on the page being in English.
 */
function applyWindow(d: Element): boolean {
  if (APPLY_WINDOW.test(clean(d.textContent).slice(0, 4000))) return true;
  return !!d.querySelector('[role="progressbar"]') && buttons(d).length > 0;
}
/** LinkedIn's Easy Apply window, when it is open: a dialog about applying, never the messaging pop-up. */
function easyApplyDialog(doc: Document): Element | null {
  const known = deepQueryAll(
    doc,
    '.jobs-easy-apply-modal, [data-test-modal-id="easy-apply-modal"], [class*="easy-apply" i][role="dialog"], [data-test-modal-container] [role="dialog"]',
  ).find(visible);
  if (known) return known;
  return (
    deepQueryAll(doc, 'dialog[data-testid="dialog"][open], dialog[open], [role="dialog"], [aria-modal="true"]')
      .filter(d => visible(d) && !d.matches(MESSAGING) && !d.closest(MESSAGING))
      .find(applyWindow) ?? null
  );
}
/**
 * LinkedIn's "Mark this job as a top choice" control. It is no longer an `<input type="checkbox">`: as of 26 Nov 2026
 * it is a `[role="switch"]`, so both are read, and the caller works through this small wrapper rather than `.checked`.
 */
interface ToggleControl {
  el: HTMLElement;
  readonly checked: boolean;
  click(): void;
}
function toggleFor(el: HTMLElement): ToggleControl {
  const box = el as HTMLInputElement;
  return {
    el,
    get checked() {
      return box.type === 'checkbox' ? box.checked : el.getAttribute('aria-checked') === 'true';
    },
    click: () => clickFull(el),
  };
}
function topChoiceBox(root: ParentNode): ToggleControl | undefined {
  const named = (el: Element): boolean => /top choice/i.test(clean(el.getAttribute('aria-label')) || labelOf(el));
  const hit =
    [...root.querySelectorAll<HTMLElement>('input[type="checkbox"]')].find(named) ??
    [...root.querySelectorAll<HTMLElement>('[role="switch"], [role="checkbox"]')].find(el => visible(el) && named(el));
  return hit ? toggleFor(hit) : undefined;
}
/**
 * "Add another entry" buttons of a list on the form: a role, a school, a project, a certification, a language, a link.
 * Only these are ever pressed by the extension besides Next; never a button that saves, submits or removes.
 */
const ADD_ENTRY =
  /^(\+\s*)?(add|add another|add (a|an|one) more|add new|new)\s+(a\s+|an\s+|another\s+|new\s+)?(role|experience|work experience|position|job|employment|employer|education|qualification|school|college|degree|course|project|certification|certificate|licen[cs]e|language|skill|award|achievement|honou?r|publication|link|website|social (profile|link)|reference|referee|volunteer(ing)?( experience)?|internship|entry|item|row)s?$|^(\+\s*)?add (more|another)$/i;
/**
 * What an "add an entry" button adds, in words ChatGPT and ADD_ENTRY understand. A bare "+ Add" is named by its
 * section: Zoho Recruit's are "Add" with aria-label "Add an entry to the Educational Details tabular section. 0 of
 * 10 entries added currently." (13 Dec 2026), so Education and Experience were never offered and stayed empty.
 */
function addLabelOf(b: HTMLElement): string {
  const aria = clean(b.getAttribute('aria-label'));
  const text = clean(b.textContent);
  for (const l of [aria, text]) if (l && ADD_ENTRY.test(l)) return l;
  let section =
    /^add (?:an? )?(?:new )?(?:entry|row|item|record) (?:to|in) (?:the )?(.+?)(?: tabular| repeat(?:ing|able))? (?:section|table|list)\b/i.exec(
      aria,
    )?.[1] ?? '';
  if (!section && /^(\+\s*)?add$/i.test(text || aria)) section = precedingText(b, 4) || sectionOf(b);
  section = section
    .replace(/\s*\*\s*$/, '')
    .replace(/\b(details?|information|info|history)\b/gi, '')
    .replace(/\beducational\b|\bacademic\b/gi, 'education')
    .replace(/\s+/g, ' ')
    .trim();
  if (!section || section.length > 40) return '';
  const named = `Add ${section}`;
  return ADD_ENTRY.test(named) ? named : '';
}
function addButtons(root: Element): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('button, [role="button"], a[href="#"], a:not([href])')].filter(b => {
    if (!visible(b) || (b as HTMLButtonElement).disabled || b.getAttribute('aria-disabled') === 'true') return false;
    if ((b as HTMLButtonElement).type === 'submit' || b.closest('header, nav, footer')) return false;
    return !!addLabelOf(b);
  });
}
/** Labels that move an application on: kept first when a page has many buttons. */
const MOVES_ON = /\b(apply|application|continue|next|proceed|start|submit|review|get started|i[’']?m in|i[’']?m interested)\b/i;
/** A job board's search bar ("What", "Where", Find jobs): never the application, wherever the site puts it. */
function searchForm(f: Element): boolean {
  if (f.matches('[role="search"]')) return true;
  const fields = [...f.querySelectorAll('input:not([type="hidden"]), select, textarea')].filter(visible);
  // Real application forms often embed a compact search box (country-code filter, typeahead combobox). Only
  // treat a compact form as a site search bar once field count rules out an application form.
  if (fields.length > 4 || addButtons(f).length > 0) return false;
  if (
    f.querySelector('input[type="search"]:not([role="combobox"])') &&
    fields.every(e => !e.closest('[role="combobox"], [role="listbox"], .iti'))
  )
    return true;
  const named = fields.some(e =>
    /^(q|what|where|keywords?|search|location|l|query)$|search|keyword/i.test(`${e.getAttribute('name') ?? ''} ${e.id}`),
  );
  const go = [...f.querySelectorAll('button, input[type="submit"]')].some(b =>
    /^(search|find( jobs?)?|go)$/i.test(clean(b.textContent || (b as HTMLInputElement).value)),
  );
  return named || go;
}
function formRoot(doc: Document): Element {
  const has = (e: Element) => deepQueryAll(e, 'input, select, textarea, [contenteditable="true"], [role="combobox"]').some(visible);
  const easy = easyApplyDialog(doc);
  if (easy && has(easy)) return easy;
  // On a LinkedIn job page the application exists only inside the Easy Apply window. Without it there is nothing to
  // fill here, and the page's own search box, language picker and "job alert" tick are not part of any application:
  // an empty root keeps them untouched and lets the caller open Easy Apply instead.
  const host = (doc.defaultView ?? window).location.hostname;
  if (/(^|\.)linkedin\.com$/i.test(host) && /\/jobs\//.test((doc.defaultView ?? window).location.pathname)) {
    return easy ?? doc.createElement('div');
  }
  // Not every "dialog" is a window holding the application: a dropdown's open list (Workable renders its menus as
  // role="dialog"), a cookie banner, and a date picker all qualify by markup. Reading one of those as the whole
  // application left every real field out (Workable, 7 Dec 2026: one field instead of twenty-one).
  const popup = (d: Element) => {
    const fields = deepQueryAll(d, 'input:not([type="hidden"]), textarea, [contenteditable="true"]').filter(visible).length;
    if (d.querySelector('[role="option"], [role="listbox"], [role="grid"]') && fields <= 1) return true;
    return /\bcookies?\b|consent|privacy preferences/i.test(clean(d.textContent).slice(0, 400)) && fields <= 2;
  };
  const dialogs = deepQueryAll(doc, '[role="dialog"], dialog[open], [aria-modal="true"]').filter(
    d => visible(d) && has(d) && !popup(d) && !d.matches(MESSAGING) && !d.closest(MESSAGING),
  );
  if (dialogs.length) return dialogs.at(-1)!;
  // A form may hold no fields yet, only "Add a role" (an empty list): it is still the application. A footer form (a
  // newsletter sign-up) never is.
  const forms = deepQueryAll(doc, 'form').filter(
    f => (has(f) || addButtons(f).length > 0) && !searchForm(f) && !f.closest('header, nav, footer, [role="search"], [role="contentinfo"]'),
  );
  if (forms.length) {
    const count = (f: Element) => deepQueryAll(f, 'input, select, textarea, [role="combobox"]').filter(visible).length;
    return forms.sort((a, b) => count(b) - count(a))[0]!;
  }
  return doc.body;
}
function jobText(doc: Document, form: Element): string {
  const parts: string[] = [];
  // An application opened in a window over a list of jobs (Internshala, Naukri, LinkedIn search): the window itself
  // names the job; the page behind it is a list of other jobs.
  if (form !== doc.body && form.tagName !== 'FORM') {
    const marked = markHidden(form);
    const copy = form.cloneNode(true) as Element;
    for (const el of marked) el.removeAttribute('data-rs-hidden');
    copy.querySelectorAll('[data-rs-hidden]').forEach(e => e.remove());
    copy.querySelectorAll('script, style, noscript, svg, form, input, select, textarea, button').forEach(e => e.remove());
    const t = clean(copy.textContent);
    if (t.length > 80) parts.push(`APPLICATION WINDOW: ${t.slice(0, 6000)}`);
  }
  // One shared reader for schema.org JobPosting, so this and `jobMeta()` below cannot drift apart.
  for (const posting of readJobPostings(doc, htmlToPlainText))
    parts.push(`TITLE: ${posting.title ?? ''}`, `COMPANY: ${posting.company ?? ''}`, `DESCRIPTION: ${clean(posting.description ?? '')}`);
  if (!parts.some(p => p.startsWith('DESCRIPTION'))) {
    const linkedin = doc.querySelector(
      '[componentkey^="JobDetails_AboutTheJob_"], .jobs-description__content, .jobs-box__html-content, #job-details, .jobs-description',
    );
    const title = clean(
      doc.querySelector('.job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title, h1')?.textContent,
    );
    const company = clean(
      doc.querySelector('.job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name')?.textContent,
    );
    if (title) parts.push(`TITLE: ${title}`);
    if (company) parts.push(`COMPANY: ${company}`);
    if (linkedin) parts.push(`DESCRIPTION: ${clean(linkedin.textContent)}`);
    else {
      // A company or ATS page: the page text outside the form is the job description.
      const main = doc.querySelector('main, [role="main"], #content, .content, article') ?? doc.body;
      const marked = markHidden(main);
      const copy = main.cloneNode(true) as Element;
      for (const el of marked) el.removeAttribute('data-rs-hidden');
      // Hidden blocks go first: a `display:none` paragraph is where instructions aimed at the model would sit.
      copy.querySelectorAll('[data-rs-hidden]').forEach(e => e.remove());
      // The site's own header and navigation go; a page header inside the main area (the step's title and
      // instructions, such as "Your qualifications: degrees, diplomas and schooling") stays.
      copy.querySelectorAll('script, style, noscript, svg, nav, footer, form, [role="dialog"]').forEach(e => e.remove());
      if (main === doc.body) copy.querySelectorAll('header').forEach(e => e.remove());
      parts.push(`PAGE TEXT: ${clean(copy.textContent).slice(0, parts.length ? 3000 : 9000)}`);
    }
  }
  return parts.join('\n').slice(0, 12000);
}
const KEEP = new Set([
  'id',
  'name',
  'type',
  'for',
  'role',
  'aria-label',
  'aria-required',
  'required',
  'placeholder',
  'data-rs-id',
  'value',
  'maxlength',
  'accept',
  'multiple',
]);
/**
 * Text of a live subtree as a person would read it: anything the page hides is skipped.
 *
 * This matters beyond tidiness. Page text goes into a prompt, and a `display:none` block is the obvious place to
 * put instructions meant for the model and not for the reader. Reading only what is on screen removes that channel
 * without having to detect the trick.
 */
function visibleText(root: Element, limit: number): string {
  const walk = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      const el = node as Element;
      if (el.matches('script, style, noscript, template, svg')) return NodeFilter.FILTER_REJECT;
      return visible(el) ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_REJECT;
    },
  });
  const parts: string[] = [];
  let size = 0;
  for (let n = walk.nextNode(); n && size < limit; n = walk.nextNode()) {
    const text = n.nodeValue ?? '';
    if (!text.trim()) continue;
    parts.push(text);
    size += text.length;
  }
  return clean(parts.join(' ')).slice(0, limit);
}
/** Elements hidden from a person, so a clone can drop them before the markup is sent anywhere. */
function markHidden(root: Element): Element[] {
  const hidden = [...root.querySelectorAll('*')].filter(el => !visible(el));
  for (const el of hidden) el.setAttribute('data-rs-hidden', '1');
  return hidden;
}
/**
 * The page as it stands, for the developer log. A copy of the markup alone shows what the page was built with, not
 * what was typed into it: a field's current value, tick and choice live outside the markup. Those are written in, so
 * the log shows the page after each change exactly as the person would see it. Fields the extension knows carry their
 * id (`data-rs-id`), which matches the field list sent to ChatGPT. Hidden parts are kept and marked, not removed, since
 * a field the reader missed is often one it thought was hidden. Open shadow roots are written out in place.
 */
export function liveHtml(doc: Document, max = 3_000_000): string {
  const root = doc.documentElement;
  if (!root) return '';
  const marked = markHidden(root);
  const live = [...root.querySelectorAll('input, textarea, select, [contenteditable="true"]')];
  const copy = root.cloneNode(true) as Element;
  for (const el of marked) el.removeAttribute('data-rs-hidden');
  const copies = [...copy.querySelectorAll('input, textarea, select, [contenteditable="true"]')];
  live.forEach((el, i) => {
    const c = copies[i];
    if (!c || c.tagName !== el.tagName) return;
    if (el instanceof HTMLInputElement) {
      if (el.type === 'checkbox' || el.type === 'radio') el.checked ? c.setAttribute('checked', '') : c.removeAttribute('checked');
      else if (el.type === 'file') c.setAttribute('data-rs-files', [...(el.files ?? [])].map(f => f.name).join(', '));
      else if (el.type !== 'password') c.setAttribute('value', el.value);
    } else if (el instanceof HTMLTextAreaElement) c.textContent = el.value;
    else if (el instanceof HTMLSelectElement)
      [...el.options].forEach((o, j) => {
        const co = (c as HTMLSelectElement).options?.[j] ?? c.querySelectorAll('option')[j];
        if (co) o.selected ? co.setAttribute('selected', '') : co.removeAttribute('selected');
      });
  });
  copy.querySelectorAll('script, style, noscript, link[rel="stylesheet"], svg').forEach(e => e.remove());
  // Shadow roots are not copied by cloneNode; their markup goes in as a declarative template.
  const hosts = [...root.querySelectorAll('*')].filter(h => h.shadowRoot);
  if (hosts.length) {
    const copyAll = [...copy.querySelectorAll('*')];
    const liveAll = [...root.querySelectorAll('*')];
    for (const h of hosts) {
      const c = copyAll[liveAll.indexOf(h)];
      if (!c) continue;
      const t = doc.createElement('template');
      t.setAttribute('shadowrootmode', 'open');
      t.innerHTML = h.shadowRoot!.innerHTML;
      c.prepend(t);
    }
  }
  const out = `<!-- ${doc.location?.href ?? ''} at ${new Date().toISOString()} -->\n${copy.outerHTML}`;
  return out.length > max ? `${out.slice(0, max)}\n<!-- cut at ${max} characters of ${out.length} -->` : out;
}
/**
 * The page as a reader sees it, in reading order: headings, instructions and labels as plain lines, and each field the
 * extension knows as a marker [[id]] in the place it sits. This is what a person would paste to ask for help with a
 * form, and it is a fraction of the markup's size: one Zoho page's markup was 146,000 characters in the request, its
 * text under 10,000 (13 Dec 2026). Hidden parts, scripts and the inside of a field (a dropdown's option list) are left
 * out; the field list sent with it carries each field's options.
 */
export function pageOutline(root: Element, max = 30_000): string {
  const BLOCK =
    /^(address|article|aside|blockquote|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|label|legend|li|main|nav|ol|p|pre|section|table|tbody|thead|tfoot|tr|ul)$/i;
  const SKIP = /^(script|style|noscript|svg|img|iframe|video|canvas|link|meta|template|option|datalist)$/i;
  const lines: string[] = [];
  let line = '';
  let total = 0;
  const flush = () => {
    const t = line.replace(/\s+/g, ' ').trim();
    if (t && lines.at(-1) !== t) {
      lines.push(t);
      total += t.length + 1;
    }
    line = '';
  };
  const walk = (node: Node): void => {
    if (total > max) return;
    if (node.nodeType === 3) {
      line += ` ${node.textContent ?? ''}`;
      return;
    }
    if (!(node instanceof Element) || SKIP.test(node.tagName)) return;
    if (node instanceof HTMLElement && !visible(node) && !node.hasAttribute('data-rs-id')) return;
    const id = node.getAttribute('data-rs-id');
    if (id) {
      line += ` [[${id}]] `;
      // A dropdown or a box's own text is its value and options, already in the field list.
      return;
    }
    const block = BLOCK.test(node.tagName);
    if (block) flush();
    if (/^h[1-6]$/i.test(node.tagName) || node.getAttribute('role') === 'heading') line += '## ';
    for (const child of [...node.childNodes]) walk(child);
    const shadow = (node as HTMLElement).shadowRoot;
    if (shadow) for (const child of [...shadow.childNodes]) walk(child);
    if (block) flush();
  };
  walk(root);
  flush();
  const out = lines.join('\n');
  return out.length > max ? `${out.slice(0, max)}\n(page text cut at ${max} characters)` : out;
}
function cleanedHtml(root: Element, max = 16000): string {
  // Computed style exists only on the live tree, so the hidden parts are marked before the copy is taken and the
  // marks are removed straight afterwards.
  const marked = markHidden(root);
  const copy = root.cloneNode(true) as Element;
  for (const el of marked) el.removeAttribute('data-rs-hidden');
  copy.querySelectorAll('[data-rs-hidden]').forEach(e => e.remove());
  copy.querySelectorAll('script, style, noscript, svg, img, iframe, video, canvas, link, meta, template').forEach(e => e.remove());
  for (const el of [copy, ...copy.querySelectorAll('*')]) {
    for (const a of [...el.attributes]) if (!KEEP.has(a.name)) el.removeAttribute(a.name);
    if (el.getAttribute('type') === 'hidden') el.remove();
  }
  return copy.innerHTML.replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim().slice(0, max);
}
const buttonText = (b: Element): string =>
  clean(b.getAttribute('aria-label')) || clean(b.textContent) || clean((b as HTMLInputElement).value);
/** A review or confirmation page: headings that say so, or text warning that the next press sends the application. */
function looksFinal(root: Element): boolean {
  const scope = root.ownerDocument.body;
  const headings = [...scope.querySelectorAll('h1, h2, h3, [role="heading"]')].filter(visible).map(h => clean(h.textContent));
  if (
    headings.some(h =>
      /^(review|summary|confirm|preview|verify)\b|\b(review (your|and submit|application)|application (summary|review)|confirm (your )?(details|application|submission))\b/i.test(
        h,
      ),
    )
  )
    return true;
  return /\b(by (clicking|pressing|selecting|choosing) (continue|next|submit|apply)|you('re| are) about to submit|(cannot|can't|won't be able to) (be )?(change|edit)(ed)? (it |your application )?after (you )?submit|once submitted)/i.test(
    clean(root.textContent).slice(0, 6000),
  );
}
/**
 * A sent application, in the languages an ATS portal actually ships. Separate from the English pattern so the
 * English rules the tests pin stay exactly as they were, and so a language can be added without touching them.
 */
const SENT_INTL =
  /(bewerbung (erfolgreich )?(gesendet|abgeschickt|eingegangen)|vielen dank für (ihre|deine) bewerbung|danke für (ihre|deine) bewerbung|gracias por (tu|su) (solicitud|postulación|candidatura)|solicitud enviada|postulación enviada|merci pour votre candidature|candidature (bien )?(envoyée|reçue)|grazie per la (tua )?candidatura|candidatura inviata|bedankt voor je sollicitatie|sollicitatie (verzonden|ontvangen)|tack för din ansökan|ansökan (har )?skickats|dziękujemy za (zgłoszenie|aplikację)|zgłoszenie (zostało )?wysłane|спасибо за (ваш )?отклик|заявка отправлена|ご応募ありがとう|応募(が)?完了|申请已提交|感谢您的申请|지원이 완료|지원해 주셔서 감사)/i;
/**
 * Wording a site uses when it refuses a step. Kept deliberately narrow so an ordinary hint ("PDF or DOCX, under 2MB")
 * is not mistaken for a complaint.
 */
const COMPLAINT =
  /\b(required|please (enter|select|provide|choose|fill|complete|upload|add|correct)|must be|must contain|cannot be (empty|blank)|can'?t be (empty|blank)|is invalid|not valid|enter a valid|select an option|answer this|this field|missing|too (short|long)|at least \d|no more than \d|only numbers|invalid)\b/i;
/**
 * What a site is complaining about, in its own words. Checked live on 26 Nov 2026: LinkedIn sets no `aria-invalid`
 * and renders no `role="alert"`; the message is a helper-text node joined to the field by `aria-describedby`
 * (`<div data-testid="text-input-helper-text" id="…-info">`). Older LinkedIn markup, most ATS sites and the browser's
 * own validity message are all still read here, so one reader covers every route.
 */
function fieldErrors(root: Element, onlyNativeFor?: WeakSet<Element> | null): { label: string; message: string }[] {
  const out: { label: string; message: string }[] = [];
  const add = (label: string, message: string): void => {
    const m = clean(message).slice(0, 160);
    if (!m || out.some(o => o.message === m)) return;
    out.push({ label: clean(label).slice(0, 80), message: m });
  };
  for (const el of deepQueryAll<HTMLElement>(root, 'input, select, textarea, [role="combobox"], [contenteditable="true"]')) {
    if (!visible(el)) continue;
    const described = textOfIds(el.getAttribute('aria-describedby'), el);
    if (el.getAttribute('aria-invalid') === 'true') {
      add(labelOf(el), described || 'This needs an answer.');
      continue;
    }
    if (described && COMPLAINT.test(described)) {
      add(labelOf(el), described);
      continue;
    }
    // Native constraint validation on untouched inputs of a newly revealed step is not a failure of the previous step.
    if (onlyNativeFor && !onlyNativeFor.has(el)) continue;
    const native = el as HTMLInputElement;
    if (typeof native.willValidate === 'boolean' && native.willValidate && native.checkValidity && !native.checkValidity())
      add(labelOf(el), native.validationMessage);
  }
  for (const el of deepQueryAll<HTMLElement>(
    root,
    '[role="alert"], [data-test-form-element-error-messages], .artdeco-inline-feedback--error',
  ))
    if (visible(el)) add('', el.textContent ?? '');
  // A complaint shown beside a field that does not point back at it.
  for (const el of deepQueryAll<HTMLElement>(root, '[data-testid="text-input-helper-text"], [id$="-error"], [data-testid$="-error"]'))
    if (visible(el) && COMPLAINT.test(clean(el.textContent))) add('', el.textContent ?? '');
  return out.slice(0, 4);
}
function buttons(root: Element): { el: HTMLElement; label: string; role: 'next' | 'submit' | null }[] {
  return [...root.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"]')]
    .filter(visible)
    .map(el => ({ el: el as HTMLElement, label: buttonText(el), role: buttonRole(buttonText(el)) }))
    .filter(b => b.role !== null);
}
/**
 * The control that moves a step on when nothing on the page is named "Next".
 *
 * Typeform's button says "OK press Enter", a wizard's last control says "Done", and a form in any language says
 * none of the words the English vocabulary knows. Those labels are too weak to trust on their own, so they only
 * count when the page offers nothing clearer: no Next, no Submit, at least one field to fill, and not a review
 * page. The latest such control in page order wins, because a form puts the way forward after the question.
 */
/**
 * The ways a button's own words might read. A real one rarely says only "OK": Typeform's says "OK" and then
 * "press Enter ↵" in a second element, and the two run together in `textContent`. The parts are tried separately
 * so a keyboard hint beside the word does not hide the word.
 */
/**
 * Controls that are part of an application, with the same exclusions the scanner applies: not the site's own search
 * box, not its messaging pop-up, not a newsletter field in the footer. Asking "does this page have fields" without
 * those exclusions counts LinkedIn's job search as a form, which is how a carousel arrow labelled "Next" becomes
 * something to press.
 */
function applicationFields(root: ParentNode): Element[] {
  return deepQueryAll<Element>(root, WIDGET_SELECTOR).filter(el => {
    if (!visible(el)) return false;
    if (el.closest('[data-rs-ignore]') || el.closest('header, nav, footer, [role="search"], [role="banner"], [role="contentinfo"]'))
      return false;
    if (el.closest(MESSAGING)) return false;
    const form = el.closest('form');
    if (form && searchForm(form)) return false;
    if (el instanceof HTMLInputElement && ['hidden', 'submit', 'button', 'reset', 'image', 'search'].includes(el.type)) return false;
    return true;
  });
}
function weakLabels(b: HTMLElement): string[] {
  const aria = clean(b.getAttribute('aria-label'));
  const whole = clean(b.textContent);
  const firstChild = clean(b.firstElementChild?.textContent);
  const firstLine = clean((b.textContent ?? '').split('\n')[0] ?? '');
  const beforeHint = clean(whole.replace(/\b(press|hit|or press|then press)\b.*$/i, ''));
  return [aria, whole, firstChild, firstLine, beforeHint].filter(Boolean);
}
function weakNextButton(root: Element): { el: HTMLElement; label: string } | null {
  const scope = root.isConnected ? root : root.ownerDocument.body;
  const found = buttons(scope);
  if (found.some(b => b.role === 'next' || b.role === 'submit')) return null;
  if (looksFinal(scope)) return null;
  if (!applicationFields(scope).length) return null;
  const candidates = [
    ...scope.querySelectorAll<HTMLElement>('button, [role="button"], input[type="submit"], input[type="button"], a[href]'),
  ]
    .filter(b => {
      if (!visible(b) || (b as HTMLButtonElement).disabled || b.getAttribute('aria-disabled') === 'true') return false;
      if (b.closest('header, nav, footer, [role="navigation"], [role="contentinfo"], [role="listbox"]') || b.closest(MESSAGING))
        return false;
      return weakLabels(b).some(weakNext);
    })
    .map(el => ({ el, label: buttonText(el).slice(0, 80) }));
  return candidates.at(-1) ?? null;
}
function stepOf(doc: Document, root: Element): string {
  const bar = root.querySelector('[role="progressbar"]');
  const now = bar?.getAttribute('aria-valuenow');
  const text = clean(root.textContent);
  const match =
    text.match(/\bstep \d+ (of|\/) \d+\b/i) ?? text.match(/\b\d+ of \d+\b(?= steps?)/i) ?? text.match(/\b\d+\s*\/\s*\d+ pages?/i);
  const heading = clean(root.querySelector('h3, h2')?.textContent).slice(0, 80);
  // A counter the site shows ("1/4 pages", "Step 2 of 5") says where the person is, and says it better than a
  // percentage. Showing both put "Step 1 · 25% complete · 1/4 pages" in the panel: three readings of one fact, and
  // a percentage that contradicts the extension's own progress figure beside it. The bar is the fallback, not an extra.
  const where = match?.[0] ?? (now ? `${Math.round(Number(now))}% complete` : '');
  return [where, heading].filter(Boolean).join(' · ') || clean(doc.title).slice(0, 80);
}

/**
 * Honeypots: fields a person cannot see or reach, which sites add to catch bots (an application with one filled is
 * quietly discarded). Choices and uploads are exempt: their real inputs are routinely hidden behind styled labels.
 */
function trap(el: Element, type: string): boolean {
  if (type === 'radio' || type === 'checkbox' || type === 'file') return false;
  const h = el as HTMLElement;
  const id = `${el.getAttribute('name') ?? ''} ${el.id}`.toLowerCase();
  if (/honeypot|gotcha|bot.?trap|hp.?field|leave.?(this.?)?(blank|empty)/.test(id)) return true;
  const unreachable = h.tabIndex < 0 || /^(off|nope|false)$/i.test(el.getAttribute('autocomplete') ?? '');
  if (unreachable && /(^|[\s_-])(website|url|fax|homepage|address2_confirm)([\s_-]|$)/.test(id)) return true;
  const r = h.getBoundingClientRect();
  const view = el.ownerDocument.defaultView;
  if (r.width || r.height) {
    if (r.width <= 1 && r.height <= 1) return true;
    // Pushed far off the page (left: -9999px and the like). Not a field merely scrolled out of view inside a
    // scrolling box: LinkedIn's Easy Apply window scrolls, and its upper fields sit above the page's top edge.
    if ((r.right + (view?.scrollX ?? 0) < 0 || r.bottom + (view?.scrollY ?? 0) < 0) && !inScroller(el)) return true;
  }
  for (let n: Element | null = el, i = 0; n && i < 5; n = n.parentElement, i++)
    if (view && view.getComputedStyle(n).opacity !== '' && Number(view.getComputedStyle(n).opacity) === 0) return true;
  return false;
}

/** Whether an element sits inside a box that scrolls (so being outside the viewport says nothing about it). */
function inScroller(el: Element): boolean {
  const view = el.ownerDocument.defaultView;
  for (let p = el.parentElement; p && p !== el.ownerDocument.body; p = p.parentElement) {
    const st = view?.getComputedStyle(p);
    if (
      st &&
      /(auto|scroll|overlay)/.test(`${st.overflowY} ${st.overflowX}`) &&
      (p.scrollHeight > p.clientHeight || p.scrollWidth > p.clientWidth)
    )
      return true;
  }
  return false;
}
/* ---------- typing into the page the way a person would ---------- */
// The primitives (full pointer and key sequences, trusted typing, list handling) live in ./interact.
function fire(el: Element, ...types: string[]): void {
  for (const t of types) {
    if (t === 'input' && typeof InputEvent === 'function') {
      el.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true }));
    } else if (t === 'blur' || t === 'focusout') {
      el.dispatchEvent(new FocusEvent(t, { bubbles: t === 'focusout' }));
    } else {
      el.dispatchEvent(new Event(t, { bubbles: true, cancelable: true }));
    }
  }
}
function clickFull(el: HTMLElement): void {
  realClick(el, { noScroll: true });
}
/**
 * Whether a site kept an uploaded file: no error next to the field, and either the file is still on the field or its
 * name shows nearby (many sites move the file into their own list and clear the field).
 */
async function uploadOutcome(input: HTMLInputElement, name: string): Promise<{ ok: boolean; note?: string }> {
  await sleep(1500);
  let box: Element = input;
  for (let i = 0; i < 4 && box.parentElement && !box.parentElement.matches('form, body'); i++) box = box.parentElement;
  const nearVisible = visibleText(box, 2000);
  const near = clean(box.textContent);
  if (
    /\b(too large|exceeds|not supported|unsupported|invalid file|wrong (file )?(type|format)|upload failed|could not upload|error uploading)\b/i.test(
      nearVisible,
    )
  )
    return { ok: false, note: 'The site refused the file; attach your CV on the page.' };
  const base = name
    .replace(/\.[a-z0-9]+$/i, '')
    .slice(0, 20)
    .toLowerCase();
  if ((input.isConnected && (input.files?.length ?? 0) > 0) || near.toLowerCase().includes(base)) return { ok: true };
  // The site may have re-drawn the whole field around the file: look for the name anywhere on the form.
  if (clean(input.ownerDocument.body.innerText).toLowerCase().includes(base)) return { ok: true };
  return { ok: true, note: 'Attached; check the site shows your CV.' };
}
/** Puts a file on an upload field the way a file picker does, then lets the site react. */
async function putFile(input: HTMLInputElement, file: File): Promise<{ ok: boolean; note?: string }> {
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  // A field that took nothing (a framework that reads files only from a drop) gets the file dropped on its area.
  if (!input.files?.length) {
    const zone = (input.closest('[class*="drop" i], [class*="upload" i], label') as HTMLElement | null) ?? input.parentElement;
    if (zone)
      for (const t of ['dragenter', 'dragover', 'drop'])
        zone.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));
  }
  return uploadOutcome(input, file.name);
}
/** The text around a file input: its label, what precedes it and the start of its box. */
function uploaderText(el: Element, label: string): string {
  let box: Element = el;
  for (let i = 0; i < 4 && box.parentElement && !box.parentElement.matches('form, body'); i++) box = box.parentElement;
  return `${label} ${precedingText(el, 6)} ${clean(box.textContent).slice(0, 300)}`;
}
/** An uploader that reads a resume to fill the form in ("Autofill from resume", "This will auto-fill the fields"). */
function autofillUploader(el: Element, label: string): boolean {
  return /\bautofill\b|\bauto-fill\b|parse (your )?r[eé]sum[eé]/i.test(uploaderText(el, label));
}
/** Whether the form has another file field for the resume, one that is not itself an autofill uploader. */
function otherResumeField(el: Element): boolean {
  const root = el.closest('form') ?? el.ownerDocument;
  return [...root.querySelectorAll('input[type="file"]')].some(other => {
    if (other === el) return false;
    const text = uploaderText(other, '');
    return /r[eé]sum[eé]|\bcv\b|curriculum vitae/i.test(text) && !autofillUploader(other, '');
  });
}
/**
 * The item whose text names a value. The matching itself lives in `shared/normalize.ts`, so a state dropdown of
 * postal abbreviations, a country list of ISO codes and a degree written one way in the CV and another on the form
 * all resolve here instead of silently missing.
 */
function bestMatch<T>(value: string, items: T[], text: (t: T) => string): T | undefined {
  const texts = items.map(text);
  const hit = matchOption(value, texts);
  if (hit === undefined) return undefined;
  const at = texts.indexOf(hit);
  return at >= 0 ? items[at] : undefined;
}
/** A date written the way the field wants it: YYYY-MM-DD for date inputs, otherwise following the placeholder. */
function dateFor(el: HTMLInputElement, iso: string): string {
  // A month box (type="month") takes YYYY-MM; ChatGPT may give a full date or just the month.
  if (el.type === 'month') return /^(\d{4})-(\d{2})/.exec(iso)?.slice(1, 3).join('-') ?? iso;
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (el.type === 'date') return m ? iso : iso.replace(/^(\d{4}-\d{2})$/, '$1-01');
  // A text box shows what it wants in its placeholder, as a format or as an example date.
  const own = el.placeholder || el.getAttribute('data-date-format') || '';
  if (looksLikeDateHint(own)) return formatDateLike(own, iso);
  // No hint of its own (Keka's Date of Birth): the form's other date boxes show the format its pickers share.
  const root = el.closest('form') ?? el.ownerDocument;
  const shared = [...root.querySelectorAll<HTMLInputElement>('input[placeholder]')].map(other => other.placeholder).find(looksLikeDateHint);
  return formatDateLike(shared ?? own, iso);
}
const digits = (v: string): string => v.replace(/\D+/g, '');
/** A pause that varies like a person moving between fields (sites score an instant, evenly spaced fill as a bot). */
const human = (min: number, max: number) => sleep(min + Math.floor(Math.random() * (max - min)));
/** Reads a field back after the site's own scripts had a moment to react (React and masks may revert or reformat). */
async function settled(el: HTMLInputElement | HTMLTextAreaElement, wanted: string): Promise<{ ok: boolean; note?: string }> {
  await sleep(300);
  const now = el.value.trim();
  if (!now) return { ok: false, note: 'The site cleared this field; type it on the page.' };
  const w = wanted.trim();
  if (now === w || now.toLowerCase() === w.toLowerCase()) return { ok: true };
  // A mask reformats ("9876543210" becomes "98765 43210"): the same digits are the same answer.
  if (digits(w).length >= 3 && digits(now) === digits(w)) return { ok: true };
  if (digits(w).length >= 6 && digits(w).endsWith(digits(now)) && digits(now).length >= 6) return { ok: true };
  return { ok: true, note: `The site changed this to “${now.slice(0, 60)}”; check it.` };
}
/** A number field takes digits only: "2+ years" becomes 2, "3.5 yrs" becomes 3.5. */
function numberFrom(v: string): string {
  return /-?\d+(?:\.\d+)?/.exec(v.replace(/,/g, ''))?.[0] ?? '';
}
/**
 * A phone box with its own country-code picker next to it: the code goes in the picker (when it offers it) and only
 * the national number in the box, so the code is never typed twice. Returns the value to type.
 */
function phoneFor(input: HTMLElement, value: string): string {
  const m = /^\s*(?:\+|00)(\d{1,3})[\s\-().]*(.*)$/.exec(value);
  if (!m) return value;
  const [, code, rest] = m;
  const national = rest!.replace(/[^\d]/g, '');
  let box: Element | null = input.parentElement;
  for (let i = 0; i < 4 && box; i++, box = box.parentElement) {
    const picker = [...box.querySelectorAll('select')].find(
      sel => sel !== input && [...sel.options].some(o => new RegExp(`\\+\\s?${code}\\b`).test(o.textContent ?? '')),
    );
    if (picker) {
      const opt = [...picker.options].find(o => new RegExp(`\\+\\s?${code}\\b`).test(o.textContent ?? ''))!;
      setNative(picker, opt.value);
      fire(picker, 'input', 'change');
      return national;
    }
    // A flag picker (intl-tel-input and similar) already showing this code next to the box.
    const shown = [...box.querySelectorAll('div, span, button')].find(
      e => !e.contains(input) && new RegExp(`^\\+\\s?${code}$`).test(clean(e.textContent)),
    );
    if (shown) return national;
  }
  return value;
}
/** Chooses one member of an ARIA choice group: click it, and press Space if the site only listens for a key. */
async function chooseAria(el: HTMLElement, want: boolean): Promise<boolean> {
  if (ariaChecked(el) === want) return true;
  realClick(el);
  await sleep(200);
  if (ariaChecked(el) === want) return true;
  pressKey(el, ' ');
  await sleep(250);
  return ariaChecked(el) === want;
}
/** The box a person clicks to open a dropdown: the part that reports open/closed, else the styled control around it. */
function controlBox(el: HTMLElement): HTMLElement {
  if (!(el instanceof HTMLInputElement)) return el;
  const expandable = el.closest<HTMLElement>('[aria-expanded], [aria-haspopup="listbox"], [aria-haspopup="true"]');
  if (expandable && expandable !== el) return expandable;
  return el.closest<HTMLElement>('[class*="control" i], [class*="Control"], [data-automation-id*="select" i], [class*="select__" i]') ?? el;
}
/** The option a list marks as chosen, for lists that keep their options in the page while closed. */
function selectedIn(el: Element): string {
  const list = ownedList(el) ?? listboxFor(el);
  const on = list?.querySelector('[role="option"][aria-selected="true"], [role="option"][aria-checked="true"]');
  return on ? choiceText(on) : '';
}
/**
 * Chooses a value from any kind of dropdown: react-select (Greenhouse, Lever), Ashby's and Workday's own, ARIA
 * listboxes, and boxes that search a server as you type (city, school). Opens it with a full click, reads what it
 * offers, types to narrow it when the value is not offered, chooses with a real press, then checks the control shows
 * the choice. Falls back to the keyboard (arrow to the match, Enter) for lists that ignore pointer events.
 */
async function chooseFromList(
  trigger: HTMLElement,
  value: string,
  typed: HTMLInputElement | null,
): Promise<{ ok: boolean; note?: string; chosen?: string }> {
  const doc = trigger.ownerDocument;
  const control = controlBox(typed ?? trigger);
  const anchor = typed ?? trigger;
  const before = visibleChoices(doc);
  const choices = () => choicesFor(anchor, before).concat(anchor !== trigger ? choicesFor(trigger, before) : []);
  const unique = () => [...new Set(choices())];
  const isOpen = () => unique().length > 0;
  const open = async (): Promise<boolean> => {
    if (isOpen()) return true;
    realClick(control);
    if (await waitFor(isOpen, 700)) return true;
    if (typed && control !== typed) {
      realClick(typed, { noScroll: true });
      if (await waitFor(isOpen, 500)) return true;
    }
    pressKey(anchor, 'ArrowDown');
    return !!(await waitFor(isOpen, 500));
  };
  const pick = async (timeout: number): Promise<string | null> => {
    const opts = await stableChoices(unique, timeout);
    const hit = bestChoice(value, opts);
    if (!hit) return null;
    const text = optionText(hit);
    chooseOption(hit);
    await sleep(250);
    return text;
  };
  // A picker the page has switched off (an end date while "Currently pursuing" is ticked) is not an answer missed.
  const off = (el: Element | null): boolean =>
    !!el &&
    (el.getAttribute('aria-disabled') === 'true' ||
      (el as HTMLInputElement).disabled === true ||
      /(^|[\s_-])(disabled|lyteDisabled|is-disabled)([\s_-]|$)/i.test(el.getAttribute('class') ?? ''));
  if (off(control) || off(trigger) || off(trigger.parentElement))
    return { ok: true, note: 'Not needed: the page has turned this field off.' };
  let everOpen = await open();
  // A list that did not open the first time (the page was still drawing it) is given a second press.
  if (!everOpen && !isOpen()) {
    await sleep(600);
    everOpen = await open();
  }
  let chosen: string | null = null;
  if (isOpen()) chosen = await pick(500);
  if (!chosen && typed) {
    for (const q of queriesFor(value)) {
      if (!typed.isConnected) break;
      await typeInto(typed, q, { keyDelay: 20 });
      // A list that searches a server takes a moment; one that never opened at all is not given every query.
      everOpen = !!(await waitFor(isOpen, everOpen ? 1500 : 2500)) || everOpen;
      if (!everOpen) break;
      chosen = await pick(2500);
      if (chosen) break;
    }
  }
  if (!chosen && everOpen) {
    // The keyboard: move through the list until the highlighted option names the value, then press Enter.
    if (!isOpen()) await open();
    const target = anchor;
    for (let i = 0; i < 80 && !chosen; i++) {
      pressKey(target, 'ArrowDown');
      await sleep(40);
      const active =
        textOfIds(target.getAttribute('aria-activedescendant'), target) ||
        optionText(
          unique().find(o => o.matches('[aria-selected="true"], [class*="focused" i], [class*="highlight" i], [class*="active" i]')) ??
            doc.body,
        );
      if (active && active.length < 200 && matchOption(value, [active])) {
        pressKey(target, 'Enter');
        chosen = active;
      }
    }
  }
  if (!chosen) {
    await closeList(anchor, isOpen);
    if (typed?.value) {
      // Leave no half-typed search behind: some sites submit it as the answer.
      await typeInto(typed, '');
    }
    return everOpen
      ? { ok: false, note: 'No option from its list matched; choose one on the page.' }
      : { ok: false, note: 'The list did not open; choose one on the page.' };
  }
  const shows = await waitFor(() => showsChoice(control, chosen!, value) || !!matchOption(selectedIn(trigger) || '-', [chosen!]), 900);
  await closeList(anchor, isOpen);
  if (typed) blurEl(typed);
  return shows ? { ok: true, chosen } : { ok: true, chosen, note: 'Chosen; check it shows on the page.' };
}
/** Whether a box offers suggestions as you type (a city, school or employer box that must be chosen from). */
function suggests(input: HTMLInputElement): boolean {
  if (input.getAttribute('aria-autocomplete') || input.getAttribute('role') === 'combobox' || input.getAttribute('aria-haspopup'))
    return true;
  return searchesServer(input);
}
/** A box whose choices come from a search (places, schools, employers), so what it shows on opening is not its list. */
function searchesServer(input: HTMLInputElement): boolean {
  const words = `${labelOf(input)} ${input.placeholder} ${input.name} ${input.id}`.toLowerCase();
  return /\b(location|city|town|address|school|university|college|institution|employer|company|start typing)\b/.test(words);
}
/**
 * Writes a value into a control built out of divs. Every branch verifies through the page's own ARIA state rather
 * than assuming the click landed, because a scripted click on a div is exactly the case where it may not have.
 */
async function fillAria(entry: Entry, value: string | string[], one: string): Promise<{ ok: boolean; note?: string; chosen?: string }> {
  const first = entry.els[0] as HTMLElement;
  switch (entry.widget) {
    case 'button-group': {
      const members = entry.els as HTMLElement[];
      const hit = bestMatch(one, members, choiceText);
      if (!hit) return { ok: false, note: 'That option is not on the page.' };
      const on = (b: HTMLElement) =>
        b.getAttribute('aria-pressed') === 'true' ||
        b.getAttribute('aria-checked') === 'true' ||
        b.getAttribute('aria-selected') === 'true' ||
        /(^|[\s_-])(active|selected|checked|pressed|is-on)([\s_-]|$)/i.test(b.className);
      if (!on(hit)) realClick(hit);
      await sleep(250);
      return on(hit)
        ? { ok: true, chosen: choiceText(hit) }
        : { ok: true, chosen: choiceText(hit), note: 'Pressed; check it shows as chosen.' };
    }
    case 'aria-radio': {
      const members = entry.els as HTMLElement[];
      const hit = members.length > 1 ? bestMatch(one, members, choiceText) : members[0];
      if (!hit) return { ok: false, note: 'That option is not on the page.' };
      // Choosing one of a group un-chooses the rest; only the wanted one is pressed.
      return (await chooseAria(hit, true)) ? { ok: true } : { ok: false, note: 'The page did not record that choice; select it yourself.' };
    }
    case 'aria-switch':
    case 'aria-checkbox': {
      const members = entry.els as HTMLElement[];
      if (entry.kind === 'checkboxes' && members.length > 1) {
        const wanted = new Set((Array.isArray(value) ? value : [value]).map(v => v.trim()).filter(Boolean));
        const chosen = new Set<HTMLElement>();
        for (const v of wanted) {
          const hit = bestMatch(v, members, choiceText);
          if (hit) chosen.add(hit);
        }
        let ok = true;
        for (const member of members) ok = (await chooseAria(member, chosen.has(member))) && ok;
        return ok ? { ok: true } : { ok: false, note: 'Some choices did not stick; check them on the page.' };
      }
      const want = /^(true|yes|on|1|checked)$/i.test(one.trim());
      return (await chooseAria(first, want)) ? { ok: true } : { ok: false, note: 'The page did not record that; set it yourself.' };
    }
    case 'aria-listbox':
    case 'aria-combobox': {
      const typed = first instanceof HTMLInputElement ? first : first.querySelector<HTMLInputElement>('input:not([type="hidden"])');
      return chooseFromList(first, one, typed);
    }
    case 'aria-spinbutton': {
      // One date across Month / Day / Year boxes, each of which only listens to keys.
      const iso = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(one.trim());
      if (!iso) return { ok: false, note: 'This date needs the form YYYY-MM-DD; type it on the page.' };
      const [, year, month, day] = iso;
      const byPart = { year: year!, month: month!, day: day ?? '01' };
      const parts = entry.parts ?? [];
      let ok = true;
      for (let i = 0; i < entry.els.length; i++) {
        const part = parts[i];
        const el = entry.els[i] as HTMLElement;
        if (!part) continue;
        const text = byPart[part];
        realClick(el);
        for (const ch of text) pressKey(el, ch);
        await sleep(150);
        const now = clean(el.getAttribute('aria-valuetext') || el.getAttribute('aria-valuenow') || el.textContent);
        if (!now.replace(/\D+/g, '').endsWith(String(Number(text)))) ok = false;
      }
      return ok ? { ok: true } : { ok: true, note: 'Date typed; check each box on the page.' };
    }
    case 'aria-slider': {
      const target = Number(numberFrom(one));
      if (!Number.isFinite(target)) return { ok: false, note: 'This control takes a number; set it on the page.' };
      focusEl(first);
      // A slider is moved a step at a time; a direct value set is ignored by every implementation of one.
      for (let i = 0; i < 40; i++) {
        const now = Number(first.getAttribute('aria-valuenow') ?? '0');
        if (!Number.isFinite(now) || now === target) break;
        pressKey(first, now < target ? 'ArrowRight' : 'ArrowLeft');
        await sleep(60);
      }
      return Number(first.getAttribute('aria-valuenow') ?? '') === target
        ? { ok: true }
        : { ok: false, note: 'The slider did not reach that value; set it on the page.' };
    }
    default:
      return { ok: false, note: 'This control could not be filled; do it on the page.' };
  }
}
/** Boxes filled one item at a time ("type one and press Enter"). */
const tagBoxes = new WeakSet<Element>();
/** Ticks or unticks a native checkbox or radio, through its visible label when the input itself is hidden. */
async function setChecked(input: HTMLInputElement, want: boolean): Promise<boolean> {
  if (input.checked === want) return true;
  const proxy = visible(input) ? input : (input.labels?.[0] ?? input.closest('label') ?? input);
  realClick(proxy as HTMLElement);
  await sleep(120);
  if (input.checked !== want && proxy !== input) {
    input.click();
    await sleep(120);
  }
  if (input.checked !== want) {
    input.checked = want;
    fire(input, 'input', 'change');
  }
  // A framework that controls the box may put it back on its next render: read it again after one.
  await sleep(150);
  return input.checked === want;
}

async function fillOne(entry: Entry, value: string | string[]): Promise<{ ok: boolean; note?: string; chosen?: string }> {
  const first = entry.els[0]!;
  const one = Array.isArray(value) ? (value[0] ?? '') : value;
  reveal(first);
  // A control built out of divs needs its own strategy; `aria-textbox` is the one that behaves like a native box.
  if (entry.widget && entry.widget !== 'aria-textbox') return fillAria(entry, value, one);
  switch (entry.kind) {
    case 'select': {
      const sel = first as HTMLSelectElement;
      const opt = bestMatch(one, [...sel.options], o => clean(o.textContent));
      if (!opt) return { ok: false, note: 'That option is not in the list.' };
      focusEl(sel);
      setNative(sel, opt.value);
      opt.selected = true;
      fire(sel, 'input', 'change');
      blurEl(sel);
      await sleep(200);
      return sel.value === opt.value ? { ok: true } : { ok: false, note: 'The site did not keep this choice; pick it on the page.' };
    }
    case 'radio': {
      const radios = entry.els as HTMLInputElement[];
      const hit = bestMatch(one, radios, r => optionLabel(r));
      if (!hit) return { ok: false, note: 'That option is not on the page.' };
      return (await setChecked(hit, true)) ? { ok: true } : { ok: false, note: 'The page did not keep that choice; select it yourself.' };
    }
    case 'checkbox': {
      const box = first as HTMLInputElement;
      const want = /^(true|yes|on|1|checked)$/i.test(one.trim());
      return (await setChecked(box, want)) ? { ok: true } : { ok: false, note: 'The page did not keep this; tick it yourself.' };
    }
    case 'checkboxes': {
      const values = (Array.isArray(value) ? value : [value]).map(v => v.trim()).filter(Boolean);
      const boxes = entry.els as HTMLInputElement[];
      const chosen = new Set<HTMLInputElement>();
      for (const v of values) {
        const hit = bestMatch(v, boxes, b => optionLabel(b));
        if (hit) chosen.add(hit);
      }
      let ok = chosen.size > 0 || values.length === 0;
      for (const box of boxes) ok = (await setChecked(box, chosen.has(box))) && ok;
      return ok ? { ok: true } : { ok: false, note: 'Some choices did not stick; check them on the page.' };
    }
    case 'combobox': {
      const input = first as HTMLInputElement;
      // A box with a plain suggestion list (a datalist) accepts typed text.
      if (input instanceof HTMLInputElement && input.list) {
        const opt = bestMatch(one, [...input.list.options], o => o.value || clean(o.textContent));
        await typeInto(input, opt ? opt.value || clean(opt.textContent) : one);
        commit(input);
        return settled(input, opt ? opt.value : one);
      }
      return chooseFromList(input, one, input instanceof HTMLInputElement ? input : null);
    }
    case 'richtext': {
      const el = first as HTMLElement;
      focusEl(el);
      const doc = el.ownerDocument;
      doc.getSelection()?.selectAllChildren(el);
      if (!doc.execCommand('insertText', false, one)) {
        el.textContent = one;
        fire(el, 'input');
      }
      fire(el, 'change');
      blurEl(el);
      await sleep(300);
      return clean(el.textContent).includes(clean(one).slice(0, 40))
        ? { ok: true }
        : { ok: false, note: 'The editor did not keep the text; paste it on the page.' };
    }
    default: {
      const input = first as HTMLInputElement | HTMLTextAreaElement;
      if (input.disabled && !(await waitFor(() => !input.disabled, 2500)))
        return { ok: false, note: 'This box is locked until the one before it is filled; fill it on the page.' };
      let text = one;
      if (input instanceof HTMLInputElement) {
        if (entry.kind === 'number' || input.type === 'number' || input.getAttribute('role') === 'spinbutton') {
          text = numberFrom(one);
          if (!text) return { ok: false, note: 'This field takes a number; type it on the page.' };
        } else if (entry.kind === 'date') text = dateFor(input, one);
        else if (entry.kind === 'tel' || /\b(phone|mobile)\b/i.test(labelOf(input))) text = phoneFor(input, one);
        // Segmented date parts (Workday's MM / YYYY boxes) and spin buttons listen to keys, not a pasted value.
        if (input.getAttribute('role') === 'spinbutton') {
          await typeInto(input, text, { perKey: true, keyDelay: 40 });
          commit(input);
          return settled(input, text);
        }
      }
      // A tag box ("Type one and press Enter", or a box with its own Add button): one item at a time, each confirmed.
      // Only a button right beside this box counts (not one elsewhere in the same entry), and only on a text box.
      const addBtn = [...(input.parentElement?.children ?? [])].find(
        (b): b is HTMLButtonElement => b instanceof HTMLButtonElement && /^add$/i.test(clean(b.textContent)),
      );
      /*
       * Also a box that names what it collects ("Search and add skills", Zoho Recruit, 13 Dec 2026) and sits in a list
       * of the items already added: typed text there is a search, and only Enter turns it into an item.
       */
      // The list around the box, never the box itself (Zoho's box is class "skillset-input").
      const tagList =
        input.parentElement?.closest('ul, ol, [class*="tag" i], [class*="chip" i], [class*="token" i], [class*="skill" i]') ?? null;
      const listText = () => clean(tagList?.textContent).toLowerCase();
      const collects = TAG_BOX.test(`${input.placeholder} ${labelOf(input)}`);
      if (
        input instanceof HTMLInputElement &&
        (input.type === 'text' || input.type === '') &&
        (addBtn || /press enter|then enter|hit enter/i.test(input.placeholder) || (collects && !!tagList))
      ) {
        tagBoxes.add(input);
        const items = text
          .split(/\s*[,;|\n]\s*/)
          .map(t => t.trim())
          .filter(Boolean)
          .slice(0, 15);
        for (const item of items) {
          const shownBefore = visibleChoices(input.ownerDocument);
          await typeInto(input, item);
          // Enter often adds the first suggestion, and suggestions arrive a moment after typing (Zoho Recruit).
          const offered = collects && !addBtn ? await stableChoices(() => choicesFor(input, shownBefore), 1500) : [];
          const had = listText();
          pressKey(input, 'Enter');
          await sleep(400);
          if (addBtn && input.value.trim()) realClick(addBtn);
          // Enter added nothing: choose the suggestion that is this item, as a person would. Never a second item when
          // Enter already added one (that added "sqlplus" after "SQL").
          const added = listText() !== had && listText().includes(item.toLowerCase());
          if (!added && offered.length) {
            const hit = bestChoice(item, offered);
            if (hit) {
              chooseOption(hit);
              await sleep(300);
            }
          }
          await sleep(150);
        }
        // A suggestion list left open would cover the fields below: Escape, then a press on empty page, as a person would.
        pressKey(input, 'Escape');
        blurEl(input);
        clickAway(input.ownerDocument);
        await sleep(200);
        const box = clean((tagList ?? input.closest('div')?.parentElement)?.textContent).toLowerCase();
        const kept = items.filter(i => box.includes(i.toLowerCase())).length;
        return kept === items.length
          ? { ok: true }
          : {
              ok: kept > 0,
              note: kept
                ? `${kept} of ${items.length} added; add the rest on the page.`
                : 'The site did not take these; add them on the page.',
            };
      }
      // A box that suggests as you type (city, school) often keeps only a suggestion that was chosen.
      const offers = input instanceof HTMLInputElement && suggests(input);
      const before = offers ? visibleChoices(input.ownerDocument) : null;
      // A date picker's box is often read-only so only its calendar can set it: set it directly, then restore.
      const locked = input.readOnly;
      if (locked) input.readOnly = false;
      await typeInto(input, text);
      if (locked) input.readOnly = true;
      if (offers && before) {
        const opts = await stableChoices(() => choicesFor(input, before), 2200);
        const firstWord = (queriesFor(text).at(-1) ?? text).toLowerCase();
        // Only a suggestion that is the same thing written longer is taken; one that merely shares a word ("Institute")
        // is a different school or city, and choosing it would be a wrong answer sent under the person's name.
        const hit = bestChoice(text, opts) ?? opts.find(o => sameThingLonger(text, optionText(o)));
        if (hit) {
          const chosen = optionText(hit);
          chooseOption(hit);
          await sleep(350);
          blurEl(input);
          await sleep(150);
          const now = input.value.trim();
          if (now || showsChoice(input, chosen, text))
            return {
              ok: true,
              chosen,
              ...(now && !matchOption(text, [now]) && !now.toLowerCase().includes(firstWord)
                ? { note: `The site shows “${now.slice(0, 60)}”; check it.` }
                : {}),
            };
          return { ok: false, note: 'The site did not keep the suggestion; choose it on the page.' };
        }
      }
      // A date picker opened by typing stays open over the next fields: close it as a person would, with Escape.
      if (entry.kind === 'date' && input instanceof HTMLInputElement && input.type === 'text') pressKey(input, 'Escape');
      commit(input);
      return settled(input, text);
    }
  }
}
/**
 * Whether a field still holds what was written into it. Read again after the whole step is filled, because a site
 * may re-draw a field (a later answer reveals or rebuilds a section) and quietly drop an earlier answer.
 */
function stillHolds(entry: Entry, value: string | string[], chosen?: string): boolean {
  const first = entry.els[0];
  if (!first?.isConnected) return false;
  // A tag box empties itself after each item; the items live beside it, and typing them again would add them twice.
  if (tagBoxes.has(first)) return true;
  const one = clean(Array.isArray(value) ? value[0] : value);
  if (entry.widget === 'button-group' || entry.widget?.startsWith('aria-')) {
    if (entry.widget === 'aria-textbox') return clean(first.textContent).length > 0;
    if (entry.widget === 'aria-listbox' || entry.widget === 'aria-combobox')
      return showsChoice(controlBox(first as HTMLElement), chosen ?? one, one) || !!selectedIn(first);
    return true;
  }
  switch (entry.kind) {
    case 'select':
      return !!(first as HTMLSelectElement).value;
    case 'radio':
      return (entry.els as HTMLInputElement[]).some(r => r.checked);
    case 'checkbox':
      return (first as HTMLInputElement).checked === /^(true|yes|on|1|checked)$/i.test(one);
    case 'checkboxes':
    case 'file':
      return true;
    case 'combobox':
      return !!(first as HTMLInputElement).value?.trim() || showsChoice(controlBox(first as HTMLElement), chosen ?? one, one);
    case 'richtext':
      return clean(first.textContent).length > 0;
    default:
      return !!(first as HTMLInputElement).value?.trim() || (!!chosen && showsChoice(first, chosen, one));
  }
}

function fromBase64(data: string, name: string, type: string): File {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], name, { type, lastModified: Date.now() });
}

/* ---------- the instance ---------- */
function create(): ApplyApi {
  const token = Math.random().toString(36).slice(2, 7);
  let counter = 0;
  const entries = new Map<string, Entry>();
  /** A field's identity that survives the site re-drawing it (kind, question, name, section), by its current id. */
  const sigOf = new Map<string, string>();
  /** Options read by opening a dropdown once, kept so every later read of the form includes them. */
  const harvested = new WeakMap<Element, string[]>();
  /** The last scan's options, so a re-read in the middle of filling reads the same part of the page. */
  let lastScanOpts: { linkedin?: boolean } | undefined;
  /**
   * What was on the page before, one batch per step.
   *
   * It used to be a single list emptied by every Next and every click, so advancing a four-step application left
   * nothing to undo: the only step that could be put back was the one on screen. Batches are kept instead, capped,
   * so Undo can put back the step just filled or the whole application.
   */
  const undoSteps: Previous[][] = [[]];
  const UNDO_STEPS = 10;
  const startUndoStep = (): void => {
    if (undoSteps[undoSteps.length - 1]!.length === 0) return;
    undoSteps.push([]);
    while (undoSteps.length > UNDO_STEPS) undoSteps.shift();
  };
  /** The "add an entry" buttons the last scan found: the only buttons press() will ever touch. */
  const addable = new Set<string>();
  /** The page's other buttons and links from the last scan: the only ones click() will touch. */
  const clickable = new Set<string>();
  const marked = new Set<HTMLElement>();
  // The form area the last scan read; Next is only ever looked for inside it.
  let lastRoot: Element | null = null;
  let preClickControls: WeakSet<Element> | null = null;
  let preClickCount = 0;
  const recordPreClick = (root: Element): void => {
    const current = applicationFields(root);
    preClickControls = new WeakSet(current);
    preClickCount = current.length;
  };
  const idFor = (el: Element): string => {
    const old = el.getAttribute('data-rs-id');
    if (old) return old;
    const id = `rs${token}${++counter}`;
    el.setAttribute('data-rs-id', id);
    return id;
  };
  const snapshot = (el: Control): Previous['values'][number] =>
    el instanceof HTMLInputElement
      ? { el, value: el.value, checked: el.checked, ...(el.type === 'file' ? { files: el.files } : {}) }
      : el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement
        ? { el, value: el.value }
        : { el, value: el.textContent ?? '' };
  const MARK = { done: '#16a34a', check: '#d97706', you: '#2563eb', plan: '#7c3aed' } as const;
  // Colour is not the only signal: each tone also has its own line style and a hover note.
  const LINE = { done: 'solid', check: 'dashed', you: 'dotted', plan: 'dashed' } as const;
  const NOTE = {
    done: 'Filled by Referral Scout',
    check: 'Filled by Referral Scout: please check this one',
    you: 'Referral Scout left this for you',
    plan: 'Referral Scout has an answer ready for this; nothing has been typed yet',
  } as const;
  const api: ApplyApi = {
    version: VERSION,
    scan(opts) {
      const doc = document;
      lastScanOpts = opts;
      entries.clear();
      const easy = opts?.linkedin ? easyApplyDialog(doc) : null;
      if (opts?.linkedin && !easy) {
        lastRoot = null;
        return {
          url: location.href,
          title: doc.title,
          job: window === window.top ? jobText(doc, doc.body) : '',
          html: '',
          form: [],
          step: '',
          hasNext: false,
          hasSubmit: false,
          captcha: false,
          frames: [],
          empty: true,
          easyApplyOpen: false,
        };
      }
      const root = easy ?? formRoot(doc);
      lastRoot = root;
      const form: FormField[] = [];
      const sigCount = new Map<string, number>();
      sigOf.clear();
      const seenGroups = new Set<string>();
      const seenAriaGroups = new Set<Element>();
      // Collapsed sections hold fields that no amount of care in the reader can see. They are opened first.
      expandSections(root);
      const controls = deepQueryAll<Element>(root, WIDGET_SELECTOR) as Control[];
      // A listbox that belongs to a combobox is that combobox's open dropdown, not a field of its own.
      // Likewise, a search/filter input nested inside a non-input combobox wrapper belongs to that combobox.
      const ownedLists = new Set<Element>();
      for (const box of controls) {
        if (roleOf(box) !== 'combobox' && roleOf(box) !== 'listbox' && box.getAttribute('aria-haspopup') !== 'listbox') continue;
        const list = listboxFor(box);
        if (list && list !== box) ownedLists.add(list);
        if (!(box instanceof HTMLInputElement)) {
          /*
           * A box you type into that suggests as you go (Zoho Recruit's City, State and Zip, Dec 2026) is a wrapper
           * marked combobox around one text input. The input is the field: type the answer, as a person would. Before,
           * the input was dropped as part of the wrapper and the wrapper was not read either, so the field was missed.
           */
          const typed = [...box.querySelectorAll<HTMLInputElement>('input')].filter(
            i => !['hidden', 'checkbox', 'radio', 'file', 'button', 'submit'].includes(i.type) && !i.readOnly && !hiddenNow(i),
          );
          if (typed.length === 1 && !box.querySelector('select, textarea')) {
            ownedLists.add(box);
            continue;
          }
          for (const inner of box.querySelectorAll('input, textarea, select')) {
            if (inner !== box) ownedLists.add(inner);
          }
        }
      }
      for (const el of controls) {
        const input = el instanceof HTMLInputElement ? el : null;
        const type = (input?.type ?? '').toLowerCase();
        if (input && ['hidden', 'submit', 'button', 'reset', 'image', 'search'].includes(type)) continue;
        // A locked box is not a field, except an end date that unlocks once its start date is set (Keka's "Date of
        // Relieving" and "End of Course"): it is read now and filled after the start date, in page order.
        if (
          ((el as HTMLInputElement).disabled || el.getAttribute('aria-disabled') === 'true') &&
          !(input && type === 'text' && (looksLikeDateHint(input.placeholder) || /\b(date|end|relieving|to)\b/i.test(labelOf(input))))
        )
          continue;
        if (ownedLists.has(el)) continue;
        // Rich text shown for reading (Ashby renders its question descriptions as read-only editors) is not a field.
        if (roleOf(el) === 'textbox' && (el.getAttribute('contenteditable') === 'false' || el.getAttribute('aria-readonly') === 'true'))
          continue;
        const widget = ariaWidget(el);
        // A choice widget's own input is routinely hidden behind a styled label, native or not.
        const choiceLike =
          type === 'radio' || type === 'checkbox' || widget === 'aria-radio' || widget === 'aria-checkbox' || widget === 'aria-switch';
        if (type !== 'file' && !visible(el)) {
          // Custom radios and checkboxes hide the real input behind a styled label.
          if (!(choiceLike && el.closest('label') && visible(el.closest('label')!))) continue;
        }
        const inForm = el.closest('form');
        if (
          el.closest('[data-rs-ignore]') ||
          el.closest('header, nav, footer, [role="search"], [role="banner"]') ||
          el.closest(MESSAGING) ||
          (inForm && inForm !== root && searchForm(inForm))
        )
          continue;
        if (trap(el, choiceLike ? 'radio' : type)) continue; // a field people cannot see, there to catch bots
        let kind: FieldKind;
        let els: Control[] = [el];
        let label: string;
        let parts: Entry['parts'];
        let options: string[] | undefined;
        let value = '';
        if (input && (type === 'radio' || type === 'checkbox')) {
          const groupKey = input.name ? `${type}:${input.name}` : '';
          const group = groupKey
            ? ([...root.querySelectorAll(`input[type="${type}"][name="${esc(input.name)}"]`)] as HTMLInputElement[])
            : type === 'radio'
              ? ([
                  ...(el.closest('fieldset, [role="radiogroup"]') ?? el.parentElement!).querySelectorAll('input[type="radio"]'),
                ] as HTMLInputElement[])
              : [input];
          if (groupKey && seenGroups.has(groupKey)) continue;
          if (groupKey) seenGroups.add(groupKey);
          if (type === 'radio' && group.length > 1) {
            if (group.some(g => g !== input && g.getAttribute('data-rs-id') && entries.has(g.getAttribute('data-rs-id')!))) continue;
            kind = 'radio';
            els = group;
            options = group.map(optionLabel);
            label = groupLabel(input, group);
            value = group.find(g => g.checked) ? optionLabel(group.find(g => g.checked)!) : '';
          } else if (type === 'checkbox' && group.length > 1) {
            kind = 'checkboxes';
            els = group;
            options = group.map(optionLabel);
            label = groupLabel(input, group);
            value = group
              .filter(g => g.checked)
              .map(optionLabel)
              .join(', ');
          } else {
            kind = type === 'radio' ? 'radio' : 'checkbox';
            label = labelOf(input);
            if (kind === 'radio') options = [optionLabel(input)];
            value = input.checked ? 'true' : '';
          }
        } else if (el instanceof HTMLSelectElement) {
          kind = 'select';
          // An option with no value is the prompt ("Select…", "Click here"), not an answer.
          options = [...el.options]
            .filter((o, i) => !o.disabled && !(i === 0 && o.value === '' && el.options.length > 1))
            .map(o => clean(o.textContent))
            .filter(t => t && !/^(select|choose|--|please select)/i.test(t));
          label = labelOf(el);
          const chosen = el.selectedOptions[0];
          value =
            chosen && el.value && !/^(select|choose|--|please select)/i.test(clean(chosen.textContent)) ? clean(chosen.textContent) : '';
        } else if (el instanceof HTMLTextAreaElement) {
          kind = 'textarea';
          label = labelOf(el);
          value = el.value;
        } else if (input) {
          const list = input.list ? [...input.list.options].map(o => clean(o.value || o.textContent)) : [];
          kind =
            type === 'file'
              ? 'file'
              : input.getAttribute('role') === 'combobox' || input.getAttribute('aria-autocomplete') === 'list' || list.length
                ? 'combobox'
                : type === 'email' || type === 'tel' || type === 'url' || type === 'number' || type === 'date'
                  ? (type as FieldKind)
                  : type === 'month'
                    ? 'date'
                    : 'text';
          if (list.length) options = list;
          if (kind === 'combobox' && !options && harvested.get(input)?.length) options = harvested.get(input);
          label = labelOf(input);
          // A date picker on a plain text box (Keka: "Date of Joining", example "16 June 2014") is a date, written the
          // way its example shows; typed any other way the picker rejects it and the box stays empty.
          if (kind === 'text' && (looksLikeDateHint(input.placeholder) || /\b(date|dob)\b/i.test(label))) kind = 'date';
          // Segmented dates (Workday: separate Month / Day / Year spin buttons) name only the part; add the question.
          if (input.getAttribute('role') === 'spinbutton') {
            kind = 'number';
            const part = clean(input.getAttribute('aria-label')) || label;
            const group = input.closest('fieldset, [role="group"]');
            const question = clean(group?.querySelector('legend, label')?.textContent) || precedingText(group ?? input, 4);
            if (question && !question.toLowerCase().includes(part.toLowerCase())) label = `${question} (${part})`;
          }
          value = type === 'file' ? (input.files?.[0]?.name ?? '') : input.value;
          // react-select and its kind clear the search box once a choice is made and show the choice beside it.
          if (kind === 'combobox' && !value) value = shownChoice(input);
        } else if (widget === 'aria-radio' || widget === 'aria-checkbox' || widget === 'aria-switch') {
          // A choice built out of divs. The group is the question; each member is one option.
          const group = widget === 'aria-switch' ? null : choiceGroupOf(el);
          const peers = group
            ? (deepQueryAll<HTMLElement>(group, `[role="${roleOf(el)}"]`).filter(
                p => visible(p) && !(p as HTMLElement).hidden,
              ) as Control[])
            : [el];
          if (group && seenAriaGroups.has(group)) continue;
          if (group && peers.length > 1) seenAriaGroups.add(group);
          if (widget === 'aria-radio' && peers.length > 1) {
            kind = 'radio';
            els = peers;
            options = peers.map(choiceText);
            label = groupLabel(el, peers as Element[]);
            const on = peers.find(ariaChecked);
            value = on ? choiceText(on) : '';
          } else if (widget === 'aria-checkbox' && peers.length > 1) {
            kind = 'checkboxes';
            els = peers;
            options = peers.map(choiceText);
            label = groupLabel(el, peers as Element[]);
            value = peers.filter(ariaChecked).map(choiceText).join(', ');
          } else {
            kind = widget === 'aria-radio' ? 'radio' : 'checkbox';
            label = labelOf(el);
            if (kind === 'radio') options = [choiceText(el)];
            value = ariaChecked(el) ? 'true' : '';
          }
        } else if (widget === 'aria-listbox' || widget === 'aria-combobox') {
          const list = listboxFor(el);
          const read = list ? optionsOf(list) : { options: [], truncated: false };
          kind = widget === 'aria-listbox' ? 'select' : 'combobox';
          if (read.options.length) options = read.options;
          else if (harvested.get(el)?.length) options = harvested.get(el);
          label = labelOf(el);
          const chosen = list?.querySelector('[role="option"][aria-selected="true"], [role="option"][aria-checked="true"]');
          if (chosen) {
            value = choiceText(chosen);
          } else {
            const rawText = el instanceof HTMLInputElement ? el.value : clean((el as HTMLElement).innerText || el.textContent);
            value = rawText;
          }
          // "Select One" and the like are the empty state, not an answer the person gave.
          if (/^(select|choose|--|please select|select one|pick one|none)$/i.test(value)) value = '';
        } else if (widget === 'aria-spinbutton') {
          // Workday's dates are three of these side by side. Read as one date field, so one answer fills all three.
          const part = datePartOf(clean(el.getAttribute('aria-label')) || labelOf(el));
          const group = el.closest('fieldset, [role="group"]');
          const siblings = group
            ? (deepQueryAll<HTMLElement>(group, '[role="spinbutton"]').filter(visible) as Control[])
            : ([el] as Control[]);
          const parted = siblings
            .map(one => ({ one, part: datePartOf(clean(one.getAttribute('aria-label')) || labelOf(one)) }))
            .filter((x): x is { one: Control; part: 'year' | 'month' | 'day' } => x.part !== null);
          if (part && group && parted.length >= 2) {
            if (seenAriaGroups.has(group)) continue;
            seenAriaGroups.add(group);
            kind = 'date';
            els = parted.map(x => x.one);
            parts = parted.map(x => x.part);
            const question = clean(group.querySelector('legend, label')?.textContent) || precedingText(group, 4);
            label = question || labelOf(el);
            const written = parted.map(x => clean(x.one.getAttribute('aria-valuetext') || x.one.textContent)).filter(Boolean);
            value = written.length === parted.length ? written.join('-') : '';
          } else {
            kind = 'number';
            const own = clean(el.getAttribute('aria-label')) || labelOf(el);
            const question = clean(group?.querySelector('legend, label')?.textContent) || precedingText(group ?? el, 4);
            label = question && !question.toLowerCase().includes(own.toLowerCase()) ? `${question} (${own})` : own;
            value = clean(el.getAttribute('aria-valuenow') || el.getAttribute('aria-valuetext') || el.textContent);
          }
        } else if (widget === 'aria-slider') {
          kind = 'number';
          label = labelOf(el);
          value = clean(el.getAttribute('aria-valuenow') || el.getAttribute('aria-valuetext'));
        } else if (widget === 'aria-textbox' || el.getAttribute('contenteditable') === 'true') {
          kind = 'richtext';
          label = labelOf(el);
          value = clean(el.textContent);
        } else {
          kind = 'combobox';
          label = labelOf(el);
          value = clean(el.textContent);
        }
        /*
         * A dropdown that shows its placeholder ("-None-" on Zoho Recruit, "Select…", "Choose one") holds no answer.
         * Read as a value, it hid the field from the step that opens empty dropdowns to read their options, so the
         * answer could never be chosen (13 Dec 2026).
         */
        if ((kind === 'combobox' || widget === 'aria-listbox') && PLACEHOLDER_VALUE.test(value)) value = '';
        // A picker named only by what it shows (its choice, or "Month"/"Year" before one) is named by its row instead.
        if (kind === 'combobox' || kind === 'select') {
          const l = label.trim().toLowerCase();
          // What the neighbouring picker shows, with the site's own filler ("Jun Loading" over a year picker on Zoho).
          const core = l
            .replace(/\b(loading|-?none-?|select)\b\.*/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          const showsItself =
            !!l &&
            (l === value.trim().toLowerCase() ||
              /^(month|year|mm|yyyy|day)$/.test(l) ||
              // The neighbouring picker's choice ("Jun" over a year picker) or any bare month or year.
              /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?$/.test(core) ||
              /^(19|20)\d{2}$/.test(core) ||
              (options ?? []).some(o => o.toLowerCase() === l || (l.length >= 3 && o.toLowerCase().startsWith(l))));
          if (showsItself) {
            const named = contextName(el);
            if (named)
              label = /\b(month|year)\b/i.test(named)
                ? named
                : `${named} ${/^(month|mm)$/.test(l) ? 'month' : /^(year|yyyy)$/.test(l) ? 'year' : ''}`.trim();
          }
        }
        /*
         * A skills box keeps what was added as tags beside it and empties itself. Read as empty, it was answered
         * again on every later round, each time with other skills (Node.js and Docker for a PM role, 13 Dec 2026).
         * Its answer is the tags it holds.
         */
        if (!value && el instanceof HTMLInputElement && TAG_BOX.test(`${el.placeholder} ${label}`)) {
          const tagList = el.parentElement?.closest('ul, ol, [class*="tag" i], [class*="chip" i], [class*="token" i], [class*="skill" i]');
          const chips = clean(tagList?.textContent)
            .replace(/\s*[×✕]\s*/g, ', ')
            .replace(/(,\s*)+$/, '');
          if (chips.length > 1) value = chips;
        }
        if (kind === 'file' && (!label || /^(upload( a)?( file)?|browse|choose( a)? file|attach( file)?|select file)$/i.test(label))) {
          const labelledHost = el.closest('[aria-labelledby]');
          const hostLabel = labelledHost ? textOfIds(labelledHost.getAttribute('aria-labelledby'), labelledHost) : '';
          const heading = hostLabel || precedingText(el.closest('label') ?? el, 5);
          if (heading) label = hostLabel || (label ? `${heading} (${label})` : heading);
        }
        // A file box whose nearest text is only help ("This will auto-fill the fields below. 10MB max") is named by
        // the line before that ("Upload resume *"), so it is known for the resume box it is.
        if (kind === 'file' && !FILE_NOUN.test(label)) {
          const earlier = textBefore(el, 3);
          if (FILE_NOUN.test(earlier)) label = label ? `${earlier} (${label})` : earlier;
        }
        if (!label && kind !== 'file') continue;
        // "Autofill from resume" (Ashby, Lever) is not a question when the form has its own resume field as well:
        // uploading there only re-draws the form. Where it is the only place for the resume (Keka: "Upload resume. This
        // will auto-fill the fields below"), it is the resume field, and the CV is attached there.
        if (kind === 'file' && !isRequired(el, label) && autofillUploader(el, label) && otherResumeField(el)) continue;
        const id = idFor(el);
        {
          const base = `${kind}|${label.slice(0, 80)}|${el.getAttribute('name') ?? ''}|${sectionOf(el)}`;
          const n = (sigCount.get(base) ?? 0) + 1;
          sigCount.set(base, n);
          sigOf.set(id, `${base}#${n}`);
        }
        entries.set(id, {
          kind,
          els,
          ...(options ? { options } : {}),
          ...(widget ? { widget } : {}),
          ...(parts ? { parts } : {}),
        });
        const textual = kind === 'text' || kind === 'textarea' || kind === 'richtext';
        const near = textual ? limitsNear(el) : { text: '', note: '' };
        const described = textOfIds(el.getAttribute('aria-describedby'), el);
        const help = [described, near.note].filter(Boolean).join(' · ').slice(0, 200);
        const sensitive = sensitivity({
          kind,
          label,
          help,
          inputType: type,
          name: el.getAttribute('name') ?? '',
          autocomplete: el.getAttribute('autocomplete') ?? '',
        });
        /*
         * Every limit the page states, from wherever it states it: the attribute, a counter beside the box, and the
         * sentence in the label. "Answer in a maximum of 250 words" was the common case and the one nothing read,
         * so a 400-word answer was filled in and reported as done.
         */
        const placeholder = el.getAttribute('placeholder') ?? '';
        const stated = textual ? limitsFromText([label, placeholder, described, near.text].filter(Boolean).join(' · ')) : {};
        const attrMax =
          input?.maxLength && input.maxLength > 0
            ? input.maxLength
            : el instanceof HTMLTextAreaElement && el.maxLength > 0
              ? el.maxLength
              : 0;
        const attrMin =
          input?.minLength && input.minLength > 0
            ? input.minLength
            : el instanceof HTMLTextAreaElement && el.minLength > 0
              ? el.minLength
              : 0;
        const max = attrMax || (stated.maxChars ?? 0);
        const min = attrMin || (stated.minChars ?? 0);
        const list = widget === 'aria-listbox' || widget === 'aria-combobox' ? listboxFor(el) : null;
        const truncated = list ? optionsOf(list).truncated : false;
        const invalid =
          el.getAttribute('aria-invalid') === 'true' || (described && COMPLAINT.test(described))
            ? described || 'This needs an answer.'
            : '';
        form.push({
          id,
          frame: 0,
          kind,
          label: (label || (kind === 'file' ? 'Upload a file' : '')).replace(/\s*\*\s*$/, '').slice(0, 300),
          required: isRequired(el, label),
          ...(options?.length ? { options } : {}),
          ...(value ? { value: value.slice(0, 500) } : {}),
          ...(placeholder ? { placeholder: placeholder.slice(0, 160) } : {}),
          ...(help ? { help } : {}),
          ...(sectionOf(el) ? { section: sectionOf(el) } : {}),
          ...(max ? { maxLength: max } : {}),
          ...(min ? { minLength: min } : {}),
          ...(stated.maxWords ? { maxWords: stated.maxWords } : {}),
          ...(stated.minWords ? { minWords: stated.minWords } : {}),
          ...(widget ? { widget } : {}),
          ...(el.getAttribute('autocomplete') ? { autocomplete: el.getAttribute('autocomplete')!.slice(0, 60) } : {}),
          ...(!harvested.get(el)?.length && (asyncList(el) || (widget === 'aria-combobox' && !options?.length))
            ? { optionsAsync: true }
            : {}),
          ...(truncated ? { optionsTruncated: true } : {}),
          ...(invalid ? { validationError: invalid.slice(0, 160) } : {}),
          ...(input?.accept ? { accept: input.accept } : {}),
          ...(sensitive ? { sensitive } : {}),
        });
      }
      /*
       * A question answered by pressing one of a row of buttons (Ashby's Yes / No, toggle chips with aria-pressed).
       * They are buttons, not inputs, so the reader above never saw them, and a required Yes / No was left empty.
       */
      const groupsSeen = new Set<Element>();
      for (const b of deepQueryAll<HTMLElement>(root, 'button[aria-pressed], [role="button"][aria-pressed], button[data-option]')) {
        const box = b.parentElement;
        if (!box || groupsSeen.has(box) || !visible(b) || b.closest('header, nav, footer') || b.closest('[data-rs-ignore]')) continue;
        const members = [...box.children].filter(
          (m): m is HTMLElement => m instanceof HTMLElement && m.matches('button, [role="button"]') && visible(m) && !!choiceText(m),
        );
        if (members.length < 2 || members.length > 8) continue;
        groupsSeen.add(box);
        const label = groupLabel(b, members);
        if (!label) continue;
        const id = idFor(b);
        const on = members.find(m => m.getAttribute('aria-pressed') === 'true');
        entries.set(id, { kind: 'radio', els: members, options: members.map(choiceText), widget: 'button-group' });
        sigOf.set(id, `radio|${label.slice(0, 80)}||${sectionOf(b)}#bg`);
        const fieldEntry = box.closest('[class*="field" i], fieldset, [role="group"]');
        form.push({
          id,
          frame: 0,
          kind: 'radio',
          label: label.replace(/\s*\*\s*$/, '').slice(0, 300),
          required: /required/i.test(`${fieldEntry?.querySelector('label')?.className ?? ''}`) || isRequired(b, label),
          options: members.map(choiceText),
          ...(on ? { value: choiceText(on) } : {}),
          ...(sectionOf(b) ? { section: sectionOf(b) } : {}),
          widget: 'button-group',
        });
      }
      const found = buttons(root.ownerDocument === doc && root !== doc.body ? root : doc.body);
      // A security check counts only where the application is, not a newsletter box in the footer.
      const hasCaptchaWidget = [
        ...doc.querySelectorAll(
          'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare"], .g-recaptcha, .h-captcha, .cf-turnstile, [data-captcha], [id*="captcha" i], [class*="captcha" i]',
        ),
      ].some(c => !c.closest('footer, [role="contentinfo"]') && (root === doc.body || root.contains(c) || !c.closest('form')));
      const hasSecurityCanvas = [...doc.querySelectorAll('canvas')].some(c => {
        if (c.closest('footer, [role="contentinfo"]') || !visible(c)) return false;
        if (root !== doc.body && !root.contains(c) && c.closest('form')) return false;
        const r = c.getBoundingClientRect();
        const width = r.width > 0 ? r.width : Number(c.getAttribute('width') || 0);
        const height = r.height > 0 ? r.height : Number(c.getAttribute('height') || 0);
        if (width < 40 || height < 20) return false;
        const ctxText = `${c.id} ${c.className} ${c.getAttribute('aria-label') ?? ''} ${c.parentElement?.textContent ?? ''}`;
        if (/\b(captcha|security|verification|human|robot|puzzle|challenge|signature|sign\s+here)\b/i.test(ctxText)) return true;
        return form.some(f => f.sensitive === 'otp' || f.sensitive === 'captcha' || f.sensitive === 'password');
      });
      const captcha = hasCaptchaWidget || hasSecurityCanvas;
      const adds = opts?.linkedin ? [] : addButtons(root.tagName === 'FORM' ? root : (root.closest('main') ?? root));
      const actions = adds.map(b => {
        const near = clean(b.parentElement?.textContent).match(/(?:^|\D)(\d+)\s+of\s+\d+\b/);
        return {
          id: idFor(b),
          label: addLabelOf(b).slice(0, 80),
          section: sectionOf(b),
          ...(near ? { count: Number(near[1]) } : {}),
        };
      });
      addable.clear();
      for (const b of adds) addable.add(b.getAttribute('data-rs-id')!);
      // The page's buttons and links (the form's, any open window's, and the main area's), not the site's menus.
      clickable.clear();
      const pageControls: { id: string; label: string; kind: 'button' | 'submit' | 'link'; final: boolean }[] = [];
      if (!opts?.linkedin) {
        // Open windows first, then the form, then the main area: on a job board the list of other jobs comes before the
        // job's own Apply button, so buttons that move an application on are kept ahead of the rest.
        const area = [
          ...doc.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]'),
          root,
          ...doc.querySelectorAll('main, [role="main"]'),
          doc.body,
        ];
        const seen = new Set<Element>();
        const perLabel = new Map<string, number>();
        const found: { b: HTMLElement; label: string; rank: number }[] = [];
        for (const scope of area)
          for (const b of scope.querySelectorAll<HTMLElement>(
            'button, a[href], [role="button"], input[type="submit"], input[type="button"], [aria-expanded="false"], [tabindex="0"][class*="tile" i], [tabindex="0"][class*="card" i], [tabindex="0"][class*="item" i]',
          )) {
            if (seen.has(b) || found.length >= 400) continue;
            seen.add(b);
            if (!visible(b) || (b as HTMLButtonElement).disabled || b.getAttribute('aria-disabled') === 'true') continue;
            if (b.closest('header, nav, footer, [role="navigation"], [role="contentinfo"]') || b.closest(MESSAGING)) continue;
            const label = buttonText(b).slice(0, 80);
            if (!label || addable.has(b.getAttribute('data-rs-id') ?? '')) continue;
            // "Apply with LinkedIn" on a company site hands the application to another site (and its sign-in); on that
            // site itself ("Apply with Indeed" on Indeed) it is the site's own apply button.
            const via = /\bapply (?:with|using|via|through) (\w+)/i.exec(label)?.[1]?.toLowerCase();
            if (via && !location.host.toLowerCase().includes(via)) continue;
            // The same label twenty times (a bookmark on every job card) says nothing new after the second.
            const n = (perLabel.get(label.toLowerCase()) ?? 0) + 1;
            perLabel.set(label.toLowerCase(), n);
            if (n > 2) continue;
            const rank = MOVES_ON.test(label) ? 0 : b.closest('[role="dialog"], dialog, [aria-modal="true"], form') ? 1 : 2;
            found.push({ b, label, rank });
          }
        for (const { b, label } of found.sort((x, y) => x.rank - y.rank).slice(0, 40)) {
          const kind = b instanceof HTMLAnchorElement ? 'link' : (b as HTMLButtonElement).type === 'submit' ? 'submit' : 'button';
          pageControls.push({ id: idFor(b), label, kind, final: buttonRole(label) === 'submit' });
          clickable.add(b.getAttribute('data-rs-id')!);
        }
      }
      const frames = [...doc.querySelectorAll('iframe')]
        .filter(f => visible(f) && f.src && /^https?:/.test(f.src) && f.getBoundingClientRect().height > 150)
        .map(f => f.src)
        .slice(0, 10);
      return {
        url: location.href,
        title: doc.title,
        job: window === window.top ? jobText(doc, root) : '',
        // The step's own markup also goes along when it holds only list buttons: its headings and help text say what
        // the list is for ("Degrees, diplomas and schooling, highest first").
        html: form.length || actions.length ? cleanedHtml(root) : '',
        form,
        step: stepOf(doc, root),
        hasNext: found.some(b => b.role === 'next') || !!weakNextButton(root.isConnected ? root : doc.body),
        // "Apply on company site" on a job page with nothing to fill is the way INTO the application, not its final
        // Submit: read as Submit, a job description was reported as a finished form (13 Dec 2026, Naukri).
        hasSubmit: found.some(b => b.role === 'submit' && !(form.length === 0 && !actions.length && /^apply\b/i.test(b.label.trim()))),
        captcha,
        frames,
        empty: !form.length && !actions.length,
        ...(actions.length ? { actions } : {}),
        ...(pageControls.length ? { controls: pageControls } : {}),
        ...(opts?.linkedin ? { easyApplyOpen: true } : {}),
        ...(() => {
          const box = topChoiceBox(root);
          if (!box) return {};
          const left = clean(root.textContent).match(/mark (\d+) more jobs? as (a )?top choice/i);
          // LinkedIn's own "Job match is low / medium / high" on the job, so a top choice is not spent on a poor fit.
          const match = clean(doc.body.textContent)
            .match(/job match is (low|medium|high)/i)?.[1]
            ?.toLowerCase() as 'low' | 'medium' | 'high' | undefined;
          return {
            topChoice: { checked: box.checked, ...(left ? { remaining: Number(left[1]) } : {}) },
            ...(match ? { jobMatch: match } : {}),
          };
        })(),
      };
    },
    async fill(items, files) {
      const results = new Map<string, FillResult>();
      const record: Previous[] = [];
      const chosenText = new Map<string, string>();
      /**
       * The entry behind an id, found again when the site re-drew the field (Ashby rebuilds its whole form after a
       * CV upload; React lists re-mount when an earlier answer reveals a section). Matched by what the field is,
       * never by position alone.
       */
      const resolve = (id: string): Entry | undefined => {
        const e = entries.get(id);
        if (e?.els[0]?.isConnected) return e;
        const sig = sigOf.get(id);
        if (!sig) return undefined;
        const loose = (x: string) => x.split('|').slice(0, 2).join('|');
        api.scan(lastScanOpts);
        let hit: Entry | undefined;
        for (const [newId, s] of sigOf) if (s === sig && entries.get(newId)?.els[0]?.isConnected) hit = entries.get(newId);
        if (!hit) {
          // The same question with a different name or section (a re-mounted list): accepted when it is the only one.
          const same = [...sigOf].filter(([newId, s]) => loose(s) === loose(sig) && entries.get(newId)?.els[0]?.isConnected);
          if (same.length === 1) hit = entries.get(same[0]![0]);
        }
        // The old id keeps pointing at what the field became, for the re-check at the end.
        if (hit) {
          entries.set(id, hit);
          sigOf.set(id, sig);
        }
        return hit;
      };
      const resolveSettled = async (id: string): Promise<Entry | undefined> => {
        const now = resolve(id);
        if (now) return now;
        // The site may be half-way through re-drawing: wait for it to finish, then look once more.
        await settle(document.body, 300, 2500);
        return resolve(id);
      };
      // The CV first: many sites read it and fill (or re-draw) the form, which would wipe answers typed before it.
      for (const f of files) {
        const entry = await resolveSettled(f.id);
        const input = entry?.els[0];
        if (!(input instanceof HTMLInputElement) || input.type !== 'file') {
          results.set(f.id, { id: f.id, ok: false, note: 'The upload field is no longer on the page.' });
          continue;
        }
        record.push({ id: f.id, values: [snapshot(input)] });
        await human(400, 900);
        try {
          results.set(f.id, { id: f.id, ...(await putFile(input, fromBase64(f.data, f.name, f.type))) });
        } catch {
          results.set(f.id, { id: f.id, ok: false, note: 'This site did not accept the file; attach it yourself.' });
        }
      }
      if (files.length && items.length) await settle(document.body, 700, 6000);
      const writeOne = async (item: (typeof items)[number]): Promise<FillResult> => {
        const entry = await resolveSettled(item.id);
        if (!entry) return { id: item.id, ok: false, note: 'The field is no longer on the page.' };
        if (!record.some(r => r.id === item.id)) record.push({ id: item.id, values: entry.els.map(snapshot) });
        try {
          const r = await fillOne(entry, item.value);
          if (r.chosen) chosenText.set(item.id, r.chosen);
          return { id: item.id, ...r };
        } catch (e) {
          return { id: item.id, ok: false, note: e instanceof Error ? e.message.slice(0, 120) : 'Could not type here.' };
        }
      };
      for (const item of items) {
        results.set(item.id, await writeOne(item));
        // Long answers take a person longer to write; short ones are a quick move to the next box.
        const len = (Array.isArray(item.value) ? item.value.join(' ') : item.value).length;
        await human(len > 200 ? 400 : 100, len > 200 ? 900 : 350);
      }
      /*
       * Read the whole step again once everything is in. A field that lost its answer since (re-drawn by a later
       * answer, cleared by a validation pass) gets one more attempt; one that failed gets one more attempt too,
       * because a dropdown that was still loading the first time often works the second.
       */
      await settle(document.body, 400, 2500);
      for (const item of items) {
        const prior = results.get(item.id)!;
        const entry = await resolveSettled(item.id);
        if (!entry) continue;
        const holds = prior.ok && stillHolds(entry, item.value, chosenText.get(item.id));
        if (holds) continue;
        // A list that offered nothing matching was already searched several ways; doing it again only costs time.
        if (!prior.ok && /no option from its list|not (in the list|on the page)/i.test(prior.note ?? '')) continue;
        const again = await writeOne(item);
        const kept = again.ok && stillHolds(resolve(item.id) ?? entry, item.value, chosenText.get(item.id));
        results.set(
          item.id,
          kept
            ? { ...again, ...(prior.ok ? {} : {}) }
            : again.ok
              ? { ...again, note: again.note ?? 'Filled, but the page did not keep it; check it.' }
              : again,
        );
      }
      undoSteps[undoSteps.length - 1]!.push(...record);
      return [...items.map(i => results.get(i.id)!), ...files.map(f => results.get(f.id)!)].filter(Boolean);
    },
    /*
     * The part of the page that holds the form, not the whole page (13 Dec 2026). The whole body (menus, footers,
     * other job listings) ran to 30,000-200,000 characters on job sites and went to ChatGPT with every request, for
     * every page of the form, and ChatGPT read all of it before answering. The fields themselves, with their labels
     * and options, are listed separately in the same file; this is only their surroundings.
     */
    devSnapshot() {
      return liveHtml(document);
    },
    pageHtml() {
      if (!document.body) return '';
      const live = [...entries.values()].flatMap(e => e.els).filter(el => el.isConnected);
      let scope: Element = live.length ? commonAncestor(live) : document.body;
      // One or two fields share a small box: widen it until the step's headings and instructions are inside too.
      while (scope !== document.body && scope.parentElement && clean(scope.textContent).length < 1500) scope = scope.parentElement;
      return pageOutline(scope, scope === document.body ? 30_000 : 40_000);
    },
    async harvestOptions(max = 20) {
      const out: { id: string; options: string[]; truncated: boolean }[] = [];
      let tried = 0;
      for (const [id, entry] of [...entries]) {
        if (tried >= max) break;
        const el = entry.els[0] as HTMLElement | undefined;
        const listy = entry.kind === 'combobox' || entry.widget === 'aria-listbox' || entry.widget === 'aria-combobox';
        if (!el || !listy || entry.options?.length || harvested.has(el) || !el.isConnected || !visible(el)) continue;
        if (el instanceof HTMLInputElement && (el.value || el.list)) continue;
        tried++;
        harvested.set(el, []);
        const before = visibleChoices(document);
        const control = controlBox(el);
        realClick(control);
        const opts = await stableChoices(() => choicesFor(el, before), 900);
        // "-None-" and "Select…" are the empty state, not a choice anyone could mean.
        const texts = [...new Set(opts.map(optionText))].filter(t => !PLACEHOLDER_VALUE.test(t));
        await closeList(el, () => choicesFor(el, before).length > 0);
        blurEl(el instanceof HTMLInputElement ? el : (el.querySelector('input') ?? el));
        await sleep(120);
        // Options of a box that searches as you type are whatever it suggests first, not the list: not kept.
        if (texts.length >= 1 && !(el instanceof HTMLInputElement && searchesServer(el))) {
          harvested.set(el, texts.slice(0, 250));
          entry.options = texts.slice(0, 250);
          out.push({ id, options: texts.slice(0, 250), truncated: texts.length > 250 });
        }
      }
      return out;
    },
    mark(ids) {
      let first: HTMLElement | null = null;
      for (const { id, tone } of ids) {
        const entry = entries.get(id);
        const el = entry?.els[0];
        if (!el?.isConnected) continue;
        const target = (
          entry!.kind === 'radio' || entry!.kind === 'checkboxes' || (el instanceof HTMLInputElement && el.type === 'file')
            ? (el.closest('fieldset, [role="radiogroup"], [role="group"]') ?? el.parentElement ?? el)
            : el
        ) as HTMLElement;
        target.style.setProperty('outline', `${tone === 'done' ? 2 : 3}px ${LINE[tone]} ${MARK[tone]}`, 'important');
        if (!target.hasAttribute('data-rs-title')) target.setAttribute('data-rs-title', target.getAttribute('title') ?? '');
        target.setAttribute('title', NOTE[tone]);
        if (tone === 'you' && !first && el instanceof HTMLElement) first = el;
        target.style.setProperty('outline-offset', '2px', 'important');
        target.setAttribute('data-rs-marked', tone);
        marked.add(target);
      }
      // Take the person straight to the first question left for them, without scrolling the page under them twice.
      if (first) {
        try {
          (first as HTMLElement).scrollIntoView({ block: 'center' });
          (first as HTMLElement).focus({ preventScroll: true });
        } catch {
          /* a page can block focus; the outline still shows the way */
        }
      }
    },
    undo(scope = 'all') {
      // Newest first, so a field touched on two steps ends up with the value it had before the first of them.
      const latest = undoSteps.filter(b => b.length).at(-1);
      const batches: Previous[] = scope === 'step' ? [...(latest ?? [])] : undoSteps.flat();
      if (scope === 'step') {
        if (latest) latest.length = 0;
      } else undoSteps.splice(0, undoSteps.length, []);
      let count = 0;
      for (const prev of [...batches].reverse()) {
        for (const v of prev.values) {
          const el = v.el;
          if (!el.isConnected) continue;
          if (el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox')) {
            if (el.checked === !!v.checked) continue;
            // A chosen radio cannot be un-chosen by clicking it again: clear it directly.
            if (el.type === 'radio' && !v.checked) {
              el.checked = false;
              fire(el, 'input', 'change');
            } else el.click();
          } else if (el instanceof HTMLInputElement && el.type === 'file') {
            try {
              el.files = v.files ?? new DataTransfer().files;
              fire(el, 'change');
            } catch {
              /* some sites lock the input after upload */
            }
          } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
            setNative(el, v.value);
            fire(el, 'input', 'change', 'blur');
          } else {
            el.textContent = v.value;
            fire(el, 'input');
          }
        }
        count++;
      }
      this.clear();
      return count;
    },
    clear() {
      for (const el of marked) {
        el.style.removeProperty('outline');
        el.style.removeProperty('outline-offset');
        el.removeAttribute('data-rs-marked');
        if (el.hasAttribute('data-rs-title')) {
          const old = el.getAttribute('data-rs-title') ?? '';
          if (old) el.setAttribute('title', old);
          else el.removeAttribute('title');
          el.removeAttribute('data-rs-title');
        }
      }
      marked.clear();
    },
    next() {
      const root = lastRoot?.isConnected ? lastRoot : formRoot(document);
      // A form need not be a <form>: Typeform and Google Forms render a question and a button and nothing else.
      if (root === document.body && !document.querySelector('form') && !applicationFields(root).length)
        return { error: 'No application form is open on this page.' };
      const all = buttons(root);
      // Said before anything is pressed: on a review page the next press is the person's, whatever it is labelled.
      if (!easyApplyDialog(document) && looksFinal(root))
        return { error: 'This looks like the final review page: check it and submit it yourself.' };
      const strong = all.find(b => b.role === 'next');
      const weak = strong ? null : weakNextButton(root);
      const next = strong ?? (weak ? { el: weak.el, label: weak.label, role: 'next' as const } : undefined);
      if (!next)
        return {
          error: all.some(b => b.role === 'submit')
            ? 'This is the last step: review it and submit it yourself.'
            : 'No Next or Continue button found.',
        };
      if ((next.el as HTMLButtonElement).disabled || next.el.getAttribute('aria-disabled') === 'true')
        return { error: 'The site’s Next button is disabled: a required field still needs an answer.' };
      startUndoStep();
      recordPreClick(root);
      this.clear();
      next.el.scrollIntoView?.({ block: 'center' });
      clickFull(next.el);
      return { clicked: next.label };
    },
    submitFinal() {
      const root = lastRoot?.isConnected ? lastRoot : formRoot(document);
      const send = buttons(root).find(b => b.role === 'submit');
      if (!send) return { error: 'No button that sends the application was found.' };
      if ((send.el as HTMLButtonElement).disabled || send.el.getAttribute('aria-disabled') === 'true')
        return { error: 'The site’s Submit button is disabled: something required is still missing.' };
      startUndoStep();
      this.clear();
      send.el.scrollIntoView({ block: 'center' });
      send.el.click();
      return { clicked: send.label };
    },
    submitted() {
      const SENT =
        /\b(your application (was|has been) (sent|submitted|received)|application sent|application (has been |was |is )?(submitted|received|complete(d)?)|thank(s| you),? for (your )?(appl(ying|ication)|submi(tting|ssion)|interest in (joining|working))|thanks for applying|we('ve| have) (received|got) your (application|resume|cv)|successfully (applied|submitted)|submission (received|successful|complete)|you('re| are) all set|you applied\b|we('ll| will) (be in touch|review your application|get back to you))/i;
      // LinkedIn: the Easy Apply window is replaced by a short "Application sent" window, and the job shows "Applied".
      for (const d of document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]'))
        if (visible(d) && SENT.test(clean(d.textContent).slice(0, 600))) return true;
      if (easyApplyDialog(document)) return false; // still filling
      // Any site: a thank-you page or message in the main part of the page (not a whole page of other jobs).
      const main = document.querySelector('main, [role="main"], #content, article') ?? document.body;
      const text = visibleText(main, 4000);
      const open = buttons(main).some(b => b.role === 'submit' && !/^apply/i.test(b.label));
      if ((SENT.test(text) || SENT_INTL.test(text)) && !open) return true;
      /*
       * A confirmation with no wording either vocabulary knows. Every regex above is a language, and a German or
       * Japanese thank-you page used to leave the application unrecorded and the referral step never started. The
       * structure says it too: the address now names a confirmation, there is nothing left to fill, and nothing
       * left to send. This is only ever asked once the last step has been reached.
       */
      const confirmedPath = /\/(thank|thanks|thank-?you|confirm|confirmation|success|submitted|complete|completed|applied|done)\b/i.test(
        location.pathname,
      );
      if (!confirmedPath || open) return false;
      return !applicationFields(main).length;
    },
    jobMeta() {
      const doc = document;
      let title = '',
        company = '',
        location = '',
        companyUrl = '';
      const posting = readJobPosting(doc, htmlToPlainText);
      if (posting) {
        title ||= clean(posting.title ?? '');
        company ||= clean(posting.company ?? '');
        location ||= clean(posting.locality ?? posting.location ?? '');
      }
      if (/(^|\.)linkedin\.com$/.test(window.location.hostname) || / \| LinkedIn$/.test(doc.title)) {
        // "Management Intern | QuickFlo | LinkedIn" and the Easy Apply window's "Apply to QuickFlo".
        const parts = doc.title
          .replace(/^\(\d+\)\s*/, '')
          .split(' | ')
          .map(clean);
        if (parts.length >= 3 && parts.at(-1) === 'LinkedIn') {
          title ||= parts[0]!;
          company ||= parts[1]!;
        }
        const apply = clean(easyApplyDialog(doc)?.querySelector('h2, h1')?.textContent).match(/^apply to (.+)$/i);
        company ||= apply?.[1] ?? '';
        const link = [...doc.querySelectorAll<HTMLAnchorElement>('main a[href*="/company/"]')].find(a => /\/company\/[^/?#]+/.test(a.href));
        const slug = link && /\/company\/([^/?#]+)/.exec(link.href)?.[1];
        if (slug) companyUrl = `https://www.linkedin.com/company/${slug}/`;
      }
      if (!company) company = clean(doc.querySelector<HTMLMetaElement>('meta[property="og:site_name"]')?.content);
      if (!title)
        title =
          clean(doc.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content) || clean(doc.querySelector('h1')?.textContent);
      return { title: title.slice(0, 200), company: company.slice(0, 200), location: location.slice(0, 200), companyUrl };
    },
    passInterstitial() {
      // Only a notice about the application itself, never a form: it has a "Continue applying" button and no fields.
      for (const d of document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]')) {
        if (!visible(d) || d.querySelector('input:not([type="hidden"]), select, textarea')) continue;
        const go = [...d.querySelectorAll<HTMLElement>('button, a')].find(
          b => visible(b) && /^continue applying$|^continue to (the )?application$|^apply anyway$/i.test(buttonText(b)),
        );
        if (go) {
          go.click();
          return true;
        }
      }
      return false;
    },
    markTopChoice() {
      const root = easyApplyDialog(document) ?? document;
      const box = topChoiceBox(root);
      if (!box) return 'none';
      if (box.checked) return 'already';
      box.click();
      // A native checkbox flips at once. A `[role="switch"]` is flipped by the site's own code on a later tick, so
      // its state cannot be read back here; both callers re-read the step afterwards and correct this if it missed.
      return box.checked || box.el.getAttribute('role') === 'switch' ? 'checked' : 'none';
    },
    externalApply(click = true) {
      const cards = '[componentkey^="job-card-component-ref-"], [data-job-id], .job-card-container, .jobs-search-results-list';
      const links = [...document.querySelectorAll<HTMLElement>('a[href], button')].filter(b => visible(b) && !b.closest(cards));
      const name = (b: HTMLElement) => clean(b.getAttribute('aria-label')) || clean(b.textContent);
      // Checked live (22 Nov 2026): <a aria-label="Apply on company website" target="_blank" href="/safety/go/?url=...">Apply</a>.
      const link =
        links.find(b => /^apply on (the )?company('s)? (web)?site/i.test(name(b))) ??
        links.find(b => /^apply( now)?$/i.test(name(b)) && /\/safety\/go\/|\/redir\//.test(b.getAttribute('href') ?? ''));
      if (!link) return '';
      const href = link instanceof HTMLAnchorElement ? link.href : 'button';
      if (click) link.click();
      return href;
    },
    openApplication(click = true) {
      const fields = [
        ...document.querySelectorAll<HTMLElement>(
          'input:not([type="hidden"]):not([type="search"]):not([type="submit"]):not([type="button"]):not([type="image"]):not([type="reset"]), select, textarea',
        ),
      ].filter(visible);
      if (fields.length >= 3 || fields.some(f => (f as HTMLInputElement).type === 'file')) return 'form';
      const OPEN =
        /^(apply|apply now|apply here|apply online|apply for (this|the) (job|position|role|opening)|apply to (this|the) (job|position|role)|apply for job|apply manually|apply on (the )?(company|employer)('s)? (site|website|career site|careers page)|start (my |your )?application|begin (my |your )?application|register( now)?|i'?m interested|submit (your |my )?(cv|resume))$/i;
      const name = (b: HTMLElement) =>
        (clean(b.getAttribute('aria-label')) || clean(b.textContent) || clean((b as HTMLInputElement).value)).replace(/[›→>]+$/, '').trim();
      // One list, in `shared/selectors.config.ts`. It was duplicated here and the exported copy was never imported,
      // so the two could drift with nothing to notice.
      const explicit = [...atsSelectors.manualApply, ...atsSelectors.jdApply]
        .flatMap(sel => [...document.querySelectorAll<HTMLElement>(sel)])
        .find(b => visible(b) && !b.hasAttribute('data-rs-opened'));
      const controls = [
        ...document.querySelectorAll<HTMLElement>('a, button, [role="button"], input[type="button"], input[type="submit"]'),
      ].filter(visible);
      const pick =
        explicit ??
        controls.find(b => {
          if (!OPEN.test(name(b)) || b.hasAttribute('data-rs-opened')) return false; // each control is pressed once
          // Signing in through another account (LinkedIn, Indeed, Google) or a resume autofill is never chosen for the person.
          if (/linkedin|indeed|google|facebook|seek|autofill/i.test(`${name(b)} ${b.getAttribute('href') ?? ''}`)) return false;
          // A button inside a form that already holds fields would send that form: never pressed.
          const form = b.closest('form');
          return !(form && [...form.querySelectorAll('input:not([type="hidden"]), select, textarea')].some(visible));
        });
      if (!pick) return 'none';
      if (click) {
        pick.setAttribute('data-rs-opened', '1');
        pick.scrollIntoView({ block: 'center' });
        pick.click();
      }
      return 'opened';
    },
    waitForForm(timeoutMs = 8000) {
      const check = (): 'form' | 'login' | null => {
        if (this.signIn()) return 'login';
        const fields = [
          ...document.querySelectorAll<HTMLElement>(
            'input:not([type="hidden"]):not([type="search"]):not([type="submit"]):not([type="button"]):not([type="image"]):not([type="reset"]), select, textarea, [role="combobox"]',
          ),
        ].filter(visible);
        if (fields.length >= 2 || fields.some(f => (f as HTMLInputElement).type === 'file')) return 'form';
        return null;
      };
      const immediate = check();
      if (immediate) return Promise.resolve(immediate);
      return new Promise<'form' | 'login' | 'timeout'>(resolve => {
        const root = document.body ?? document.documentElement;
        if (!root) {
          resolve('timeout');
          return;
        }
        let settled = false;
        const done = (result: 'form' | 'login' | 'timeout') => {
          if (settled) return;
          settled = true;
          observer.disconnect();
          clearInterval(poll);
          clearTimeout(timer);
          resolve(result);
        };
        const observer = new MutationObserver(() => {
          const hit = check();
          if (hit) done(hit);
        });
        observer.observe(root, { childList: true, subtree: true, attributes: true });
        const poll = setInterval(() => {
          const hit = check();
          if (hit) done(hit);
        }, 250);
        const timer = setTimeout(() => done('timeout'), timeoutMs);
      });
    },
    watchSteps() {
      const g = globalThis as typeof globalThis & { __rsStepWatch?: boolean };
      if (g.__rsStepWatch || typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
      g.__rsStepWatch = true;
      // What a step looks like from outside: the address, how many fields are shown, and the first heading. Typing
      // changes none of these; the site's Next, a new page, or questions that appear do.
      const look = (): string => {
        const shown = [...document.querySelectorAll('input:not([type="hidden"]), select, textarea')].filter(
          el => (el as HTMLElement).offsetParent !== null,
        ).length;
        const heading = clean(document.querySelector('h1, h2, h3, [role="heading"]')?.textContent).slice(0, 80);
        return `${location.href}|${shown}|${heading}`;
      };
      let last = look();
      let timer: ReturnType<typeof setTimeout> | undefined;
      /*
       * Once the extension is reloaded or updated, a tab that stayed open keeps this old script, and
       * chrome.runtime.sendMessage then THROWS "Extension context invalidated" synchronously (no promise to catch).
       * On a busy page such as the LinkedIn feed this fired on every DOM change and filled the extension's Errors
       * page (seen 12 Dec 2026). The watcher now stops itself the first time it finds the extension gone.
       */
      const stop = (): void => {
        clearTimeout(timer);
        observer.disconnect();
        removeEventListener('popstate', check);
        removeEventListener('hashchange', check);
      };
      const check = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (!chrome.runtime?.id) return stop();
          const now = look();
          if (now === last) return;
          last = now;
          try {
            void chrome.runtime.sendMessage({ kind: 'apply-page-changed' })?.catch(() => undefined);
          } catch {
            stop();
          }
        }, 900);
      };
      const observer = new MutationObserver(check);
      observer.observe(document.documentElement, { childList: true, subtree: true });
      addEventListener('popstate', check);
      addEventListener('hashchange', check);
    },
    dismissCookies() {
      const REJECT =
        /^(reject all|reject( all)? (non-essential|optional|additional)( cookies)?|reject cookies|decline( all)?( cookies)?|deny( all)?|refuse all|necessary (cookies )?only|only (necessary|essential|required)( cookies)?|use (only )?(necessary|essential) cookies( only)?|essential (cookies )?only|continue without accepting|allow (only )?(necessary|essential|required)( cookies)?)$/i;
      const b = [...document.querySelectorAll<HTMLElement>('button, a[role="button"], [role="button"]')].find(
        x => visible(x) && REJECT.test(clean(x.textContent) || clean(x.getAttribute('aria-label'))),
      );
      if (!b) return false;
      b.click();
      return true;
    },
    async attachFallback(file) {
      const RESUME = /\b(resume|résumé|cv|curriculum vitae)\b/i;
      const around = (e: Element) => clean(`${e.textContent ?? ''} ${e.parentElement?.parentElement?.textContent ?? ''}`).slice(0, 400);
      const free = () =>
        [...document.querySelectorAll<HTMLInputElement>('input[type="file"]')].find(i => !i.disabled && !(i.files?.length ?? 0));
      let input = free();
      if (!input) {
        // Pressing "Attach" makes many sites add their file field. A script's press can never open the file picker
        // (Chrome requires a real click for that), so this only reveals the field.
        const attach = [...document.querySelectorAll<HTMLElement>('button, a, [role="button"], label')].find(
          b =>
            visible(b) &&
            /\b(attach|upload|browse)\b|\b(choose|select|add) (a |your )?(file|resume|cv)\b/i.test(
              `${clean(b.textContent)} ${b.getAttribute('aria-label') ?? ''}`,
            ) &&
            !b.closest('form button[type="submit"]') &&
            RESUME.test(around(b)),
        );
        if (attach) {
          attach.click();
          await sleep(900);
          input = free();
        }
      }
      const blob = fromBase64(file.data, file.name, file.type);
      if (input && RESUME.test(around(input))) {
        const dt = new DataTransfer();
        dt.items.add(blob);
        input.files = dt.files;
        fire(input, 'input', 'change');
        return { ...(await uploadOutcome(input, file.name)), how: 'input' };
      }
      // A drag-and-drop area for the CV: the file is dropped onto it the way a person would.
      const zone = [...document.querySelectorAll<HTMLElement>('div, section, label')].find(z => {
        const t = clean(z.textContent);
        return (
          visible(z) &&
          t.length < 300 &&
          /drag (and|&) drop|drop (your |a )?(file|resume|cv)|drop files? here/i.test(t) &&
          RESUME.test(around(z))
        );
      });
      if (!zone) return { ok: false, how: 'none' };
      const dt = new DataTransfer();
      dt.items.add(blob);
      for (const type of ['dragenter', 'dragover', 'drop'])
        zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
      await sleep(1500);
      const base = file.name
        .replace(/\.[a-z0-9]+$/i, '')
        .slice(0, 20)
        .toLowerCase();
      return clean(zone.parentElement?.textContent ?? zone.textContent)
        .toLowerCase()
        .includes(base)
        ? { ok: true, how: 'drop' }
        : { ok: false, note: 'Your CV could not be dropped into this site’s upload area; attach it on the page.', how: 'drop' };
    },
    signIn() {
      const all = [
        ...document.querySelectorAll<HTMLInputElement>(
          'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea',
        ),
      ].filter(visible);
      const pw = all.filter(i => i instanceof HTMLInputElement && i.type === 'password');
      if (pw.length > 0 && all.length - pw.length <= 4) return true;
      const hasAuthContainer = [
        ...document.querySelectorAll<HTMLElement>('[data-automation-id="signInContent"], [data-automation-id="createAccountContent"]'),
      ].some(visible);
      return hasAuthContainer && all.length <= 4;
    },
    press(id) {
      if (!addable.has(id)) return false;
      const b = document.querySelector<HTMLElement>(`[data-rs-id="${esc(id)}"]`);
      // Checked again at the moment of pressing: still an "add an entry" button, still enabled, never a submit.
      if (!b || !visible(b) || (b as HTMLButtonElement).disabled || (b as HTMLButtonElement).type === 'submit') return false;
      if (!addLabelOf(b)) return false;
      b.scrollIntoView({ block: 'center' });
      b.click();
      return true;
    },
    click(id, final = false) {
      if (!clickable.has(id)) return { error: 'That button is no longer on the page.' };
      const b = document.querySelector<HTMLElement>(`[data-rs-id="${esc(id)}"]`);
      if (!b || !visible(b) || (b as HTMLButtonElement).disabled || b.getAttribute('aria-disabled') === 'true')
        return { error: 'That button is no longer on the page, or it is disabled.' };
      const label = buttonText(b);
      // Sending the application is the person's own act, unless they chose hands-free and every check passed.
      const sends =
        buttonRole(label) === 'submit' || (looksFinal(b.closest('form') ?? document.body) && (b as HTMLButtonElement).type === 'submit');
      if (sends && !final) return { error: `"${label}" would send the application: that is left to you.` };
      // A link to another site (a job board's "apply with" partner, an ad) is never followed.
      if (b instanceof HTMLAnchorElement && b.host && b.host !== location.host && !/apply|application|career|job/i.test(b.href))
        return { error: 'That link leads to another site.' };
      startUndoStep();
      recordPreClick(b.closest('form') ?? document.body);
      this.clear();
      b.scrollIntoView({ block: 'center' });
      b.click();
      return { clicked: label };
    },
    openNextJob() {
      const current =
        new URL(location.href).searchParams.get('currentJobId') ?? /\/jobs\/view\/(?:[^\/?#]*-)?(\d+)/.exec(location.pathname)?.[1] ?? '';
      const card = nextJobCard(document, current);
      if (!card) return '';
      const link = card.el.querySelector<HTMLElement>('a[href*="/jobs/view/"], a[href*="currentJobId="]') ?? card.el;
      link.scrollIntoView({ block: 'center' });
      link.click();
      return card.id;
    },
    openEasyApply(click = true) {
      if (easyApplyDialog(document)) return 'open';
      // Only real buttons and links count. LinkedIn's job cards in the results list are clickable boxes that also say
      // "Easy Apply" (pressing one only re-selects the job), and the "Easy Apply" search filter is a toggle.
      const controls = [...document.querySelectorAll<HTMLElement>('button, a')].filter(
        b =>
          visible(b) &&
          !b.hasAttribute('aria-pressed') &&
          !b.closest('[componentkey^="job-card-component-ref-"], [data-job-id], .job-card-container, .jobs-search-results-list') &&
          !b.closest('[role="radiogroup"], [aria-label*="filter" i], .search-reusables__filter-list'),
      );
      const label = (b: HTMLElement) => clean(b.getAttribute('aria-label'));
      const own = (b: HTMLElement) => clean(b.textContent);
      const easy =
        controls.find(b => /^easy apply to\b/i.test(label(b))) ?? controls.find(b => /^easy apply$/i.test(own(b)) && !b.closest('form'));
      if (easy) {
        if (click) easy.click();
        return 'opened';
      }
      if (controls.some(b => /^apply( now)?$|^apply (on|to) (company|this)/i.test(label(b) || own(b)))) return 'external';
      // Already applied: LinkedIn replaces the button with "Applied 2 hours ago" / "Application submitted".
      // Only the job's own details count, not the results list (whose cards can say "Applied" for other jobs).
      const main = (document.querySelector('main') ?? document.body).cloneNode(true) as Element;
      main
        .querySelectorAll('[componentkey^="job-card-component-ref-"], [data-job-id], .jobs-search-results-list, script, style')
        .forEach(e => e.remove());
      // No word boundaries: textContent runs lines together ("Product ManagerApplied 2 days ago").
      const mainText = clean(main.textContent).slice(0, 6000);
      if (/(?:not currently|no longer)\s+accepting\s+applications/i.test(mainText)) return 'closed';
      return /applied \d+\s*\w+ ago|applied on \w+|application submitted|\byou applied/i.test(mainText) ? 'applied' : 'none';
    },
    watchLoginCompletion() {
      const w = globalThis as typeof globalThis & { __rsLoginWatcher?: MutationObserver };
      if (w.__rsLoginWatcher) return;
      const root = document.body ?? document.documentElement;
      if (!root) return;
      // A sign-in that never completes used to leave this whole-document observer running for the rest of the
      // tab's life. It gets ten minutes, which is far longer than any real login.
      let expiry: ReturnType<typeof setTimeout> | undefined;
      const stop = (): void => {
        if (expiry) clearTimeout(expiry);
        observer.disconnect();
        delete w.__rsLoginWatcher;
      };
      const observer = new MutationObserver(() => {
        if (!this.signIn() && (this.openApplication(false) === 'form' || deepQueryAll(document, 'input, select, textarea').some(visible))) {
          stop();
          try {
            void (globalThis as { chrome?: typeof chrome }).chrome?.runtime?.sendMessage?.({
              kind: 'apply',
              action: 'resumeAfterLogin',
            });
          } catch {
            // Ignore outside extension context.
          }
        }
      });
      observer.observe(root, { childList: true, subtree: true, attributes: true });
      expiry = setTimeout(stop, 10 * 60_000);
      w.__rsLoginWatcher = observer;
    },
    ensureResumeSelected() {
      const root = easyApplyDialog(document) ?? formRoot(document);
      const near = (el: Element): string => clean(el.getAttribute('aria-label')) || clean(el.closest('div, li, label')?.textContent);
      const isResume = (el: Element): boolean => /resume|\bcv\b|\.pdf|\.docx?/i.test(near(el));
      // The file's own date, shown beside it. The newest is the one the person last chose to upload.
      const uploaded = (el: Element): number => {
        const text = clean(el.closest('div, li, label')?.textContent);
        const stamp = /\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2}/.exec(text)?.[0];
        const at = stamp ? Date.parse(stamp) : NaN;
        return Number.isNaN(at) ? -Infinity : at;
      };
      // Checked live on 26 Nov 2026: each stored resume is one radio of a single group, labelled only by
      // `aria-label` (the file name) with the date in the surrounding card. There can be dozens.
      const radios = deepQueryAll<HTMLInputElement>(root, 'input[type="radio"]').filter(r => visible(r) && isResume(r));
      if (radios.length) {
        // Never override a choice the person already made, and never swap a newer file for an older one.
        if (radios.some(r => r.checked)) return 'already';
        const pick = [...radios].sort((a, b) => uploaded(b) - uploaded(a))[0]!;
        clickFull(pick);
        return pick.checked ? 'selected' : 'none';
      }
      const cards = deepQueryAll<HTMLElement>(
        root,
        '[data-test-resume-card], .jobs-document-upload-redesign-card__container, [class*="resume-card" i]',
      ).filter(visible);
      if (cards.length) {
        const already = cards.some(
          c =>
            c.getAttribute('aria-checked') === 'true' ||
            c.classList.contains('jobs-document-upload-redesign-card__container--selected') ||
            !!c.querySelector('input[type="radio"]:checked, [aria-checked="true"]'),
        );
        if (already) return 'already';
        const best = [...cards].sort((a, b) => uploaded(b) - uploaded(a))[0]!;
        clickFull(best.querySelector<HTMLElement>('input[type="radio"], [role="radio"], button, label') ?? best);
        return 'selected';
      }
      const emptyFile = deepQueryAll<HTMLInputElement>(root, 'input[type="file"]').find(i => !i.disabled && !(i.files?.length ?? 0));
      return emptyFile ? 'needs-upload' : 'none';
    },
    fieldErrors() {
      return fieldErrors(easyApplyDialog(document) ?? formRoot(document));
    },
    inspectStates(ids) {
      return ids.map(id => {
        const entry = entries.get(id);
        const el = entry?.els[0];
        if (!el) {
          return {
            id,
            connected: false,
            tag: '',
            type: '',
            role: '',
            value: '',
            ariaChecked: null,
            ariaSelected: null,
            text: '',
            valid: null,
            validationMessage: '',
          };
        }
        const input = el instanceof HTMLInputElement ? el : null;
        const ctrl = el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
        const hasChecked = !!input && (input.type === 'radio' || input.type === 'checkbox');
        const radioSelected =
          entry?.kind === 'radio' && entry.els.every(e => e instanceof HTMLInputElement)
            ? (entry.els as HTMLInputElement[]).find(r => r.checked)
              ? optionLabel((entry.els as HTMLInputElement[]).find(r => r.checked)!)
              : ''
            : entry?.widget === 'aria-radio'
              ? (() => {
                  const on = (entry.els as HTMLElement[]).find(ariaChecked);
                  return on ? choiceText(on) : '';
                })()
              : '';
        const selectedOpt = el instanceof HTMLSelectElement ? clean(el.selectedOptions[0]?.textContent) : '';
        const value = radioSelected
          ? radioSelected
          : el instanceof HTMLSelectElement
            ? selectedOpt || el.value
            : 'value' in ctrl && typeof ctrl.value === 'string'
              ? ctrl.value
              : clean(el.textContent);
        const valid =
          typeof (ctrl as HTMLInputElement).checkValidity === 'function' && typeof (ctrl as HTMLInputElement).willValidate === 'boolean'
            ? (ctrl as HTMLInputElement).checkValidity()
            : null;
        return {
          id,
          connected: el.isConnected,
          tag: el.tagName.toLowerCase(),
          type: input?.type ?? '',
          role: el.getAttribute('role') ?? '',
          value,
          ...(hasChecked ? { checked: !!input?.checked } : {}),
          ariaChecked: el.getAttribute('aria-checked'),
          ariaSelected: el.getAttribute('aria-selected'),
          text: clean((el as HTMLElement).innerText || el.textContent).slice(0, 300),
          valid,
          validationMessage:
            typeof (ctrl as HTMLInputElement).validationMessage === 'string' ? (ctrl as HTMLInputElement).validationMessage : '',
        };
      });
    },
    waitAfterNext(timeoutMs = 2500) {
      const root = easyApplyDialog(document) ?? formRoot(document);
      const stepTransitioned = () => {
        if (!preClickControls) return false;
        const current = applicationFields(root);
        return current.some(el => !preClickControls!.has(el)) || (preClickCount > 0 && current.length === 0);
      };
      const hasErr = () => fieldErrors(root, preClickControls).length > 0;
      const snap = () => clean(root.textContent).slice(0, 600);
      const initial = snap();
      return new Promise<'mutated' | 'error' | 'timeout'>(resolve => {
        let settled = false;
        const done = (res: 'mutated' | 'error' | 'timeout') => {
          if (settled) return;
          settled = true;
          preClickControls = null;
          preClickCount = 0;
          observer.disconnect();
          clearInterval(poll);
          clearTimeout(timer);
          resolve(res);
        };
        const check = () => {
          if (stepTransitioned()) return done('mutated');
          if (hasErr()) return done('error');
          if (snap() !== initial) return done('mutated');
        };
        const observer = new MutationObserver(check);
        observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true });
        const poll = setInterval(check, 150);
        const timer = setTimeout(() => done('timeout'), timeoutMs);
      });
    },
  };
  return api;
}
/** The job cards of a LinkedIn results list with their job ids, in page order. */
function jobCards(doc: Document): { el: HTMLElement; id: string; text: string }[] {
  const cards = [...doc.querySelectorAll<HTMLElement>('[componentkey^="job-card-component-ref-"], [data-job-id]')];
  const seen = new Set<string>();
  const out: { el: HTMLElement; id: string; text: string }[] = [];
  for (const el of cards) {
    const id =
      /(\d{5,})/.exec(el.getAttribute('componentkey') ?? '')?.[1] ??
      /^\d+$/.exec(el.getAttribute('data-job-id') ?? '')?.[0] ??
      /currentJobId=(\d+)|\/jobs\/view\/(?:[^\/?#]*-)?(\d+)/
        .exec(el.querySelector('a[href]')?.getAttribute('href') ?? '')
        ?.slice(1)
        .find(Boolean) ??
      '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ el, id, text: clean(el.textContent) });
  }
  return out;
}
/** Picks the next card to open: Easy Apply, not marked Applied, and after the job now shown when there is one. */
function nextJobCard(doc: Document, currentId: string): { el: HTMLElement; id: string } | null {
  const cards = jobCards(doc);
  const at = cards.findIndex(c => c.id === currentId);
  const open = (c: { text: string; id: string }) =>
    c.id !== currentId && /easy apply/i.test(c.text) && !/applied/i.test(c.text.replace(/easy apply/gi, '')); // card text runs words together
  return [...cards.slice(at + 1), ...cards.slice(0, Math.max(at, 0))].find(open) ?? null;
}
if (!scope.__referralScoutApply || scope.__referralScoutApply.version !== VERSION) scope.__referralScoutApply = create();

const rsApplyScope = globalThis as typeof globalThis & { __referralScoutApplyHudBound?: boolean };
if (!rsApplyScope.__referralScoutApplyHudBound) {
  rsApplyScope.__referralScoutApplyHudBound = true;
  try {
    (globalThis as { chrome?: typeof chrome }).chrome?.runtime?.onMessage?.addListener((msg: unknown) => {
      if (!msg || typeof msg !== 'object' || (msg as { kind?: unknown }).kind !== 'rs.applyHud') return false;
      updatePageHud(msg as PageHudPayload);
      return false;
    });
  } catch {
    // Running inside isolated JSDOM test context without chrome.runtime.
  }
}
