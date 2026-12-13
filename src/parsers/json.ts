export function extractJson(reply: string): unknown {
  if (reply.length > 100000) throw new Error('Reply exceeds the parsing limit');
  const clean = reply.replace(/\uE200[^\uE201]*\uE201/g, '').trim();
  try {
    return firstObject(clean);
  } catch (e) {
    // Claude's and Gemini's websites show a JSON answer written as plain text (not in a code block) with “curly”
    // quotes, so the page holds {“open”:[]…} instead of {"open":[]…}. Read it again with its quotes made straight.
    if (!/[\u201C\u201D]/.test(clean)) throw e;
    return firstObject(straightenQuotes(clean));
  }
}

function firstObject(clean: string): unknown {
  const fence = /```(?:json)?\s*\n?([\s\S]*?)```/i.exec(clean);
  const input = (fence?.[1] ?? clean).trim();
  if (input.startsWith('[')) throw new Error('Expected a JSON object, not an array');
  const start = input.indexOf('{');
  if (start < 0) throw new Error('No JSON object found');
  let depth = 0,
    quoted = false,
    escaped = false;
  for (let i = start; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      const result: unknown = JSON.parse(input.slice(start, i + 1));
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Expected an object');
      return result;
    }
  }
  throw new Error('Truncated JSON object');
}

const CURLY = new Set(['\u201C', '\u201D']);
/**
 * Turns the curly quotes that delimit JSON strings back into straight ones. A curly quote outside a string opens one;
 * inside a string it closes it only where JSON allows a string to end (before `:`, `,`, `}` or `]`), so a quotation
 * inside a value, such as “Top 15” in a sentence, stays as it was written.
 */
export function straightenQuotes(text: string): string {
  let out = '',
    open: '' | 'straight' | 'curly' = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (!open) {
      if (c === '"') open = 'straight';
      else if (CURLY.has(c)) {
        out += '"';
        open = 'curly';
        continue;
      }
      out += c;
      continue;
    }
    if (c === '\\') {
      out += c + (text[i + 1] ?? '');
      i++;
      continue;
    }
    if (open === 'straight') {
      if (c === '"') open = '';
      out += c;
      continue;
    }
    if (CURLY.has(c) || c === '"') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j]!)) j++;
      if (j >= text.length || /[:,}\]]/.test(text[j]!)) {
        out += '"';
        open = '';
      } else out += c === '"' ? '\\"' : c;
      continue;
    }
    out += c;
  }
  return out;
}
