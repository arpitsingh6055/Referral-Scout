/*
 * In-feed Hiring Post Opportunity Spotlight Bar & Bottom Action Mirror (`src/content/hiring-post.ts`).
 *
 * LinkedIn's 2026 feed hashes class names and `componentkey` values, so detection anchors on accessible labels
 * (`Open control menu for post by <Author>` at the card top, `Comment` in the footer action bar) and separates the
 * social/author header (including the author's own profile headline!) from the actual post commentary before running
 * detection. A recruiter's tagline like "Founder | Hiring for startups..." must NEVER trigger on non-hiring posts.
 *
 * Visual & UX architecture:
 * - Mounted directly between the Author Header and the Post Body (never above the author's name under "likes this").
 * - Surfaces real relevance to THIS candidate (target/skill fit, fresher experience warnings, author rules, 1st-degree
 *   status, and already-saved/applied memory across reloads).
 * - Channel-native primary action (`Prepare DM & Save →`, `Draft Email & Save →`, `Save & Open Link →`, etc.) +
 *   inline Action Drawer with user-personalized pitch, 1-click Copy, direct Message/Email/Form launch, Mark Applied,
 *   and 3-day follow-up reminder without leaving LinkedIn.
 */
import { send } from './dom';
import { PLATFORM_LIMITS } from '../shared/race';
import { hiringPostDm, hiringPostEmailBody, isLegacyHiringPitch } from '../shared/hiring-outreach';
import {
  applyEmailMailto,
  assessHiringFit,
  commentDraft,
  formatSpotlightSummary,
  parseHiringPost,
  summariseHiringPost,
  type FeedUserContext,
  type HiringFitAssessment,
  type HiringPost,
} from '../parsers/hiring-post';

const POST_MENU = '[aria-label^="Open control menu for post by"]';
const COMMENT_BTN = '[aria-label="Comment"]';
const SPOTLIGHT_TAG = 'referral-scout-spotlight';
const BOTTOM_TAG = 'referral-scout-hiring';
const LONG_POST_HEIGHT_PX = 420;
const LONG_POST_TEXT_CHARS = 420;

const FONT = "font:500 12.5px/1.35 system-ui,-apple-system,'Segoe UI',sans-serif;box-sizing:border-box";

/** Posts already looked at. A WeakSet so a removed post is collectable the moment LinkedIn drops it. */
const seen = new WeakSet<HTMLElement>();
const teardown: (() => void)[] = [];

export interface HiringPostContext {
  author: string;
  permalink: string;
  profile: string;
}

export interface HiringPostMountHandle {
  spotlightHost: HTMLElement;
  bottomHost: HTMLElement | null;
  spotlightRoot: ShadowRoot;
  bottomRoot: ShadowRoot | null;
  triggerPitchAndSave: () => Promise<void>;
  dismiss: () => void;
}

const authorOf = (menu: Element): string =>
  (menu.getAttribute('aria-label') ?? '').replace(/^Open control menu for post by\s*/i, '').trim();

/** The post block: the nearest ancestor of the control menu that also holds the action bar. */
function postRoot(menu: Element): HTMLElement | null {
  for (let c = menu.parentElement, depth = 0; c && depth < 16; c = c.parentElement, depth++) {
    if (c.querySelector(COMMENT_BTN)) return c;
  }
  return null;
}

const CHROME_LINE =
  /^(?:like|comment|repost|send|follow|following|connect|message|see more|…see more|see translation|show more|load more comments|most relevant|top comments?|\d+(?:[.,]\d+)?[km]?\s*(?:comments?|reposts?|impressions?|likes?)|activate to view larger image.*|feed post number \d+)$/i;

const SOCIAL_CONTEXT_LINE =
  /\b(?:likes?\s+this|celebrates?\s+this|loves?\s+this|supports?\s+this|finds?\s+this\s+insightful|reposted\s+this)\.?$/i;

const TIMESTAMP_LINE = /^(?:\d+\s*(?:m|min|mins|h|hr|hrs|d|w|wk|wks|mo|mos|yr|yrs)|just now)(?:\s*[•·].*)?$/i;

const HEADER_CUED_LINE = /^(?:[•·]\s*(?:1st|2nd|3rd|\d+(?:st|nd|rd|th))|visit my website|follow|pinned)$/i;

const BODY_SELECTORS =
  '[data-testid="expandable-text-box"], .feed-shared-update-v2__description, .update-components-text, .feed-shared-text';

function pickAuthorHeadline(headerLines: string[], authorName: string): string {
  const authorLow = authorName.trim().toLowerCase();
  for (const line of headerLines) {
    const low = line.toLowerCase();
    if (authorLow && low.startsWith(authorLow) && line.length <= authorLow.length + 12) continue;
    if (SOCIAL_CONTEXT_LINE.test(line) || HEADER_CUED_LINE.test(line) || TIMESTAMP_LINE.test(line)) continue;
    if (line.length >= 6) return line;
  }
  return '';
}

function cleanLinesFromText(raw: string): string[] {
  return raw
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0 && !CHROME_LINE.test(line));
}

/**
 * Separates a LinkedIn feed card into `{ bodyText, authorHeadline }`.
 *
 * Keeping the author's profile tagline ("Founder | Hiring for startups...") out of `bodyText` is what stops
 * commentary/research posts by recruiters from masquerading as active job openings. Bare test blocks with no
 * header/timestamp boundary are returned untouched.
 */
