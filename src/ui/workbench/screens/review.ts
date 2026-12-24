/**
 * Checking what was read from the CV. Every single thing the scan found is on the page, and one press crosses it out.
 * It stays where it was, crossed out, with Put back in the same place, until the review is confirmed. The likeliest
 * mistakes come first. The same list is drawn inside setup and on its own page.
 */
import { button, card, div, el, field, icon, input, setFieldError, text } from '../dom';
import type { Ctx } from '../shell';
import { sendWorkspace, type WorkspaceView } from '../api';
import type { AiProfileDraft } from '../../../shared/profile-draft';
import { formatLocation } from '../../../shared/normalizeChatGptProfile';
import {
  chooseSide,
  differences,
  noMarks,
  monthOf,
  newIndexes,
  roleLacks,
  studyLacks,
  type Difference,
  type DraftList,
  type ReviewFlag,
  type ReviewMarks,
} from '../../../shared/review-items';
import { cvStage, guidedReviewWorkspace, missingRequired, readCvWithAi } from '../components/guided-review';
import { showSetupStep } from './welcome';

type Role = AiProfileDraft['employment'][number];
type Study = AiProfileDraft['education'][number];
type Project = AiProfileDraft['projects'][number];
type Identity = AiProfileDraft['identity'];

const session = {
  from: null as 'welcome' | 'profile' | null,
  /** The one entry open for editing: 'contact', 'summary', 'employment:new', 'employment:draft:0', 'employment:<id>'. */
  editing: '',
  /** For entries already in the profile: how to bring back each one removed, newest last. */
  undo: [] as { label: string; run: () => Promise<unknown> }[],
  /** The decisions about the scan being checked. They live here so a press shows at once, and are saved behind it. */
  marks: { ...noMarks(), scan: -1 } as ReviewMarks & { scan: number },
  past: [] as { label: string; marks: ReviewMarks }[],
  /** Entries whose every line is shown. */
  open: new Set<string>(),
  allFlags: false,
  /** The sections that are open. All start shut. */
  sections: new Set<string>(),
  skipped: new Set<string>(),
  optionalOpen: false,
  /** Why a press was refused, by field. The page is redrawn after every press, so the reasons live here, not in the page. */
  errors: {} as Record<string, string>,
  /** Confirm was pressed with an entry still open. */
  held: false,
};

export function resetReviewSession(): void {
  session.from = null;
  session.editing = '';
  session.errors = {};
  session.held = false;
  session.undo = [];
  session.marks = { ...noMarks(), scan: -1 };
  session.past = [];
  session.open.clear();
  session.allFlags = false;
  session.sections.clear();
  session.skipped.clear();
  session.optionalOpen = false;
}

/** Opens the check, remembering where the person came from so they are taken back there. */
export function openReview(ctx: Ctx, from: 'welcome' | 'profile'): void {
  session.from = from;
  session.editing = '';
  session.errors = {};
  session.held = false;
  session.undo = [];
  ctx.go('review');
}

export const reviewOrigin = (ctx: Pick<Ctx, 'view'>): 'welcome' | 'profile' => session.from ?? (ctx.view.campaign ? 'profile' : 'welcome');

const backLabel = (ctx: Ctx): string => (reviewOrigin(ctx) === 'welcome' ? 'Back to setup' : 'Back to Profile');

function goBack(ctx: Ctx): void {
  const from = reviewOrigin(ctx);
  session.editing = '';
  session.errors = {};
  session.held = false;
  session.undo = [];
  if (from === 'welcome') showSetupStep(ctx, 'setup-cv');
  else ctx.go('profile');
}

/** On to the next setup step, or back to the Profile page. */
function goOn(ctx: Ctx): void {
  session.editing = '';
  session.sections.clear();
  session.open.clear();
  session.errors = {};
  session.held = false;
  session.undo = [];
  if (reviewOrigin(ctx) === 'welcome') showSetupStep(ctx, 'next');
  else ctx.go('profile');
}

const isDone = (ctx: Ctx): boolean => ['confirmed', 'outdated'].includes(cvStage(ctx));

export const reviewHeader = (ctx: Ctx): { title: string; sub: string; actions: HTMLElement[] } => {
  const done = !!ctx.workspace && isDone(ctx);
  return {
    title: done ? 'Your details' : 'Check your details',
    sub: done
      ? 'Confirmed. Changes here are saved as you make them.'
      : `Read from ${sources(ctx.workspace)}. Cross out anything that is wrong or that you do not need.`,
    actions: [button(backLabel(ctx), 'btn', () => goBack(ctx))],
  };
};

const sources = (w: WorkspaceView | null): string => (w?.linkedinProfileCapturedAt ? 'your CV and LinkedIn' : 'your CV');
const either = (w: WorkspaceView): string => (w.linkedinProfileCapturedAt ? 'your CV or LinkedIn' : 'your CV');

/* ---------- crossing out and putting back ---------- */
/** Takes over the decisions already saved for this scan; a newer scan starts afresh. */
function syncMarks(w: WorkspaceView): void {
  const scan = w.reviewMarks?.scan ?? 0;
  if (session.marks.scan === scan) return;
  session.marks = { ...(w.reviewMarks ?? noMarks()), scan };
  session.past = [];
}

const isOut = (key: string): boolean => session.marks.removed.includes(key);
const parentOf = (key: string): string => key.split(':').slice(0, 2).join(':');
const isGone = (key: string): boolean => isOut(key) || isOut(parentOf(key));
const plainMarks = (): ReviewMarks => {
  const { removed, kept, recalled } = session.marks;
  return { removed, kept, recalled };
};

/** Saves the newest decisions behind the press, so the next one does not have to wait. */
function saveMarks(ctx: Ctx): void {
  const scan = session.marks.scan;
  void sendWorkspace({ kind: 'workspace', action: 'markReview', scan, marks: plainMarks() }).catch((e: unknown) => {
    // Every later save, and the confirm itself, carries all decisions again, so nothing is lost by carrying on.
    ctx.fail(e instanceof Error ? e.message : 'That change could not be saved.');
  });
}

type Verdict = 'removed' | 'kept' | 'back';
function decide(ctx: Ctx, keys: string[], verdict: Verdict, label: string): void {
  const { removed, kept, recalled } = session.marks;
  session.past.push({ label, marks: { removed, kept, recalled } });
  const others = (list: string[]): string[] => list.filter(k => !keys.includes(k));
  session.marks = {
    scan: session.marks.scan,
    removed: verdict === 'removed' ? [...others(removed), ...keys] : others(removed),
    // Something put back has been looked at, so it is not asked about again.
    kept: verdict === 'removed' ? others(kept) : [...others(kept), ...keys],
    recalled: verdict === 'back' ? others(recalled) : recalled,
  };
  redrawAt(ctx, keys[0]!);
  saveMarks(ctx);
}
function undoLast(ctx: Ctx): void {
  const last = session.past.pop();
  if (!last) return;
  session.marks = { ...last.marks, scan: session.marks.scan };
  redrawAt(ctx, '');
  saveMarks(ctx);
}

