/*
 * The discovery engine's shared layer: capability-aware scheduling, pagination, job identity, and the schema.org
 * reader. Everything here is a unit test against real module code with no browser; the production execution path
 * is proven separately in tests/linkedin-pagination-production.test.ts.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  linkedinAdapter,
  registry,
  searchAll,
  summariseRuns,
  type AdapterKind,
  type Health,
  type RawJobCard,
  type SearchQuery,
  type SourceAdapter,
} from '../src/connectors/job-sources';
import { jobsSearchUrl, LINKEDIN_PAGE_SIZE, MAX_PAGES_PER_TERM, PAGE_CEILING } from '../src/shared/jobsearch';
import { canonicalJobUrl, dedupeKey } from '../src/shared/domain/job';
import { identify } from '../src/shared/domain/job-memory';
import { fromNode, readJobPosting, readJobPostings, readJobPostingsFromJson } from '../src/shared/domain/job-posting-ld';

const ready = async (): Promise<Health> => ({ state: 'ready', message: 'ok', lastCheckedAt: 1 });
const query: SearchQuery = { terms: ['product intern'], location: 'India' };
const card = (over: Partial<RawJobCard> = {}): RawJobCard => ({
  title: 'Product Intern',
  company: 'Acme',
  location: 'Bengaluru, India',
  url: 'https://www.linkedin.com/jobs/view/1',
  ...over,
});

/** A controllable adapter. `onSearch` decides what happens when the orchestrator reaches it. */
function fake(
  id: string,
  kind: AdapterKind,
  onSearch: (signal: AbortSignal) => Promise<RawJobCard[]>,
  health: () => Promise<Health> = ready,
): SourceAdapter {
  return {
    id: id as SourceAdapter['id'],
    kind,
    tabCost: 1,
    name: id,
    hosts: [],
    search: (_q, signal) => onSearch(signal),
    readDetails: async () => ({}),
    normalise: () => {
      throw new Error('not used');
    },
    checkAvailability: async () => ({ state: 'unknown', observedAt: 1 }),
    resolveApplyRoute: () => ({ type: 'unknown', effort: 'unknown' }),
    healthCheck: health,
  };
}

/** Tracks how many adapters of a kind were inside `search` at the same moment. */
function concurrencyProbe() {
  let live = 0;
  let peak = 0;
  return {
    get peak() {
      return peak;
    },
    wrap:
      (cards: RawJobCard[], delayTicks = 2) =>
      async (): Promise<RawJobCard[]> => {
        live++;
        peak = Math.max(peak, live);
        for (let i = 0; i < delayTicks; i++) await Promise.resolve();
        live--;
        return cards;
      },
  };
}

describe('capability-aware scheduling', () => {
  it('runs fetch adapters together rather than one after another', async () => {
    const probe = concurrencyProbe();
    const adapters = ['a', 'b', 'c', 'd'].map(id => fake(id, 'fetch', probe.wrap([card()])));
    const runs = await searchAll(adapters, query, new AbortController().signal);
    expect(runs).toHaveLength(4);
    expect(probe.peak).toBe(4);
    expect(runs.every(r => r.outcome === 'ok')).toBe(true);
  });

  it('holds tab adapters to the worker ceiling the caller supplies', async () => {
    const probe = concurrencyProbe();
    const adapters = ['t1', 't2', 't3', 't4', 't5'].map(id => fake(id, 'tab', probe.wrap([card()])));
    const runs = await searchAll(adapters, query, new AbortController().signal, { tabConcurrency: 2 });
    expect(runs).toHaveLength(5);
    // Every one still ran; never more than two at a time.
    expect(runs.every(r => r.cards.length === 1)).toBe(true);
    expect(probe.peak).toBe(2);
  });

  it('defaults to one tab at a time when no ceiling is given, which is the safe value', async () => {
    const probe = concurrencyProbe();
    const adapters = ['t1', 't2', 't3'].map(id => fake(id, 'tab', probe.wrap([card()])));
    await searchAll(adapters, query, new AbortController().signal);
    expect(probe.peak).toBe(1);
  });

  it('schedules fetch and tab adapters by their own rules in one search', async () => {
    const fetchProbe = concurrencyProbe();
    const tabProbe = concurrencyProbe();
    const adapters = [
      fake('f1', 'fetch', fetchProbe.wrap([card()])),
      fake('t1', 'tab', tabProbe.wrap([card()])),
      fake('f2', 'fetch', fetchProbe.wrap([card()])),
      fake('t2', 'tab', tabProbe.wrap([card()])),
      fake('f3', 'fetch', fetchProbe.wrap([card()])),
    ];
    await searchAll(adapters, query, new AbortController().signal, { tabConcurrency: 1 });
    expect(fetchProbe.peak).toBe(3);
    expect(tabProbe.peak).toBe(1);
  });

  it('enforces the ceiling across two searches running at once', async () => {
    const probe = concurrencyProbe();
    const make = () => ['t1', 't2', 't3'].map(id => fake(id, 'tab', probe.wrap([card()], 4)));
    await Promise.all([
      searchAll(make(), query, new AbortController().signal, { tabConcurrency: 1 }),
      searchAll(make(), query, new AbortController().signal, { tabConcurrency: 1 }),
    ]);
    // Each search holds one permit, so two concurrent searches peak at two rather than six.
    expect(probe.peak).toBeLessThanOrEqual(2);
  });
});

