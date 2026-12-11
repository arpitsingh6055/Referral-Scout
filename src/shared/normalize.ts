/**
 * Matching a written value to the option a form actually offers.
 *
 * The old `matchOption` compared lowercased, whitespace-collapsed text with exact, prefix and substring passes. That
 * is right for "Full time" against "Full-time" and wrong for every case a real form throws: a state dropdown of
 * postal abbreviations ("UP") against the state as a person writes it ("Uttar Pradesh"), a country list of ISO codes,
 * a degree written "B.Tech" in the CV and "Bachelor of Technology" on the form, and anything carrying a diacritic.
 *
 * Nothing here touches the browser, so every alias table can be tested on its own.
 */

/** Lowercase, strip diacritics, drop punctuation and collapse whitespace. "Jalisco" and "Jalïsco" fold the same. */
export function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const tokens = (value: string): string[] => fold(value).split(' ').filter(Boolean);
const SMALL_WORDS = new Set(['of', 'the', 'and', 'for', 'in', 'at', 'a', 'an', 'to', 'on']);

/** Two-way alias groups: every member of a group means the same answer. */
type Group = readonly string[];

/** Indian states and union territories, with the abbreviations ATS dropdowns actually ship. */
const INDIAN_STATES: Group[] = [
  ['Andhra Pradesh', 'AP'],
  ['Arunachal Pradesh', 'AR'],
  ['Assam', 'AS'],
  ['Bihar', 'BR'],
  ['Chhattisgarh', 'Chattisgarh', 'CG'],
  ['Goa', 'GA'],
  ['Gujarat', 'GJ'],
  ['Haryana', 'HR'],
  ['Himachal Pradesh', 'HP'],
  ['Jharkhand', 'JH'],
  ['Karnataka', 'KA'],
  ['Kerala', 'KL'],
  ['Madhya Pradesh', 'MP'],
  ['Maharashtra', 'MH'],
  ['Manipur', 'MN'],
  ['Meghalaya', 'ML'],
  ['Mizoram', 'MZ'],
  ['Nagaland', 'NL'],
  ['Odisha', 'Orissa', 'OR', 'OD'],
  ['Punjab', 'PB'],
  ['Rajasthan', 'RJ'],
  ['Sikkim', 'SK'],
  ['Tamil Nadu', 'TN'],
  ['Telangana', 'TS', 'TG'],
  ['Tripura', 'TR'],
  ['Uttar Pradesh', 'UP'],
  ['Uttarakhand', 'Uttaranchal', 'UK', 'UA'],
  ['West Bengal', 'WB'],
  ['Delhi', 'New Delhi', 'NCT of Delhi', 'National Capital Territory of Delhi', 'DL'],
  ['Jammu and Kashmir', 'Jammu & Kashmir', 'JK'],
  ['Ladakh', 'LA'],
  ['Puducherry', 'Pondicherry', 'PY'],
  ['Chandigarh', 'CH'],
  ['Andaman and Nicobar Islands', 'Andaman & Nicobar Islands', 'AN'],
  ['Dadra and Nagar Haveli and Daman and Diu', 'Daman and Diu', 'DH', 'DN', 'DD'],
  ['Lakshadweep', 'LD'],
];

const US_STATES: Group[] = [
  ['Alabama', 'AL'],
  ['Alaska', 'AK'],
  ['Arizona', 'AZ'],
  ['Arkansas', 'AR'],
  ['California', 'CA'],
  ['Colorado', 'CO'],
  ['Connecticut', 'CT'],
  ['Delaware', 'DE'],
  ['District of Columbia', 'Washington DC', 'DC'],
  ['Florida', 'FL'],
  ['Georgia', 'GA'],
  ['Hawaii', 'HI'],
  ['Idaho', 'ID'],
  ['Illinois', 'IL'],
  ['Indiana', 'IN'],
  ['Iowa', 'IA'],
  ['Kansas', 'KS'],
  ['Kentucky', 'KY'],
  ['Louisiana', 'LA'],
  ['Maine', 'ME'],
  ['Maryland', 'MD'],
  ['Massachusetts', 'MA'],
  ['Michigan', 'MI'],
  ['Minnesota', 'MN'],
  ['Mississippi', 'MS'],
  ['Missouri', 'MO'],
  ['Montana', 'MT'],
  ['Nebraska', 'NE'],
  ['Nevada', 'NV'],
  ['New Hampshire', 'NH'],
  ['New Jersey', 'NJ'],
  ['New Mexico', 'NM'],
  ['New York', 'NY'],
  ['North Carolina', 'NC'],
  ['North Dakota', 'ND'],
  ['Ohio', 'OH'],
  ['Oklahoma', 'OK'],
  ['Oregon', 'OR'],
  ['Pennsylvania', 'PA'],
  ['Rhode Island', 'RI'],
  ['South Carolina', 'SC'],
  ['South Dakota', 'SD'],
  ['Tennessee', 'TN'],
  ['Texas', 'TX'],
  ['Utah', 'UT'],
  ['Vermont', 'VT'],
  ['Virginia', 'VA'],
  ['Washington', 'WA'],
  ['West Virginia', 'WV'],
  ['Wisconsin', 'WI'],
  ['Wyoming', 'WY'],
];

