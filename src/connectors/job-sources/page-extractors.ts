/**
 * Readers that run inside a job site's own page, injected with `chrome.scripting.executeScript({ func })`.
 *
 * Each exported function is passed to the browser by source text, so it must be completely self-contained: no
 * imports, no module-level helpers, nothing from outside its own body. That is why the helpers are repeated inside
 * each one. The same functions are exercised by the unit tests against markup captured from the live sites, which is
 * what keeps "self-contained" honest.
 *
 * Every reader works in layers, most specific first, so one site redesign degrades a source instead of breaking it:
 *   1. the site's own card markup, as captured from the live site;
 *   2. structured data the site publishes for search engines (schema.org ItemList / JobPosting);
 *   3. a generic pass over links whose address looks like that site's job page.
 * Nothing is clicked, typed or submitted. These read what is already on screen.
 */

/** A card as read from a results page, before the background normalises it. Plain data only: it crosses a process. */
export interface PageCard {
  id?: string;
  title: string;
  company: string;
  location?: string;
  url: string;
  posted?: string;
  salary?: string;
  experience?: string;
  snippet?: string;
}

export interface PageReadout {
  cards: PageCard[];
  /** The page shows a sign-in prompt in its header, or redirected to a sign-in page. */
  signedOut: boolean;
  /** The page shows signs of a signed-in member (account menu, profile link, sign-out link). */
  signedIn: boolean;
  /** A bot check or access-denied page was served instead of results. */
  blocked: boolean;
  /** The page is still rendering results; try again shortly. */
  pending: boolean;
  /**
   * The cards came only from the page's structured data (titles and links, usually no company or place), because the
   * site's own result cards had not been drawn yet. Worth reading again shortly for the full cards.
   */
  partial?: boolean;
}

