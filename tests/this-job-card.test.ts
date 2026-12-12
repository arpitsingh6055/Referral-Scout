/** On a LinkedIn job page the panel says where that job stands, not only "Fill this application" (12 Dec 2026). */
import { expect, it, vi } from 'vitest';
import { emptyNetwork } from '../src/shared/network';
import { journeys } from '../src/shared/journey';
import type { Detect } from '../src/background/apply';

document.body.innerHTML = '<main id="app"></main>';
vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn(async () => ({ ok: true })) } });
const page = {
  url: 'https://www.linkedin.com/jobs/view/4490552162/',
  title: 'Product Management Internship',
  company: 'FynTune',
  location: 'Navi Mumbai, India',
};
const detect = (pageJob: Detect['pageJob']) => ({ pageJob, history: [] }) as unknown as Detect;

it('names a job that is not in the list yet and offers a referral or saving it', async () => {
  const { thisJobCard } = await import('../src/ui/journey-panel');
  const card = thisJobCard(detect(page), [])!;
  expect(card.textContent).toContain('Product Management Internship');
  expect(card.textContent).toContain('Not in your jobs yet');
  const labels = [...card.querySelectorAll('button')].map(b => b.textContent);
  expect(labels).toEqual(expect.arrayContaining(['Ask for a referral', 'Save for later']));
  expect(labels).not.toContain('Apply now'); // the application card below owns Apply
});

it('shows the stage of a job from the search, with Not for me and its full details', async () => {
  const { thisJobCard } = await import('../src/ui/journey-panel');
  const network = {
    ...emptyNetwork(),
    jobSearch: {
      status: 'choosing',
      found: [{ id: '1', url: page.url, title: page.title, company: page.company, location: page.location, fit: 77 }],
    },
  } as unknown as ReturnType<typeof emptyNetwork>;
  const card = thisJobCard(detect(page), journeys({ network, history: [] }))!;
  expect(card.textContent).toContain('New match');
  expect(card.textContent).toContain('77% fit');
  const labels = [...card.querySelectorAll('button')].map(b => b.textContent);
  expect(labels).toEqual(expect.arrayContaining(['Ask for a referral', 'Not for me', 'Full details →']));
});

it('shows nothing off a LinkedIn job page', async () => {
  const { thisJobCard } = await import('../src/ui/journey-panel');
  expect(thisJobCard(detect(null), [])).toBeNull();
});

it('gives every job row a direct link to the posting, opening in a new tab', async () => {
  const { journeyRow } = await import('../src/ui/journey-panel');
  const network = {
    ...emptyNetwork(),
    jobSearch: {
      status: 'choosing',
      found: [{ id: '1', url: page.url, title: page.title, company: page.company, location: page.location }],
    },
  } as unknown as ReturnType<typeof emptyNetwork>;
  const row = journeyRow(journeys({ network, history: [] })[0]!);
  const a = [...row.querySelectorAll('a')].find(x => x.textContent === 'View job ↗')!;
  expect(a.href).toBe(page.url);
  expect(a.target).toBe('_blank');
  expect(a.closest('button')).toBeNull(); // not nested inside the row's own button
});
