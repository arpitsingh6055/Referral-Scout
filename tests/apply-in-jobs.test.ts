/**
 * "Apply now" keeps the person in the job list (13 Dec 2026): it opens the form without filling it, the job's row
 * opens in place with three choices, the other jobs stay listed, and "Skip it" moves on to the next job.
 */
import { expect, it, vi } from 'vitest';
import { emptyNetwork } from '../src/shared/network';

document.body.innerHTML = '<main id="app"></main>';
const sent: Record<string, unknown>[] = [];
const removed: number[] = [];
const detect = { tabId: 7, onboarded: false, kind: 'unsupported', history: [], profile: { details: {} } };
vi.stubGlobal('chrome', {
  runtime: {
    sendMessage: vi.fn(async (req: Record<string, unknown>) => {
      sent.push(req);
      return { ok: true, data: req.kind === 'apply' ? detect : network };
    }),
  },
  tabs: {
    query: vi.fn(async () => [{ id: 3 }]),
    remove: vi.fn(async (id: number) => void removed.push(id)),
    onActivated: { addListener: vi.fn() },
    onUpdated: { addListener: vi.fn() },
  },
});
const job = (id: number, title: string, company: string) => ({
  id: String(id),
  url: `https://www.linkedin.com/jobs/view/${id}/`,
  title,
  company,
  location: 'India',
  fit: 80,
});
const network = {
  ...emptyNetwork(),
  jobSearch: {
    status: 'choosing',
    found: [job(1, 'Product Management Intern', 'Razorpay'), job(2, 'Product Analyst Intern', 'Zepto'), job(3, 'APM Intern', 'Ketto')],
  },
} as unknown as ReturnType<typeof emptyNetwork>;

it('opens the form without filling, keeps the list, and Skip moves on to the next job', async () => {
  const panel = await import('../src/ui/journey-panel');
  const { readSelectedJob } = await import('../src/shared/journey');
  const go = vi.fn();
  panel.bindNavigation(go);
  let root = panel.jobsList(network, {});
  document.body.replaceChildren(root);
  const first = root.querySelector<HTMLElement>('.jr-row')!;
  [...first.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Apply now')!.click();
  await vi.waitFor(() => expect(panel.applyInJobs()).toBe(true));
  expect(go).toHaveBeenCalledWith('referrals'); // no state drawn yet in this test, so it only switches screens

  // Opened, not filled: nothing is typed until the person chooses.
  expect(sent).toContainEqual(expect.objectContaining({ action: 'startForJob', fill: false }));
  expect(sent.some(r => r.action === 'start')).toBe(false);
  expect(panel.applyInJobs()).toBe(true);

  root = panel.jobsList(network, {});
  document.body.replaceChildren(root);
  const inline = root.querySelector<HTMLElement>('.jr-apply-inline')!;
  expect(inline.previousElementSibling!.classList.contains('applying')).toBe(true);
  expect(inline.textContent).toContain('Nothing is filled until you choose');
  const choices = [...inline.querySelectorAll('.jr-apply-choices button')].map(b => b.textContent);
  expect(choices).toEqual(['Skip it, see the next job', 'Get a referral before applying']);
  expect(root.querySelectorAll('.jr-row')).toHaveLength(3); // the other jobs are still there to scroll to

  const firstKey = root.querySelector<HTMLElement>('.jr-row')!.dataset.job;
  [...inline.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Skip it, see the next job')!.click();
  await vi.waitFor(() => expect(removed).toEqual([7])); // the tab Apply opened is closed
  expect(panel.applyInJobs()).toBe(false);
  expect(sent).toContainEqual(expect.objectContaining({ action: 'stop', tabId: 7 }));
  const keys = [...root.querySelectorAll<HTMLElement>('.jr-row')].map(r => r.dataset.job);
  expect(readSelectedJob()).toBe(keys[keys.indexOf(firstKey) + 1]);
  root = panel.jobsList(network, {});
  expect(root.querySelector('.jr-apply-inline')).toBeNull();
});
