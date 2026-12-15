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

it('clicks the card itself on the 15 Dec 2026 layout, never its Dismiss button', () => {
  // As read live: the card is the role="button" element with the componentkey; a copy of the key sits inside it,
  // and the only <button> is "Dismiss … job", which hides the job from the person's LinkedIn.
  document.body.innerHTML = `<div role="button" tabindex="0" componentkey="job-card-component-ref-4448595448"><div componentkey="job-card-component-ref-4448595448"><p>Product Manager Intern</p><p>Pipevia</p><button aria-label="Dismiss Product Manager Intern job">x</button></div></div>`;
  const marker = document.querySelector<HTMLElement>('[componentkey="job-card-component-ref-4448595448"]')!;
  const target = jobCardClickTarget(marker);
  expect(target).toBe(marker);
  expect(target.tagName).not.toBe('BUTTON');
});

it('never returns a Dismiss or Save button, whatever the layout', () => {
  document.body.innerHTML = `<div componentkey="job-card-component-ref-9"><div><button aria-label="Dismiss X job">x</button><button aria-label="Save X job">s</button></div></div>`;
  const target = jobCardClickTarget(document.querySelector<HTMLElement>('[componentkey]')!);
  expect(target.tagName).not.toBe('BUTTON');
});
