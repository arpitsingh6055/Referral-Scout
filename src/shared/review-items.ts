/**
 * What a CV review will leave in the profile once it is confirmed: the entries already saved, plus the ones the
 * review found. The review screen draws this and the background saves by the same keys, so the two cannot disagree.
 */
import type { CandidateProfile } from './domain/profile';
import type { AiProfileDraft } from './profile-draft';

export type DraftList = 'employment' | 'education' | 'projects';

const low = (...parts: (string | undefined)[]): string => parts.map(p => (p ?? '').trim().toLowerCase()).join('|');
export const roleKey = (e: { employer: string; title: string; startDate?: string | undefined }): string =>
  low(e.employer, e.title, e.startDate);
export const studyKey = (e: { institution: string; qualification?: string | undefined; level: string }): string =>
  low(e.institution, e.qualification || e.level);
export const projectKey = (e: { name: string }): string => low(e.name);

/** The indexes of a draft list that are not in the profile yet. */
export function newIndexes(profile: CandidateProfile, draft: AiProfileDraft, list: DraftList): number[] {
  const fresh = <T>(items: readonly T[], saved: Set<string>, key: (item: T) => string): number[] =>
    items.flatMap((item, i) => (saved.has(key(item)) ? [] : [i]));
  if (list === 'employment') return fresh(draft.employment, new Set(profile.employment.map(roleKey)), roleKey);
  if (list === 'education') return fresh(draft.education, new Set(profile.education.map(studyKey)), studyKey);
  return fresh(draft.projects, new Set(profile.projects.map(projectKey)), projectKey);
}

/** What an entry still needs before it can be saved; the save leaves out an entry without it. */
export const roleLacks = (e: { employer: string; title: string }): string =>
  !e.employer.trim() ? 'employer' : !e.title.trim() ? 'job title' : '';
export const studyLacks = (e: { institution: string; qualification?: string | undefined; level: string }): string =>
  !e.institution.trim() ? 'school or university' : !(e.level.trim() || e.qualification?.trim()) ? 'degree' : '';

/* ---------- where the CV and LinkedIn disagree ---------- */

type Conflict = AiProfileDraft['conflicts'][number];
type Side = 'cv' | 'linkedin';
type Slot = { list: 'identity'; key: string } | { list: 'employment' | 'education'; index: number; key: string };

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "Aug 2025", "08/2025" and "2025-08" are the same month. */
export function monthOf(value: string): string {
  const v = value.trim().toLowerCase();
  const named = /^([a-z]{3,9})\.?,? (\d{4})$/.exec(v);
  const month = named ? MONTHS.indexOf(named[1]!.slice(0, 3)) + 1 : 0;
  if (named && month) return `${named[2]}-${String(month).padStart(2, '0')}`;
  const numbered = /^(\d{1,2})\/(\d{4})$/.exec(v);
  if (numbered) return `${numbered[2]}-${numbered[1]!.padStart(2, '0')}`;
  return /^\d{4}(-\d{2})?$/.test(v) ? v : '';
}
const same = (a: string, b: string): boolean => {
  const clean = (v: string): string => monthOf(v) || v.trim().toLowerCase().replace(/\s+/g, ' ');
  return clean(a) === clean(b);
};

const placeOf = (value: string): { city: string; state: string; country: string } | null => {
  const parts = value
    .split(',')
    .map(p => p.trim())
    .filter(Boolean);
  if (!parts.length || parts.length > 3) return null;
  return { city: parts[0]!, state: parts.length === 3 ? parts[1]! : '', country: parts.length > 1 ? parts.at(-1)! : '' };
};
const isPlace = (c: Conflict): boolean => /^(current )?(location|city)$/i.test(c.field.trim());

/** The one place in the draft a difference is about, or null when that cannot be told for certain. */
function slotOf(draft: AiProfileDraft, c: Conflict): Slot | null {
  const hits: Slot[] = [];
  const either = (v: unknown): boolean => typeof v === 'string' && !!v.trim() && (same(v, c.cvValue) || same(v, c.linkedinValue));
  for (const key of ['fullName', 'email', 'phone', 'profileUrl'] as const)
    if (either(draft.identity[key])) hits.push({ list: 'identity', key });
  draft.employment.forEach((e, index) => {
    for (const key of ['employer', 'title', 'startDate', 'endDate'] as const)
      if (either(e[key])) hits.push({ list: 'employment', index, key });
  });
  draft.education.forEach((e, index) => {
    for (const key of ['institution', 'qualification', 'field', 'startDate', 'endDate', 'grade'] as const)
      if (either(e[key])) hits.push({ list: 'education', index, key });
  });
  return hits.length === 1 ? hits[0]! : null;
}

export interface Difference {
  index: number;
  field: string;
  cv: string;
  linkedin: string;
  /** Which of the two the draft holds now; null when it holds neither, or that cannot be told. */
  using: Side | null;
  /** Whether choosing the other one can really change the draft. */
  canChoose: boolean;
}

/** Only real disagreements: something missing from one of the two sources leaves nothing to choose. */
export function differences(draft: AiProfileDraft, profile?: CandidateProfile): Difference[] {
  return draft.conflicts.flatMap((c, index) => {
    if (!c.cvValue.trim() || !c.linkedinValue.trim() || same(c.cvValue, c.linkedinValue)) return [];
    const base = { index, field: c.field || 'Detail', cv: c.cvValue, linkedin: c.linkedinValue };
    if (isPlace(c)) {
      const city = draft.identity.city;
      const [cv, linkedin] = [placeOf(c.cvValue), placeOf(c.linkedinValue)];
      const using = cv && same(city, cv.city) ? 'cv' : linkedin && same(city, linkedin.city) ? 'linkedin' : null;
      // Two spellings of one city would always read back as the CV's, so there is nothing to choose between.
      return [{ ...base, using, canChoose: !!using && !!cv && !!linkedin && !same(cv.city, linkedin.city) }];
    }
    const slot = slotOf(draft, c);
    if (!slot) return [{ ...base, using: null, canChoose: false }];
    // An entry already in the profile stays as it is, so a choice about the draft's copy would change nothing.
    if (slot.list !== 'identity' && profile && !newIndexes(profile, draft, slot.list).includes(slot.index)) return [];
    const now = String((slot.list === 'identity' ? draft.identity : draft[slot.list][slot.index]!)[slot.key as never] ?? '');
    return [{ ...base, using: same(now, c.cvValue) ? 'cv' : 'linkedin', canChoose: true }];
  });
}

/** The draft with one side of a difference put in place. */
export function chooseSide(draft: AiProfileDraft, index: number, side: Side): AiProfileDraft {
  const c = draft.conflicts[index];
  if (!c) return draft;
  const value = side === 'cv' ? c.cvValue : c.linkedinValue;
  if (isPlace(c)) {
    const place = placeOf(value);
    if (!place) return draft;
    // "Mumbai" alone says nothing about the country, so the country already there is kept.
    return { ...draft, identity: { ...draft.identity, ...place, country: place.country || draft.identity.country } };
  }
  const slot = slotOf(draft, c);
  if (!slot) return draft;
  if (slot.list === 'identity') return { ...draft, identity: { ...draft.identity, [slot.key]: value.trim() } };
  const written = /Date$/.test(slot.key) ? monthOf(value) || value.trim() : value.trim();
  return { ...draft, [slot.list]: draft[slot.list].map((e, i) => (i === slot.index ? { ...e, [slot.key]: written } : e)) };
}