export function readJobSitePage(siteId: string): PageReadout {
  const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
  const text = (root: ParentNode | null | undefined, selectors: string[]): string => {
    if (!root) return '';
    for (const sel of selectors) {
      const el = root.querySelector(sel);
      const t = clean(el?.getAttribute('title') || el?.textContent);
      if (t) return t;
    }
    return '';
  };
  const abs = (href: string | null | undefined): string => {
    try {
      return new URL(href ?? '', location.href).href;
    } catch {
      return '';
    }
  };
  // A real browser gives a hidden element no boxes; jsdom (the tests) gives every element none, so it is trusted there.
  const visible = (el: Element): boolean => el.getClientRects().length > 0 || /jsdom/i.test(navigator.userAgent);

  /* ---------- sign-in and block detection ---------- */
  const bodyText = clean(document.body?.innerText ?? document.body?.textContent).slice(0, 4000);
  const blocked =
    /^(just a moment|access denied|attention required|security check)/i.test(document.title) ||
    /\b(verify you are (a )?human|humans only|unusual traffic|are you a robot|press (&|and) hold)\b/i.test(bodyText.slice(0, 1500));
  const signInPath = /\/(n?login|signin|sign-in|auth|account\/login|profile\/login)/i.test(location.pathname);
  const header = document.querySelector('header, [role="banner"], nav, .nI-gNb-header, #gnav-main-container, .navbar') ?? document.body;
  const promptRe = /^(log ?in|sign ?in|login\s*\/\s*register|candidate login|jobseeker login|log in \/ sign up)$/i;
  const prompts = header ? [...header.querySelectorAll('a, button')].filter(el => promptRe.test(clean(el.textContent)) && visible(el)) : [];
  // Only markers a signed-out visitor never sees. Links such as Instahyre's /candidate/ appear on public pages too.
  const accountSelectors = [
    'a[href*="logout" i]',
    'a[href*="signout" i]',
    'a[href*="sign-out" i]',
    'a[href*="/mnjuser/"]',
    '.nI-gNb-drawer__icon',
    '.nI-gNb-info',
    '#AccountMenu',
    '[data-gnav-element-name="AccountMenu"]',
    '[data-test="user-menu"]',
    '[aria-label*="account menu" i]',
    '[aria-label*="profile menu" i]',
  ];
  const signedIn = !blocked && accountSelectors.some(sel => !!document.querySelector(sel));
  const signedOut = !blocked && !signedIn && (signInPath || prompts.length > 0);

  /* ---------- structured data ---------- */
  const ldItems: { url: string; name: string }[] = [];
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const raw = JSON.parse(s.textContent || 'null') as unknown;
      const roots = Array.isArray(raw) ? raw : [raw];
      for (const root of roots) {
        const nodes = (root as { '@graph'?: unknown[] })?.['@graph'] ?? [root];
        for (const node of nodes as Record<string, unknown>[]) {
          if (node?.['@type'] === 'ItemList' && Array.isArray(node.itemListElement))
            for (const item of node.itemListElement as Record<string, unknown>[]) {
              const url = typeof item.url === 'string' ? item.url : '';
              const name = typeof item.name === 'string' ? item.name : '';
              if (url && name) ldItems.push({ url: abs(url), name: clean(name) });
            }
        }
      }
    } catch {
      /* malformed block: skip */
    }
  }

  /* ---------- site readers ---------- */
  const cards: PageCard[] = [];
  const push = (c: PageCard): void => {
    if (!c.title || !c.url) return;
    if (cards.some(x => x.url === c.url)) return;
    cards.push({
      ...c,
      title: c.title.slice(0, 200),
      company: c.company.slice(0, 160),
      ...(c.snippet ? { snippet: c.snippet.slice(0, 400) } : {}),
    });
  };

  if (siteId === 'naukri') {
    for (const card of document.querySelectorAll('.srp-jobtuple-wrapper, article.jobTuple, .cust-job-tuple')) {
      const a = card.querySelector<HTMLAnchorElement>('a.title, a[href*="/job-listings-"]');
      if (!a) continue;
      const url = abs(a.getAttribute('href')).split('?')[0]!;
      push({
        id: card.getAttribute('data-job-id') ?? /-(\d{9,})$/.exec(url)?.[1] ?? '',
        title: clean(a.getAttribute('title') || a.textContent),
        company: text(card, ['a.comp-name', '.comp-name', '.companyInfo a']),
        location: text(card, ['.locWdth', '.loc-wrap', '.location']),
        experience: text(card, ['.expwdth', '.exp-wrap']),
        salary: text(card, ['.sal-wrap span[title]', '.sal-wrap', '.salary']),
        posted: text(card, ['.job-post-day', '.type br + span', '.jobTupleFooter .fleft']),
        snippet: text(card, ['.job-desc', '.job-description']),
        url,
      });
    }
  } else if (siteId === 'indeed') {
    for (const card of document.querySelectorAll('.job_seen_beacon, li .cardOutline, [data-testid="slider_item"]')) {
      const a = card.querySelector<HTMLAnchorElement>('a[data-jk], h2.jobTitle a, h3.jobTitle a');
      const jk = a?.getAttribute('data-jk') ?? /[?&]jk=([a-f0-9]+)/i.exec(a?.getAttribute('href') ?? '')?.[1];
      if (!a || !jk) continue;
      push({
        id: jk,
        title: clean(card.querySelector('[id^="jobTitle-"], .jobTitle span[title]')?.textContent || a.textContent),
        company: text(card, ['[data-testid="company-name"]', '.companyName']),
        location: text(card, ['[data-testid="text-location"]', '.companyLocation']),
        salary: text(card, ['.salary-snippet-container', '[data-testid="attribute_snippet_testid"]']),
        posted: text(card, ['[data-testid="myJobsStateDate"]', '.date']),
        snippet: text(card, ['[data-testid="belowJobSnippet"]', '.job-snippet']),
        url: `${location.origin}/viewjob?jk=${jk}`,
      });
    }
  } else if (siteId === 'foundit') {
    for (const card of document.querySelectorAll('.cardContainer, .srpResultCardContainer > div[id]')) {
      const id = card.getAttribute('id') ?? '';
      const title = text(card, ['.jobTitle', '#jobCardTitle', 'h3']);
      if (!/^\d{5,}$/.test(id) || !title) continue;
      const company = text(card, ['.companyName p', '.companyName']);
      const where = text(card, ['.details.location', '.location']);
      const seo = [title, company, where.split(',')[0] ?? '']
        .join('-')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      push({
        id,
        title,
        company,
        location: where,
        experience: text(card, ['.experienceSalary .details']),
        posted: text(card, ['.jobAddedTime', '.timeText']),
        url: `https://www.foundit.in/job/${seo ? `${seo}-` : ''}${id}`,
      });
    }
  } else if (siteId === 'instahyre') {
    for (const card of document.querySelectorAll('.employer-block')) {
      const a = card.querySelector<HTMLAnchorElement>('a[href*="/job-"]');
      if (!a) continue;
      const url = abs(a.getAttribute('href'));
      const heading = text(card, ['.employer-job-name', '.company-name']);
      const [company, ...rest] = heading.split(' - ');
      push({
        id: /\/job-(\d+)-/.exec(url)?.[1] ?? '',
        title: clean(rest.join(' - ')) || heading,
        company: clean(company),
        location: text(card, ['.chip-location', '.employer-chips-location']),
        snippet: text(card, ['.employer-notes']),
        url,
      });
    }
  } else if (siteId === 'wellfound') {
    for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href^="/jobs/"], a[href*="wellfound.com/jobs/"]')) {
      const url = abs(a.getAttribute('href')).split('?')[0]!;
      const id = /\/jobs\/(\d+)/.exec(url)?.[1];
      if (!id) continue;
      let box: Element | null = a.parentElement;
      while (box && !box.querySelector('[data-testid="startup-header"], a[href^="/company/"] h2')) box = box.parentElement;
      const row = a.closest('div.min-h-\\[50px\\], div[class*="justify-between"]') ?? a.parentElement?.parentElement;
      const facts = row ? [...row.querySelectorAll('span')].map(s => clean(s.textContent)).filter(Boolean) : [];
      push({
        id,
        title: clean(a.textContent),
        company: text(box, ['[data-testid="startup-header"] h2', 'a[href^="/company/"] h2', 'h2']),
        location: facts.find(f => /•/.test(f) && !/₹|\$|equity/i.test(f)) ?? '',
        salary: facts.find(f => /₹|\$|equity/i.test(f)) ?? '',
        posted: facts.find(f => /\bago\b|today|yesterday/i.test(f)) ?? '',
        experience: facts.find(f => /years? of exp/i.test(f)) ?? '',
        url,
      });
    }
  } else if (siteId === 'cutshort') {
    for (const a of document.querySelectorAll<HTMLAnchorElement>('h2 a[href*="/job/"], a[href^="https://cutshort.io/job/"]')) {
      const url = abs(a.getAttribute('href')).split('?')[0]!;
      let box: Element | null = a.parentElement;
      for (let i = 0; i < 6 && box && !box.querySelector('a[href*="/company/"]'); i++) box = box.parentElement;
      push({
        id: /-([A-Za-z0-9]{6,})$/.exec(url)?.[1] ?? '',
        title: clean(a.textContent),
        company: text(box, ['a[href*="/company/"]']),
        location: '',
        url,
      });
    }
  } else if (siteId === 'glassdoor') {
    for (const card of document.querySelectorAll('li[data-test="jobListing"], li[data-jobid], [data-test="jobListing"]')) {
      const a = card.querySelector<HTMLAnchorElement>('a[data-test="job-title"], a[href*="/job-listing/"], a[href*="jobListingId="]');
      if (!a) continue;
      const url = abs(a.getAttribute('href')).split('#')[0]!;
      push({
        id: card.getAttribute('data-jobid') ?? /jobListingId=(\d+)/.exec(url)?.[1] ?? /JV_KO[^_]*_KE[^_]*_?(\d*)/.exec(url)?.[1] ?? '',
        title: clean(a.textContent),
        company: text(card, ['[class*="EmployerProfile_compactEmployerName"]', '[data-test="employer-name"]', '.employer-name']),
        location: text(card, ['[data-test="emp-location"]', '[data-test="location"]']),
        salary: text(card, ['[data-test="detailSalary"]']),
        posted: text(card, ['[data-test="job-age"]', '[data-test="listing-age"]']),
        url,
      });
    }
  }

  /* ---------- fallback: structured data titles, matched to links on the page ---------- */
  const partial = !cards.length && ldItems.length > 0;
  if (partial) {
    for (const item of ldItems) {
      // Instahyre and others write "Title at Company" when no separate company field exists.
      const m = /^(.*?)\s+at\s+(.+)$/i.exec(item.name);
      push({ title: m ? clean(m[1]) : item.name, company: m ? clean(m[2]) : '', url: item.url });
    }
  }

  const resultsShell =
    document.querySelector('.srp-jobtuple-wrapper, .job_seen_beacon, .cardContainer, .employer-block, [data-test="jobListing"]') ||
    /\b(\d[\d,]*)\s+(results|jobs?)\b/i.test(bodyText.slice(0, 1200));
  const pending = !cards.length && !blocked && !signedOut && document.readyState !== 'complete' && !resultsShell;
  return { cards: cards.filter(c => c.company || c.title), signedOut, signedIn, blocked, pending, ...(partial ? { partial } : {}) };
}