describe('failure isolation and honest outcomes', () => {
  it('one broken adapter does not stop the others, and its results are not faked', async () => {
    const adapters = [
      fake('good', 'fetch', async () => [card()]),
      fake('broken', 'fetch', async () => {
        throw new Error('Naukri changed its page layout.');
      }),
      fake('also-good', 'fetch', async () => [card({ url: 'https://x/2' })]),
    ];
    const runs = await searchAll(adapters, query, new AbortController().signal);
    expect(runs.map(r => r.outcome)).toEqual(['ok', 'error', 'ok']);
    expect(runs[1]!.cards).toEqual([]);
    expect(runs[1]!.error).toContain('changed its page layout');
    expect(runs[1]!.health.state).toBe('unavailable');
    expect(runs[0]!.cards).toHaveLength(1);
    expect(runs[2]!.cards).toHaveLength(1);
  });

  it('an empty result from a working source is ok; an empty result from a broken one is not', async () => {
    const runs = await searchAll(
      [
        fake('empty', 'fetch', async () => []),
        fake('broken', 'fetch', async () => {
          throw new Error('boom');
        }),
      ],
      query,
      new AbortController().signal,
    );
    expect(runs[0]).toMatchObject({ outcome: 'ok', cards: [] });
    expect(runs[1]).toMatchObject({ outcome: 'error', cards: [] });
    // This is the distinction that stops a broken adapter reading as "no jobs found".
    expect(runs[0]!.outcome).not.toBe(runs[1]!.outcome);
  });

  it('a source that is not ready is skipped with its own message, not reported as an error', async () => {
    const needsSignIn = async (): Promise<Health> => ({ state: 'needs-sign-in', message: 'Sign in to Instahyre.', lastCheckedAt: 1 });
    const runs = await searchAll([fake('instahyre', 'tab', async () => [card()], needsSignIn)], query, new AbortController().signal);
    expect(runs[0]!.outcome).toBe('skipped');
    expect(runs[0]!.health.message).toContain('Sign in');
    expect(runs[0]!.error).toBeUndefined();
  });

  it('distinguishes a timeout from a failure', async () => {
    const runs = await searchAll(
      [fake('slow', 'fetch', () => new Promise<RawJobCard[]>(() => undefined))],
      query,
      new AbortController().signal,
      { timeoutMs: 20 },
    );
    expect(runs[0]!.outcome).toBe('timeout');
    expect(runs[0]!.error).toContain('did not answer in time');
  });

  it('a hung source does not hold up one that answered', async () => {
    const runs = await searchAll(
      [fake('slow', 'fetch', () => new Promise<RawJobCard[]>(() => undefined)), fake('fast', 'fetch', async () => [card()])],
      query,
      new AbortController().signal,
      { timeoutMs: 20 },
    );
    expect(runs[1]).toMatchObject({ outcome: 'ok' });
    expect(runs[1]!.cards).toHaveLength(1);
  });

  it('returns runs in the order the adapters were given, whatever order they finished in', async () => {
    const adapters = [
      fake('slowest', 'fetch', async () => {
        for (let i = 0; i < 8; i++) await Promise.resolve();
        return [card()];
      }),
      fake('fastest', 'fetch', async () => [card()]),
    ];
    const runs = await searchAll(adapters, query, new AbortController().signal);
    expect(runs.map(r => r.source)).toEqual(['slowest', 'fastest']);
  });

  it('reports each source as it settles so results can be shown while others still run', async () => {
    const seen: string[] = [];
    await searchAll(
      [fake('a', 'fetch', async () => [card()]), fake('b', 'fetch', async () => [card()])],
      query,
      new AbortController().signal,
      { onRun: run => seen.push(run.source) },
    );
    expect(seen.sort()).toEqual(['a', 'b']);
  });

  it('a throwing progress callback cannot fail the search', async () => {
    const runs = await searchAll([fake('a', 'fetch', async () => [card()])], query, new AbortController().signal, {
      onRun: () => {
        throw new Error('ui blew up');
      },
    });
    expect(runs[0]!.outcome).toBe('ok');
  });

  it('summarises what answered and what broke', async () => {
    const runs = await searchAll(
      [
        fake('a', 'fetch', async () => [card(), card({ url: 'https://x/2' })]),
        fake('b', 'fetch', async () => {
          throw new Error('x');
        }),
        fake(
          'c',
          'tab',
          async () => [card({ url: 'https://x/3' })],
          async () => ({
            state: 'not-implemented',
            message: 'not connected yet',
            lastCheckedAt: 1,
          }),
        ),
      ],
      query,
      new AbortController().signal,
    );
    expect(summariseRuns(runs)).toMatchObject({ cards: 2, ok: 1, failed: 1, skipped: 1, bySource: { a: 2, b: 0, c: 0 } });
  });
});

