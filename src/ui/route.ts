/**
 * The route, drawn the same way in the dashboard and the side panel: a line of waypoints, solid where the person has
 * been, dotted ahead, with one orange mark for where they are now.
 */
import './route.css';
import { walkRoute } from './motion';
import type { Waypoint } from '../shared/journey';

const SPOKEN: Record<Waypoint['state'], string> = {
  done: 'Done: ',
  agreed: 'Done: ',
  now: 'Now: ',
  todo: '',
  skipped: 'Skipped: ',
};

const part = (tag: 'span' | 'i', className: string, text = ''): HTMLElement => {
  const n = document.createElement(tag);
  n.className = className;
  n.textContent = text;
  return n;
};

/** `key` names the job or list this route belongs to, so a step finished since the last draw can be shown. `onPick` makes every stop with a `target` a link to that part of the page. */
export function drawRoute(
  points: readonly Waypoint[],
  options: { label: string; key: string; across?: boolean; onPick?: (target: string) => void },
): HTMLOListElement {
  const list = document.createElement('ol');
  list.className = options.across ? 'route is-across' : 'route';
  list.setAttribute('aria-label', options.label);
  const stops: Parameters<typeof walkRoute>[1][number][] = [];
  for (const p of points) {
    const stop = document.createElement('li');
    stop.className = `route-stop is-${p.state}${p.state === 'agreed' ? ' is-done' : ''}`;
    if (p.state === 'now') stop.setAttribute('aria-current', 'step');
    const mark = part('i', 'route-mark');
    mark.setAttribute('aria-hidden', 'true');
    const label = part('span', 'route-label');
    if (SPOKEN[p.state]) label.append(part('span', 'sr-only', SPOKEN[p.state]));
    label.append(p.label);
    const { target } = p;
    const { onPick } = options;
    const words = document.createElement(target && onPick ? 'a' : 'div');
    if (target && onPick) {
      words.className = 'route-link';
      words.setAttribute('href', `#${target}`);
      words.addEventListener('click', e => {
        e.preventDefault(); // the hash belongs to the dashboard's router
        onPick(target);
      });
    }
    words.append(label);
    if (p.detail) words.append(part('span', 'route-detail', p.detail));
    stop.append(mark, words);
    list.append(stop);
    stops.push({ node: stop, mark, state: p.state });
  }
  walkRoute(options.key, stops, !!options.across);
  return list;
}
