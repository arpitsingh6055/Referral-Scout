/** The Jobs tab in the side panel can be searched, filtered and sorted (12 Dec 2026). */
import { expect, it, vi } from 'vitest';
import { emptyNetwork } from '../src/shared/network';

document.body.innerHTML = '<main id="app"></main>';
vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn(async () => ({ ok: true })) } });
const job = (id: number, title: string, company: string, location: string, fit: number, extra = {}) => ({
  id: String(id),
  url: `https://www.linkedin.com/jobs/view/${id}/`,
  title,
  company,
  location,
  fit,
  ...extra,
});
const network = {
  ...emptyNetwork(),
  jobSearch: {
    status: 'choosing',
    found: [
      job(1, 'Product Management Intern', 'Razorpay', 'Bengaluru', 88, { signals: { easyApply: true } }),
      job(2, 'Product Analyst Intern', 'Zepto', 'Mumbai', 62),
      job(3, "Founder's Office Intern", 'Loop Labs', 'Remote', 79),
    ],
  },
} as unknown as ReturnType<typeof emptyNetwork>;
const titles = (root: HTMLElement) => [...root.querySelectorAll('.jr-title')].map(t => t.textContent);

it('narrows by words in any order, by quick filters, sorts by fit, and clears in one press', async () => {
  const { jobsList } = await import('../src/ui/journey-panel');
  const root = jobsList(network, {});
  document.body.append(root);
  expect(titles(root)).toHaveLength(3);

  const search = root.querySelector<HTMLInputElement>('.jr-search')!;
  search.value = 'intern zepto';
  search.dispatchEvent(new Event('input'));
  expect(titles(root)).toEqual(['Product Analyst Intern']);
  expect(root.querySelector('.jr-showing')!.textContent).toContain('Showing 1 of 3 jobs');
  expect(root.querySelector('.jr-rest')).toBeNull(); // "Set aside N" acts on all, so it is hidden while filtering
  expect(root.querySelector('.jr-search')).toBe(search); // the box itself is not rebuilt while typing

  [...root.querySelectorAll<HTMLButtonElement>('.jr-showing button')][0]!.click(); // Clear
  expect(titles(root)).toHaveLength(3);

  [...root.querySelectorAll<HTMLButtonElement>('.chip-toggle')].find(b => b.textContent === 'Strong fit (75%+)')!.click();
  expect(titles(root).sort()).toEqual(["Founder's Office Intern", 'Product Management Intern']);
  [...root.querySelectorAll<HTMLButtonElement>('.chip-toggle')].find(b => b.textContent === 'Remote')!.click();
  expect(titles(root)).toEqual(["Founder's Office Intern"]);
  [...root.querySelectorAll<HTMLButtonElement>('.jr-showing button')][0]!.click();

  const sort = root.querySelector<HTMLSelectElement>('.jr-sort')!;
  sort.value = 'fit';
  sort.dispatchEvent(new Event('change'));
  expect(titles(root)).toEqual(['Product Management Intern', "Founder's Office Intern", 'Product Analyst Intern']);
  sort.value = 'company';
  sort.dispatchEvent(new Event('change'));
  expect(titles(root)).toEqual(["Founder's Office Intern", 'Product Management Intern', 'Product Analyst Intern']);
  sort.value = 'next';
  sort.dispatchEvent(new Event('change'));
});

it('offers no filter chip that could only empty the list', async () => {
  const { jobsList } = await import('../src/ui/journey-panel');
  const chips = [...jobsList(network, {}).querySelectorAll('.chip-toggle')].map(b => b.textContent);
  expect(chips).toEqual(expect.arrayContaining(['Strong fit (75%+)', 'Easy Apply', 'Remote']));
  expect(chips).not.toContain('Saved');
  expect(chips).not.toContain('People found');
});
