/**
 * Builds the exact ChatGPT request the extension sends for a page read by `live-sites.mjs --dump`, and turns
 * ChatGPT's reply back into the plan the extension would execute. Used to test the AI fill on real forms.
 *   npx vite-node eval/ai-prompts.ts build eval/results/ai-run
 *   npx vite-node eval/ai-prompts.ts plan eval/results/ai-run
 */
import fs from 'node:fs';
import path from 'node:path';
import { emptyApplyProfile, fillPrompt, pageFile, planFromReply, type PageSnapshot } from '../src/shared/apply';
import { extractJson } from '../src/parsers/json';
import { TEST_PROFILE } from './profile.mjs';

const [mode, dir] = process.argv.slice(2) as [string, string];
const profile = {
  ...emptyApplyProfile(),
  details: { email: TEST_PROFILE.email, phone: TEST_PROFILE.phone, city: 'Ghaziabad', country: 'India' },
};
for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.json') && !n.includes('.plan') && !n.startsWith('fill-'))) {
  const { scan, html } = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
  const page = { ...scan, frames: scan.frames ?? [] } as PageSnapshot;
  const base = name.replace(/\.json$/, '');
  if (mode === 'build') {
    const prompt = fillPrompt({
      page,
      background: TEST_PROFILE.background,
      roles: ['Product Manager'],
      profile,
      name: TEST_PROFILE.name,
      linkedinUrl: TEST_PROFILE.linkedinUrl,
      photo: false,
    });
    const file = pageFile({ page, html, background: TEST_PROFILE.background, profile, name: TEST_PROFILE.name });
    fs.writeFileSync(path.join(dir, `${base}.prompt.txt`), prompt);
    fs.writeFileSync(path.join(dir, `${base}.file.txt`), file.text);
    console.log(base, 'fields', page.form.length, 'prompt', prompt.length, 'file', file.text.length);
  } else {
    const replyPath = path.join(dir, `${base}.reply.txt`);
    if (!fs.existsSync(replyPath)) continue;
    const plan = planFromReply(extractJson(fs.readFileSync(replyPath, 'utf8')), page.form, profile, false, [], [], TEST_PROFILE.background);
    fs.writeFileSync(path.join(dir, `${base}.plan.json`), JSON.stringify(plan, null, 1));
    const fillable = page.form.filter(f => !['password', 'captcha', 'otp'].includes(f.sensitive ?? ''));
    const covered = new Set([...plan.fill.map(f => f.id), ...plan.files.map(f => f.id)]);
    const missed = fillable.filter(f => !covered.has(f.id));
    console.log(
      base,
      `answered ${covered.size}/${fillable.length}`,
      'asked',
      plan.ask.length,
      'missed:',
      missed.map(f => `${f.label}${f.required ? '*' : ''}`).join(' | '),
    );
  }
}
