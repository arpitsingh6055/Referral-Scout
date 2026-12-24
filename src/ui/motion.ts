/**
 * Motion for the dashboard and the side panel. It only ever shows what just happened or where something went: a screen
 * changing, a job moving in the list, a step being completed, a line being crossed out.
 *
 * Both surfaces throw their page away and draw it again, every few seconds while something runs, so nothing here is
 * tied to an element appearing. Each redraw is compared with the screen before it, and only a real difference moves. A
 * redraw in the middle of a movement picks it up where it was. Nothing loops, and nothing moves for people who asked
 * their system for less motion.
 */
import './motion.css';

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const ROWS = '.jr-row[data-job], .jh-row[data-job]';
const LISTS = '.jh-list, .jr-body, .jr-section';
/** Further than this, a row arrives from nearby instead of flying across the screen. */
const FAR = 240;

export function still(): boolean {
  return (
    typeof Element.prototype.animate !== 'function' ||
    document.visibilityState === 'hidden' ||
    (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  );
}

interface Move {
  frames: Keyframe[];
  ms: number;
  at: number;
}
const moves = new Map<string, Move>();

/** Notes a movement by name, so that a redraw part way through can carry it on. */
function begin(name: string, frames: Keyframe[], ms: number): void {
  if (!still()) moves.set(name, { frames, ms, at: performance.now() });
}

/** Runs the named movement on this element, from wherever it has got to. Does nothing once it is over. */
function carry(name: string, node: Element | null | undefined, pseudoElement?: string): void {
  const move = moves.get(name);
  if (!move || !node) return;
  const gone = performance.now() - move.at;
  if (gone >= move.ms || still()) {
    moves.delete(name);
    return;
  }
  const run = node.animate(move.frames, { duration: move.ms, easing: EASE, ...(pseudoElement ? { pseudoElement } : {}) });
  run.currentTime = gone;
}

/* ---------- changing screen ---------- */
/** `x` and `y` are where the new screen comes from, in pixels. */
export function screenChanged(x: number, y: number): void {
  begin(
    'screen',
    [
      { opacity: 0, transform: `translate(${x}px, ${y}px)` },
      { opacity: 1, transform: 'none' },
    ],
    220,
  );
}
export const showScreen = (node: Element | null | undefined): void => carry('screen', node);

/** The mark behind the chosen place in the navigation slides there from the last one. It is drawn by `::before`. */
let marked: { x: number; y: number } | null = null;
export function slideMark(item: HTMLElement | null | undefined): void {
  if (!item) {
    marked = null;
    return;
  }
  const now = { x: item.offsetLeft, y: item.offsetTop };
  if (marked && (marked.x !== now.x || marked.y !== now.y))
    begin('mark', [{ transform: `translate(${marked.x - now.x}px, ${marked.y - now.y}px)` }, { transform: 'none' }], 260);
  marked = now;
  carry('mark', item, '::before');
}

/* ---------- the same screen, drawn again ---------- */
interface Drawn {
  rows: Map<string, number>;
  tallies: Map<string, string>;
  crossed: Set<string>;
  chosen: string;
}

const visible = (node: Element): boolean => node.getClientRects().length > 0;
const crossedOut = (root: ParentNode): [string, Element][] =>
  [...root.querySelectorAll<HTMLElement>('.is-out [data-mark]')].map(n => [n.dataset.mark ?? '', n.closest('.is-out')!]);

function rowsIn(root: ParentNode): Map<string, HTMLElement> {
  const rows = new Map<string, HTMLElement>();
  for (const row of root.querySelectorAll<HTMLElement>(ROWS)) {
    const key = row.dataset.job ?? '';
    if (!rows.has(key) && visible(row)) rows.set(key, row);
  }
  return rows;
}

/** Where a row stands in its list. A banner above the list pushes all of it down, and that is not a row moving. */
const standing = (row: HTMLElement): number => row.getBoundingClientRect().top - (row.closest(LISTS)?.getBoundingClientRect().top ?? 0);

/** Call just before a redraw. Null when there is nothing to compare, or nothing may move. */
export function remember(root: ParentNode): Drawn | null {
  if (still()) return null;
  return {
    rows: new Map([...rowsIn(root)].map(([key, row]) => [key, standing(row)])),
    tallies: new Map([...root.querySelectorAll<HTMLElement>('[data-tally]')].map(n => [n.dataset.tally ?? '', n.textContent ?? ''])),
    crossed: new Set(crossedOut(root).map(([key]) => key)),
    chosen: root.querySelector<HTMLElement>('[data-chosen]')?.dataset.chosen ?? '',
  };
}

/** Call after a redraw of the same screen, once its scroll position is back. */
export function settle(root: ParentNode, before: Drawn | null): void {
  if (!before || still()) return;

  const rows = rowsIn(root);
  const kept = [...rows.keys()].filter(key => before.rows.has(key));
  // Mostly different jobs is another list (a filter, a page), not the same one changing.
  if (kept.length * 2 >= Math.max(rows.size, before.rows.size)) {
    // Every position is read before anything moves, so one row's movement is not measured as another's.
    const tops = kept.map(
      key => [rows.get(key)!, before.rows.get(key)!, standing(rows.get(key)!), rows.get(key)!.getBoundingClientRect().top] as const,
    );
    for (const [row, was, now, top] of tops) {
      const by = was - now;
      const onScreen = Math.min(top, top + by) < innerHeight && Math.max(top, top + by) > -row.offsetHeight;
      if (Math.abs(by) < 2 || !onScreen) continue;
      const far = Math.abs(by) > FAR;
      row.animate(
        [
          { transform: `translateY(${far ? Math.sign(by) * FAR : by}px)`, ...(far ? { opacity: 0 } : {}) },
          { transform: 'none', ...(far ? { opacity: 1 } : {}) },
        ],
        { duration: 280, easing: EASE },
      );
    }
  }

  for (const n of root.querySelectorAll<HTMLElement>('[data-tally]')) {
    const name = n.dataset.tally ?? '';
    const was = before.tallies.get(name);
    if (was !== undefined && was !== n.textContent) {
      const up = Number(n.textContent) > Number(was);
      begin(
        `tally:${name}`,
        [
          { opacity: 0, transform: `translateY(${up ? 8 : -8}px)` },
          { opacity: 1, transform: 'none' },
        ],
        260,
      );
    }
    carry(`tally:${name}`, n);
  }

  for (const [key, line] of crossedOut(root)) {
    if (!before.crossed.has(key)) begin(`cross:${key}`, [{ transform: 'scaleX(0)' }, { transform: 'none' }], 240);
    const words = line.querySelector<HTMLElement>('s');
    if (!moves.has(`cross:${key}`) || !words) continue;
    // One drawn stroke fits one line of text; longer text simply shows its strike-through.
    if (words.getClientRects().length > 1 || words.offsetHeight > 30) continue;
    words.classList.add('is-striking');
    setTimeout(() => words.classList.remove('is-striking'), 240);
    carry(`cross:${key}`, words, '::after');
  }

  const chosen = root.querySelector<HTMLElement>('[data-chosen]');
  if (chosen && before.chosen && chosen.dataset.chosen !== before.chosen)
    begin(
      'chosen',
      [
        { opacity: 0, transform: 'translateX(-8px)' },
        { opacity: 1, transform: 'none' },
      ],
      200,
    );
  carry('chosen', chosen);
}

/* ---------- the route ---------- */
const walked = new Map<string, string[]>();
/** A stop finished since this route was last drawn: its line is drawn on to the next stop, which then lights up. */
export function walkRoute(key: string, stops: readonly { node: HTMLElement; mark: HTMLElement; state: string }[], across: boolean): void {
  const was = walked.get(key);
  walked.set(
    key,
    stops.map(s => s.state),
  );
  const done = (state: string | undefined): boolean => state === 'done' || state === 'agreed';
  stops.forEach(({ node, mark, state }, i) => {
    const line = `route:${key}:${i}:line`;
    const dot = `route:${key}:${i}:dot`;
    if (was && was.length === stops.length && was[i] !== state) {
      if (done(state) && !done(was[i])) begin(line, [{ transform: across ? 'scaleX(0)' : 'scaleY(0)' }, { transform: 'none' }], 420);
      begin(dot, [{ transform: 'scale(0.4)' }, { transform: 'none' }], 320);
    }
    carry(line, node, '::before');
    carry(dot, mark);
  });
}

/* ---------- small answers to a press ---------- */
/** A notice leaves the way it came. `done` takes it off the page. */
export function leave(node: HTMLElement, done: () => void): void {
  if (still() || !node.isConnected) return done();
  node.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-6px)' }], { duration: 140, easing: 'ease-in', fill: 'forwards' });
  setTimeout(done, 140);
}

/** Swaps a button's words, "Copy link" for "Copied", so the change is noticed. */
export function swapWords(node: HTMLElement, words: string): void {
  node.textContent = words;
  if (!still()) node.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 180, easing: EASE });
}
