import { describe, expect, it } from 'vitest';

import { justApplied } from '../src/shared/journey';

const now = 1_800_000_000_000;
const sent = {
  title: 'Product Intern',
  company: 'Rubrik',
  url: 'https://www.rubrik.com/company/careers/departments/job?gh_jid=834',
  at: now - 60_000,
};

describe('after an application is sent', () => {
  it('recognises the thank-you page as the application just sent, so the card stops offering to fill it', () => {
    expect(justApplied({ url: 'https://www.rubrik.com/company/careers/departments/thank-you?gh_jid=834', history: [sent] }, now)).toBe(
      sent,
    );
    // Another site's confirmation page counts too: the address says it is one.
    expect(justApplied({ url: 'https://boards.greenhouse.io/rubrik/confirmation', history: [sent] }, now)).toBe(sent);
  });
  it('does not claim a page on another site, or an application from hours ago', () => {
    expect(justApplied({ url: 'https://jobs.lever.co/other/123', history: [sent] }, now)).toBeNull();
    expect(justApplied({ url: 'https://www.rubrik.com/thank-you', history: [{ ...sent, at: now - 3 * 3600_000 }] }, now)).toBeNull();
    expect(justApplied({ url: 'https://www.rubrik.com/thank-you', history: [] }, now)).toBeNull();
  });
});
