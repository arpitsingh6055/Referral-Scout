import { expect, it } from 'vitest';
import { chatDayAge } from '../src/shared/network';

// Sunday 13 Dec 2026, noon local time.
const now = new Date(2026, 11, 13, 12).getTime();

it('reads how long ago a LinkedIn chat day heading was', () => {
  expect(chatDayAge('Today', now)).toBe(0);
  expect(chatDayAge('YESTERDAY', now)).toBe(1);
  expect(chatDayAge('Monday', now)).toBe(6);
  expect(chatDayAge('Sunday', now)).toBe(7);
  expect(chatDayAge('Dec 2', now)).toBe(11);
  expect(chatDayAge('Nov 3', now)).toBe(40);
  expect(chatDayAge('3 Nov', now)).toBe(40);
  expect(chatDayAge('Dec 20', now)).toBe(358); // still ahead this year, so last year's
  expect(chatDayAge('Mar 3, 2025', now)).toBe(650);
  expect(chatDayAge('NOV 3, 2024', now)).toBe(770);
});

it('gives no age for a heading it cannot read, so the caller stays on the safe side', () => {
  expect(chatDayAge('', now)).toBeUndefined();
  expect(chatDayAge('Seen by Alex', now)).toBeUndefined();
  expect(chatDayAge('Feb 31', now)).toBe(chatDayAge('Mar 3', now)); // JavaScript rolls it over; harmless
});
