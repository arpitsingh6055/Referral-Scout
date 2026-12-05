/**
 * Reading a job's description off the LinkedIn search page.
 *
 * The markup here mirrors what live LinkedIn served in December 2026: the description block carries a per-render
 * GUID rather than `JobDetails_AboutTheJob_<id>`, which the extension used to select on. That selector matched
 * nothing, so every description came back empty and the ranking pass silently had nothing to rank. These tests
 * pin the two properties that replaced it: the body is found by its heading, and it is only read once a still
 * id-keyed sibling block proves the pane belongs to the job being asked about.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { jobDescription, paneShowsJob } from '../src/parsers/network';

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    get(this: HTMLElement) {
      return this.textContent ?? '';
    },
  });
});

const body = (lines: string[]) => lines.map(l => `<p>${l}</p>`).join('');
const long = (what: string) => [
  `Role : ${what}`,
  'Location: Sector 67, Gurugram',
  'Duration: 3-6 Months',
  `What you will do: ${'own the roadmap, talk to users, ship weekly. '.repeat(12)}`,
  `Who we are after: ${'a PGDM or MBA with a product bent. '.repeat(6)}`,
];

/** The pane as LinkedIn renders it: a GUID on the description, the job id only on its siblings. */
const pane = (id: string, what: string) =>
  `<div componentkey="JobMatchRef_${id}"></div>` +
  `<div componentkey="JobDetailsPeopleWhoCanHelpSlot_${id}">People you can reach out to</div>` +
  `<div componentkey="b238c41d-c124-4f77-8577-5e5e7a00bc9d"><div><div>About the job</div>${body(long(what))}</div></div>` +
  `<div componentkey="JobDetails_AboutTheCompany_${id}"><div>About the company</div><p>${'We are a B2B platform. '.repeat(30)}</p></div>`;

const parse = (html: string) => new DOMParser().parseFromString(`<main>${html}</main>`, 'text/html');

describe('the job description reader', () => {
  it('finds the body by its heading even though the block carries no stable key', () => {
    const text = jobDescription(parse(pane('4497515800', 'Product Analyst Intern')));
    expect(text).toMatch(/^About the job/);
    expect(text).toContain('Product Analyst Intern');
    expect(text.length).toBeGreaterThan(400);
  });

  it('stops at the end of the section, so the company blurb is not mistaken for the job', () => {
    expect(jobDescription(parse(pane('4497515800', 'Product Analyst Intern')))).not.toMatch(/About the company/i);
  });

  it('keeps the paragraph split but collapses runs of blank lines', () => {
    // A real browser's innerText puts a newline between blocks; jsdom's textContent does not, so the fixture
    // carries the breaks itself. What is checked here is the reader's own handling: breaks survive, runs of
    // three or more collapse to one blank line, and runs of spaces collapse to one.
    const doc = parse(
      `<div componentkey="JobMatchRef_1"></div><div componentkey="x"><div><div>About the job</div>` +
        `<p>{Role    :  Analyst\n\n\n\nWhat you will do: ${'own the roadmap and ship weekly. '.repeat(16)}}</p>` +
        `</div></div>`.replace('{', '').replace('}', ''),
    );
    const text = jobDescription(doc);
    expect(text).toContain('\n\n');
    expect(text).not.toMatch(/\n{3}/);
    expect(text).toContain('Role : Analyst');
  });

  it('treats an id-keyed sibling as proof the pane switched, and nothing else as proof', () => {
    const doc = parse(pane('4497515800', 'Product Analyst Intern'));
    expect(paneShowsJob(doc, '4497515800')).toBe(true);
    // the job selected a moment ago, and a job that was never on the page
    expect(paneShowsJob(doc, '4496360289')).toBe(false);
    expect(paneShowsJob(doc, '9999999999')).toBe(false);
  });

  it('reads nothing for a job the pane is not showing, instead of the previous job’s description', () => {
    // What the harvest actually faces: the click has landed but the pane still holds the last job.
    const stale = parse(pane('4496360289', 'Growth Intern'));
    const wanted = '4497515800';
    const text = paneShowsJob(stale, wanted) ? jobDescription(stale) : '';
    expect(text).toBe('');
    // ...and the description that is there belongs to the job that is there, so nothing is lost once it settles.
    expect(jobDescription(stale)).toContain('Growth Intern');
  });

  it('skips a hidden copy left behind by an earlier render', () => {
    const doc = parse(
      `<div id="old"><div>About the job</div>${body(long('Stale Role'))}</div>` + pane('4497515800', 'Product Analyst Intern'),
    );
    const hidden = doc.getElementById('old')!;
    const text = jobDescription(doc, e => !hidden.contains(e));
    expect(text).toContain('Product Analyst Intern');
    expect(text).not.toContain('Stale Role');
  });

  it('returns nothing rather than guessing when the heading is absent', () => {
    expect(jobDescription(parse('<div componentkey="b238c41d"><p>Some unrelated pane</p></div>'))).toBe('');
  });
});
