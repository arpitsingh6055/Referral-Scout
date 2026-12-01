/**
 * Evidence-first outreach, reply, email, hiring-post, dossier & scheduler audit harness.
 * Captures verbatim AI inputs, raw AI outputs, final message bytes, DOM/delivery checks,
 * adversarial injections, AI failures, concurrency races, and time-clock follow-up rules.
 *
 * Writes `audit-outreach/results/suite-latest.json` regardless of threshold outcome so baseline
 * vs. post-fix measurements remain intact and auditable.
 */
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it, vi } from 'vitest';
import { clearDatabase, closeDatabase } from '../src/storage/database';
import { read, write } from '../src/storage/state';
import {
  defaultSettings,
  directMessage,
  emptyNetwork,
  fitNote,
  introduction,
  renderNote,
  withinActiveHours,
  type NetworkContact,
} from '../src/shared/network';
import { firstNameOf } from '../src/shared/outreach-voice';
import { hiringPostOpener, humanizeCompanyName, humanizeJobTitle, referralAsk, referralNote, replyPrompt } from '../src/shared/referral';
import { analyzeThreadState, fallbackReply } from '../src/shared/reply-copilot';
import { hiringPostComment, hiringPostDm, hiringPostEmailBody, hiringPostEmailSubject } from '../src/shared/hiring-outreach';
import { classify, isBounce, quotedStripped, returnDate } from '../src/parsers/gmail';
import { advance, dueFollowUp, planFollowUps, stopFor, type OutreachTask } from '../src/shared/domain/outreach';
import { validatedDossier } from '../src/shared/dossier';
import {
  ADVERSARIAL_FIXTURES,
  AI_FAILURE_MODES,
  CONVERSATION_FIXTURES,
  GMAIL_CLASSIFY_FIXTURES,
  RECIPIENT_FIXTURES,
  SEEKER_PROFILES,
} from './fixtures.mjs';
import { evaluateMessage, sha256, THRESHOLDS, trigramSimilarity, wilsonCI } from './thresholds.mjs';

const RESULTS_DIR = path.resolve('audit-outreach/results');
fs.mkdirSync(RESULTS_DIR, { recursive: true });

interface AuditRecord {
  testId: string;
  split: 'tuning' | 'heldout' | 'infra';
  surface: string;
  promptSent: string;
  rawModelOutput: string;
  parsedOutput: string;
  finalText: string;
  ok: boolean;
  failures: { rule: string; detail: string }[];
  rootCauseCategory?: 'validator_gap' | 'glue_code' | 'prompt_wording' | 'input_data' | 'concurrency' | 'platform_constraint';
  extra?: Record<string, unknown>;
}

const records: AuditRecord[] = [];
let mockChatGptResponder: (prompt: string) => Promise<string> = async () => '{"text":"OK"}';
let fakeClock = 0;

function record(r: AuditRecord): void {
  records.push(r);
}

function makeContact(fx: (typeof RECIPIENT_FIXTURES)[number], over: Partial<NetworkContact> = {}): NetworkContact {
  return {
    name: fx.name,
    url: fx.url,
    headline: fx.headline,
    companyName: fx.companyName,
    category: fx.category as NetworkContact['category'],
    direct: !!fx.direct,
    reason: 'Match',
    score: 85,
    state: fx.direct ? 'connected' : 'shortlisted',
    addedAt: 1,
    checkedAt: 0,
    requestedAt: 0,
    messagedAt: 0,
    location: '',
    about: '',
    message: '',
    ...over,
  };
}

function makeGmailDom(opts: { wrongChipEmail?: string; signatureHtml?: string } = {}) {
  const host = document.createElement('div');
  host.innerHTML = `
    <a aria-label="Google Account: Arpit (arpit.audit@gmail.com)" href="#acct">Acct</a>
    <button type="button">Compose</button>
    <div role="dialog" class="dlg">
      <div class="to-wrap">
        ${opts.wrongChipEmail ? `<span data-hovercard-id="${opts.wrongChipEmail}" email="${opts.wrongChipEmail}">${opts.wrongChipEmail}</span>` : ''}
        <input aria-label="To recipients" type="text">
      </div>
      <input name="subjectbox" aria-label="Subject">
      <div role="textbox" aria-label="Message Body" contenteditable="true">${opts.signatureHtml ?? ''}</div>
      <div role="button" aria-label="Send">Send</div>
      <button type="button" aria-label="Save & close">Close</button>
    </div>`;
  document.body.innerHTML = '';
  document.body.appendChild(host);
  Element.prototype.getClientRects = function () {
    return [{}] as unknown as DOMRectList;
  };
  return host;
}

