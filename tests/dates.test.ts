/** Dates are written the way each form shows it wants them, so date pickers keep them. */
import { expect, it } from 'vitest';
import { formatDateLike, isoParts, looksLikeDateHint } from '../src/shared/dates';

it('writes a date like the example in the placeholder', () => {
  expect(formatDateLike('16 June 2014', '2023-08-01')).toBe('1 August 2023');
  expect(formatDateLike('16 Jun 2014', '2023-08-01')).toBe('1 Aug 2023');
  expect(formatDateLike('Jun 16, 2014', '2023-08-21')).toBe('Aug 21, 2023');
  expect(formatDateLike('June 2014', '2023-08')).toBe('August 2023');
  expect(formatDateLike('16/06/2014', '2023-08-01')).toBe('01/08/2023');
  expect(formatDateLike('06/16/2014', '2023-08-01')).toBe('08/01/2023');
  expect(formatDateLike('2014-06-16', '2023-08-01')).toBe('2023-08-01');
});
it('writes a date in a stated format', () => {
  expect(formatDateLike('DD/MM/YYYY', '2023-08-01')).toBe('01/08/2023');
  expect(formatDateLike('mm-dd-yyyy', '2023-08-01')).toBe('08-01-2023');
  expect(formatDateLike('MMM YYYY', '2023-08-01')).toBe('Aug 2023');
  expect(formatDateLike('MM/YYYY', '2023-08')).toBe('08/2023');
});
it('leaves a date alone without a usable hint', () => {
  expect(formatDateLike('', '2023-08-01')).toBe('2023-08-01');
  expect(formatDateLike('Enter date', '2023-08-01')).toBe('2023-08-01');
  expect(formatDateLike('16 June 2014', 'Present')).toBe('Present');
  expect(isoParts('2023-08')).toEqual({ y: '2023', m: 8, d: 1 });
});
it('knows a date box by its placeholder', () => {
  expect(looksLikeDateHint('16 June 2014')).toBe(true);
  expect(looksLikeDateHint('DD/MM/YYYY')).toBe(true);
  expect(looksLikeDateHint('16/06/2014')).toBe(true);
  expect(looksLikeDateHint('Ghaziabad')).toBe(false);
  expect(looksLikeDateHint('e.g. 9876543210')).toBe(false);
  expect(looksLikeDateHint('Mumbai, May 2024 batch topper of the year')).toBe(false);
});
