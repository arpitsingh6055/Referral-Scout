/**
 * The AI chat websites Referral Scout can work through, and the API each one has.
 *
 * Every AI question goes through one gateway (`askAi` in `src/background/ai`). This file only says what is the same
 * for every part of the extension: which services there are, their addresses, how a sign-in page looks, and which
 * origins the browser must allow. The page drivers live in `src/content/ai-sites.ts`, the API clients in
 * `src/background/ai/providers`.
 */

export type AiService = 'chatgpt' | 'gemini' | 'claude';
export const AI_SERVICES: readonly AiService[] = ['chatgpt', 'gemini', 'claude'];
export type ApiProvider = 'openai' | 'gemini' | 'anthropic';

export interface AiSiteInfo {
  service: AiService;
  /** The name people know it by, used in every message the extension shows. */
  name: string;
  /** Where the chat website lives. */
  origin: string;
  /** Match pattern for the browser permission and the content script. */
  match: string;
  /** Host names that belong to the chat website itself. */
  hosts: readonly string[];
  /** A fresh, empty chat. `temporary` asks for the site's own no-history chat when its address can say so. */
  newChat(temporary: boolean): string;
  /** Where to send the person to sign in. */
  signIn: string;
  /** True for a sign-in page, of the site itself or of the account provider it sends people to. */
  isSignIn(url: URL): boolean;
  /** True when ChatGPT's own address already says the chat is temporary. */
  temporaryInUrl?(url: URL): boolean;
  /** The API that belongs to this service, used only when the person saves their own key. */
  api: { provider: ApiProvider; origin: string; match: string; label: string; keyHelp: string; modelHint: string; defaultModel: string };
}

export const AI_SITES: Record<AiService, AiSiteInfo> = {
  chatgpt: {
    service: 'chatgpt',
    name: 'ChatGPT',
    origin: 'https://chatgpt.com',
    match: 'https://chatgpt.com/*',
    hosts: ['chatgpt.com'],
    newChat: temporary => (temporary ? 'https://chatgpt.com/?temporary-chat=true' : 'https://chatgpt.com/'),
    signIn: 'https://chatgpt.com/auth/login',
    isSignIn: u => u.hostname === 'auth.openai.com' || (u.hostname.endsWith('chatgpt.com') && /^\/(auth|log-?in)\b/i.test(u.pathname)),
    temporaryInUrl: u => u.searchParams.get('temporary-chat') === 'true',
    api: {
      provider: 'openai',
      origin: 'https://api.openai.com',
      match: 'https://api.openai.com/*',
      label: 'OpenAI API key',
      keyHelp: 'Create one at platform.openai.com → API keys.',
      modelHint: 'Model name exactly as shown in your OpenAI account',
      defaultModel: '',
    },
  },
  gemini: {
    service: 'gemini',
    name: 'Gemini',
    origin: 'https://gemini.google.com',
    match: 'https://gemini.google.com/*',
    hosts: ['gemini.google.com'],
    // Gemini has no address for a temporary chat: its "Temporary chat" switch is pressed on the page instead.
    newChat: () => 'https://gemini.google.com/app',
    signIn: 'https://gemini.google.com/app',
    isSignIn: u => u.hostname === 'accounts.google.com',
    api: {
      provider: 'gemini',
      origin: 'https://generativelanguage.googleapis.com',
      match: 'https://generativelanguage.googleapis.com/*',
      label: 'Gemini API key',
      keyHelp: 'Create one at aistudio.google.com → Get API key.',
      modelHint: 'For example gemini-4-hydrogen',
      defaultModel: 'gemini-4-hydrogen',
    },
  },
  claude: {
    service: 'claude',
    name: 'Claude',
    origin: 'https://claude.ai',
    match: 'https://claude.ai/*',
    hosts: ['claude.ai'],
    // Claude's incognito chat is a switch on the new-chat page, pressed by the page driver.
    newChat: () => 'https://claude.ai/new',
    signIn: 'https://claude.ai/login',
    isSignIn: u => u.hostname.endsWith('claude.ai') && /^\/(login|signup|magic-link)\b/i.test(u.pathname),
    api: {
      provider: 'anthropic',
      origin: 'https://api.anthropic.com',
      match: 'https://api.anthropic.com/*',
      label: 'Anthropic API key',
      keyHelp: 'Create one at platform.claude.com → API keys.',
      modelHint: 'For example claude-opus-5-5',
      defaultModel: 'claude-opus-5-5',
    },
  },
};

export const isAiService = (v: unknown): v is AiService => typeof v === 'string' && (AI_SERVICES as readonly string[]).includes(v);

/** Which AI website a page belongs to, from its address. */
export function aiServiceForUrl(url: string | undefined): AiService | null {
  if (!url) return null;
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  for (const s of AI_SERVICES) if (AI_SITES[s].hosts.some(h => host === h || host.endsWith(`.${h}`))) return s;
  return null;
}
export const aiServiceForHost = (host: string): AiService | null => aiServiceForUrl(`https://${host}/`);