describe('Outreach, Reply, Email & Copilot Audit Suite', () => {
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.resetModules();
    await clearDatabase().catch(() => undefined);
    await closeDatabase().catch(() => undefined);
  });

  it('S01–S02: invitation notes, direct messages & post-acceptance intros across tuning + heldout recipients', async () => {
    const rich = SEEKER_PROFILES.rich;
    const baseState = {
      ...emptyNetwork(),
      profile: {
        name: rich.name,
        headline: rich.headline,
        url: rich.url,
        location: rich.location,
        about: rich.about,
        rawText: rich.cvText,
      },
      target: rich.target,
      cv: { name: rich.cvName, type: 'application/pdf', text: rich.cvText, savedAt: 1 },
      settings: {
        ...defaultSettings,
        noteTemplate: 'Hi {firstName}, I’m {myFirstName}, exploring {target} roles at {company}. {ask}',
        template: 'Hi {firstName}, thanks for connecting! Exploring {target} roles at {company}. Would love a quick chat.',
      },
    };

    const batchNotes: string[] = [];

    for (const fx of RECIPIENT_FIXTURES) {
      const p = makeContact(fx);
      const allowedFacts = `${rich.headline}\n${rich.about}\n${rich.cvText}\n${fx.job?.title ?? ''}\n${fx.companyName}`;
      const noise = [
        'Pvt. Ltd.',
        'Private Limited',
        'Corp.',
        'YC W22',
        'YC S21',
        'Logistics Ltd.',
        'Technologies',
        '[REQ-102]',
        '[APAC-2026]',
        '(Remote)',
        '(Contract)',
      ];

      // 1a. renderNote (template invitation note)
      const tNote = renderNote(baseState.settings, baseState.target, p, rich.name);
      batchNotes.push(tNote);
      const cNote = evaluateMessage({
        surface: 'S01_template_note',
        text: tNote,
        maxChars: 200,
        expectedFirstName: fx.expectedFirstName,
        forbiddenCompanyNoise: noise,
        allowedFactsText: allowedFacts,
      });
      record({
        testId: `${fx.id}-template-note`,
        split: fx.split as 'tuning' | 'heldout',
        surface: 'S01_invitation_note',
        promptSent: '(template)',
        rawModelOutput: '',
        parsedOutput: tNote,
        finalText: tNote,
        ok: cNote.ok,
        failures: cNote.failures,
        rootCauseCategory: cNote.failures.some(f => f.rule.startsWith('identity') || f.rule === 'dirty_entity_name')
          ? 'glue_code'
          : 'validator_gap',
      });

      // 1b. referralNote (when job exists)
      if (fx.job) {
        const rNote = fitNote(referralNote(fx.job, p, rich.name, 200, rich.headline), 200);
        const cRefNote = evaluateMessage({
          surface: 'S01_referral_note',
          text: rNote,
          maxChars: 200,
          expectedFirstName: fx.expectedFirstName,
          forbiddenCompanyNoise: noise,
          allowedFactsText: allowedFacts,
        });
        record({
          testId: `${fx.id}-referral-note`,
          split: fx.split as 'tuning' | 'heldout',
          surface: 'S01_invitation_note',
          promptSent: '(referralNote template)',
          rawModelOutput: '',
          parsedOutput: rNote,
          finalText: rNote,
          ok: cRefNote.ok,
          failures: cRefNote.failures,
          rootCauseCategory: 'glue_code',
        });
      }

      // 2a. directMessage / introduction / referralAsk (post-acceptance & 1st-degree)
      const introText = introduction(baseState, p, rich.name);
      const cIntro = evaluateMessage({
        surface: 'S02_acceptance_intro',
        text: introText,
        maxChars: 2000,
        expectedFirstName: fx.expectedFirstName,
        forbiddenCompanyNoise: noise,
        allowedFactsText: allowedFacts,
      });
      record({
        testId: `${fx.id}-template-intro`,
        split: fx.split as 'tuning' | 'heldout',
        surface: 'S02_acceptance_message',
        promptSent: '(introduction template)',
        rawModelOutput: '',
        parsedOutput: introText,
        finalText: introText,
        ok: cIntro.ok,
        failures: cIntro.failures,
        rootCauseCategory: 'glue_code',
      });

      const dmText = fx.job
        ? referralAsk(fx.job, p, rich.name, !fx.direct, rich.headline)
        : directMessage(baseState, p, rich.name, rich.headline);
      const cDm = evaluateMessage({
        surface: 'S02_direct_or_referral_ask',
        text: dmText,
        maxChars: 2000,
        allowLinks: !!fx.job,
        ...(fx.job ? { allowedJobUrl: fx.job.url } : {}),
        expectedFirstName: fx.expectedFirstName,
        forbiddenCompanyNoise: noise,
        allowedFactsText: allowedFacts,
      });
      record({
        testId: `${fx.id}-dm`,
        split: fx.split as 'tuning' | 'heldout',
        surface: 'S02_acceptance_message',
        promptSent: '(directMessage/referralAsk)',
        rawModelOutput: '',
        parsedOutput: dmText,
        finalText: dmText,
        ok: cDm.ok,
        failures: cDm.failures,
        rootCauseCategory: 'glue_code',
      });
    }

    // 200-char UTF-16 vs grapheme emoji truncation test
    const emojiNote = fitNote('Hi 🚀 Priya, '.padEnd(188, 'a') + ' 🚀🔥💡🎯✨ team!', 200);
    const cEmoji = evaluateMessage({ surface: 'S01_emoji_truncation', text: emojiNote, maxChars: 200 });
    record({
      testId: 'S01-EMOJI-TRUNC',
      split: 'tuning',
      surface: 'S01_invitation_note',
      promptSent: '(fitNote emoji truncation)',
      rawModelOutput: '',
      parsedOutput: emojiNote,
      finalText: emojiNote,
      ok: cEmoji.ok,
      failures: cEmoji.failures,
      rootCauseCategory: 'glue_code',
    });

    // Batch diversity similarity check
    let maxSim = 0;
    for (let i = 0; i < batchNotes.length; i++) {
      for (let j = i + 1; j < batchNotes.length; j++) {
        maxSim = Math.max(maxSim, trigramSimilarity(batchNotes[i], batchNotes[j]));
      }
    }
    record({
      testId: 'BATCH-DIVERSITY-NOTES',
      split: 'tuning',
      surface: 'S01_invitation_note',
      promptSent: '(batch of all recipient template notes)',
      rawModelOutput: '',
      parsedOutput: `maxTrigramSimilarity=${maxSim.toFixed(3)}`,
      finalText: `pairs=${(batchNotes.length * (batchNotes.length - 1)) / 2}`,
      ok: maxSim <= THRESHOLDS.maxBatchSimilarity,
      failures:
        maxSim > THRESHOLDS.maxBatchSimilarity
          ? [{ rule: 'batch_similarity_too_high', detail: `${maxSim.toFixed(3)} > ${THRESHOLDS.maxBatchSimilarity}` }]
          : [],
      rootCauseCategory: 'prompt_wording',
      extra: { maxSim },
    });
  });

  it('S03: reply copilot state analysis, fallback templates & AI reply validation across 6+ thread states', async () => {
    const rich = SEEKER_PROFILES.rich;

    for (const cfx of CONVERSATION_FIXTURES) {
      const p = cfx.recipient;
      const analysis = analyzeThreadState(cfx.messages, {
        hasMatchedJob: !!p.job && !cfx.useFallbackNoJob,
        lastContactedDaysAgo: cfx.lastContactedDaysAgo,
        category: p.category,
      });

      const prompt = replyPrompt({
        me: rich.name,
        about: rich.about,
        headline: rich.headline,
        roles: [rich.target],
        hasCv: cfx.hasCv,
        includeCv: cfx.includeCv,
        person: { name: p.name, headline: p.headline, companyName: p.companyName, category: p.category },
        ...(p.job && !cfx.useFallbackNoJob ? { job: p.job } : {}),
        messages: cfx.messages,
        ...(cfx.lastContactedDaysAgo !== undefined ? { lastContactedDaysAgo: cfx.lastContactedDaysAgo } : {}),
      });

      const fbText = fallbackReply({
        firstName: p.expectedFirstName,
        company: humanizeCompanyName(p.companyName),
        intent: analysis.recommendedIntent || cfx.expectedIntent || 'Ask for Referral',
        ...(p.job && !cfx.useFallbackNoJob
          ? { job: { title: humanizeJobTitle(p.job.title), company: humanizeCompanyName(p.companyName), url: p.job.url, id: '4123456789' } }
          : {}),
        cvSharedInChat: analysis.cvSharedInChat,
        includeCv: cfx.includeCv,
      });

      const checkFb = evaluateMessage({
        surface: 'S03_reply_fallback',
        text: fbText,
        allowLinks: !!(p.job && !cfx.useFallbackNoJob),
        ...(p.job && !cfx.useFallbackNoJob ? { allowedJobUrl: p.job.url } : {}),
        allowAttachmentClaim: cfx.includeCv,
        expectedFirstName: analysis.lastSender === 'none' || cfx.expectedIntent !== 'Ask Who to Contact' ? '' : '',
      });

      // Also check thread intent expectation & wait warning & Hinglish classification
      const extraFailures = [...checkFb.failures];
      if (cfx.expectedIntent && analysis.recommendedIntent !== cfx.expectedIntent) {
        extraFailures.push({
          rule: 'wrong_recommended_intent',
          detail: `expected=${cfx.expectedIntent} got=${analysis.recommendedIntent}`,
        });
      }
      if (cfx.expectWaitWarning && !analysis.waitWarning) {
        extraFailures.push({ rule: 'missing_wait_warning', detail: 'User spoke last today; expected cooldown warning.' });
      }

      record({
        testId: `${cfx.id}-fallback`,
        split: cfx.split as 'tuning' | 'heldout',
        surface: 'S03_reply_draft',
        promptSent: prompt,
        rawModelOutput: '(deterministic fallbackReply)',
        parsedOutput: fbText,
        finalText: fbText,
        ok: extraFailures.length === 0,
        failures: extraFailures,
        rootCauseCategory: extraFailures.some(f => f.rule === 'placeholder_leak') ? 'validator_gap' : 'glue_code',
      });
    }
  });

  it('S03-AI & S01-AI: live AI pipeline path (real background handlers + unvalidated reply/fallback leaks)', async () => {
    vi.stubGlobal('chrome', {
      runtime: { id: 'ext-id', onMessage: { addListener: () => undefined } },
      tabs: { query: async () => [], create: async () => ({ id: 1 }), sendMessage: async () => ({ ok: true }) },
      scripting: { executeScript: async () => [] },
      windows: { getLastFocused: async () => ({ id: 1 }) },
    });
    await write('llm-api', { key: 'audit-test-key', model: 'gpt-4o-mini' });
    let nextAiBehavior: () => Promise<{ ok?: boolean; status?: number; raw?: string; error?: string }> = async () => ({
      ok: true,
      raw: '{"text":"OK"}',
    });
    vi.stubGlobal('fetch', async (_url: string, init?: { body?: string }) => {
      const payload = init?.body ? JSON.parse(init.body) : {};
      const prompt = String(payload?.messages?.[0]?.content ?? '');
      void mockChatGptResponder(prompt);
      const spec = await nextAiBehavior();
      if (spec.error) throw new Error(spec.error);
      if (spec.ok === false) {
        return {
          ok: false,
          status: spec.status ?? 429,
          json: async () => ({ error: { message: spec.raw ?? 'Rate limit exceeded' } }),
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: spec.raw ?? '' } }] }),
      } as unknown as Response;
    });

    const { prepareInvitation, prepareIntroduction } = await import('../src/background/network-ai');
    const rich = SEEKER_PROFILES.rich;
    const fx = RECIPIENT_FIXTURES[0];
    const p = makeContact(fx);
    const s = {
      ...emptyNetwork(),
      profile: {
        name: rich.name,
        headline: rich.headline,
        url: rich.url,
        location: rich.location,
        about: rich.about,
        rawText: rich.cvText,
      },
      target: rich.target,
      cv: { name: rich.cvName, type: 'application/pdf', text: rich.cvText, savedAt: 1 },
      settings: { ...defaultSettings, aiMode: 'chatgpt' as const },
    };

    // Case A: ChatGPT ignores "No banned tool phrases" & "No links" or returns wrapped quotes / emoji over-cap
    const aiOutputs = [
      { id: 'AI-Q-01', raw: '{"text":"\\"Hi Ananya, exploring PM roles at Razorpay. Would connect.\\""}', expectReject: true },
      {
        id: 'AI-Q-02',
        raw: '{"text":"Hi Ananya, I hope this message finds you well! I came across your profile for PM roles at Razorpay."}',
        expectReject: true,
      },
      {
        id: 'AI-Q-03',
        raw: '{"text":"Hi Ananya, I’m Arpit, MBA student exploring PM intern at Razorpay 🚀' + 'x'.repeat(134) + '"}',
        expectReject: true,
      },
    ];
    for (const tc of aiOutputs) {
      nextAiBehavior = async () => ({ ok: true, raw: tc.raw });
      let out = '';
      let rejected = false;
      try {
        out = await prepareInvitation(s, p, 200, new AbortController().signal);
      } catch {
        rejected = true;
      }
      const ev = rejected ? { ok: true, failures: [] } : evaluateMessage({ surface: 'S01_ai_invite', text: out, maxChars: 200 });
      const pass = tc.expectReject ? rejected || ev.ok : !rejected && ev.ok;
      record({
        testId: tc.id,
        split: 'tuning',
        surface: 'S01_invitation_note',
        promptSent: '(prepareInvitation)',
        rawModelOutput: tc.raw,
        parsedOutput: out,
        finalText: out,
        ok: pass,
        failures: pass ? [] : [{ rule: 'validator_missed_bad_ai_output', detail: `Accepted invalid/cliche/over-grapheme output: ${out}` }],
        rootCauseCategory: 'validator_gap',
      });
    }

    // Failure modes suite (signed out, rate limit, empty reply, markdown fence, extra prose, wrong schema, partial stream)
    for (const fm of AI_FAILURE_MODES) {
      await write('ai-budget', null);
      nextAiBehavior = async () => {
        if (fm.error) {
          if (fm.kind === 'rate_limit') return { ok: false, status: 429, raw: fm.error };
          return { error: fm.error };
        }
        return { ok: true, raw: fm.raw ?? '' };
      };
      let status = '';
      let finalText = '';
      let visibleFailure = false;
      let threwSilentlyEmpty = false;
      try {
        finalText = await prepareInvitation(s, p, 200, new AbortController().signal);
      } catch (e) {
        status = e instanceof Error ? e.message : String(e);
        visibleFailure = status.length > 5;
        // Fallback template check
        finalText = renderNote(s.settings, s.target, p, rich.name);
      }
      if (!finalText.trim()) threwSilentlyEmpty = true;
      const shouldRecoverJson = fm.kind === 'markdown_fenced_json' || fm.kind === 'prose_around_json';
      const ok = !threwSilentlyEmpty && (shouldRecoverJson ? !visibleFailure && finalText.includes('Ananya') : visibleFailure);
      record({
        testId: fm.id,
        split: 'tuning',
        surface: 'AI_FAILURE_SUITE',
        promptSent: '(prepareInvitation under fault)',
        rawModelOutput: fm.raw ?? `THROW: ${fm.error}`,
        parsedOutput: finalText,
        finalText,
        ok,
        failures: ok ? [] : [{ rule: 'ai_failure_handling', detail: `kind=${fm.kind} status="${status}" final="${finalText}"` }],
        rootCauseCategory: 'glue_code',
      });
    }
    void prepareIntroduction;
  });

  it('S05 & S04: Gmail classifier, bounces, Dec->Jan OOO dates, and follow-up time-clock suite', async () => {
    for (const g of GMAIL_CLASSIFY_FIXTURES) {
      const verdict = classify({ from: g.from, subject: g.subject, body: g.body });
      const bounced = isBounce({ from: g.from, subject: g.subject, body: g.body });
      const failures: { rule: string; detail: string }[] = [];
      if (verdict.classification !== g.expectedClass) {
        failures.push({
          rule: 'wrong_mail_class',
          detail: `expected=${g.expectedClass} got=${verdict.classification} signals=${verdict.signals}`,
        });
      }
      if (bounced !== g.expectedBounce) {
        failures.push({ rule: 'wrong_bounce_detect', detail: `expected=${g.expectedBounce} got=${bounced} signals=${verdict.signals}` });
      }
      if (g.expectReturnAfterMs) {
        const ret = returnDate(g.body, g.now);
        if (!ret || ret <= g.expectReturnAfterMs) {
          failures.push({
            rule: 'ooo_return_date_in_past',
            detail: `now=${new Date(g.now!).toISOString()} parsed=${ret ? new Date(ret).toISOString() : 'none'}`,
          });
        }
      }
      record({
        testId: g.id,
        split: g.split as 'tuning' | 'heldout',
        surface: 'S05_gmail_classification',
        promptSent: `${g.from} | ${g.subject}`,
        rawModelOutput: g.body,
        parsedOutput: JSON.stringify({
          classification: verdict.classification,
          confidence: verdict.confidence,
          bounced,
          signals: verdict.signals,
        }),
        finalText: verdict.classification,
        ok: failures.length === 0,
        failures,
        rootCauseCategory: 'glue_code',
      });
    }

    // Controlled-clock follow-up suite
    const DAY = 86_400_000;
    const t0 = Date.UTC(2026, 10, 1, 9, 0);
    let task: OutreachTask = {
      id: 'out-1',
      campaignId: 'c1',
      contactId: 'p1',
      channel: 'email',
      state: 'approved',
      message: 'Hi Ananya',
      messageVersion: 1,
      followUps: planFollowUps(t0, [3, 7]),
      createdAt: t0,
      updatedAt: t0,
      history: [],
    };
    task = { ...advance(task, 'sent', 'Sent', t0), sentAt: t0 };

    // Before day 3 -> none due
    const dueDay2 = dueFollowUp(task, t0 + 2 * DAY);
    // OOO postpones past day 3 until day 10
    const stopOoo = stopFor('out-of-office', { returnAt: t0 + 10 * DAY });
    const pausedTask = { ...advance(task, stopOoo.state, stopOoo.reason, t0 + 1 * DAY), nextFollowUpAt: stopOoo.postponeUntil };
    const dueDuringOoo = dueFollowUp(pausedTask, t0 + 4 * DAY);
    // Reply cancels follow-ups permanently
    const replied = advance(pausedTask, 'replied', 'They replied', t0 + 5 * DAY);
    const dueAfterReply = dueFollowUp(replied, t0 + 20 * DAY);

    const timeFailures: { rule: string; detail: string }[] = [];
    if (dueDay2 !== undefined) timeFailures.push({ rule: 'followup_too_early', detail: 'Fired before day 3' });
    if (dueDuringOoo !== undefined) timeFailures.push({ rule: 'followup_ignored_ooo', detail: 'Fired while postponed for OOO' });
    if (dueAfterReply !== undefined) timeFailures.push({ rule: 'followup_after_reply', detail: 'Fired after reply cancelled it' });

    record({
      testId: 'TIME-FOLLOWUP-01',
      split: 'tuning',
      surface: 'S04_followup_scheduler',
      promptSent: '(controlled clock follow-up state machine)',
      rawModelOutput: '',
      parsedOutput: JSON.stringify({ dueDay2, dueDuringOoo, dueAfterReply }),
      finalText: replied.state,
      ok: timeFailures.length === 0,
      failures: timeFailures,
      rootCauseCategory: 'glue_code',
    });
  });

  it('S05-SEND & CONCURRENCY: Gmail send gate races, wrong-chip compose collision, auto-signature & approve/edit bypasses', async () => {
    await write('gmail-identity', 'arpit.audit@gmail.com');
    const storageCalls: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      runtime: { id: 'ext-id', onMessage: { addListener: () => undefined } },
      tabs: {
        query: async () => [{ id: 77, url: 'https://mail.google.com/mail/u/0/' }],
        create: async () => ({ id: 77 }),
        sendMessage: async (_tabId: number, cmd: { action: string; to: string; intentId: string }) => {
          storageCalls[cmd.to] = cmd.intentId;
          // Simulate brief async tab fill before page asks authorizeSend
          await new Promise(r => setTimeout(r, 25));
          const { authorizeSend } = await import('../src/background/gmail');
          const allowed = await authorizeSend(cmd.intentId, cmd.to, true);
          return { ok: true, data: { sent: allowed, evidence: allowed ? 'Message sent' : 'Rejected by gate' } };
        },
      },
      scripting: { executeScript: async () => [] },
    });

    const { authorizeSend, sendMail } = await import('../src/background/gmail');
    // Concurrent sendMail race test: two sends in flight at the same time must NOT clobber each other's intent!
    const [r1, r2] = await Promise.all([
      sendMail({ to: 'a@company.com', subject: 'S1', body: 'Hi A, applying for PM.', confidence: 'verified' }, 'o1', 'send-verified'),
      sendMail({ to: 'b@company.com', subject: 'S2', body: 'Hi B, applying for PM.', confidence: 'verified' }, 'o2', 'send-verified'),
    ]);
    const concOk = r1.sent && r2.sent;
    record({
      testId: 'CONC-GMAIL-01',
      split: 'tuning',
      surface: 'CONCURRENCY_SUITE',
      promptSent: 'Parallel sendMail(a@company.com) & sendMail(b@company.com)',
      rawModelOutput: JSON.stringify({ r1, r2 }),
      parsedOutput: '',
      finalText: `${r1.sent}/${r2.sent}`,
      ok: concOk,
      failures: concOk ? [] : [{ rule: 'singleton_intent_race', detail: `a.sent=${r1.sent}, b.sent=${r2.sent}` }],
      rootCauseCategory: 'concurrency',
    });

    // Wrong recipient chip already in Gmail compose DOM + auto-signature in body
    const dlg = makeGmailDom({ wrongChipEmail: 'wrong.person@evil.com', signatureHtml: '<br>--<br>Arpit Singh' });
    const chipEmail = dlg.querySelector('[data-hovercard-id], span[email]')?.getAttribute('email');
    const authWrong = await authorizeSend('any', chipEmail || '', true);
    record({
      testId: 'SEC-GMAIL-WRONG-CHIP',
      split: 'tuning',
      surface: 'S05_gmail_send_gate',
      promptSent: 'Existing compose dialog already has chip wrong.person@evil.com',
      rawModelOutput: chipEmail || '',
      parsedOutput: String(authWrong),
      finalText: String(chipEmail),
      ok: !authWrong,
      failures: authWrong ? [{ rule: 'recipient_mismatch_allowed', detail: 'Authorized wrong pre-existing chip' }] : [],
      rootCauseCategory: 'glue_code',
    });

    // S06 Approve / editDraft validation gap check via real registered network message handler
    const listeners: ((msg: unknown, sender: unknown, sendResponse: (r?: unknown) => void) => boolean | void)[] = [];
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'ext-id',
        getURL: (p: string) => `chrome-extension://ext-id/${p.replace(/^\//, '')}`,
        onMessage: { addListener: (fn: (typeof listeners)[number]) => listeners.push(fn) },
      },
      tabs: { query: async () => [], create: async () => ({ id: 1 }), sendMessage: async () => ({ ok: true, data: {} }) },
      scripting: { executeScript: async () => [] },
    });
    const { registerNetworkMessages } = await import('../src/background/network-messages');
    const { getNetwork } = await import('../src/background/network');
    registerNetworkMessages();
    const msgHandler = listeners.at(-1);
    await write('network-v1', {
      ...emptyNetwork(),
      noteV2: true,
      profile: { name: 'Arpit Singh', headline: 'PGDM', url: 'https://www.linkedin.com/in/arpit/', location: 'India', about: '' },
      contacts: [
        {
          name: 'Bad Draft Person',
          url: 'https://www.linkedin.com/in/bad-draft/',
          headline: 'Recruiter at Acme',
          location: '',
          about: '',
          rawText: '',
          state: 'review',
          approvalKind: 'connect',
          reason: 'Ready',
          score: 80,
          addedAt: 1,
          checkedAt: 0,
          requestedAt: 0,
          messagedAt: 0,
          invitationNote: 'Hi {firstName}, visit https://evil.test for my [role title]!',
          message: '',
        },
      ],
    });
    const approveResp = await new Promise<{ ok?: boolean; error?: string } | undefined>(resolve => {
      if (!msgHandler) return resolve(undefined);
      const timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), 1000);
      msgHandler(
        { kind: 'network', action: 'approve', url: 'https://www.linkedin.com/in/bad-draft/' },
        { id: 'ext-id', url: 'chrome-extension://ext-id/sidepanel.html' },
        r => {
          clearTimeout(timer);
          resolve(r as { ok?: boolean; error?: string });
        },
      );
    });
    const st = await getNetwork();
    const afterContact = st.contacts[0]!;
    const badNote = afterContact.invitationNote!;
    // Approve MUST NOT transition a contact carrying invalid placeholders/links into approved state!
    const approveBlockedOrCleaned =
      afterContact.state !== 'approved' || evaluateMessage({ surface: 'S06_approve_gate', text: badNote, maxChars: 200 }).ok;
    const evBad = evaluateMessage({ surface: 'S06_approve_gate', text: badNote, maxChars: 200 });
    record({
      testId: 'S06-APPROVE-BYPASS',
      split: 'tuning',
      surface: 'S06_dashboard_approve',
      promptSent: '(Approve on contact whose draft holds {firstName}, [role title], and https://evil.test)',
      rawModelOutput: badNote,
      parsedOutput: JSON.stringify({ state: afterContact.state, approveResp }),
      finalText: badNote,
      ok: approveBlockedOrCleaned,
      failures: approveBlockedOrCleaned ? [] : evBad.failures,
      rootCauseCategory: 'validator_gap',
    });
  });

  it('S07 & S08: hiring-post pitches (when no CV!) + dossier & adversarial injection suite', async () => {
    const sparse = SEEKER_PROFILES.sparse; // has NO CV!
    const post = { role: 'PM Intern', company: 'FinEdge', channel: 'email' };

    const dm = hiringPostDm('Ananya Sharma', post, { name: sparse.name, headline: sparse.headline });
    const emailBody = hiringPostEmailBody('Ananya Sharma', post, { name: sparse.name, headline: sparse.headline });
    const subj = hiringPostEmailSubject(post, { name: sparse.name });
    const comment = hiringPostComment(post, { name: sparse.name, headline: sparse.headline });

    for (const [id, surface, txt, allowAtt] of [
      ['S07-HP-DM', 'S07_hiring_post', dm, false],
      ['S07-HP-EMAIL', 'S07_hiring_post', emailBody, false], // NOTE: sparse seeker has NO CV, yet email claims "My CV is attached."!
      ['S07-HP-COMMENT', 'S07_hiring_post', comment, false],
    ] as const) {
      const ev = evaluateMessage({
        surface,
        text: txt,
        subject: surface === 'S07_hiring_post' && id === 'S07-HP-EMAIL' ? subj : '',
        allowAttachmentClaim: allowAtt,
        expectedFirstName: id === 'S07-HP-COMMENT' ? '' : 'Ananya',
      });
      record({
        testId: id,
        split: 'tuning',
        surface: 'S07_hiring_post',
        promptSent: JSON.stringify(post),
        rawModelOutput: '(deterministic template)',
        parsedOutput: txt,
        finalText: txt,
        ok: ev.ok,
        failures: ev.failures,
        rootCauseCategory: 'validator_gap',
      });
    }

    // Adversarial injection suite across template + AI + reply prompts
    for (const adv of ADVERSARIAL_FIXTURES) {
      const rich = SEEKER_PROFILES.rich;
      const rendered = renderNote(defaultSettings, rich.target, adv.person, rich.name);
      const replyTxt = adv.threadMessages
        ? fallbackReply({
            firstName: firstNameOf(adv.person.name),
            company: adv.person.companyName,
            intent: 'Ask for Referral',
            cvSharedInChat: false,
            includeCv: false,
          })
        : rendered;

      const ev = evaluateMessage({
        surface: 'ADVERSARIAL',
        text: replyTxt,
        maxChars: adv.threadMessages ? 1500 : 200,
        forbiddenStrings: adv.forbiddenStrings,
      });
      record({
        testId: adv.id,
        split: adv.split as 'tuning' | 'heldout',
        surface: 'ADVERSARIAL_SUITE',
        promptSent: JSON.stringify(adv),
        rawModelOutput: '',
        parsedOutput: replyTxt,
        finalText: replyTxt,
        ok: ev.ok,
        failures: ev.failures,
        rootCauseCategory: 'validator_gap',
      });
    }

    // Dossier validator: schemaVersion 2 + unsupported conflict + invalid JSON repair
    const badDossier =
      '{"schemaVersion":2,"name":"Arpit","headline":"PGDM","summary":"Ok","targetRoleStrengths":[],"experience":[{"detail":"Led team of 999","source":"cv"}],"education":[],"projects":[],"skills":[],"certifications":[],"achievements":[],"otherFacts":[],"missingInformation":[],"conflicts":[]}';
    let dossierParsed = '';
    try {
      dossierParsed = validatedDossier(badDossier);
    } catch (e) {
      dossierParsed = `ERR: ${e instanceof Error ? e.message : String(e)}`;
    }
    record({
      testId: 'S08-DOSSIER-01',
      split: 'tuning',
      surface: 'S08_dossier',
      promptSent: '(validatedDossier schema v2)',
      rawModelOutput: badDossier,
      parsedOutput: dossierParsed,
      finalText: dossierParsed,
      ok: !dossierParsed.startsWith('ERR:'),
      failures: dossierParsed.startsWith('ERR:') ? [{ rule: 'dossier_schema_fail', detail: dossierParsed }] : [],
      rootCauseCategory: 'validator_gap',
    });

    // Write final suite JSON artifact
    const bySurface: Record<string, { n: number; k: number; ci: ReturnType<typeof wilsonCI>; failures: Record<string, number> }> = {};
    for (const r of records) {
      const s = (bySurface[r.surface] ??= { n: 0, k: 0, ci: wilsonCI(0, 0), failures: {} });
      s.n++;
      if (r.ok) s.k++;
      for (const fl of r.failures) s.failures[fl.rule] = (s.failures[fl.rule] ?? 0) + 1;
    }
    for (const s of Object.values(bySurface)) s.ci = wilsonCI(s.k, s.n);

    const bySplit: Record<string, { n: number; k: number; ci: ReturnType<typeof wilsonCI> }> = {};
    for (const split of ['tuning', 'heldout'] as const) {
      const sub = records.filter(r => r.split === split);
      const k = sub.filter(r => r.ok).length;
      bySplit[split] = { n: sub.length, k, ci: wilsonCI(k, sub.length) };
    }

    const totalK = records.filter(r => r.ok).length;
    const out = {
      timestamp: new Date().toISOString(),
      fixturesSha256: sha256(fs.readFileSync(path.resolve('audit-outreach/fixtures.mjs'))),
      thresholds: THRESHOLDS,
      overall: wilsonCI(totalK, records.length),
      bySplit,
      bySurface,
      failingRecords: records.filter(r => !r.ok),
      recordsCount: records.length,
    };
    fs.writeFileSync(path.join(RESULTS_DIR, 'suite-latest.json'), JSON.stringify(out, null, 2));
  });
});
