/*
 * In-feed Hiring Post Opportunity Spotlight Bar & Bottom Action Mirror (`src/content/hiring-post.ts`).
 *
 * LinkedIn's 2026 feed hashes class names and `componentkey` values, so detection anchors on accessible labels
 * (`Open control menu for post by <Author>` at the header, `Comment` in the footer action bar).
 *
 * Visual & UX architecture:
 * - Top-of-Post Opportunity Spotlight Bar (F-pattern eye anchor): injected directly under the post author header
 *   using closed Shadow DOM so opportunities are recognizable within 0.5s with Role, Company, Apply Channel,
 *   author rules/warnings, an unmistakable Referral Scout Indigo primary CTA (`Pitch & Save →`), and Dismiss (`×`).
 * - Sticky Bottom Action Mirror (long posts height > 420px or > 420 chars): synchronized high-contrast Indigo
 *   pill (`RS • Pitch & Save →`) in the footer action bar so users scrolling to the bottom still have 1-tap access.
 * - Inline Confirmation & Draft Preview Drawer: expands inside the Spotlight Bar right after click to show saved
 *   confirmation, warning reminders, editable tailored pitch, 1-click Copy, and Open Panel/Workbench launch.
 *
 * Memory & DOM discipline: WeakSet per processed post root, IntersectionObserver near viewport only, debounced
 * childList-only MutationObserver, event isolation (`stopPropagation`), and full teardown on `pagehide`.
 */
import { send } from './dom';
import { hiringPostOpener } from '../shared/referral';
import { formatSpotlightSummary, parseHiringPost, summariseHiringPost, type HiringPost } from '../parsers/hiring-post';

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

export function postText(root: HTMLElement): string {
  const raw = root.innerText || root.textContent || '';
  return raw
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0 && !CHROME_LINE.test(line))
    .join('\n')
    .trim();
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

/** Finds the post header container below `menu` so the Spotlight Strip lands cleanly above body text. */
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

const isLongPost = (root: HTMLElement, rawText: string): boolean => {
  const height = root.getBoundingClientRect?.().height ?? 0;
  return height > LONG_POST_HEIGHT_PX || rawText.length > LONG_POST_TEXT_CHARS;
};

