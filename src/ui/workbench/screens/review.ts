/**
 * Checking what was read from the CV. One page with three plain parts: what is missing (only a name and an email can
 * be), where the CV and LinkedIn disagree, and the details themselves, each with its own Edit. One confirm at the
 * bottom, always in view, next to the way out. Whoever opened it is where both of them lead back to.
 */
import { button, card, div, el, field, icon, input, setFieldError, text } from '../dom';
import type { Ctx } from '../shell';
import type { WorkspaceView } from '../api';
import type { AiProfileDraft } from '../../../shared/profile-draft';
import { formatLocation } from '../../../shared/normalizeChatGptProfile';
import {
  chooseSide,
  differences,
  monthOf,
  newIndexes,
  roleLacks,
  studyLacks,
  type Difference,
  type DraftList,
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
  undo: null as { label: string; run: () => Promise<unknown> } | null,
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
  session.undo = null;
  session.skipped.clear();
  session.optionalOpen = false;
}

/** Opens the check, remembering where the person came from so they are taken back there. */
export function openReview(ctx: Ctx, from: 'welcome' | 'profile'): void {
  session.from = from;
  session.editing = '';
  session.errors = {};
  session.held = false;
  session.undo = null;
  ctx.go('review');
}

export const reviewOrigin = (ctx: Pick<Ctx, 'view'>): 'welcome' | 'profile' => session.from ?? (ctx.view.campaign ? 'profile' : 'welcome');

const backLabel = (ctx: Ctx): string => (reviewOrigin(ctx) === 'welcome' ? 'Back to setup' : 'Back to Profile');

function goBack(ctx: Ctx): void {
  const from = reviewOrigin(ctx);
  session.editing = '';
  session.errors = {};
  session.held = false;
  session.undo = null;
  if (from === 'welcome') showSetupStep(ctx, 'setup-cv');
  else ctx.go('profile');
}

/** On to the next setup step, or back to the Profile page. */
function goOn(ctx: Ctx): void {
  session.editing = '';
  session.errors = {};
  session.held = false;
  session.undo = null;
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
      : 'Read from your CV and LinkedIn. Only your name and email are required.',
    actions: [button(backLabel(ctx), 'btn', () => goBack(ctx))],
  };
};

/* ---------- saving ---------- */
const saveDraft = async (ctx: Ctx, draft: AiProfileDraft): Promise<boolean> =>
  (await ctx.run({ kind: 'workspace', action: 'saveReviewDraft', draft })) !== false;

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

function editor(
  ctx: Ctx,
  specs: FieldSpec[],
  save: (values: Record<string, string>) => Promise<boolean>,
  remove?: () => Promise<void>,
): HTMLElement {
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
      remove ? button('Remove', 'btn btn-sm btn-danger rv-remove', remove) : null,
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
const row = (title: string, detail: string, action: HTMLElement | null, warning = ''): HTMLElement =>
  div('rv-row', [
    div('rv-copy', [
      text('div', 'cell-strong', title),
      detail ? text('div', 'cell-muted', detail) : null,
      warning ? text('div', 'rv-warning', warning) : null,
    ]),
    action,
  ]);

const section = (id: string, title: string, body: (HTMLElement | null)[], action?: HTMLElement): HTMLElement =>
  el('section', { class: 'rv-section', 'aria-labelledby': `rv-${id}`, 'data-review-section': id }, [
    div('rv-section-head', [el('h3', { class: 'rv-section-title', id: `rv-${id}` }, [title]), action ?? null]),
    ...body,
  ]);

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
  save: (next: T) => Promise<boolean>;
  remove: () => Promise<void>;
}