describe('cancellation', () => {
  it('starts nothing once the search is already stopped', async () => {
    const controller = new AbortController();
    controller.abort();
    const started = vi.fn();
    const runs = await searchAll(
      [
        fake('a', 'tab', async () => {
          started();
          return [card()];
        }),
      ],
      query,
      controller.signal,
    );
    expect(started).not.toHaveBeenCalled();
    expect(runs[0]!.outcome).toBe('cancelled');
  });

  it('leaves no queued tab adapter started after a stop mid-search', async () => {
    const controller = new AbortController();
    const started: string[] = [];
    const adapters = ['t1', 't2', 't3'].map(id =>
      fake(id, 'tab', async () => {
        started.push(id);
        controller.abort(); // the person pressed stop while the first source was reading
        return [card()];
      }),
    );
    const runs = await searchAll(adapters, query, controller.signal, { tabConcurrency: 1 });
    expect(started).toEqual(['t1']);
    expect(runs.map(r => r.outcome)).toEqual(['ok', 'cancelled', 'cancelled']);
  });

  it('an adapter that throws because it was aborted is reported as cancelled, not broken', async () => {
    const controller = new AbortController();
    const runs = await searchAll(
      [
        fake('a', 'fetch', async signal => {
          controller.abort();
          signal.throwIfAborted();
          return [card()];
        }),
      ],
      query,
      controller.signal,
    );
    expect(runs[0]!.outcome).toBe('cancelled');
  });
});