export function extractPostParts(root: HTMLElement, authorName = ''): { bodyText: string; authorHeadline: string } {
  const menu = root.querySelector(POST_MENU);
  const bodyEl = [...root.querySelectorAll<HTMLElement>(BODY_SELECTORS)].find(
    el => (!menu || !el.contains(menu)) && !el.querySelector(COMMENT_BTN),
  );

  const rawAll = root.innerText || root.textContent || '';
  const allLines = cleanLinesFromText(rawAll);

  if (bodyEl) {
    const bodyRaw = bodyEl.innerText || bodyEl.textContent || '';
    const bodyLines = cleanLinesFromText(bodyRaw);
    const bodyText = bodyLines.join('\n').trim();
    if (bodyText) {
      const firstBody = bodyLines[0];
      const cutAt = firstBody ? allLines.indexOf(firstBody) : -1;
      const headerLines = cutAt > 0 ? allLines.slice(0, cutAt) : allLines.slice(0, 6);
      return { bodyText, authorHeadline: pickAuthorHeadline(headerLines, authorName) };
    }
  }

  // Fallback for hashed 2026 cards: detect the header -> body boundary via LinkedIn's timestamp line ("6h •", "2d • Edited").
  const scanLimit = Math.min(allLines.length, 14);
  let tsIdx = -1;
  for (let i = 1; i < scanLimit; i++) {
    if (TIMESTAMP_LINE.test(allLines[i]!)) {
      tsIdx = i;
      break;
    }
  }
  if (tsIdx > 0) {
    const headerLines = allLines.slice(0, tsIdx);
    const looksLikeLinkedInHeader = headerLines.some(
      l =>
        SOCIAL_CONTEXT_LINE.test(l) ||
        HEADER_CUED_LINE.test(l) ||
        /\s*[|@•·]\s*/.test(l) ||
        (!!authorName && l.toLowerCase().includes(authorName.toLowerCase())),
    );
    if (looksLikeLinkedInHeader && tsIdx + 1 < allLines.length) {
      return {
        bodyText: allLines
          .slice(tsIdx + 1)
          .join('\n')
          .trim(),
        authorHeadline: pickAuthorHeadline(headerLines, authorName),
      };
    }
  }

  return { bodyText: allLines.join('\n').trim(), authorHeadline: '' };
}

export function postText(root: HTMLElement): string {
  return extractPostParts(root).bodyText;
}

function stableHash(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function postPermalink(root: HTMLElement, textFallback = ''): string {
  const link = [...root.querySelectorAll<HTMLAnchorElement>('a[href*="/feed/update/"], a[href*="/posts/"]')][0];
  if (link?.href) return link.href.split('?')[0]!;
  const urnEl =
    (root.matches?.('[data-urn^="urn:li:"], [data-id^="urn:li:"]') ? root : null) ??
    root.querySelector<HTMLElement>('[data-urn^="urn:li:"], [data-id^="urn:li:"]');
  const urn = urnEl?.getAttribute('data-urn') || urnEl?.getAttribute('data-id') || '';
  if (/^urn:li:/i.test(urn)) return `https://www.linkedin.com/feed/update/${urn}/`;
  return `https://www.linkedin.com/feed/?rsPost=${stableHash(textFallback || root.textContent || 'post')}`;
}

function authorProfile(root: HTMLElement): string {
  const link = [...root.querySelectorAll<HTMLAnchorElement>('a[href*="/in/"]')][0];
  const href = link?.href ?? '';
  return href ? href.split('?')[0]! : '';
}

function applyShadowStyles(shadow: ShadowRoot, css: string): void {
  if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in shadow) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      shadow.adoptedStyleSheets = [sheet];
      return;
    } catch {
      /* Fall back cleanly to scoped <style> element */
    }
  }
  const style = document.createElement('style');
  style.textContent = css;
  shadow.append(style);
}

/** Finds the post header container below `menu` so fallback insertion never lands inside header controls. */
function findHeaderBlock(root: HTMLElement, menu: Element): HTMLElement | null {
  const commentBtn = root.querySelector(COMMENT_BTN);
  let cur: HTMLElement | null = menu.parentElement;
  let lastSafe: HTMLElement | null = null;
  while (cur && cur !== root) {
    if (commentBtn && cur.contains(commentBtn)) break;
    lastSafe = cur;
    if (cur.parentElement === root) return cur;
    cur = cur.parentElement;
  }
  return lastSafe;
}

/**
 * Places the Spotlight Bar strictly between the Author Header (name/bio/timestamp) and the Post Body.
 * Never interrupts `"X likes this"` above the author's face.
 */