/**
 * Countries. Not the whole ISO list: the ones a job application actually offers, with the ISO codes and the
 * alternative names forms use ("United States of America", "USA", "US", "UK", "Great Britain", "UAE").
 */
const COUNTRIES: Group[] = [
  ['India', 'IN', 'IND', 'Republic of India', 'Bharat'],
  ['United States', 'United States of America', 'USA', 'US', 'U.S.', 'U.S.A.', 'America'],
  ['United Kingdom', 'UK', 'GB', 'GBR', 'Great Britain', 'England'],
  ['Canada', 'CA', 'CAN'],
  ['Australia', 'AU', 'AUS'],
  ['Germany', 'DE', 'DEU', 'Deutschland'],
  ['France', 'FR', 'FRA'],
  ['Netherlands', 'NL', 'NLD', 'The Netherlands', 'Holland'],
  ['Ireland', 'IE', 'IRL'],
  ['Singapore', 'SG', 'SGP'],
  ['United Arab Emirates', 'UAE', 'AE', 'ARE'],
  ['Switzerland', 'CH', 'CHE'],
  ['Sweden', 'SE', 'SWE'],
  ['Spain', 'ES', 'ESP'],
  ['Italy', 'IT', 'ITA'],
  ['Japan', 'JP', 'JPN'],
  ['China', 'CN', 'CHN'],
  ['Hong Kong', 'HK', 'HKG'],
  ['New Zealand', 'NZ', 'NZL'],
  ['Poland', 'PL', 'POL'],
  ['Brazil', 'BR', 'BRA'],
  ['Mexico', 'MX', 'MEX'],
  ['South Africa', 'ZA', 'ZAF'],
  ['Israel', 'IL', 'ISR'],
  ['Saudi Arabia', 'SA', 'SAU'],
  ['Qatar', 'QA', 'QAT'],
  ['Nigeria', 'NG', 'NGA'],
  ['Kenya', 'KE', 'KEN'],
  ['Bangladesh', 'BD', 'BGD'],
  ['Pakistan', 'PK', 'PAK'],
  ['Sri Lanka', 'LK', 'LKA'],
  ['Nepal', 'NP', 'NPL'],
];

/** Qualifications, where a CV and a form almost never use the same words. */
const DEGREES: Group[] = [
  ['Bachelor of Technology', 'B.Tech', 'BTech', 'B Tech', 'BE/BTech'],
  ['Bachelor of Engineering', 'B.E.', 'BE', 'B E'],
  ['Bachelor of Science', 'B.Sc', 'BSc', 'B.S.', 'BS'],
  ['Bachelor of Commerce', 'B.Com', 'BCom'],
  ['Bachelor of Arts', 'B.A.', 'BA'],
  ['Bachelor of Business Administration', 'BBA'],
  ['Bachelor of Computer Applications', 'BCA'],
  ['Master of Business Administration', 'MBA'],
  ['Post Graduate Diploma in Management', 'PGDM', 'PGP', 'Post-Graduate Diploma in Management'],
  ['Master of Technology', 'M.Tech', 'MTech'],
  ['Master of Science', 'M.Sc', 'MSc', 'M.S.', 'MS'],
  ['Master of Commerce', 'M.Com', 'MCom'],
  ['Master of Arts', 'M.A.', 'MA'],
  ['Master of Computer Applications', 'MCA'],
  ['Doctor of Philosophy', 'PhD', 'Ph.D.', 'Doctorate'],
  ['Chartered Accountant', 'CA'],
  ['Higher Secondary', 'Class XII', 'Class 12', '12th', 'XII', 'Senior Secondary', 'Intermediate', 'HSC'],
  ['Secondary', 'Class X', 'Class 10', '10th', 'X', 'SSC', 'SSLC', 'Matriculation'],
  ['Diploma', 'Polytechnic Diploma'],
];

