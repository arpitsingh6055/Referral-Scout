import type { AiPriority } from '../../shared/ai-budget';
import type { AiService, ApiProvider } from '../../shared/ai-sites';

export type { AiService, ApiProvider };

/** What a question is for. It names the saved task, decides budgets, and keeps two kinds of question apart. */
export type AiJobKind =
  'BUILD_DOSSIER' | 'WRITE_INVITATION_NOTE' | 'WRITE_ACCEPTANCE_FOLLOWUP' | 'FILL_APPLICATION' | 'RANK_JOBS' | 'LEGACY';

/** The person's own API key for one provider. Only ever kept on this device. */
export interface ApiConfig {
  provider: ApiProvider;
  key: string;
  model: string;
}

/** One earlier turn of the same conversation, sent to an API that keeps no conversation of its own. */
export interface AiTurn {
  role: 'user' | 'assistant';
  text: string;
}

/**
 * Why an API call failed, the same for every provider. The router acts on the code (a rate limit starts a cooldown),
 * never on the wording, which each provider writes differently.
 */
export type AiErrorCode =
  | 'auth'
  | 'billing'
  | 'permission'
  | 'rate_limit'
  | 'not_found'
  | 'overloaded'
  | 'server'
  | 'timeout'
  | 'refused'
  | 'blocked'
  | 'bad_request'
  | 'too_large'
  | 'network'
  | 'empty';
export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'AiError';
  }
}

export interface AskTraceInfo {
  transport: 'api' | 'chatgpt-web' | 'gemini-web' | 'claude-web';
  model: string;
  mode: 'api-reasoning' | 'api-standard' | `${AiService}-thinking` | `${AiService}-instant`;
  thinking: boolean;
  promptChars: number;
  estimatedTokens: number;
  rawResponse: string;
  durationMs: number;
  error?: string;
}

export interface AskLimits {
  startMs?: number;
  totalMs?: number;
  onStage?: (stage: string) => void;
  thinking?: boolean;
  priority?: AiPriority;
  onTrace?: (info: AskTraceInfo) => void;
  /** Developer mode: the application run and step this call belongs to, and what it is for. */
  dev?: { run?: string; step?: number; title?: string };
}
