/*
 * "Save & Pitch" on LinkedIn feed hiring posts.
 *
 * Why this is built the way it is: LinkedIn's 2026 feed has no stable selectors. Every class name is hashed and
 * every `componentkey` is a bare UUID — verified on the live feed, where a scan for any class starting `feed`,
 * `update` or `social` returns nothing at all. So detection anchors on accessibility labels, which are stable
 * because they are user-facing: `Open control menu for post by <Author>` identifies a post and names its author,
 * and `Comment` marks the action bar the pill sits in.
 *
 * Memory discipline, matching the governor work: one debounced observer scoped to the feed container (childList
 * and subtree only, never attributes), a WeakSet so a post is processed once however often it re-renders, an
 * IntersectionObserver so only posts near the viewport are parsed, and full teardown on pagehide. Scrolling a
 * long feed must not accumulate anything.
 */
import { send } from './dom';
import { hiringPostOpener } from '../shared/referral';
import { parseHiringPost, summariseHiringPost, type HiringPost } from '../parsers/hiring-post';

const POST_MENU = '[aria-label^="Open control menu for post by"]';
const COMMENT_BTN = '[aria-label="Comment"]';
const FONT = "font:600 12px/1.3 system-ui,-apple-system,'Segoe UI',sans-serif;box-sizing:border-box";

/** Posts already looked at. A WeakSet so a removed post is collectable the moment LinkedIn drops it. */
const seen = new WeakSet<HTMLElement>();
const teardown: (() => void)[] = [];

const authorOf = (menu: Element): string =>
  (menu.getAttribute('aria-label') ?? '').replace(/^Open control menu for post by\s*/i, '').trim();

/** The post block: the nearest ancestor of the control menu that also holds the action bar. */
function postRoot(menu: Element): HTMLElement | null {
  for (let c = menu.parentElement, depth = 0; c && depth < 16; c = c.parentElement, depth++) {
    if (c.querySelector(COMMENT_BTN)) return c;
  }
  return null;
}

/**
 * Everything the person can read in the post, with the action-bar chrome left out.
 *
 * This reads the LIVE node, never a clone. `innerText` is layout-dependent, so a detached clone returns nothing
 * and the fallback to `textContent` concatenates the whole post into a single line. Measured on the real feed:
 * live roots gave 24-29 lines, their clones gave 1. The parser is line-aware -- `Role:` and `Company:` are read
 * per line -- so a one-line post yields junk like `role: "ML /"` and drops every highlight. Button text is
 * dropped by line instead, which is what cloning was for.
 */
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

function postPermalink(root: HTMLElement): string {
  const link = [...root.querySelectorAll<HTMLAnchorElement>('a[href*="/feed/update/"], a[href*="/posts/"]')][0];
  const href = link?.href ?? '';
  return href ? href.split('?')[0]! : '';
}

function authorProfile(root: HTMLElement): string {
  const link = [...root.querySelectorAll<HTMLAnchorElement>('a[href*="/in/"]')][0];
  const href = link?.href ?? '';
  return href ? href.split('?')[0]! : '';
}

/**
 * The pill, plus a hover preview.
 *
 * The feed is the person's own space, so the resting state is one small button and nothing else. The preview
 * appears on hover and shows exactly what was parsed — role, company, duration, stipend, and how the poster asked
 * people to apply — so nobody has to click to find out what the extension thinks it found. Anything richer than
 * that belongs in the side panel, where there is room for it.
 */
