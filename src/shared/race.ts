/**
 * RACE Communication Engine (`src/shared/race.ts`).
 *
 * Establishes one canonical context-first intelligence model shared across outreach, acceptance intros,
 * conversation replies, hiring-post pitches, and campaign template generation:
 *   R — Relationship (stage, tie strength, recipient seniority & role)
 *   A — Aim (communication objective, prioritizing open questions & explicit user intent)
 *   C — Context (chronological conversation arc, extracted open asks, CV-first verified seeker evidence)
 *   E — Execution (content-derived scope, role-adapted professional judgement, evidence discipline, natural voice)
 */

import { TOOL_PHRASES } from './outreach-voice';

/** Genuine destination-platform limits and prompt-transport budgets (never arbitrary 35-word ceilings). */
export const PLATFORM_LIMITS = Object.freeze({
  linkedinInviteFree: 200,
  linkedinInvitePremium: 300,
  linkedinMessage: 8000,
  linkedinPostComment: 1250,
  gmailBody: 20000,
  gmailSubject: 400,
  savedPitch: 8000,
  userContextMax: 2000,
  historyCharBudget: 24000,
  historyMessageSliceChars: 4000,
  maxMessagesStored: 40,
  cvContextChars: 12000,
  profileContextChars: 8000,
  dossierContextChars: 6000,
  planAboutChars: 6000,
  planTemplateMax: 4000,
  /** A referral template longer than this is a cover letter, not a LinkedIn message: the built-in wording is used. */
  planUsableMax: 600,
});

export const RACE_FRAMEWORK = Object.freeze({
  R: 'Relationship — who is writing to whom (stranger, 2nd-degree, 1st-degree connection, alumni), recipient seniority/role (founder, recruiter, hiring manager, peer), and relationship stage.',
  A: 'Aim — what this specific message must accomplish next (answer open screening questions completely, share job/CV details, advance a warm referral ask, clarify constraints constructively, or close gracefully).',
  C: 'Context — complete chronological conversation history without blind tail-clipping, every open ask extracted from the recipient, and verified candidate background prioritizing the active CV over stale summaries.',
  E: 'Execution — length and structure governed by objective and complexity inside real platform constraints, executive professional judgement, strict zero-fabrication evidence discipline, and natural plain-English voice.',
});

export type RecipientType = 'founder' | 'recruiter' | 'hiring-manager' | 'alumni' | 'peer' | 'unknown';
export type RelationshipStage =
  'first-touch-invite' | 'first-degree-cold' | 'post-acceptance' | 'active-dialogue' | 'follow-up-after-silence' | 'declined-or-closed';

export type CommunicationObjective =
  | 'answer-questions'
  | 'share-role-and-cv'
  | 'ask-for-referral'
  | 'ask-who-to-contact'
  | 'gentle-follow-up'
  | 'thank-and-close'
  | 'build-rapport-invite'
  | 'post-acceptance-bridge'
  | 'user-directed';

export type QuestionTopic =
  | 'experience'
  | 'duration'
  | 'commitment'
  | 'compensation'
  | 'availability'
  | 'location'
  | 'role-details'
  | 'cv'
  | 'skills-or-projects'
  | 'general';

export interface ExtractedQuestion {
  id: number;
  text: string;
  topics: QuestionTopic[];
}

export interface RaceMessage {
  mine: boolean;
  text: string;
  at?: string | undefined;
}

export interface HistoryBudgetResult {
  kept: RaceMessage[];
  droppedCount: number;
  totalChars: number;
  note?: string;
}

export interface LengthStrategy {
  mode: 'invite-cap' | 'brief' | 'standard' | 'thorough';
  instruction: string;
  maxChars: number;
  recommendedThinking: boolean;
}

export interface RaceContext {
  relationship: {
    stage: RelationshipStage;
    recipientType: RecipientType;
    recipientRoleLabel: string;
    isFirstMessage: boolean;
    company?: string;
    summary: string;
  };
  aim: {
    objective: CommunicationObjective;
    explicitGoal?: string;
    summary: string;
  };
  context: {
    openQuestions: ExtractedQuestion[];
    history: HistoryBudgetResult;
    needsDetailedReply: boolean;
    hasConstraintOrNegotiation: boolean;
  };
  execution: {
    length: LengthStrategy;
  };
}