const SPOTLIGHT_CSS = `
:host{display:block;margin:8px 12px 6px;${FONT};color:#1e1b4b}
*{box-sizing:border-box}
.strip{background:linear-gradient(135deg,#eef2ff 0%,#f5f3ff 100%);border:1px solid #c7d2fe;border-left:3.5px solid #4f46e5;border-radius:10px;padding:9px 11px;box-shadow:0 2px 8px rgba(79,70,229,.09);transition:border-color .15s ease,box-shadow .15s ease}
.strip.is-saved{border-color:#a7f3d0;border-left-color:#0b7a52;background:linear-gradient(135deg,#ecfdf5 0%,#f0fdf4 100%);box-shadow:0 2px 8px rgba(11,122,82,.08)}
.strip.is-error{border-color:#fecaca;border-left-color:#b42318;background:#fef2f2}
.row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.left{display:flex;align-items:center;gap:9px;min-width:0;flex:1 1 220px}
.badge-rs{width:24px;height:24px;border-radius:6px;background:#4f46e5;color:#fff;font-weight:800;font-size:11px;letter-spacing:-.02em;display:grid;place-items:center;flex:0 0 auto;box-shadow:0 1px 3px rgba(79,70,229,.35)}
.strip.is-saved .badge-rs{background:#0b7a52;box-shadow:0 1px 3px rgba(11,122,82,.3)}
.info{min-width:0;flex:1}
.headline-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.kicker{font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#4f46e5}
.strip.is-saved .kicker{color:#0b7a52}
.headline{font-size:12.5px;font-weight:700;color:#1e1b4b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:340px}
.channel-pill{display:inline-flex;align-items:center;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:700;background:#e0e7ff;color:#3730a3;border:1px solid #c7d2fe}
.strip.is-saved .channel-pill{background:#d1fae5;color:#065f46;border-color:#a7f3d0}
.meta{font-size:11.5px;color:#4338ca;margin-top:2px;font-weight:500}
.warning-chip{margin-top:6px;padding:5px 8px;border-radius:7px;background:#fef3c7;border:1px solid #f59e0b;color:#92400e;font-size:11.5px;font-weight:600;line-height:1.35}
.actions{display:flex;align-items:center;gap:6px;flex:0 0 auto}
.cta{border:0;border-radius:9999px;background:#4f46e5;color:#fff;font-weight:700;font-size:12px;line-height:1;padding:8px 13px;cursor:pointer;box-shadow:0 2px 6px rgba(79,70,229,.28);transition:background-color .15s ease,transform .1s ease}
.cta:hover:not(:disabled){background:#4338ca;transform:translateY(-1px)}
.cta:active:not(:disabled){transform:translateY(0)}
.cta:focus-visible,.ghost:focus-visible,.dismiss:focus-visible{outline:2px solid #4f46e5;outline-offset:2px}
.cta:disabled{opacity:.72;cursor:wait}
.strip.is-saved .cta{background:#0b7a52;box-shadow:0 2px 6px rgba(11,122,82,.25)}
.strip.is-saved .cta:hover:not(:disabled){background:#096543}
.ghost{border:1px solid #c7d2fe;border-radius:9999px;background:#fff;color:#3730a3;font-weight:600;font-size:11.5px;padding:6px 10px;cursor:pointer}
.ghost:hover{background:#eef2ff}
.dismiss{border:0;background:transparent;color:#64748b;width:24px;height:24px;border-radius:6px;font-size:15px;line-height:1;cursor:pointer;display:grid;place-items:center}
.dismiss:hover{background:rgba(99,102,241,.12);color:#1e1b4b}
.drawer{display:none;margin-top:8px;padding-top:8px;border-top:1px dashed #c7d2fe}
.strip.is-saved .drawer{border-top-color:#a7f3d0}
.drawer.is-open{display:block}
.drawer-status{font-size:11.5px;font-weight:600;color:#065f46;margin-bottom:5px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.strip.is-error .drawer-status{color:#991b1b}
.draft{width:100%;font:500 12px/1.4 system-ui,-apple-system,'Segoe UI',sans-serif;border:1px solid #cbd5e1;border-radius:8px;padding:7px 9px;background:#fff;color:#0f172a;resize:vertical;min-height:54px}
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
): HiringPostMountHandle {
  const firstName = context.author.split(/\s+/)[0] || context.author || 'there';
  const defaultPitch = hiringPostOpener({
    me: '',
    authorFirstName: firstName,
    post: { role: post.role, company: post.company, highlights: post.highlights, channel: post.channel },
  });
  const summary = formatSpotlightSummary(post, context.author);
  const longPost = isLongPost(root, postText(root));

  let state: 'idle' | 'saving' | 'saved' | 'error' = 'idle';
  let pitchDraft = defaultPitch;
  let lastCopied = false;
  let openHint = '';

  /* ---------- Spotlight Bar (Top of Post F-Pattern Anchor) ---------- */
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
  const kicker = document.createElement('span');
  kicker.className = 'kicker';
  kicker.textContent = 'Hiring Post';
  const headline = document.createElement('span');
  headline.className = 'headline';
  headline.textContent = summary.headline;
  const methodPill = document.createElement('span');
  methodPill.className = 'channel-pill';
  methodPill.textContent = summary.actionLabel;
  headlineRow.append(kicker, headline, methodPill);
  info.append(headlineRow);

  if (summary.meta) {
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = summary.meta;
    info.append(meta);
  }
  left.append(monogram, info);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const topCta = document.createElement('button');
  topCta.type = 'button';
  topCta.className = 'cta';
  topCta.textContent = 'Pitch & Save →';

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

  if (post.warning) {
    const warn = document.createElement('div');
    warn.className = 'warning-chip';
    warn.textContent = `⚠ Author rule: ${post.warning}`;
    strip.append(warn);
  }

  /* Inline post-click confirmation + pitch editor drawer */
  const drawer = document.createElement('div');
  drawer.className = 'drawer';
  const drawerStatus = document.createElement('div');
  drawerStatus.className = 'drawer-status';
  const pitchBox = document.createElement('textarea');
  pitchBox.className = 'draft';
  pitchBox.rows = 2;
  pitchBox.value = pitchDraft;
  pitchBox.setAttribute('aria-label', 'Draft DM pitch');
  pitchBox.addEventListener('input', () => {
    pitchDraft = pitchBox.value;
  });
  for (const ev of ['click', 'keydown', 'keyup', 'input'] as const) {
    pitchBox.addEventListener(ev, e => e.stopPropagation());
  }

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'ghost';
  copyBtn.textContent = 'Copy pitch';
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
        if (state === 'saved') copyBtn.textContent = 'Copy pitch';
      }, 2000);
    })();
  });

  const drawerBar = document.createElement('div');
  drawerBar.className = 'drawer-bar';
  const workbenchBtn = document.createElement('button');
  workbenchBtn.type = 'button';
  workbenchBtn.className = 'ghost';
  workbenchBtn.textContent = 'Open in Jobs Workbench →';
  workbenchBtn.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    void send({ type: 'HUD_ACTION_OPEN_WORKBENCH', route: 'jobs' }).catch(() => undefined);
  });
  drawerBar.append(copyBtn, workbenchBtn);
  drawer.append(drawerStatus, pitchBox, drawerBar);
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
    labelSpan.textContent = 'Pitch & Save →';
    bottomBtn.append(dot, labelSpan);

    const tip = document.createElement('div');
    tip.className = 'tip';
    const tipTitle = document.createElement('div');
    tipTitle.className = 'tip-title';
    tipTitle.textContent = summariseHiringPost(post) || summary.headline;
    const tipMeta = document.createElement('div');
    tipMeta.className = 'tip-meta';
    tipMeta.textContent = summary.actionLabel;
    tip.append(tipTitle, tipMeta);
    if (post.warning) {
      const tipWarn = document.createElement('div');
      tipWarn.className = 'tip-warn';
      tipWarn.textContent = `⚠ ${post.warning}`;
      tip.append(tipWarn);
    }
    const tipSub = document.createElement('div');
    tipSub.className = 'tip-sub';
    tipSub.textContent = 'Saves to Jobs & Saved and copies an opener tailored to this post.';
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
    strip.className = state === 'saved' ? 'strip is-saved' : state === 'error' ? 'strip is-error' : 'strip';

    if (state === 'idle') {
      topCta.textContent = 'Pitch & Save →';
      openPanelBtn.style.display = 'none';
      drawer.className = 'drawer';
    } else if (state === 'saving') {
      topCta.textContent = 'Saving…';
    } else if (state === 'saved') {
      topCta.textContent = 'Saved & Draft Ready ✓';
      openPanelBtn.style.display = 'inline-flex';
      drawer.className = 'drawer is-open';
      drawerStatus.textContent = openHint
        ? openHint
        : lastCopied
          ? 'Saved to Jobs & Saved ✓ — Pitch copied to clipboard (ready to paste in DM).'
          : 'Saved to Jobs & Saved ✓ — Copy or edit your pitch below.';
    } else {
      topCta.textContent = 'Retry Pitch & Save';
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
              ? 'Saved & Draft Ready ✓'
              : state === 'error'
                ? 'Retry Save'
                : 'Pitch & Save →';
      }
    }
  }

  async function triggerPitchAndSave(): Promise<void> {
    if (state === 'saving') return;
    if (state === 'saved') {
      drawer.classList.toggle('is-open');
      return;
    }
    state = 'saving';
    openHint = '';
    syncUi();

    const title = post.role || `Hiring post${post.company ? ` at ${post.company}` : context.author ? ` by ${context.author}` : ''}`;
    const res = await send<{ saved?: unknown }>({
      kind: 'network.remember',
      action: 'save',
      item: {
        type: 'post',
        url: context.permalink,
        title,
        subtitle: summariseHiringPost(post),
        ...(post.company ? { company: post.company } : {}),
        ...(context.author ? { author: context.author } : {}),
        ...(context.profile ? { authorProfile: context.profile } : {}),
        applyChannel: post.channel,
        applyMethodLabel: post.applyMethodLabel,
        ...(post.warning ? { warning: post.warning.slice(0, 300) } : {}),
        pitch: pitchDraft.slice(0, 600),
        ...(post.email ? { email: post.email } : {}),
        ...(post.applyUrl ? { applyUrl: post.applyUrl } : {}),
        note: [context.author, context.profile, post.email, post.applyUrl].filter(Boolean).join(' · ').slice(0, 300),
      },
    }).catch(() => null);

    lastCopied = await navigator.clipboard
      ?.writeText(pitchDraft)
      .then(() => true)
      .catch(() => false);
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

  /* Mount Spotlight cleanly under post header, keeping LinkedIn native controls untouched. */
  if (!root.querySelector(SPOTLIGHT_TAG)) {
    const headerAnchor = menu ? findHeaderBlock(root, menu) : null;
    if (headerAnchor) headerAnchor.insertAdjacentElement('afterend', spotlightHost);
    else root.prepend(spotlightHost);
  }
  if (bottomHost && actionBar && !actionBar.querySelector(BOTTOM_TAG)) {
    actionBar.append(bottomHost);
  }

  syncUi();
  return { spotlightHost, bottomHost, spotlightRoot, bottomRoot, triggerPitchAndSave, dismiss };
}

export function consider(menu: Element): HiringPostMountHandle | null {
  const root = postRoot(menu);
  if (!root || seen.has(root)) return null;
  seen.add(root);
  if (root.querySelector(SPOTLIGHT_TAG)) return null;

  const text = postText(root);
  const author = authorOf(menu);
  const post = parseHiringPost({ text, authorName: author });
  if (!post) return null;

  return mountHiringPostUi(root, post, { author, permalink: postPermalink(root, text), profile: authorProfile(root) }, menu);
}

/** Only parse posts that are near the viewport; a 200-post scroll should never parse 200 posts at once. */
let watcher: IntersectionObserver | undefined;
function scan(): void {
  if (document.hidden) return;
  for (const menu of document.querySelectorAll(POST_MENU)) {
    const root = postRoot(menu);
    if (!root || seen.has(root)) continue;
    if (watcher) watcher.observe(root);
    else consider(menu);
  }
}

export function startHiringPostCapture(): void {
  if (typeof IntersectionObserver === 'function') {
    watcher = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          watcher?.unobserve(entry.target);
          const menu = entry.target.querySelector(POST_MENU);
          if (menu) consider(menu);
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
