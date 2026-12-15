import { expect, it } from 'vitest';
import { linkedinJobsOn } from '../src/shared/job-sites';

it('searches LinkedIn jobs unless turned off', () => {
  expect(linkedinJobsOn(undefined, 0)).toBe(true);
  expect(linkedinJobsOn(true, 2)).toBe(true);
  expect(linkedinJobsOn(false, 1)).toBe(false);
});

it('keeps LinkedIn on when it is the only place left to search', () => {
  expect(linkedinJobsOn(false, 0)).toBe(true);
});