/** Classifies recipient role/seniority consistently across prompts and thread analysis. */
export function classifyRecipientType(category: string | undefined, headline: string): RecipientType {
  const cat = (category ?? '').toLowerCase();
  const h = (headline ?? '').toLowerCase();
  if (cat === 'founder' || /\b(?:co-?founder|founder|ceo|cto|coo|cfo|managing director)\b/.test(h)) return 'founder';
  if (cat === 'recruiter' || /\b(?:recruit|talent|hr\b|hrbp|people\s+(?:partner|ops|team)|campus hiring|staffing)\b/.test(h))
    return 'recruiter';
  if (
    cat === 'leader' ||
    cat === 'hiring-manager' ||
    /\b(?:head\b|director|vp\b|vice president|manager|lead\b|principal|chief of staff)\b/.test(h)
  )
    return 'hiring-manager';
  if (cat === 'alum' || cat === 'alumni' || /\b(?:alum|alumnus|alumna|alumni)\b/.test(h)) return 'alumni';
  if (cat === 'peer' || cat === 'employee' || cat === 'existing-connection') return 'peer';
  return 'unknown';
}

export function recipientRoleLabelOf(type: RecipientType): string {
  switch (type) {
    case 'founder':
      return 'Founder / Executive';
    case 'recruiter':
      return 'Recruiter / TA';
    case 'hiring-manager':
      return 'Hiring / Team Lead';
    case 'alumni':
      return 'Alumni';
    case 'peer':
      return 'Team Member / Peer';
    default:
      return 'Team Member';
  }
}

const TOPIC_RULES: [QuestionTopic, RegExp][] = [
  [
    'experience',
    /\b(?:experience|background|previous\s+(?:work|role|internship|employment)|years?\s+of|what\s+have\s+you\s+(?:built|worked|done)|product\s*(?:\/|and)?\s*execution)\b/i,
  ],
  ['duration', /\b(?:duration|how\s+long|months?|weeks?|tenure|from\s+\w+\s+to|period\s+works)\b/i],
  ['commitment', /\b(?:full[- ]?time|conversion|ppo|convert|continu(?:e|ation)|after\s+(?:internship|graduation)|long[- ]?term)\b/i],
  ['compensation', /\b(?:stipend|salary|ctc|compensation|pay|expectation|remuneration|package|budget|lpa|\u20b9|\brs\.?\b|\$)\b/i],
  [
    'availability',
    /\b(?:when\s+(?:can\s+you|you\s+can)\s+(?:join|start)|earliest\s+(?:join(?:ing)?|start)|join(?:ing)?\s+(?:date|availability)|start\s+date|notice\s+period|available|academic|schedule|classes)\b/i,
  ],
  [
    'location',
    /\b(?:onsite|on-site|in[- ]?office|hybrid|remote|work\s+preference|days\s+(?:a|per)\s+week|relocat|based\s+(?:in|at)|gurgaon|gurugram|bengaluru|bangalore|mumbai|delhi|hyderabad|pune|city|location)\b/i,
  ],
  ['cv', /\b(?:cv|r[e\u00e9]sum[e\u00e9]|portfolio|profile)\b/i],
  ['role-details', /\b(?:which\s+role|what\s+role|job\s*(?:id|link|url)|req\s*id|position\s+you)\b/i],
  ['skills-or-projects', /\b(?:skills?|tech\s*stack|tools?|projects?|built|case\s+study|assignment|task)\b/i],
];

function classifyTopics(text: string): QuestionTopic[] {
  const topics: QuestionTopic[] = [];
  for (const [topic, re] of TOPIC_RULES) {
    if (re.test(text)) topics.push(topic);
  }
  return topics.length ? topics : ['general'];
}

const SMALL_TALK_ONLY_RE =
  /^(?:hey|hi|hello|thanks|thank\s+you)?[,!\s]*(?:how\s+(?:are|have)\s+you(?:\s+(?:doing|been))?|how(?:'s|\s+is)\s+(?:it\s+going|everything|life|your\s+(?:day|week))|hope\s+you(?:'re|\s+are)\s+(?:doing\s+)?well|good\s+to\s+connect|nice\s+(?:to\s+)?connect(?:ing)?)\??$/i;

