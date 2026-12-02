/**
 * An address as a form asks for it, rather than as a person writes it.
 *
 * A form almost never has one "address" box. It has line 1, line 2, city, state, PIN and country, and it wants the
 * street in line 1 and nothing else. One free-text string cannot answer those six questions, so the whole address
 * went into line 1 and the rest stayed empty. Here the address is a record, the parser turns a written address into
 * one, and each field takes only its own piece.
 *
 * Current and permanent are separate records. A form that asks for both used to overwrite one with the other,
 * because both matched the same saved detail.
 */

import { CANONICAL_COUNTRIES, CANONICAL_STATES, fold, matchOption } from './normalize';

export type AddressKind = 'current' | 'permanent';

export interface AddressRecord {
  /** House, building or institution, and the street. What a form means by "Address line 1". */
  line1?: string;
  /** Area, locality or landmark. "Address line 2". */
  line2?: string;
  /** The city or town. */
  locality?: string;
  district?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  /** Kept apart because a PO box is not a street address and some forms reject it in line 1. */
  poBox?: string;
}

export const emptyAddress = (): AddressRecord => ({});
export const hasAddress = (a: AddressRecord | undefined): boolean => !!a && Object.values(a).some(v => !!v?.trim());

/** One list for both, taken from the alias tables so a state or country can never be known to one and not the other. */
const KNOWN_COUNTRY = CANONICAL_COUNTRIES;
const KNOWN_STATE = CANONICAL_STATES;

