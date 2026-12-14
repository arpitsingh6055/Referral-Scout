/*
 * "Auto apply" beside LinkedIn's Easy Apply / Apply button, on a job's own page and on the job open in a search.
 *
 * The button is the extension's page auto-apply.html in a small frame (see ui/auto-apply.ts for why). Pressing it
 * starts the same fill as "Fill this application" in the side panel, in this tab, with nothing more to confirm.
 * This file only finds LinkedIn's button and keeps the frame next to it as LinkedIn redraws the page; it reads and
 * sends nothing.
 */
const MARK = 'data-rs-auto-apply';
const CARDS = '[componentkey^="job-card-component-ref-"], [data-job-id], .job-card-container, .jobs-search-results-list';

export type ApplyMode = 'easy' | 'external';

/** The job shown on this LinkedIn address: `/jobs/view/<title->id/` or a search with `currentJobId`. */
export function jobIdFromUrl(href: string): string {
  try {
    const u = new URL(href);
    if (!/(^|\.)linkedin\.com$/.test(u.hostname)) return '';
    return (
      /^\/jobs\/view\/(?:[^/?#]*-)?(\d+)/.exec(u.pathname)?.[1] ??
      (/^\d+$/.test(u.searchParams.get('currentJobId') ?? '') ? u.searchParams.get('currentJobId')! : '')
    );
  } catch {
    return '';
  }
}

const clean = (v: string | null | undefined): string => (v ?? '').replace(/\s+/g, ' ').trim();
const shown = (el: HTMLElement): boolean =>
  !el.closest('[hidden], [aria-hidden="true"]') && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';

/**
 * LinkedIn's own apply control for the open job, never one on a job card in the results list or a search filter.
 * The same words the fill itself looks for (content/apply.ts, openEasyApply and externalApply).
 */
export function findApplyControl(doc: Document = document): { control: HTMLElement; mode: ApplyMode } | null {
  const controls = [...doc.querySelectorAll<HTMLElement>('button, a')].filter(
    b =>
      !b.closest(`[${MARK}]`) &&
      !b.hasAttribute('aria-pressed') &&
      !b.closest(CARDS) &&
      !b.closest('[role="radiogroup"], [aria-label*="filter" i], .search-reusables__filter-list, [role="dialog"], form') &&
      shown(b),
  );
  const label = (b: HTMLElement): string => clean(b.getAttribute('aria-label'));
  const text = (b: HTMLElement): string => clean(b.textContent);
  const easy = controls.find(b => /^easy apply to\b/i.test(label(b))) ?? controls.find(b => /^easy apply$/i.test(text(b)));
  if (easy) return { control: easy, mode: 'easy' };
  const external =
    controls.find(b => /^apply on (the )?company('s)? (web)?site/i.test(label(b))) ??
    controls.find(b => /^apply( now)?$/i.test(label(b) || text(b)) && /\/safety\/go\/|\/redir\//.test(b.getAttribute('href') ?? '')) ??
    controls.find(b => /^apply to\b/i.test(label(b)) && /^apply( now)?$/i.test(text(b)));
  return external ? { control: external, mode: 'external' } : null;
}

/** The outermost wrapper that holds only LinkedIn's button, so the new one sits beside it in the same row. */
function anchorOf(control: HTMLElement): HTMLElement {
  let el = control;
  while (el.parentElement && el.parentElement.children.length === 1 && !/^(MAIN|BODY|SECTION|ARTICLE)$/.test(el.parentElement.tagName))
    el = el.parentElement;
  return el;
}

/** Puts the button next to LinkedIn's, or moves, replaces or removes it. Returns the frame when one is shown. */
export function placeAutoApply(
  doc: Document = document,
  href = location.href,
  pageUrl = chrome.runtime.getURL('auto-apply.html'),
): HTMLIFrameElement | null {
  const job = jobIdFromUrl(href);
  const found = job ? findApplyControl(doc) : null;
  const current = doc.querySelector<HTMLElement>(`[${MARK}]`);
  if (!found) {
    current?.remove();
    return null;
  }
  const anchor = anchorOf(found.control);
  const key = `${job}:${found.mode}`;
  if (current && current.getAttribute(MARK) === key && anchor.nextElementSibling === current) return current.querySelector('iframe');
  current?.remove();
  const box = doc.createElement('span');
  box.setAttribute(MARK, key);
  box.style.cssText = 'display:inline-flex;align-items:center;margin-left:8px;vertical-align:middle;flex:none';
  const frame = doc.createElement('iframe');
  frame.src = `${pageUrl}?mode=${found.mode}&job=${job}`;
  frame.title = 'Referral Scout: Auto apply';
  frame.setAttribute('allowtransparency', 'true');
  frame.style.cssText = 'border:0;width:150px;height:38px;background:transparent;color-scheme:normal;overflow:hidden';
  box.append(frame);
  anchor.after(box);
  return frame;
}

/** Keeps the button in place for the life of the tab: LinkedIn swaps the job and redraws without a page load. */
export function startAutoApplyButton(): void {
  const guard = globalThis as typeof globalThis & { __referralScoutAutoApply?: boolean };
  if (guard.__referralScoutAutoApply || window.top !== window) return;
  guard.__referralScoutAutoApply = true;
  const origin = new URL(chrome.runtime.getURL('')).origin;
  let queued = false;
  const check = (): void => {
    queued = false;
    try {
      placeAutoApply();
    } catch {
      /* the extension was reloaded: this old copy stops quietly */
    }
  };
  const later = (): void => {
    if (queued) return;
    queued = true;
    setTimeout(check, 400);
  };
  new MutationObserver(later).observe(document.body ?? document.documentElement, { childList: true, subtree: true });
  setInterval(later, 2000);
  later();
  // The frame asks to grow when it shows an error, so the message is not cut off.
  window.addEventListener('message', e => {
    const data = e.data as { rsAutoApply?: string; width?: number; height?: number } | null;
    if (e.origin !== origin || data?.rsAutoApply !== 'size') return;
    const frame = [...document.querySelectorAll<HTMLIFrameElement>(`[${MARK}] iframe`)].find(f => f.contentWindow === e.source);
    if (!frame) return;
    frame.style.width = `${Math.min(320, Math.max(150, Number(data.width) || 150))}px`;
    frame.style.height = `${Math.min(140, Math.max(38, Number(data.height) || 38))}px`;
  });
}