/** Redraws, then keeps the keyboard where it was: on the same item, or on the next one still to decide. */
function redrawAt(ctx: Ctx, key: string): void {
  const inFlags = !!document.activeElement?.closest('.rv-flags');
  ctx.redraw();
  const next =
    (inFlags ? document.querySelector<HTMLElement>('.rv-flags button') : null) ??
    [...document.querySelectorAll<HTMLElement>('[data-mark]')].find(n => n.dataset.mark === key) ??
    document.querySelector<HTMLElement>('.rv-foot .btn-primary');
  next?.focus({ preventScroll: true });
}

/** A plain button on purpose: the shared one ignores presses while another is being saved, and these come fast. */
function press(label: string, className: string, onPress: () => void, attrs: Record<string, string> = {}, sign?: string): HTMLElement {
  const b = el('button', { type: 'button', class: className, ...attrs }, [sign ? icon(sign, 16) : label]);
  b.addEventListener('click', onPress);
  return b;
}
const crossOut = (ctx: Ctx, key: string, name: string): HTMLElement =>
  press(
    '',
    'rv-x',
    () => decide(ctx, [key], 'removed', name),
    { 'aria-label': `Remove ${name}`, title: 'Remove', 'data-mark': key },
    'close',
  );
const putBack = (ctx: Ctx, key: string, name: string): HTMLElement =>
  press('Put back', 'btn btn-sm', () => decide(ctx, [key], 'back', name), { 'aria-label': `Put back ${name}`, 'data-mark': key });
const outNote = (key: string): string => (session.marks.recalled.includes(key) ? 'Left out, as you removed it before' : 'Left out');

/* ---------- saving ---------- */
const saveDraft = async (ctx: Ctx, draft: AiProfileDraft): Promise<boolean> =>
  (await ctx.run({ kind: 'workspace', action: 'saveReviewDraft', draft, marks: plainMarks() })) !== false;
/** What the person typed needs no second look. */
const vouch = (...keys: string[]): void => {
  session.marks = { ...session.marks, kept: [...new Set([...session.marks.kept, ...keys])] };
};

/** What the profile will hold: a saved value stays, and the draft fills the gaps. */
function identityOf(w: WorkspaceView): Identity {
  const saved = w.profile.identity;
  const read = w.aiProfileDraft?.identity;
  const pick = (key: keyof Identity): string => saved[key]?.trim() || read?.[key]?.trim() || '';
  return {
    fullName: pick('fullName'),
    email: pick('email'),
    phone: pick('phone'),
    city: pick('city'),
    state: pick('state'),
    country: pick('country'),
    profileUrl: pick('profileUrl'),
  };
}

/** Puts identity values where they will count: the draft, and the profile for anything it already holds. */
async function saveIdentity(ctx: Ctx, w: WorkspaceView, next: Partial<Identity>, base = w.aiProfileDraft): Promise<boolean> {
  if (base && !(await saveDraft(ctx, { ...base, identity: { ...base.identity, ...next } }))) return false;
  const held = Object.fromEntries(Object.entries(next).filter(([key]) => !base || !!w.profile.identity[key as keyof Identity]?.trim()));
  if (!Object.keys(held).length) return true;
  return (await ctx.run({ kind: 'workspace', action: 'identity', identity: held })) !== false;
}

/* ---------- one editor at a time ---------- */
interface FieldSpec {
  key: string;
  label: string;
  value: string;
  required?: boolean;
  placeholder?: string;
  wide?: boolean;
  max?: number;
}

/** Shows or clears the reason a field was refused, and keeps it through redraws. */
function refuse(node: HTMLInputElement, message: string): void {
  const key = node.dataset.key ?? '';
  if (message) session.errors[key] = message;
  else delete session.errors[key];
  setFieldError(node, message);
}
/** Puts the reasons back after a redraw. The fields must already sit in their labels. */
function keepReasons(nodes: HTMLInputElement[]): void {
  for (const node of nodes) {
    const message = session.errors[node.dataset.key ?? ''];
    if (message) setFieldError(node, message);
    node.addEventListener('input', () => refuse(node, ''));
  }
}

function editor(ctx: Ctx, specs: FieldSpec[], save: (values: Record<string, string>) => Promise<boolean>): HTMLElement {
  const inputs = specs.map(s =>
    input(s.value, {
      'data-key': `review-${session.editing}-${s.key}`,
      maxlength: s.max ?? 120,
      ...(s.placeholder ? { placeholder: s.placeholder } : {}),
    }),
  );
  const close = (): void => {
    session.editing = '';
    session.errors = {};
    session.held = false;
    (document.activeElement as HTMLElement | null)?.blur?.();
    ctx.redraw();
  };
  const submit = (): void | Promise<void> => {
    let first: HTMLInputElement | undefined;
    specs.forEach((s, i) => {
      const empty = !!s.required && !inputs[i]!.value.trim();
      refuse(inputs[i]!, empty ? `Add the ${s.label.toLowerCase()}.` : '');
      if (empty) first ??= inputs[i];
    });
    if (first) return first.focus();
    return save(Object.fromEntries(specs.map((spec, i) => [spec.key, inputs[i]!.value.trim()]))).then(ok => {
      if (ok) close();
    });
  };
  const box = div('rv-editor', [
    div(
      'form-grid',
      specs.map((s, i) => {
        const f = field(s.required ? s.label : `${s.label} (optional)`, inputs[i]!);
        if (s.wide) f.classList.add('rv-wide');
        return f;
      }),
    ),
    div('inline', [
      button('Save', 'btn btn-sm btn-primary', submit, { 'data-busy-label': 'Saving…' }),
      button('Cancel', 'btn btn-sm', close),
    ]),
    session.held ? el('p', { class: 'rv-warning rv-held', role: 'alert' }, ['Save or cancel this entry first, then confirm.']) : null,
  ]);
  keepReasons(inputs);
  box.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      box.querySelector<HTMLButtonElement>('.btn-primary')?.click();
    } else if (e.key === 'Escape') close();
  });
  return box;
}

const openEditor = (ctx: Ctx, key: string): void => {
  session.editing = key;
  session.errors = {};
  session.held = false;
  ctx.redraw();
  requestAnimationFrame(() => {
    const box = document.querySelector<HTMLElement>('.rv-editor');
    box?.querySelector('input')?.focus({ preventScroll: true });
    box?.scrollIntoView?.({ block: 'nearest' });
  });
};

const editButton = (ctx: Ctx, key: string, what: string): HTMLElement =>
  button('Edit', 'btn btn-sm btn-ghost', () => openEditor(ctx, key), { 'aria-label': `Edit ${what}` });

