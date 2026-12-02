import { describe, expect, it } from 'vitest';
import { parseAddress, formatAddress, addressPartFor, addressKindFor, addressValue, buildAddressRecord } from '../src/shared/address';

const IMT =
  'The Institute of Management Technology (IMT), Raj Nagar, Hapur Road, Ghaziabad, Uttar Pradesh 201001, India (Post Box No. 137)';

describe('parsing an address written as one line', () => {
  it('splits the IMT address into the parts a form asks for', () => {
    expect(parseAddress(IMT)).toEqual({
      line1: 'The Institute of Management Technology (IMT)',
      line2: 'Raj Nagar, Hapur Road',
      locality: 'Ghaziabad',
      state: 'Uttar Pradesh',
      postalCode: '201001',
      country: 'India',
      poBox: 'Post Box No. 137',
    });
  });
  it('handles a US address', () => {
    expect(parseAddress('123 Main St, Apt 4, Springfield, IL 62704, USA')).toEqual({
      line1: '123 Main St',
      line2: 'Apt 4',
      locality: 'Springfield',
      state: 'Illinois',
      postalCode: '62704',
      country: 'United States',
    });
  });
  it('invents nothing it cannot see', () => {
    expect(parseAddress('12 Park Lane')).toEqual({ line1: '12 Park Lane' });
    expect(parseAddress('')).toEqual({});
  });
  it('round-trips back to one line for a form with a single box', () => {
    expect(formatAddress(parseAddress(IMT))).toContain('Ghaziabad');
    expect(formatAddress(parseAddress(IMT))).toContain('Uttar Pradesh 201001');
  });
});

describe('which part a field is asking for', () => {
  it('reads the browser autofill vocabulary first', () => {
    expect(addressPartFor('Whatever', 'address-line1')).toBe('line1');
    expect(addressPartFor('Whatever', 'postal-code')).toBe('postalCode');
    expect(addressPartFor('Whatever', 'address-level1')).toBe('state');
    expect(addressPartFor('Whatever', 'address-level2')).toBe('locality');
    expect(addressPartFor('Whatever', 'country-name')).toBe('country');
  });
  it('falls back to the label, and tells line 1 from line 2', () => {
    expect(addressPartFor('Address line 1')).toBe('line1');
    expect(addressPartFor('Address line 2')).toBe('line2');
    expect(addressPartFor('Street address')).toBe('line1');
    expect(addressPartFor('PIN code')).toBe('postalCode');
    expect(addressPartFor('State / Province')).toBe('state');
    expect(addressPartFor('City')).toBe('locality');
    expect(addressPartFor('Current address')).toBe('full');
    expect(addressPartFor('Email address')).toBe('full'); // caller checks the field kind first
    expect(addressPartFor('Notice period')).toBeUndefined();
  });
});

describe('current versus permanent', () => {
  it('keeps the two apart, and treats an unqualified address as the current one', () => {
    expect(addressKindFor('Current address')).toBe('current');
    expect(addressKindFor('Permanent address')).toBe('permanent');
    expect(addressKindFor('Native place')).toBe('permanent');
    expect(addressKindFor('Address line 1')).toBe('current');
    expect(addressKindFor('Address line 1', 'Permanent address')).toBe('permanent');
  });
});

describe('taking one piece out of a record', () => {
  it('gives only that piece, never the whole string', () => {
    const record = parseAddress(IMT);
    expect(addressValue(record, 'line1')).toBe('The Institute of Management Technology (IMT)');
    expect(addressValue(record, 'postalCode')).toBe('201001');
    expect(addressValue(record, 'district')).toBe('');
  });
  it('preserves trailing street segments when explicit city differs in buildAddressRecord', () => {
    const rec = buildAddressRecord({
      address: 'The Institute of Management Technology (IMT), Raj Nagar, Hapur Road, Post Box No. 137',
      city: 'Ghaziabad',
      state: 'Uttar Pradesh',
      postalCode: '201001',
      country: 'India',
    });
    expect(rec.line1).toBe('The Institute of Management Technology (IMT)');
    expect(rec.line2).toBe('Raj Nagar, Hapur Road');
    expect(rec.locality).toBe('Ghaziabad');
    expect(rec.poBox).toBe('Post Box No. 137');
  });
});