/** Saved entries first, then what the review adds, each knowing how to save and remove itself. */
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
  const removed = (item: T, undo: () => Promise<unknown>): void => {
    session.editing = '';
    session.errors = {};
    session.held = false;
    session.undo = { label: `Removed ${nameOf(item) || 'the entry'}.`, run: undo };
    ctx.redraw();
  };
  const saved = (w.profile[list] as unknown as (T & { id: string; provenance: unknown })[]).map(record => {
    const { id, provenance: _source, ...rest } = record;
    const value = { ...blank, ...rest } as unknown as T;
    return {
      key: `${list}:${id}`,
      value,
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
        removed(value, () => send({ ...rest, id } as never));
      },
    };
  });
  const fresh = draft
    ? newIndexes(w.profile, draft, list).map(index => {
        const value = draft[list][index] as T;
        return {
          key: `${list}:draft:${index}`,
          value,
          save: (next: T) => saveDraft(ctx, { ...draft, [list]: (draft[list] as T[]).map((e, i) => (i === index ? next : e)) }),
          remove: async () => {
            const without = { ...draft, [list]: (draft[list] as T[]).filter((_, i) => i !== index) };
            if (await saveDraft(ctx, without)) removed(value, () => saveDraft(ctx, draft));
          },
        };
      })
    : [];
  return {
    items: [...saved, ...fresh],
    add: next => (draft ? saveDraft(ctx, { ...draft, [list]: [...(draft[list] as T[]), next] }) : send(next)),
  };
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
    specs: (item: T) => FieldSpec[];
    merge: (item: T, values: Record<string, string>) => T;
  },
): HTMLElement {
  const { items, add } = entries(ctx, w, list, o.blank, o.name);
  const adding = session.editing === `${list}:new`;
  return section(
    list,
    items.length ? `${o.title} (${items.length})` : o.title,
    [
      ...items.map(item => {
        if (session.editing === item.key)
          return editor(ctx, o.specs(item.value), values => item.save(o.merge(item.value, values)), item.remove);
        const lacks = o.lacks(item.value);
        return row(
          o.name(item.value) || `Unnamed ${o.one}`,
          o.detail(item.value),
          editButton(ctx, item.key, o.name(item.value) || o.one),
          lacks ? `The ${lacks} is missing. Add it, or this ${o.one} is left out.` : '',
        );
      }),
      !items.length && !adding ? text('p', 'cell-muted', 'None found. Leave it like this if you have none.') : null,
      adding ? editor(ctx, o.specs(o.blank), values => add(o.merge(o.blank, values))) : null,
    ],
    adding ? undefined : button(`Add a ${o.one}`, 'btn btn-sm btn-ghost', () => openEditor(ctx, `${list}:new`)),
  );
}