/* ---------- the sections ---------- */
/**
 * One line per section, naming what is in it, so the whole result can be read at a glance; a press opens it to change
 * or remove something. A section with an open editor cannot be shut over it.
 */
const section = (id: string, title: string, preview: string, body: (HTMLElement | null)[], action?: HTMLElement): HTMLElement => {
  const editing = session.editing === id || session.editing.startsWith(`${id}:`);
  if (editing) session.sections.add(id);
  const box = el('details', { class: 'rv-section', 'data-review-section': id, ...(session.sections.has(id) ? { open: true } : {}) }, [
    el('summary', { class: 'rv-section-head' }, [
      div('rv-section-copy', [text('h3', 'rv-section-title', title), text('div', 'rv-preview', preview)]),
      icon('chevronDown', 18),
    ]),
    div('rv-section-body', [...body, action ? div('rv-section-action', [action]) : null]),
  ]);
  box.addEventListener('toggle', () => {
    if (box.open) session.sections.add(id);
    else session.sections.delete(id);
  });
  return box;
};
/** "SQL, Excel, Figma and 4 more, 2 left out" */
const preview = (names: string[], out: number, most: number): string =>
  [
    names.length > most
      ? `${names.slice(0, most).join(', ')} and ${names.length - most} more`
      : names.join(', ') || (out ? '' : 'None found'),
    out ? `${out} left out` : '',
  ]
    .filter(Boolean)
    .join(' · ');

const months = (start = '', end = '', current = false): string => {
  const say = (v: string): string => {
    const m = /^(\d{4})-(\d{2})/.exec(v);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : v;
  };
  return [say(start), current ? 'now' : say(end)].filter(Boolean).join(' to ');
};

interface Entry<T> {
  key: string;
  value: T;
  /** Read by the last scan, rather than there before it. */
  scanned: boolean;
  save: (next: T) => Promise<boolean>;
  /** For an entry already in the profile. One still being checked is crossed out instead. */
  remove?: () => Promise<void>;
}

/** When the last confirmed scan was added: everything it added carries the same time. */
const lastScan = (w: WorkspaceView): number =>
  Math.max(
    0,
    ...[...w.profile.employment, ...w.profile.education, ...w.profile.projects, ...w.profile.skills]
      .filter(r => r.provenance?.source === 'model')
      .map(r => r.provenance.capturedAt),
  );
const fromScan = (w: WorkspaceView, record: { provenance?: { source: string; capturedAt: number } }): boolean =>
  !w.aiProfileDraft && record.provenance?.source === 'model' && record.provenance.capturedAt === lastScan(w);

/** What the review adds first, then what was there already, each knowing how to save and remove itself. */
function entries<T extends Role | Study | Project>(
  ctx: Ctx,
  w: WorkspaceView,
  list: DraftList,
  blank: T,
  nameOf: (item: T) => string,
): { items: Entry<T>[]; add: (next: T) => Promise<boolean> } {
  const draft = w.aiProfileDraft;
  const send = async (record: Partial<T> & { id?: string }): Promise<boolean> => {
    const clean = Object.fromEntries(Object.entries(record).filter(([, v]) => v !== undefined)) as never;
    const action = list === 'projects' ? 'project' : list;
    return (await ctx.run({ kind: 'workspace', action, record: clean } as never)) !== false;
  };
  const saved = (w.profile[list] as unknown as (T & { id: string; provenance: { source: string; capturedAt: number } })[]).map(record => {
    const { id, provenance: _source, ...rest } = record;
    const value = { ...blank, ...rest } as unknown as T;
    return {
      key: `${list}:${id}`,
      value,
      scanned: fromScan(w, record),
      // Only what the editor changed: the rest of a long entry can be over what one message may carry.
      save: (next: T) => {
        const changed = Object.fromEntries(
          Object.entries(next).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(value[k as keyof T])),
        );
        const names = list === 'projects' ? ['name'] : list === 'employment' ? ['employer', 'title'] : ['institution', 'level'];
        return send({ ...Object.fromEntries(names.map(k => [k, next[k as keyof T]])), ...changed, id } as never);
      },
      remove: async () => {
        if ((await ctx.run({ kind: 'workspace', action: 'removeRecord', list, id })) === false) return;
        session.undo.push({ label: nameOf(value) || 'the entry', run: () => send({ ...rest, id } as never) });
        ctx.redraw();
      },
    };
  });
  const fresh = draft
    ? newIndexes(w.profile, draft, list).map(index => ({
        key: `${list}:${index}`,
        value: draft[list][index] as T,
        scanned: true,
        save: (next: T) => {
          vouch(`${list}:${index}`);
          return saveDraft(ctx, { ...draft, [list]: (draft[list] as T[]).map((e, i) => (i === index ? next : e)) });
        },
      }))
    : [];
  return {
    items: [...fresh, ...saved.filter(e => e.scanned), ...saved.filter(e => !e.scanned)],
    add: next => {
      if (!draft) return send(next);
      vouch(`${list}:${draft[list].length}`);
      return saveDraft(ctx, { ...draft, [list]: [...(draft[list] as T[]), next] });
    },
  };
}

type Lines = { field: string; items: string[]; chips?: boolean }[];
const SHOWN = 3;

/** The lines under an entry, each removable on its own: one wrong claim should not cost the whole role. */
function linesOf<T extends Role | Study | Project>(ctx: Ctx, entry: Entry<T>, groups: Lines): HTMLElement | null {
  const sentences = groups.filter(g => !g.chips).flatMap(g => g.items.map((line, n) => ({ field: g.field, line, n })));
  const tools = groups.filter(g => g.chips).flatMap(g => g.items.map((line, n) => ({ field: g.field, line, n })));
  if (!sentences.length && !tools.length) return null;
  const open = session.open.has(entry.key);
  const drop = async (field: string, n: number, line: string): Promise<void> => {
    const now = entry.value[field as keyof T] as unknown as string[];
    if (!(await entry.save({ ...entry.value, [field]: now.filter((_, i) => i !== n) }))) return;
    session.undo.push({ label: line, run: () => entry.save({ ...entry.value }) });
    ctx.redraw();
  };
  const control = (field: string, n: number, line: string): HTMLElement => {
    const key = `${entry.key}:${field}:${n}`;
    if (!entry.remove) return isOut(key) ? putBack(ctx, key, line) : crossOut(ctx, key, line);
    const b = button('', 'rv-x', () => drop(field, n, line), { 'aria-label': `Remove ${line}`, title: 'Remove', 'data-busy-label': '' });
    b.append(icon('close', 16));
    return b;
  };
  const out = (field: string, n: number): boolean => !entry.remove && isOut(`${entry.key}:${field}:${n}`);
  const shown = open ? sentences : sentences.slice(0, SHOWN);
  const more = sentences.length - shown.length;
  const rest = [
    more ? `${more} more line${more === 1 ? '' : 's'}` : '',
    tools.length && !open ? `${tools.length} tool${tools.length === 1 ? '' : 's'}` : '',
  ].filter(Boolean);
  const toggle = (): void => {
    if (open) session.open.delete(entry.key);
    else session.open.add(entry.key);
    ctx.redraw();
    document.querySelector<HTMLElement>(`[data-lines="${CSS.escape(entry.key)}"]`)?.focus({ preventScroll: true });
  };
  return div('rv-under', [
    shown.length
      ? el(
          'ul',
          { class: 'rv-lines' },
          shown.map(({ field, line, n }) =>
            el('li', { class: `rv-line${out(field, n) ? ' is-out' : ''}` }, [
              text(out(field, n) ? 's' : 'span', 'rv-copy', line),
              control(field, n, line),
            ]),
          ),
        )
      : null,
    open && tools.length
      ? div(
          'chips',
          tools.map(({ field, line, n }) =>
            entry.remove
              ? el('span', { class: 'skill-chip' }, [line, control(field, n, line)])
              : skillChip(ctx, `${entry.key}:${field}:${n}`, line),
          ),
        )
      : null,
    rest.length || open
      ? press(open ? 'Show less' : `Show ${rest.join(' and ')}`, 'btn-link rv-more', toggle, {
          'aria-expanded': String(open),
          'data-lines': entry.key,
        })
      : null,
  ]);
}