describe('LinkedIn pagination', () => {
  const page = (ids: string[]): RawJobCard[] => ids.map(id => card({ sourceJobId: id, url: `https://www.linkedin.com/jobs/view/${id}` }));

  it('builds the first page exactly as before and offsets later pages', () => {
    expect(jobsSearchUrl('ops intern', 'India')).not.toContain('start=');
    expect(new URL(jobsSearchUrl('ops intern', 'India', 1)).searchParams.get('start')).toBe(String(LINKEDIN_PAGE_SIZE));
    expect(new URL(jobsSearchUrl('ops intern', 'India', 3)).searchParams.get('start')).toBe(String(3 * LINKEDIN_PAGE_SIZE));
  });

  it('walks several pages and keeps every distinct listing', async () => {
    const collect = vi.fn(async (url: string) => {
      const start = new URL(url).searchParams.get('start');
      if (!start) return page(['1', '2']);
      if (start === String(LINKEDIN_PAGE_SIZE)) return page(['3', '4']);
      return page(['5']);
    });
    const found = await linkedinAdapter(collect, ready).search({ ...query, maxPages: 3 }, new AbortController().signal);
    expect(found.map(c => c.sourceJobId)).toEqual(['1', '2', '3', '4', '5']);
    expect(collect).toHaveBeenCalledTimes(3);
  });

  it('stops when the same page is served again', async () => {
    const collect = vi.fn(async () => page(['1', '2']));
    const found = await linkedinAdapter(collect, ready).search({ ...query, maxPages: 5 }, new AbortController().signal);
    expect(found).toHaveLength(2);
    expect(collect).toHaveBeenCalledTimes(2); // page 0, then page 1 recognised as identical
  });

  it('stops when a page comes back empty', async () => {
    const collect = vi.fn(async (url: string) => (new URL(url).searchParams.get('start') ? [] : page(['1'])));
    const found = await linkedinAdapter(collect, ready).search({ ...query, maxPages: 4 }, new AbortController().signal);
    expect(found).toHaveLength(1);
    expect(collect).toHaveBeenCalledTimes(2);
  });

  it('drops a listing that appears on more than one page', async () => {
    const collect = async (url: string) => (new URL(url).searchParams.get('start') ? page(['2', '3']) : page(['1', '2']));
    const found = await linkedinAdapter(collect, ready).search({ ...query, maxPages: 2 }, new AbortController().signal);
    expect(found.map(c => c.sourceJobId)).toEqual(['1', '2', '3']);
  });

  it('recognises the same listing reached through a different tracking URL', async () => {
    const collect = async (url: string) =>
      new URL(url).searchParams.get('start')
        ? [card({ sourceJobId: '1', url: 'https://www.linkedin.com/jobs/view/1?refId=zz&trk=public' })]
        : page(['1']);
    const found = await linkedinAdapter(collect, ready).search({ ...query, maxPages: 2 }, new AbortController().signal);
    expect(found).toHaveLength(1);
  });

  it('keeps the pages it already read when a later page fails', async () => {
    const collect = vi.fn(async (url: string) => {
      if (!new URL(url).searchParams.get('start')) return page(['1', '2']);
      throw new Error('LinkedIn did not open job search.');
    });
    const found = await linkedinAdapter(collect, ready).search({ ...query, maxPages: 3 }, new AbortController().signal);
    expect(found.map(c => c.sourceJobId)).toEqual(['1', '2']);
  });

  it('reports a first-page failure rather than returning an empty success', async () => {
    const collect = async () => {
      throw new Error('LinkedIn did not open job search.');
    };
    await expect(linkedinAdapter(collect, ready).search(query, new AbortController().signal)).rejects.toThrow('did not open job search');
  });

  it('a page that resolves slowly is still read, and a hung one is cut off by the orchestrator', async () => {
    const collect = async (url: string) => {
      await new Promise(r => setTimeout(r, 5));
      return new URL(url).searchParams.get('start') ? [] : page(['1']);
    };
    const runs = await searchAll([linkedinAdapter(collect, ready)], { ...query, maxPages: 2 }, new AbortController().signal, {
      timeoutMs: 500,
    });
    expect(runs[0]!.cards).toHaveLength(1);
  });

  it('keeps each search term on its own exhaustion clock, so overlap does not end pagination early', async () => {
    /*
     * The regression this guards. Parallel titles overlap heavily by design, so term two's first page is often
     * entirely listings term one already found. Judging exhaustion against everything found so far stopped term
     * two at page one and left its later pages unread, which made pagination almost worthless.
     */
    const collect = vi.fn(async (url: string) => {
      const u = new URL(url);
      const start = u.searchParams.get('start');
      const term = u.searchParams.get('keywords') ?? '';
      if (term.startsWith('alpha')) return start ? [] : page(['1', '2']);
      // Term two: page 0 repeats term one's results, page 1 has something genuinely new.
      if (!start) return page(['1', '2']);
      if (start === String(LINKEDIN_PAGE_SIZE)) return page(['9']);
      return [];
    });
    const found = await linkedinAdapter(collect, ready).search(
      { terms: ['alpha', 'beta'], location: 'India', maxPages: 3 },
      new AbortController().signal,
    );
    expect(found.map(c => c.sourceJobId)).toEqual(['1', '2', '9']);
  });

  it('never walks past the hard page ceiling, whatever it is asked for', async () => {
    const collect = vi.fn(async (url: string) => page([String(new URL(url).searchParams.get('start') ?? '0')]));
    await linkedinAdapter(collect, ready).search({ ...query, maxPages: 99 }, new AbortController().signal);
    expect(collect).toHaveBeenCalledTimes(PAGE_CEILING);
  });

  it('stops as soon as the result limit is met', async () => {
    const collect = async (url: string) =>
      page(Array.from({ length: 10 }, (_, i) => `${new URL(url).searchParams.get('start') ?? 0}-${i}`));
    const found = await linkedinAdapter(collect, ready).search({ ...query, limit: 4, maxPages: 5 }, new AbortController().signal);
    expect(found).toHaveLength(4);
  });

  it('defaults to the configured page count', () => {
    expect(MAX_PAGES_PER_TERM).toBeGreaterThan(1);
    expect(MAX_PAGES_PER_TERM).toBeLessThanOrEqual(PAGE_CEILING);
  });
});

