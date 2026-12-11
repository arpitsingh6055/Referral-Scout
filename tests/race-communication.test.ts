/**
 * Unit & benchmark tests for the RACE Communication Engine (`src/shared/race.ts`)
 * and its integrations across `reply-copilot.ts`, `referral.ts`, `jobsearch.ts`,
 * `outreach-validator.ts`, and `network-ai.ts`.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  PLATFORM_LIMITS,
  RACE_FRAMEWORK,
  buildRaceContext,
  classifyRecipientType,
  deriveLengthStrategy,
  extractOpenQuestions,
  formatRaceBlock,
  withinHistoryBudget,
} from '../src/shared/race';
import { REPLY_INTENTS, analyzeThreadState, fallbackReply } from '../src/shared/reply-copilot';
import { replyPrompt } from '../src/shared/referral';
import { companyPlanPrompt, planFromReply, planPrompt, strategiesFromReply } from '../src/shared/jobsearch';
import { validateOutboundMessage } from '../src/shared/outreach-validator';

const YASH_JAIN_THREAD = [
  { mine: true, text: 'Hi Yash, thanks for connecting! Saw what your team is building and exploring summer PM internships.' },
  { mine: false, text: 'Hey! Good to connect.' },
  {
    mine: false,
    text: [
      'Before we set up a call, could you help with a few quick questions?',
      '1) What relevant product / execution experience have you had so far?',
      '2) What duration works for the internship, and are you open to full-time conversion later?',
      '3) What stipend expectation do you have?',
      '4) When is your earliest joining date?',
      '5) This role is onsite in Gurgaon 5 days/week — are you comfortable with that?',
    ].join('\n'),
  },
];

describe('RACE framework canonical intelligence & perception', () => {
  it('defines a consistent four-pillar RACE model and authentic platform limits', () => {
    expect(RACE_FRAMEWORK.R).toContain('Relationship');
    expect(RACE_FRAMEWORK.A).toContain('Aim');
    expect(RACE_FRAMEWORK.C).toContain('Context');
    expect(RACE_FRAMEWORK.E).toContain('Execution');
    expect(PLATFORM_LIMITS.linkedinInviteFree).toBe(200);
    expect(PLATFORM_LIMITS.linkedinInvitePremium).toBe(300);
    expect(PLATFORM_LIMITS.linkedinMessage).toBe(8000);
    expect(PLATFORM_LIMITS.gmailBody).toBe(20000);
  });

  it('classifies recipient roles consistently across headlines and categories', () => {
    expect(classifyRecipientType(undefined, 'Co-Founder & CEO at Acme Labs')).toBe('founder');
    expect(classifyRecipientType(undefined, 'Senior Talent Acquisition Partner')).toBe('recruiter');
    expect(classifyRecipientType('leader', 'VP of Product')).toBe('hiring-manager');
    expect(classifyRecipientType('alum', 'Consultant')).toBe('alumni');
  });

  it('extracts all 5 enumerated screening questions across trailing [Them] messages and ignores small talk', () => {
    const qs = extractOpenQuestions(YASH_JAIN_THREAD);
    expect(qs).toHaveLength(5);
    expect(qs[0]?.topics).toContain('experience');
    expect(qs[1]?.topics).toEqual(expect.arrayContaining(['duration', 'commitment']));
    expect(qs[2]?.topics).toContain('compensation');
    expect(qs[3]?.topics).toContain('availability');
    expect(qs[4]?.topics).toContain('location');

    const casual = extractOpenQuestions([
      { mine: true, text: 'Hi Priya, thanks for connecting!' },
      { mine: false, text: 'Hey! How are you doing?' },
    ]);
    expect(casual).toHaveLength(0);
  });

  it('fixes CV_SHARED_RE false positive when candidate merely offered CV previously', () => {
    const offeredNotSent = analyzeThreadState([
      { mine: true, text: 'Hi Ananya, happy to share my CV if this is relevant.' },
      { mine: false, text: 'Yes please, send it over along with the job ID.' },
    ]);
    expect(offeredNotSent.cvSharedInChat).toBe(false);

    const actuallyAttached = analyzeThreadState([
      { mine: true, text: '[Sent attachment: Resume_Arpit.pdf]' },
      { mine: false, text: 'Thanks!' },
    ]);
    expect(actuallyAttached.cvSharedInChat).toBe(true);
  });

  it('recommends Answer Questions on multi-question founder screening threads', () => {
    const analysis = analyzeThreadState(YASH_JAIN_THREAD, {
      hasMatchedJob: false,
      headline: 'Co-Founder at ConsumerStartup',
    });
    expect(REPLY_INTENTS).toContain('Answer Questions');
    expect(analysis.recipientType).toBe('founder');
    expect(analysis.openQuestions).toHaveLength(5);
    expect(analysis.needsDetailedReply).toBe(true);
    expect(analysis.recommendedIntent).toBe('Answer Questions');
    expect(analysis.visibleIntents[0]).toBe('Answer Questions');

    const fb = fallbackReply({
      firstName: 'Yash',
      company: 'ConsumerStartup',
      intent: 'Answer Questions',
      cvSharedInChat: false,
      includeCv: true,
    });
    expect(fb).toBe('Thanks Yash! Getting back to you on these shortly. CV attached.');

    const netAiSrc = readFileSync(resolve(__dirname, '../src/background/network-ai.ts'), 'utf8');
    expect(netAiSrc).toContain('formatRaceBlock');
    expect(netAiSrc).not.toMatch(/35 to 70 words/i);
  });
});

describe('RACE history budget & content-derived length strategy', () => {
  it('retains full multi-turn conversations past 8 turns within 24,000 chars and anchors overflow transparently', () => {
    const twelveTurns = Array.from({ length: 12 }, (_, i) => ({
      mine: i % 2 === 0,
      text: `Turn ${i + 1}: important context about role scope and timeline.`,
    }));
    const full = withinHistoryBudget(twelveTurns);
    expect(full.droppedCount).toBe(0);
    expect(full.kept).toHaveLength(12);

    const oversized = [
      { mine: true, text: 'Opening context turn from week 1.' },
      ...Array.from({ length: 10 }, (_, i) => ({
        mine: i % 2 === 1,
        text: `Long block ${i}: ` + 'x'.repeat(3000),
      })),
    ];
    const trimmed = withinHistoryBudget(oversized, 12000);
    expect(trimmed.kept[0]?.text).toContain('Opening context turn');
    expect(trimmed.droppedCount).toBeGreaterThan(0);
    expect(trimmed.note).toMatch(/omitted/i);
  });

  it('scales length & thinking dynamically by complexity rather than enforcing arbitrary 10-35 word caps', () => {
    const simpleClosure = buildRaceContext({
      person: { name: 'Neha Rao', headline: 'Talent Partner at FinCo' },
      messages: [{ mine: false, text: 'Appreciate it, we will keep you posted once Q3 opens.' }],
      analysis: { lastSender: 'them', didTheyDeclineOrClose: true, recommendedIntent: 'Thank & Close' },
    });
    expect(simpleClosure.execution.length.mode).toBe('brief');
    expect(simpleClosure.execution.length.recommendedThinking).toBe(false);

    const founderScreening = buildRaceContext({
      person: { name: 'Yash Jain', headline: 'Co-Founder at ConsumerApp', companyName: 'ConsumerApp' },
      messages: YASH_JAIN_THREAD,
      analysis: analyzeThreadState(YASH_JAIN_THREAD, { hasMatchedJob: false, headline: 'Co-Founder at ConsumerApp' }),
    });
    expect(founderScreening.aim.objective).toBe('answer-questions');
    expect(founderScreening.execution.length.mode).toBe('thorough');
    expect(founderScreening.execution.length.recommendedThinking).toBe(true);
    expect(founderScreening.execution.length.maxChars).toBe(8000);

    const shorterComplex = deriveLengthStrategy({
      stage: 'active-dialogue',
      objective: 'answer-questions',
      recipientType: 'founder',
      openQuestions: founderScreening.context.openQuestions,
      historyCount: YASH_JAIN_THREAD.length,
      tweak: 'shorter',
    });
    expect(shorterComplex.mode).toBe('thorough');
    expect(shorterComplex.instruction).toContain('never drop answers or facts');
  });
});

describe('RACE prompts, plans & evidence safeguards', () => {
  it('builds a deep RACE prompt for multi-question founder screening with missing-fact bracket guard & no private leakage in source', () => {
    const srcText = readFileSync(resolve(__dirname, '../src/shared/race.ts'), 'utf8');
    expect(srcText).not.toMatch(/Yash Jain/i);
    expect(srcText).not.toMatch(/Oracle Fusion/i);

    const prompt = replyPrompt({
      me: 'Arpit Singh',
      headline: "PGDM '28 | Ex-Oracle",
      about: [
        'Enterprise Software Engineer at Oracle (2023 - 2025) delivering cloud ERP workflows and product releases.',
        'Product builds, campus leadership, and entrepreneurial validation projects at IMT Ghaziabad.',
      ].join('\n'),
      applicantDetails: {
        currentLocation: 'Ghaziabad, India',
        noticePeriod: 'May 2027 summer start',
      },
      roles: ['Product Management Intern'],
      hasCv: true,
      person: {
        name: 'Yash Jain',
        headline: 'Founder & CEO at EarlyStageApp',
        companyName: 'EarlyStageApp',
        category: 'founder',
      },
      messages: YASH_JAIN_THREAD,
    });

    expect(prompt).toContain('RACE DECISION CONTEXT');
    // The pasted meta-prompt that made every message read like a cover letter is gone.
    expect(prompt).not.toContain('I want a deeper version of this task');
    expect(prompt).toContain('HOW IT MUST SOUND');
    expect(prompt).toContain('5 open question(s)/request(s)');
    for (let i = 1; i <= 5; i++) expect(prompt).toContain(`Q${i} [`);
    expect(prompt).toContain('Use only facts from the sender’s data below');
    expect(prompt).toContain('with a short gap in brackets for the sender to fill');
    expect(prompt).toContain('May 2027 summer start');
    expect(prompt).not.toMatch(/\b(?:10 to 35|30 to 55|35 to 70|40 to 70) words\b/i);
  });

  it('asks the campaign plan for short plain templates, and drops a template that reads like a cover letter', () => {
    const pPlan = planPrompt(['Product Manager Intern'], 'India', 'Oracle ERP engineer -> PM student '.repeat(100));
    expect(pPlan).toContain('HOW IT MUST SOUND');
    expect(pPlan).toContain('under 400 characters');

    const cPlan = companyPlanPrompt([{ company: 'Acme', title: 'APM Intern', size: '45' }], ['APM Intern'], 'Product + ERP background');
    expect(cPlan).toContain('WHAT THIS MESSAGE IS FOR');
    expect(cPlan).toContain('no skills, tools, numbers');

    const richAsk =
      'Hi {firstName}, seeing what {company} is shipping right now, I wanted to share my background across 2023 - 2025 product/workflow delivery for {title}: {jobUrl}. '.repeat(
        6,
      );
    expect(richAsk.length).toBeGreaterThan(700);
    expect(richAsk.length).toBeLessThan(3000);

    const parsedPlan = planFromReply(
      {
        searchTerms: ['Product Intern', 'Associate PM Intern'],
        referralTitles: { large: ['Product Manager', 'Recruiter'], mid: ['Head of Product'], small: ['Founder'] },
        note: 'Hi {firstName}, exploring {title} at {company} and would love to connect. - {myFirstName}',
        ask: richAsk,
        followUp: `Thanks for connecting, {firstName}. ${richAsk}`,
      },
      ['Product Intern'],
    );
    // Over 600 characters is a cover letter: the built-in wording is used instead.
    expect(parsedPlan.ask).toBeUndefined();
    expect(parsedPlan.followUp).toBeUndefined();
    const plain = planFromReply(
      {
        searchTerms: ['Product Intern'],
        referralTitles: { large: ['Recruiter'], mid: [], small: [] },
        ask: 'Hi {firstName}, I’m applying for the {title} role at {company}. Would you be open to referring me? Happy to send my CV.\n{jobUrl}',
      },
      ['Product Intern'],
    );
    expect(plain.ask).toContain('Would you be open to referring me?');

    const strats = strategiesFromReply({
      companies: [
        {
          company: 'Acme',
          type: 'startup',
          why: 'Small team lets founders review execution directly.',
          searchTitles: ['Founder', 'Head of Product'],
          avoid: [],
          note: 'Hi {firstName}, saw {company} hiring for {title} and would love to connect. - {myFirstName}',
          ask: richAsk,
          followUp: `Thanks for connecting, {firstName}! ${richAsk}`,
        },
      ],
    });
    expect(strats.get('acme')?.ask).toBeUndefined();
  });

  it('allows employment year spans like 2023 - 2026 and full <8000 char DMs while blocking phone/email leakage', () => {
    const validLongDm = [
      'Thanks for laying that out cleanly.',
      'My 2023 - 2026 trajectory spans enterprise product delivery and early consumer experiments.',
      'Full breakdown: '.padEnd(2200, 'Structured details for clarity. '),
    ].join('\n\n');
    const ok = validateOutboundMessage(validLongDm, {
      surface: 'thread_reply_ai',
      maxChars: PLATFORM_LIMITS.linkedinMessage,
      allowLinks: false,
    });
    expect(ok.ok).toBe(true);

    const phoneLeak = validateOutboundMessage('Reach me anytime on +91 98765 43210 for a quick call.', {
      surface: 'thread_reply_ai',
      maxChars: PLATFORM_LIMITS.linkedinMessage,
      allowLinks: false,
    });
    expect(phoneLeak.ok).toBe(false);
    expect(phoneLeak.reasons.some(r => /phone/i.test(r))).toBe(true);
  });

  it('formats complete RACE decision blocks cleanly', () => {
    const ctx = buildRaceContext({
      person: { name: 'Riya', headline: 'Talent Partner at FinTech' },
      messages: [{ mine: false, text: 'Could you confirm your expected stipend and joining date?' }],
    });
    const block = formatRaceBlock(ctx).join('\n');
    expect(block).toContain('- R (Relationship):');
    expect(block).toContain('- A (Aim / Objective):');
    expect(block).toContain('- C (Conversation Context):');
    expect(block).toContain('Q1 [compensation, availability]:');
    expect(block).toContain('- E (Execution Scope):');
  });
});
