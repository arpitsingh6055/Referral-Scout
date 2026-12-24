import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Waypoint } from '../src/shared/journey';

interface RecordedCall {
  element: Element;
  frames: Keyframe[] | PropertyIndexedKeyframes | null;
  options: number | KeyframeAnimationOptions | undefined;
}

const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
let calls: RecordedCall[] = [];
let runs: { currentTime: number }[] = [];

function installAnimate(): void {
  const stub = vi.fn(function (
    this: Element,
    frames: Keyframe[] | PropertyIndexedKeyframes | null,
    options?: number | KeyframeAnimationOptions,
  ) {
    const run = { currentTime: 0 };
    calls.push({ element: this, frames, options });
    runs.push(run);
    return run as unknown as Animation;
  });
  Object.defineProperty(Element.prototype, 'animate', { value: stub, configurable: true, writable: true });
}

function removeAnimate(): void {
  delete (Element.prototype as Partial<Element>).animate;
}

function stubMatchMedia(reduced: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)' ? reduced : false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
}

function stubRect(el: HTMLElement, top: number, height = 40): void {
  const rect = { top, bottom: top + height, left: 0, right: 200, width: 200, height, x: 0, y: top };
  Object.defineProperty(el, 'offsetHeight', { value: height, configurable: true });
  el.getClientRects = () => [rect] as unknown as DOMRectList;
  el.getBoundingClientRect = () => ({ ...rect, toJSON: () => ({}) }) as DOMRect;
}

function stubOffset(el: HTMLElement, left: number, top: number): void {
  Object.defineProperty(el, 'offsetLeft', { value: left, configurable: true });
  Object.defineProperty(el, 'offsetTop', { value: top, configurable: true });
}

function makeRow(job: string, top: number): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'jr-row';
  row.dataset.job = job;
  stubRect(row, top);
  return row;
}

function makeList(top: number, rows: HTMLDivElement[]): HTMLDivElement {
  const body = document.createElement('div');
  body.className = 'jr-body';
  stubRect(body, top, 240);
  body.append(...rows);
  return body;
}

function makeCrossed(mark: string, text: string): { box: HTMLDivElement; strike: HTMLElement } {
  const box = document.createElement('div');
  box.className = 'is-out';
  const marker = document.createElement('span');
  marker.dataset.mark = mark;
  const strike = document.createElement('s');
  strike.textContent = text;
  stubRect(strike, 20, 20);
  box.append(marker, strike);
  return { box, strike };
}

beforeEach(() => {
  vi.resetModules();
  document.body.innerHTML = '';
  calls = [];
  runs = [];
  installAnimate();
  stubMatchMedia(false);
});

