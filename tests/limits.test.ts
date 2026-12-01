import { describe, expect, it } from 'vitest';
import { countWords, limitsFromText, limitViolations, targetBand, trimToWords, limitLine } from '../src/shared/limits';

describe('counting', () => {
  it('counts words the way a form counts them', () => {
    expect(countWords('one two three')).toBe(3);
    expect(countWords('  one   two  ')).toBe(2);
    expect(countWords('one - two')).toBe(2); // a lone dash is not a word
    expect(countWords('')).toBe(0);
  });
});

describe('reading a limit out of what the page says', () => {
  it('finds a word limit written in the label', () => {
    expect(limitsFromText('Why do you want to join? Answer in a maximum of 250 words.')).toMatchObject({ maxWords: 250 });
    expect(limitsFromText('Tell us about yourself (max 150 words)')).toMatchObject({ maxWords: 150 });
    expect(limitsFromText('250 words or fewer')).toMatchObject({ maxWords: 250 });
    expect(limitsFromText('Up to 300 words')).toMatchObject({ maxWords: 300 });
    expect(limitsFromText('no more than 100 words')).toMatchObject({ maxWords: 100 });
    expect(limitsFromText('(200 words)')).toMatchObject({ maxWords: 200 });
  });
  it('finds a minimum and a range', () => {
    expect(limitsFromText('at least 50 words')).toMatchObject({ minWords: 50 });
    expect(limitsFromText('Write 200 to 250 words')).toMatchObject({ minWords: 200, maxWords: 250 });
    expect(limitsFromText('200-250 words')).toMatchObject({ minWords: 200, maxWords: 250 });
  });
  it('still finds character limits and on-page counters', () => {
    expect(limitsFromText('maximum 500 characters')).toMatchObject({ maxChars: 500 });
    expect(limitsFromText('Minimum 20 characters 0/400')).toMatchObject({ minChars: 20, maxChars: 400 });
  });
  it('is not fooled by a page counter', () => {
    expect(limitsFromText('1/4 pages').maxChars).toBeUndefined();
    expect(limitsFromText('Step 2 of 5').maxWords).toBeUndefined();
  });
  it('finds nothing when the page says nothing', () => {
    expect(limitsFromText('Cover letter')).toEqual({});
  });
});

describe('measuring an answer against its limit', () => {
  const long = Array.from({ length: 400 }, (_, i) => `w${i}`).join(' ');
  it('reports exactly what is over and by how much', () => {
    expect(limitViolations(long, { maxWords: 250 })).toEqual([{ rule: 'max_words', measured: 400, allowed: 250 }]);
    expect(limitViolations('too short', { minWords: 50 })).toEqual([{ rule: 'min_words', measured: 2, allowed: 50 }]);
    expect(limitViolations('fine', { maxWords: 250 })).toEqual([]);
  });
  it('aims for the top of the band, not the limit itself', () => {
    expect(targetBand({ maxWords: 250 })).toEqual({ unit: 'words', low: 200, high: 250 });
    expect(targetBand({ maxChars: 500 })).toEqual({ unit: 'characters', low: 400, high: 500 });
    expect(targetBand({})).toBeUndefined();
  });
  it('trims to a word budget at a sentence end as the last resort', () => {
    const text = 'First sentence here. Second sentence here. Third sentence here.';
    expect(trimToWords(text, 7)).toBe('First sentence here. Second sentence here.');
    expect(trimToWords('short', 50)).toBe('short');
  });
  it('writes the counter line the panel shows', () => {
    expect(limitLine('one two three', { maxWords: 250 })).toBe('3 of 250 words');
    expect(limitLine('abc', { maxChars: 500 })).toBe('3 of 500 characters');
    expect(limitLine('abc', {})).toBe('');
  });
});