const ACTIONABLE_ASK_RE =
  /\?|^(?:please\s+|kindly\s+|could\s+you\s+|can\s+you\s+|would\s+you\s+)?(?:share|send|let\s+(?:me|us)\s+know|confirm|clarify|tell\s+(?:me|us)|walk\s+(?:me|us)\s+through|provide)\b|\b(?:could|can|would)\s+you\s+(?:share|send|tell|confirm|clarify|let\s+me\s+know)\b|\b(?:let\s+(?:me|us)\s+know|what(?:'s|\s+is|\s+are)\s+your|when\s+can\s+you|whether\s+you(?:'re|'d|\s+are|\s+would)|open\s+to\s+(?:full[- ]time|onsite|hybrid|remote|relocat)|expected\s+(?:stipend|salary|ctc|compensation)|internship\s+duration|notice\s+period)\b/i;

const cleanQuestionItem = (raw: string): string =>
  raw
    .replace(/^(?:and|also|plus)\s+/i, '')
    .replace(/^\(?\d+[.)]\s*/, '')
    .replace(/^[-•*]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Extracts explicit questions and actionable information requests from the recipient's trailing turn(s)
 * so multi-question screening threads are never treated like one-line chit-chat.
 */
export function extractOpenQuestions(messages: RaceMessage[], extraUserAsk = ''): ExtractedQuestion[] {
  const trailingTheirs: string[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.mine) break;
    trailingTheirs.unshift(m.text);
  }
  if (!trailingTheirs.length && !extraUserAsk.trim()) return [];

  const combined = [...trailingTheirs]
    .join('\n')
    .replace(/<\/?untrusted[^>]*>/gi, '')
    .trim();
  const candidates: string[] = [];

  // 1. Enumerated lists like "(1) ... (2) ... (3) ..." or "1. ... 2. ..." or bulleted items.
  const enumMarkers = [...combined.matchAll(/(?:^|[\s:;,\n])(?:\(\d{1,2}\)|\b\d{1,2}[.)])\s+/g)];
  if (enumMarkers.length >= 2) {
    for (let i = 0; i < enumMarkers.length; i++) {
      const start = enumMarkers[i]!.index! + enumMarkers[i]![0].length;
      const end = i + 1 < enumMarkers.length ? enumMarkers[i + 1]!.index! : combined.length;
      const chunk = cleanQuestionItem(
        combined
          .slice(start, end)
          .trim()
          .replace(/[.?!\s]+$/, '')
          .replace(/,\s*(?:and|or)?\s*$/i, ''),
      );
      if (chunk.length >= 3) candidates.push(chunk);
    }
  } else {
    // 2. Line / sentence scan preserving '?' markers cleanly.
    const lines = combined
      .split(/\r?\n+/)
      .flatMap(line => line.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [line])
      .map(s => cleanQuestionItem(s))
      .filter(Boolean);
    for (const piece of lines) {
      if (SMALL_TALK_ONLY_RE.test(piece)) continue;
      if (ACTIONABLE_ASK_RE.test(piece) && piece.length >= 6) {
        candidates.push(piece);
      }
    }
  }

  // Deduplicate semantically identical strings.
  const seen = new Set<string>();
  const out: ExtractedQuestion[] = [];
  for (const text of candidates) {
    const key = text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: out.length + 1,
      text,
      topics: classifyTopics(text),
    });
    if (out.length >= 15) break;
  }
  return out;
}

/**
 * Retains full chronological conversation context within a generous character budget (24,000 chars default)
 * instead of blindly slicing `.slice(-8)`. Reports any dropped earliest messages transparently.
 */
export function withinHistoryBudget(messages: RaceMessage[], maxChars: number = PLATFORM_LIMITS.historyCharBudget): HistoryBudgetResult {
  if (!messages.length) return { kept: [], droppedCount: 0, totalChars: 0 };

  const sizeOf = (m: RaceMessage) => m.text.length + (m.at?.length ?? 0) + 20;
  let total = 0;
  const tail: RaceMessage[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    const cost = sizeOf(m);
    if (tail.length > 0 && total + cost > maxChars) break;
    tail.unshift(m);
    total += cost;
  }

  const droppedCount = messages.length - tail.length;
  if (droppedCount <= 0) return { kept: tail, droppedCount: 0, totalChars: total };

  // Keep the opening message as a contextual anchor if room allows and it helps frame the relationship.
  const first = messages[0]!;
  const firstCost = sizeOf(first);
  if (droppedCount >= 2 && total + firstCost <= maxChars + 1200) {
    const omittedBetween = droppedCount - 1;
    return {
      kept: [first, ...tail],
      droppedCount: omittedBetween,
      totalChars: total + firstCost,
      note: `${omittedBetween} earlier message${omittedBetween === 1 ? '' : 's'} omitted between the opening turn and the latest ${tail.length} messages due to budget.`,
    };
  }

  return {
    kept: tail,
    droppedCount,
    totalChars: total,
    note: `${droppedCount} earliest message${droppedCount === 1 ? '' : 's'} omitted prior to this slice due to budget.`,
  };
}