describe('the registry', () => {
  it('declares LinkedIn as a tab source so the orchestrator will not treat it as free', () => {
    const adapters = registry({ collectLinkedin: async () => [], linkedinHealth: ready, enabled: ['linkedin'] });
    expect(adapters).toHaveLength(1);
    expect(adapters[0]!.id).toBe('linkedin');
    expect(adapters[0]!.kind).toBe('tab');
  });

  it('every declared source states a kind, so none can be scheduled by accident', () => {
    for (const adapter of registry({ collectLinkedin: async () => [], linkedinHealth: ready }))
      expect(['fetch', 'tab']).toContain(adapter.kind);
  });
});

describe('job identity: the employer requisition', () => {
  const base = { company: 'Acme Technologies Pvt Ltd', title: 'Product Manager', location: 'Bengaluru, India' };

  it('outranks the board listing id, because every board quotes the same requisition', () => {
    const fromLinkedin = dedupeKey({ ...base, employerRequisitionId: 'REQ-1024', source: 'linkedin', sourceJobId: '111' });
    const fromGreenhouse = dedupeKey({ ...base, employerRequisitionId: 'REQ-1024', source: 'greenhouse', sourceJobId: '999' });
    expect(fromLinkedin).toBe(fromGreenhouse);
    expect(fromLinkedin).toContain('req:');
  });

  it('is scoped to the employer, so one requisition number at two companies stays two jobs', () => {
    const acme = dedupeKey({ ...base, employerRequisitionId: 'REQ-1' });
    const globex = dedupeKey({ ...base, company: 'Globex', employerRequisitionId: 'REQ-1' });
    expect(acme).not.toBe(globex);
  });

  it('ignores the employer suffix, so "Acme" and "Acme Pvt Ltd" are one employer', () => {
    expect(dedupeKey({ ...base, company: 'Acme', employerRequisitionId: 'R-5' })).toBe(
      dedupeKey({ ...base, company: 'ACME TECHNOLOGIES PRIVATE LIMITED', employerRequisitionId: 'R-5' }),
    );
  });

  it('is case-insensitive on the requisition itself', () => {
    expect(dedupeKey({ ...base, employerRequisitionId: 'req-7' })).toBe(dedupeKey({ ...base, employerRequisitionId: 'REQ-7' }));
  });

  it('falls back rather than trusting a blank or one-character requisition', () => {
    expect(dedupeKey({ ...base, employerRequisitionId: '  ', source: 'linkedin', sourceJobId: '5' })).toBe('linkedin:5');
    expect(dedupeKey({ ...base, employerRequisitionId: '1', source: 'linkedin', sourceJobId: '5' })).toBe('linkedin:5');
  });

  it('does not merge two genuine requisitions at one employer', () => {
    expect(dedupeKey({ ...base, employerRequisitionId: 'REQ-1' })).not.toBe(dedupeKey({ ...base, employerRequisitionId: 'REQ-2' }));
  });

  it('keeps the old hierarchy intact underneath it', () => {
    expect(dedupeKey({ ...base, source: 'linkedin', sourceJobId: '42' })).toBe('linkedin:42');
    expect(dedupeKey({ ...base, canonicalUrl: 'https://www.linkedin.com/jobs/view/42/?refId=x' })).toBe(
      `url:${canonicalJobUrl('https://www.linkedin.com/jobs/view/42/')}`,
    );
    expect(dedupeKey(base)).toMatch(/^k:/);
  });

  it('identity resolution reports which signal answered', () => {
    expect(identify({ ...base, employerRequisitionId: 'REQ-9', source: 'greenhouse', sourceJobId: '1' }).identityKind).toBe('requisition');
    expect(identify({ ...base, source: 'linkedin', sourceJobId: '1' }).identityKind).toBe('source-id');
    expect(identify({ ...base, url: 'https://x.example/jobs/1' }).identityKind).toBe('canonical-url');
    expect(identify(base).identityKind).toBe('fingerprint');
  });

  it('a requisition is not needed: a job without one still resolves', () => {
    const id = identify({ ...base, source: 'linkedin', sourceJobId: '77', url: 'https://www.linkedin.com/jobs/view/77/' });
    expect(id.identityKey).toBe('linkedin:77');
    expect(id.groupKey).toMatch(/^k:/);
  });
});

