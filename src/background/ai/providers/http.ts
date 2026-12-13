/** What every API client shares: one POST, network failures and HTTP statuses turned into the same error codes. */
import { AiError, type AiErrorCode } from '../types';

export function codeForStatus(status: number): AiErrorCode {
  if (status === 401) return 'auth';
  if (status === 402) return 'billing';
  if (status === 403) return 'permission';
  if (status === 404) return 'not_found';
  if (status === 408 || status === 504) return 'timeout';
  if (status === 413) return 'too_large';
  if (status === 429) return 'rate_limit';
  if (status === 529 || status === 503) return 'overloaded';
  if (status >= 500) return 'server';
  return 'bad_request';
}
const HINT: Record<AiErrorCode, string> = {
  auth: 'The API key was not accepted.',
  billing: 'The API account has no credit left.',
  permission: 'This API key may not use that model.',
  rate_limit: 'The API rate or spending limit was reached.',
  not_found: 'That model name was not found.',
  overloaded: 'The API is overloaded right now. Try again in a few minutes.',
  server: 'The API had an internal error. Try again.',
  timeout: 'The API took too long to answer.',
  refused: 'The model declined to answer this request.',
  blocked: 'The request was blocked by the provider’s safety filter.',
  bad_request: 'The API did not accept the request.',
  too_large: 'The request is too large for this API.',
  network: 'The API could not be reached.',
  empty: 'The API returned no text.',
};
export const hint = (code: AiErrorCode): string => HINT[code];

export async function postJson(
  label: string,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
  readError: (json: unknown) => string,
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    const host = new URL(url).host;
    throw new AiError('network', `The ${label} could not be reached. Check your connection, and that access to ${host} was allowed.`);
  }
  if (!res.ok) {
    let detail = '';
    try {
      detail = readError(await res.json());
    } catch {
      /* no body */
    }
    const code = codeForStatus(res.status);
    const lead = code === 'bad_request' || code === 'server' ? `The ${label} answered with error ${res.status}.` : HINT[code];
    throw new AiError(code, `${lead} ${detail}`.trim().slice(0, 300), res.status);
  }
  try {
    return await res.json();
  } catch {
    throw new AiError('empty', `The ${label} returned no readable answer.`);
  }
}
