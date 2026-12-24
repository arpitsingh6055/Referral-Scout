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
export function differences(draft: AiProfileDraft, profile?: CandidateProfile, removed: ReadonlySet<string> = new Set()): Difference[] {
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
    // Nor is there anything to settle about an entry the person has crossed out.
    if (slot.list !== 'identity' && removed.has(`${slot.list}:${slot.index}`)) return [];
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

/* ---------- crossing things out ---------- */

/**
 * What the person decided about a draft. Nothing is taken out of the draft itself, so every item keeps its place and
 * can be put back until the review is confirmed. Keys: 'skills:4', 'employment:0', 'employment:0:achievements:1',
 * 'identity:phone', 'narrative:strengths'.
 */
export interface ReviewMarks {
  removed: string[];
  /** Looked at and right, so it is not asked about again. */
  kept: string[];
  /** Crossed out on the person's behalf, because they removed the same thing from an earlier scan. */
  recalled: string[];
}
export const noMarks = (): ReviewMarks => ({ removed: [], kept: [], recalled: [] });

const LINES = {
  employment: ['responsibilities', 'achievements', 'technologies'],
  projects: ['outcomes', 'skills'],
  education: [],
} as const;
export const draftLists = ['employment', 'education', 'projects'] as const;

/** The draft as it will be saved: everything crossed out is gone. */
export function withoutRemoved(draft: AiProfileDraft, removedKeys: readonly string[]): AiProfileDraft {
  if (!removedKeys.length) return draft;
  const removed = new Set(removedKeys);
  const entries = (list: DraftList): never =>
    (draft[list] as Record<string, unknown>[]).flatMap((entry, i) => {
      if (removed.has(`${list}:${i}`)) return [];
      const lines = LINES[list].map(field => [
        field,
        (entry[field] as string[]).filter((_, n) => !removed.has(`${list}:${i}:${field}:${n}`)),
      ]);
      return [{ ...entry, ...Object.fromEntries(lines) }];
    }) as never;
  const identity = { ...draft.identity };
  if (removed.has('identity:phone')) identity.phone = '';
  if (removed.has('identity:profileUrl')) identity.profileUrl = '';
  if (removed.has('identity:location')) Object.assign(identity, { city: '', state: '', country: '', formattedLocation: '' });
  return {
    ...draft,
    identity,
    employment: entries('employment'),
    education: entries('education'),
    projects: entries('projects'),
    skills: draft.skills.filter((_, i) => !removed.has(`skills:${i}`)),
    narrative: {
      strengths: removed.has('narrative:strengths') ? '' : draft.narrative.strengths,
      careerGoal: removed.has('narrative:careerGoal') ? '' : draft.narrative.careerGoal,
    },
  };
}

/** What an item is, wherever it stands in a draft. Dates are left out: two scans rarely write them the same way. */
const roleId = (e: { employer: string; title: string }): string => low('employment', e.employer, e.title);
const studyId = (e: { institution: string; qualification?: string | undefined; level: string }): string => low('education', studyKey(e));
const projectId = (e: { name: string }): string => low('projects', e.name);
export const skillId = (skill: string): string => low('skills', skill);
export function recordId(list: DraftList | 'skills', record: unknown): string {
  if (list === 'skills') return skillId((record as { skill: string }).skill);
  if (list === 'employment') return roleId(record as never);
  return list === 'education' ? studyId(record as never) : projectId(record as never);
}

/** Every item of a draft that can be crossed out, with what it is. */
function itemsOf(draft: AiProfileDraft): { key: string; id: string }[] {
  return [
    ...draftLists.flatMap(list =>
      (draft[list] as Record<string, unknown>[]).flatMap((entry, i) => {
        const id = recordId(list, entry);
        return [
          { key: `${list}:${i}`, id },
          ...LINES[list].flatMap(field =>
            (entry[field] as string[]).map((line, n) => ({ key: `${list}:${i}:${field}:${n}`, id: `${id}|${low(line)}` })),
          ),
        ];
      }),
    ),
    ...draft.skills.map((skill, i) => ({ key: `skills:${i}`, id: skillId(skill) })),
    ...(['phone', 'profileUrl'] as const)
      .filter(k => draft.identity[k])
      .map(k => ({ key: `identity:${k}`, id: low('identity', k, draft.identity[k]) })),
  ];
}

/** The items of a new scan that were removed from an earlier one. */
export function recall(draft: AiProfileDraft, notMine: readonly string[]): string[] {
  const known = new Set(notMine);
  return itemsOf(draft)
    .filter(item => known.has(item.id))
    .map(item => item.key);
}

/** The removals to remember once a review is confirmed: what is crossed out now is added, what was put back is not. */
export function remember(draft: AiProfileDraft, removed: readonly string[], notMine: readonly string[] = []): string[] {
  const out = new Set(removed);
  const items = itemsOf(draft);
  const present = new Set(items.map(i => i.id));
  // Crossing out one of two copies says nothing against the other.
  const staying = new Set(items.filter(i => !out.has(i.key)).map(i => i.id));
  const added = items.filter(i => out.has(i.key) && !staying.has(i.id)).map(i => i.id);
  return [...new Set([...notMine.filter(id => !present.has(id)), ...added])].slice(-400);
}

/* ---------- what is worth a second look ---------- */

export interface ReviewFlag {
  key: string;
  /** 'unwritten': its words are in neither source. 'number': a figure is not. 'twice': it repeats another entry. */
  kind: 'unwritten' | 'number' | 'twice';
  /** The figure, or the name of the entry it repeats. */
  about?: string;
}

const words = (v: string): string[] => v.toLowerCase().match(/[\p{L}\p{N}+#]+/gu) ?? [];
const FILLER = new Set([
  'and',
  'the',
  'for',
  'with',
  'from',
  'of',
  'in',
  'at',
  'to',
  'a',
  'an',
  'on',
  'pvt',
  'ltd',
  'limited',
  'private',
  'inc',
]);

/**
 * The likeliest mistakes of a scan, found by comparing it with the text it was read from. It is lenient on purpose
 * ("analysis" is found in "analysed"), because a false alarm costs the person more than a quiet pass.
 */
export function worthALook(draft: AiProfileDraft, source: string, profile: CandidateProfile): ReviewFlag[] {
  const flags: ReviewFlag[] = [];
  const written = words(source);
  const whole = new Set(written);
  const joined = written.join('');
  const starts = new Set(written.filter(w => w.length > 5).map(w => w.slice(0, 5)));
  const has = (word: string): boolean =>
    whole.has(word) || (word.length > 3 && joined.includes(word)) || (word.length > 5 && starts.has(word.slice(0, 5)));
  const unwritten = (value: string): boolean => {
    const all = words(value);
    if (!written.length || !all.length || (all.join('').length > 3 && joined.includes(all.join('')))) return false;
    return all.some(w => !FILLER.has(w) && !has(w));
  };
  const figures = new Set((source.match(/\d[\d,.]*/g) ?? []).map(n => n.replace(/[,.]+$/, '').replace(/,/g, '')));
  const strange = (line: string): string | undefined =>
    figures.size || written.length
      ? (line.match(/\d[\d,.]*%?/g) ?? [])
          .map(n => n.replace(/[,.]+$/, ''))
          .find(n => n.replace(/\D/g, '').length > 1 && !figures.has(n.replace(/[,%]/g, '')))
      : undefined;

  for (const list of draftLists) {
    const seen = new Map((profile[list] as unknown[]).map(record => [recordId(list, record), true]));
    const fresh = new Set(newIndexes(profile, draft, list));
    (draft[list] as Record<string, unknown>[]).forEach((entry, i) => {
      const id = recordId(list, entry);
      const twice = seen.has(id);
      seen.set(id, true);
      if (!fresh.has(i)) return;
      const key = `${list}:${i}`;
      const name = String((list === 'employment' ? entry.employer : list === 'education' ? entry.institution : entry.name) ?? '');
      if (twice) flags.push({ key, kind: 'twice', about: name });
      else if (unwritten(name)) flags.push({ key, kind: 'unwritten', about: name });
      for (const field of LINES[list]) {
        if (field === 'technologies' || field === 'skills') continue;
        (entry[field] as string[]).forEach((line, n) => {
          const about = strange(line);
          if (about) flags.push({ key: `${key}:${field}:${n}`, kind: 'number', about });
        });
      }
    });
  }
  const held = new Set(profile.skills.map(s => s.skill.toLowerCase()));
  draft.skills.forEach((skill, i) => {
    if (!held.has(skill.toLowerCase()) && unwritten(skill)) flags.push({ key: `skills:${i}`, kind: 'unwritten' });
  });
  return flags;
}
