/**
 * Regression: LinkedIn's SDUI profile routes "Message" to the full-page composer.
 *
 * Captured from the live page on 5 Dec 2026 (profile /in/abhijeet-singh-kaushal/):
 *   - the top card renders under componentkey "com.linkedin.sdui.profile.card.…Topcard"
 *   - "Message" is an <a href="/messaging/compose/?recipient=…&profileUrn=…&interop=msgOverlay">
 *   - the profile page contains NO msg-overlay markup at all, and a synthetic click opens nothing
 *   - /messaging/compose/ is the legacy Ember UI: .msg-form__contenteditable plus an
 *     a.msg-compose__profile-link naming the recipient, inside .msg__list-detail
 *
 * Before this fix every send waited 18s for an overlay bubble that could not appear and reported
 * "The message window for this person did not open, so the message was NOT sent."
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules();
  delete (globalThis as { __referralScoutNetworkV1?: boolean }).__referralScoutNetworkV1;
  // jsdom lays nothing out, so visibility is stubbed exactly as the other LinkedIn DOM suites do.
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    return (this.closest('[hidden]') ? [] : [{}]) as unknown as DOMRectList;
  });
});

const composePage = (recipientHref: string, extra = '') => {
  document.body.innerHTML = `<div class="msg__list-detail">
    <ul class="msg-conversations-container__conversations-list">
      <li class="msg-conversation-listitem"><h3 class="msg-conversation-listitem__participant-names">Someone Else</h3></li>
    </ul>
    <a class="msg-compose__profile-link" href="${recipientHref}">Abhijeet Singh Kaushal</a>
    ${extra}
    <div class="msg-form__contenteditable" contenteditable="true" role="textbox"><p><br></p></div>
  </div>`;
};
const loc = { pathname: '/messaging/compose/' };
const TARGET = 'https://www.linkedin.com/in/abhijeet-singh-kaushal/';

describe('full-page composer routing', () => {
  it('accepts the composer when LinkedIn’s own compose link names the intended recipient', async () => {
    const { openComposeFor } = await import('../src/content/network');
    composePage('https://www.linkedin.com/in/abhijeet-singh-kaushal/');
    const scope = openComposeFor(document, TARGET, loc);
    expect(scope).not.toBeNull();
    expect(scope!.querySelector('.msg-form__contenteditable')).not.toBeNull();
  });

  it('refuses a composer opened for somebody else, so a draft can never go to the wrong person', async () => {
    const { openComposeFor } = await import('../src/content/network');
    composePage('https://www.linkedin.com/in/someone-else/');
    expect(openComposeFor(document, TARGET, loc)).toBeNull();
  });

  it('refuses when the page names two different recipients', async () => {
    const { openComposeFor } = await import('../src/content/network');
    composePage(
      'https://www.linkedin.com/in/abhijeet-singh-kaushal/',
      '<a class="msg-compose__profile-link" href="https://www.linkedin.com/in/someone-else/">Someone Else</a>',
    );
    expect(openComposeFor(document, TARGET, loc)).toBeNull();
  });

  it('ignores other people listed in the conversation rail beside the composer', async () => {
    const { openComposeFor } = await import('../src/content/network');
    composePage('https://www.linkedin.com/in/abhijeet-singh-kaushal/');
    expect(openComposeFor(document, TARGET, loc)).not.toBeNull();
  });

  it('is scoped to the composer page and does not fire on a profile or a thread', async () => {
    const { openComposeFor } = await import('../src/content/network');
    composePage('https://www.linkedin.com/in/abhijeet-singh-kaushal/');
    expect(openComposeFor(document, TARGET, { pathname: '/in/abhijeet-singh-kaushal/' })).toBeNull();
    expect(openComposeFor(document, TARGET, { pathname: '/messaging/thread/new/' })).toBeNull();
  });

  it('returns null when no composer has rendered yet, rather than guessing', async () => {
    const { openComposeFor } = await import('../src/content/network');
    document.body.innerHTML = `<div class="msg__list-detail">
      <a class="msg-compose__profile-link" href="${TARGET}">Abhijeet Singh Kaushal</a></div>`;
    expect(openComposeFor(document, TARGET, loc)).toBeNull();
  });

  it('leaves the existing /messaging/thread/ path to openThreadFor', async () => {
    const { openThreadFor } = await import('../src/content/network');
    composePage('https://www.linkedin.com/in/abhijeet-singh-kaushal/');
    expect(openThreadFor(document, 'Abhijeet Singh Kaushal', { pathname: '/messaging/compose/', search: '' })).toBeNull();
  });

  describe('the composer as LinkedIn renders it in Dec 2026: people named by member id only', () => {
    const ID = 'ACoAAAbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
    const search = `?profileUrn=urn%3Ali%3Afsd_profile%3A${ID}&recipient=${ID}&interop=msgOverlay`;
    const page = (cardId: string, history = '') => {
      document.body.innerHTML = `<div class="msg-convo-wrapper msg-thread msg-compose-container"><ul class="msg-s-message-list">
        <li><div class="profile-card-one-to-one"><a href="https://www.linkedin.com/in/${cardId}">Rajat Sharma</a></div></li>
        ${history}</ul>
        <div class="msg-form__contenteditable" contenteditable="true" role="textbox"><p><br></p></div></div>`;
    };
    it('accepts the composer whose only person is the member id the profile’s Message link carried', async () => {
      const { openComposeFor } = await import('../src/content/network');
      page(ID);
      expect(openComposeFor(document, TARGET, { pathname: '/messaging/compose/', search })).not.toBeNull();
    });
    it('accepts it when earlier messages are there, whoever wrote them, so the conversation is recognised', async () => {
      const { openComposeFor } = await import('../src/content/network');
      page(
        ID,
        `<li class="msg-s-message-list__event"><div class="msg-s-event-listitem"><a class="msg-s-event-listitem__link" href="https://www.linkedin.com/in/ACoAMe000/">View Arpit’s profile</a><p class="msg-s-event-listitem__body">Hi Rajat</p></div></li>`,
      );
      expect(openComposeFor(document, TARGET, { pathname: '/messaging/compose/', search })).not.toBeNull();
    });
    it('refuses a composer for a different member id', async () => {
      const { openComposeFor } = await import('../src/content/network');
      page('ACoAOtherPerson999');
      expect(openComposeFor(document, TARGET, { pathname: '/messaging/compose/', search })).toBeNull();
    });
    it('refuses a member id when the address carries none to compare it with', async () => {
      const { openComposeFor } = await import('../src/content/network');
      page(ID);
      expect(openComposeFor(document, TARGET, { pathname: '/messaging/compose/', search: '' })).toBeNull();
    });
  });
});
