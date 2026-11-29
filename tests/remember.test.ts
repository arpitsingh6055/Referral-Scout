import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { pageItem, type PageDeps } from '../src/content/page-item';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const deps: PageDeps = { visible: () => true, relation: () => 'not-connected' };
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    get(this: HTMLElement) {
      return this.textContent ?? '';
    },
  });
});

const top = (name: string, slug: string, extra = '') =>
  `<div componentkey="com.linkedin.sdui.profile.card.refXTopcard"><h2>${name}</h2><p>· 2nd</p><p>Talent Partner at Razorpay</p><p>Bengaluru</p><p><a href="/in/${slug}/overlay/contact-info/">Contact info</a></p><p>Razorpay</p>${extra}</div>`;
const page = (title: string, body: string) => parse(`<html><head><title>${title}</title></head><body><main>${body}</main></body></html>`);

it('returns null across LinkedIn profile and job DOM pages under Gate 1 compliance boundary', () => {
  expect(
    pageItem(page('(2) Priya Sharma | LinkedIn', top('Priya Sharma', 'priya-sharma')), 'https://www.linkedin.com/in/priya-sharma/', deps),
  ).toBeNull();
  expect(pageItem(page('Arjun Mehta | LinkedIn', '<h1>Arjun Mehta</h1>'), 'https://www.linkedin.com/in/arjun-mehta/', deps)).toBeNull();
  expect(pageItem(page('LinkedIn', ''), 'https://www.linkedin.com/in/priya-sharma-1a2b3c4d/', deps)).toBeNull();
  expect(
    pageItem(page('APM Intern | Acme | LinkedIn', '<h1>APM Intern</h1>'), 'https://www.linkedin.com/jobs/view/4012345/?trk=x', deps),
  ).toBeNull();
  expect(
    pageItem(
      page('Jobs | LinkedIn', '<h1>APM Intern</h1><a href="/jobs/view/4012345/">APM Intern</a>'),
      'https://www.linkedin.com/jobs/search/?currentJobId=4012345',
      deps,
    ),
  ).toBeNull();
});

it('shows nothing on other LinkedIn pages', () => {
  expect(pageItem(page('Feed | LinkedIn', '<p>feed</p>'), 'https://www.linkedin.com/feed/', deps)).toBeNull();
  expect(pageItem(page('Jobs | LinkedIn', ''), 'https://www.linkedin.com/jobs/', deps)).toBeNull();
});

it('bridges saved people into Workbench contacts so they show up in People', async () => {
  const { clearDatabase } = await import('../src/storage/database');
  await clearDatabase();
  const { updateNetwork } = await import('../src/background/network');
  const { importContacts } = await import('../src/background/bridge');
  const { allContacts } = await import('../src/shared/persistence/campaign-store');

  await updateNetwork(s => ({
    ...s,
    saved: [
      {
        type: 'person',
        url: 'https://www.linkedin.com/in/munmun-telang/',
        title: 'Munmun Telang',
        subtitle: 'Product Manager, D2C @ Glanbia',
        company: 'Glanbia',
        relation: 'not-connected',
        note: 'Great PM mentor',
        savedAt: 1000,
      },
    ],
  }));

  const added = await importContacts(2000);
  expect(added).toBe(1);
  const contacts = await allContacts();
  expect(contacts).toHaveLength(1);
  expect(contacts[0]).toMatchObject({
    name: 'Munmun Telang',
    companyName: 'Glanbia',
    profileUrl: 'https://www.linkedin.com/in/munmun-telang/',
  });
  expect(contacts[0]!.evidence[0]!.claim).toContain('Great PM mentor');
});

it('validates draftConnect and connectNow message schemas', async () => {
  const { draftConnectMessage, connectNowMessage } = await import('../src/shared/network');
  const item = {
    type: 'person' as const,
    url: 'https://www.linkedin.com/in/munmun-telang/',
    title: 'Munmun Telang',
    subtitle: 'Product Manager',
    company: 'Glanbia',
    relation: 'not-connected' as const,
    note: '',
  };
  expect(draftConnectMessage.safeParse({ kind: 'network.draftConnect', item }).success).toBe(true);
  expect(connectNowMessage.safeParse({ kind: 'network.connectNow', item, body: 'Hi Munmun, would love to connect!' }).success).toBe(true);
  expect(connectNowMessage.safeParse({ kind: 'network.connectNow', item, body: 'x'.repeat(201) }).success).toBe(false);
});
