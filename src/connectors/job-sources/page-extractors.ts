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
  /** The full description, when the results page itself carries it (Google, Unstop): no page load needed to rank it. */
  description?: string;
  /** Internship, Full-time, Part-time, as the board labels it. */
  type?: string;
  /** Where to apply, when the board names a different place than its own listing (Google's "Apply on …" links). */
  applyUrl?: string;
  /** The board that published it, when this is an aggregator (Google's "via Shine"). */
  via?: string;
  /** The last day to apply, as an ISO date, where the board shows one. */
  deadline?: string;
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
    /^\/(ddos|sorry)\//i.test(location.pathname) ||
    /bot-detection/i.test(location.search) ||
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
        // On an internship card the same slots hold "6 months duration" and "Starts in 1-3 months", which are not
        // experience or age. Only text that reads as years, or as an age, is kept.
        experience: [text(card, ['.expwdth', '.exp-wrap'])].filter(t => /\byrs?\b|\byears?\b|fresher/i.test(t))[0] ?? '',
        salary: text(card, ['.sal-wrap span[title]', '.sal-wrap', '.salary']),
        posted:
          [text(card, ['.job-post-day', '.type br + span', '.jobTupleFooter .fleft'])].filter(t =>
            /\bago\b|today|just now|yesterday|\d+\+? ?days?/i.test(t),
          )[0] ?? '',
        ...(/duration|starts in|stipend|unpaid/i.test(clean(card.textContent)) ? { type: 'Internship' } : {}),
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
      for (let i = 0; i < 8 && box && !/·[^·]*\b(years?|Posted)\b/.test(clean(box.textContent)); i++) box = box.parentElement;
      // The heading under the title names the employer. A recruiting agency's listing names the agency only after
      // "via", and taking the first company link read the agency as the employer.
      const headings = box
        ? [...box.querySelectorAll('h2, h3')].map(h => clean(h.textContent)).filter(h => h && h !== clean(a.textContent))
        : [];
      const agency = box ? /\bvia\b/i.test(clean(box.textContent)) : false;
      const employer = (headings[0] ?? '').replace(/^at\s+/i, '');
      const meta = box
        ? ([...box.querySelectorAll('div, span, p')]
            .map(e => clean(e.textContent))
            .find(t => /·/.test(t) && /\bPosted\b/.test(t) && t.length < 260) ?? '')
        : '';
      const parts = meta.split('·').map(clean).filter(Boolean);
      push({
        id: /-([A-Za-z0-9]{6,})$/.exec(url)?.[1] ?? '',
        title: clean(a.textContent),
        company: employer || (agency ? '' : text(box, ['a[href*="/company/"]'])),
        location: parts.find(p => !/\byears?\b|₹|\$|Posted|\/ ?yr/i.test(p)) ?? '',
        experience: parts.find(p => /\byears?\b/i.test(p)) ?? '',
        salary: parts.find(p => /₹|\$/.test(p)) ?? '',
        posted: (parts.find(p => /^Posted\b/i.test(p)) ?? '').replace(/^Posted\s+/i, ''),
        url,
      });
    }
  } else if (siteId === 'internshala') {
    for (const card of document.querySelectorAll('.individual_internship[internshipid], .individual_internship[jobid]')) {
      const a = card.querySelector<HTMLAnchorElement>('a.job-title-href, h2 a, h3 a');
      if (!a) continue;
      const url = abs(a.getAttribute('href') || card.getAttribute('data-href')).split('?')[0]!;
      const job = /\/job\/detail\//.test(url) || card.getAttribute('employment_type') === 'job';
      const facts = [...card.querySelectorAll('.row-1-item span, .row-1-item')].map(e => clean(e.textContent));
      const title = clean(a.textContent);
      push({
        id: card.getAttribute('internshipid') ?? card.getAttribute('jobid') ?? /(\d{6,})\/?$/.exec(url)?.[1] ?? '',
        // Internshala titles an internship by its field alone ("Product Management"); its own page reads it as
        // "Product Management Internship", and so must the type check that keeps internships for an internship search.
        title: !job && !/\bintern(ship)?\b/i.test(title) ? `${title} Internship` : title,
        company: text(card, ['.company-name', '.company_name p', '.company_name']),
        location: text(card, ['.locations', '.location_link', '#location_names']),
        salary: text(card, ['.stipend', '.salary', '.desktop']),
        experience: facts.find(f => /\byears?\b|fresher/i.test(f)) ?? '',
        posted: text(card, [
          '.color-labels .status-inactive span',
          '.color-labels .status-success span',
          '.color-labels span',
          '.status span',
        ]),
        snippet: text(card, ['.about_job .text', '.job_skills']),
        type: job ? 'Full-time' : 'Internship',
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
    document.querySelector(
      '.srp-jobtuple-wrapper, .job_seen_beacon, .cardContainer, .employer-block, [data-test="jobListing"], .individual_internship',
    ) || /\b(\d[\d,]*)\s+(results|jobs?)\b/i.test(bodyText.slice(0, 1200));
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
  // An element's words without the CSS and scripts inside it. Indeed's job page keeps a <style> block inside the
  // description, and reading textContent sent ChatGPT "@layer htmlContent { ... }" instead of the job (Dec 2026).
  const words = (el: Element | null | undefined): string => {
    if (!el) return '';
    const copy = el.cloneNode(true) as Element;
    copy.querySelectorAll('style, script, noscript, template, svg').forEach(x => x.remove());
    return clean(copy.textContent);
  };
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
      '.simple-job-description-html',
      '.internship_details',
      '.job_description_container',
      '[class*="un_editor_text_live"]',
      '.styles_JDC__dang-inner-html__h0K4t',
      '[class*="job-desc"]',
      '[class*="jobDescription"]',
      '[class*="JobDescription"]',
      '.job-description',
      '[data-test="jobDescriptionContent"]',
      '.description',
    ];
    for (const sel of selectors) {
      const t = words(document.querySelector(sel));
      if (t.length > description.length) description = t;
      if (description.length > 400) break;
    }
  }
  if (description.length < 200) {
    let best = '';
    for (const el of document.querySelectorAll('article, section, main, div')) {
      if (el.querySelector('style, script')) continue;
      const t = clean((el as HTMLElement).innerText ?? el.textContent);
      if (t.length > best.length && t.length < 20000 && el.querySelectorAll('a').length < 25) best = t;
    }
    if (best.length > description.length) description = best;
  }
  const body = words(document.body).slice(0, 5000);
  if (
    /no longer (accepting|available)|this job (has )?expired|job is closed|position has been filled|applications? (are )?closed|registrations? (are )?closed|this internship is closed/i.test(
      body,
    )
  )
    closed = true;
  return { text: description.slice(0, 12000), closed };
}

/**
 * Google's job listings (google.com/search?udm=8), read in the page.
 *
 * Google does not give a job its own page: the list shows title, employer, place, the board it came from ("via
 * Shine") and a chip or two, and the description and the apply links open in a side panel when a listing is clicked.
 * So this reader clicks each listing in turn, opens "Show full description", and reads the panel. Nothing else is
 * clicked: no filter, no save, no apply link. Google's class names are generated and change, so the panel is found
 * by what it says (the listing's title, "Job description" and an "Apply" link), not by its classes.
 *
 * It scrolls once to the end of the list so Google loads its next ten, the same as a person scrolling.
 */
export async function readGoogleJobs(max = 20, skipVia = ''): Promise<PageReadout> {
  const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
  const lines = (el: Element): string[] => ((el as HTMLElement).innerText ?? el.textContent ?? '').split('\n').map(clean).filter(Boolean);
  const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));
  // Google keeps earlier listings' panels in the page, hidden; only the one on screen is the one just opened.
  const shown = (e: Element): boolean => e.getClientRects().length > 0 || /jsdom/i.test(navigator.userAgent);
  const blocked = /^\/sorry\//.test(location.pathname) || !!document.querySelector('form#captcha-form, #recaptcha');
  if (blocked) return { cards: [], signedIn: false, signedOut: false, blocked: true, pending: false };

  const listings = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-share-url*="htidocid"]')];
  /*
   * Google draws about ten listings and adds ten more each time the LAST listing is scrolled into view; scrolling
   * the window to the bottom does not do it (checked live 19 Dec 2026: 9 -> 19 -> 28 by bringing the last card
   * into view, 9 for ever with window.scrollTo). Keep going until the list stops growing or `max` is reached.
   */
  for (let round = 0; round < 12 && listings().length && listings().length < max; round++) {
    const before = listings().length;
    listings()[before - 1]!.scrollIntoView?.({ block: 'end' });
    for (let i = 0; i < 10 && listings().length === before; i++) await sleep(250);
    if (listings().length === before) break; // Google has no more to give
  }
  window.scrollTo(0, 0);
  const skip = skipVia ? new RegExp(skipVia, 'i') : null;
  const cards: PageCard[] = [];
  for (const item of listings().slice(0, max)) {
    const share = item.getAttribute('data-share-url') ?? '';
    const docid = /htidocid=([^&#]+)/.exec(share)?.[1];
    if (!docid) continue;
    // A one-letter monogram stands in for a missing logo; it is not part of the listing.
    const ls = lines(item).filter(l => !/^[A-Z0-9]$/.test(l));
    const [rawTitle = '', company = '', where = ''] = ls;
    // Boards send titles with their HTML codes left in ("Intern &#8211; Bengaluru") and the company repeated
    // ("Product Management Intern at Zoho"); both seen in Google's listings, 13 Dec 2026.
    const decoded = rawTitle
      .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
      .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCharCode(parseInt(n, 16)))
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'");
    const at = company ? decoded.toLowerCase().lastIndexOf(` at ${company.toLowerCase()}`) : -1;
    const title = clean(at > 0 && at + 4 + company.length === decoded.length ? decoded.slice(0, at) : decoded);
    const [place = '', via = ''] = where.split(/\s+•\s+via\s+/);
    const chips = ls.slice(3);
    const card: PageCard = {
      id: decodeURIComponent(docid),
      title,
      company,
      location: clean(place),
      via: clean(via),
      posted: chips.find(c => /\bago\b|today|yesterday|just posted/i.test(c)) ?? '',
      salary: chips.find(c => /₹|\$|\ba (month|year)\b|\bper (month|year)\b/i.test(c)) ?? '',
      type: chips.find(c => /intern|full.?time|part.?time|contract|temporary/i.test(c)) ?? '',
      url: `https://www.google.com/search?ibp=htl;jobs&q=${encodeURIComponent(title)}&htidocid=${docid}&hl=en`,
    };
    if (!title || !company) continue;
    // A listing from a board that is dropped anyway is not opened: no time spent reading a page that is thrown away.
    if (skip && card.via && skip.test(card.via)) {
      cards.push(card);
      continue;
    }
    // Open the listing's panel and read it.
    const opener = item.querySelector<HTMLElement>('[jsname="y1Aese"], [role="button"]') ?? item;
    opener.click();
    let panel: HTMLElement | undefined;
    for (let i = 0; i < 16 && !panel; i++) {
      await sleep(250);
      const found = [...document.querySelectorAll<HTMLElement>('div')].filter(d => {
        const t = d.innerText ?? '';
        return (
          t.includes(title) && t.split('Job description').length === 2 && shown(d) && !!d.querySelector('a[href]') && !d.contains(item)
        );
      });
      found.sort((a, b) => (a.innerText ?? '').length - (b.innerText ?? '').length);
      panel = found[0];
    }
    if (panel) {
      const more = [...panel.querySelectorAll<HTMLElement>('[role="button"], button, div, span')]
        .filter(shown)
        .find(b => clean(b.innerText) === 'Show full description');
      if (more) {
        more.click();
        for (let i = 0; i < 8 && /Show full description/.test(panel.innerText ?? ''); i++) await sleep(150);
      }
      const text = panel.innerText ?? '';
      const tail = text.slice(text.indexOf('Job description') + 'Job description'.length);
      // The panel ends with Google's own feedback links, which are not part of the job.
      const end = tail.search(/Choose what you.re giving feedback on|Report this listing|\nShow less\b/);
      const description = clean((end >= 0 ? tail.slice(0, end) : tail).replace(/\bShow (full description|less)\b/g, ' '));
      if (description) card.description = description.slice(0, 12000);
      // Shine is never offered as the place to apply (the person does not trust it).
      const applies = [...panel.querySelectorAll<HTMLAnchorElement>('a[href]')].filter(
        a => /^apply\b/i.test(clean(a.innerText || a.getAttribute('aria-label'))) && !/\bshine\b/i.test(a.innerText ?? ''),
      );
      // A company's own careers page is the best place to apply; Google lists it as "Apply on <Company>" or
      // "Apply directly on …". Otherwise the first board it names.
      const own = applies.find(a => clean(a.innerText).toLowerCase().includes(company.toLowerCase().split(' ')[0]!));
      const pick = own ?? applies.find(a => /directly/i.test(a.innerText)) ?? applies[0];
      if (pick) card.applyUrl = pick.href;
    }
    cards.push(card);
  }
  const pending = !cards.length && document.readyState !== 'complete';
  return { cards, signedIn: false, signedOut: false, blocked: false, pending };
}

