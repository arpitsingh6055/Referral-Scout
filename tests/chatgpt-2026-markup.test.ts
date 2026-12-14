import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';

// The page driver registers once per page; each test here loads it into a fresh page.
beforeEach(() => {
  delete (globalThis as { __referralScoutAiV1?: boolean }).__referralScoutAiV1;
});

// The November 2026 ChatGPT build: no data-message-author-role, the marker split across spans, the answer in
// [data-response-body] [data-dil-response].
const ID = 'defbdb4459fdc7898012d8f013c9b3b2e15930beea9ddb78034caae868b1bad3';
beforeEach(() => {
  Element.prototype.getClientRects = function () {
    return [{}] as unknown as DOMRectList;
  };
  document.body.innerHTML = `
    <main>
      <div data-virtualized-turn>
        <h4 class="sr-only" data-conversation-role="user">You said:</h4>
        <div data-user-message-bubble="true"><div class="whitespace-pre-wrap"><p><span>[REFERRAL_SCOUT_JOB</span>:${ID}<span>]</span><br><span>You are filling in a job application form</span></p></div></div>
      </div>
      <div data-virtualized-turn>
        <div data-talvt-turn-state="complete"><div data-response-body="m1">
          <div class="thinking">Thought for 12 seconds</div>
          <div data-dil-response><p>{"fill":[],"files":[],"ask":[],"summary":"General Management Intern at NearBond"}</p></div>
        </div></div>
      </div>
    </main>
    <form data-chatgpt-composer><div contenteditable="true"></div></form>`;
});
it('finds our message and reads only the answer', async () => {
  vi.stubGlobal('chrome', { runtime: { onMessage: { addListener: () => undefined }, sendMessage: async () => undefined, id: 'x' } });
  vi.resetModules();
  const { __test } = await import('../src/content/network-ai');
  const user = __test.turnFor(ID);
  expect(user?.hasAttribute('data-user-message-bubble')).toBe(true);
  expect(__test.userTurns().length).toBe(1);
  const reply = __test.relevantAssistant(user!);
  expect(reply?.hasAttribute('data-response-body')).toBe(true);
  expect(JSON.parse(__test.replyValue(reply!)).summary).toBe('General Management Intern at NearBond');
});

it('does not throw in the page when the extension was reloaded under an open tab', async () => {
  vi.stubGlobal('chrome', {});
  const { send } = await import('../src/content/dom');
  await expect(send({ kind: 'x' })).rejects.toThrow(/Extension context invalidated/);
});

it('detects and toggles ChatGPT Temporary chat (incognito) button from live DOM', async () => {
  vi.stubGlobal('chrome', { runtime: { onMessage: { addListener: () => undefined }, sendMessage: async () => undefined, id: 'x' } });
  document.body.innerHTML += `
    <header>
      <button type="button" class="Button-bP61lc" aria-label="Temporary chat" data-state="closed">
        <span><svg><use href="/cdn/assets/icons-fb01fecc45cedc8e.svg#codex-icon-incognito-light-20"></use></svg></span>
      </button>
    </header>`;
  vi.resetModules();
  const { __test } = await import('../src/content/network-ai');
  const btn = __test.findTemporaryButton();
  expect(btn).not.toBeNull();
  expect(btn?.getAttribute('aria-label')).toBe('Temporary chat');
  expect(__test.isTemporaryChatActive()).toBe(false);
  btn?.setAttribute('data-selected', '');
  expect(__test.isTemporaryChatActive()).toBe(true);
});

it('defaults ChatGPT mode to incognito (?temporary-chat=true) and persists normal mode toggle', async () => {
  const { clearDatabase, openDatabase } = await import('../src/storage/database');
  const { chatGptMode, saveChatGptMode, chatGptUrl } = await import('../src/background/chatgpt-mode');
  await openDatabase();
  await clearDatabase();
  expect(await chatGptMode()).toBe('incognito');
  expect(chatGptUrl('incognito')).toBe('https://chatgpt.com/?temporary-chat=true');
  await saveChatGptMode('normal');
  expect(await chatGptMode()).toBe('normal');
  expect(chatGptUrl('normal')).toBe('https://chatgpt.com/');
});

it('detects only genuine ChatGPT rate-limit alerts and ignores sidebar or prompt text mentioning limits', async () => {
  vi.stubGlobal('chrome', { runtime: { onMessage: { addListener: () => undefined }, sendMessage: async () => undefined, id: 'x' } });
  document.body.innerHTML = `
    <nav><a>Try again later - usage limit discussion</a></nav>
    <main>
      <div data-user-message-bubble="true">Explain ChatGPT usage limit and try again later policy</div>
      <div data-response-body="m1"><p>Usually ChatGPT mentions a usage cap if you send many prompts.</p></div>
    </main>
    <form data-chatgpt-composer><div contenteditable="true"></div></form>`;
  vi.resetModules();
  const { __test } = await import('../src/content/network-ai');
  expect(__test.detectRateLimitBanner()).toBeNull();

  const alert = document.createElement('div');
  alert.setAttribute('role', 'alert');
  alert.textContent = "You've reached our limit of messages per hour. Please try again later.";
  document.body.append(alert);
  expect(__test.detectRateLimitBanner()).toBe('ChatGPT reports a usage limit. No retry was sent.');
});
