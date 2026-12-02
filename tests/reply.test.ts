import { expect, it } from 'vitest';
import { readThread } from '../src/content/reply';
import { contactForThread, threadMessage, type NetworkContact } from '../src/shared/network';
import { replyPrompt, fallbackReply } from '../src/shared/referral';
import { analyzeThreadState, REPLY_INTENTS } from '../src/shared/reply-copilot';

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
    '[Them]: Sure, share your CV',
    '[Me]: Hi Ananya',
    'https://www.linkedin.com/jobs/view/1/',
    'NEVER invent or extrapolate:',
    '{"reply": "the message"}',
    'RACE DECISION CONTEXT',
    '8,000-character message cap',
    'Ananya wrote last and is waiting on a reply',
    'VOICE CALIBRATION EXAMPLES',
    'BAD (never like this)',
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
  expect(prompt).toContain('The CV is already in this thread');
  expect(prompt).toContain('PGDM Marketing & PM focus');
  expect(prompt).toContain('Hi Heema, exploring PM roles.');
  expect(prompt).not.toMatch(/CV attached/);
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
    userGoal: 'Ask Who to Contact',
    userContext: 'Ask who handles fintech product internships',
    includeCv: false,
    tweak: 'shorter',
    person: { name: 'Vikram Mehta', headline: parsed!.headline! },
    messages: parsed!.messages,
  });
  // The chosen intent becomes the message's objective; the person's own note is passed through verbatim.
  expect(prompt).toContain('Objective guidance: Ask concisely who handles hiring');
  expect(prompt).toContain('Ask who handles fintech product internships');
  // A user-chosen intent overrides the "normal chat, don't push a referral" framing.
  expect(prompt).not.toContain('regular LinkedIn chat rather than a tracked referral outreach');
  expect(prompt).toContain('CV rule: Do not mention or offer a CV.');
  expect(prompt).toContain('Keep it crisp and tight: one to two direct sentences.');
});

it('filters realistic intents dynamically and enforces the "You replied last" guard', () => {
  expect(REPLY_INTENTS).not.toContain('Coffee chat');
  expect(REPLY_INTENTS).not.toContain('Share CV');

  // 1) [Me] sent the last message today -> wait warning triggers, Gentle Follow-up stays hidden.
  const recentMine = analyzeThreadState(
    [
      { mine: false, text: "I'm good, too", at: 'TODAY 10:02 PM' },
      { mine: true, text: 'Checking for PM internship at Vaaniverse. Shared my CV above.', at: 'TODAY 10:12 PM' },
    ],
    { hasMatchedJob: false, now: new Date(2026, 10, 29, 22, 30) },
  );
  expect(recentMine.lastSender).toBe('me');
  expect(recentMine.cvSharedInChat).toBe(true);
  expect(recentMine.waitWarning).toBe('You replied last • Wait 2–3 days before following up');
  expect(recentMine.visibleIntents).not.toContain('Gentle Follow-up');

  // 2) [Me] sent the last message 4 days ago -> waitWarning clears and Gentle Follow-up activates.
  const staleMine = analyzeThreadState([{ mine: true, text: 'Hi Ananya, following up on PM Intern.', at: 'Nov 25 10:00 AM' }], {
    hasMatchedJob: true,
    now: new Date(2026, 10, 29, 22, 30),
  });
  expect(staleMine.waitWarning).toBeNull();
  expect(staleMine.visibleIntents).toContain('Gentle Follow-up');
  expect(staleMine.recommendedIntent).toBe('Gentle Follow-up');

  // 3) [Them] asked for job link/ID when a matched job exists -> recommends Share Job Link / ID.
  const askedRole = analyzeThreadState(
    [
      { mine: true, text: 'Hi, exploring PM roles at Razorpay.' },
      { mine: false, text: 'Sure, share the job link or ID and your CV.' },
    ],
    { hasMatchedJob: true },
  );
  expect(askedRole.didTheyAskForJobOrCv).toBe(true);
  expect(askedRole.visibleIntents).toContain('Share Job Link / ID');
  expect(askedRole.recommendedIntent).toBe('Share Job Link / ID');

  // 4) Fallback templates stay concise and respect cvSharedInChat.
  const linkMsg = fallbackReply({
    firstName: 'Ananya',
    company: 'Razorpay',
    intent: 'Share Job Link / ID',
    job: { title: 'PM Intern', company: 'Razorpay', url: 'https://www.linkedin.com/jobs/view/123456/', id: '123456' },
    cvSharedInChat: false,
    includeCv: true,
  });
  expect(linkMsg).toContain('123456');
  // The CV line appears only because "Include CV" is ticked, which also prompts the person to attach it.
  expect(linkMsg).toContain('CV attached');

  const noRepeatCv = fallbackReply({
    firstName: 'Heema',
    company: 'Vaaniverse',
    intent: 'Ask Who to Contact',
    cvSharedInChat: true,
    includeCv: true,
  });
  expect(noRepeatCv).not.toMatch(/\bCV\b/);
});

function makeEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) node.append(c);
  return node;
}

it('reads a "New message" overlay opened from a connected profile without prior thread history', () => {
  const headline = 'Personal Finance | Product, Program | Zeta, PayPal, Unilever, Infosys | PMP, SAFE, CSM';
  const overlay = makeEl('div', { role: 'dialog', 'aria-label': 'Messaging' }, [
    makeEl('div', { class: 'msg-overlay-bubble-header' }, [makeEl('h2', { class: 'msg-overlay-bubble-header__title' }, ['New message'])]),
    makeEl('div', { class: 'x-pills' }, [
      makeEl('div', { class: 'x-pill' }, [
        makeEl('span', {}, ['Jim Kim']),
        makeEl('button', { type: 'button', 'aria-label': 'Remove Jim Kim' }, ['×']),
      ]),
    ]),
    makeEl('div', { class: 'x-empty-card' }, [
      makeEl('img', { alt: 'Jim Kim' }),
      makeEl('p', {}, ['Jim Kim · 1st']),
      makeEl('p', {}, [headline]),
    ]),
    makeEl('div', { role: 'textbox', contenteditable: 'true', 'aria-label': 'Write a message…' }),
  ]);

  const onProfile = readThread(overlay, '/in/jimkim1983/', true);
  expect(onProfile).toEqual({
    id: '',
    url: 'https://www.linkedin.com/in/jimkim1983/',
    name: 'Jim Kim',
    headline,
    messages: [],
  });
  expect(threadMessage.safeParse({ kind: 'network.thread', action: 'sync', ...onProfile! }).success).toBe(true);

  // Also works when opened from /feed/ (no /in/ path and no /in/ anchor in the bubble yet).
  const onFeed = readThread(overlay, '/feed/', true);
  expect(onFeed).toEqual({ id: '', name: 'Jim Kim', headline, messages: [] });
  expect(threadMessage.safeParse({ kind: 'network.thread', action: 'sync', ...onFeed! }).success).toBe(true);
});

it('prefers empty-card encoded member links and avoids bleeding another profile URL into a New message bubble', () => {
  document.body.replaceChildren(makeEl('main', {}, [makeEl('h1', {}, ['Alice Wonder'])]));
  try {
    const linklessOverlay = makeEl('div', { class: 'msg-overlay-conversation-bubble' }, [
      makeEl('header', {}, [makeEl('h2', {}, ['New message'])]),
      makeEl('div', { class: 'artdeco-pill' }, [
        makeEl('span', { class: 'artdeco-pill__text' }, ['Jim Kim']),
        makeEl('button', { type: 'button', 'aria-label': 'Remove Jim Kim' }, ['Remove Jim Kim']),
      ]),
      makeEl('div', { class: 'msg-form__contenteditable', contenteditable: 'true' }),
    ]);
    // Browsing Alice's profile while drafting to Jim Kim must not attach Alice's profile URL.
    expect(readThread(linklessOverlay, '/in/alice/', true)).toEqual({
      id: '',
      name: 'Jim Kim',
      messages: [],
    });

    const cardWithLink = makeEl('div', { class: 'msg-overlay-conversation-bubble' }, [
      makeEl('div', { class: 'msg-overlay-bubble-header' }, [makeEl('h2', { class: 'msg-overlay-bubble-header__title' }, ['New message'])]),
      makeEl('div', { class: 'x-card' }, [
        makeEl('a', { href: '/in/ACoAAxyz12345/' }, ['Jim Kim · 1st']),
        makeEl('div', { class: 'artdeco-entity-lockup__subtitle' }, ['Product Lead at Zeta']),
      ]),
      makeEl('div', { class: 'msg-form__contenteditable', contenteditable: 'true' }),
    ]);
    expect(readThread(cardWithLink, '/mynetwork/invite-connect/connections/', true)).toEqual({
      id: 'ACoAAxyz12345',
      name: 'Jim Kim',
      headline: 'Product Lead at Zeta',
      messages: [],
    });
  } finally {
    document.body.replaceChildren();
  }
});