function contactSection(ctx: Ctx, w: WorkspaceView): HTMLElement {
  const id = identityOf(w);
  if (session.editing === 'contact')
    return section('contact', 'Name and contact', [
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
  const line = (label: string, value: string, required = false): HTMLElement =>
    div('rv-fact', [
      text('dt', '', label),
      text(
        'dd',
        value ? '' : required ? 'rv-warning' : 'cell-muted',
        value || (required ? 'Missing, add it above' : 'Not found, optional'),
      ),
    ]);
  return section(
    'contact',
    'Name and contact',
    [
      el('dl', { class: 'rv-facts' }, [
        line('Full name', id.fullName, true),
        line('Email', id.email, true),
        line('Phone', id.phone),
        line('Location', formatLocation(id)),
        line('LinkedIn', id.profileUrl.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')),
      ]),
    ],
    editButton(ctx, 'contact', 'name and contact'),
  );
}

function skillsSection(ctx: Ctx, w: WorkspaceView): HTMLElement {
  const draft = w.aiProfileDraft;
  const saved = w.profile.skills.map(s => s.skill);
  const held = new Set(saved.map(s => s.toLowerCase()));
  const fresh = (draft?.skills ?? []).filter(s => !held.has(s.toLowerCase()));
  const chip = (skill: string, remove: () => Promise<unknown>): HTMLElement => {
    const x = button('×', 'skill-chip-remove', () => void remove(), { 'aria-label': `Remove ${skill}`, title: `Remove ${skill}` });
    return el('span', { class: 'skill-chip' }, [skill, x]);
  };
  const box = input('', { placeholder: 'For example SQL', 'aria-label': 'Add a skill', maxlength: 60, 'data-key': 'review-new-skill' });
  const add = async (): Promise<void> => {
    const next = box.value
      .split(',')
      .map(s => s.trim())
      .filter(s => s && ![...saved, ...fresh].some(h => h.toLowerCase() === s.toLowerCase()));
    if (!next.length) return box.focus();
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
  const total = saved.length + fresh.length;
  return section('skills', total ? `Skills (${total})` : 'Skills', [
    total
      ? div('chips', [
          ...w.profile.skills.map(s =>
            chip(s.skill, () => ctx.run({ kind: 'workspace', action: 'removeRecord', list: 'skills', id: s.id })),
          ),
          ...fresh.map(s => chip(s, () => saveDraft(ctx, { ...draft!, skills: draft!.skills.filter(x => x !== s) }))),
        ])
      : text('p', 'cell-muted', 'None found. Jobs are matched against these, so add a few if you can.'),
    div('rv-add-skill', [box, addButton]),
  ]);
}

function summarySection(ctx: Ctx, w: WorkspaceView): HTMLElement | null {
  const draft = w.aiProfileDraft;
  const saved = w.profile.narrative;
  const strengths = saved.strengths?.trim() || draft?.narrative.strengths || '';
  const goal = saved.careerGoal?.trim() || draft?.narrative.careerGoal || '';
  if (!strengths && !goal) return null;
  const canEdit = !!draft && !saved.strengths?.trim() && !saved.careerGoal?.trim();
  if (canEdit && session.editing === 'summary')
    return section('summary', 'Summary for written answers', [
      editor(
        ctx,
        [
          { key: 'strengths', label: 'Strengths', value: strengths, wide: true, max: 3000 },
          { key: 'careerGoal', label: 'Career goal', value: goal, wide: true, max: 3000 },
        ],
        values => saveDraft(ctx, { ...draft, narrative: { strengths: values.strengths ?? '', careerGoal: values.careerGoal ?? '' } }),
      ),
    ]);
  return section(
    'summary',
    'Summary for written answers',
    [
      el('dl', { class: 'rv-facts' }, [
        strengths ? div('rv-fact', [text('dt', '', 'Strengths'), text('dd', '', strengths)]) : null,
        goal ? div('rv-fact', [text('dt', '', 'Career goal'), text('dd', '', goal)]) : null,
      ]),
    ],
    canEdit ? editButton(ctx, 'summary', 'summary') : undefined,
  );
}

/* ---------- where the CV and LinkedIn disagree ---------- */
function differencesCard(ctx: Ctx, w: WorkspaceView): HTMLElement | null {
  const draft = w.aiProfileDraft;
  if (!draft) return null;
  const all = differences(draft, w.profile);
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
export function review(ctx: Ctx): HTMLElement {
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

  const done = stage !== 'ready';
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
    return ctx.run({ kind: 'workspace', action: 'confirmProfileReview', ...given }).then(ok => {
      if (ok === false) return;
      goOn(ctx);
      ctx.inform('Your details are confirmed.');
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
          ? 'Goes into your profile when you confirm'
          : 'Nothing is missing',
  );
  const undo = session.undo;
  const page = div('stack rv-page', [
    done
      ? null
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
              text('strong', '', 'Nothing is missing'),
              text('p', 'cell-muted', 'Read it through. Press Edit on anything that is wrong, then confirm at the bottom.'),
            ]),
          ]),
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
        detail: e => [months(e.startDate, e.endDate, e.current), e.achievements[0] ?? e.responsibilities[0]].filter(Boolean).join(' · '),
        lacks: roleLacks,
        specs: e => [
          { key: 'title', label: 'Job title', value: e.title, required: true, max: 200 },
          { key: 'employer', label: 'Employer', value: e.employer, required: true, max: 200 },
          { key: 'startDate', label: 'Started', value: e.startDate, placeholder: 'YYYY-MM', max: 20 },
          { key: 'endDate', label: 'Ended', value: e.current ? 'Present' : e.endDate, placeholder: 'YYYY-MM or Present', max: 20 },
          {
            key: 'achievement',
            label: 'Main result',
            value: e.achievements[0] ?? '',
            placeholder: 'For example: raised activation 12%',
            wide: true,
            max: 400,
          },
        ],
        merge: (e, v) => {
          const current = /^(present|now|current)$/i.test(v.endDate ?? '');
          const best = v.achievement ?? '';
          return {
            ...e,
            title: v.title ?? '',
            employer: v.employer ?? '',
            startDate: v.startDate ?? '',
            endDate: current ? '' : (v.endDate ?? ''),
            current,
            achievements: best === (e.achievements[0] ?? '') ? e.achievements : [...(best ? [best] : []), ...e.achievements.slice(1)],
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
        specs: e => [
          { key: 'name', label: 'Name', value: e.name, required: true, max: 200 },
          { key: 'summary', label: 'What it is', value: e.summary, wide: true, max: 1000 },
        ],
        merge: (e, v) => ({ ...e, name: v.name ?? '', summary: v.summary ?? '' }),
      }),
      skillsSection(ctx, w),
      summarySection(ctx, w),
    ]),
    optionalCard(ctx, w),
    div('rv-foot', [
      undo
        ? div('rv-foot-note', [
            text('span', '', undo.label),
            button('Undo', 'btn-link', async () => {
              session.undo = null;
              await undo.run();
              ctx.redraw();
            }),
          ])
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
              button(setup ? 'Confirm and continue setup' : 'Confirm my details', 'btn btn-primary', confirm, {
                'data-busy-label': 'Saving…',
              }),
            ],
      ),
    ]),
  ]);
  keepReasons(Object.values(typed));
  return page;
}
