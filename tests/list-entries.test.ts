import { describe, expect, it } from 'vitest';
import { entryPlanFull, parseYearMonth, repeatedRows, settleEntryDates, type FormField } from '../src/shared/apply';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const YEARS = Array.from({ length: 50 }, (_, i) => String(2026 - i));
let n = 0;
const f = (label: string, kind: FormField['kind'] = 'text', extra: Partial<FormField> = {}): FormField => ({
  id: `f${++n}`,
  frame: 0,
  kind,
  label,
  required: false,
  ...extra,
});
/** Zoho Recruit's education and experience rows, as read from a real page (13 Dec 2026): no headings, labels repeat. */
function zohoPage(): FormField[] {
  n = 0;
  const edu = () => [
    f('Institute / School'),
    f('Major / Department'),
    f('Degree'),
    f('Month', 'combobox', { options: MONTHS }),
    f('Year', 'combobox', { options: YEARS }),
    f('Month', 'combobox', { options: MONTHS }),
    f('Year', 'combobox', { options: YEARS }),
    f('Currently pursuing', 'checkbox'),
  ];
  const job = () => [
    f('Occupation / Title'),
    f('Company'),
    f('Summary', 'textarea'),
    f('Month', 'combobox', { options: MONTHS }),
    f('Year', 'combobox', { options: YEARS }),
    f('Month', 'combobox', { options: MONTHS }),
    f('Year', 'combobox', { options: YEARS }),
    f('I currently work here', 'checkbox'),
  ];
  return [f('First Name', 'text', { value: 'Asha' }), f('Skill Set'), ...edu(), ...edu(), ...edu(), ...job(), ...job()];
}
const education = [
  { title: 'MBA', organisation: 'Institute A', field: 'Management', start: '2026-07', end: '2028-06', current: true },
  { title: 'B.Tech', organisation: 'College B', field: 'Mechanical', start: '2019', end: '2023' },
  { title: 'CBSE Class XII', organisation: 'School C', end: '2019' },
];
const jobs = [
  { title: 'Analyst', organisation: 'Firm D', description: 'Built things.', start: '2023-08', end: '2026-06' },
  { title: 'Intern', organisation: 'Firm E', start: '2022-02', end: '2022-08' },
];

describe('list entries typed in from what ChatGPT already listed', () => {
  it('finds repeating rows on a page that groups nothing', () => {
    const groups = repeatedRows(zohoPage());
    expect(groups.map(g => [g.length, g[0]!.length])).toEqual([
      [3, 8],
      [2, 8],
    ]);
  });

  it('fills every row of both lists with no new ChatGPT call, and asks only for what the CV leaves out', () => {
    const form = zohoPage();
    const { fill, ask } = entryPlanFull(form, [
      { section: 'Educational Details', label: 'Add education', items: education },
      { section: 'Experience Details', label: 'Add Experience', items: jobs },
    ]);
    const v = Object.fromEntries(fill.map(x => [form.find(y => y.id === x.id)!.id, x.value]));
    const at = (i: number) => form[i]!.id;
    // Row 1, still studying: start July 2026, no end date, "Currently pursuing" ticked.
    expect([v[at(2)], v[at(3)], v[at(4)], v[at(5)], v[at(6)], v[at(7)], v[at(8)], v[at(9)]]).toEqual([
      'Institute A',
      'Management',
      'MBA',
      'July',
      '2026',
      undefined,
      undefined,
      'true',
    ]);
    // Row 2, a degree with years only: June is the month.
    expect([v[at(13)], v[at(14)], v[at(15)], v[at(16)]]).toEqual(['June', '2019', 'June', '2023']);
    // Row 3, Class XII with only the final year: it started the June before.
    expect([v[at(21)], v[at(22)], v[at(23)], v[at(24)]]).toEqual(['June', '2018', 'June', '2019']);
    // Jobs go into the experience rows, never the education ones.
    expect([v[at(26)], v[at(27)], v[at(28)]]).toEqual(['Analyst', 'Firm D', 'Built things.']);
    expect(v[at(34)]).toBe('Intern');
    expect(ask).toEqual([]);
    // Fields outside the lists are left alone.
    expect(v[at(0)]).toBeUndefined();
    expect(v[at(1)]).toBeUndefined();
  });

  it('asks for a degree’s missing years instead of guessing them', () => {
    const form = zohoPage();
    const { ask } = entryPlanFull(form, [{ section: 'Education', items: [{ title: 'B.Com', organisation: 'College F' }] }]);
    expect(ask.map(a => a.question)).toEqual([
      'Start month of B.Com at College F',
      'Start year of B.Com at College F',
      'End month of B.Com at College F',
      'End year of B.Com at College F',
    ]);
  });

  it('reads the dates applicants write', () => {
    expect(parseYearMonth('2019-07')).toEqual({ year: 2019, month: 7 });
    expect(parseYearMonth('07/2019')).toEqual({ year: 2019, month: 7 });
    expect(parseYearMonth('Aug 2021')).toEqual({ year: 2021, month: 8 });
    expect(parseYearMonth('2019')).toEqual({ year: 2019 });
    expect(parseYearMonth('Present')).toEqual({});
    expect(settleEntryDates({ title: 'Class X', end: '2017' }).item).toMatchObject({ start: '2016-06', end: '2017-06' });
    expect(settleEntryDates({ title: 'Class 12', end: '2019-05' }).item).toMatchObject({ start: '2018-06', end: '2019-05' });
    expect(settleEntryDates({ title: 'M.Sc Physics', start: '2021' }).missing).toEqual(['end']);
    expect(settleEntryDates({ title: 'PGDM', start: '2026-07', current: true }).missing).toEqual([]);
  });

  it('names a picker by its row once it shows its choice, so the next read still knows it', () => {
    const form = zohoPage();
    // The second read: the first row's pickers now read "Duration from month" etc., and hold their choices.
    form[5] = { ...form[5]!, label: 'Duration from month', value: 'July' };
    form[6] = { ...form[6]!, label: 'Duration from year', value: '2026' };
    expect(repeatedRows(form)[0]!.length).toBeGreaterThanOrEqual(2);
  });
});