it('handles /messaging/thread/new/ compose without leaking sidebar threads and rejects blank New message overlays', () => {
  const fullCompose = makeEl('div', {}, [
    makeEl('aside', { class: 'msg-conversations-container' }, [
      makeEl('a', { class: 'msg-thread__link-to-profile', href: '/in/ACoAAsidebar999/' }, ['Sidebar Person']),
    ]),
    makeEl('div', { class: 'msg-convo-wrapper' }, [
      makeEl('header', {}, [makeEl('h2', {}, ['New message'])]),
      makeEl('div', { class: 'artdeco-pill' }, [makeEl('span', {}, ['Jim Kim'])]),
      makeEl('div', { class: 'msg-entity-lockup__subtitle' }, ['Personal Finance | Product']),
      makeEl('div', { class: 'msg-form__contenteditable', contenteditable: 'true' }),
    ]),
  ]);
  expect(readThread(fullCompose, '/messaging/thread/new/?recipient=ACoAArec123')).toEqual({
    id: 'ACoAArec123',
    name: 'Jim Kim',
    headline: 'Personal Finance | Product',
    messages: [],
  });

  const blankOverlay = makeEl('div', { class: 'msg-overlay-conversation-bubble' }, [
    makeEl('div', { class: 'msg-overlay-bubble-header' }, [makeEl('h2', { class: 'msg-overlay-bubble-header__title' }, ['New message'])]),
    makeEl('p', {}, ['Type a name or multiple names']),
    makeEl('div', { class: 'msg-form__contenteditable', contenteditable: 'true' }),
  ]);
  expect(readThread(blankOverlay, '/in/jimkim1983/', true)).toBeNull();
});

it('handles split name/degree nodes, icon-only pill buttons, plaintext-only editors, nested shadow roots, and profileUrn params', () => {
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.append(
    makeEl('div', {}, [
      makeEl('header', {}, [makeEl('h2', {}, ['New message'])]),
      makeEl('div', {}, [makeEl('span', {}, ['Jim Kim']), makeEl('button', { type: 'button' }, ['×'])]),
      makeEl('div', {}, [makeEl('span', {}, ['Jim Kim']), makeEl('span', {}, ['· 1st']), makeEl('p', {}, ['VP Product at Zeta'])]),
      makeEl('div', { contenteditable: 'plaintext-only', 'aria-label': 'Write a message…' }),
    ]),
  );

  expect(readThread(host, '/messaging/compose/?profileUrn=urn%3Ali%3Afsd_profile%3AACoAAAuC999&interop=msgOverlay', true)).toEqual({
    id: 'ACoAAAuC999',
    name: 'Jim Kim',
    headline: 'VP Product at Zeta',
    messages: [],
  });
});

/*
 * Regression for the "New message" compose window, captured from the live DOM on 30 November 2026.
 *
 * LinkedIn mounts the whole messaging overlay inside `<aside class="msg-overlay-container">`. EXCLUDED_SCOPE
 * lists `aside` to skip the profile page's right-hand sidebar, and that one word discarded every recipient
 * candidate inside a compose window, so no name could be read and the copilot never appeared. The markup below
 * is the real structure: generic "New message" header, recipient pill, entity lockup, empty composer, no history.
 */
it('reads the recipient from a New message compose window mounted inside LinkedIn’s overlay aside', () => {
  const doc = new DOMParser().parseFromString(
    `<body><main>profile page</main>
     <aside class="msg-overlay-container msg-overlay-container-reflow">
       <div class="msg-convo-wrapper msg-overlay-conversation-bubble msg-overlay-conversation-bubble--default-inactive" role="dialog" aria-label="Messaging">
         <header class="msg-overlay-bubble-header"><h2 class="msg-overlay-bubble-header__title">New message</h2></header>
         <div class="msg-connections-typeahead__recipient-pill artdeco-pill"><span>Jim Kim</span></div>
         <a href="https://www.linkedin.com/in/jimkim1983/"><img alt="Jim Kim Profile"/><span>Jim Kim</span></a>
         <div class="msg-entity-lockup__entity-info">Personal Finance | Product, Program | Zeta, PayPal</div>
         <form class="msg-form"><div class="msg-form__contenteditable" contenteditable="true" role="textbox" aria-label="Write a message…"></div></form>
       </div>
     </aside></body>`,
    'text/html',
  );
  const thread = readThread(doc, '/in/jimkim1983/', true);
  expect(thread).not.toBeNull();
  expect(thread!.name).toBe('Jim Kim');
  expect(thread!.messages).toEqual([]);
});