/** One press on the chip's × crosses it out; it keeps its place, so the others do not jump under the finger. */
function skillChip(ctx: Ctx, key: string, name: string): HTMLElement {
  const out = isOut(key);
  return el('span', { class: `skill-chip${out ? ' is-out' : ''}` }, [
    out ? text('s', '', name) : name,
    out
      ? press('Put back', 'rv-chip-back', () => decide(ctx, [key], 'back', name), { 'aria-label': `Put back ${name}`, 'data-mark': key })
      : crossOut(ctx, key, name),
  ]);
}

/** Says which part is new, but only where there is something older to tell it from. */
function grouped<T>(
  w: WorkspaceView,
  items: T[],
  isNew: (item: T) => boolean,
  draw: (items: T[]) => (HTMLElement | null)[],
): (HTMLElement | null)[] {
  const fresh = items.filter(isNew);
  const old = items.filter(i => !isNew(i));
  if (!fresh.length || !old.length) return draw(items);
  return [
    text('p', 'rv-group', w.aiProfileDraft ? 'New from this scan' : 'Added by the last scan'),
    ...draw(fresh),
    text('p', 'rv-group', 'Already in your profile'),
    ...draw(old),
  ];
}

function listSection<T extends Role | Study | Project>(
  ctx: Ctx,
  w: WorkspaceView,
  list: DraftList,
  o: {
    title: string;
    one: string;
    blank: T;
    name: (item: T) => string;
    detail: (item: T) => string;
    lacks: (item: T) => string;
    lines: (item: T) => Lines;
    specs: (item: T, key: string) => FieldSpec[];
    merge: (item: T, values: Record<string, string>, key: string) => T;
  },
): HTMLElement {
  const { items, add } = entries(ctx, w, list, o.blank, o.name);
  const adding = session.editing === `${list}:new`;
  const draw = (item: Entry<T>): HTMLElement => {
    if (session.editing === item.key)
      return editor(ctx, o.specs(item.value, item.key), values => item.save(o.merge(item.value, values, item.key)));
    const name = o.name(item.value) || `Unnamed ${o.one}`;
    if (!item.remove && isOut(item.key))
      return div('rv-row is-out', [
        div('rv-copy', [text('s', 'cell-strong', name), text('div', 'cell-muted', outNote(item.key))]),
        putBack(ctx, item.key, name),
      ]);
    const lacks = o.lacks(item.value);
    const detail = o.detail(item.value);
    const x = item.remove
      ? button('', 'rv-x', item.remove, { 'aria-label': `Remove ${name}`, title: 'Remove', 'data-busy-label': '' })
      : null;
    x?.append(icon('close', 16));
    return div('rv-entry', [
      div('rv-row', [
        div('rv-copy', [
          text('div', 'cell-strong', name),
          detail ? text('div', 'cell-muted', detail) : null,
          lacks ? text('div', 'rv-warning', `The ${lacks} is missing. Add it, or this ${o.one} is left out.`) : null,
        ]),
        div('rv-row-actions', [editButton(ctx, item.key, name), x ?? crossOut(ctx, item.key, name)]),
      ]),
      linesOf(ctx, item, o.lines(item.value)),
    ]);
  };
  const staying = items.filter(i => i.remove || !isOut(i.key));
  return section(
    list,
    staying.length ? `${o.title} (${staying.length})` : o.title,
    preview(
      staying.map(i => o.name(i.value).replace(', ', ' at ') || `Unnamed ${o.one}`),
      items.length - staying.length,
      2,
    ),
    [
      ...grouped(
        w,
        items,
        i => i.scanned,
        some => some.map(draw),
      ),
      !items.length && !adding ? text('p', 'cell-muted', 'None found. Leave it like this if you have none.') : null,
      adding ? editor(ctx, o.specs(o.blank, ''), values => add(o.merge(o.blank, values, ''))) : null,
    ],
    adding ? undefined : button(`Add a ${o.one}`, 'btn btn-sm btn-ghost', () => openEditor(ctx, `${list}:new`)),
  );
}

/** The first result still standing, or the place a first one would go. */
function mainResult(e: Role, key: string): number {
  const at = e.achievements.findIndex((_, i) => !isOut(`${key}:achievements:${i}`));
  return at < 0 ? e.achievements.length : at;
}