describe('entries still under way', () => {
  it('never fills an end date for one, and counts the rows a list already has', async () => {
    const { dropEndOfCurrent, withRowCounts } = await import('../src/shared/apply');
    const form = zohoPage();
    const fill = [5, 6, 7, 8, 9].map(i => ({
      id: form[i]!.id,
      frame: 0,
      kind: form[i]!.kind,
      label: form[i]!.label,
      value: i === 9 ? 'true' : 'x',
      confidence: 'high' as const,
      why: '',
    }));
    expect(dropEndOfCurrent(fill, form).map(f => f.id)).toEqual([form[5]!.id, form[6]!.id, form[9]!.id]);
    expect(
      withRowCounts(
        [
          { id: 'a', frame: 0, label: 'Add More', section: 'Educational Details Clear Collapse' },
          { id: 'b', frame: 0, label: 'Add More', section: 'Experience Details Clear Collapse' },
        ],
        form,
      ).map(a => a.count),
    ).toEqual([3, 2]);
  });
});

describe('the rows on a real Zoho page', () => {
  it('keeps the fields before the lists out of the first entry, and reads "from" and "to" pickers right', () => {
    n = 0;
    const row = (named: (l: string) => string) => [
      f('Institute / School'),
      f('Major / Department'),
      f('Degree'),
      f(named('from month'), 'combobox', { options: MONTHS }),
      f(named('from year'), 'combobox', { options: YEARS }),
      f(named('to month'), 'combobox', { options: MONTHS }),
      f(named('to year'), 'combobox', { options: YEARS }),
      f('Currently pursuing', 'checkbox'),
    ];
    const form = [
      f('Current Job Title', 'combobox', { options: ['Fresher', 'Analyst'] }),
      f('Skill Set'),
      f('LinkedIn'),
      f('Facebook'),
      ...row(l => `Duration ${l}`),
      ...row(l => `Duration ${l}`),
    ];
    const groups = repeatedRows(form);
    expect(groups.map(g => g.map(r => r[0]!.label))).toEqual([['Institute / School', 'Institute / School']]);
    const { fill } = entryPlanFull(form, [{ section: 'Education', items: education.slice(0, 2) }]);
    const v = Object.fromEntries(fill.map(x => [x.label + '#' + x.id, x.value]));
    expect(
      Object.entries(v)
        .filter(([k]) => /Duration/.test(k))
        .map(([, x]) => x),
    ).toEqual(['July', '2026', 'June', '2019', 'June', '2023']);
  });
});

describe('the review progress bar', () => {
  it('fills most of the way by the usual time and never reaches 100% on its own', async () => {
    const { bufferPercent } = await import('../src/ui/workbench/components/guided-review');
    expect(bufferPercent(0, 35_000)).toBe(0);
    expect(bufferPercent(35_000, 35_000)).toBeGreaterThan(75);
    expect(bufferPercent(10 * 60_000, 35_000)).toBe(97);
    const seq = [5, 10, 20, 40, 80].map(s => bufferPercent(s * 1000, 35_000));
    expect([...seq].sort((a, b) => a - b)).toEqual(seq);
  });
});
