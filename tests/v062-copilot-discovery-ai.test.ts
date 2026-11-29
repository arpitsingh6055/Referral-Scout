import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCopilotAiPrompt, draftCopilotReply, REPLY_SCENARIOS, REPLY_TONES } from '../src/shared/reply-copilot';
import {
  classifyPortalUrl,
  deduplicateJobs,
  fetchPublicAtsBoard,
  normalizePortalCard,
  parseAshbyBoardJson,
  parseGreenhouseBoardJson,
  parseLeverPostingsJson,
  parseSmartRecruitersJson,
  parseWorkableJson,
} from '../src/connectors/job-sources/multi-portal';
import {
  assertCloudConsent,
  detectChromeBuiltInAi,
  estimateRequestCost,
  invokeStructuredAiPrompt,
  maskApiKey,
  sanitizeTextAgainstSecret,
  validateApiKeyFormat,
  validateLocalEndpointUrl,
} from '../src/shared/ai-router';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Gate 4 — Independent Reply Copilot Engine', () => {
  it('generates structured non-empty drafts across every scenario x tone matrix using user-supplied context', () => {
    for (const scenario of REPLY_SCENARIOS) {
      for (const tone of REPLY_TONES) {
        const draft = draftCopilotReply({
          scenario,
          tone,
          recipientName: 'Priya Nair',
          company: 'Razorpay',
          roleTitle: 'Software Engineer',
          jobUrl: 'https://boards.greenhouse.io/razorpay/jobs/123',
          senderName: 'Rohan Kulkarni',
          senderSummary: 'TypeScript, React, Node.js',
          currentCtc: '14 LPA',
          expectedCtc: '20 LPA',
          noticePeriod: '30 days',
          includeResumeNote: true,
          conversationText: 'Hi Rohan, can you share your CTC and notice period?',
        });
        expect(draft.subject).toBeTruthy();
        expect(draft.body).toMatch(/^(Hi|Hello) Priya,/);
        expect(draft.body).toContain('Razorpay');
        expect(draft.body).toContain('Rohan Kulkarni');
        if (scenario === 'salary-discussion') {
          expect(draft.body).toContain('14 LPA');
          expect(draft.body).toContain('20 LPA');
          expect(draft.body).toContain('30 days');
        }
        if (tone === 'concise') expect(draft.tips.join(' ')).not.toContain('error');
      }
    }

    const aiPrompt = buildCopilotAiPrompt({
      scenario: 'referral-request',
      tone: 'referral-oriented',
      recipientName: 'Priya',
      company: 'Razorpay',
      roleTitle: 'Backend Engineer',
      conversationText: 'Sure, send me the job ID.',
    });
    expect(aiPrompt).toContain('Priya');
    expect(aiPrompt).toContain('Send me the job ID'.slice(0, 4).toLowerCase().length ? 'Sure, send me the job ID.' : '');
  });
});

describe('Gate 5 — Multi-Portal Discovery & Deduplication', () => {
  it('parses public JSON API payloads for Greenhouse, Lever, Ashby, SmartRecruiters, and Workable', async () => {
    const gh = parseGreenhouseBoardJson('acme', 'Acme Corp', {
      jobs: [
        {
          id: 101,
          title: 'Backend Engineer',
          absolute_url: 'https://boards.greenhouse.io/acme/jobs/101',
          location: { name: 'Bengaluru, Remote' },
          content: '<p>Built with Go, TypeScript, AWS. 2-4 years experience.</p>',
        },
      ],
    });
    expect(gh).toHaveLength(1);
    expect(gh[0]!.title).toBe('Backend Engineer');

    const lever = parseLeverPostingsJson('acme', 'Acme Corp', [
      {
        id: 'l-1',
        text: 'Product Intern',
        hostedUrl: 'https://jobs.lever.co/acme/l-1',
        categories: { location: 'Mumbai', commitment: 'Internship' },
        descriptionPlain: 'SQL and Figma',
      },
    ]);
    expect(lever[0]!.employmentTypeText).toBe('Internship');

    const ashby = parseAshbyBoardJson('acme', 'Acme Corp', {
      jobs: [{ id: 'a-1', title: 'Frontend Developer', jobUrl: 'https://jobs.ashbyhq.com/acme/a-1', location: 'Pune', isRemote: true }],
    });
    expect(ashby[0]!.location).toContain('Remote');

    const sr = parseSmartRecruitersJson('acme', 'Acme Corp', {
      content: [{ id: 'sr-1', name: 'Data Analyst', location: { city: 'Hyderabad', country: 'IN' }, releasedDate: '2026-11-10T00:00:00Z' }],
    });
    expect(sr[0]!.url).toContain('jobs.smartrecruiters.com/acme/sr-1');

    const wk = parseWorkableJson('acme', 'Acme Corp', {
      results: [
        { shortcode: 'ABC123', title: 'QA Engineer', url: 'https://apply.workable.com/acme/j/ABC123/', city: 'Chennai', remote: false },
      ],
    });
    expect(wk[0]!.sourceJobId).toBe('ABC123');

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        jobs: [
          {
            id: 55,
            title: 'Platform Engineer',
            absolute_url: 'https://boards.greenhouse.io/acme/jobs/55',
            location: { name: 'Bengaluru' },
            content: 'TypeScript & Kubernetes, 18 LPA',
          },
        ],
      }),
    });
    const fetched = await fetchPublicAtsBoard(
      { provider: 'greenhouse', boardToken: 'acme', companyName: 'Acme' },
      undefined,
      mockFetch as never,
    );
    expect(fetched.jobs).toHaveLength(1);
    expect(fetched.jobs[0]!.skillsExtracted).toEqual(expect.arrayContaining(['typescript', 'kubernetes']));
    expect(fetched.jobs[0]!.compensation?.min).toBe(1_800_000);
  });

  it('classifies India & international job portals accurately and deduplicates cross-source repeats cleanly', () => {
    expect(classifyPortalUrl('https://www.naukri.com/job-listings-123').sourceId).toBe('naukri');
    expect(classifyPortalUrl('https://internshala.com/internship/detail/1').sourceId).toBe('internshala');
    expect(classifyPortalUrl('https://www.instahyre.com/job-999').sourceId).toBe('instahyre');
    expect(classifyPortalUrl('https://wellfound.com/jobs/888').sourceId).toBe('wellfound');
    expect(classifyPortalUrl('https://unstop.com/jobs/777').sourceId).toBe('unstop');
    expect(classifyPortalUrl('https://app.joinsuperset.com/jobs/666').sourceId).toBe('superset');
    expect(classifyPortalUrl('https://cutshort.io/job/555').sourceId).toBe('cutshort');
    expect(classifyPortalUrl('https://www.hirist.tech/j/444').sourceId).toBe('hirist');
    expect(classifyPortalUrl('https://www.iimjobs.com/j/333').sourceId).toBe('iimjobs');
    expect(classifyPortalUrl('https://www.foundit.in/job/222').sourceId).toBe('foundit');
    expect(classifyPortalUrl('https://acme.recruitee.com/o/1').sourceId).toBe('recruitee');

    const fromNaukri = normalizePortalCard(
      'naukri',
      'Naukri',
      { title: 'Software Engineer', company: 'Razorpay', location: 'Bengaluru', url: 'https://www.naukri.com/job-listings-razorpay-1' },
      undefined,
      1000,
    );
    const fromGreenhouse = normalizePortalCard(
      'greenhouse',
      'Greenhouse',
      {
        sourceJobId: 'gh-1',
        title: 'Software Engineer',
        company: 'Razorpay Inc.',
        location: 'Bengaluru, Karnataka',
        url: 'https://boards.greenhouse.io/razorpay/jobs/1',
        extra: { description: 'Go, PostgreSQL, AWS' },
      },
      { description: 'Go, PostgreSQL, AWS' },
      1000,
    );
    const merged = deduplicateJobs([fromNaukri, fromGreenhouse]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.id).toContain('greenhouse');
    expect(merged[0]!.alternateUrls).toContain('https://www.naukri.com/job-listings-razorpay-1');
  });
});