it('still ignores candidates that sit inside a genuinely excluded scope', () => {
  const doc = new DOMParser().parseFromString(
    `<body><aside class="msg-overlay-container">
       <div class="msg-overlay-list-bubble" role="dialog"><a href="https://www.linkedin.com/in/someone-else/">Someone Else</a></div>
     </aside></body>`,
    'text/html',
  );
  // The conversations-list bubble is the excluded node itself, so nothing in it may stand in for a recipient.
  expect(readThread(doc, '/feed/', true)).toBeNull();
});

/*
 * LinkedIn puts a presence indicator ("Status is offline") in its own link next to the recipient. Admitting the
 * overlay into recipient scope also admitted that node, and it surfaced as the card's subtitle:
 * "Status is offline HR Generalist | Recruitment…". It is noise at any position, not just as a suffix.
 */
it('keeps LinkedIn’s presence indicator out of the recipient name and the headline', () => {
  const doc = new DOMParser().parseFromString(
    `<body><aside class="msg-overlay-container">
       <div class="msg-convo-wrapper msg-overlay-conversation-bubble" role="dialog" aria-label="Messaging">
         <header class="msg-overlay-bubble-header"><h2 class="msg-overlay-bubble-header__title">New message</h2></header>
         <a href="https://www.linkedin.com/in/prerona/"><span>Status is offline</span></a>
         <a href="https://www.linkedin.com/in/prerona/"><span>Prerona Dutta</span></a>
         <div class="msg-entity-lockup__entity-info">Status is offline HR Generalist | Recruitment, Operations</div>
         <form class="msg-form"><div class="msg-form__contenteditable" contenteditable="true" role="textbox" aria-label="Write a message…"></div></form>
       </div>
     </aside></body>`,
    'text/html',
  );
  const thread = readThread(doc, '/in/prerona/', true);
  expect(thread).not.toBeNull();
  expect(thread!.name).toBe('Prerona Dutta');
  expect(thread!.headline ?? '').not.toMatch(/status is/i);
  expect(thread!.headline ?? '').toContain('HR Generalist');
});

/*
 * A first message and a mid-thread reply are different shapes. Treating them as one budget is what made drafts
 * read long: every reply carried room for courtesies it did not need, and the opener had no instruction to
 * actually introduce the sender.
 */
it('asks for a greeting and a one-line intro on a first message, and neither on a reply', () => {
  const base = {
    me: 'Arpit Singh',
    about: 'MBA student at IMT',
    roles: ['Product Management internship'],
    person: { name: 'Prerona Dutta', headline: 'HR Generalist at Venxr' },
  };
  const opener = replyPrompt({ ...base, headline: "PGDM '28 @ IMT Ghaziabad | Ex-Accenture", messages: [] });
  expect(opener).toMatch(/FIRST message/);
  expect(opener).toMatch(/"Hi Prerona,"/);
  expect(opener).toMatch(/position who Arpit Singh is concisely/);
  expect(opener).toMatch(/2 to 4 crisp sentences without autobiography or rigid word-count padding/);
  // The headline reaches the model already turned into words, never as the raw "@ ... |" list.
  expect(opener).toContain(`INTRO (speakable headline summary): "PGDM '28 at IMT Ghaziabad, ex-Accenture"`);

  const reply = replyPrompt({ ...base, messages: [{ mine: false, text: 'Sure, send me the role.' }] });
  expect(reply).toMatch(/without filler greetings or re-introducing yourself from scratch/);
  expect(reply).toMatch(/8,000-character message cap/);
  expect(reply).not.toMatch(/10 to 35 words|30 to 55 words/);
});

it('bans filler and email sign-offs in every draft', () => {
  const p = replyPrompt({
    me: 'Arpit Singh',
    about: 'MBA student',
    roles: ['Product Management internship'],
    person: { name: 'Prerona Dutta', headline: 'HR Generalist' },
    messages: [{ mine: false, text: 'Hello' }],
  });
  expect(p).toMatch(/Looking forward to hearing from you/);
  expect(p).toMatch(/Thanks in advance/);
  expect(p).toMatch(/a LinkedIn message just stops/);
});
