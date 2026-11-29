import { expect, it } from 'vitest';
import { pageItem } from '../src/content/page-item';

/* Structure copied from two saved LinkedIn pages (November 2026): the split job-search view, where the address is
   /jobs/search-results/?currentJobId=... and the selected job is shown on the right. */
const splitView = (id: string, title: string, line: string, about: string) =>
  new DOMParser().parseFromString(
    `<title>${title} | ${about} | LinkedIn</title><main>
  <div><a href="https://www.linkedin.com/jobs/view/999/">Another job in the list</a><p>Antino</p><p>Gurgaon (On-site)</p></div>
  <div><div><p><span><a href="https://www.linkedin.com/jobs/view/${id}/?trackingId=x">${title}</a></span></p></div><div><p><span>${line}</span></p></div></div>
  <div componentkey="JobDetails_AboutTheCompany_${id}"><a href="https://www.linkedin.com/company/x/life/">${about} 409,108 followers</a></div></main>`,
    'text/html',
  );
const read = (doc: Document, href: string) => pageItem(doc, href, {} as never);

it('returns null on LinkedIn split job-search views under v0.62.0 Gate 1 boundary', () => {
  const doc = splitView('4478433477', 'Product Management Intern', 'DeHaat • Gurugram, Haryana, India (On-site)', 'DeHaat');
  expect(read(doc, 'https://www.linkedin.com/jobs/search-results/?currentJobId=4478433477&keywords=product%20intern')).toBeNull();
});

it('returns null even when About the company fallback markup exists on LinkedIn', () => {
  const doc = splitView('4483425029', 'Software engineer', '', 'Barclays');
  doc.querySelectorAll('p').forEach(p => {
    if (!p.textContent?.trim()) p.remove();
  });
  expect(read(doc, 'https://www.linkedin.com/jobs/search-results/?currentJobId=4483425029')).toBeNull();
});

it('never scrapes LinkedIn suggested referrers or alum flags from job pages', () => {
  const doc = splitView('4478433477', 'Product Management Intern', 'DeHaat • Gurugram, Haryana, India (On-site)', 'DeHaat');
  doc.querySelector('main')!.insertAdjacentHTML(
    'beforeend',
    `<div componentkey="JobDetailsPeopleWhoCanHelpSlot_4478433477"><h2>People you can reach out to</h2>
    <div><a href="https://www.linkedin.com/in/nikhil-singh-206689268/"><p>Nikhil Singh <span>• 2nd</span></p><p>Sales Manager</p><p>School alum</p></a><button>Connect</button></div></div>`,
  );
  expect(read(doc, 'https://www.linkedin.com/jobs/search-results/?currentJobId=4478433477')).toBeNull();
});
