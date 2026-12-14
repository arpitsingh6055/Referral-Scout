// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { findApplyControl, jobIdFromUrl, placeAutoApply } from '../src/content/auto-apply-button';
import { autoApplySender } from '../src/validators/security';

const PAGE = 'chrome-extension://abc/auto-apply.html';
const JOB = 'https://www.linkedin.com/jobs/view/founder-s-office-product-strategy-internship-at-sbnri-4499817790/';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('Auto apply beside LinkedIn’s apply button', () => {
  it('reads the job from both LinkedIn address shapes, and nothing elsewhere', () => {
    expect(jobIdFromUrl(JOB)).toBe('4499817790');
    expect(jobIdFromUrl('https://www.linkedin.com/jobs/view/4499817790/')).toBe('4499817790');
    expect(jobIdFromUrl('https://www.linkedin.com/jobs/search/?currentJobId=4499817790&keywords=pm')).toBe('4499817790');
    expect(jobIdFromUrl('https://www.linkedin.com/jobs/search/?keywords=pm')).toBe('');
    expect(jobIdFromUrl('https://example.com/jobs/view/4499817790/')).toBe('');
  });

  it('sits right after Easy Apply, in the same row, as an Easy Apply button', () => {
    document.body.innerHTML = `<main><div class="row"><div class="jobs-apply-button--top-card"><button aria-label="Easy Apply to Founder's Office at SBNRI">Easy Apply</button></div><button>Save</button></div></main>`;
    const frame = placeAutoApply(document, JOB, PAGE)!;
    expect(frame.src).toBe(`${PAGE}?mode=easy&job=4499817790`);
    const box = frame.parentElement!;
    expect(box.previousElementSibling?.className).toBe('jobs-apply-button--top-card');
    expect(box.nextElementSibling?.textContent).toBe('Save');
  });

  it('knows an Apply on the company’s site', () => {
    document.body.innerHTML = `<main><a aria-label="Apply on company website" href="/safety/go/?url=https%3A%2F%2Fjobs.example.com">Apply</a></main>`;
    expect(placeAutoApply(document, JOB, PAGE)!.src).toContain('mode=external');
  });

  it('ignores job cards in the results list, search filters and LinkedIn’s own Easy Apply window', () => {
    document.body.innerHTML = `<main>
      <ul class="jobs-search-results-list"><li data-job-id="1"><button>Easy Apply</button></li></ul>
      <div aria-label="Search filters"><button>Easy Apply</button></div>
      <div role="dialog"><button>Easy Apply</button></div></main>`;
    expect(findApplyControl(document)).toBeNull();
    expect(placeAutoApply(document, JOB, PAGE)).toBeNull();
  });

  it('is placed once, follows a new job, and goes when the job can no longer be applied for', () => {
    document.body.innerHTML = `<main><button aria-label="Easy Apply to A">Easy Apply</button></main>`;
    const first = placeAutoApply(document, JOB, PAGE);
    expect(placeAutoApply(document, JOB, PAGE)).toBe(first);
    expect(document.querySelectorAll('[data-rs-auto-apply]')).toHaveLength(1);
    const other = placeAutoApply(document, 'https://www.linkedin.com/jobs/search/?currentJobId=42', PAGE)!;
    expect(other).not.toBe(first);
    expect(other.src).toContain('job=42');
    expect(document.querySelectorAll('[data-rs-auto-apply]')).toHaveLength(1);
    document.querySelector('main')!.innerHTML =
      '<span>Applied 2 hours ago</span>' + document.querySelector('[data-rs-auto-apply]')!.outerHTML;
    expect(placeAutoApply(document, JOB, PAGE)).toBeNull();
    expect(document.querySelector('[data-rs-auto-apply]')).toBeNull();
  });

  it('starts a fill only for the extension’s own Auto apply page inside a tab', () => {
    const ok = { id: 'abc', url: `${PAGE}?mode=easy&job=1`, tab: { id: 7 } } as chrome.runtime.MessageSender;
    expect(autoApplySender(ok, 'abc', PAGE)).toBe(7);
    expect(autoApplySender({ ...ok, id: 'other' }, 'abc', PAGE)).toBeUndefined();
    expect(autoApplySender({ ...ok, url: JOB }, 'abc', PAGE)).toBeUndefined(); // a content script on LinkedIn
    expect(autoApplySender({ ...ok, url: 'chrome-extension://abc/sidepanel.html' }, 'abc', PAGE)).toBeUndefined();
    expect(autoApplySender({ id: 'abc', url: ok.url! }, 'abc', PAGE)).toBeUndefined();
  });
});
