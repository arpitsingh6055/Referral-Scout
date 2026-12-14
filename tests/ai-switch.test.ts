/** The one-tap AI switch shared by the side panel and the dashboard. */
import { afterEach, expect, it, vi } from 'vitest';
import { aiSwitchControl, switchAi } from '../src/ui/ai-switch';

afterEach(() => vi.unstubAllGlobals());
const browser = (allowed: boolean) => {
  const sendMessage = vi.fn().mockResolvedValue({ ok: true, message: 'Claude now answers every AI question, on its website.' });
  const request = vi.fn().mockResolvedValue(allowed);
  vi.stubGlobal('chrome', { runtime: { sendMessage }, permissions: { request } });
  return { sendMessage, request };
};

it('asks the browser for the site first, then saves the choice', async () => {
  const { sendMessage, request } = browser(true);
  expect(await switchAi('claude')).toEqual({ ok: true, message: expect.stringContaining('Claude') });
  expect(request).toHaveBeenCalledWith({ origins: ['https://claude.ai/*'] });
  expect(sendMessage).toHaveBeenCalledWith({ kind: 'workspace', action: 'setAiService', service: 'claude' });
});

it('changes nothing when the person declines the browser prompt', async () => {
  const { sendMessage } = browser(false);
  expect(await switchAi('gemini')).toEqual({ ok: false, error: expect.stringContaining('gemini.google.com') });
  expect(sendMessage).not.toHaveBeenCalled();
});

it('needs no prompt to go back to ChatGPT', async () => {
  const { request, sendMessage } = browser(false);
  await switchAi('chatgpt');
  expect(request).not.toHaveBeenCalled();
  expect(sendMessage).toHaveBeenCalled();
});

it('shows all three, marks the chosen one, and ignores a press on it', () => {
  const pick = vi.fn();
  const group = aiSwitchControl('gemini', pick);
  const buttons = [...group.querySelectorAll('button')];
  expect(buttons.map(b => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([
    ['ChatGPT', 'false'],
    ['Gemini', 'true'],
    ['Claude', 'false'],
  ]);
  buttons[1]!.click();
  expect(pick).not.toHaveBeenCalled();
  buttons[2]!.click();
  expect(pick).toHaveBeenCalledWith('claude');
});