/** Employment types, which differ only in punctuation and case but are compared as option text. */
const EMPLOYMENT: Group[] = [
  ['Full-time', 'Full time', 'Fulltime', 'Permanent', 'Regular'],
  ['Part-time', 'Part time', 'Parttime'],
  ['Internship', 'Intern', 'Trainee', 'Summer Internship'],
  ['Contract', 'Contractual', 'Fixed-term', 'Fixed term'],
  ['Freelance', 'Self-employed', 'Self employed', 'Consultant'],
  ['Apprenticeship', 'Apprentice'],
];

/** Yes / No, which forms write a dozen ways. Kept apart from the rest so a bare "Y" never matches a state. */
const BOOLEANS: Group[] = [
  ['Yes', 'Y', 'True', 'Affirmative', 'I do', 'I am'],
  ['No', 'N', 'False', 'Negative', 'I do not', 'I am not'],
];

/**
 * The groups, kept in separate sets on purpose. Abbreviations collide across subjects: "IN" is Indiana and India,
 * "CA" is California, Canada and Chartered Accountant, "TN" is Tamil Nadu and Tennessee, "MA" is Massachusetts and
 * Master of Arts. Merging every group that shares an abbreviation into one bucket would make "India" and "Indiana"
 * the same answer, so a value bridges to another only inside one group of one set.
 */
const ALIAS_SETS: Group[][] = [[...INDIAN_STATES, ...US_STATES], COUNTRIES, DEGREES, EMPLOYMENT, BOOLEANS];

/**
 * The canonical spelling of every state and country the tables know: the first member of each group. Exported so
 * the address parser works from one list rather than keeping its own copy, which drifted and left US states out.
 */
export const CANONICAL_STATES: readonly string[] = [...INDIAN_STATES, ...US_STATES].map(group => group[0]!);
export const CANONICAL_COUNTRIES: readonly string[] = COUNTRIES.map(group => group[0]!);

/** For each set: folded member -> the indices of the groups it appears in (more than one when it is ambiguous). */
const ALIAS_INDEX: Map<string, number[]>[] = ALIAS_SETS.map(groups => {
  const index = new Map<string, number[]>();
  groups.forEach((group, groupIndex) => {
    for (const member of group) {
      const key = fold(member);
      if (!key) continue;
      const found = index.get(key);
      if (found) {
        if (!found.includes(groupIndex)) found.push(groupIndex);
      } else index.set(key, [groupIndex]);
    }
  });
  return index;
});

/** Every way of writing this value that the tables know about, the value itself first. */
export function aliasesFor(value: string): string[] {
  const key = fold(value);
  const out = new Set<string>([value]);
  ALIAS_SETS.forEach((groups, setIndex) => {
    for (const groupIndex of ALIAS_INDEX[setIndex]!.get(key) ?? []) for (const member of groups[groupIndex]!) out.add(member);
  });
  return [value, ...[...out].filter(member => fold(member) !== key)];
}

/**
 * Whether two values mean the same answer, allowing for diacritics, punctuation and a known alias. True only when
 * both appear in the same group of the same set, so "IN" means India against a country list and Indiana against a
 * state list, and never the other one.
 */