/**
 * Reads the description of one job page, for ranking. JobPosting structured data first (most boards publish it for
 * search engines), then each site's description container, then the largest block of prose on the page.
 */
export function readJobDescription(): { text: string; closed: boolean } {
  const clean = (s: string | null | undefined): string =>
    (s ?? '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim();
  let description = '';
  let closed = false;
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const raw = JSON.parse(s.textContent || 'null') as unknown;
      const nodes = (Array.isArray(raw) ? raw : [raw]).flatMap(n => (n as { '@graph'?: unknown[] })?.['@graph'] ?? [n]);
      for (const n of nodes as Record<string, unknown>[]) {
        if (n?.['@type'] !== 'JobPosting') continue;
        if (typeof n.description === 'string') description = clean(n.description);
        const until = typeof n.validThrough === 'string' ? Date.parse(n.validThrough) : NaN;
        if (Number.isFinite(until) && until < Date.now()) closed = true;
      }
    } catch {
      /* skip */
    }
  }
  if (description.length < 200) {
    const selectors = [
      '#jobDescriptionText',
      '.styles_JDC__dang-inner-html__h0K4t',
      '[class*="job-desc"]',
      '[class*="jobDescription"]',
      '[class*="JobDescription"]',
      '.job-description',
      '[data-test="jobDescriptionContent"]',
      '.description',
    ];
    for (const sel of selectors) {
      const t = clean(document.querySelector(sel)?.textContent);
      if (t.length > description.length) description = t;
      if (description.length > 400) break;
    }
  }
  if (description.length < 200) {
    let best = '';
    for (const el of document.querySelectorAll('article, section, main, div')) {
      const t = clean((el as HTMLElement).innerText ?? el.textContent);
      if (t.length > best.length && t.length < 20000 && el.querySelectorAll('a').length < 25) best = t;
    }
    if (best.length > description.length) description = best;
  }
  const body = clean(document.body?.textContent).slice(0, 5000);
  if (/no longer (accepting|available)|this job (has )?expired|job is closed|position has been filled/i.test(body)) closed = true;
  return { text: description.slice(0, 12000), closed };
}