/**
 * Unstop's listings, read from the same public search the site's own page calls (it draws its results from it, and
 * its page ignores a search term in the address). Runs inside an unstop.com tab, so it is the site's own request.
 */
export async function readUnstop(term: string, kind: 'internships' | 'jobs', page = 1): Promise<PageReadout> {
  const clean = (s: unknown): string =>
    String(s ?? '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim();
  const url = `/api/public/opportunity/search-result?opportunity=${kind}&searchTerm=${encodeURIComponent(term)}&per_page=20&oppstatus=open&page=${page}`;
  const res = await fetch(url, { credentials: 'include' }).catch(() => undefined);
  if (!res) return { cards: [], signedIn: false, signedOut: false, blocked: false, pending: true };
  if (res.status === 403 || res.status === 429) return { cards: [], signedIn: false, signedOut: false, blocked: true, pending: false };
  const json = (await res.json().catch(() => null)) as { data?: { data?: Record<string, unknown>[] } } | null;
  const rows = json?.data?.data ?? [];
  const cards: PageCard[] = [];
  for (const x of rows) {
    const org = x.organisation as { name?: string } | undefined;
    const locations = (x.locations as { city?: string }[] | undefined)?.map(l => clean(l.city)).filter(Boolean) ?? [];
    const job = x.jobDetail as { min_experience?: number; max_experience?: number; type?: string; timing?: string } | undefined;
    const link = clean(x.seo_url || x.public_url);
    if (!link || !x.title) continue;
    const years =
      job && typeof job.min_experience === 'number' ? `${job.min_experience}-${job.max_experience ?? job.min_experience} years` : '';
    cards.push({
      id: String(x.id ?? ''),
      title: clean(x.title),
      company: clean(org?.name),
      location: locations.join(', ') || (/home|remote/i.test(clean(job?.type)) ? 'Remote' : ''),
      url: /^https?:/.test(link) ? link : `https://unstop.com/${link.replace(/^\//, '')}`,
      posted: clean(x.approved_date || x.updated_at),
      experience: years,
      description: clean(x.details).slice(0, 12000),
      type: kind === 'internships' ? 'Internship' : 'Full-time',
      ...(x.end_date ? { deadline: clean(x.end_date) } : {}),
    });
  }
  return { cards, signedIn: false, signedOut: false, blocked: false, pending: false };
}