export function sameValue(a: string, b: string): boolean {
  const x = fold(a);
  const y = fold(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return ALIAS_INDEX.some(index => {
    const left = index.get(x);
    const right = index.get(y);
    return !!left && !!right && left.some(groupIndex => right.includes(groupIndex));
  });
}

/** Whether the tables know this value precisely: it is a listed spelling of a state, country, degree, type or yes/no. */
export function known(value: string): boolean {
  const key = fold(value);
  return !!key && ALIAS_INDEX.some(index => index.has(key));
}

/**
 * Two values the tables know precisely, which are not the same answer, are definitively different — whatever their
 * spelling suggests. This is what stops "India" selecting "Indiana", and "MA" selecting "Maharashtra": both sides
 * are known, so no amount of shared prefix makes them the same place.
 */
export const knownConflict = (a: string, b: string): boolean => known(a) && known(b) && !sameValue(a, b);

/** How much two labels overlap, 0 to 1, by shared words. Used only as the last resort. */
export function tokenOverlap(a: string, b: string): number {
  const x = new Set(tokens(a));
  const y = new Set(tokens(b));
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const token of x) if (y.has(token)) shared++;
  return shared / Math.max(x.size, y.size);
}

/**
 * The listed option a value names. Passes, in order: fold-exact, alias-exact, fold-prefix either way, substring, and
 * a token overlap of at least 0.6. Anything looser is a guess, and a guess on a real application is the expensive
 * error, so it returns undefined and the caller asks the person instead.
 */
export function matchOption(value: string, options: readonly string[]): string | undefined {
  const raw = value.trim();
  if (!raw || !options.length) return undefined;
  const target = fold(raw);
  if (!target) return undefined;
  const exact = options.find(option => fold(option) === target);
  if (exact) return exact;
  const alias = options.find(option => sameValue(raw, option));
  if (alias) return alias;
  // Past this point the passes are spelling-based, so anything the tables can already tell apart is removed first.
  const candidates = options.filter(option => !knownConflict(raw, option));
  // A one- or two-letter answer is only ever an abbreviation; matching it by prefix would make "CA" select
  // "Canada" in a list of Indian states. Aliases above already cover the real abbreviations.
  if (target.length >= 3) {
    const prefix = candidates.find(option => {
      const candidate = fold(option);
      return !!candidate && (candidate.startsWith(target) || target.startsWith(candidate));
    });
    if (prefix) return prefix;
    const inside = candidates.find(option => {
      const candidate = fold(option);
      return !!candidate && (candidate.includes(target) || (target.length > 3 && candidate.length > 2 && target.includes(candidate)));
    });
    if (inside) return inside;
  }
  // Word overlap, with two guards. Small words ("of", "the") are not evidence. And when each side has a word of its
  // own, they name different things however many words they share: "Indian Institute of Technology Delhi" is not
  // "... Bombay", and "Institute of Management Technology Ghaziabad" is not "Royal Melbourne Institute of Technology".
  const content = (text: string) => tokens(text).filter(word => !SMALL_WORDS.has(word));
  const mine = content(raw);
  const scored = candidates
    .filter(option => {
      const theirs = content(option);
      return !(mine.some(word => !theirs.includes(word)) && theirs.some(word => !mine.includes(word)));
    })
    .map(option => ({ option, score: tokenOverlap(mine.join(' '), content(option).join(' ')) }))
    .filter(hit => hit.score >= 0.6)
    .sort((a, b) => b.score - a.score)[0];
  return scored?.option;
}

/**
 * A suggestion that names the same thing as the typed answer, only written longer: every part of it (split at commas
 * and brackets) is either said in the answer or is a state, country or other value the tables know. "Ghaziabad,
 * Uttar Pradesh, IND" for "Ghaziabad, India" is one; "Royal Melbourne Institute of Technology" for "Institute of
 * Management Technology Ghaziabad" is not, although the two share words. Used only after `matchOption` found nothing.
 */
export function sameThingLonger(value: string, option: string): boolean {
  const said = fold(value);
  if (!said) return false;
  const parts = option
    .split(/[,()|]/)
    .map(part => part.trim())
    .filter(Boolean);
  if (!parts.length) return false;
  let shared = 0;
  for (const part of parts) {
    const key = fold(part);
    if (!key) continue;
    if (said.includes(key)) shared++;
    else if (!known(part)) return false;
  }
  return shared > 0;
}

/** The shortest text that will surface this option in a list that loads its choices as you type. */
export function searchQueryFor(value: string): string {
  const words = value
    .replace(/\([^)]*\)/g, ' ')
    .split(/[\s,/|-]+/)
    .map(word => word.trim())
    .filter(word => word.length > 2);
  return (words[0] ?? value.trim()).slice(0, 24);
}