const CONSTRAINT_TOPICS = new Set<QuestionTopic>(['duration', 'commitment', 'compensation', 'availability', 'location']);

export function deriveLengthStrategy(input: {
  stage: RelationshipStage;
  objective: CommunicationObjective;
  recipientType: RecipientType;
  openQuestions: ExtractedQuestion[];
  historyCount: number;
  tweak?: 'shorter' | 'warmer' | undefined;
  inviteLimit?: number | undefined;
}): LengthStrategy {
  if (input.inviteLimit !== undefined) {
    return {
      mode: 'invite-cap',
      instruction: `At most ${input.inviteLimit} characters total (LinkedIn connection-note platform limit). One or two short, plain sentences: only why you want to connect.`,
      maxChars: input.inviteLimit,
      recommendedThinking: false,
    };
  }

  const qCount = input.openQuestions.length;
  const hasNegotiationOrConstraint = input.openQuestions.some(q => q.topics.some(t => CONSTRAINT_TOPICS.has(t)));
  const isSimpleClosure = input.objective === 'thank-and-close' && qCount === 0;
  const isComplexScreening = qCount >= 2 || (qCount === 1 && hasNegotiationOrConstraint);

  if (input.tweak === 'shorter') {
    const scope = isComplexScreening
      ? 'Keep this as concise and scannable as possible while STILL answering every question and stating key constraints accurately. Cut filler, never drop answers or facts.'
      : 'One or two short sentences.';
    return {
      mode: isComplexScreening ? 'thorough' : 'brief',
      instruction: scope,
      maxChars: PLATFORM_LIMITS.linkedinMessage,
      recommendedThinking: isComplexScreening,
    };
  }

  if (isSimpleClosure) {
    return {
      mode: 'brief',
      instruction:
        input.tweak === 'warmer'
          ? 'Brief, warm, appreciative close (1 to 2 natural sentences). Do not force extra length.'
          : 'Brief and gracious (1 to 2 sentences). Stop cleanly.',
      maxChars: PLATFORM_LIMITS.linkedinMessage,
      recommendedThinking: false,
    };
  }

  if (isComplexScreening || (input.objective === 'user-directed' && input.historyCount >= 6)) {
    return {
      mode: 'thorough',
      instruction: [
        `Answer all ${qCount || 'the'} points they raised, each in a sentence or two of plain words, in the order they asked.`,
        'Short separate lines are fine when there are several questions. Do not drop an answer, and do not add anything they did not ask.',
        ...(input.tweak === 'warmer' ? ['Keep it warm and friendly.'] : []),
      ].join(' '),
      maxChars: PLATFORM_LIMITS.linkedinMessage,
      recommendedThinking: true,
    };
  }

  if (qCount === 1) {
    return {
      mode: 'standard',
      instruction:
        'Answer their question directly in plain words, in one to three short sentences, plus a next step only if one is natural.',
      maxChars: PLATFORM_LIMITS.linkedinMessage,
      recommendedThinking: false,
    };
  }

  if (input.stage === 'first-degree-cold' || input.stage === 'post-acceptance') {
    return {
      mode: 'standard',
      instruction: `Two to four short sentences, under 400 characters: what you are after and one easy ask. No background beyond one plain fact, if any.${input.tweak === 'warmer' ? ' Keep it warm and friendly.' : ''}`,
      maxChars: PLATFORM_LIMITS.linkedinMessage,
      recommendedThinking: false,
    };
  }

  return {
    mode: 'standard',
    instruction: 'As short as the situation allows: usually one to three short sentences.',
    maxChars: PLATFORM_LIMITS.linkedinMessage,
    recommendedThinking: false,
  };
}

/**
 * Computes unified RACE reasoning context for any outbound communication surface.
 */