function contactSection(ctx: Ctx, w: WorkspaceView): HTMLElement {
  const id = identityOf(w);
  const about = [id.fullName, id.email].filter(Boolean).join(', ') || 'Not found';
  if (session.editing === 'contact')
    return section('contact', 'Name and contact', about, [
      editor(
        ctx,
        [
          { key: 'fullName', label: 'Full name', value: id.fullName, required: true },
          { key: 'email', label: 'Email', value: id.email, required: true, max: 200 },
          { key: 'phone', label: 'Phone', value: id.phone, max: 40 },
          { key: 'city', label: 'City', value: id.city, max: 80 },
          { key: 'state', label: 'State', value: id.state, max: 80 },
          { key: 'country', label: 'Country', value: id.country, max: 80 },
          { key: 'profileUrl', label: 'LinkedIn address', value: id.profileUrl, wide: true, max: 300 },
        ],
        values => {
          const changed = Object.entries(values).filter(([k, v]) => v !== id[k as keyof Identity]);
          return changed.length ? saveIdentity(ctx, w, Object.fromEntries(changed)) : Promise.resolve(true);
        },
      ),
    ]);
  const line = (label: string, value: string, required = false, mark = '', fields: (keyof Identity)[] = []): HTMLElement => {
    // Only what this scan would add can be crossed out; a saved value is changed with Edit.
    const key = value && mark && w.aiProfileDraft && !fields.some(f => w.profile.identity[f]?.trim()) ? mark : '';
    const out = !!key && isOut(key);
    return div(`rv-fact${out ? ' is-out' : ''}`, [
      text('dt', '', label),
      el('dd', { class: value ? '' : required ? 'rv-warning' : 'cell-muted' }, [
        text(out ? 's' : 'span', 'rv-copy', value || (required ? 'Missing, add it above' : 'Not found, optional')),
        key ? (out ? putBack(ctx, key, label.toLowerCase()) : crossOut(ctx, key, label.toLowerCase())) : null,
      ]),
    ]);
  };
  return section(
    'contact',
    'Name and contact',
    about,
    [
      el('dl', { class: 'rv-facts' }, [
        line('Full name', id.fullName, true),
        line('Email', id.email, true),
        line('Phone', id.phone, false, 'identity:phone', ['phone']),
        line('Location', formatLocation(id), false, 'identity:location', ['city', 'state', 'country']),
        line('LinkedIn', id.profileUrl.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''), false, 'identity:profileUrl', [
          'profileUrl',
        ]),
      ]),
    ],
    editButton(ctx, 'contact', 'name and contact'),
  );
}

function skillsSection(ctx: Ctx, w: WorkspaceView): HTMLElement {
  const draft = w.aiProfileDraft;
  const saved = w.profile.skills.map(s => s.skill);
  const held = new Set(saved.map(s => s.toLowerCase()));
  const fresh = (draft?.skills ?? []).flatMap((name, i) => (held.has(name.toLowerCase()) ? [] : [{ name, key: `skills:${i}` }]));
  const staying = fresh.filter(s => !isOut(s.key));
  const savedChip = (record: WorkspaceView['profile']['skills'][number]): HTMLElement => {
    const name = record.skill;
    const x = button(
      '',
      'rv-x',
      async () => {
        if ((await ctx.run({ kind: 'workspace', action: 'removeRecord', list: 'skills', id: record.id })) === false) return;
        session.undo.push({
          label: name,
          // Read when it is pressed: other skills may have come or gone since.
          run: () => ctx.run({ kind: 'workspace', action: 'skills', skills: [...liveSkills, name] }),
        });
        ctx.redraw();
      },
      { 'aria-label': `Remove ${name}`, title: 'Remove', 'data-busy-label': '' },
    );
    x.append(icon('close', 16));
    return el('span', { class: 'skill-chip' }, [name, x]);
  };
  liveSkills = saved;
  type Chip = { scanned: boolean; draw: () => HTMLElement };
  const chips: Chip[] = [
    ...fresh.map(s => ({ scanned: true, draw: () => skillChip(ctx, s.key, s.name) })),
    ...w.profile.skills.map(s => ({ scanned: fromScan(w, s), draw: () => savedChip(s) })),
  ];
  const box = input('', { placeholder: 'For example SQL', 'aria-label': 'Add a skill', maxlength: 60, 'data-key': 'review-new-skill' });
  const add = async (): Promise<void> => {
    const next = box.value
      .split(',')
      .map(s => s.trim())
      .filter(s => s && ![...saved, ...staying.map(f => f.name)].some(h => h.toLowerCase() === s.toLowerCase()));
    if (!next.length) return box.focus();
    // Typing the name of a crossed-out skill puts it back, rather than adding it twice.
    const back = fresh.filter(f => isOut(f.key) && next.some(n => n.toLowerCase() === f.name.toLowerCase()));
    if (back.length) {
      box.value = '';
      decide(
        ctx,
        back.map(f => f.key),
        'back',
        back.map(f => f.name).join(', '),
      );
      document.querySelector<HTMLInputElement>('[data-key="review-new-skill"]')?.focus();
      const others = next.filter(n => !back.some(f => f.name.toLowerCase() === n.toLowerCase()));
      if (!others.length) return;
      next.splice(0, next.length, ...others);
    }
    if (draft) vouch(...next.map((_, i) => `skills:${draft.skills.length + i}`));
    const ok = draft
      ? await saveDraft(ctx, { ...draft, skills: [...draft.skills, ...next] })
      : (await ctx.run({ kind: 'workspace', action: 'skills', skills: [...saved, ...next] })) !== false;
    if (ok) document.querySelector<HTMLInputElement>('[data-key="review-new-skill"]')?.focus();
  };
  box.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    addButton.click();
  });
  const addButton = button('Add skill', 'btn btn-sm', add);
  const total = saved.length + staying.length;
  return section(
    'skills',
    total ? `Skills (${total})` : 'Skills',
    preview([...staying.map(f => f.name), ...saved], fresh.length - staying.length, 5),
    [
      ...(chips.length
        ? grouped(
            w,
            chips,
            c => c.scanned,
            some => [
              div(
                'chips',
                some.map(c => c.draw()),
              ),
            ],
          )
        : [text('p', 'cell-muted', 'None found. Jobs are matched against these, so add a few if you can.')]),
      div('rv-add-skill', [box, addButton]),
    ],
    staying.length > 3
      ? press(`Remove all ${staying.length}`, 'btn btn-sm btn-ghost', () =>
          decide(
            ctx,
            staying.map(s => s.key),
            'removed',
            `${staying.length} skills`,
          ),
        )
      : undefined,
  );
}
let liveSkills: string[] = [];

function summarySection(ctx: Ctx, w: WorkspaceView): HTMLElement | null {
  const draft = w.aiProfileDraft;
  const saved = w.profile.narrative;
  const strengths = saved.strengths?.trim() || draft?.narrative.strengths || '';
  const goal = saved.careerGoal?.trim() || draft?.narrative.careerGoal || '';
  if (!strengths && !goal) return null;
  const canEdit = !!draft && !saved.strengths?.trim() && !saved.careerGoal?.trim();
  const about = [strengths && 'Strengths', goal && 'Career goal'].filter(Boolean).join(', ');
  if (canEdit && session.editing === 'summary')
    return section('summary', 'Summary for written answers', about, [
      editor(
        ctx,
        [
          { key: 'strengths', label: 'Strengths', value: strengths, wide: true, max: 3000 },
          { key: 'careerGoal', label: 'Career goal', value: goal, wide: true, max: 3000 },
        ],
        values => saveDraft(ctx, { ...draft, narrative: { strengths: values.strengths ?? '', careerGoal: values.careerGoal ?? '' } }),
      ),
    ]);
  const line = (label: string, value: string, field: 'strengths' | 'careerGoal'): HTMLElement | null => {
    if (!value) return null;
    const key = draft && !saved[field]?.trim() ? `narrative:${field}` : '';
    const out = !!key && isOut(key);
    return div(`rv-fact${out ? ' is-out' : ''}`, [
      text('dt', '', label),
      el('dd', {}, [
        text(out ? 's' : 'span', 'rv-copy', value),
        key ? (out ? putBack(ctx, key, label.toLowerCase()) : crossOut(ctx, key, label.toLowerCase())) : null,
      ]),
    ]);
  };
  return section(
    'summary',
    'Summary for written answers',
    about,
    [el('dl', { class: 'rv-facts' }, [line('Strengths', strengths, 'strengths'), line('Career goal', goal, 'careerGoal')])],
    canEdit ? editButton(ctx, 'summary', 'summary') : undefined,
  );
}

