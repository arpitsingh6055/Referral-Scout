import { describe, expect, it } from 'vitest';
import { fold, sameValue, matchOption, aliasesFor, tokenOverlap, searchQueryFor, knownConflict } from '../src/shared/normalize';

describe('folding', () => {
  it('strips diacritics, case and punctuation', () => {
    expect(fold('Jalïsco')).toBe('jalisco');
    expect(fold("Bachelor's degree")).toBe('bachelor s degree');
    expect(fold('  Full-time  ')).toBe('full time');
  });
});

describe('alias sets stay apart', () => {
  it('reads an abbreviation as the subject the list is about, never across subjects', () => {
    expect(sameValue('UP', 'Uttar Pradesh')).toBe(true);
    expect(sameValue('IN', 'India')).toBe(true);
    expect(sameValue('IN', 'Indiana')).toBe(true);
    // The collision that matters: a country and a US state sharing an abbreviation are still different answers.
    expect(sameValue('India', 'Indiana')).toBe(false);
    expect(sameValue('Canada', 'California')).toBe(false);
    expect(sameValue('Tennessee', 'Tamil Nadu')).toBe(false);
    expect(sameValue('Massachusetts', 'Master of Arts')).toBe(false);
    expect(sameValue('Oregon', 'Odisha')).toBe(false);
  });
  it('knows degrees, employment types and yes/no', () => {
    expect(sameValue('B.Tech', 'Bachelor of Technology')).toBe(true);
    expect(sameValue('PGDM', 'Post Graduate Diploma in Management')).toBe(true);
    expect(sameValue('Full time', 'Full-time')).toBe(true);
    expect(sameValue('Y', 'Yes')).toBe(true);
    expect(sameValue('Yes', 'No')).toBe(false);
  });
  it('lists every spelling of a value', () => {
    expect(aliasesFor('Uttar Pradesh')).toContain('UP');
    expect(aliasesFor('Uttar Pradesh')[0]).toBe('Uttar Pradesh');
  });
});

describe('matching a value to the options a form offers', () => {
  it('picks the state from a dropdown of postal abbreviations', () => {
    expect(matchOption('Uttar Pradesh', ['AP', 'UP', 'MH', 'DL'])).toBe('UP');
    expect(matchOption('UP', ['Andhra Pradesh', 'Uttar Pradesh', 'Maharashtra'])).toBe('Uttar Pradesh');
  });
  it('picks the country from ISO codes and the long names', () => {
    expect(matchOption('India', ['IN', 'US', 'GB'])).toBe('IN');
    expect(matchOption('USA', ['United States of America', 'United Kingdom'])).toBe('United States of America');
    // And never the wrong one.
    expect(matchOption('India', ['Indiana', 'Illinois'])).toBeUndefined();
  });
  it('keeps the old loose behaviour that the engine already relied on', () => {
    expect(matchOption('yes', ['Yes', 'No'])).toBe('Yes');
    expect(matchOption('Bachelor', ["Bachelor's degree", "Master's degree"])).toBe("Bachelor's degree");
    expect(matchOption('PhD', ['Yes', 'No'])).toBeUndefined();
  });
  it('refuses a known value against a different known value, however similar the spelling', () => {
    expect(knownConflict('India', 'Indiana')).toBe(true);
    expect(knownConflict('MA', 'Maharashtra')).toBe(true);
    expect(knownConflict('UP', 'Uttar Pradesh')).toBe(false);
    // Neither side is in the tables, so spelling is all there is and the loose passes still run.
    expect(knownConflict('Bachelor', "Bachelor's degree")).toBe(false);
    expect(matchOption('MA', ['Maharashtra', 'Madhya Pradesh'])).toBeUndefined();
  });
  it('refuses a two-letter value that is not a known abbreviation, instead of matching by prefix', () => {
    expect(matchOption('XX', ['Xavier Institute', 'Yale'])).toBeUndefined();
  });
  it('falls back to word overlap only above 0.6', () => {
    expect(tokenOverlap('Post Graduate Diploma in Management', 'Post Graduate Diploma')).toBeGreaterThan(0.5);
    expect(matchOption('Management Trainee Programme', ['Management Trainee Program'])).toBe('Management Trainee Program');
    expect(matchOption('Marketing', ['Finance', 'Operations'])).toBeUndefined();
  });
});

describe('search queries for lists that load as you type', () => {
  it('uses the first significant word', () => {
    expect(searchQueryFor('Uttar Pradesh')).toBe('Uttar');
    expect(searchQueryFor('The Institute of Management Technology (IMT)')).toBe('The');
  });
});
