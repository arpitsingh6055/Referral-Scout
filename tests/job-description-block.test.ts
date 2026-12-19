import { expect, it } from 'vitest';
import { emptyNetwork } from '../src/shared/network';
import { descriptionIds, jobKey } from '../src/shared/journey';

it('finds a job description by the search id and by the LinkedIn job number', () => {
  const s = {
    ...emptyNetwork(),
    jobSearch: {
      status: 'choosing' as const,
      cursor: 0,
      startedAt: 1,
      found: [
        {
          id: 'google:abc==',
          url: 'https://www.google.com/search?ibp=htl;jobs&q=x&htidocid=abc%3D%3D',
          title: 'PM Intern',
          company: 'Acme',
          location: '',
          insight: '',
          term: 'pm',
          score: 1,
          picked: false,
        },
      ],
    },
  };
  expect(descriptionIds(s, { key: 'x', url: 'https://www.linkedin.com/jobs/view/4504177362/' })).toEqual(['4504177362']);
  const google = 'https://www.google.com/search?ibp=htl;jobs&q=x&htidocid=abc%3D%3D';
  expect(descriptionIds(s, { key: jobKey(google), url: google })).toEqual(['google:abc==']);
});