describe('the schema.org JobPosting reader', () => {
  const html = (ld: unknown) => {
    const doc = new DOMParser().parseFromString(
      `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body></body></html>`,
      'text/html',
    );
    return doc;
  };
  const posting = {
    '@context': 'https://schema.org/',
    '@type': 'JobPosting',
    title: 'Associate Product Manager',
    description: '<p>Own the <b>roadmap</b>.</p>',
    identifier: { '@type': 'PropertyValue', name: 'Acme', value: 'REQ-5521' },
    datePosted: '2026-10-01',
    validThrough: '2026-12-31',
    employmentType: 'FULL_TIME',
    hiringOrganization: { '@type': 'Organization', name: 'Acme', sameAs: 'https://acme.example' },
    jobLocation: { '@type': 'Place', address: { addressLocality: 'Bengaluru', addressRegion: 'KA', addressCountry: 'IN' } },
    baseSalary: {
      '@type': 'MonetaryAmount',
      currency: 'INR',
      value: { '@type': 'QuantitativeValue', minValue: 1800000, maxValue: 2600000, unitText: 'YEAR' },
    },
  };

  it('reads the fields a canonical job needs, including the requisition', () => {
    const read = readJobPosting(html(posting))!;
    expect(read.title).toBe('Associate Product Manager');
    expect(read.company).toBe('Acme');
    expect(read.companyUrl).toBe('https://acme.example');
    expect(read.employerRequisitionId).toBe('REQ-5521');
    expect(read.locality).toBe('Bengaluru');
    expect(read.location).toBe('Bengaluru, KA, IN');
    expect(read.datePosted).toBe(Date.parse('2026-10-01'));
    expect(read.validThrough).toBe(Date.parse('2026-12-31'));
    expect(read.employmentType).toBe('FULL_TIME');
    expect(read.salaryMin).toBe(1800000);
    expect(read.salaryMax).toBe(2600000);
    expect(read.salaryCurrency).toBe('INR');
    expect(read.salaryUnit).toBe('YEAR');
    expect(read.description).toContain('roadmap');
    expect(read.description).not.toContain('<b>');
  });

  it('feeds straight into the dedupe key', () => {
    const read = readJobPosting(html(posting))!;
    expect(
      dedupeKey({
        company: read.company!,
        title: read.title!,
        location: read.location!,
        employerRequisitionId: read.employerRequisitionId!,
      }),
    ).toBe('req:acme:req-5521');
  });

  it('handles an array root, an @graph wrapper and an array @type', () => {
    expect(readJobPostings(html([posting]))).toHaveLength(1);
    expect(readJobPostings(html({ '@graph': [{ '@type': 'WebPage' }, posting] }))).toHaveLength(1);
    expect(readJobPostings(html({ ...posting, '@type': ['JobPosting', 'Thing'] }))).toHaveLength(1);
  });

  it('merges nodes, because pages split the employer and the description across two', () => {
    const read = readJobPosting(
      html([
        { '@type': 'JobPosting', title: 'Ops Intern' },
        { '@type': 'JobPosting', hiringOrganization: { name: 'Globex' } },
      ]),
    )!;
    expect(read.title).toBe('Ops Intern');
    expect(read.company).toBe('Globex');
  });

  it('marks remote only where the markup says so', () => {
    expect(readJobPosting(html({ ...posting, jobLocationType: 'TELECOMMUTE' }))!.remote).toBe(true);
    expect(readJobPosting(html(posting))!.remote).toBeUndefined();
  });

  it('takes a bare string identifier too', () => {
    expect(readJobPosting(html({ ...posting, identifier: 'REQ-77' }))!.employerRequisitionId).toBe('REQ-77');
  });

  it('invents nothing when the markup is silent', () => {
    const read = readJobPosting(html({ '@type': 'JobPosting', title: 'Analyst' }))!;
    expect(read.title).toBe('Analyst');
    expect(read.company).toBeUndefined();
    expect(read.datePosted).toBeUndefined();
    expect(read.employerRequisitionId).toBeUndefined();
    expect(read.salaryMin).toBeUndefined();
  });

  it('survives broken JSON and non-job markup instead of throwing', () => {
    expect(readJobPostingsFromJson('{ not json')).toEqual([]);
    expect(readJobPostings(html({ '@type': 'Organization', name: 'Acme' }))).toEqual([]);
    expect(readJobPosting(new DOMParser().parseFromString('<html><body>no markup</body></html>', 'text/html'))).toBeUndefined();
  });

  it('ignores an unparseable date rather than defaulting it to now', () => {
    expect(fromNode({ '@type': 'JobPosting', datePosted: 'last Tuesday' }).datePosted).toBeUndefined();
  });
});
