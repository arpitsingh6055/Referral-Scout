/**
 * LinkedIn messaging reply copilot. Shows on ANY open LinkedIn conversation (both Referral Scout contacts and
 * general LinkedIn chats) with stage-aware realistic intents, zero-typing matched-job/profile context chips,
 * a "You replied last" guard, and 1-click insertion into LinkedIn's message composer.
 *
 * Checked on the live page, 12 November 2026 (the full /messaging/ page): the header link
 * `a.msg-thread__link-to-profile` holds LinkedIn's encoded member id, not the profile address; the name is in
 * `.msg-entity-lockup__entity-title`; each message is a `.msg-s-event-listitem`, with `--other` on the other
 * person's; the box is `.msg-form__contenteditable`. Chat windows on other pages use the same message markup inside
 * LinkedIn's messaging shadow root; their header has not been checked live.
 */
import { insert, queryAll, readEditor, visible, send } from './dom';
import { friendlyError } from '../shared/errors';
import { REPLY_INTENTS, type MatchedCompanyJob, type ReplyTweak, type ThreadAnalysis } from '../shared/reply-copilot';

export interface ThreadMessage {
  mine: boolean;
  text: string;
  at?: string;
}
export interface OpenThread {
  id: string;
  url?: string;
  name: string;
  headline?: string;
  messages: ThreadMessage[];
}
const textOf = (e: Element | null | undefined): string => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
const inPath = (href: string): string => /\/in\/([^/?#]+)/.exec(href)?.[1] ?? '';

const EDITOR_SELECTOR = '.msg-form__contenteditable, [role="textbox"][contenteditable="true"]';
const EXCLUDED_SCOPE =
  '.msg-conversations-container, .msg-conversations-container__conversations-list, .msg-s-event-listitem, .msg-s-message-list, nav, aside';
const GENERIC_THREAD_TITLE =
  /^(?:new\s+message|new\s+conversation|messaging|messages?|write\s+a\s+message|compose|type\s+a\s+name(?:\s+or\s+multiple\s+names)?|to|connect|linkedin(?:\s+member)?|profile(?:\s+photo)?|photo|avatar)$/i;
const DEGREE_SUFFIX = /\s*[·•]\s*(?:1st|2nd|3rd|\d+(?:st|nd|rd|th))(?:\+)?\s*$/i;
const DEGREE_ONLY = /^[·•]?\s*(?:1st|2nd|3rd|\d+(?:st|nd|rd|th))(?:\+)?$/i;

const isRecipientScope = (el: Element): boolean => !el.closest(EXCLUDED_SCOPE);

function editorIn(scope: ParentNode): HTMLElement | null {
  return (
    [...scope.querySelectorAll<HTMLElement>(EDITOR_SELECTOR)].find(
      e => !e.hasAttribute('aria-autocomplete') && !e.closest('[aria-hidden="true"], [hidden]'),
    ) ?? null
  );
}

function cleanName(raw: string): string {
  const s = raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^view\s+/i, '')
    .replace(/[’']s?\s*profile(?:\s+photo)?\s*$/i, '')
    .replace(/^remove\s+/i, '')
    .replace(/\s+remove\s+.+$/i, '')
    .replace(/[×✕✖]+/g, '')
    .replace(/\s*status\s+is\s+(?:offline|online|reachable)\s*$/i, '')
    .replace(DEGREE_SUFFIX, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s && !GENERIC_THREAD_TITLE.test(s) ? s : '';
}

function slugMatchesName(slug: string, name: string): boolean {
  let decoded = slug;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    /* keep raw slug */
  }
  const s = decoded.toLowerCase().replace(/[^a-z0-9]/g, '');
  const parts = name
    .toLowerCase()
    .split(/\s+/)
    .map(p => p.replace(/[^a-z0-9]/g, ''))
    .filter(p => p.length >= 2);
  if (!s || !parts.length) return false;
  const joined = parts.join('');
  return s === joined || s.startsWith(joined) || parts.every(p => s.includes(p));
}

function matchesOpenProfile(name: string, slug: string): boolean {
  if (!slug || slug.toLowerCase() === 'me') return false;
  const heading =
    typeof document !== 'undefined'
      ? cleanName(textOf(document.querySelector('[componentkey$="Topcard"] h1, [componentkey$="Topcard"] h2, main h1')))
      : '';
  if (heading) return heading.replace(/[^a-z0-9]/gi, '').toLowerCase() === name.replace(/[^a-z0-9]/gi, '').toLowerCase();
  return slugMatchesName(slug, name);
}

function threadContainer(scope: ParentNode, chatWindow: boolean): ParentNode {
  if (chatWindow) return scope;
  return (
    scope.querySelector('.msg-thread, .msg-convo-wrapper') ??
    scope.querySelector('.scaffold-layout__detail') ??
    scope.querySelector('main, [role="main"]') ??
    scope
  );
}

function recipientName(scope: ParentNode, links: HTMLAnchorElement[]): string {
  const tryElements = (selector: string): string => {
    for (const el of scope.querySelectorAll(selector)) {
      if (!isRecipientScope(el)) continue;
      const n = cleanName(textOf(el));
      if (n) return n;
    }
    return '';
  };

  // 1. Conversation entity lockup title, header title (excluding "New message"), or recipient link text.
  const direct =
    tryElements('.msg-entity-lockup__entity-title') ||
    tryElements('.artdeco-entity-lockup__title') ||
    tryElements('.msg-overlay-bubble-header__title') ||
    tryElements('header h2, h2');
  if (direct) return direct;
  for (const a of links) {
    const n = cleanName(textOf(a)) || cleanName(a.getAttribute('aria-label') ?? '');
    if (n) return n;
  }

  // 2. Compose "To" recipient pills / dismiss buttons ("Remove Jim Kim").
  for (const pill of scope.querySelectorAll(
    '.artdeco-pill, .msg-connections-typeahead__recipient-pill, [class*="typeahead"] [class*="pill"], [class*="recipient"] [class*="pill"]',
  )) {
    if (!isRecipientScope(pill)) continue;
    const inner = [...pill.querySelectorAll('.artdeco-pill__text, [class*="pill__text"], span')]
      .filter(s => !s.closest('button'))
      .map(s => cleanName(textOf(s)))
      .find(Boolean);
    const n = inner || cleanName(textOf(pill));
    if (n) return n;
  }
  for (const btn of scope.querySelectorAll('button[aria-label], [role="button"][aria-label]')) {
    if (!isRecipientScope(btn) || btn.closest('.msg-form')) continue;
    const aria = (btn.getAttribute('aria-label') ?? '').trim();
    if (!/^remove\s+/i.test(aria) || /(?:attachment|file|photo|image|gif|video|media|preview)/i.test(aria)) continue;
    const n = cleanName(aria);
    if (n) return n;
  }

  // 3. Empty-thread profile card ("Jim Kim · 1st") or avatar alt text in the compose body.
  const degreeMatch = [...scope.querySelectorAll('p, div, span, a, strong, h1, h2, h3')]
    .filter(el => isRecipientScope(el) && !el.closest('.msg-form, header, .msg-overlay-bubble-header'))
    .reverse();
  for (const el of degreeMatch) {
    const t = textOf(el);
    const m = /^(.{2,100}?)\s*[·•]\s*(?:1st|2nd|3rd|\d+(?:st|nd|rd|th))(?:\+)?$/i.exec(t);
    if (m) {
      const n = cleanName(m[1]!);
      if (n) return n;
    }
  }
  for (const img of scope.querySelectorAll<HTMLImageElement>('img[alt]')) {
    if (!isRecipientScope(img) || img.closest('.msg-form, header, .msg-overlay-bubble-header')) continue;
    const n = cleanName(img.alt);
    if (n) return n;
  }
  return '';
}

function recipientHeadline(scope: ParentNode, name: string): string {
  for (const el of scope.querySelectorAll(
    '.msg-entity-lockup__entity-info, .msg-entity-lockup__subtitle, .artdeco-entity-lockup__subtitle, .msg-overlay-bubble-header__subtitle',
  )) {
    if (!isRecipientScope(el)) continue;
    const t = textOf(el);
    if (t && !DEGREE_ONLY.test(t) && cleanName(t) !== name && !GENERIC_THREAD_TITLE.test(t)) return t;
  }

  // Fallback for obfuscated-class empty-thread cards: find "Jim Kim · 1st" or name node and read the next line.
  const markers = [...scope.querySelectorAll('p, div, span, a, strong, h1, h2, h3')].filter(
    el => isRecipientScope(el) && !el.closest('.msg-form, header, .msg-overlay-bubble-header, .artdeco-pill, [class*="pill"]'),
  );
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const withDegree = new RegExp(`^${escaped}\\s*[·•]\\s*(?:1st|2nd|3rd|\\d+(?:st|nd|rd|th))(?:\\+)?$`, 'i');
  const exactName = new RegExp(`^${escaped}$`, 'i');
  const reversed = [...markers].reverse();
  const anchor = reversed.find(el => withDegree.test(textOf(el))) ?? reversed.find(el => exactName.test(textOf(el)));
  for (let card = anchor?.parentElement ?? null, depth = 0; card && card !== scope && depth < 3; card = card.parentElement, depth++) {
    for (const candidate of card.querySelectorAll('p, div, span')) {
      if (
        candidate === anchor ||
        candidate.contains(anchor!) ||
        anchor!.contains(candidate) ||
        !isRecipientScope(candidate) ||
        candidate.closest('.msg-form, header, .msg-overlay-bubble-header, .artdeco-pill, [class*="pill"]')
      )
        continue;
      const t = textOf(candidate);
      if (t.length >= 4 && t.length <= 300 && t !== name && cleanName(t) !== name && !DEGREE_ONLY.test(t) && !GENERIC_THREAD_TITLE.test(t))
        return t;
    }
  }
  return '';
}

/** Who a conversation is with and what has been said, oldest first, read from the page or from one chat window. */
export function readThread(scope: ParentNode, path: string, chatWindow = false): OpenThread | null {
  const activeScope = threadContainer(scope, chatWindow);
  const hasComposer = !!editorIn(activeScope);
  if (!chatWindow && !path.startsWith('/messaging/thread/')) return null;
  const validProfileLink = (a: HTMLAnchorElement): boolean => {
    if (!isRecipientScope(a)) return false;
    const href = a.getAttribute('href') ?? '';
    const slug = inPath(href);
    return !!slug && slug.toLowerCase() !== 'me' && !/\/edit\/intro/.test(href);
  };
  // On the full page prioritize the conversation's own header link so top-bar/sidebar links never leak in.
  const headerLinks = [
    ...activeScope.querySelectorAll<HTMLAnchorElement>(
      chatWindow
        ? 'a.msg-thread__link-to-profile, header a[href*="/in/"], .msg-overlay-bubble-header a[href*="/in/"]'
        : 'a.msg-thread__link-to-profile',
    ),
  ].filter(validProfileLink);
  const links =
    headerLinks.length > 0
      ? headerLinks
      : chatWindow || hasComposer
        ? [...activeScope.querySelectorAll<HTMLAnchorElement>('a[href*="/in/"]')].filter(validProfileLink)
        : [];
  const slugs = links.map(a => inPath(a.getAttribute('href') ?? '')).filter(Boolean);
  const name = recipientName(activeScope, links);
  if (!name) return null;
  // An encoded member id starts with "ACoA"; anything else is the person's own profile name.
  const queryRecipient = !chatWindow ? (/[?&]recipient=(ACoA[^&#]+)/i.exec(path)?.[1] ?? '') : '';
  const id = slugs.find(s => /^ACoA/.test(s)) ?? queryRecipient;
  const pageSlug = chatWindow ? inPath(path) : '';
  const own = slugs.find(s => !/^ACoA/.test(s)) ?? (matchesOpenProfile(name, pageSlug) ? pageSlug : undefined);
  if (!id && !own && !hasComposer) return null;
  const headline = recipientHeadline(activeScope, name);
  const messages: ThreadMessage[] = [];
  let currentDay = '';
  for (const el of scope.querySelectorAll('.msg-s-message-list__time-heading, .msg-s-event-listitem')) {
    if (el.classList.contains('msg-s-message-list__time-heading')) {
      const day = textOf(el);
      if (day) currentDay = day;
      continue;
    }
    const body = textOf(el.querySelector('.msg-s-event-listitem__body'));
    const attachment = textOf(el.querySelector('.msg-s-event-listitem__attachment, [class*="msg-s-event-listitem__attachment"]'));
    const time = textOf(
      el.closest('.msg-s-message-group')?.querySelector('time, .msg-s-message-group__timestamp') ?? el.querySelector('time'),
    );
    const at = [currentDay, time].filter(Boolean).join(' ').trim();
    const parts = [body, attachment ? `[Sent attachment: ${attachment.slice(0, 120)}]` : ''].filter(Boolean);
    const text = parts.join(' ').trim();
    if (text) {
      messages.push({
        mine: !el.classList.contains('msg-s-event-listitem--other'),
        text: text.slice(0, 800),
        ...(at ? { at: at.slice(0, 60) } : {}),
      });
    }
  }
  return {
    id,
    ...(own ? { url: `https://www.linkedin.com/in/${own}/` } : {}),
    name: name.slice(0, 200),
    ...(headline ? { headline: headline.slice(0, 300) } : {}),
    messages: messages.slice(-20),
  };
}

function isMessagingDialog(d: HTMLElement): boolean {
  const aria = d.getAttribute('aria-label') ?? '';
  if (/add a note|invite|post/i.test(aria)) return false;
  if (d.getRootNode() instanceof ShadowRoot || /messaging|new message/i.test(aria)) return true;
  return !!d.querySelector(
    '.msg-form__contenteditable, .msg-overlay-bubble-header, .msg-s-event-listitem, a.msg-thread__link-to-profile, [aria-label*="Write a message" i]',
  );
}

function chatWindows(): HTMLElement[] {
  const bubbles = queryAll('.msg-overlay-conversation-bubble').filter(
    b => visible(b) && !b.classList.contains('msg-overlay-conversation-bubble--is-minimized'),
  );
  const dialogs = queryAll('[role="dialog"]').filter(
    d =>
      visible(d) &&
      d.id !== 'referral-scout-reply' &&
      !d.classList.contains('msg-overlay-conversation-bubble--is-minimized') &&
      !bubbles.some(b => d.contains(b) || b.contains(d)) &&
      isMessagingDialog(d) &&
      (!!editorIn(d) || !!d.querySelector('.msg-s-event-listitem, .msg-entity-lockup__entity-title, a.msg-thread__link-to-profile')),
  );
  return [...bubbles, ...dialogs.filter(d => !dialogs.some(other => other !== d && d.contains(other)))];
}

/** The conversation in front of the person: the open thread on the messaging page, otherwise the chat window in use. */
function current(): { thread: OpenThread; scope: ParentNode; overlay: boolean } | null {
  const pagePath = `${location.pathname}${location.search}`;
  const page = readThread(document, pagePath);
  if (page) return { thread: page, scope: document, overlay: false };
  for (const frame of Array.from(document.querySelectorAll('iframe'))) {
    let doc: Document | null = null;
    try {
      doc = frame.contentDocument;
    } catch {
      doc = null;
    }
    const inFrame = doc ? readThread(doc, pagePath) : null;
    if (inFrame && doc) return { thread: inFrame, scope: doc, overlay: false };
  }
  const windows = chatWindows();
  const active = windows.find(b =>
    b.contains(b.getRootNode() instanceof ShadowRoot ? (b.getRootNode() as ShadowRoot).activeElement : document.activeElement),
  );
  const ordered = active ? [active, ...windows.filter(w => w !== active).reverse()] : [...windows].reverse();
  for (const chosen of ordered) {
    const thread = readThread(chosen, pagePath, true);
    if (thread) return { thread, scope: chosen, overlay: true };
  }
  return null;
}

interface Info {
  first: string;
  job: { title: string; company: string; url: string } | null;
  history: string;
  headline?: string;
  hasCv?: boolean;
  cvSharedInThread?: boolean;
  matchedJobs?: MatchedCompanyJob[];
  contextChips?: string[];
  analysis?: ThreadAnalysis;
}

const FONT = "font:500 12.5px/1.4 system-ui,-apple-system,'Segoe UI',sans-serif;box-sizing:border-box";
const host = document.createElement('referral-scout-reply');
const root = host.attachShadow({ mode: 'closed' });
const placement = new CSSStyleSheet();
const setHostPosition = (css: string): void => placement.replaceSync(`:host{position:fixed;z-index:2147483000;display:block;${css}}`);
setHostPosition('left:20px;bottom:20px');
root.adoptedStyleSheets = [placement];
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, css: string, text = ''): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  el.style.cssText = css;
  el.textContent = text;
  return el;
};

const card = make(
  'div',
  `${FONT};display:none;width:308px;max-height:calc(100vh - 40px);overflow-y:auto;background:#fff;color:#111827;border:1px solid #d5dbe5;border-radius:16px;padding:13px 14px;box-shadow:0 10px 28px rgba(15,23,42,.18)`,
);
const head = make('div', 'display:flex;align-items:center;gap:7px;margin-bottom:8px;cursor:grab;user-select:none');
head.title = 'Drag to move (double-click to reset position)';
const badge = make(
  'span',
  `${FONT};font-weight:800;font-size:10.5px;color:#fff;background:#0b57d0;border-radius:6px;padding:2px 6px;flex-shrink:0`,
  'RS',
);
const title = make('span', `${FONT};font-weight:700;font-size:13.5px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap`);
const statusPill = make('span', `${FONT};font-size:10.5px;font-weight:700;border-radius:999px;padding:2px 7px;flex-shrink:0`);
const fold = make(
  'button',
  `${FONT};border:0;background:transparent;color:#64748b;cursor:pointer;font-size:16px;line-height:1;padding:0 3px`,
  '–',
);

const contextBox = make('div', `${FONT};background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:8px 10px;margin-bottom:8px`);
const why = make('div', `${FONT};font-size:12px;color:#334155`);
const jobLink = make('a', `${FONT};font-size:12px;color:#0b57d0;font-weight:600;text-decoration:none;display:none;margin-top:2px`);
const history = make('div', `${FONT};color:#64748b;font-size:11.5px;margin-top:3px`);
const badgeRow = make('div', 'display:flex;flex-wrap:wrap;gap:5px;margin-top:5px');
const cvBadge = make('span', `${FONT};display:inline-block;font-size:11px;font-weight:600;border-radius:999px;padding:2px 8px`);
badgeRow.append(cvBadge);

const waitBanner = make(
  'div',
  `${FONT};display:none;font-size:11.5px;font-weight:600;color:#92400e;background:#fffbeb;border:1px solid #fde68a;border-radius:9px;padding:6px 9px;margin-bottom:8px`,
);

const goalLabel = make('div', `${FONT};font-size:11px;font-weight:700;color:#475569;margin-bottom:5px`, 'Reply intent');
const chipRow = make('div', 'display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px');
const chips = new Map<string, HTMLButtonElement>();

const smartChipsLabel = make(
  'div',
  `${FONT};display:none;font-size:11px;font-weight:700;color:#475569;margin-bottom:4px`,
  'Quick context (1-click)',
);
const smartChipRow = make('div', 'display:none;flex-wrap:wrap;gap:5px;margin-bottom:8px');

const contextLabel = make('div', `${FONT};font-size:11px;font-weight:700;color:#475569;margin-bottom:4px`, 'Add custom note (optional)');
const contextInput = make(
  'textarea',
  `${FONT};width:100%;min-height:46px;max-height:100px;resize:vertical;border:1px solid #cbd5e1;border-radius:10px;padding:6px 9px;font-size:12px;color:#0f172a;background:#fff;outline:none;margin-bottom:8px`,
);
contextInput.placeholder = 'Optional details to include (Ctrl+Enter to draft)';
contextInput.maxLength = 600;
for (const evt of ['keydown', 'keyup', 'keypress'] as const) {
  contextInput.addEventListener(evt, e => {
    e.stopPropagation();
    if (evt === 'keydown' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      pill.click();
    }
  });
}

const cvRow = make(
  'label',
  `${FONT};display:flex;align-items:center;gap:7px;font-size:12px;color:#334155;cursor:pointer;margin-bottom:9px;user-select:none`,
);
const cvCheck = document.createElement('input');
cvCheck.type = 'checkbox';
cvCheck.style.cssText = 'margin:0;accent-color:#0b57d0;cursor:pointer';
const cvCheckText = make('span', `${FONT};font-size:12px;color:#334155`, 'Include CV in this reply');
cvRow.append(cvCheck, cvCheckText);

const pill = make(
  'button',
  `${FONT};font-weight:700;font-size:13px;display:block;width:100%;border:0;border-radius:999px;background:#0b57d0;color:#fff;cursor:pointer;padding:9px 14px`,
);

const tweakRow = make('div', 'display:none;gap:6px;margin-top:7px');
const makeTweakBtn = (label: string): HTMLButtonElement => {
  const b = make(
    'button',
    `${FONT};flex:1;font-size:11.5px;font-weight:600;border:1px solid #cbd5e1;border-radius:999px;background:#f8fafc;color:#334155;cursor:pointer;padding:5px 8px`,
    label,
  );
  b.type = 'button';
  return b;
};
const shorterBtn = makeTweakBtn('Shorter');
const warmerBtn = makeTweakBtn('Warmer');
tweakRow.append(shorterBtn, warmerBtn);

const fallbackBtn = make(
  'button',
  `${FONT};display:none;width:100%;margin-top:6px;font-size:12px;font-weight:600;border:1px solid #0b57d0;border-radius:999px;background:#eff6ff;color:#0b57d0;cursor:pointer;padding:6px 10px`,
  'Use quick template instead',
);
fallbackBtn.type = 'button';

const note = make(
  'div',
  `${FONT};font-size:11.5px;color:#475569;margin-top:8px;display:none;background:#f1f5f9;border-radius:8px;padding:7px 9px`,
);
const mini = make(
  'button',
  `${FONT};font-weight:800;display:none;border:0;border-radius:999px;background:#0b57d0;color:#fff;cursor:pointer;padding:9px 14px;box-shadow:0 4px 14px rgba(0,0,0,.25)`,
  'RS · Draft',
);
jobLink.target = '_blank';
jobLink.rel = 'noopener noreferrer';
fold.title = 'Minimize assistant';
mini.title = 'Referral Scout: Draft a reply with ChatGPT';
head.append(badge, title, statusPill, fold);
contextBox.append(why, jobLink, history, badgeRow);
card.append(
  head,
  contextBox,
  waitBanner,
  goalLabel,
  chipRow,
  smartChipsLabel,
  smartChipRow,
  contextLabel,
  contextInput,
  cvRow,
  pill,
  tweakRow,
  fallbackBtn,
  note,
);
root.append(card, mini);

const LABEL_NEW = 'Draft reply with ChatGPT';
const LABEL_WAIT = 'Draft anyway';
const LABEL_REGEN = 'Regenerate draft';

interface DraftUiState {
  goal: string;
  userContext: string;
  includeCv: boolean;
  cvTouched: boolean;
  draftedOnce: boolean;
}
const perThread = new Map<string, DraftUiState>();
let shownFor = '',
  signature = '',
  active = false,
  folded = false,
  busy = false,
  confirmReplace = false,
  hasSynced = false,
  isOverlayMode = true,
  currentGoal = '',
  cvTouched = false,
  currentRecommended: string | null = null,
  currentWaitWarning: string | null = null,
  currentCvShared = false;

const customPos = new Map<'page' | 'overlay', { left: number; top: number }>();
const placeCard = (): void => {
  const mode = isOverlayMode ? 'overlay' : 'page';
  const saved = customPos.get(mode);
  if (saved) {
    const el = folded ? mini : card;
    const w = el.offsetWidth || 308;
    const h = el.offsetHeight || 120;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, saved.left));
    const top = Math.max(8, Math.min(window.innerHeight - h - 8, saved.top));
    setHostPosition(`left:${left}px;top:${top}px;right:auto;bottom:auto`);
    return;
  }
  if (isOverlayMode) setHostPosition('left:20px;bottom:20px;right:auto;top:auto');
  else setHostPosition('right:20px;bottom:64px;left:auto;top:auto');
};

head.addEventListener('dblclick', e => {
  if ((e.target as HTMLElement)?.closest('button')) return;
  customPos.delete(isOverlayMode ? 'overlay' : 'page');
  placeCard();
});
head.addEventListener('mousedown', e => {
  if (e.button !== 0 || (e.target as HTMLElement)?.closest('button')) return;
  const rect = host.getBoundingClientRect();
  const offsetX = e.clientX - rect.left;
  const offsetY = e.clientY - rect.top;
  head.style.cursor = 'grabbing';
  const onMove = (ev: MouseEvent): void => {
    const w = card.offsetWidth || 308;
    const h = card.offsetHeight || 200;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, ev.clientX - offsetX));
    const top = Math.max(8, Math.min(window.innerHeight - h - 8, ev.clientY - offsetY));
    customPos.set(isOverlayMode ? 'overlay' : 'page', { left, top });
    setHostPosition(`left:${left}px;top:${top}px;right:auto;bottom:auto`);
  };
  const onUp = (): void => {
    head.style.cursor = 'grab';
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
});

const paintChips = (): void => {
  for (const [label, btn] of chips) {
    const selected = label === currentGoal;
    const suggested = !selected && label === currentRecommended;
    btn.style.background = selected ? '#0b57d0' : suggested ? '#eff6ff' : '#f1f5f9';
    btn.style.color = selected ? '#fff' : suggested ? '#1e40af' : '#334155';
    btn.style.borderColor = selected ? '#0b57d0' : suggested ? '#93c5fd' : '#cbd5e1';
  }
};

for (const label of REPLY_INTENTS) {
  const btn = make(
    'button',
    `${FONT};font-size:11px;font-weight:600;border:1px solid #cbd5e1;border-radius:999px;padding:4px 9px;cursor:pointer;background:#f1f5f9;color:#334155`,
    label,
  );
  btn.type = 'button';
  btn.addEventListener('click', () => {
    currentGoal = currentGoal === label ? '' : label;
    if (!cvTouched && !currentCvShared) {
      cvCheck.checked = currentGoal !== 'Thank & Close';
    }
    paintChips();
    saveUiFor(shownFor);
  });
  chips.set(label, btn);
  chipRow.append(btn);
}

const renderSmartChips = (list: string[]): void => {
  smartChipRow.replaceChildren();
  const hasAny = list.length > 0;
  smartChipsLabel.style.display = hasAny ? 'block' : 'none';
  smartChipRow.style.display = hasAny ? 'flex' : 'none';
  for (const text of list) {
    const btn = make(
      'button',
      `${FONT};font-size:11px;font-weight:600;border:1px dashed #94a3b8;border-radius:999px;padding:3px 9px;cursor:pointer;background:#fff;color:#0f172a;text-align:left`,
      `+ ${text}`,
    );
    btn.type = 'button';
    const syncStyle = () => {
      const included = contextInput.value.includes(text);
      btn.style.background = included ? '#ecfdf5' : '#fff';
      btn.style.borderColor = included ? '#10b981' : '#94a3b8';
      btn.style.color = included ? '#065f46' : '#0f172a';
    };
    syncStyle();
    btn.addEventListener('click', () => {
      const cur = contextInput.value.trim();
      if (cur.includes(text)) {
        contextInput.value = cur
          .split(/\n|;\s*/)
          .filter(part => part.trim() !== text)
          .join('; ')
          .trim();
      } else {
        contextInput.value = cur ? `${cur}; ${text}` : text;
      }
      syncStyle();
      saveUiFor(shownFor);
    });
    smartChipRow.append(btn);
  }
};

cvCheck.addEventListener('change', () => {
  cvTouched = true;
  saveUiFor(shownFor);
});
contextInput.addEventListener('input', () => saveUiFor(shownFor));

function saveUiFor(key: string): void {
  if (!key) return;
  const prev = perThread.get(key);
  perThread.set(key, {
    goal: currentGoal,
    userContext: contextInput.value,
    includeCv: cvCheck.checked,
    cvTouched,
    draftedOnce: prev?.draftedOnce ?? false,
  });
}

const primaryLabel = (key: string): string => (perThread.get(key)?.draftedOnce ? LABEL_REGEN : currentWaitWarning ? LABEL_WAIT : LABEL_NEW);

const say = (text: string, tone: 'info' | 'ok' | 'warn' = 'info'): void => {
  note.textContent = text;
  note.style.display = text ? 'block' : 'none';
  note.style.background = tone === 'ok' ? '#ecfdf5' : tone === 'warn' ? '#fef2f2' : '#f1f5f9';
  note.style.color = tone === 'ok' ? '#065f46' : tone === 'warn' ? '#991b1b' : '#475569';
};
const paint = (): void => {
  card.style.display = active && !folded ? 'block' : 'none';
  mini.style.display = active && folded ? 'block' : 'none';
  if (active) placeCard();
};
fold.addEventListener('click', () => {
  folded = true;
  paint();
});
mini.addEventListener('click', () => {
  folded = false;
  paint();
});

async function look(): Promise<void> {
  if (!host.isConnected) (document.body ?? document.documentElement).append(host);
  const open = current();
  if (!open) {
    if (hasSynced) saveUiFor(shownFor);
    active = false;
    hasSynced = false;
    shownFor = signature = '';
    return paint();
  }
  isOverlayMode = open.overlay;
  const { thread } = open,
    key = thread.id || thread.url || thread.name,
    now = `${key}|${open.overlay ? 'O' : 'P'}|${thread.messages.length}|${thread.messages.at(-1)?.text ?? ''}|${thread.headline ?? ''}`;
  if (now === signature) return;
  signature = now;
  let reply: { ours?: boolean; canDraft?: boolean; info?: Info } | undefined;
  try {
    reply = (await send({ kind: 'network.thread', action: 'sync', ...thread })) as typeof reply;
  } catch {
    reply = undefined;
  }
  const switched = key !== shownFor;
  if (switched) {
    if (hasSynced) saveUiFor(shownFor);
    shownFor = key;
    hasSynced = false;
    say('');
    fallbackBtn.style.display = 'none';
    confirmReplace = false;
    const saved = perThread.get(key);
    currentGoal = saved?.goal ?? '';
    contextInput.value = saved?.userContext ?? '';
    cvTouched = saved?.cvTouched ?? false;
    if (saved) cvCheck.checked = saved.includeCv;
    tweakRow.style.display = saved?.draftedOnce ? 'flex' : 'none';
    paintChips();
  }
  active = !!(reply?.ours || reply?.canDraft);
  if (reply?.info) {
    hasSynced = true;
    const { first, job, history: line, headline, cvSharedInThread, matchedJobs, contextChips, analysis } = reply.info;
    const isOurs = !!reply.ours;
    title.textContent = isOurs ? first : `Chat with ${first}`;
    statusPill.textContent = isOurs ? 'Referral Scout' : 'LinkedIn Chat';
    statusPill.style.background = isOurs ? '#dbeafe' : '#e2e8f0';
    statusPill.style.color = isOurs ? '#1e40af' : '#334155';

    const topJob =
      job ?? (matchedJobs?.[0] ? { title: matchedJobs[0].title, company: matchedJobs[0].company, url: matchedJobs[0].url } : null);
    why.textContent = isOurs
      ? job
        ? 'Reached out about:'
        : topJob
          ? 'Matched opening at their company:'
          : 'Reached out for general networking'
      : topJob
        ? 'Matched opening at their company:'
        : headline || 'Open LinkedIn conversation';
    jobLink.style.display = topJob ? 'block' : 'none';
    if (topJob) {
      jobLink.textContent = `${topJob.title} · ${topJob.company} ↗`;
      jobLink.href = topJob.url;
    }
    history.style.display = line ? 'block' : 'none';
    history.textContent = line ? line.charAt(0).toUpperCase() + line.slice(1) : '';

    currentCvShared = !!(analysis?.cvSharedInChat ?? cvSharedInThread);
    cvBadge.textContent = currentCvShared ? 'CV shared in this chat ✓' : 'CV not shared yet';
    cvBadge.style.background = currentCvShared ? '#dcfce7' : '#fef3c7';
    cvBadge.style.color = currentCvShared ? '#166534' : '#92400e';

    // Hide CV toggle when CV is already shared in the thread; otherwise keep it visible and smart-defaulted.
    cvRow.style.display = currentCvShared ? 'none' : 'flex';
    if (currentCvShared) {
      cvCheck.checked = false;
    } else if (!cvTouched) {
      cvCheck.checked = currentGoal !== 'Thank & Close';
    }

    currentWaitWarning = analysis?.waitWarning ?? null;
    waitBanner.style.display = currentWaitWarning ? 'block' : 'none';
    waitBanner.textContent = currentWaitWarning ?? '';

    const visibleSet = new Set<string>(analysis?.visibleIntents ?? REPLY_INTENTS);
    for (const [label, btn] of chips) {
      btn.style.display = visibleSet.has(label) ? 'inline-block' : 'none';
    }
    currentRecommended = analysis?.recommendedIntent ?? null;
    if (currentGoal && !visibleSet.has(currentGoal)) currentGoal = '';
    if (!currentGoal && !perThread.has(key) && currentRecommended && visibleSet.has(currentRecommended)) {
      currentGoal = currentRecommended;
      if (!cvTouched && !currentCvShared) cvCheck.checked = currentGoal !== 'Thank & Close';
    }
    paintChips();
    renderSmartChips(contextChips ?? []);
    pill.textContent = primaryLabel(key);
  }
  paint();
}

function runDraft(opts: { tweak?: ReplyTweak; useFallback?: boolean; forceReplace?: boolean } = {}): void {
  if (busy) return;
  const open = current(),
    editor = open ? editorIn(open.scope) : null;
  if (!open || !editor) return say('Open the conversation and try again.', 'warn');
  const { thread } = open,
    key = thread.id || thread.url || thread.name;
  if (!opts.forceReplace && !opts.tweak && readEditor(editor).trim() && !confirmReplace) {
    confirmReplace = true;
    return say('Message box already has text. Click again to replace it with a new draft.', 'warn');
  }
  confirmReplace = false;
  fallbackBtn.style.display = 'none';
  busy = true;
  pill.textContent = opts.useFallback ? 'Preparing template…' : opts.tweak ? `Making ${opts.tweak}…` : 'Drafting…';
  pill.style.opacity = '.7';
  say(opts.useFallback ? 'Inserting quick template…' : 'Drafting with ChatGPT… you can keep reading.', 'info');
  const goal = currentGoal.trim();
  const userContext = contextInput.value.trim();
  const includeCv = currentCvShared ? false : cvCheck.checked;
  void send({
    kind: 'network.thread',
    action: 'draft',
    priority: 'interactive',
    ...thread,
    ...(goal ? { goal } : {}),
    ...(userContext ? { userContext } : {}),
    includeCv,
    ...(opts.tweak ? { tweak: opts.tweak } : {}),
    ...(opts.useFallback ? { useFallback: true } : {}),
  })
    .then((reply: { ok?: boolean; text?: string; error?: string } | undefined) => {
      const again = current(),
        target = again ? editorIn(again.scope) : null;
      if (!reply?.ok || !reply.text) {
        fallbackBtn.style.display = 'block';
        return say(reply?.error ? friendlyError(reply.error) : 'No draft came back. Try again.', 'warn');
      }
      if (!again || !target || (again.thread.id || again.thread.url || again.thread.name) !== key)
        return say('You moved to another conversation, so the draft was not placed.', 'warn');
      insert(target, reply.text);
      perThread.set(key, {
        goal: currentGoal,
        userContext: contextInput.value,
        includeCv: cvCheck.checked,
        cvTouched,
        draftedOnce: true,
      });
      tweakRow.style.display = 'flex';
      const mentionsAttach = /\battach(?:ed|ing)?\b|\bcv\b|\br[eé]sum[eé]\b/i.test(reply.text);
      say(
        mentionsAttach && includeCv && !currentCvShared
          ? 'Draft placed! Click the paperclip icon below to attach your CV, then press Send.'
          : 'Draft placed in the message box. Review it and press Send.',
        'ok',
      );
    })
    .catch(() => {
      fallbackBtn.style.display = 'block';
      say('The extension was reloaded. Refresh this tab and try again.', 'warn');
    })
    .finally(() => {
      busy = false;
      pill.textContent = primaryLabel(shownFor);
      pill.style.opacity = '1';
    });
}

pill.addEventListener('click', () => runDraft());
shorterBtn.addEventListener('click', () => runDraft({ tweak: 'shorter', forceReplace: true }));
warmerBtn.addEventListener('click', () => runDraft({ tweak: 'warmer', forceReplace: true }));
fallbackBtn.addEventListener('click', () => runDraft({ useFallback: true, forceReplace: true }));

const installed = globalThis as typeof globalThis & { __referralScoutReply?: boolean };
if (!installed.__referralScoutReply && location.hostname.endsWith('linkedin.com') && window.top === window) {
  installed.__referralScoutReply = true;
  pill.textContent = LABEL_NEW;
  (document.body ?? document.documentElement).append(host);
  console.info('[Referral Scout] Watching LinkedIn conversations on this tab.');
  setInterval(() => void look(), 1500);
  let scheduled = 0,
    href = location.href;
  const soon = (): void => {
    if (scheduled) return;
    scheduled = window.setTimeout(() => {
      scheduled = 0;
      void look();
    }, 150);
  };
  const onNav = (): void => {
    if (location.href !== href) {
      href = location.href;
      signature = '';
    }
    soon();
  };
  window.addEventListener('popstate', onNav);
  const watch = (body: HTMLElement): void => new MutationObserver(onNav).observe(body, { childList: true, subtree: true });
  if (document.body) watch(document.body);
  else
    window.addEventListener(
      'DOMContentLoaded',
      () => {
        if (document.body) watch(document.body);
      },
      { once: true },
    );
  void look();
}