export function buildRaceContext(input: {
  stage?: RelationshipStage | undefined;
  person: { name: string; headline: string; companyName?: string | undefined; category?: string | undefined };
  messages?: RaceMessage[] | undefined;
  analysis?:
    | {
        lastSender?: 'me' | 'them' | 'none';
        didTheyDeclineOrClose?: boolean;
        didTheyAgree?: boolean;
        didTheyRedirect?: boolean;
        didTheyAskForJobOrCv?: boolean;
        recommendedIntent?: string | null;
      }
    | undefined;
  explicitGoal?: string | undefined;
  userContext?: string | undefined;
  tweak?: 'shorter' | 'warmer' | undefined;
  hasMatchedJob?: boolean | undefined;
  inviteLimit?: number | undefined;
  lastContactedDaysAgo?: number | undefined;
}): RaceContext {
  const recipientType = classifyRecipientType(input.person.category, input.person.headline);
  const recipientRoleLabel = recipientRoleLabelOf(recipientType);
  const messages = input.messages ?? [];
  const history = withinHistoryBudget(messages, PLATFORM_LIMITS.historyCharBudget);
  const openQuestions = input.inviteLimit !== undefined ? [] : extractOpenQuestions(history.kept, input.userContext);

  const stage: RelationshipStage = input.stage
    ? input.stage
    : input.inviteLimit !== undefined
      ? 'first-touch-invite'
      : input.analysis?.didTheyDeclineOrClose
        ? 'declined-or-closed'
        : messages.length === 0
          ? 'first-degree-cold'
          : input.analysis?.lastSender === 'me'
            ? 'follow-up-after-silence'
            : 'active-dialogue';

  const explicit = input.explicitGoal?.trim() ?? '';
  let objective: CommunicationObjective = 'user-directed';
  let aimSummary = '';

  if (explicit && explicit !== 'Answer Questions') {
    objective = 'user-directed';
    aimSummary = openQuestions.length
      ? `Advance user goal (${explicit}) while directly answering all ${openQuestions.length} question(s) the recipient asked.`
      : `Advance user goal: ${explicit}.`;
  } else if (stage === 'declined-or-closed') {
    objective = 'thank-and-close';
    aimSummary = 'Thank them and stop. No further ask.';
  } else if (
    openQuestions.length >= 2 ||
    (openQuestions.length === 1 && !input.analysis?.didTheyAgree && !input.analysis?.didTheyAskForJobOrCv)
  ) {
    objective = 'answer-questions';
    aimSummary = `Answer all ${openQuestions.length} thing(s) they asked, plainly and accurately.`;
  } else if (stage === 'first-touch-invite') {
    objective = 'build-rapport-invite';
    aimSummary = 'Get them to accept: say simply why you want to connect.';
  } else if (stage === 'post-acceptance') {
    objective = 'post-acceptance-bridge';
    aimSummary = 'Thank them for connecting, say what you are after, and ask one easy question.';
  } else if (input.analysis?.didTheyAgree && (input.analysis.didTheyAskForJobOrCv || input.hasMatchedJob)) {
    objective = 'share-role-and-cv';
    aimSummary = 'Thank them, give the role and its link, and handle the CV as the CV rule says.';
  } else if (input.analysis?.didTheyRedirect) {
    objective = 'ask-who-to-contact';
    aimSummary = 'Thank them and ask who you should talk to instead.';
  } else if (input.analysis?.recommendedIntent === 'Share Job Link / ID') {
    objective = 'share-role-and-cv';
    aimSummary = 'Give the exact role details requested without fluff.';
  } else if (input.analysis?.recommendedIntent === 'Gentle Follow-up' || stage === 'follow-up-after-silence') {
    objective = 'gentle-follow-up';
    aimSummary = `A short nudge after ${input.lastContactedDaysAgo ?? 'a few'} days: one line that makes the ask again more easily, without repeating the last message or saying "just following up".`;
  } else if (input.analysis?.recommendedIntent === 'Thank & Close') {
    objective = 'thank-and-close';
    aimSummary = 'Acknowledge graciously and close cleanly.';
  } else if (input.hasMatchedJob && stage !== 'active-dialogue') {
    objective = 'ask-for-referral';
    aimSummary = 'Ask simply whether they would refer you for the role.';
  } else {
    objective = recipientType === 'founder' || !input.hasMatchedJob ? 'ask-who-to-contact' : 'ask-for-referral';
    aimSummary =
      recipientType === 'founder'
        ? 'Reply to what they said and ask simply about the role or the next step.'
        : 'Reply to what they said and move one small step toward the role or the right person.';
  }

  const hasConstraintOrNegotiation = openQuestions.some(q => q.topics.some(t => CONSTRAINT_TOPICS.has(t)));
  const needsDetailedReply = openQuestions.length >= 2 || hasConstraintOrNegotiation;

  const length = deriveLengthStrategy({
    stage,
    objective,
    recipientType,
    openQuestions,
    historyCount: history.kept.length,
    tweak: input.tweak,
    inviteLimit: input.inviteLimit,
  });

  const relSummaryMap: Record<RelationshipStage, string> = {
    'first-touch-invite': 'Cold connection invitation (stranger, pre-acceptance)',
    'first-degree-cold': 'First direct message to an existing 1st-degree connection',
    'post-acceptance': 'First message immediately after connection request was accepted',
    'active-dialogue': 'Ongoing conversation — recipient spoke last and awaits your reply',
    'follow-up-after-silence': 'Follow-up after prior message received no response yet',
    'declined-or-closed': 'Recipient declined or indicated no openings — closure phase',
  };

  return {
    relationship: {
      stage,
      recipientType,
      recipientRoleLabel,
      isFirstMessage: messages.length === 0,
      ...(input.person.companyName ? { company: input.person.companyName } : {}),
      summary: `${relSummaryMap[stage]} with ${input.person.name} (${recipientRoleLabel}${input.person.companyName ? ` at ${input.person.companyName}` : ''}).`,
    },
    aim: {
      objective,
      ...(explicit ? { explicitGoal: explicit } : {}),
      summary: aimSummary,
    },
    context: {
      openQuestions,
      history,
      needsDetailedReply,
      hasConstraintOrNegotiation,
    },
    execution: {
      length,
    },
  };
}

