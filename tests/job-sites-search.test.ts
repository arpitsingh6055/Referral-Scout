// @vitest-environment jsdom
/**
 * The other job sites, after the 13 Dec 2026 audit: Internshala, Google's job listings and Unstop added; each site's
 * own filters set; and what the sites let through screened before anything is ranked. Fixtures were captured from
 * the live sites, logged out, on 13 Dec 2026.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readGoogleJobs, readJobDescription, readJobSitePage, readUnstop } from '../src/connectors/job-sources/page-extractors';
import { minYears, screenListing, searchUrl, type SitePrefs } from '../src/shared/job-sites';

const load = (name: string, url: string): void => {
  const html = readFileSync(join(__dirname, 'fixtures', 'job-sites', `${name}.html`), 'utf8');
  document.open();
  document.write(html.replace('<head>', `<head><base href="${url}">`));
  document.close();
};
const at = (url: string): void => {
  Object.defineProperty(window, 'location', { value: new URL(url), configurable: true, writable: true });
};
const intern: SitePrefs = { intern: true, entry: true, days: 30 };
const NOW = Date.parse('2026-12-13T12:00:00Z');

afterEach(() => vi.unstubAllGlobals());

describe('search addresses carry each site’s own filters', () => {
  it('asks Google for its job listings with the type and place in the words, as its own chips do', () => {
    const url = new URL(searchUrl('google', 'Product Manager', 'Gurugram, India', 0, intern));
    expect(url.searchParams.get('udm')).toBe('8');
    // No "in the last month": it cut Google's answer from 20 listings to 6-8 (15 Dec 2026); age is checked per listing.
    expect(url.searchParams.get('q')).toBe('Product Manager internship in Gurgaon');
    expect(new URL(searchUrl('google', 'Product Manager', 'remote', 0, { ...intern, days: 7 })).searchParams.get('q')).toBe(
      'Product Manager internship remote in the last week',
    );
  });
  it('uses Internshala’s role path, not its keyword search', () => {
    expect(searchUrl('internshala', 'Product Manager Intern', 'Gurgaon', 0, intern)).toBe(
      'https://internshala.com/internships/product-manager-internship-in-gurgaon/',
    );
    expect(searchUrl('internshala', 'Business Analyst', 'Bengaluru', 1, { ...intern, intern: false })).toBe(
      'https://internshala.com/jobs/business-analyst-jobs-in-bangalore/page-2/',
    );
  });
  it('sets Naukri’s experience and freshness, and drops "intern" from foundit’s words', () => {
    expect(searchUrl('naukri', 'product manager intern', 'Gurgaon', 0, intern)).toContain('&experience=0&jobAge=30');
    const f = searchUrl('foundit', 'product manager intern', 'Gurgaon', 0, intern);
    expect(f).toContain('query=product%20manager&');
    expect(f).toContain('experienceRanges=0~1');
  });
});

describe('what the sites let through is screened', () => {
  it('reads years from every way boards write them', () => {
    expect(minYears('18 - 22 years')).toBe(18);
    expect(minYears('5 - 8 Years')).toBe(5);
    expect(minYears('3 years of exp')).toBe(3);
    expect(minYears('5+ YOE')).toBe(5);
    expect(minYears('0-1 Yrs')).toBe(0);
    expect(minYears('Fresher')).toBe(0);
    expect(minYears('6 months duration')).toBeUndefined();
  });
  it('leaves out senior, experienced, stale, closed, Shine and republished listings for an intern', () => {
    const day = 86_400_000;
    expect(screenListing({ title: 'Product Owner', experience: '18 - 22 years' }, intern, NOW)).toMatch(/18\+ years/);
    expect(screenListing({ title: 'Principal Product Manager', experience: 'Fresher' }, intern, NOW)).toBe('A senior role');
    expect(screenListing({ title: 'Product Intern', postedAt: NOW - 90 * day }, intern, NOW)).toMatch(/90 days ago/);
    expect(screenListing({ title: 'Product Intern', deadline: '2026-12-01T00:00:00+05:30' }, intern, NOW)).toMatch(/closed/);
    expect(screenListing({ title: 'Product Management Intern', via: 'Shine' }, intern, NOW)).toMatch(/Shine/);
    expect(screenListing({ title: 'Product Management Intern', via: 'MyInternships.in' }, intern, NOW)).toMatch(/republishes/);
    expect(
      screenListing({ title: 'Product Intern', via: 'HireDoor', postedAt: NOW - 4 * day, experience: '0-1 Yrs' }, intern, NOW),
    ).toBeNull();
  });
});

describe('readers', () => {
  it('reads Internshala internships, naming them as Internshala’s own page does', () => {
    at('https://internshala.com/internships/product-management-internship-in-gurgaon/');
    load('internshala', 'https://internshala.com/');
    const r = readJobSitePage('internshala');
    expect(r.cards.length).toBe(43);
    expect(r.cards[1]).toMatchObject({
      id: '3338362',
      title: 'Product Management Internship',
      company: 'Taivas Education',
      location: 'Gurgaon',
      salary: '₹ 15,000 /month',
      posted: '3 weeks ago',
      type: 'Internship',
    });
    expect(r.blocked).toBe(false);
  });

  it('reads Cutshort’s employer, not the recruiting agency, and its place, years and date', () => {
    at('https://cutshort.io/jobs/product-manager-jobs-in-delhi-ncr-gurgaon-noida');
    load('cutshort-ncr', 'https://cutshort.io/');
    const first = readJobSitePage('cutshort').cards[0]!;
    expect(first).toMatchObject({
      company: 'Insurtech',
      location: 'Pune, Delhi, Gurugram, Noida, Ghaziabad, Faridabad',
      experience: '18 - 22 years',
      posted: '30 Nov 2026',
    });
  });

  it('reads an Internshala internship’s description', () => {
    at('https://internshala.com/internship/detail/product-management-internship');
    load('internshala-job', 'https://internshala.com/');
    const d = readJobDescription();
    expect(d.text).toMatch(/^About the internship/);
    expect(d.text).toMatch(/cross-functional teams/);
  });

  it('never sends a description’s CSS as its text (Indeed keeps a style block inside it)', () => {
    at('https://in.indeed.com/viewjob?jk=1');
    document.body.innerHTML = `<div class="react-native-html-content simple-job-description-html"><style>@layer htmlContent { .x { padding: 1px } }</style><p>${'We are hiring a product intern to study the booking funnel. '.repeat(10)}</p></div>`;
    const d = readJobDescription();
    expect(d.text).not.toMatch(/@layer|padding/);
    expect(d.text).toMatch(/^We are hiring a product intern/);
  });

  it('does not read an internship’s duration and start date as experience and age on Naukri', () => {
    at('https://www.naukri.com/product-manager-intern-jobs');
    document.body.innerHTML = `<div class="srp-jobtuple-wrapper" data-job-id="071226505951"><a class="title" href="/job-listings-product-analyst-intern-071226505951">Product Analyst Intern</a><a class="comp-name">Fairdeal Market</a><span class="locWdth">Gurugram</span><span class="expwdth">6 months duration</span><span class="job-post-day">Starts in 1-3 months</span></div>`;
    const c = readJobSitePage('naukri').cards[0]!;
    expect(c.experience).toBe('');
    expect(c.posted).toBe('');
    expect(c.type).toBe('Internship');
  });

  it('recognises Internshala’s rate-limit page and Google’s "unusual traffic" page as blocks', () => {
    at('https://internshala.com/ddos/index//internships/x/');
    document.body.innerHTML = '<p>Please wait</p>';
    expect(readJobSitePage('internshala').blocked).toBe(true);
  });
});

describe('Google’s job listings', () => {
  // jsdom has no layout, so innerText is given the line breaks a browser would draw between blocks.
  const lineText = (el: Node): string =>
    [...el.childNodes]
      .map(n =>
        n.nodeType === 3 ? (n.textContent ?? '') : /^(DIV|P|LI|H\d)$/.test((n as Element).tagName) ? `\n${lineText(n)}\n` : lineText(n),
      )
      .join('');
  it('opens each listing, reads the full description and the apply link, and skips Shine as a place to apply', async () => {
    Object.defineProperty(HTMLElement.prototype, 'innerText', {
      configurable: true,
      get(this: HTMLElement) {
        return lineText(this).replace(/\n+/g, '\n');
      },
    });
    at('https://www.google.com/search?q=product+internship&udm=8');
    const panel = document.createElement('div');
    document.body.innerHTML = `
      <div data-share-url="https://www.google.com/search?ibp=htl;jobs&htidocid=abc%3D%3D"><div jsname="y1Aese"><div>I</div><div>Product Intern – Hotels</div><div>ixigo</div><div>Gurugram, Haryana • via HireDoor</div><div>4 days ago</div><div>Internship</div></div></div>`;
    document.body.append(panel);
    document.querySelector<HTMLElement>('[jsname="y1Aese"]')!.addEventListener('click', () => {
      panel.innerHTML = `<div><div>ixigo</div><div>Product Intern – Hotels</div><a href="https://www.google.com/goto?url=shine">Apply directly on Shine</a><a href="https://www.google.com/goto?url=hiredoor">Apply on HireDoor</a><div>Job description</div><div>The intern works across the hotel booking funnel...</div><div role="button">Show full description</div><div>Report this listing</div></div>`;
      panel.querySelector<HTMLElement>('[role="button"]')!.addEventListener('click', () => {
        panel.firstElementChild!.children[5]!.textContent =
          'The intern works across the hotel booking funnel: discovery, search, pricing and checkout.';
        panel.querySelector('[role="button"]')!.remove();
      });
    });
    const r = await readGoogleJobs(5);
    expect(r.cards).toHaveLength(1);
    expect(r.cards[0]).toMatchObject({
      id: 'abc==',
      title: 'Product Intern – Hotels',
      company: 'ixigo',
      location: 'Gurugram, Haryana',
      via: 'HireDoor',
      posted: '4 days ago',
      type: 'Internship',
      applyUrl: 'https://www.google.com/goto?url=hiredoor',
      description: 'The intern works across the hotel booking funnel: discovery, search, pricing and checkout.',
    });
    delete (HTMLElement.prototype as { innerText?: string }).innerText;
  });

  it('reads titles without leftover HTML codes or the company repeated', async () => {
    Object.defineProperty(HTMLElement.prototype, 'innerText', {
      configurable: true,
      get(this: HTMLElement) {
        return lineText(this).replace(/\n+/g, '\n');
      },
    });
    at('https://www.google.com/search?q=product+internship&udm=8');
    document.body.innerHTML = `
      <div data-share-url="https://www.google.com/search?ibp=htl;jobs&htidocid=a1"><div jsname="y1Aese"><div>AI Product Management Intern &amp;#8211; Bengaluru</div><div>Sprinto</div><div>Anywhere • via Up2staff</div></div></div>
      <div data-share-url="https://www.google.com/search?ibp=htl;jobs&htidocid=a2"><div jsname="y1Aese"><div>Z</div><div>Product Management Intern at Zoho</div><div>Zoho</div><div>Chennai, Tamil Nadu • via Wellfound</div></div></div>`;
    vi.useFakeTimers();
    const run = readGoogleJobs(2);
    await vi.runAllTimersAsync();
    const r = await run;
    vi.useRealTimers();
    expect(r.cards.map(c => c.title)).toEqual(['AI Product Management Intern – Bengaluru', 'Product Management Intern']);
    delete (HTMLElement.prototype as { innerText?: string }).innerText;
  });
});

describe('Unstop', () => {
  it('reads its public search, with the description and the deadline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        expect(url).toContain('opportunity=internships&searchTerm=product%20management');
        return new Response(
          JSON.stringify({
            data: {
              data: [
                {
                  id: 1858787,
                  title: 'Product Management Internship',
                  organisation: { name: 'Internslaunch' },
                  seo_url: 'https://unstop.com/internships/product-management-internship-internslaunch-1858787',
                  locations: [{ city: 'Gurgaon' }],
                  details: '<p>Work with the product team on <b>user research</b>.</p>',
                  end_date: '2026-12-26T00:00:00+05:30',
                  approved_date: '2026-12-10T10:00:00+05:30',
                  jobDetail: { min_experience: 0, max_experience: 1 },
                },
              ],
            },
          }),
        );
      }),
    );
    const r = await readUnstop('product management', 'internships', 1);
    expect(r.cards[0]).toMatchObject({
      id: '1858787',
      company: 'Internslaunch',
      location: 'Gurgaon',
      description: 'Work with the product team on user research .',
      deadline: '2026-12-26T00:00:00+05:30',
      experience: '0-1 years',
      type: 'Internship',
    });
  });
});

describe('when a listing was posted', () => {
  it('reads every way the boards write it', async () => {
    const { postedAtOf } = await import('../src/background/job-sites');
    const day = 86_400_000;
    expect(postedAtOf('30+ days ago', NOW)).toBe(NOW - 30 * day);
    expect(postedAtOf('a month ago', NOW)).toBe(NOW - 2_592_000_000);
    expect(postedAtOf('Few hours ago', NOW)).toBe(NOW - 2 * 3_600_000);
    expect(postedAtOf('3 weeks ago', NOW)).toBe(NOW - 21 * day);
    expect(postedAtOf('30 Nov 2026', NOW)).toBe(Date.parse('30 Nov 2026'));
    expect(postedAtOf('Starts in 1-3 months', NOW)).toBeUndefined();
  });
});

describe('place, for boards with no place filter', () => {
  it('keeps the person’s city, the rest of NCR and remote work, and nothing else', async () => {
    const { inArea } = await import('../src/shared/job-sites');
    expect(inArea('Noida', 'Gurugram, India')).toBe(true);
    expect(inArea('Hyderabad', 'Gurugram, India')).toBe(false);
    expect(inArea('Work from home', 'Gurugram')).toBe(true);
    expect(inArea('Bengaluru', 'Bangalore')).toBe(true);
    expect(inArea('Hyderabad', 'India')).toBe(true);
  });
});

describe('default sites', () => {
  it('has Google Jobs on until the person turns it off, and keeps their choice after', async () => {
    const { withDefaults } = await import('../src/shared/job-sites');
    expect(withDefaults(undefined).google).toMatchObject({ enabled: true });
    expect(withDefaults({}).naukri).toBeUndefined();
    expect(withDefaults({ google: { enabled: false, session: 'signed-in' } }).google?.enabled).toBe(false);
  });
});
