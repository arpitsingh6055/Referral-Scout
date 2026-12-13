import { describe, expect, it } from 'vitest';
import { cityKey, mergeFoundJob, type FoundJob } from '../src/shared/jobsearch';
import { cityOf, searchableSites, searchUrl, slug } from '../src/shared/job-sites';
import { computeSetupStatus } from '../src/shared/setup-status';

const job = (over: Partial<FoundJob>): FoundJob => ({
  id: 'x',
  url: 'https://example.com/x',
  title: 'Product Manager',
  company: 'Acme Technologies Pvt Ltd',
  location: 'Bengaluru, Karnataka',
  insight: '',
  term: 'product manager',
  score: 10,
  picked: false,
  ...over,
});

describe('merging results from several boards', () => {
  it('folds the same vacancy from another board into the existing listing, keeping its link', () => {
    const pool: FoundJob[] = [];
    expect(mergeFoundJob(pool, job({ id: '1', url: 'https://www.linkedin.com/jobs/view/1/' }))).toBe('added');
    expect(
      mergeFoundJob(
        pool,
        job({
          id: 'naukri:9',
          url: 'https://www.naukri.com/job-listings-9',
          company: 'Acme Technologies',
          location: 'Bangalore',
          source: 'naukri',
          sourceName: 'Naukri',
        }),
      ),
    ).toBe('merged');
    expect(pool).toHaveLength(1);
    expect(pool[0]!.url).toContain('linkedin.com');
    expect(pool[0]!.alsoOn).toEqual([{ source: 'naukri', name: 'Naukri', url: 'https://www.naukri.com/job-listings-9' }]);
  });

  it('prefers the LinkedIn copy even when another board found it first', () => {
    const pool: FoundJob[] = [];
    mergeFoundJob(pool, job({ id: 'indeed:a', url: 'https://in.indeed.com/viewjob?jk=a', source: 'indeed', sourceName: 'Indeed India' }));
    expect(mergeFoundJob(pool, job({ id: '2', url: 'https://www.linkedin.com/jobs/view/2/' }))).toBe('merged');
    expect(pool[0]!.id).toBe('2');
    expect(pool[0]!.alsoOn?.[0]?.source).toBe('indeed');
  });

  it('keeps the same title in two different cities apart', () => {
    const pool: FoundJob[] = [];
    mergeFoundJob(pool, job({ id: '1', url: 'u1' }));
    expect(mergeFoundJob(pool, job({ id: 'naukri:2', url: 'u2', location: 'Mumbai', source: 'naukri' }))).toBe('added');
  });

  it('does not merge two listings from the same board (two real requisitions)', () => {
    const pool: FoundJob[] = [];
    mergeFoundJob(pool, job({ id: 'naukri:1', url: 'u1', source: 'naukri' }));
    expect(mergeFoundJob(pool, job({ id: 'naukri:2', url: 'u2', source: 'naukri' }))).toBe('duplicate');
  });

  it('treats a missing city as compatible, and normalises city aliases', () => {
    expect(cityKey('Bengaluru, Karnataka')).toBe('bangalore');
    expect(cityKey('Gurugram')).toBe('gurgaon');
    const pool: FoundJob[] = [];
    mergeFoundJob(pool, job({ id: '1', url: 'u1' }));
    expect(mergeFoundJob(pool, job({ id: 'cutshort:z', url: 'u2', location: '', source: 'cutshort' }))).toBe('merged');
  });
});

describe('job site catalogue', () => {
  it('builds each site’s ordinary search URL', () => {
    expect(searchUrl('naukri', 'Product Manager', 'Bengaluru, India')).toBe(
      'https://www.naukri.com/product-manager-jobs-in-bangalore?k=Product%20Manager&l=Bangalore&jobAge=30',
    );
    expect(searchUrl('naukri', 'Product Manager', 'Bengaluru', 1)).toContain('product-manager-jobs-in-bangalore-2?');
    expect(searchUrl('indeed', 'Data Analyst', 'Pune', 1)).toBe('https://in.indeed.com/jobs?q=Data%20Analyst&l=Pune&start=10');
    expect(searchUrl('cutshort', 'Product Manager', 'Bangalore')).toBe(
      'https://cutshort.io/jobs/product-manager-jobs-in-bangalore-bengaluru',
    );
    expect(searchUrl('wellfound', 'Product Manager Intern', 'Remote')).toBe('https://wellfound.com/role/r/product-manager');
    expect(searchUrl('instahyre', 'Product Manager', 'Bangalore')).toBe('https://www.instahyre.com/product-manager-jobs-in-bangalore/');
  });

  it('treats "India" as a whole-country search', () => {
    expect(cityOf('India')).toEqual({ city: '', remote: false });
    expect(slug('C++ & Go Developer')).toBe('c-and-go-developer');
  });

  it('only searches sites that are on and signed in', () => {
    expect(
      searchableSites({
        naukri: { enabled: true, session: 'signed-in' },
        indeed: { enabled: true, session: 'signed-out' },
        foundit: { enabled: false, session: 'signed-in' },
      }),
    ).toEqual(['naukri']);
  });
});

describe('setup status', () => {
  it('needs both the consent step and a search goal', () => {
    expect(computeSetupStatus({ riskAccepted: false, privacyChosen: false, hasCampaign: false }, 1)).toEqual({
      complete: false,
      remaining: ['consent', 'goal'],
      at: 1,
    });
    expect(computeSetupStatus({ riskAccepted: true, privacyChosen: false, hasCampaign: true }, 1).remaining).toEqual(['consent']);
    expect(computeSetupStatus({ riskAccepted: true, privacyChosen: true, hasCampaign: true }, 1).complete).toBe(true);
  });
});