/* ---------- the likeliest mistakes ---------- */
const FLAGS_SHOWN = 3;

function flagsCard(ctx: Ctx, w: WorkspaceView): HTMLElement | null {
  const draft = w.aiProfileDraft;
  if (!draft) return null;
  const open = (w.reviewFlags ?? []).filter(f => !isGone(f.key) && !session.marks.kept.includes(f.key));
  if (!open.length) return null;
  const skills = open.filter(f => f.key.startsWith('skills:'));
  const others = open.filter(f => !f.key.startsWith('skills:'));
  const describe = (f: ReviewFlag): { name: string; why: string } => {
    const [list, i, field, n] = f.key.split(':') as [DraftList, string, string | undefined, string | undefined];
    const entry = draft[list][Number(i)] as unknown as Record<string, unknown>;
    const of =
      list === 'employment'
        ? [entry.title, entry.employer]
        : list === 'education'
          ? [entry.qualification, entry.institution]
          : [entry.name];
    const name = of.filter(Boolean).join(', ');
    if (field) return { name: String((entry[field] as string[])[Number(n)]), why: `${f.about} is not in ${either(w)}. Under ${name}.` };
    if (f.kind === 'twice') return { name, why: 'You have this one already. It may be a repeat.' };
    return { name, why: `"${f.about}" is not written in ${either(w)}.` };
  };
  const pair = (keys: string[], label: string, keep: string, remove: string): HTMLElement =>
    div('rv-row-actions', [
      press(keep, 'btn btn-sm', () => decide(ctx, keys, 'kept', label), { 'aria-label': `${keep}: ${label}` }),
      press(remove, 'btn btn-sm', () => decide(ctx, keys, 'removed', label), { 'aria-label': `${remove}: ${label}` }),
    ]);
  const shown = session.allFlags ? others : others.slice(0, FLAGS_SHOWN);
  const nameOf = (f: ReviewFlag): string => draft.skills[Number(f.key.split(':')[1])]!;
  const box = card(`${open.length} to look at first`, {
    sub: `These do not match ${either(w)}, or repeat something.`,
    body: [
      ...shown.map(f => {
        const { name, why } = describe(f);
        return div('rv-row', [
          div('rv-copy', [text('div', 'cell-strong', name), text('div', 'rv-warning', why)]),
          pair([f.key], name, 'Keep', 'Remove'),
        ]);
      }),
      others.length > shown.length
        ? press(`Show ${others.length - shown.length} more`, 'btn-link rv-more', () => {
            session.allFlags = true;
            ctx.redraw();
          })
        : null,
      skills.length
        ? div('rv-flag-skills', [
            div('rv-row', [
              div('rv-copy', [
                text('div', 'cell-strong', skills.length === 1 ? nameOf(skills[0]!) : `${skills.length} skills`),
                text('div', 'rv-warning', `Not written in ${either(w)}.`),
              ]),
              pair(
                skills.map(f => f.key),
                skills.length === 1 ? nameOf(skills[0]!) : `${skills.length} skills`,
                skills.length === 1 ? 'Keep' : 'Keep all',
                skills.length === 1 ? 'Remove' : 'Remove all',
              ),
            ]),
            skills.length > 1
              ? div(
                  'chips',
                  skills.map(f => skillChip(ctx, f.key, nameOf(f))),
                )
              : null,
          ])
        : null,
    ],
  });
  box.classList.add('rv-flags');
  return box;
}

/* ---------- where the CV and LinkedIn disagree ---------- */
function differencesCard(ctx: Ctx, w: WorkspaceView): HTMLElement | null {
  const draft = w.aiProfileDraft;
  if (!draft) return null;
  const all = differences(draft, w.profile, new Set(session.marks.removed));
  if (!all.length) return null;
  const pick = async (d: Difference, side: 'cv' | 'linkedin'): Promise<void> => {
    if (d.using === side) return;
    const next = chooseSide(draft, d.index, side);
    const changed = Object.entries(next.identity).filter(([k, v]) => v !== draft.identity[k as keyof Identity]);
    await (changed.length ? saveIdentity(ctx, w, Object.fromEntries(changed), next) : saveDraft(ctx, next));
  };
  return card(all.length === 1 ? 'Your CV and LinkedIn disagree once' : `Your CV and LinkedIn disagree in ${all.length} places`, {
    sub: 'Your CV is used. Pick LinkedIn only where it is the right one.',
    body: all.map(d => {
      if (!d.canChoose)
        return div('rv-diff', [
          text('div', 'cell-strong', d.field),
          text('p', 'cell-muted', `CV: ${d.cv}`),
          text('p', 'cell-muted', `LinkedIn: ${d.linkedin}`),
          text('p', 'field-help', 'If the details below are wrong here, press Edit next to them.'),
        ]);
      const choice = (side: 'cv' | 'linkedin', label: string, value: string): HTMLElement => {
        const radio = el('input', { type: 'radio', name: `rv-diff-${d.index}`, ...(d.using === side ? { checked: true } : {}) });
        radio.addEventListener('change', () => void pick(d, side));
        return el('label', { class: `rv-choice${d.using === side ? ' is-picked' : ''}` }, [
          radio,
          div('', [text('div', 'cell-strong', months(monthOf(value)) || value), text('div', 'cell-muted', label)]),
        ]);
      };
      return el('fieldset', { class: 'rv-diff' }, [
        el('legend', { class: 'cell-strong' }, [d.field]),
        div('rv-choices', [choice('cv', 'From your CV', d.cv), choice('linkedin', 'From LinkedIn', d.linkedin)]),
      ]);
    }),
  });
}