/**
 * What a message is for, per recipient and surface, in plain words.
 *
 * This used to tell the model to show "execution outcomes", "domain execution" and "concrete impact from primary
 * evidence", and it carried a pasted meta-prompt ("I want a deeper version of this task ... before rewriting it").
 * Every message then read like a cover letter: tools, systems, numbers and job-description language in a note to a
 * stranger (seen Dec 2026, and the person disliked all of them). A message to a person has one job, said simply.
 */
export function professionalJudgementBlock(surface: 'reply' | 'invite' | 'acceptance' | 'plan', recipientType: RecipientType): string {
  const roleAngle: Record<RecipientType, string> = {
    founder: 'A founder: be direct about what you want. They decide fast, so one clear line beats a pitch.',
    recruiter: 'A recruiter: say which role, and ask the simple question (how to be considered, or whether it is still open).',
    'hiring-manager': 'Someone who leads the team: say which role and ask one easy thing.',
    alumni: 'Someone from the same school: you may mention it in a few words, then the ask.',
    peer: 'Someone on the team: talk to them like a peer, and make the ask easy to say yes to.',
    unknown: 'Talk to them like a friendly peer.',
  };
  const surfaceHint =
    surface === 'invite'
      ? 'A connection note: one or two short sentences, only why you want to connect.'
      : surface === 'plan'
        ? 'Reusable templates: keep the placeholders exactly, and keep each one short and plain.'
        : surface === 'acceptance'
          ? 'They just accepted: thank them in a few words, say what you are after, ask one easy thing.'
          : 'If they wrote last, reply to what they actually said: answer every question they asked, briefly and plainly, then stop.';
  return [
    'WHAT THIS MESSAGE IS FOR:',
    `- Who they are: ${roleAngle[recipientType]}${surface === 'reply' ? ' (In a reply, what they asked comes first.)' : ''}`,
    `- ${surfaceHint}`,
    '- Output only the message itself, ready to send. No notes, no headings, no analysis.',
  ].join('\n');
}

/** Facts only, and very few of them: a message is not a CV. */
export const EVIDENCE_DISCIPLINE_RULES = [
  'FACTS:',
  '- Use only facts from the sender’s data below. Never invent or stretch anything (dates, numbers, titles, results, availability, salary, start dates).',
  '- Never agree to a duration, start date, location, relocation, stipend or salary that the data does not state. When they ask about one, answer with a short gap in brackets for the sender to fill, like "I can start [start date]" or "[Bangalore for 6 months: yes or no]", instead of guessing or saying yes.',
  '- Most messages need no facts about the sender at all. At most one short plain fact (where they study, or where they worked) when it helps. Never a list of credentials, awards, ranks, percentiles, metrics, tools or projects, unless the other person asked about exactly that.',
].join('\n');

