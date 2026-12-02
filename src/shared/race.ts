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
  planUsableMax: 3000,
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
      instruction: `At most ${input.inviteLimit} characters total (LinkedIn connection-note platform limit). Express one clear reason to connect in plain words with zero padding.`,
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
      : 'Keep it crisp and tight: one to two direct sentences. No fluff, zero padding.';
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
        `Let depth and clarity decide length (up to ${PLATFORM_LIMITS.linkedinMessage} characters LinkedIn message limit).`,
        `Address ALL ${qCount || 'stated'} open point(s) thoroughly in clean, scannable natural prose or short focused paragraphs.`,
        'Never compress multi-question screening or schedule/stipend nuances into an incomplete 2-line blurb, and never pad with generic filler.',
        ...(input.tweak === 'warmer' ? ['Use a warm, conversational executive tone without flattery.'] : []),
      ].join(' '),
      maxChars: PLATFORM_LIMITS.linkedinMessage,
      recommendedThinking: true,
    };
  }

  if (qCount === 1) {
    return {
      mode: 'standard',
      instruction:
        'Give a complete, direct answer to their question grounded in verified context, plus one clear next step. Typically 2 to 4 natural sentences — longer only if the question has detailed substance.',
      maxChars: PLATFORM_LIMITS.linkedinMessage,
      recommendedThinking: false,
    };
  }

  if (input.stage === 'first-degree-cold' || input.stage === 'post-acceptance') {
    const audienceNote =
      input.recipientType === 'founder'
        ? 'Founders prefer direct relevance, concrete execution proof, and a crisp low-friction ask.'
        : input.recipientType === 'recruiter'
          ? 'Recruiters benefit from clear role context, relevant evidence, and actionable next steps.'
          : 'Match length to purpose: clear context, one concrete proof point, and one easy ask.';
    return {
      mode: 'standard',
      instruction: `${audienceNote} Aim for complete clarity in 2 to 4 crisp sentences without autobiography or rigid word-count padding.${input.tweak === 'warmer' ? ' Keep the tone noticeably warm without flattery.' : ''}`,
      maxChars: PLATFORM_LIMITS.linkedinMessage,
      recommendedThinking: false,
    };
  }

  return {
    mode: 'standard',
    instruction:
      'Match length to what the situation genuinely requires — brief when a quick reply suffices, detailed when substance or nuances matter — up to LinkedIn’s 8,000-character message cap.',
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
    aimSummary = 'Thank them respectfully, preserve the long-term relationship, and stop without pushing further.';
  } else if (
    openQuestions.length >= 2 ||
    (openQuestions.length === 1 && !input.analysis?.didTheyAgree && !input.analysis?.didTheyAskForJobOrCv)
  ) {
    objective = 'answer-questions';
    aimSummary = `Directly and thoroughly answer all ${openQuestions.length} open item(s) the recipient asked, grounded in verified background facts and clear positioning.`;
  } else if (stage === 'first-touch-invite') {
    objective = 'build-rapport-invite';
    aimSummary = 'Earn a connection acceptance with relevant context and an appropriate low-pressure closing note.';
  } else if (stage === 'post-acceptance') {
    objective = 'post-acceptance-bridge';
    aimSummary =
      'Thank them for accepting, bridge smoothly from the invite note with tailored positioning, and ask one clear low-friction question.';
  } else if (input.analysis?.didTheyAgree && (input.analysis.didTheyAskForJobOrCv || input.hasMatchedJob)) {
    objective = 'share-role-and-cv';
    aimSummary = 'Thank them briefly, share the exact role title/ID/link cleanly, and address the CV cleanly.';
  } else if (input.analysis?.didTheyRedirect) {
    objective = 'ask-who-to-contact';
    aimSummary = 'Acknowledge the redirect respectfully and ask concisely who owns hiring or team discussions.';
  } else if (input.analysis?.recommendedIntent === 'Share Job Link / ID') {
    objective = 'share-role-and-cv';
    aimSummary = 'Give the exact role details requested without fluff.';
  } else if (input.analysis?.recommendedIntent === 'Gentle Follow-up' || stage === 'follow-up-after-silence') {
    objective = 'gentle-follow-up';
    aimSummary = `Re-engage thoughtfully after ${input.lastContactedDaysAgo ?? 'several'} days without repeating the previous note or saying "just following up".`;
  } else if (input.analysis?.recommendedIntent === 'Thank & Close') {
    objective = 'thank-and-close';
    aimSummary = 'Acknowledge graciously and close cleanly.';
  } else if (input.hasMatchedJob && stage !== 'active-dialogue') {
    objective = 'ask-for-referral';
    aimSummary = 'Make a clear, personalized referral request tied to the target role and concrete relevant proof.';
  } else {
    objective = recipientType === 'founder' || !input.hasMatchedJob ? 'ask-who-to-contact' : 'ask-for-referral';
    aimSummary =
      recipientType === 'founder'
        ? 'Engage directly with relevant execution substance suited to a founder/executive and ask clearly about team fit or next steps.'
        : 'Respond constructively to their message and advance toward role clarity or the right hiring owner.';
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

/** Task/role-adapted professional-judgement instruction integrating Part C's depth discipline without exposing chain-of-thought. */
export function professionalJudgementBlock(surface: 'reply' | 'invite' | 'acceptance' | 'plan', recipientType: RecipientType): string {
  const roleAngle: Record<RecipientType, string> = {
    founder:
      'Recipient is a Founder / Executive: prioritize execution outcomes, product ownership, business awareness, concise clarity on availability/constraints, and realistic flexibility — never drown them in generic buzzwords or empty flattery.',
    recruiter:
      'Recipient is a Recruiter / TA Lead: lead clearly with role match, factual experience timeline, availability, work-mode/location, and stipend/compensation if asked — make screening effortless.',
    'hiring-manager':
      'Recipient is a Hiring / Team Lead: emphasize domain execution, problem-solving ownership, concrete impact from primary evidence, and concise thoughtful curiosity about the team.',
    alumni:
      'Recipient is a shared-school Alumnus: acknowledge shared context lightly without presuming favours; pair concrete career narrative with a respectful, easy ask.',
    peer: 'Recipient is a Team Member / Peer: keep tone natural, peer-level, concise, and respectful of their time.',
    unknown: 'Adapt tone cleanly to the recipient’s visible headline, role, and prior messages.',
  };

  const surfaceHint =
    surface === 'invite'
      ? 'In a connection note under tight character limits, exercise judgement on the single highest-signal hook rather than cramming credentials.'
      : surface === 'plan'
        ? 'Produce reusable campaign templates whose placeholders remain intact while positioning matches real company size and recipient role.'
        : 'Answer every open point, resolve ambiguity constructively, and choose what to highlight vs omit based on what the recipient actually needs to decide.';

  return [
    'PROFESSIONAL JUDGEMENT (execute internally; never output analysis headings, meta-commentary, or chain-of-thought):',
    'I want a deeper version of this task, not a bigger one. Before rewriting it: (1) say what a top professional in this field would do here that is not explicitly asked for; (2) identify the rawest primary material to start from (full conversation arc, active CV, and verified facts rather than thin summaries); (3) select the specific communication choices, framing, and sequencing that fit this recipient and situation; and (4) check what objective evidence—complete question coverage, zero unsupported claims, constructive constraint handling, and natural send-readiness—proves the draft is right. Quality of work matters more than length; clarity and depth beat artificial brevity.',
    `- Recipient strategy: ${roleAngle[recipientType]}`,
    `- Workflow judgment: ${surfaceHint}`,
    '- Output discipline: prioritize the ready-to-send message itself. Never dump internal analysis into the message or repeat the recipient’s questions as a mechanical checklist; weave answers smoothly into natural human prose (or crisp grouped points only when multiple distinct screening items make scannability genuinely easier to read).',
  ].join('\n');
}

/** Strict evidence-grounding and positioning rules shared across all communication generation prompts (Part E + Part F). */
export const EVIDENCE_DISCIPLINE_RULES = [
  'EVIDENCE & IDENTITY DISCIPLINE (non-negotiable):',
  '- Prioritize the current CV and directly verified candidate details (notice period, stipend/CTC expectations, availability, work location) over stale profile blurbs when anything differs.',
  '- Recognize the candidate’s full stature honestly: prior professional employment, engineering/platform delivery, product management & independent builds, business/operations execution, entrepreneurship, competitions, and management education. Match emphasis to THIS recipient and role (business/product execution for consumer/startup founders; core-banking/domain depth for fintech/banking roles; workflow automation & stakeholder execution for ops roles; clear timeline/availability/skills for recruiters) rather than making every message a generic tech stack dump, and never use a degree title as a substitute for proven impact.',
  '- NEVER invent or extrapolate: employment duration, product/project adoption numbers, revenue impact, team size, job titles, responsibilities, achievements, product capabilities, academic schedule commitments, start dates, work-mode flexibility, or compensation/stipend expectations.',
  '- Missing facts: do NOT silently manufacture unconfirmed facts or promise availability/terms the candidate has not confirmed. If an essential requested answer (such as an unstated stipend, start date, or location constraint) is genuinely missing from all source data below, mark ONLY that missing slot clearly in brackets (for example [preferred start date]) rather than fabricating a number.',
  '- Constraints & relationship preservation: communicate academic or schedule limitations honestly and constructively with practical flexibility where confirmed, without excessive apology; leave every negotiation, constraint discussion, or graceful close open to a realistic next step.',
].join('\n');

/** Shared plain-English voice rules reusing `TOOL_PHRASES` from outreach-voice.ts. */
export const VOICE_DISCIPLINE_RULES = [
  'WRITING QUALITY & VOICE:',
  '- Write like a capable, commercially aware professional who respects the reader’s time: natural, confident, never submissive, entitled, sycophantic, or robotic.',
  '- Avoid hype, exaggerated enthusiasm, filler pleasantries, repetitive thanks, or restating the recipient’s question before answering.',
  '- Contractions are fine. Avoid em dashes unless natural. Never add emojis unless they did, and never paste a raw profile-headline pipe/at string.',
  `- Never use cliché AI or template phrases: ${TOOL_PHRASES.filter(p => !p.includes('’'))
    .map(p => `"${p}"`)
    .join(', ')}.`,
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