/* ---------- optional answers ---------- */
function optionalCard(ctx: Ctx, w: WorkspaceView): HTMLElement | null {
  const known = new Set(w.facts.filter(f => f.value).map(f => f.key));
  const prompts = (w.aiProfileDraft ? (w.aiProfileDraft.structuredMissing ?? []) : (w.reviewMeta?.pendingPrompts ?? []))
    // Only what can be answered right here; anything about an entry above is one press of its Edit away.
    .filter(p => p.suggestedAction === 'inline-fact' && p.factKey && !known.has(p.factKey) && !session.skipped.has(p.id))
    .slice(0, 5);
  if (!prompts.length) return null;
  const box = el('details', { class: 'review-details card', ...(session.optionalOpen ? { open: true } : {}) }, [
    el('summary', {}, [
      el('span', {}, [
        `${prompts.length} more answer${prompts.length === 1 ? '' : 's'} forms often ask for `,
        text('span', 'cell-muted', '(optional)'),
      ]),
      icon('chevronDown', 16),
    ]),
    text('p', 'cell-muted', 'You can also leave these. You are asked when a form needs one, and the answer is remembered.'),
    ...prompts.map(p => {
      const value = input('', { placeholder: p.inputPlaceholder, 'aria-label': p.shortLabel, 'data-key': `review-fact-${p.factKey}` });
      const hide = (): void => {
        session.skipped.add(p.id);
        ctx.redraw();
      };
      return div('rv-optional', [
        field(p.shortLabel, value),
        button('Save', 'btn btn-sm', async () => {
          if (!value.value.trim()) return value.focus();
          if ((await ctx.run({ kind: 'workspace', action: 'saveFact', key: p.factKey!, value: value.value.trim() })) !== false) hide();
        }),
      ]);
    }),
  ]);
  box.addEventListener('toggle', () => {
    session.optionalOpen = box.open;
  });
  return box;
}

/* ---------- the screen ---------- */
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
const listed = (parts: string[]): string => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? ''));

/** How many entries and skills the profile gains on confirming, by kind. */
function gains(w: WorkspaceView): { total: number; line: string } {
  const draft = w.aiProfileDraft;
  const held = new Set(w.profile.skills.map(s => s.skill.toLowerCase()));
  const count = (list: DraftList): number =>
    draft
      ? newIndexes(w.profile, draft, list).filter(i => !isOut(`${list}:${i}`)).length
      : w.profile[list].filter(r => fromScan(w, r)).length;
  const skills = draft
    ? draft.skills.filter((s, i) => !held.has(s.toLowerCase()) && !isOut(`skills:${i}`)).length
    : w.profile.skills.filter(s => fromScan(w, s)).length;
  const parts: [number, string][] = [
    [count('employment'), 'role'],
    [count('education'), 'degree'],
    [count('projects'), 'project'],
    [skills, 'skill'],
  ];
  return {
    total: parts.reduce((sum, [n]) => sum + n, 0),
    line: listed(parts.filter(([n]) => n).map(([n, word]) => plural(n, word))),
  };
}

/** Setup draws the same list inside its own CV step, so nobody has to leave setup to see what was read. */
export function reviewInSetup(ctx: Ctx): HTMLElement {
  session.from = 'welcome';
  const page = review(ctx, true);
  page.classList.add('rv-inline');
  page.dataset.hudTarget = 'cv-review';
  return page;
}

/** Says what the press does: how much goes in, and what comes next. */
const confirmLabel = (setup: boolean, adding: number): string => {
  if (!adding) return setup ? 'Confirm and continue setup' : 'Confirm my details';
  return `Add ${adding === 1 ? 'this' : 'these'} ${adding} ${setup ? 'and continue' : 'to my profile'}`;
};

