// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { jobCardClickTarget } from '../src/parsers/network';

/** The results list must be read by clicking each card's real button; clicking the card's outer block does nothing. */
it('clicks the inner button of a December 2026 job card, which has no job link', () => {
  document.body.innerHTML = `<div componentkey="job-card-component-ref-4497515800"><div><div role="button" tabindex="0"><div>Product Analyst Intern</div><div>Fairdeal Market</div></div><button aria-label="Dismiss job">x</button></div></div>`;
  const marker = document.querySelector<HTMLElement>('[componentkey^="job-card-component-ref-"]')!;
  expect(jobCardClickTarget(marker).getAttribute('role')).toBe('button');
  expect(jobCardClickTarget(marker).textContent).toContain('Product Analyst Intern');
});

it('still uses the job link on the older card layout', () => {
  document.body.innerHTML = `<div componentkey="job-card-component-ref-1"><a href="https://www.linkedin.com/jobs/view/1/">Job</a></div>`;
  expect(jobCardClickTarget(document.querySelector<HTMLElement>('[componentkey]')!).tagName).toBe('A');
});
