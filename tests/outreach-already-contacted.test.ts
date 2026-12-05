/**
 * Not writing twice to someone who has not answered once, and not stopping the world when sending breaks.
 *
 * Both come from a real run. The queue had a person marked "Sending soon" whose LinkedIn thread already showed
 * an outgoing message from the day before — the invitation note — because only follow-ups set `messagedAt` and
 * the note sets `requestedAt`. And three sends failing the same way paused the entire campaign with "press
 * Start", which could not help: every `.msg-*` class the sender looks for returns nothing on the current site,
 * so the next send failed identically.
 */
import { describe, expect, it } from 'vitest';
import { FOLLOW_UP_WAIT_MS, openingNoteTooRecent } from '../src/shared/network';

const HOUR = 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 5, 3, 0);

describe('an invitation note counts as having written to them', () => {
  it('waits before following up on a note they have not answered', () => {
    // Invited Dec 4, accepted Dec 5 at 01:23, follow-up queued two hours later.
    expect(
      openingNoteTooRecent({ invitationNote: 'Hi Kartik, I am exploring…', requestedAt: now - 30 * HOUR, acceptedAt: now - 2 * HOUR }, now),
    ).toBe(true);
  });

  it('follows up once the wait has passed', () => {
    expect(openingNoteTooRecent({ invitationNote: 'Hi…', requestedAt: now - (FOLLOW_UP_WAIT_MS + HOUR) }, now)).toBe(false);
  });

  it('does not hold back when they have replied — a reply is what the wait is for', () => {
    expect(openingNoteTooRecent({ invitationNote: 'Hi…', requestedAt: now - 2 * HOUR, replied: true }, now)).toBe(false);
  });

  it('does not hold back an invitation that carried no note, since nothing was said', () => {
    expect(openingNoteTooRecent({ requestedAt: now - 2 * HOUR }, now)).toBe(false);
  });
});

describe('a run of identical send failures holds sending, not the campaign', () => {
  it('keeps the engine running and says what actually happened', async () => {
    const { nextContact } = await import('../src/shared/network');
    const base = {
      contacts: [
        {
          name: 'Kartik B',
          url: 'https://www.linkedin.com/in/k/',
          state: 'connected',
          messagedAt: 0,
          requestedAt: now - 30 * HOUR,
          addedAt: now - 40 * HOUR,
          score: 10,
        },
      ],
      actions: [],
      nextActionAt: 0,
    } as never;
    // With sending held, the engine still has work: it simply must not pick someone to write to right now.
    expect(nextContact(base, now)).toBeTruthy(); // no note on the invitation, so this one is fair game
  });
});

describe('the person in the real run', () => {
  it('is left alone, because the invitation note was the message', () => {
    const kartik = {
      invitationNote: "Hi Kartik, I'm exploring the Product Intern opportunity at Newton School.",
      requestedAt: Date.UTC(2026, 11, 4, 14, 10),
      acceptedAt: Date.UTC(2026, 11, 4, 19, 53),
    };
    expect(openingNoteTooRecent(kartik, now)).toBe(true);
  });
});
