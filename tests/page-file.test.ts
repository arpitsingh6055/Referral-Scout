/** The whole application page goes to ChatGPT as a file, so nothing is cut to fit the message box. */
import { expect, it } from 'vitest';
import { inlineAttachment, withAttachment, ATTACH_OPEN } from '../src/shared/attachment';
import { emptyApplyProfile, fillPrompt, pageFile, personOnly, type PageSnapshot } from '../src/shared/apply';

const page = {
  url: 'https://job-boards.greenhouse.io/acme/jobs/1',
  title: 'Analyst at Acme',
  step: '',
  job: 'We need SQL.',
  form: [{ id: 'f1', frame: 0, kind: 'text', label: 'Why Acme?', required: true }],
  html: '<label>Why Acme?</label><textarea data-rs-id="f1"></textarea>',
  frames: [],
  hasNext: false,
  hasSubmit: true,
  captcha: true,
} as unknown as PageSnapshot;

it('carries the whole page, every field, the job and the full CV in one file', () => {
  const big = 'x'.repeat(300_000);
  const file = pageFile({
    page,
    html: `<main>${big}<textarea data-rs-id="f1"></textarea></main>`,
    background: 'CV: SQL at Foo',
    profile: emptyApplyProfile(),
    name: 'A',
  });
  expect(file.name).toBe('application-page.txt');
  expect(file.text).toContain('data-rs-id="f1"');
  expect(file.text).toContain(big); // never cut
  expect(file.text).toContain('CV: SQL at Foo');
  expect(file.text).toContain('We need SQL.');
  expect(file.text).toContain('"Why Acme?"');
});

it('travels with the prompt and is read inline where attachments are not possible', () => {
  const prompt = fillPrompt({ page, background: 'CV', roles: [], profile: emptyApplyProfile(), name: 'A', linkedinUrl: '', photo: false });
  expect(prompt).toMatch(/attached file application-page\.txt/);
  const both = withAttachment('PROMPT', { name: 'application-page.txt', text: 'PAGE' });
  expect(both.indexOf(ATTACH_OPEN)).toBe('PROMPT'.length);
  expect(inlineAttachment(both)).toBe('PROMPT\n\nATTACHED FILE application-page.txt:\nPAGE');
  expect(inlineAttachment('PROMPT')).toBe('PROMPT');
});

it('leaves only passwords, security checks and one-time codes to the person', () => {
  expect(personOnly({ sensitive: 'password' })).toBe(true);
  expect(personOnly({ sensitive: 'captcha' })).toBe(true);
  expect(personOnly({ sensitive: 'otp' })).toBe(true);
  expect(personOnly({ sensitive: 'legal' })).toBe(false);
  expect(personOnly({ sensitive: 'signature' })).toBe(false);
  expect(personOnly({ sensitive: 'eeo' })).toBe(false);
  expect(personOnly({ sensitive: 'eeo' }, { eeo: 'leave' })).toBe(true);
  expect(emptyApplyProfile().eeo).toBe('decline');
});

it('reads a search-box answer given only as { query, expect } instead of throwing the whole reply away', async () => {
  const { planFromReply } = await import('../src/shared/apply');
  const form = [
    { id: 'a', frame: 0, kind: 'text', label: 'First name', required: true },
    { id: 'u', frame: 0, kind: 'combobox', label: 'University', required: true },
  ] as Parameters<typeof planFromReply>[1];
  const plan = planFromReply(
    {
      fill: [
        { id: 'a', value: 'Arpit', confidence: 'high', why: '' },
        { id: 'u', query: 'IMT Ghaziabad', expect: 'Institute of Management Technology Ghaziabad', confidence: 'medium', why: '' },
      ],
      files: [],
      ask: [],
      summary: '',
    },
    form,
    emptyApplyProfile(),
    false,
  );
  expect(plan.fill.map(f => f.id)).toEqual(['a', 'u']);
  expect(plan.fill[1]!.value).toBe('Institute of Management Technology Ghaziabad');
});

it('takes a longer suggestion only when it is the same thing, never one that merely shares a word', async () => {
  const { sameThingLonger } = await import('../src/shared/normalize');
  expect(sameThingLonger('Ghaziabad, India', 'Ghaziabad, Uttar Pradesh, IND')).toBe(true);
  expect(sameThingLonger('Bengaluru', 'Bengaluru, Karnataka, India')).toBe(true);
  expect(sameThingLonger('Institute of Management Technology Ghaziabad', 'Royal Melbourne Institute of Technology')).toBe(false);
  expect(sameThingLonger('Institute of Management Technology Ghaziabad', 'Indian Institute of Technology, Delhi')).toBe(false);
  expect(sameThingLonger('Pune', 'Uttar Pradesh, India')).toBe(false);
});

it('never matches two names that each have a word of their own', async () => {
  const { matchOption } = await import('../src/shared/normalize');
  expect(matchOption('Institute of Management Technology Ghaziabad', ['Royal Melbourne Institute of Technology'])).toBeUndefined();
  expect(matchOption('Indian Institute of Technology Delhi', ['Indian Institute of Technology Bombay'])).toBeUndefined();
  expect(matchOption('Computer Science Engineering', ['Computer Science and Engineering', 'Mechanical Engineering'])).toBe(
    'Computer Science and Engineering',
  );
});

it('reuses a diversity answer the person gave themselves, and never invents one', async () => {
  const { localPlan, questionKey } = await import('../src/shared/apply');
  const gender = {
    id: 'g',
    frame: 0,
    kind: 'select',
    label: 'Gender',
    required: true,
    options: ['Male', 'Female', 'Other'],
    sensitive: 'eeo',
  } as Parameters<typeof localPlan>[0][number];
  const ctx = { linkedinUrl: '', photo: false };
  expect(localPlan([gender], emptyApplyProfile(), ctx).fill).toEqual([]);
  const answered = { ...emptyApplyProfile(), answers: { [questionKey('Gender')]: 'male' } };
  expect(localPlan([gender], answered, ctx).fill.map(f => f.value)).toEqual(['Male']);
});

it('tells ChatGPT how to date each entry and never to ask for salary or notice period', () => {
  const prompt = fillPrompt({ page, background: 'CV', roles: [], profile: emptyApplyProfile(), name: 'A', linkedinUrl: '', photo: false });
  expect(prompt).toMatch(/last day of that month for an end/);
  expect(prompt).toMatch(/expected end date/);
  expect(prompt).toMatch(/never entered as experience/);
  expect(prompt).toMatch(/TODAY: \d{4}-\d{2}-\d{2}/);
  expect(prompt).not.toMatch(/facts only, from the details or earlier answers; otherwise "ask"/);
});