describe('Gate 6 — Local-First AI Router, Cost Estimation, Secret Scrubbing & Consent', () => {
  it('validates key formats, masks secrets, restricts local endpoints to loopback, and estimates request cost', () => {
    expect(maskApiKey('sk-proj-1234567890abcdefghijWXYZ')).toBe('sk-p••••WXYZ');
    expect(validateApiKeyFormat('openai-api', 'sk-1234567890abcdefghij').ok).toBe(true);
    expect(validateApiKeyFormat('openai-api', 'bad-key').ok).toBe(false);
    expect(validateApiKeyFormat('anthropic-api', 'sk-ant-1234567890abcdefghij').ok).toBe(true);
    expect(validateApiKeyFormat('gemini-api', 'AIzaSyAbCdEfGhIjKlMnOpQrStUv').ok).toBe(true);

    expect(validateLocalEndpointUrl('http://127.0.0.1:11434/v1').ok).toBe(true);
    expect(validateLocalEndpointUrl('http://localhost:1234/v1').ok).toBe(true);
    expect(validateLocalEndpointUrl('https://evil.example.com/v1').ok).toBe(false);

    const localEst = estimateRequestCost('local-openai', 'llama3.2', 'Hello world', 300);
    expect(localEst.isFreeLocal).toBe(true);
    expect(localEst.estimatedUsd).toBe(0);

    const cloudEst = estimateRequestCost('openai-api', 'gpt-4o-mini', 'a'.repeat(4000), 500);
    expect(cloudEst.isFreeLocal).toBe(false);
    expect(cloudEst.inputTokens).toBe(1000);
    expect(cloudEst.estimatedUsd).toBeGreaterThan(0);

    const scrubbed = sanitizeTextAgainstSecret('Failed with key sk-proj-secret123456789012', 'sk-proj-secret123456789012');
    expect(scrubbed).not.toContain('secret123456789012');
    expect(scrubbed).toContain('[REDACTED_API_KEY]');
  });

  it('requires explicit consent for cloud AI providers and runs local Chrome Built-in AI & local loopback without external transfer', async () => {
    expect(() => assertCloudConsent({ provider: 'openai-api', model: 'gpt-4o-mini', apiKey: 'sk-12345678901234567890' })).toThrow(
      /consent required/i,
    );
    expect(() => assertCloudConsent({ provider: 'local-openai', model: 'llama3.2' })).not.toThrow();

    vi.stubGlobal('LanguageModel', {
      availability: async () => 'readily',
      create: async () => ({
        prompt: async (q: string) => `Nano reply for ${q}`,
        destroy: vi.fn(),
      }),
    });
    const avail = await detectChromeBuiltInAi();
    expect(avail.available).toBe(true);
    const nano = await invokeStructuredAiPrompt({ provider: 'chrome-builtin', model: 'prompt-api' }, 'Draft hello');
    expect(nano.text).toBe('Nano reply for Draft hello');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ choices: [{ message: { content: 'Local Ollama response' } }] }),
      }),
    );
    const ollama = await invokeStructuredAiPrompt(
      { provider: 'local-openai', model: 'llama3.2', localBaseUrl: 'http://127.0.0.1:11434/v1' },
      'Hello Ollama',
    );
    expect(ollama.text).toBe('Local Ollama response');
  });
});