const PO_BOX = /\(?\b(?:post|p\.?o\.?)\s*box(?:\s*(?:no\.?|number|#))?\s*[:.]?\s*([\w-]+)\b\)?/i;
/** An Indian PIN (6 digits), a US ZIP (5 or 5-4), a UK postcode, or a generic 4-6 digit code. */
const POSTAL = /\b([A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}|\d{6}|\d{5}(?:-\d{4})?|\d{4})\b/i;

/**
 * Turns an address written as one line into its parts. Works from the end, where the structure is reliable: country,
 * then postal code, then state, then city. Whatever is left is the street, with the first comma-separated piece as
 * line 1 and the rest as line 2.
 *
 * It never invents a part it cannot see. An address with no recognisable country simply has no country.
 */
export function parseAddress(raw: string): AddressRecord {
  const out: AddressRecord = {};
  let text = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return out;

  const box = PO_BOX.exec(text);
  if (box) {
    out.poBox = box[0].replace(/^\(|\)$/g, '').trim();
    text = text.replace(box[0], ' ');
  }

  let parts = text
    .split(',')
    .map(part => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (!parts.length) return out;

  const popIfCountry = (): void => {
    const last = parts.at(-1);
    if (!last) return;
    // The country may sit alone, or follow the postal code in the same piece ("Uttar Pradesh 201001, India").
    const hit = matchOption(last, KNOWN_COUNTRY);
    if (hit && fold(last).length <= fold(hit).length + 4) {
      out.country = hit;
      parts.pop();
    }
  };
  popIfCountry();

  // The postal code, wherever it sits among the last two pieces.
  for (let i = parts.length - 1; i >= Math.max(0, parts.length - 2); i--) {
    const piece = parts[i];
    if (!piece) continue;
    const code = POSTAL.exec(piece);
    if (!code) continue;
    out.postalCode = code[1]!.toUpperCase();
    const rest = piece.replace(code[0], ' ').replace(/\s+/g, ' ').trim();
    if (rest) parts[i] = rest;
    else parts.splice(i, 1);
    break;
  }

  const popIfState = (): void => {
    const last = parts.at(-1);
    if (!last) return;
    const hit = matchOption(last, KNOWN_STATE);
    if (hit && fold(last).length <= fold(hit).length + 4) {
      out.state = hit;
      parts.pop();
    }
  };
  // The state is read before any second look for a country, because a state abbreviation left behind by the postal
  // code is also a country code somewhere: "IL 62704" is Illinois, and reading it as Israel is the kind of mistake
  // that puts an Indian applicant's address in the wrong hemisphere.
  popIfState();
  if (!out.country) popIfCountry();

  // "Ghaziabad 201001" with nothing else: the one remaining piece is the city, not a street.
  if (parts.length > 1 || (parts.length === 1 && (out.state || out.postalCode))) {
    const locality = parts.pop();
    if (locality) out.locality = locality;
  }

  const line1 = parts[0];
  if (line1) {
    out.line1 = line1;
    const rest = parts.slice(1).join(', ');
    if (rest) out.line2 = rest;
  }
  return out;
}

/** The record written back as one line, for a form with a single address box. */
export function formatAddress(a: AddressRecord): string {
  return [a.line1, a.line2, a.locality, a.district, [a.state, a.postalCode].filter(Boolean).join(' '), a.country, a.poBox]
    .map(part => (part ?? '').trim())
    .filter(Boolean)
    .join(', ');
}

/** Street lines only, used when a form already has separate City/State/Postal fields beside a generic "Address" box. */
export function formatStreetAddress(a: AddressRecord): string {
  return [a.line1, a.line2]
    .map(part => (part ?? '').trim())
    .filter(Boolean)
    .join(', ');
}

/** Canonical merge of a flat one-line address string with explicit structured fields (explicit fields win). */
export function buildAddressRecord(fields: {
  address?: string | undefined;
  city?: string | undefined;
  locality?: string | undefined;
  state?: string | undefined;
  postalCode?: string | undefined;
  pincode?: string | undefined;
  country?: string | undefined;
}): AddressRecord {
  const parsed = fields.address?.trim() ? parseAddress(fields.address.trim()) : emptyAddress();
  const city = fields.locality?.trim() || fields.city?.trim();
  const pin = fields.postalCode?.trim() || fields.pincode?.trim();
  const state = fields.state?.trim();
  const country = fields.country?.trim();
  let { line1, line2, locality } = parsed;
  if (city) {
    // When fields.address omitted its city/state tail, parseAddress placed the final street segment in locality.
    if (locality && locality.toLowerCase() !== city.toLowerCase()) {
      if (!line1) line1 = locality;
      else line2 = line2 ? `${line2}, ${locality}` : locality;
    }
    locality = city;
  }
  return {
    ...parsed,
    ...(line1 ? { line1 } : {}),
    ...(line2 ? { line2 } : {}),
    ...(state ? { state } : {}),
    ...(pin ? { postalCode: pin } : {}),
    ...(locality ? { locality } : {}),
    ...(country ? { country } : {}),
  };
}

export type AddressPart = 'full' | 'line1' | 'line2' | 'locality' | 'district' | 'state' | 'postalCode' | 'country' | 'poBox';

const PART_PATTERNS: [RegExp, AddressPart][] = [
  [
    /\baddress\s*line\s*(?:2|two|ii)\b|\b(?:address\s*)?line\s*2\b|\b(?:apartment|apt|suite|unit|flat|landmark|locality|area|street\s*2)\b/i,
    'line2',
  ],
  [
    /\baddress\s*line\s*(?:1|one|i)\b|\b(?:address\s*)?line\s*1\b|\bstreet\s*address\b|\b(?:house|building|door|plot)\s*(?:no\.?|number)?\b|\bstreet\b/i,
    'line1',
  ],
  [/\b(?:pin\s*code|pincode|postal\s*code|post\s*code|postcode|zip(?:\s*code)?)\b/i, 'postalCode'],
  [/\b(?:state|province|region|union\s*territory)\b/i, 'state'],
  [/\bcountry\b/i, 'country'],
  [/\bdistrict\b/i, 'district'],
  [/\b(?:city|town|village)\b/i, 'locality'],
  [/\b(?:post|p\.?o\.?)\s*box\b/i, 'poBox'],
  [/\baddress\b/i, 'full'],
];

/** Which piece of an address a field is asking for, or undefined when it is not an address field at all. */
export function addressPartFor(label: string, autocomplete = ''): AddressPart | undefined {
  const auto = autocomplete.toLowerCase();
  // The browser's own autofill vocabulary is the most reliable signal a page can give, so it is read first.
  if (/\baddress-line1\b/.test(auto)) return 'line1';
  if (/\baddress-line2\b|\baddress-line3\b/.test(auto)) return 'line2';
  if (/\bpostal-code\b/.test(auto)) return 'postalCode';
  if (/\baddress-level1\b/.test(auto)) return 'state';
  if (/\baddress-level2\b/.test(auto)) return 'locality';
  if (/\baddress-level3\b|\baddress-level4\b/.test(auto)) return 'district';
  if (/\bcountry(-name)?\b/.test(auto)) return 'country';
  if (/\bstreet-address\b/.test(auto)) return 'full';
  for (const [pattern, part] of PART_PATTERNS) if (pattern.test(label)) return part;
  return undefined;
}

/** Whether a label is asking about the permanent address rather than where the person lives now. */
const PERMANENT = /\b(permanent|native|home\s*town|hometown|domicile|parental|family)\b/i;
const CURRENT = /\b(current|present|residential|mailing|correspondence|communication|local)\b/i;

/**
 * Which of the two addresses a field wants. A form that names neither is asking where the person is now, which is
 * what every single-address form means.
 */
export function addressKindFor(label: string, section = ''): AddressKind {
  const text = `${label} ${section}`;
  if (PERMANENT.test(text) && !CURRENT.test(text)) return 'permanent';
  return 'current';
}

/** The value for one field, taken from the right record and the right part. Empty when that part is not known. */
export function addressValue(record: AddressRecord, part: AddressPart, opts?: { hasSiblingParts?: boolean; omitPoBox?: boolean }): string {
  if (part === 'full') {
    const { poBox: _drop, ...withoutPoBox } = record;
    if (opts?.hasSiblingParts) return formatStreetAddress(record) || formatAddress(withoutPoBox);
    if (opts?.omitPoBox) return formatAddress(withoutPoBox);
    return formatAddress(record);
  }
  return (record[part] ?? '').trim();
}
