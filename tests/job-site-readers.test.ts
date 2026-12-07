// @vitest-environment jsdom
/**
 * The in-page readers against markup captured from the live sites (logged out, December 2026), trimmed of scripts,
 * styles and images. If a site changes its markup these fail first, which is the point.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readJobDescription, readJobSitePage } from '../src/connectors/job-sources/page-extractors';

const load = (name: string, url: string): void => {
  const html = readFileSync(join(__dirname, 'fixtures', 'job-sites', `${name}.html`), 'utf8');
  document.open();
  document.write(html.replace('<head>', `<head><base href="${url}">`));
  document.close();
};

// readJobSitePage builds absolute URLs from location.href, so the jsdom URL must be the site's own.
const at = (url: string): void => {
  Object.defineProperty(window, 'location', { value: new URL(url), configurable: true, writable: true });
};

describe('job site readers', () => {
  it('reads Naukri result cards with company, location, experience and age', () => {
    at('https://www.naukri.com/product-manager-jobs-in-bangalore?k=product%20manager');
    load('naukri', 'https://www.naukri.com/');
    const r = readJobSitePage('naukri');
    expect(r.cards.length).toBe(20);
    const first = r.cards[0]!;
    expect(first.title).toBe('Product Manager');
    expect(first.company).toBe('Paytm');
    expect(first.location).toBe('Bengaluru');
    expect(first.experience).toBe('10-12 Yrs');
    expect(first.id).toBe('020126502446');
    expect(first.url).toMatch(/^https:\/\/www\.naukri\.com\/job-listings-/);
    expect(r.signedOut).toBe(true); // the header shows Login / Register
    expect(r.blocked).toBe(false);
  });

  it('reads Indeed cards and rewrites tracking links to the stable viewjob address', () => {
    at('https://in.indeed.com/jobs?q=product+manager&l=Bangalore');
    load('indeed', 'https://in.indeed.com/');
    const r = readJobSitePage('indeed');
    expect(r.cards.length).toBeGreaterThanOrEqual(10);
    const first = r.cards[0]!;
    expect(first.url).toBe('https://in.indeed.com/viewjob?jk=57416d5f76640112');
    expect(first.title).toBe('Associate Product Manager');
    expect(first.company).toBe('Time Hack');
    expect(first.location).toBe('Bengaluru, Karnataka');
  });

  it('reads foundit cards and builds a job address that the site resolves by id', () => {
    at('https://www.foundit.in/srp/results?query=product+manager');
    load('foundit', 'https://www.foundit.in/');
    const r = readJobSitePage('foundit');
    expect(r.cards.length).toBeGreaterThanOrEqual(10);
    expect(r.cards[0]).toMatchObject({ id: '70151670', title: 'Product Manager-Credit Cards', company: 'IDFC' });
    expect(r.cards[0]!.url).toMatch(/^https:\/\/www\.foundit\.in\/job\/.*-70151670$/);
  });

  it('splits Instahyre "Company - Title" headings', () => {
    at('https://www.instahyre.com/product-manager-jobs-in-bangalore/');
    load('instahyre', 'https://www.instahyre.com/');
    const r = readJobSitePage('instahyre');
    expect(r.cards.length).toBe(20);
    expect(r.cards[0]).toMatchObject({
      id: '515797',
      company: 'Glomopay',
      title: 'Associate Product Manager / Product Manager',
      location: 'Bangalore',
    });
  });

  it('reads Wellfound jobs grouped under each startup', () => {
    at('https://wellfound.com/role/l/product-manager/bangalore');
    load('wellfound', 'https://wellfound.com/');
    const r = readJobSitePage('wellfound');
    expect(r.cards.length).toBeGreaterThanOrEqual(10);
    expect(r.cards[0]).toMatchObject({ id: '4785352', title: 'Product Manager', company: 'Zixflow' });
    expect(r.cards[0]!.salary).toMatch(/₹3L/);
  });

  it('reads Cutshort jobs and their company link', () => {
    at('https://cutshort.io/jobs/product-manager-jobs-in-bangalore-bengaluru');
    load('cutshort', 'https://cutshort.io/');
    const r = readJobSitePage('cutshort');
    expect(r.cards.length).toBeGreaterThanOrEqual(10);
    expect(r.cards[0]).toMatchObject({ title: 'Product Manager', company: 'Cheerio AI', id: 'hmrr6ogD' });
  });

  it('recognises a bot wall instead of reporting "no jobs"', () => {
    at('https://www.glassdoor.co.in/Job/jobs.htm');
    load('glassdoor', 'https://www.glassdoor.co.in/');
    const r = readJobSitePage('glassdoor');
    expect(r.blocked).toBe(true);
    expect(r.cards).toEqual([]);
  });

  it('reads a job description from JobPosting structured data', () => {
    at('https://www.foundit.in/job/70151670');
    load('foundit-job', 'https://www.foundit.in/');
    const d = readJobDescription();
    expect(d.text.length).toBeGreaterThan(300);
    expect(d.closed).toBe(false);
  });
});