function findBodyMountPoint(
  root: HTMLElement,
  menu: Element | null | undefined,
  bodyText: string,
): { node: HTMLElement; position: InsertPosition } | null {
  const commentBtn = root.querySelector(COMMENT_BTN);
  const authorLink = root.querySelector('a[href*="/in/"]');
  const isSafeBodyBlock = (el: HTMLElement): boolean =>
    el !== root && (!menu || !el.contains(menu)) && (!authorLink || !el.contains(authorLink)) && (!commentBtn || !el.contains(commentBtn));

  // 1. Prefer explicit LinkedIn commentary node if present.
  let bodyNode: HTMLElement | null = [...root.querySelectorAll<HTMLElement>(BODY_SELECTORS)].find(el => isSafeBodyBlock(el)) ?? null;

  // 2. Otherwise locate the first block inside `root` whose text begins with the isolated bodyText.
  if (!bodyNode && bodyText) {
    const snippet = bodyText.split('\n')[0]?.slice(0, 28).trim().toLowerCase() ?? '';
    if (snippet.length >= 10) {
      const candidates = [...root.querySelectorAll<HTMLElement>('div, p, span')];
      for (let i = candidates.length - 1; i >= 0; i--) {
        const el = candidates[i]!;
        if (!isSafeBodyBlock(el)) continue;
        const txt = (el.innerText || el.textContent || '').trim().toLowerCase();
        if (txt.startsWith(snippet)) {
          bodyNode = el;
          break;
        }
      }
    }
  }

  if (bodyNode) {
    let cur: HTMLElement = bodyNode;
    while (cur.parentElement && cur.parentElement !== root && isSafeBodyBlock(cur.parentElement)) {
      cur = cur.parentElement;
    }
    return { node: cur, position: 'beforebegin' };
  }

  // 3. Fallback: walk after the author header container holding `authorLink` (preferred) or `menu`.
  if (authorLink) {
    let cur: HTMLElement | null = authorLink.parentElement;
    let safeAuthorHeader: HTMLElement | null = null;
    while (cur && cur !== root) {
      if (commentBtn && cur.contains(commentBtn)) break;
      safeAuthorHeader = cur;
      if (cur.parentElement === root) return { node: cur, position: 'afterend' };
      cur = cur.parentElement;
    }
    if (safeAuthorHeader) return { node: safeAuthorHeader, position: 'afterend' };
  }

  const headerAnchor = menu ? findHeaderBlock(root, menu) : null;
  return headerAnchor ? { node: headerAnchor, position: 'afterend' } : null;
}

const isLongPost = (root: HTMLElement, bodyText: string): boolean => {
  const height = root.getBoundingClientRect?.().height ?? 0;
  return height > LONG_POST_HEIGHT_PX || bodyText.length > LONG_POST_TEXT_CHARS;
};

let cachedUserContextPromise: Promise<FeedUserContext | null> | null = null;

function getFeedUserContext(): Promise<FeedUserContext | null> {
  if (cachedUserContextPromise) return cachedUserContextPromise;
  cachedUserContextPromise = send<{ ok?: boolean; context?: FeedUserContext }>({ kind: 'network.feedContext' })
    .then(reply => (reply?.ok && reply.context ? reply.context : null))
    .catch(() => null);
  return cachedUserContextPromise;
}

/** Long enough for a cold service worker to wake; short enough that a dead one surfaces as a retry. */
const SAVE_TIMEOUT_MS = 8000;

const channelCtaText = (channel: HiringPost['channel']): string => {
  if (channel === 'dm') return 'Prepare DM & Save →';
  if (channel === 'email') return 'Draft Email & Save →';
  if (channel === 'link') return 'Save & Open Link →';
  if (channel === 'comment') return 'Draft Comment & Save →';
  return 'Save Opportunity →';
};