/**
 * The voice every drafted message must have. Grounded in what gets replies: LinkedIn's own InMail data (messages
 * under 400 characters answered about 22% more than average, the longest about 11% less) and Boomerang's email
 * study (simple wording, around a 3rd-grade reading level, answered most).
 */
export const VOICE_DISCIPLINE_RULES = [
  'HOW IT MUST SOUND (this matters more than anything else):',
  '- Like a real person typing a quick LinkedIn message: short, plain, friendly, a little informal. Everyday words, short sentences. Contractions are good.',
  '- One purpose per message, said plainly, with one easy ask at most.',
  '- Short. A connection note: one or two sentences. A first message: two to four short sentences, under 400 characters. A reply: as long as the answer needs and no longer.',
  '- No work or technical detail in normal messages: no tools, tech, systems, products built, numbers, or job-description words (stakeholder, workflow, end-to-end, cross-functional, impact, leverage, synergy, domain, scalable, solutions). Talk about work only if they asked, and then in plain words.',
  '- Do not explain why you picked them, praise them or their company, repeat their headline, or paste your own headline.',
  '- Name the job the everyday way (short, as people say it: "the APM intern role", "the analyst intern role"), never the full posting title with codes, locations or tags.',
  '- No greeting filler, no sign-off (a LinkedIn message just stops), no emojis unless they used them, no em dashes, no exclamation marks beyond one.',
  `- Never use these phrases: ${TOOL_PHRASES.filter(p => !p.includes('’'))
    .map(p => `"${p}"`)
    .join(', ')}.`,
  '',
  'GOOD (the tone to match; adapt the content to this situation):',
  '- Note to a recruiter: "Hi Neha, I’m applying for the analyst intern role at Swiggy. Would be great to connect."',
  '- Note to someone on the team: "Hi Rohan, I’m applying for the analyst intern role at Swiggy and would love to connect."',
  '- After they accept: "Thanks for connecting, Rohan! I’ve applied for the analyst intern role at Swiggy. Would you be open to referring me? Happy to send my CV and a two-line note you can forward."',
  '- After they accept, no specific job: "Thanks for connecting, Neha! I’m looking for analyst internships. Is there anything open at Swiggy I should apply for?"',
  '- No reply after a few days: "Hi Rohan, in case this got buried: would you be open to referring me for the analyst intern role? If someone else handles hiring for it, I’d be glad to know who."',
  '- They said "sure, send details": "Thanks Rohan! Here’s the role: <link>. Sending my CV right after this."',
  '- They said no: "No worries, thanks for letting me know, Neha."',
  'BAD (never like this): "Hi Rohan, I hope you’re doing well. I’m a PGDM candidate at IMT Ghaziabad with nearly three years at Oracle building release tools for 50+ teams and agentic-AI workflows. I’m reaching out to explore how my product execution could add value to your team..."',
].join('\n');

/** Formats structured RACE block to place context cleanly ahead of composition rules. */
export function formatRaceBlock(race: RaceContext): string[] {
  const qs = race.context.openQuestions;
  return [
    'RACE DECISION CONTEXT (reason through R -> A -> C -> E before writing):',
    `- R (Relationship): ${race.relationship.summary}`,
    `- A (Aim / Objective): ${race.aim.summary}`,
    ...(race.aim.explicitGoal ? [`- Explicit goal selected by sender: ${race.aim.explicitGoal}`] : []),
    `- C (Conversation Context): ${
      qs.length
        ? `${qs.length} open question(s)/request(s) identified from their latest turn — EVERY ONE below must be answered accurately:`
        : race.relationship.isFirstMessage
          ? 'No prior messages in thread; draw relevance from verified candidate facts and recipient role.'
          : 'No multi-part screening questionnaire detected; respond cleanly to the latest turn and conversation arc.'
    }`,
    ...qs.map(q => `  * Q${q.id} [${q.topics.join(', ')}]: ${q.text}`),
    ...(race.context.history.note ? [`  * History note: ${race.context.history.note}`] : []),
    `- E (Execution Scope): ${race.execution.length.instruction}`,
  ];
}
