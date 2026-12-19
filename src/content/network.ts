import { chatDayAge, networkPageCommand, profileUrl, type NetworkPageCommand } from '../shared/network';
import {
  ownProfileEditLink,
  readNetworkProfile,
  networkPeople,
  profileHeader,
  topCardFacts,
  textOf,
  recentConnections,
  connectionIds,
  inboxRows,
  type InboxRow,
  CLOSED_JOB_RE,
  jobRows,
  paneShowsJob,
  jobDescription,
  searchLimitReached,
  jobCardClickTarget,
} from '../parsers/network';
import { pageItem } from './page-item';
import { visible, wait, sleep, guard, insert, readEditor, sameText, canon, queryAll, send } from './dom';

/*
 * Actions on LinkedIn pages. Controls are found by their visible label or aria-label,
 * never by class name, because LinkedIn's class names are generated and change.
 * Anything that sends (an invitation or a message) asks the background for
 * authorization immediately before the click, and verifies the result afterwards.
 */
let controller = new AbortController();
const claimed = new Set<string>();
const label = (e: HTMLElement) => (e.getAttribute('aria-label') || e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
const CONTROL = 'button, a, [role="button"], [role="menuitem"]';
function control(root: ParentNode, pattern: RegExp): HTMLElement | undefined {
  return [...root.querySelectorAll<HTMLElement>(CONTROL)].find(e => visible(e) && pattern.test(label(e)));
}
const CONNECT = /^connect$|^invite .+ to connect$/i,
  PENDING = /^pending\b/i,
  FOLLOW = /^follow\b/i,
  FOLLOWING = /^following\b|^unfollow\b/i,
  MORE = /^more$|^more actions$/i;

/** The background opens linkedin.com/in/me/, which LinkedIn redirects to the signed-in person's own profile. */
async function identity(signal: AbortSignal): Promise<string> {
  return wait(
    () => {
      const url = profileUrl(location.href);
      return url && !url.endsWith('/in/me/') && ownProfileEditLink(document, url, visible) ? url : null;
    },
    signal,
    15000,
  ).catch(error => {
    if (signal.aborted) throw error;
    throw new Error('Could not confirm your own LinkedIn profile. Make sure you are signed in to LinkedIn, then try again.');
  });
}
function topCard(expected: string): HTMLElement {
  if (profileUrl(location.href) !== expected) throw new Error('The open profile changed. Outreach has been paused.');
  const top = profileHeader(document);
  if (!top) throw new Error('The profile header is not available yet.');
  return top;
}
export function relationship(top: ParentNode): 'connected' | 'pending' | 'not-connected' | 'follow-only' | 'unknown' {
  // A visible Pending or Connect control is the strongest evidence; the degree line only decides when neither is shown.
  if (control(top, PENDING)) return 'pending';
  if (control(top, CONNECT)) return 'not-connected';
  return topCardFacts(top, visible).degree === 1 ? 'connected' : 'unknown';
}
const openMenus = () => queryAll('[role="menu"]').filter(visible);
const menuItems = (menu: HTMLElement) => [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter(e => visible(e) && label(e));
/**
 * Some profiles show Follow first and keep Connect under More. Opens that menu and returns it once its items have
 * painted. The menu taken is the one this More button opened (named by aria-controls, or new since the click), never
 * another menu that happened to be open. `menu` stays undefined when it did not open or showed no items, which says
 * nothing about Connect: the caller must not read that as "follow only".
 */
async function moreMenu(top: HTMLElement, signal: AbortSignal): Promise<{ menu: HTMLElement | undefined; close: () => void }> {
  const more = control(top, MORE);
  if (!more) return { menu: undefined, close: () => undefined };
  const before = new Set(openMenus());
  more.click();
  const mine = (): HTMLElement | undefined => {
    const id = more.getAttribute('aria-controls');
    const named = id ? document.getElementById(id) : null;
    if (named && visible(named))
      return named.matches('[role="menu"]') ? named : (named.querySelector<HTMLElement>('[role="menu"]') ?? named);
    return openMenus().find(m => !before.has(m));
  };
  // Items paint a moment after the menu itself; a menu in a background window can take several seconds.
  const menu = await wait(() => (mine() && menuItems(mine()!).length ? mine() : null), signal, 6000).catch(() => undefined);
  return {
    menu: menu ?? undefined,
    close: () => {
      if (mine()) more.click();
    },
  };
}
async function inspectRelationship(url: string, signal: AbortSignal): Promise<ReturnType<typeof relationship>> {
  // The profile action bar (Connect / Follow / Message) renders a moment AFTER the page reports complete, so judging
  // too early wrongly reads "unknown". Wait for a decisive control (or a 1st-degree badge) before deciding.
  await wait(
    () => {
      const t = topCard(url);
      return control(t, CONNECT) || control(t, PENDING) || control(t, FOLLOW) || topCardFacts(t, visible).degree === 1 ? true : null;
    },
    signal,
    8000,
  ).catch(() => undefined);
  // Follow often paints before Connect (both sit in the header on most profiles). Seeing Follow alone is not yet an
  // answer: give Connect or Pending a few more seconds to appear before looking anywhere else.
  const decided = (t: HTMLElement) => !!(control(t, CONNECT) || control(t, PENDING) || topCardFacts(t, visible).degree === 1);
  if (!decided(topCard(url))) await wait(() => (decided(topCard(url)) ? true : null), signal, 3500).catch(() => undefined);
  const top = topCard(url),
    state = relationship(top);
  if (state !== 'unknown') return state;
  const { menu, close } = await moreMenu(top, signal);
  // The menu's items can paint a moment after the menu opens, so wait for a decisive one before concluding. Without
  // this, a profile whose Connect sits under More was wrongly read as “follow-only” (a stray “Follow <name>” control
  // in the top card matched), even though Connect was right there in the menu.
  let inMenu: 'pending' | 'not-connected' | null = null;
  if (menu) {
    await wait(() => (control(menu, PENDING) || control(menu, CONNECT) ? true : null), signal, 3000).catch(() => undefined);
    inMenu = control(menu, PENDING) ? 'pending' : control(menu, CONNECT) ? 'not-connected' : null;
  }
  close();
  if (inMenu) return inMenu;
  // One last look at the header: Connect may have finished painting while the menu was open.
  const late = relationship(topCard(url));
  if (late !== 'unknown') return late;
  // Follow-only is concluded only from evidence: the More menu opened, painted its items, and none of them is Connect
  // or Pending. A menu that did not open (a slow or background tab) proves nothing, so that reads as unknown and is
  // checked again, instead of telling the person LinkedIn forbids connecting (seen on 23 Nov 2026: Connect was under
  // More all along, and the person sent the invitation by hand).
  if (menu && (control(top, FOLLOW) || control(top, FOLLOWING))) return 'follow-only';
  return 'unknown';
}
/** Follows a profile LinkedIn will not let you connect with. User-initiated, so no send-authorization handshake. */
async function follow(cmd: NetworkPageCommand, signal: AbortSignal): Promise<unknown> {
  const top = topCard(cmd.url);
  if (control(top, FOLLOWING)) return { state: 'following' }; // already following
  let btn = control(top, FOLLOW);
  if (!btn) {
    const { menu } = await moreMenu(top, signal);
    btn = menu ? await wait(() => control(menu, FOLLOW) ?? null, signal, 3000).catch(() => undefined) : undefined;
  }
  if (!btn) throw new Error('Follow is unavailable on this profile.');
  btn.click();
  await wait(() => (control(topCard(cmd.url), FOLLOWING) || !control(topCard(cmd.url), FOLLOW) ? true : null), signal, 6000).catch(() => {
    throw new Error('LinkedIn did not confirm the follow.');
  });
  return { state: 'following' };
}
async function authorize(cmd: NetworkPageCommand, claim: boolean, signal: AbortSignal): Promise<void> {
  guard(signal);
  // On a profile this re-asserts that the open profile is still the intended recipient. On LinkedIn's full-page
  // composer there is no top card; the recipient was confirmed there by openComposeFor, from LinkedIn's own
  // compose profile link, before anything was typed.
  if (!location.pathname.startsWith('/messaging/')) topCard(cmd.url);
  const reply: unknown = await send({ kind: 'network.authorize', id: cmd.intentId, claim });
  guard(signal);
  if (!reply || typeof reply !== 'object' || !('allowed' in reply) || reply.allowed !== true)
    throw new Error('Outreach is paused or this action is no longer authorized.');
}
const invitationDialog = () =>
  queryAll('[role="dialog"], dialog')
    .filter(visible)
    .find(e => /add a note|invitation|how do you know|send without a note|personalized/i.test(e.innerText)) ?? null;
async function openInvitationDialog(url: string, signal: AbortSignal): Promise<HTMLElement | null> {
  const existing = invitationDialog();
  if (existing) return existing;
  const top = topCard(url);
  let connect = control(top, CONNECT);
  if (!connect) {
    const { menu } = await moreMenu(top, signal);
    connect = menu ? await wait(() => control(menu, CONNECT) ?? null, signal, 3000).catch(() => undefined) : undefined;
  }
  if (!connect) throw new Error('Connect is unavailable on this recipient profile.');
  connect.click();
  // Either the note dialog opens, or (rarely) LinkedIn sends at once and the button turns to Pending.
  const outcome = await wait(
    () => invitationDialog() ?? (relationship(topCard(url)) === 'pending' ? ('sent' as const) : null),
    signal,
    8000,
  );
  return outcome === 'sent' ? null : outcome;
}
/** Closes whatever invitation dialog is open (Cancel, Dismiss or the X), without sending anything. */
async function dismissInvitation(signal: AbortSignal): Promise<void> {
  for (let i = 0; i < 3 && invitationDialog(); i++) {
    const dialog = invitationDialog()!;
    const close = control(dialog, /^(cancel|dismiss|close|got it|no thanks|not now)$/i);
    if (close) close.click();
    else dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    await sleep(600, signal);
  }
  if (invitationDialog()) throw new Error('LinkedIn’s invitation dialog could not be closed. No invitation was sent.');
}
const noteEditor = (): HTMLElement | undefined => {
  const dialog = invitationDialog();
  return dialog
    ? [...dialog.querySelectorAll<HTMLElement>('textarea, [contenteditable="true"], [role="textbox"]')].find(visible)
    : undefined;
};
/*
 * The live dialog has two steps (seen November 2026):
 *   1. "Add a note to your invitation?"  with  [Add a note]  [Send without a note]
 *   2. "Add a note to your invitation"   with a 200-character box and  [Cancel]  [Send]
 * Step 2 replaces step 1 with a NEW dialog element, so the dialog is looked up again at every step.
 * Free accounts get only a few notes a month; once they run out, step 2 shows an upgrade offer instead of a box.
 */
async function connect(cmd: NetworkPageCommand, signal: AbortSignal): Promise<unknown> {
  const existing = relationship(topCard(cmd.url));
  if (existing === 'pending' || existing === 'connected') return { state: existing };
  // Opening the dialog is not proof that an invitation was sent.
  await authorize(cmd, true, signal);
  if (!(await openInvitationDialog(cmd.url, signal))) {
    if (cmd.noteMode === 'require')
      throw new Error('LinkedIn submitted a request without exposing a note dialog. Verify the exact invitation manually.');
    return { state: 'pending', noteSent: false };
  }
  if (invitationDialog()?.querySelector('input[type="email"]'))
    throw new Error('LinkedIn requires a recipient email; no invitation was submitted.');
  let noteSent = false;
  if (cmd.noteMode !== 'none') {
    if (!cmd.body.trim()) throw new Error('The personalized invitation note is empty. No invitation was sent.');
    let editor = noteEditor();
    if (!editor) {
      const add = control(invitationDialog()!, /^add a note$|^personalize invitation$/i);
      if (add) {
        add.click();
        editor = await wait(noteEditor, signal, 4000).catch(() => undefined);
      }
    }
    if (editor) {
      const max =
        editor instanceof HTMLTextAreaElement
          ? editor.maxLength
          : Number(editor.getAttribute('maxlength') || editor.getAttribute('aria-valuemax'));
      if (max > 0 && cmd.body.length > max)
        throw new Error(`The current LinkedIn dialog permits ${max} characters; draft is ${cmd.body.length}. No invitation was sent.`);
      if (readEditor(editor).trim())
        throw new Error('The note field already contains a draft. It was not overwritten. No invitation was sent.');
      insert(editor, cmd.body);
      await sleep(400, signal);
      if (!sameText(readEditor(noteEditor() ?? editor), cmd.body))
        throw new Error('The note was not fully reflected in LinkedIn. No invitation was sent.');
      noteSent = true;
    } else {
      // No box to write in: this account is out of notes for the month (or LinkedIn showed an upgrade offer).
      if (cmd.noteMode === 'require') {
        await dismissInvitation(signal).catch(() => undefined);
        throw new Error(
          'HALT: LinkedIn is not offering a note field (free accounts get only a few notes a month). No invitation was sent. Switch notes to “when available” to keep going without them.',
        );
      }
      await dismissInvitation(signal);
      if (!(await openInvitationDialog(cmd.url, signal))) return { state: 'pending', noteSent: false };
    }
  }
  // With a note typed, only the plain Send button is acceptable; "Send without a note" would throw the note away.
  const wanted = noteSent ? /^send$|^send invitation$/i : /^send without a note$|^send$|^send invitation$/i;
  const send = await wait(
    () => {
      const dialog = invitationDialog();
      if (!dialog) return null;
      const button = control(dialog, wanted);
      return button && !button.hasAttribute('disabled') && button.getAttribute('aria-disabled') !== 'true' ? button : null;
    },
    signal,
    8000,
  ).catch(error => {
    if (signal.aborted) throw error;
    throw new Error('LinkedIn’s Send button did not become available. No invitation was sent.');
  });
  if (profileUrl(location.href) !== cmd.url) throw new Error('The recipient changed before sending. No invitation was sent.');
  await authorize(cmd, false, signal);
  send.click();
  // Proof of sending: the button turns to Pending, or LinkedIn shows its "Invitation sent to NAME" notice
  // (the only sign when Connect lived under More, where the top card keeps showing Follow).
  const firstName = topCardFacts(topCard(cmd.url), visible).name.split(/\s+/)[0] ?? '';
  const notice = new RegExp(`invitation sent to\\s+${firstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
  await wait(
    () => relationship(topCard(cmd.url)) === 'pending' || (firstName.length > 1 && notice.test(document.body.innerText)),
    signal,
    12000,
  ).catch(() => {
    throw new Error('LinkedIn did not confirm Pending after Send. The invitation may have been submitted.');
  });
  return { state: 'pending', noteSent };
}
const chatWindows = (): HTMLElement[] =>
  queryAll('[role="dialog"][aria-label="Messaging"], .msg-overlay-conversation-bubble').filter(visible);
const plain = (name: string): string =>
  name
    .replace(/\([^)]*\)/g, ' ')
    .split(',')[0]!
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
/**
 * The chat window for exactly this recipient. It lives in LinkedIn's messaging shadow root. The recipient's name is
 * matched wherever LinkedIn writes it inside the window: the conversation header for a thread with history, and — for a
 * brand-new "New message" compose overlay, whose header only ever says "New message" — the recipient pill, the avatar's
 * alt text, and the profile link's aria-label (all confirmed live, November 2026). A profile-address link is used too.
 * Matching only the header (and a link that a fresh compose overlay may not have rendered yet, or that carries an
 * encoded id) is why a first message to a connection was sometimes wrongly reported as "window did not open".
 */
const namesIn = (e: ParentNode): string[] => [
  ...[
    ...e.querySelectorAll<HTMLElement>(
      '.msg-overlay-bubble-header__title, .msg-entity-lockup__entity-title, header h2, .artdeco-pill, [class*="typeahead"] [class*="pill"]',
    ),
  ].map(textOf),
  ...[...e.querySelectorAll<HTMLImageElement>('img[alt]')].map(i => i.alt.replace(/[’']s?\s*profile(\s+photo)?\s*$/i, '').trim()),
  ...[...e.querySelectorAll<HTMLAnchorElement>('a[href*="/in/"]')].map(a => a.getAttribute('aria-label') ?? ''),
];
const conversations = (url: string, name = '') =>
  chatWindows().filter(
    e =>
      [...e.querySelectorAll<HTMLAnchorElement>('a[href*="/in/"]')].some(a => profileUrl(a.href) === url) ||
      (!!name && namesIn(e).some(t => plain(t) === plain(name))),
  );
const HISTORY = '.msg-s-event-listitem__body, .msg-s-event-listitem__attachment';
/**
 * A chat that has gone quiet: its latest day heading is at least `quietDays` old. Such a chat (a "congrats" from last
 * year) may get the referral ask; a recent one is a live conversation and is left to the person. A heading that cannot
 * be read counts as recent, so the uncertain case never interrupts a conversation.
 */
function quietChat(scope: ParentNode, quietDays: number): boolean {
  if (quietDays <= 0) return false;
  const headings = [...scope.querySelectorAll<HTMLElement>('.msg-s-message-list__time-heading, time.msg-s-message-list__time-heading')];
  const last = headings.at(-1);
  const age = last ? chatDayAge(textOf(last)) : undefined;
  return age !== undefined && age >= quietDays;
}
/**
 * This exact message is already in the chat: an earlier attempt sent it, though LinkedIn stopped responding before
 * the send could be confirmed. Read from the chat's own bubbles, so it is evidence, not a guess.
 */
export function ownMessageIn(scope: ParentNode, body: string | undefined): boolean {
  if (!body?.trim()) return false;
  return [...scope.querySelectorAll<HTMLElement>('.msg-s-event-listitem__body')].some(b => sameText(textOf(b), body));
}
/** In touch with someone recently enough that nothing should be typed into the chat. */
function liveChat(scope: ParentNode, quietDays: number): boolean {
  return !!scope.querySelector(HISTORY) && !quietChat(scope, quietDays);
}
/**
 * The open FULL-PAGE messaging thread. On some profiles LinkedIn’s “Message” is an anchor link (interop=msgOverlay)
 * that navigates to /messaging/thread/… instead of opening an overlay bubble. This returns that thread’s container, but
 * ONLY when its header confirms this exact recipient (name match + LinkedIn’s encoded member id present), so a message
 * can never be typed into the wrong thread. Exported for testing. `loc` is passed in so it can be tested without navigating.
 */
export function openThreadFor(root: ParentNode, name: string, loc: { pathname: string; search: string }): HTMLElement | null {
  if (!/^\/messaging\/thread\//.test(loc.pathname)) return null;
  const composer = [...root.querySelectorAll<HTMLElement>('.msg-form__contenteditable')].find(visible);
  if (!composer) return null;
  const scope =
    (composer.closest('.msg-thread, .msg-convo-wrapper, .scaffold-layout__detail, main') as HTMLElement | null) ?? (root as HTMLElement);
  const headerName = plain(textOf(scope.querySelector('.msg-entity-lockup__entity-title, .msg-thread__link-to-profile')));
  const encodedId = !!scope.querySelector('a.msg-thread__link-to-profile, a[href*="/in/ACoA"]') || /recipient=ACoA/i.test(loc.search);
  return !!name && headerName === plain(name) && encodedId ? scope : null;
}
/**
 * The open FULL-PAGE compose draft.
 *
 * LinkedIn's SDUI profile (live Dec 2026) no longer opens an overlay bubble from "Message": the control is an
 * anchor to `/messaging/compose/?recipient=…&profileUrn=…`, and the profile page contains no `msg-overlay-*`
 * markup at all. Every send therefore waited 18s for a bubble that could not appear and reported "the message
 * window for this person did not open". `openThreadFor` does not cover it, because it requires
 * `/messaging/thread/` and a `.msg-entity-lockup__entity-title` the compose page does not render.
 *
 * The recipient is confirmed from LinkedIn's own compose profile link rather than from a displayed name, which is
 * exact and cannot be confused by two people sharing a name. The scope must resolve to exactly ONE profile, and
 * that profile must be the expected one, so a draft can never be typed into somebody else's conversation.
 * Exported for testing; `loc` is passed in so it can be tested without navigating.
 */
export function openComposeFor(root: ParentNode, expected: string, loc: { pathname: string; search?: string }): HTMLElement | null {
  if (!/^\/messaging\/compose\//.test(loc.pathname)) return null;
  const composer = [...root.querySelectorAll<HTMLElement>('.msg-form__contenteditable, [role="textbox"][contenteditable="true"]')].find(
    visible,
  );
  if (!composer) return null;
  const scope = composer.closest<HTMLElement>(
    '.msg-compose, .msg-convo-wrapper, .msg-thread, .msg__list-detail, .scaffold-layout__detail, main',
  );
  if (!scope) return null;
  /*
   * Who the recipient is. The profile's address (/in/name/) is one way of naming them; LinkedIn's composer (live,
   * Dec 2026) names them only by member id (/in/ACoA…/), the same id the profile's own Message link carried here in
   * `profileUrn`. Either one names the intended person. Before this, every compose page was refused, because its
   * links never carried the /in/name/ address: no message could be sent, and people already in conversation got
   * an error instead of being recognised.
   */
  const params = new URLSearchParams(loc.search ?? '');
  const memberId = /(ACoA[\w-]+)/.exec(`${params.get('profileUrn') ?? ''} ${params.get('recipient') ?? ''}`)?.[1];
  const recipient = new Set([expected, ...(memberId ? [`https://www.linkedin.com/in/${memberId}/`] : [])]);
  // LinkedIn's own recipient links first; only if it renders none does this fall back to every profile link in scope.
  // Links inside earlier messages name who wrote them (often the person themself) and say nothing about the recipient.
  const explicit = [...scope.querySelectorAll<HTMLAnchorElement>('a.msg-compose__profile-link, a.msg-thread__link-to-profile')];
  const links = explicit.length
    ? explicit
    : [...scope.querySelectorAll<HTMLAnchorElement>('a[href*="/in/"]')].filter(
        a => !a.closest('.msg-s-message-list__event, .msg-s-event-listitem'),
      );
  const people = new Set(links.map(a => profileUrl(a.href)).filter((u): u is string => !!u));
  // Exactly one person, and that person is the intended recipient: never a draft into somebody else's conversation.
  return people.size >= 1 && [...people].every(u => recipient.has(u)) ? scope : null;
}
async function message(cmd: NetworkPageCommand, signal: AbortSignal): Promise<unknown> {
  const top = topCard(cmd.url);
  if (relationship(top) !== 'connected') throw new Error('A first-degree connection is required before messaging.');
  const open = control(top, /^message\b/i);
  if (!open) throw new Error('The Message button is unavailable on this profile.');
  const name = textOf(top.querySelector('h1, h2')),
    before = new Set(chatWindows());
  const EDITOR = '[role="textbox"][contenteditable="true"], .msg-form__contenteditable';
  const headerOf = (e: ParentNode): string =>
    plain(textOf(e.querySelector('.msg-overlay-bubble-header__title, .msg-entity-lockup__entity-title, header h2')));
  /** Every window on the page that belongs to this recipient, however LinkedIn happens to be showing it. */
  const candidates = (): HTMLElement[] => {
    const found = conversations(cmd.url, name);
    if (found.length) return found;
    // LinkedIn navigated to the full-page thread (the Message link) instead of opening an overlay — use it, but
    // only when it is confirmed to be this recipient.
    const page = openThreadFor(document, name, location);
    if (page) return [page];
    // Last resort: the one window that opened because Message was just pressed.
    const opened = chatWindows().filter(w => !before.has(w));
    return opened.length === 1 ? opened : [];
  };
  /*
   * The window to type into. Several windows can legitimately belong to one person: LinkedIn keeps a collapsed
   * bubble beside an expanded conversation, which is the ordinary state for someone already messaged. Treating
   * "more than one" as "none" reported those as "the window did not open", so an existing conversation was never
   * recognised, the send was retried every five minutes, and the person was finally skipped. Windows for the SAME
   * person are the same conversation, so the one that can be typed into wins; only windows that disagree about
   * whose they are are refused, and they are refused in words that say so.
   */
  let clash = false;
  const pick = (): HTMLElement | null => {
    clash = false;
    const found = candidates();
    if (found.length <= 1) return found[0] ?? null;
    const wrong = found.filter(w => {
      const header = headerOf(w);
      return !!header && header !== plain(name);
    });
    if (wrong.length) {
      clash = true;
      return null;
    }
    const typable = found.filter(w => [...w.querySelectorAll<HTMLElement>(EDITOR)].some(visible));
    if (typable.length === 1) return typable[0]!;
    const exact = (typable.length ? typable : found).filter(w =>
      [...w.querySelectorAll<HTMLAnchorElement>('a[href*="/in/"]')].some(a => profileUrl(a.href) === cmd.url),
    );
    if (exact.length === 1) return exact[0]!;
    clash = true;
    return null;
  };
  /**
   * Already in touch, recently. True for any of this person's windows: identifying one exactly only matters for
   * typing. A chat that went quiet long ago does not count, when the command allows writing into one.
   */
  const inTouch = (): boolean => candidates().some(w => liveChat(w, cmd.quietDays));
  /*
   * On LinkedIn's SDUI profile, "Message" is an anchor to /messaging/compose/ rather than a button that opens an
   * overlay, and a synthetic click on it does nothing at all (verified against the live page, Dec 2026). Clicking
   * and then waiting could only ever time out, so the navigation is handed back to the background, which drives
   * the tab and re-issues the send on the composer page. Only done when no conversation is already open here.
   */
  const link = open instanceof HTMLAnchorElement ? open.getAttribute('href') : null;
  const to = link ? new URL(link, location.origin) : null;
  if (!conversations(cmd.url, name).length && to && /^\/messaging\/(compose|thread)\//.test(to.pathname))
    return { state: 'compose', to: to.pathname + to.search };
  if (!conversations(cmd.url, name).length) open.click();
  const resolved = await wait<HTMLElement | 'history'>(() => (inTouch() ? 'history' : pick()), signal, 18000).catch((error: unknown) => {
    if (signal.aborted) throw error;
    return null;
  });
  if (resolved === 'history') return { state: candidates().some(w => ownMessageIn(w, cmd.body)) ? 'messaged' : 'conversation' };
  if (!resolved)
    throw new Error(
      clash
        ? 'More than one LinkedIn message window matched this person, so it was not clear which one to use. Nothing was sent.'
        : 'The message window for this person did not open, so the message was NOT sent.',
    );
  return typeIntoConversationAndSend(resolved, cmd, signal, name, inTouch);
}

/**
 * Types the drafted message into a resolved conversation and sends it. Shared by the overlay path and the
 * full-page compose path so both obey exactly the same draft, verification, authorization and confirmation
 * rules; only the way the conversation was found differs.
 */
async function typeIntoConversationAndSend(
  conversation: HTMLElement,
  cmd: NetworkPageCommand,
  signal: AbortSignal,
  name = '',
  alreadyInTouch: () => boolean = () => liveChat(conversation, cmd.quietDays),
): Promise<unknown> {
  const editor = await wait(
    () =>
      [...conversation.querySelectorAll<HTMLElement>('[role="textbox"][contenteditable="true"], .msg-form__contenteditable')].find(visible),
    signal,
    6000,
  ).catch(() => {
    throw new Error('The message box did not appear, so the message was NOT sent.');
  });
  // Give an existing thread time to load: its messages appear a moment after the window does.
  await sleep(3000, signal);
  // The message from an earlier, unconfirmed attempt is in the chat: it was sent, so it counts, and nothing is typed.
  if (ownMessageIn(conversation, cmd.body)) return { state: 'messaged' };
  // Already in touch: nothing is typed or sent. The engine files this person as "in conversation", not as a problem.
  if (alreadyInTouch()) return { state: 'conversation' };
  if (readEditor(editor).trim()) throw new Error('This conversation has an unsent draft. It has been left untouched.');
  insert(editor, cmd.body);
  if (!sameText(readEditor(editor), cmd.body)) throw new Error('The introduction could not be verified.');
  const send = await wait(
    () => {
      const b = control(conversation, /^send$/i);
      return b && !b.hasAttribute('disabled') ? b : null;
    },
    signal,
    4000,
  ).catch(() => {
    throw new Error('The message is ready, but LinkedIn’s Send button is unavailable.');
  });
  if (!conversation.isConnected || (!chatWindows().includes(conversation) && !location.pathname.startsWith('/messaging/')))
    throw new Error('The conversation changed before sending.');
  const bodies = (): string[] =>
    [conversation, ...conversations(cmd.url, name)].flatMap(c =>
      [...c.querySelectorAll<HTMLElement>('.msg-s-event-listitem__body')].map(e => e.innerText),
    );
  const bubblesBefore = bodies().length,
    needle = canon(cmd.body).slice(0, 40).toLowerCase();
  await authorize(cmd, true, signal);
  send.click();
  // Confirm tolerantly: a new bubble, our text echoed, or the composer emptied all mean it went. Only if none of
  // these happen is it genuinely unconfirmed. (Exact-text matching alone was too brittle and flagged sent messages.)
  const confirmed = await wait(
    () => {
      const texts = bodies();
      const echoed = texts.some(t => canon(t).toLowerCase().includes(needle));
      const grew = texts.length > bubblesBefore;
      const cleared = !readEditor(editor).trim() && !control(conversation, /^send$/i);
      return echoed || grew || cleared ? true : null;
    },
    signal,
    12000,
  ).catch(() => false);
  if (!confirmed) throw new Error('The message may have been sent but could not be confirmed on screen. It will not be sent again.');
  return { state: 'messaged' };
}
/** Read-only check of what this page exposes, so a layout change shows up as a clear message instead of a mystery failure. */
function selfTest(): { page: string; found?: number; sample?: unknown[]; problems: string[] } {
  const path = location.pathname,
    problems: string[] = [];
  if (path.startsWith('/search/results/people')) {
    const people = networkPeople(document);
    if (!people.length)
      problems.push(
        'No people could be read from this search page. LinkedIn may have changed its layout, or the results have not loaded yet.',
      );
    if (people.length && !people.some(p => p.degree))
      problems.push('People were found but their connection degree (1st/2nd/3rd) could not be read.');
    return {
      page: 'People search',
      found: people.length,
      sample: people
        .slice(0, 3)
        .map(p => ({ name: p.name, headline: p.headline.slice(0, 80), degree: p.degree ?? null, current: p.current ?? null })),
      problems,
    };
  }
  const url = profileUrl(location.href);
  if (url) {
    let relation = 'unknown',
      name = '',
      headline = '';
    try {
      relation = relationship(topCard(url));
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
    }
    try {
      const p = readNetworkProfile(document, url, visible);
      name = p.name;
      headline = p.headline;
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
    }
    if (relation === 'unknown' && !ownProfileEditLink(document, url, visible))
      problems.push(
        'No Connect, Pending or 1st-degree marker is on the top card. Connect may be under More, which this check does not open.',
      );
    return { page: 'Profile', sample: [{ name, headline: headline.slice(0, 80), relationship: relation }], problems };
  }
  return { page: 'Other', problems: ['Open a LinkedIn people search or a profile, then run this check again.'] };
}
/** The page plus any same-origin frames: LinkedIn sometimes renders the detail pane inside one. */
const jobDocs = (): Document[] => {
  const docs: Document[] = [document];
  for (const frame of document.querySelectorAll('iframe')) {
    try {
      const d = frame.contentDocument;
      if (d) docs.push(d);
    } catch {
      /* cross-origin frame (an ad): skip */
    }
  }
  return docs;
};

/** Whether the page says this job stopped accepting applications, ignoring the cards in the results list. */
const jobLooksClosed = (): boolean => {
  for (const d of jobDocs()) {
    const main = d.querySelector('main') ?? d.body;
    if (!main) continue;
    const clone = main.cloneNode(true) as Element;
    clone
      .querySelectorAll('[componentkey^="job-card-component-ref-"], [data-job-id], .jobs-search-results-list, script, style')
      .forEach(e => e.remove());
    if (CLOSED_JOB_RE.test(textOf(clone))) return true;
  }
  return false;
};

/**
 * One job's description and whether it says applications are closed, both read from the pane that is proven to be
 * showing that job. Reading the two behind one gate is what stops the previous card's state leaking in: on the
 * search page the pane keeps the last job until the new one renders, so an ungated "closed" check marks the next
 * job closed because the last one was.
 */
const readJob = (id: string): { text: string; closed: boolean } | null => {
  for (const d of jobDocs()) {
    if (id && !paneShowsJob(d, id)) continue;
    const text = jobDescription(d, visible);
    const closed = jobLooksClosed();
    if (text || closed) return { text, closed };
  }
  return null;
};

async function handle(cmd: NetworkPageCommand, signal: AbortSignal): Promise<unknown> {
  guard(signal);
  if (cmd.action === 'selftest') return selfTest();
  if (cmd.action === 'identity') return { url: await identity(signal) };
  if (cmd.action === 'companies') {
    // LinkedIn's own company search (checked live, November 2026): one list item per company, its name in the first line.
    if (!location.pathname.startsWith('/search/results/companies')) throw new Error('LinkedIn did not open company search.');
    const read = (): { name: string; url: string; lines: string[] }[] | null => {
      const rows: { name: string; url: string; lines: string[] }[] = [];
      for (const li of document.querySelectorAll('[role="listitem"]')) {
        const slug = /\/company\/([^/?#]+)/.exec(li.querySelector<HTMLAnchorElement>('a[href*="/company/"]')?.href ?? '')?.[1];
        const lines = [...li.querySelectorAll('p')].map(textOf).filter(Boolean).slice(0, 4);
        if (slug && lines[0])
          rows.push({
            name: lines[0].slice(0, 200),
            url: `https://www.linkedin.com/company/${slug}/`,
            lines: lines.slice(1).map(l => l.slice(0, 200)),
          });
      }
      return rows.length ? rows.slice(0, 10) : null;
    };
    return await wait(read, signal, 10000).catch(() => []);
  }
  if (cmd.action === 'companyId') {
    // A company page links its employee count to a people search filtered by that company; the number is in that link.
    if (!location.pathname.startsWith('/company/')) throw new Error('LinkedIn did not open the company page.');
    const read = (): string | null => {
      for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href*="currentCompany"]')) {
        try {
          const ids = JSON.parse(new URL(a.href).searchParams.get('currentCompany') ?? '[]') as unknown;
          if (Array.isArray(ids) && /^\d+$/.test(String(ids[0]))) return String(ids[0]);
        } catch {
          /* next link */
        }
      }
      return null;
    };
    const id = await wait(read, signal, 10000).catch(() => null);
    // The same link's text is the company's size, e.g. "1K-5K employees".
    const size =
      [...document.querySelectorAll<HTMLAnchorElement>('a[href*="currentCompany"]')].map(a => textOf(a)).find(t => /employee/i.test(t)) ??
      '';
    return { id, size };
  }
  if (cmd.action === 'jobs') {
    if (!location.pathname.startsWith('/jobs/')) throw new Error('LinkedIn did not open job search.');
    const rows = await wait(
      () => {
        const found = jobRows(document);
        return found.length
          ? found
          : /no (?:matching )?(?:jobs|results)/i.test(textOf(document.querySelector('main')))
            ? ([] as ReturnType<typeof jobRows>)
            : null;
      },
      signal,
      15000,
    ).catch(error => {
      if (signal.aborted) throw error;
      return [] as ReturnType<typeof jobRows>;
    });
    return rows;
  }
  if (cmd.action === 'jobInfo') {
    // On a job's own page: the company's LinkedIn page, the location, and the people LinkedIn suggests reaching out to.
    const item = await wait(
      () => {
        const found = pageItem(document, location.href, { visible, relation: relationship });
        return found?.type === 'job' && found.company ? found : null;
      },
      signal,
      12000,
    ).catch(() => null);
    return { companyUrl: item?.companyUrl ?? null, location: item?.location ?? '', suggested: item?.suggested ?? [] };
  }
  if (cmd.action === 'jobTexts') {
    /*
     * Read a batch of job descriptions without leaving the search results page.
     *
     * The old route opened `/jobs/view/<id>/` in its own tab, two or three at a time, each a full page load with
     * a deliberate gap between them. Thirty jobs cost thirty navigations and thirty renderer processes, and the
     * ranking pass waited for all of it — minutes, on the hot path of every search.
     *
     * LinkedIn's results page is already a split view: the list on the left, the selected job's full description
     * on the right. Selecting a card swaps the right pane in place and updates `currentJobId`, with no navigation
     * at all. So the descriptions are gathered where the list already is, which is both far quicker and closer to
     * what a person reading the list actually does.
     *
     * Only cards present in the rendered list can be selected, so an id that is not on this page is skipped and
     * reported rather than guessed at; the caller falls back to opening it directly.
     */
    if (!location.pathname.startsWith('/jobs/')) throw new Error('LinkedIn did not open job search.');
    const out: { id: string; text: string; closed?: boolean }[] = [];
    const cardFor = (id: string): HTMLElement | null =>
      document.querySelector<HTMLElement>(`[componentkey="job-card-component-ref-${id}"]`);
    const clickTarget = jobCardClickTarget;
    /*
     * Every job on the page is read (15 Dec 2026: "read all job descriptions along with reading jobs"); about
     * 1.2 seconds each on live LinkedIn. Three jobs in a row that show nothing mean the layout changed, so the
     * rest are left for the ranking pass rather than waiting eight seconds on each.
     */
    const stopAt = cmd.deadline - 2000;
    let misses = 0;
    for (const id of cmd.ids) {
      if (signal.aborted || Date.now() > stopAt || misses >= 3) break;
      const marker = cardFor(id);
      if (!marker) {
        out.push({ id, text: '' }); // not on this page; the caller decides what to do about it
        continue;
      }
      marker.scrollIntoView({ block: 'center' });
      clickTarget(marker).click();
      // The pane settles about 1.2s after the click (measured on live LinkedIn, Dec 2026). The budget is headroom
      // for a slow render, not an expectation: the poll returns as soon as the pane belongs to this job.
      const found = await wait(() => readJob(id), signal, Math.max(1000, Math.min(8000, stopAt - Date.now()))).catch(() => null);
      misses = found?.text || found?.closed ? 0 : misses + 1;
      out.push({ id, text: (found?.text ?? '').slice(0, 8000), ...(found?.closed ? { closed: true } : {}) });
    }
    return out;
  }
  if (cmd.action === 'jobText') {
    // The full job description, read from LinkedIn's "About the job" block. Used only to prioritise (never exclude)
    // jobs whose description calls for the seeker's qualification. The block key carries the job id.
    const idFrom = (raw: string): string => {
      const direct = /\/jobs\/view\/(?:[^\/?#]*-)?(\d+)/.exec(raw)?.[1];
      if (direct) return direct;
      try {
        return new URL(raw, location.origin).searchParams.get('currentJobId') ?? '';
      } catch {
        return '';
      }
    };
    const id = idFrom(location.href) || idFrom(cmd.url);
    const result = (await wait(() => readJob(id), signal, 12000).catch(() => null)) ?? { text: '', closed: false };
    return { text: (result.text || '').slice(0, 8000), ...(result.closed ? { closed: true } : {}) };
  }
  if (cmd.action === 'sentInvitations') {
    // Invitations still waiting (checked live, 12 November 2026): ten people at a time, each with their profile
    // address, and a "Load more" button while there are more. The list counts as complete once that button is gone.
    if (!location.pathname.startsWith('/mynetwork/invitation-manager/sent'))
      throw new Error('LinkedIn did not open your sent invitations.');
    const main = (): ParentNode => document.querySelector('main') ?? document;
    const more = (): HTMLElement | undefined =>
      [...main().querySelectorAll<HTMLElement>('button')].find(b => visible(b) && /^(load|show) more/i.test(textOf(b)));
    await wait(
      () =>
        recentConnections(document).length ||
        /no sent invitations|sent \d|sent today|sent yesterday/i.test(textOf(document.querySelector('main'))),
      signal,
      12000,
    ).catch(() => undefined);
    for (let i = 0; i < 12 && more(); i++) {
      more()!.click();
      await sleep(1200 + Math.floor(Math.random() * 600), signal);
    }
    return { urls: recentConnections(document), complete: !more() };
  }
  if (cmd.action === 'inbox') {
    if (!location.pathname.startsWith('/messaging')) throw new Error('LinkedIn did not open messaging.');
    const read = (): InboxRow[] | null => {
      const rows = inboxRows(document);
      return rows.length || document.querySelector('.msg-conversations-container__conversations-list') ? rows : null;
    };
    return await wait(read, signal, 12000).catch(() => []);
  }
  if (cmd.action === 'connections') {
    if (!location.pathname.startsWith('/mynetwork/invite-connect/connections'))
      throw new Error('LinkedIn did not open your connections list.');
    await wait(
      () => recentConnections(document).length || /connected on|no connections/i.test(textOf(document.querySelector('main'))),
      signal,
      12000,
    ).catch(() => undefined);
    // The list loads more as it scrolls; three short scrolls cover the last few days of new connections.
    const main = document.querySelector<HTMLElement>('main');
    for (let i = 0; i < 3; i++) {
      window.scrollTo({ top: document.documentElement.scrollHeight });
      main?.scrollTo({ top: main.scrollHeight });
      await sleep(900, signal);
    }
    return { urls: recentConnections(document), ids: connectionIds(document) };
  }
  if (cmd.action === 'search') {
    if (!location.pathname.startsWith('/search/results/people')) throw new Error('LinkedIn did not open people search.');
    return wait(
      () => {
        const people = networkPeople(document);
        // LinkedIn's monthly people-search limit: a few results, then "LinkedIn Member" rows with names hidden. Said
        // back with what could be read, so searching stops instead of spending more of the month on hidden pages.
        if (searchLimitReached(document)) return { people, limited: true as const };
        if (people.length) return { people };
        if (/no results found|no results for|try shortening your search|no matching results/i.test(textOf(document.querySelector('main'))))
          return { people: [] };
        return null;
      },
      signal,
      15000,
    )
      .then(r => ('limited' in r ? { people: r.people, limited: true } : r.people))
      .catch(error => {
        if (signal.aborted) throw error;
        throw new Error('LinkedIn search results could not be read. Open the search tab to review its layout or account notice.');
      });
  }
  /*
   * The second half of a message LinkedIn routed to its full-page composer runs on /messaging/compose/, which has no
   * profile header at all. It used to sit below the header wait, so every send to someone already connected waited 15
   * seconds for a header that could never appear and failed with "Critical selector/state did not become ready"
   * (seen 12 Dec 2026, /in/shalin-bhansali/: 1st degree, Message + More, no Connect). It is handled here, first.
   */
  if (cmd.action === 'composeSend') {
    if (claimed.has(cmd.intentId)) throw new Error('This action has already been attempted. Check the contact in LinkedIn.');
    claimed.add(cmd.intentId);
    // The background has navigated this tab; the recipient is re-confirmed from the page itself, never assumed from
    // the URL it was asked to open.
    const scope = await wait(() => openComposeFor(document, cmd.url, location), signal, 20000).catch((error: unknown) => {
      if (signal.aborted) throw error;
      throw new Error('LinkedIn’s message composer did not open for this recipient, so the message was NOT sent.');
    });
    return typeIntoConversationAndSend(scope, cmd, signal);
  }
  await wait(() => profileHeader(document), signal, 15000).catch((error: unknown) => {
    if (signal.aborted) throw error;
    throw new Error('This LinkedIn profile did not finish loading, so nothing was sent. It will be tried again.');
  });
  topCard(cmd.url);
  if (cmd.action === 'profile') {
    // Profile sections load as you scroll. Scroll to the end until the page stops growing. Nothing is clicked:
    // on the live site a "…more" control inside Featured or Activity is a link that leaves the profile.
    const main = document.querySelector<HTMLElement>('main, [role="main"]');
    let previous = -1,
      stable = 0;
    for (let i = 0; main && i < 14 && stable < 2; i++) {
      guard(signal);
      topCard(cmd.url);
      // On the live site the scrolling element is <main>, not the window; do both so either layout works.
      window.scrollTo({ top: document.documentElement.scrollHeight });
      main.scrollTo({ top: main.scrollHeight });
      await sleep(700, signal);
      const size = main.innerText.length;
      stable = size === previous ? stable + 1 : 0;
      previous = size;
    }
    window.scrollTo({ top: 0 });
    main?.scrollTo({ top: 0 });
    return wait(
      () => {
        try {
          return readNetworkProfile(document, cmd.url, visible);
        } catch {
          return null;
        }
      },
      signal,
      15000,
    ).catch(error => {
      if (signal.aborted) throw error;
      throw new Error('This profile could not be read. Keep the LinkedIn tab open and try again.');
    });
  }
  if (cmd.action === 'relationship') return { state: await inspectRelationship(cmd.url, signal) };
  if (claimed.has(cmd.intentId)) throw new Error('This action has already been attempted. Check the contact in LinkedIn.');
  claimed.add(cmd.intentId);
  return cmd.action === 'connect' ? connect(cmd, signal) : cmd.action === 'follow' ? follow(cmd, signal) : message(cmd, signal);
}
/** The longest a single LinkedIn page command may be given. */
const MAX_COMMAND_MS = 20 * 60_000;
const installed = globalThis as typeof globalThis & { __referralScoutNetworkV1?: boolean };
// chrome.runtime is gone in a content script whose extension was reloaded while the tab stayed open; guarding the
// registration stops an uncaught "reading 'onMessage' of undefined" from aborting the whole content bundle.
const canRegister = !installed.__referralScoutNetworkV1 && typeof chrome !== 'undefined' && !!chrome.runtime?.onMessage;
if (canRegister)
  chrome.runtime.onMessage.addListener((input: unknown, sender, respond) => {
    if (sender.id !== chrome.runtime.id || (sender.url && sender.url !== chrome.runtime.getURL('service-worker.js'))) return false;
    if (
      sender.origin &&
      !['chrome-extension://', 'extension://', 'edge-extension://'].some(prefix => sender.origin === prefix + chrome.runtime.id)
    )
      return false;
    if (input && typeof input === 'object' && 'kind' in input && input.kind === 'network.ping') {
      respond({ ok: true });
      return false;
    }
    if (input && typeof input === 'object' && 'kind' in input && input.kind === 'network.cancel') {
      controller.abort();
      controller = new AbortController();
      respond({ ok: true });
      return false;
    }
    const parsed = networkPageCommand.safeParse(input);
    /*
     * A command may run for up to 20 minutes: reading every description in a 25-job list takes the background up to
     * 15s + 9s a job (4 minutes). The old 2-minute ceiling silently refused that command, so no description was read
     * in the list and the search fell back to opening each job's own page (19 Dec 2026 log).
     */
    if (!parsed.success || parsed.data.deadline < Date.now() || parsed.data.deadline > Date.now() + MAX_COMMAND_MS) return false;
    const cmd = parsed.data,
      signal = controller.signal;
    void handle(cmd, signal)
      .then(data => respond({ requestId: cmd.requestId, ok: true, data }))
      .catch((e: unknown) => respond({ requestId: cmd.requestId, ok: false, error: e instanceof Error ? e.message : String(e) }));
    return true;
  });
/*
 * Only mark the guard when a listener was actually installed. Setting it unconditionally meant that if
 * `chrome.runtime` was momentarily unavailable (the context is invalidated on extension reload and during some
 * navigations) the listener was skipped but the page was still flagged as done — so the re-injection
 * readyNetworkTab performs could never register one either, and that tab stayed permanently deaf. The symptom
 * was "LinkedIn did not finish loading" and 60s "LinkedIn took too long to respond" on a tab that looked fine.
 */
if (canRegister) installed.__referralScoutNetworkV1 = true;