function buildPill(post: HiringPost, context: { author: string; permalink: string; profile: string }): HTMLElement {
  const host = document.createElement('referral-scout-hiring');
  const root = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(':host{display:inline-block;position:relative;vertical-align:middle;margin-left:4px}');
  root.adoptedStyleSheets = [sheet];

  const pill = document.createElement('button');
  pill.type = 'button';
  pill.textContent = 'Save & Pitch';
  pill.style.cssText = `${FONT};border:1px solid #0b57d0;background:#fff;color:#0b57d0;border-radius:999px;padding:5px 11px;cursor:pointer`;

  const preview = document.createElement('div');
  preview.style.cssText = `${FONT};font-weight:500;display:none;position:absolute;bottom:calc(100% + 8px);left:0;width:270px;background:#fff;color:#1f2937;border:1px solid #d5dbe5;border-radius:10px;padding:9px 11px;box-shadow:0 8px 24px rgba(15,23,42,.18);z-index:2147483000;text-align:left`;
  const channelWord: Record<string, string> = {
    dm: 'They asked for a DM',
    email: `Email: ${post.email || 'address in post'}`,
    link: 'Apply via the link in the post',
    comment: 'They asked for a comment',
    unknown: 'No apply method stated',
  };
  for (const [weight, text] of [
    ['700', summariseHiringPost(post)],
    ['500', channelWord[post.channel] ?? ''],
    ['500', 'Saves to Saved and copies a first-line pitch.'],
  ] as const) {
    if (!text) continue;
    const line = document.createElement('div');
    line.style.cssText = `font-weight:${weight};margin-bottom:3px;${weight === '500' ? 'color:#64748b' : ''}`;
    line.textContent = text;
    preview.append(line);
  }
  const show = (on: boolean) => () => {
    preview.style.display = on ? 'block' : 'none';
  };
  host.addEventListener('mouseenter', show(true));
  host.addEventListener('mouseleave', show(false));
  pill.addEventListener('focus', show(true));
  pill.addEventListener('blur', show(false));

  pill.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    void (async () => {
      pill.disabled = true;
      pill.textContent = 'Saving…';
      const title = post.role || `Hiring post by ${context.author}`;
      const ok = await send({
        kind: 'network.remember',
        action: 'save',
        item: {
          type: 'post',
          url: context.permalink,
          title,
          subtitle: summariseHiringPost(post),
          ...(post.company ? { company: post.company } : {}),
          note: [context.author, context.profile, post.email, post.applyUrl].filter(Boolean).join(' · ').slice(0, 300),
        },
      })
        .then(() => true)
        .catch(() => false);
      const pitch = hiringPostOpener({
        me: '',
        authorFirstName: context.author.split(/\s+/)[0] ?? context.author,
        post: { role: post.role, company: post.company, highlights: post.highlights, channel: post.channel },
      });
      const copied = await navigator.clipboard
        .writeText(pitch)
        .then(() => true)
        .catch(() => false);
      pill.textContent = ok ? (copied ? 'Saved · pitch copied' : 'Saved') : 'Could not save';
      pill.style.borderColor = ok ? '#0a7c42' : '#b42318';
      pill.style.color = ok ? '#0a7c42' : '#b42318';
    })();
  });

  root.append(pill, preview);
  return host;
}

function consider(menu: Element): void {
  const root = postRoot(menu);
  if (!root || seen.has(root)) return;
  seen.add(root);
  const post = parseHiringPost({ text: postText(root), authorName: authorOf(menu) });
  if (!post) return;
  const bar = root.querySelector(COMMENT_BTN)?.parentElement;
  if (!bar || bar.querySelector('referral-scout-hiring')) return;
  bar.append(buildPill(post, { author: authorOf(menu), permalink: postPermalink(root), profile: authorProfile(root) }));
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
  // childList only: attribute noise on a feed is constant and watching it would wake this on every hover.
  // The container is the body rather than `main`, because `main` does not exist yet at document_idle on a cold
  // load and LinkedIn swaps it out on in-app navigation -- either way an observer bound to it goes deaf.
  const observer = new MutationObserver(debounced);
  observer.observe(document.body, { childList: true, subtree: true });
  teardown.push(
    () => observer.disconnect(),
    () => (pending ? clearTimeout(pending) : undefined),
  );

  // LinkedIn is a single-page app: a click through to the feed changes the URL without reloading the script,
  // and `scan()` bails while the tab is hidden, so both need an explicit nudge.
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