export function review(ctx: Ctx, inSetup = false): HTMLElement {
  const w = ctx.workspace;
  const live = {
    ...(ctx.cvLiveMessage ? { cvLiveMessage: ctx.cvLiveMessage } : {}),
    ...(ctx.aiError ? { aiError: ctx.aiError } : {}),
    ...(ctx.busyMessage ? { busyMessage: ctx.busyMessage } : {}),
  };
  const stage = w ? cvStage(ctx, live) : 'none';
  if (!w || !['ready', 'confirmed', 'outdated'].includes(stage))
    // Nothing to check yet: say where the CV stands, with the same way back in the header.
    return div('stack rv-page', [guidedReviewWorkspace(ctx, { variant: 'profile', ...live, onSkip: () => goOn(ctx) })]);

  syncMarks(w);
  const done = stage !== 'ready';
  const gain = gains(w);
  const left = session.marks.removed.filter(k => k.split(':').length < 3 || !isOut(parentOf(k))).length;
  const setup = reviewOrigin(ctx) === 'welcome';
  const missing = missingRequired(w);
  const typed = {
    fullName: input('', { autocomplete: 'name', 'data-key': 'review-missing-fullName', maxlength: 120 }),
    email: input('', { type: 'email', autocomplete: 'email', 'data-key': 'review-missing-email', maxlength: 200 }),
  };
  const words = missing.map(m => (m === 'email' ? 'email' : 'full name')).join(' and ');

  const confirm = (): void | Promise<void> => {
    if (session.editing) {
      session.held = true;
      ctx.redraw();
      requestAnimationFrame(() => document.querySelector('.rv-editor')?.scrollIntoView?.({ block: 'center' }));
      return;
    }
    let first: HTMLInputElement | undefined;
    for (const key of missing) {
      const value = typed[key].value.trim();
      const wrong =
        key === 'email'
          ? /^\S+@\S+\.\S+$/.test(value)
            ? ''
            : 'Add your email, such as name@example.com.'
          : value
            ? ''
            : 'Add your full name.';
      refuse(typed[key], wrong);
      if (wrong) first ??= typed[key];
    }
    if (first) {
      first.scrollIntoView?.({ block: 'center' });
      return first.focus({ preventScroll: true });
    }
    const given = Object.fromEntries(missing.map(key => [key, typed[key].value.trim()]));
    const summary = [
      gain.line ? `Added to your profile: ${gain.line}.` : 'Your details are confirmed.',
      w.aiProfileDraft && left ? `${plural(left, 'thing')} left out.` : '',
    ];
    const marks = w.aiProfileDraft ? { marks: plainMarks() } : {};
    return ctx.run({ kind: 'workspace', action: 'confirmProfileReview', ...given, ...marks }).then(ok => {
      if (ok === false) return;
      goOn(ctx);
      ctx.inform(summary.filter(Boolean).join(' '));
    });
  };

  const note = text(
    'span',
    missing.length && !done ? 'rv-foot-note rv-warning' : 'rv-foot-note',
    done
      ? 'All changes are saved'
      : missing.length
        ? `Your ${words} ${missing.length > 1 ? 'are' : 'is'} missing`
        : w.aiProfileDraft
          ? left
            ? `${left} left out`
            : 'Nothing is saved yet'
          : 'Nothing is missing',
  );
  const undo = done ? session.undo.at(-1) : undefined;
  const past = done ? undefined : session.past.at(-1);
  const page = div('stack rv-page', [
    done
      ? gain.line
        ? div('rv-clear', [
            icon('check', 18),
            div('', [
              text('strong', '', `Your last scan added ${gain.line}`),
              text('p', 'cell-muted', 'Press × on anything you do not want. It is left out of later scans too.'),
            ]),
          ])
        : null
      : missing.length
        ? div('rv-needs', [
            div('rv-needs-head', [
              text('strong', '', `Missing: your ${words}`),
              text('p', '', 'This is all you have to fill in. Everything else below is optional to change.'),
            ]),
            div(
              'form-grid',
              missing.map(key => field(key === 'email' ? 'Email' : 'Full name', typed[key])),
            ),
          ])
        : div('rv-clear', [
            icon('check', 18),
            div('', [
              text('strong', '', gain.line ? `Found ${gain.line}` : 'Nothing new to add'),
              text('p', 'cell-muted', 'Nothing is missing. Open a line to see it all, and press × on anything wrong or unneeded.'),
            ]),
          ]),
    done ? null : flagsCard(ctx, w),
    differencesCard(ctx, w),
    div('card rv-sheet', [
      contactSection(ctx, w),
      listSection<Role>(ctx, w, 'employment', {
        title: 'Experience',
        one: 'role',
        blank: {
          employer: '',
          title: '',
          location: '',
          startDate: '',
          endDate: '',
          current: false,
          responsibilities: [],
          achievements: [],
          technologies: [],
        },
        name: e => [e.title, e.employer].filter(Boolean).join(', '),
        detail: e => [months(e.startDate, e.endDate, e.current), e.location].filter(Boolean).join(' · '),
        lacks: roleLacks,
        lines: e => [
          { field: 'achievements', items: e.achievements },
          { field: 'responsibilities', items: e.responsibilities },
          { field: 'technologies', items: e.technologies, chips: true },
        ],
        specs: (e, key) => [
          { key: 'title', label: 'Job title', value: e.title, required: true, max: 200 },
          { key: 'employer', label: 'Employer', value: e.employer, required: true, max: 200 },
          { key: 'startDate', label: 'Started', value: e.startDate, placeholder: 'YYYY-MM', max: 20 },
          { key: 'endDate', label: 'Ended', value: e.current ? 'Present' : e.endDate, placeholder: 'YYYY-MM or Present', max: 20 },
          {
            key: 'achievement',
            label: 'Main result',
            value: e.achievements[mainResult(e, key)] ?? '',
            placeholder: 'For example: raised activation 12%',
            wide: true,
            max: 400,
          },
        ],
        merge: (e, v, key) => {
          const current = /^(present|now|current)$/i.test(v.endDate ?? '');
          const best = v.achievement ?? '';
          const at = mainResult(e, key);
          const line = `${key}:achievements:${at}`;
          const was = e.achievements[at] ?? '';
          // Every line keeps its place, because what is crossed out is remembered by place.
          if (was && !best && /^employment:\d+$/.test(key)) session.marks = { ...session.marks, removed: [...session.marks.removed, line] };
          else if (best !== was) vouch(line);
          const achievements = best
            ? [...e.achievements.slice(0, at), best, ...e.achievements.slice(at + 1)]
            : /^employment:\d+$/.test(key)
              ? e.achievements
              : e.achievements.filter((_, i) => i !== at);
          return {
            ...e,
            title: v.title ?? '',
            employer: v.employer ?? '',
            startDate: v.startDate ?? '',
            endDate: current ? '' : (v.endDate ?? ''),
            current,
            achievements,
          };
        },
      }),
      listSection<Study>(ctx, w, 'education', {
        title: 'Education',
        one: 'degree',
        blank: { level: '', institution: '', qualification: '', field: '', startDate: '', endDate: '', grade: '', gradeScale: '' },
        name: e => [e.qualification || e.level, e.institution].filter(Boolean).join(', '),
        detail: e =>
          [
            e.field,
            months(e.startDate, e.endDate),
            e.grade ? `Grade ${e.grade}${/^\d+$/.test(e.gradeScale) ? ` of ${e.gradeScale}` : e.gradeScale}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
        lacks: studyLacks,
        lines: () => [],
        specs: e => [
          { key: 'qualification', label: 'Degree', value: e.qualification || e.level, required: true },
          { key: 'institution', label: 'School or university', value: e.institution, required: true, max: 200 },
          { key: 'field', label: 'Subject', value: e.field },
          { key: 'endDate', label: 'Finished', value: e.endDate, placeholder: 'YYYY-MM', max: 20 },
          { key: 'grade', label: 'Grade', value: e.grade, max: 40 },
        ],
        merge: (e, v) => ({
          ...e,
          qualification: v.qualification ?? '',
          level: e.level || (v.qualification ?? '').slice(0, 60),
          institution: v.institution ?? '',
          field: v.field ?? '',
          endDate: v.endDate ?? '',
          grade: v.grade ?? '',
        }),
      }),
      listSection<Project>(ctx, w, 'projects', {
        title: 'Projects',
        one: 'project',
        blank: { name: '', summary: '', role: '', skills: [], outcomes: [], links: [] },
        name: e => e.name,
        detail: e => e.summary,
        lacks: () => '',
        lines: e => [
          { field: 'outcomes', items: e.outcomes },
          { field: 'skills', items: e.skills, chips: true },
        ],
        specs: e => [
          { key: 'name', label: 'Name', value: e.name, required: true, max: 200 },
          { key: 'summary', label: 'What it is', value: e.summary, wide: true, max: 1000 },
        ],
        merge: (e, v) => ({ ...e, name: v.name ?? '', summary: v.summary ?? '' }),
      }),
      skillsSection(ctx, w),
      summarySection(ctx, w),
    ]),
    // Setup asks for nothing it can do without: a form asks for these when it needs one.
    inSetup ? null : optionalCard(ctx, w),
    div('rv-foot', [
      undo
        ? div('rv-foot-note', [
            text('span', 'rv-undo-label', `Removed ${undo.label}`),
            button('Undo', 'btn-link', async () => {
              session.undo.pop();
              await undo.run();
              ctx.redraw();
            }),
          ])
        : past
          ? div('rv-foot-note', [note, press('Undo', 'btn-link', () => undoLast(ctx), { 'aria-label': `Undo: ${past.label}` })])
          : note,
      div(
        'rv-foot-actions',
        done
          ? [
              stage === 'outdated' ? readCvWithAi(ctx, 'Read the new version', 'btn') : null,
              button(setup ? 'Continue setup' : 'Done', 'btn btn-primary', () => goOn(ctx)),
            ]
          : [
              button(setup ? 'Skip for now' : 'Not now', 'btn', () => goOn(ctx)),
              button(confirmLabel(setup, gain.total), 'btn btn-primary', confirm, {
                'data-busy-label': 'Saving…',
              }),
            ],
      ),
    ]),
  ]);
  keepReasons(Object.values(typed));
  return page;
}