const SPOTLIGHT_CSS = `
:host{display:block;margin:6px 12px 8px;${FONT};color:#1e1b4b}
*{box-sizing:border-box}
.strip{background:linear-gradient(135deg,#eef2ff 0%,#f5f3ff 100%);border:1px solid #c7d2fe;border-left:3.5px solid #4f46e5;border-radius:10px;padding:9px 11px;box-shadow:0 2px 8px rgba(79,70,229,.09);transition:border-color .15s ease,box-shadow .15s ease}
.strip.is-lowmatch{background:#f8fafc;border-color:#cbd5e1;border-left-color:#94a3b8;box-shadow:none}
.strip.is-saved{border-color:#a7f3d0;border-left-color:#0b7a52;background:linear-gradient(135deg,#ecfdf5 0%,#f0fdf4 100%);box-shadow:0 2px 8px rgba(11,122,82,.08)}
.strip.is-error{border-color:#fecaca;border-left-color:#b42318;background:#fef2f2}
.row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.left{display:flex;align-items:center;gap:9px;min-width:0;flex:1 1 220px}
.badge-rs{width:24px;height:24px;border-radius:6px;background:#4f46e5;color:#fff;font-weight:800;font-size:11px;letter-spacing:-.02em;display:grid;place-items:center;flex:0 0 auto;box-shadow:0 1px 3px rgba(79,70,229,.35)}
.strip.is-lowmatch .badge-rs{background:#64748b;box-shadow:none}
.strip.is-saved .badge-rs{background:#0b7a52;box-shadow:0 1px 3px rgba(11,122,82,.3)}
.info{min-width:0;flex:1}
.headline-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.headline{font-size:12.5px;font-weight:700;color:#1e1b4b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:340px}
.strip.is-lowmatch .headline{color:#334155}
.pill{display:inline-flex;align-items:center;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:700}
.channel-pill{background:#e0e7ff;color:#3730a3;border:1px solid #c7d2fe}
.strip.is-saved .channel-pill{background:#d1fae5;color:#065f46;border-color:#a7f3d0}
.fit-pill{background:#dcfce7;color:#166534;border:1px solid #86efac}
.fit-caution{background:#fef3c7;color:#92400e;border:1px solid #f59e0b}
.fit-muted{background:#f1f5f9;color:#475569;border:1px solid #cbd5e1}
.meta{font-size:11.5px;color:#4338ca;margin-top:2px;font-weight:500}
.strip.is-lowmatch .meta{color:#64748b}
.warning-chip{margin-top:6px;padding:5px 8px;border-radius:7px;background:#fef3c7;border:1px solid #f59e0b;color:#92400e;font-size:11.5px;font-weight:600;line-height:1.35}
.actions{display:flex;align-items:center;gap:6px;flex:0 0 auto}
.cta{border:0;border-radius:9999px;background:#4f46e5;color:#fff;font-weight:700;font-size:12px;line-height:1;padding:8px 13px;cursor:pointer;box-shadow:0 2px 6px rgba(79,70,229,.28);transition:background-color .15s ease,transform .1s ease}
.strip.is-lowmatch .cta{background:#475569;box-shadow:none}
.cta:hover:not(:disabled){background:#4338ca;transform:translateY(-1px)}
.strip.is-lowmatch .cta:hover:not(:disabled){background:#334155}
.cta:active:not(:disabled){transform:translateY(0)}
.cta:focus-visible,.ghost:focus-visible,.ghost-link:focus-visible,.dismiss:focus-visible{outline:2px solid #4f46e5;outline-offset:2px}
.cta:disabled{opacity:.72;cursor:wait}
.strip.is-saved .cta{background:#0b7a52;box-shadow:0 2px 6px rgba(11,122,82,.25)}
.strip.is-saved .cta:hover:not(:disabled){background:#096543}
.ghost,.ghost-link{display:inline-flex;align-items:center;gap:4px;border:1px solid #c7d2fe;border-radius:9999px;background:#fff;color:#3730a3;font-weight:600;font-size:11.5px;padding:6px 10px;cursor:pointer;text-decoration:none;font-family:inherit}
.ghost:hover,.ghost-link:hover{background:#eef2ff}
.ghost.is-done{background:#dcfce7;border-color:#86efac;color:#166534}
.dismiss{border:0;background:transparent;color:#64748b;width:24px;height:24px;border-radius:6px;font-size:15px;line-height:1;cursor:pointer;display:grid;place-items:center}
.dismiss:hover{background:rgba(99,102,241,.12);color:#1e1b4b}
.drawer{display:none;margin-top:8px;padding-top:8px;border-top:1px dashed #c7d2fe}
.strip.is-saved .drawer{border-top-color:#a7f3d0}
.drawer.is-open{display:block}
.drawer-status{font-size:11.5px;font-weight:600;color:#065f46;margin-bottom:5px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.strip.is-error .drawer-status{color:#991b1b}
.draft{width:100%;font:500 12px/1.4 system-ui,-apple-system,'Segoe UI',sans-serif;border:1px solid #cbd5e1;border-radius:8px;padding:7px 9px;background:#fff;color:#0f172a;resize:vertical;min-height:54px}
.comment-box{margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(255,255,255,.78);border:1px solid #cbd5e1;font-size:11.5px;color:#334155;display:flex;align-items:center;justify-content:space-between;gap:8px}
.drawer-bar{display:flex;align-items:center;gap:6px;margin-top:6px;flex-wrap:wrap}
`;

const BOTTOM_CSS = `
:host{display:inline-flex;position:relative;vertical-align:middle;margin-left:6px;${FONT}}
*{box-sizing:border-box}
.btn{display:inline-flex;align-items:center;gap:6px;border:0;border-radius:9999px;background:#4f46e5;color:#fff;font-weight:700;font-size:12px;line-height:1;padding:7px 12px;cursor:pointer;box-shadow:0 2px 6px rgba(79,70,229,.28);transition:background-color .15s ease,transform .1s ease}
.btn:hover:not(:disabled){background:#4338ca;transform:translateY(-1px)}
.btn:focus-visible{outline:2px solid #4f46e5;outline-offset:2px}
.btn:disabled{opacity:.72;cursor:wait}
.btn.is-saved{background:#0b7a52;box-shadow:0 2px 6px rgba(11,122,82,.25)}
.btn.is-saved:hover:not(:disabled){background:#096543}
.btn.is-error{background:#b42318}
.rs-dot{display:inline-grid;place-items:center;width:16px;height:16px;border-radius:4px;background:rgba(255,255,255,.22);font-size:9.5px;font-weight:800;letter-spacing:-.02em}
.tip{display:none;position:absolute;bottom:calc(100% + 8px);right:0;width:280px;background:#fff;color:#1e293b;border:1px solid #c7d2fe;border-radius:10px;padding:10px 12px;box-shadow:0 10px 26px rgba(15,23,42,.18);z-index:2147483000;text-align:left}
.tip.is-open{display:block}
.tip-title{font-weight:700;color:#1e1b4b;font-size:12.5px;margin-bottom:3px}
.tip-meta{color:#4f46e5;font-weight:600;font-size:11.5px;margin-bottom:4px}
.tip-warn{background:#fef3c7;color:#92400e;border:1px solid #f59e0b;border-radius:6px;padding:4px 7px;font-size:11px;font-weight:600;margin-top:5px}
.tip-sub{color:#64748b;font-size:11px;margin-top:4px}
`;