afterEach(() => {
  if (originalAnimate) Object.defineProperty(Element.prototype, 'animate', originalAnimate);
  else removeAnimate();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('motion', () => {
  it('animates nothing on settle after an identical redraw', async () => {
    const { remember, settle } = await import('../src/ui/motion');
    const root = document.createElement('div');
    root.append(makeRow('a', 40), makeRow('b', 100));
    document.body.append(root);

    const before = remember(root);
    root.replaceChildren(makeRow('a', 40), makeRow('b', 100));
    settle(root, before);

    expect(calls).toEqual([]);
  });

  it('animates a row that moved from top 100 to 40 from translateY(60px) and leaves unmoved rows alone', async () => {
    const { remember, settle } = await import('../src/ui/motion');
    const root = document.createElement('div');
    root.append(makeRow('moved', 100), makeRow('still', 200));
    document.body.append(root);

    const before = remember(root);
    const moved = makeRow('moved', 40);
    const still = makeRow('still', 200);
    root.replaceChildren(moved, still);
    settle(root, before);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.element).toBe(moved);
    expect(calls[0]!.frames).toEqual([{ transform: 'translateY(60px)' }, { transform: 'none' }]);
  });

  it('animates no row when most jobs in the list are different', async () => {
    const { remember, settle } = await import('../src/ui/motion');
    const root = document.createElement('div');
    root.append(makeRow('j1', 0), makeRow('j2', 50), makeRow('j3', 100), makeRow('j4', 150));
    document.body.append(root);

    const before = remember(root);
    root.replaceChildren(makeRow('j1', 120), makeRow('j5', 0), makeRow('j6', 50), makeRow('j7', 100));
    settle(root, before);

    expect(calls).toEqual([]);
  });

  it('respects prefers-reduced-motion: remember returns null, nothing animates, and leave calls done immediately', async () => {
    stubMatchMedia(true);
    const { leave, remember, screenChanged, showScreen, slideMark } = await import('../src/ui/motion');
    const { drawRoute } = await import('../src/ui/route');

    const root = document.createElement('div');
    const panel = document.createElement('div');
    const navA = document.createElement('button');
    const navB = document.createElement('button');
    stubOffset(navA, 0, 0);
    stubOffset(navB, 120, 0);
    const notice = document.createElement('div');
    root.append(makeRow('a', 40), panel, navA, navB, notice);
    document.body.append(root);

    expect(remember(root)).toBeNull();

    screenChanged(0, 20);
    showScreen(panel);

    slideMark(navA);
    slideMark(navB);

    const done = vi.fn();
    leave(notice, done);
    expect(done).toHaveBeenCalledTimes(1);

    const firstPoints: Waypoint[] = [
      { label: 'Saved', state: 'done' },
      { label: 'Apply', state: 'now' },
    ];
    const nextPoints: Waypoint[] = [
      { label: 'Saved', state: 'done' },
      { label: 'Apply', state: 'done' },
    ];
    drawRoute(firstPoints, { label: 'Route', key: 'r1' });
    drawRoute(nextPoints, { label: 'Route', key: 'r1' });

    expect(calls).toEqual([]);
  });

  it('animates route line on ::before only when a stop transitions from now to done for the same key', async () => {
    const { drawRoute } = await import('../src/ui/route');
    const initial: Waypoint[] = [
      { label: 'Saved', state: 'done' },
      { label: 'Apply', state: 'now' },
    ];
    const donePoints: Waypoint[] = [
      { label: 'Saved', state: 'done' },
      { label: 'Apply', state: 'done' },
    ];

    drawRoute(initial, { label: 'Route', key: 'job-1' });
    expect(calls).toEqual([]);

    drawRoute(initial, { label: 'Route', key: 'job-1' });
    expect(calls).toEqual([]);

    const updated = drawRoute(donePoints, { label: 'Route', key: 'job-1' });
    const stop = updated.querySelectorAll('li')[1]!;
    const lineCall = calls.find(c => c.element === stop && (c.options as KeyframeAnimationOptions)?.pseudoElement === '::before');
    expect(lineCall).toBeDefined();
    expect(lineCall!.frames).toEqual([{ transform: 'scaleY(0)' }, { transform: 'none' }]);

    const countBeforeOtherKey = calls.length;
    drawRoute(donePoints, { label: 'Route', key: 'job-2' });
    expect(calls).toHaveLength(countBeforeOtherKey);
  });

  it('carries on screenChanged on a newly created element 100 ms later and stops after 300 ms', async () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { screenChanged, showScreen } = await import('../src/ui/motion');

    const first = document.createElement('div');
    const second = document.createElement('div');
    const third = document.createElement('div');

    screenChanged(16, 0);
    showScreen(first);
    expect(calls).toHaveLength(1);
    expect(runs[0]!.currentTime).toBe(0);

    now = 1100;
    showScreen(second);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.element).toBe(second);
    expect(runs[1]!.currentTime).toBe(100);

    now = 1300;
    showScreen(third);
    expect(calls).toHaveLength(2);
  });

  it('animates a [data-tally] number changing from 2 to 3 and leaves an unchanged tally alone', async () => {
    const { remember, settle } = await import('../src/ui/motion');
    const root = document.createElement('div');
    const makeTally = (name: string, value: string): HTMLSpanElement => {
      const span = document.createElement('span');
      span.dataset.tally = name;
      span.textContent = value;
      return span;
    };
    root.append(makeTally('sent', '2'), makeTally('replied', '5'));
    document.body.append(root);

    const before = remember(root);
    const sent = makeTally('sent', '3');
    const replied = makeTally('replied', '5');
    root.replaceChildren(sent, replied);
    settle(root, before);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.element).toBe(sent);
    expect(calls[0]!.frames).toEqual([
      { opacity: 0, transform: 'translateY(8px)' },
      { opacity: 1, transform: 'none' },
    ]);
  });

  it('adds is-striking to <s> for a new .is-out [data-mark] only', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { remember, settle } = await import('../src/ui/motion');
    const root = document.createElement('div');
    root.append(makeCrossed('old', 'Already').box);
    document.body.append(root);

    const before = remember(root);
    const oldItem = makeCrossed('old', 'Already');
    const newItem = makeCrossed('new', 'Fresh');
    root.replaceChildren(oldItem.box, newItem.box);
    settle(root, before);

    expect(newItem.strike.classList.contains('is-striking')).toBe(true);
    expect(oldItem.strike.classList.contains('is-striking')).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.element).toBe(newItem.strike);
    expect((calls[0]!.options as KeyframeAnimationOptions | undefined)?.pseudoElement).toBe('::after');
  });

  it('removes a closed toast immediately when Element.prototype.animate is absent', async () => {
    removeAnimate();
    const { createToaster } = await import('../src/ui/toast');
    const host = document.createElement('div');
    document.body.append(host);

    const toast = createToaster(host).show('info', 'Saved');
    expect(host.querySelector('.toast')).not.toBeNull();

    toast.close();
    expect(host.querySelector('.toast')).toBeNull();
  });

  it('animates nothing when a jr-body container and all its rows move down together by 60', async () => {
    const { remember, settle } = await import('../src/ui/motion');
    const root = document.createElement('div');
    root.append(makeList(40, [makeRow('a', 40), makeRow('b', 100), makeRow('c', 160)]));
    document.body.append(root);

    const before = remember(root);
    root.replaceChildren(makeList(100, [makeRow('a', 100), makeRow('b', 160), makeRow('c', 220)]));
    settle(root, before);

    expect(calls).toEqual([]);
  });

  it('animates only the row that moved up by 40 within a jr-body that shifted down by 60', async () => {
    const { remember, settle } = await import('../src/ui/motion');
    const root = document.createElement('div');
    root.append(makeList(40, [makeRow('a', 40), makeRow('b', 100), makeRow('c', 160)]));
    document.body.append(root);

    const before = remember(root);
    const moved = makeRow('b', 120);
    root.replaceChildren(makeList(100, [makeRow('a', 100), moved, makeRow('c', 220)]));
    settle(root, before);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.element).toBe(moved);
    expect(calls[0]!.frames).toEqual([{ transform: 'translateY(40px)' }, { transform: 'none' }]);
  });
});
