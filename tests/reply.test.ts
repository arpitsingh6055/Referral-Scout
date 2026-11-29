import { expect, it } from 'vitest';
import { readThread } from '../src/content/reply';
import { contactForThread, type NetworkContact } from '../src/shared/network';
import { replyPrompt } from '../src/shared/referral';

/* An open conversation as it is on the live page (12 November 2026): the header links to an encoded member id,
   messages from the other person carry "--other", your own do not. */
const page = (messages: string) =>
  new DOMParser().parseFromString(
    `<main><div class="msg-thread">
      <a class="xyz msg-thread__link-to-profile" href="https://www.linkedin.com/in/ACoAAB-cdEfGh1234567890abcdefghijklmnopq"><h2 class="msg-entity-lockup__entity-title">Ananya Rao</h2></a>
      <ul class="msg-s-message-list-content">${messages}</ul>
      <form class="msg-form"><div class="msg-form__contenteditable" contenteditable="true" role="textbox"><p><br></p></div></form>
    </div></main>`,
    'text/html',
  );
const event = (text: string, other: boolean) =>
  `<li class="msg-s-message-list__event"><div class="msg-s-event-listitem${other ? ' msg-s-event-listitem--other' : ''}"><p class="msg-s-event-listitem__body">${text}</p></div></li>`;
const contact = (name: string, patch: Partial<NetworkContact> = {}): NetworkContact =>
  ({
    name,
    url: `https://www.linkedin.com/in/${name.toLowerCase().replace(/\W+/g, '-')}/`,
    headline: 'Product Manager at Razorpay',
    requestedAt: 0,
    messagedAt: 5,
    ...patch,
  }) as NetworkContact;

it('reads an open conversation: who it is with, LinkedIn’s id for them, and who said what in order', () => {
  const doc = page(event('Hi Ananya, I am applying for the PM Intern role.', false) + event('Sure, share your CV', true));
  expect(readThread(doc, '/messaging/thread/2-abc==/')).toEqual({
    id: 'ACoAAB-cdEfGh1234567890abcdefghijklmnopq',
    name: 'Ananya Rao',
    messages: [
      { mine: true, text: 'Hi Ananya, I am applying for the PM Intern role.' },
      { mine: false, text: 'Sure, share your CV' },
    ],
  });
  expect(readThread(doc, '/messaging/')).toBeNull(); // only when one conversation is open
});

it('recognises whose conversation it is: by LinkedIn’s id once learned, otherwise by a name only one asked person has', () => {
  const people = [
    contact('Ananya Rao'),
    contact('Sam Lee'),
    contact('Sam Lee', { url: 'https://www.linkedin.com/in/sam-lee-2/' }),
    contact('Never Asked', { messagedAt: 0 }),
  ];
  expect(contactForThread(people, 'ACoA1', 'Ananya Rao (She/Her)')?.name).toBe('Ananya Rao');
  expect(contactForThread(people, 'ACoA2', 'Sam Lee')).toBeUndefined(); // two people share the name
  expect(contactForThread(people, 'ACoA3', 'Never Asked')).toBeUndefined(); // not someone the extension contacted
  expect(contactForThread([contact('Sam Lee', { messagingId: 'ACoA2' }), ...people], 'ACoA2', 'Sam Lee')?.messagingId).toBe('ACoA2');
});

it('gives ChatGPT the conversation, the job and the rules for the reply', () => {
  const prompt = replyPrompt({
    me: 'Arpit Singh',
    about: 'MBA student',
    roles: ['Product Management internship'],
    person: { name: 'Ananya Rao', headline: 'Product Manager at Razorpay', companyName: 'Razorpay' },
    job: { title: 'PM Intern', company: 'Razorpay', url: 'https://www.linkedin.com/jobs/view/1/' },
    messages: [
      { mine: true, text: 'Hi Ananya' },
      { mine: false, text: 'Sure, share your CV' },
    ],
  });
  for (const part of [
    'Sure, share your CV',
    '"from":"Ananya Rao"',
    'https://www.linkedin.com/jobs/view/1/',
    'rather than inventing it',
    '{"reply": the message text}',
    'attaches it themselves',
    '15 to 45 words',
    'CV ON FIRST SUBSTANTIVE REPLY',
  ])
    expect(prompt).toContain(part);
});

it('reads attachment-only messages and timestamps, and suppresses repeat CV claims once shared', () => {
  const doc = page(
    event('Hi Heema', false) +
      `<li class="msg-s-message-list__event"><div class="msg-s-event-listitem"><div class="msg-s-event-listitem__attachment">Arpit_Singh_CV.pdf</div></div></li>` +
      event('Got it, thanks!', true),
  );
  const parsed = readThread(doc, '/messaging/thread/2-abc==/');
  expect(parsed?.messages).toEqual([
    { mine: true, text: 'Hi Heema' },
    { mine: true, text: '[Sent attachment: Arpit_Singh_CV.pdf]' },
    { mine: false, text: 'Got it, thanks!' },
  ]);

  const prompt = replyPrompt({
    me: 'Arpit Singh',
    about: 'MBA student',
    dossier: '{"summary":"PGDM Marketing & PM focus"}',
    roles: ['Product Management internship'],
    hasCv: true,
    person: {
      name: 'Heema Hingrajia',
      headline: 'CPaaS Growth Leader | Founder',
      companyName: 'Vaaniverse',
      category: 'founder',
      invitationNote: 'Hi Heema, exploring PM roles.',
    },
    messages: parsed!.messages,
  });
  expect(prompt).toContain('CV ALREADY SHARED');
  expect(prompt).toContain('PGDM Marketing & PM focus');
  expect(prompt).toContain('Hi Heema, exploring PM roles.');
  expect(prompt).toContain('"cvAlreadySharedInThread":true');
});

it('reads header headline and passes user direction & general-chat framing when not tracked', () => {
  const doc = new DOMParser().parseFromString(
    `<main><div class="msg-thread">
      <a class="xyz msg-thread__link-to-profile" href="https://www.linkedin.com/in/ACoAAB-xyz"><h2 class="msg-entity-lockup__entity-title">Vikram Mehta</h2><div class="msg-entity-lockup__entity-info">Founder at FinStack</div></a>
      <ul class="msg-s-message-list-content">${event('Hey Arpit, nice connecting!', true)}</ul>
      <form class="msg-form"><div class="msg-form__contenteditable" contenteditable="true" role="textbox"><p><br></p></div></form>
    </div></main>`,
    'text/html',
  );
  const parsed = readThread(doc, '/messaging/thread/2-xyz==/');
  expect(parsed?.headline).toBe('Founder at FinStack');

  const prompt = replyPrompt({
    me: 'Arpit Singh',
    about: 'MBA student',
    roles: ['Product Management internship'],
    isTrackedContact: false,
    userGoal: 'Coffee chat',
    userContext: 'Ask about fintech product internship for summer',
    includeCv: false,
    person: { name: 'Vikram Mehta', headline: parsed!.headline! },
    messages: parsed!.messages,
  });
  expect(prompt).toContain('USER DIRECTION');
  expect(prompt).toContain('Goal selected by user: Coffee chat');
  expect(prompt).toContain('Ask about fintech product internship for summer');
  expect(prompt).toContain('general LinkedIn conversation');
  expect(prompt).toContain('CV NOT REQUESTED HERE');
});
