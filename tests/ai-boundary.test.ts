/**
 * The AI layer's boundary: features ask `askAi` in src/background/ai and nothing else. Only that folder talks to an
 * AI site or API, so a new provider or a change to one never reaches into apply, network or workspace code.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { expect, it } from 'vitest';

const root = join(__dirname, '..', 'src');
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.ts$/.test(name) ? [path] : [];
  });
const all = files(root).map(path => ({ path: relative(root, path).split(sep).join('/'), text: readFileSync(path, 'utf8') }));
// The AI budget is part of the layer (the gateway checks it on every ask); it reads the saved key from config directly
// because importing the gateway from it would be circular.
const inLayer = (p: string) => p.startsWith('background/ai/') || p === 'background/ai-budget-store.ts';
// The page side: the driver and the shared site list that both halves read.
const pageSide = new Set(['content/network-ai.ts', 'content/ai-sites.ts', 'shared/ai-sites.ts']);

it('only the AI layer calls an AI API', () => {
  const offenders = all.filter(
    f =>
      !inLayer(f.path) && !pageSide.has(f.path) && /api\.openai\.com|generativelanguage\.googleapis\.com|api\.anthropic\.com/.test(f.text),
  );
  expect(offenders.map(f => f.path)).toEqual([]);
});

it('only the AI layer sends tasks to an AI website', () => {
  const offenders = all.filter(f => !inLayer(f.path) && !pageSide.has(f.path) && /kind:\s*'network\.ai'/.test(f.text));
  expect(offenders.map(f => f.path)).toEqual([]);
});

it('features import the AI layer through its front door, never its parts', () => {
  const offenders = all.filter(f => !inLayer(f.path) && /from '[./]*(background\/)?ai\/(web-chat|providers|config|types)/.test(f.text));
  expect(offenders.map(f => f.path)).toEqual([]);
});

it('every AI site has a page driver and every driver a site', async () => {
  const { AI_SERVICES } = await import('../src/shared/ai-sites');
  const { DRIVERS } = await import('../src/content/ai-sites');
  expect(Object.keys(DRIVERS).sort()).toEqual([...AI_SERVICES].sort());
});
