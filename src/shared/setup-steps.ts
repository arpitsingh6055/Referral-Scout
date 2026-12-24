/**
 * Setting up, as one list. The dashboard's setup page, the side panel's first screen and the progress bars used to
 * keep their own steps, and said "Stage 1 of 6", "2/3 required steps" and "4 steps" about the same person.
 */
import type { Waypoint } from './journey';

export interface SetupProgress {
  privacy: boolean;
  linkedin: boolean;
  cv: boolean;
  /** The CV was read and what it said waits for the person to confirm. */
  cvToCheck?: boolean;
  sites: number;
  goal: boolean;
}

export function setupRoute(p: SetupProgress): Waypoint[] {
  const steps = [
    { label: 'Privacy and permissions', detail: 'Required', done: p.privacy, required: true, target: 'setup-consent' },
    { label: 'Connect LinkedIn', detail: 'Required', done: p.linkedin, required: true, target: 'setup-linkedin' },
    {
      label: 'Add your CV',
      detail: p.cvToCheck ? 'Details to check' : p.cv ? 'Added' : 'Optional',
      done: p.cv,
      required: false,
      target: 'setup-cv',
    },
    {
      label: 'More job sites',
      detail: p.sites ? `${p.sites} signed in` : 'Optional',
      done: p.sites > 0,
      required: false,
      target: 'setup-sites',
    },
    { label: 'Set your search goal', detail: 'Required', done: p.goal, required: true, target: 'setup-goal' },
  ];
  const now = steps.findIndex(s => s.required && !s.done);
  return steps.map(({ label, detail, done, required, target }, i) => ({
    label,
    detail: done && required ? 'Done' : detail,
    state: done ? 'done' : i === now ? 'now' : 'todo',
    target,
  }));
}

/** How many of the three required steps are still open. */
export const setupLeft = (p: Pick<SetupProgress, 'privacy' | 'linkedin' | 'goal'>): number =>
  [p.privacy, p.linkedin, p.goal].filter(done => !done).length;