export function mountHiringPostUi(
  root: HTMLElement,
  post: HiringPost,
  context: HiringPostContext,
  menu?: Element | null,
  userContext?: FeedUserContext | null,
): HiringPostMountHandle {
  const { bodyText } = extractPostParts(root, context.author);
  const firstName = context.author.split(/\s+/)[0] || context.author || 'there';
  const sender = {
    name: userContext?.name ?? '',
    ...(userContext?.about ? { headline: userContext.about } : {}),
    ...(userContext?.hasCv !== undefined ? { hasCv: userContext.hasCv } : {}),
  };
  // An email post gets a real email (greeting, CV attached, sign-off); every other channel gets a short DM.
  const isEmail = post.channel === 'email' && !!post.email;
  const generatedPitch = isEmail
    ? hiringPostEmailBody(context.author || firstName, post, sender)
    : hiringPostDm(context.author || firstName, post, sender);

  const savedEntry = userContext?.savedPosts?.[context.permalink];
  const contactRel = context.profile ? userContext?.contactsByUrl?.[context.profile]?.state : undefined;
  const fit: HiringFitAssessment = assessHiringFit(post, bodyText, userContext);
  const summary = formatSpotlightSummary(post, context.author);
  const longPost = isLongPost(root, bodyText);
  const idleCtaLabel = channelCtaText(post.channel);

  let state: 'idle' | 'saving' | 'saved' | 'error' = savedEntry ? 'saved' : 'idle';
  let appliedDone = savedEntry?.status === 'applied';
  let reminderDone = savedEntry?.remindAt !== undefined;
  let drawerOpen = false;
  // Pitches saved by the old generator were the drafts people disliked; show the new one instead of resurrecting them.
  let pitchDraft = savedEntry?.pitch && !isLegacyHiringPitch(savedEntry.pitch) ? savedEntry.pitch : generatedPitch;
  let lastCopied = false;
  let openHint = '';

  /* ---------- Spotlight Bar (Author Header -> Body Boundary) ---------- */
  const spotlightHost = document.createElement(SPOTLIGHT_TAG);
  const spotlightRoot = spotlightHost.attachShadow({ mode: 'closed' });
  applyShadowStyles(spotlightRoot, SPOTLIGHT_CSS);

  const strip = document.createElement('section');
  strip.className = 'strip';
  strip.setAttribute('aria-label', 'Referral Scout hiring post spotlight');

  const topRow = document.createElement('div');
  topRow.className = 'row';

  const left = document.createElement('div');
  left.className = 'left';
  const monogram = document.createElement('div');
  monogram.className = 'badge-rs';
  monogram.textContent = 'RS';

  const info = document.createElement('div');
  info.className = 'info';

  const headlineRow = document.createElement('div');
  headlineRow.className = 'headline-row';
  const headline = document.createElement('span');
  headline.className = 'headline';
  headline.textContent = summary.headline;
  headlineRow.append(headline);

  if (summary.actionLabel) {
    const methodPill = document.createElement('span');
    methodPill.className = 'pill channel-pill';
    methodPill.textContent = summary.actionLabel;
    headlineRow.append(methodPill);
  }

  if (fit.badgeLabel && !fit.experienceWarning) {
    const fitPill = document.createElement('span');
    fitPill.className = fit.level === 'strong' || fit.level === 'good' ? 'pill fit-pill' : 'pill fit-muted';
    fitPill.textContent = fit.level === 'strong' || fit.level === 'good' ? `✓ ${fit.badgeLabel}` : fit.badgeLabel;
    headlineRow.append(fitPill);
  }

  if (contactRel === 'connected') {
    const connPill = document.createElement('span');
    connPill.className = 'pill fit-pill';
    connPill.textContent = '1st · Connected';
    headlineRow.append(connPill);
  }
  info.append(headlineRow);

  const metaItems = [summary.meta, contactRel === 'connected' ? `You are already connected with ${firstName} — DM directly` : ''].filter(
    Boolean,
  );
  if (metaItems.length) {
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = metaItems.join(' · ');
    info.append(meta);
  }
  left.append(monogram, info);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const topCta = document.createElement('button');
  topCta.type = 'button';
  topCta.className = 'cta';
  topCta.textContent = idleCtaLabel;

  const openPanelBtn = document.createElement('button');
  openPanelBtn.type = 'button';
  openPanelBtn.className = 'ghost';
  openPanelBtn.textContent = 'Open Panel →';
  openPanelBtn.style.display = 'none';

  const dismissBtn = document.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.className = 'dismiss';
  dismissBtn.setAttribute('aria-label', 'Dismiss Referral Scout suggestion');
  dismissBtn.textContent = '×';

  actions.append(topCta, openPanelBtn, dismissBtn);
  topRow.append(left, actions);
  strip.append(topRow);

  const alertMessage = [
    fit.experienceWarning ? `Eligibility check: ${fit.experienceWarning}` : '',
    post.warning ? `Author rule: ${post.warning}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (alertMessage) {
    const warn = document.createElement('div');
    warn.className = 'warning-chip';
    warn.textContent = `⚠ ${alertMessage}`;
    strip.append(warn);
  }

  /* Inline Action Drawer */
  const drawer = document.createElement('div');
  drawer.className = 'drawer';
  const drawerStatus = document.createElement('div');
  drawerStatus.className = 'drawer-status';
  const pitchBox = document.createElement('textarea');
  pitchBox.className = 'draft';
  pitchBox.rows = isEmail ? 9 : 3;
  pitchBox.value = pitchDraft;
  pitchBox.setAttribute('aria-label', isEmail ? 'Draft email' : 'Draft DM');
  pitchBox.addEventListener('input', () => {
    pitchDraft = pitchBox.value;
  });
  for (const ev of ['click', 'keydown', 'keyup', 'input'] as const) {
    pitchBox.addEventListener(ev, e => e.stopPropagation());
  }

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'ghost';
  copyBtn.textContent = isEmail ? 'Copy email' : 'Copy message';
  copyBtn.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    void (async () => {
      const ok = await navigator.clipboard
        ?.writeText(pitchDraft)
        .then(() => true)
        .catch(() => false);
      copyBtn.textContent = ok ? 'Copied ✓' : 'Copy manually above';
      window.setTimeout(() => {
        copyBtn.textContent = isEmail ? 'Copy email' : 'Copy message';
      }, 2000);
    })();
  });

  const buildItemPayload = () => ({
    type: 'post' as const,
    url: context.permalink,
    title: post.role || `Hiring post${post.company ? ` at ${post.company}` : context.author ? ` by ${context.author}` : ''}`,
    subtitle: summariseHiringPost(post),
    ...(post.company ? { company: post.company } : {}),
    ...(context.author ? { author: context.author } : {}),
    ...(context.profile ? { authorProfile: context.profile } : {}),
    applyChannel: post.channel,
    applyMethodLabel: post.applyMethodLabel,
    ...(post.warning ? { warning: post.warning.slice(0, 300) } : {}),
    pitch: pitchDraft.slice(0, PLATFORM_LIMITS.savedPitch),
    ...(post.email ? { email: post.email } : {}),
    ...(post.applyUrl ? { applyUrl: post.applyUrl } : {}),
    note: [context.author, context.profile, post.email, post.applyUrl].filter(Boolean).join(' · ').slice(0, 300),
  });

  let directChannelLink: HTMLAnchorElement | null = null;
  if (post.email) {
    directChannelLink = document.createElement('a');
    directChannelLink.className = 'ghost-link';
    directChannelLink.href = applyEmailMailto(post, pitchDraft, userContext);
    directChannelLink.textContent = `Compose Email ↗`;
  } else if (post.applyUrl) {
    directChannelLink = document.createElement('a');
    directChannelLink.className = 'ghost-link';
    directChannelLink.href = post.applyUrl;
    directChannelLink.target = '_blank';
    directChannelLink.rel = 'noopener noreferrer';
    directChannelLink.textContent = 'Open Apply Form ↗';
  } else if (context.profile) {
    directChannelLink = document.createElement('a');
    directChannelLink.className = 'ghost-link';
    directChannelLink.href = context.profile;
    directChannelLink.target = '_blank';
    directChannelLink.rel = 'noopener noreferrer';
    directChannelLink.textContent = `Message ${firstName} ↗`;
  }

  const markAppliedBtn = document.createElement('button');
  markAppliedBtn.type = 'button';
  markAppliedBtn.className = 'ghost';
  markAppliedBtn.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    void (async () => {
      const res = await send<{ saved?: unknown }>({
        kind: 'network.remember',
        action: 'save',
        item: buildItemPayload(),
        status: 'applied',
      }).catch(() => null);
      if (res?.saved) {
        appliedDone = true;
        state = 'saved';
        syncUi();
      }
    })();
  });

  const remindBtn = document.createElement('button');
  remindBtn.type = 'button';
  remindBtn.className = 'ghost';
  remindBtn.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    void (async () => {
      const res = await send<{ saved?: unknown }>({
        kind: 'network.remember',
        action: 'save',
        item: buildItemPayload(),
        remindDays: 3,
      }).catch(() => null);
      if (res?.saved) {
        reminderDone = true;
        state = 'saved';
        syncUi();
      }
    })();
  });

  const drawerBar = document.createElement('div');
  drawerBar.className = 'drawer-bar';
  const workbenchBtn = document.createElement('button');
  workbenchBtn.type = 'button';
  workbenchBtn.className = 'ghost';
  workbenchBtn.textContent = 'Jobs Workbench →';
  workbenchBtn.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    void send({ type: 'HUD_ACTION_OPEN_WORKBENCH', route: 'jobs' }).catch(() => undefined);
  });

  drawerBar.append(copyBtn);
  if (directChannelLink) drawerBar.append(directChannelLink);
  drawerBar.append(markAppliedBtn, remindBtn, workbenchBtn);

  drawer.append(drawerStatus, pitchBox);
  if (post.channel === 'comment') {
    const commentBox = document.createElement('div');
    commentBox.className = 'comment-box';
    const commentSample = commentDraft(post, userContext);
    const commentSpan = document.createElement('span');
    commentSpan.textContent = `Comment idea: "${commentSample}"`;
    const copyCommentBtn = document.createElement('button');
    copyCommentBtn.type = 'button';
    copyCommentBtn.className = 'ghost';
    copyCommentBtn.textContent = 'Copy comment';
    copyCommentBtn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      void navigator.clipboard?.writeText(commentSample).catch(() => undefined);
      copyCommentBtn.textContent = 'Copied ✓';
    });
    commentBox.append(commentSpan, copyCommentBtn);
    drawer.append(commentBox);
  }
  drawer.append(drawerBar);
  strip.append(drawer);
  spotlightRoot.append(strip);

  /* ---------- Sticky Bottom Action Mirror (for long posts) ---------- */
  let bottomHost: HTMLElement | null = null;
  let bottomRoot: ShadowRoot | null = null;
  let bottomBtn: HTMLButtonElement | null = null;

  const actionBar = longPost ? root.querySelector(COMMENT_BTN)?.parentElement : null;
  if (longPost && actionBar && !actionBar.querySelector(BOTTOM_TAG)) {
    bottomHost = document.createElement(BOTTOM_TAG);
    bottomRoot = bottomHost.attachShadow({ mode: 'closed' });
    applyShadowStyles(bottomRoot, BOTTOM_CSS);

    bottomBtn = document.createElement('button');
    bottomBtn.type = 'button';
    bottomBtn.className = 'btn';
    const dot = document.createElement('span');
    dot.className = 'rs-dot';
    dot.textContent = 'RS';
    const labelSpan = document.createElement('span');
    labelSpan.textContent = idleCtaLabel;
    bottomBtn.append(dot, labelSpan);

    const tip = document.createElement('div');
    tip.className = 'tip';
    const tipTitle = document.createElement('div');
    tipTitle.className = 'tip-title';
    tipTitle.textContent = summariseHiringPost(post) || summary.headline;
    const tipMeta = document.createElement('div');
    tipMeta.className = 'tip-meta';
    tipMeta.textContent = [summary.actionLabel, fit.badgeLabel].filter(Boolean).join(' · ') || 'Open Opportunity';
    tip.append(tipTitle, tipMeta);
    if (alertMessage) {
      const tipWarn = document.createElement('div');
      tipWarn.className = 'tip-warn';
      tipWarn.textContent = `⚠ ${alertMessage}`;
      tip.append(tipWarn);
    }
    const tipSub = document.createElement('div');
    tipSub.className = 'tip-sub';
    tipSub.textContent = userContext?.name
      ? `Saves & copies pitch tailored to ${userContext.firstName || userContext.name}.`
      : 'Saves to Jobs & Saved and copies a tailored opener.';
    tip.append(tipSub);

    const toggleTip = (on: boolean) => () => {
      tip.className = on ? 'tip is-open' : 'tip';
    };
    bottomHost.addEventListener('mouseenter', toggleTip(true));
    bottomHost.addEventListener('mouseleave', toggleTip(false));
    bottomBtn.addEventListener('focus', toggleTip(true));
    bottomBtn.addEventListener('blur', toggleTip(false));

    bottomRoot.append(bottomBtn, tip);
  }

  function syncUi(): void {
    const busy = state === 'saving';
    topCta.disabled = busy;
    topCta.setAttribute('aria-busy', String(busy));
    const lowMatch = fit.level === 'caution' && !fit.experienceWarning && state === 'idle';
    strip.className =
      state === 'saved' ? 'strip is-saved' : state === 'error' ? 'strip is-error' : lowMatch ? 'strip is-lowmatch' : 'strip';

    if (post.email && directChannelLink) {
      directChannelLink.href = applyEmailMailto(post, pitchDraft, userContext);
    }

    markAppliedBtn.className = appliedDone ? 'ghost is-done' : 'ghost';
    markAppliedBtn.textContent = appliedDone ? 'Applied ✓' : 'Mark Applied';
    remindBtn.className = reminderDone ? 'ghost is-done' : 'ghost';
    remindBtn.textContent = reminderDone ? 'Reminder 3d ✓' : 'Remind 3d';

    if (state === 'idle') {
      topCta.textContent = idleCtaLabel;
      openPanelBtn.style.display = 'none';
      drawer.className = 'drawer';
    } else if (state === 'saving') {
      topCta.textContent = 'Saving…';
      drawer.className = drawerOpen ? 'drawer is-open' : 'drawer';
      drawerStatus.textContent = `Saving to Referral Scout… your ${isEmail ? 'email' : 'message'} is ready below.`;
    } else if (state === 'saved') {
      topCta.textContent = appliedDone ? (drawerOpen ? 'Applied · Hide' : 'Applied ✓') : drawerOpen ? 'Hide Pitch' : 'Saved · Pitch ✓';
      openPanelBtn.style.display = 'inline-flex';
      drawer.className = drawerOpen ? 'drawer is-open' : 'drawer';
      const tailContext = userContext?.name ? ` · tailored to ${userContext.firstName || userContext.name}` : '';
      drawerStatus.textContent = openHint
        ? openHint
        : lastCopied
          ? isEmail
            ? `Saved & email copied${tailContext}. Compose opens it prefilled; attach your CV before sending.`
            : `Saved & message copied${tailContext}. Paste it in a DM to the poster.`
          : `Saved to Jobs & Saved${tailContext} — edit, copy, or launch directly below.`;
    } else {
      topCta.textContent = 'Retry Save';
      openPanelBtn.style.display = 'inline-flex';
      drawer.className = 'drawer is-open';
      drawerStatus.textContent = 'Could not save to Referral Scout — refresh this tab and retry, or copy the pitch below.';
    }

    if (bottomBtn) {
      bottomBtn.disabled = busy;
      bottomBtn.setAttribute('aria-busy', String(busy));
      bottomBtn.className = state === 'saved' ? 'btn is-saved' : state === 'error' ? 'btn is-error' : 'btn';
      const span = bottomBtn.querySelector('span:last-child');
      if (span) {
        span.textContent =
          state === 'saving'
            ? 'Saving…'
            : state === 'saved'
              ? appliedDone
                ? 'Applied ✓'
                : 'Saved & Ready ✓'
              : state === 'error'
                ? 'Retry Save'
                : idleCtaLabel;
      }
    }
  }

  async function triggerPitchAndSave(): Promise<void> {
    if (state === 'saving') return;
    if (state === 'saved') {
      drawerOpen = !drawerOpen;
      syncUi();
      return;
    }
    // The draft opens the moment the button is pressed. Saving runs behind it, so a slow or sleeping service worker
    // never leaves the person staring at "Saving…" with nothing to read.
    drawerOpen = true;
    state = 'saving';
    openHint = '';
    // Copy inside the click, before any await: Chrome only allows clipboard writes during the user gesture.
    const copied: Promise<boolean> = navigator.clipboard
      ? navigator.clipboard
          .writeText(pitchDraft)
          .then(() => true)
          .catch(() => false)
      : Promise.resolve(false);
    syncUi();

    const res = await Promise.race([
      send<{ saved?: unknown }>({ kind: 'network.remember', action: 'save', item: buildItemPayload() }).catch(() => null),
      new Promise<null>(resolve => window.setTimeout(() => resolve(null), SAVE_TIMEOUT_MS)),
    ]);
    lastCopied = await copied;
    state = res?.saved ? 'saved' : 'error';
    syncUi();
  }

  function dismiss(): void {
    spotlightHost.remove();
    bottomHost?.remove();
  }

  topCta.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    void triggerPitchAndSave();
  });

  openPanelBtn.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    void (async () => {
      const reply = await send<{ ok?: boolean; opened?: boolean; needsToolbarClick?: boolean }>({
        type: 'HUD_ACTION_OPEN_SIDEPANEL',
      }).catch(() => null);
      if (reply?.needsToolbarClick || !reply?.opened) {
        openHint = 'Saved — click the Referral Scout extension icon in your browser toolbar to open the Side Panel.';
        syncUi();
      }
    })();
  });

  dismissBtn.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    dismiss();
  });

  if (bottomBtn) {
    bottomBtn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      void triggerPitchAndSave();
    });
  }

  /* Mount Spotlight right between the author header and the post body, never above social context/author card. */
  if (!root.querySelector(SPOTLIGHT_TAG)) {
    const mount = findBodyMountPoint(root, menu, bodyText);
    if (mount) mount.node.insertAdjacentElement(mount.position, spotlightHost);
    else root.prepend(spotlightHost);
  }
  if (bottomHost && actionBar && !actionBar.querySelector(BOTTOM_TAG)) {
    actionBar.append(bottomHost);
  }

  syncUi();
  return { spotlightHost, bottomHost, spotlightRoot, bottomRoot, triggerPitchAndSave, dismiss };
}

export function consider(menu: Element, userContext?: FeedUserContext | null): HiringPostMountHandle | null {
  const root = postRoot(menu);
  if (!root || seen.has(root)) return null;
  seen.add(root);
  if (root.querySelector(SPOTLIGHT_TAG)) return null;

  const author = authorOf(menu);
  const { bodyText, authorHeadline } = extractPostParts(root, author);
  const post = parseHiringPost({ text: bodyText, authorName: author, authorHeadline });
  if (!post) return null;

  return mountHiringPostUi(
    root,
    post,
    { author, permalink: postPermalink(root, bodyText), profile: authorProfile(root) },
    menu,
    userContext,
  );
}

/** Only parse posts that are near the viewport; a 200-post scroll should never parse 200 posts at once. */
let watcher: IntersectionObserver | undefined;
function scan(): void {
  if (document.hidden) return;
  for (const menu of document.querySelectorAll(POST_MENU)) {
    const root = postRoot(menu);
    if (!root || seen.has(root)) continue;
    if (watcher) watcher.observe(root);
    else {
      void getFeedUserContext().then(ctx => consider(menu, ctx));
    }
  }
}

export function startHiringPostCapture(): void {
  void getFeedUserContext();
  if (typeof IntersectionObserver === 'function') {
    watcher = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          watcher?.unobserve(entry.target);
          const menu = entry.target.querySelector(POST_MENU);
          if (menu) {
            void getFeedUserContext().then(ctx => consider(menu, ctx));
          }
        }
      },
      { rootMargin: '200px' },
    );
    teardown.push(() => watcher?.disconnect());
  }

  let pending = 0;
  const debounced = (): void => {
    if (pending) return;
    pending = window.setTimeout(() => {
      pending = 0;
      scan();
    }, 400);
  };
  const observer = new MutationObserver(debounced);
  observer.observe(document.body, { childList: true, subtree: true });
  teardown.push(
    () => observer.disconnect(),
    () => (pending ? clearTimeout(pending) : undefined),
  );

  let href = location.href;
  const onNavigate = (): void => {
    if (location.href === href) return;
    href = location.href;
    cachedUserContextPromise = null;
    debounced();
  };
  addEventListener('popstate', onNavigate);
  const onVisible = (): void => {
    if (!document.hidden) debounced();
  };
  document.addEventListener('visibilitychange', onVisible);
  teardown.push(
    () => removeEventListener('popstate', onNavigate),
    () => document.removeEventListener('visibilitychange', onVisible),
  );

  addEventListener('pagehide', () => {
    while (teardown.length) teardown.pop()?.();
  });
  scan();
}
