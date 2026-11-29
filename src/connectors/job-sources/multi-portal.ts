/**
 * Gate 5 — Multi-Portal Discovery Engine & Cross-Source Deduplication (v0.62.0).
 *
 * Replaces LinkedIn scraping with:
 * 1. Public ATS API discovery (Greenhouse, Lever, Ashby, SmartRecruiters, Workable) when user-configured with company slugs.
 * 2. Compliant URL / page clipping / manual feed normalization across international ATS (Recruitee, Personio,
 *    Rippling, Teamtailor, Breezy) and Indian portals (Naukri, Internshala, Unstop, Superset, Cutshort,
 *    Wellfound, Hirist, IIMJobs, Foundit).
 * 3. Normalized metadata extraction (role, company, location, work mode, experience, compensation, skills,
 *    posted date, application deadline, direct apply route) and cross-source deduplication.
 */

import { canonicalCompany, dedupeKey, normalizeTitle, type Job } from '../../shared/domain/job';
import {
  hashText,
  parseCompensation,
  parseEmploymentType,
  parseWorkMode,
  type JobDetails,
  type RawJobCard,
  type SourceId,
} from './contract';

export type PublicAtsBoardProvider = 'greenhouse' | 'lever' | 'ashby' | 'smartrecruiters' | 'workable';

export interface PublicBoardTarget {
  provider: PublicAtsBoardProvider;
  boardToken: string;
  companyName?: string;
}

export interface DiscoveredPortalJob extends Job {
  experienceBand?: string;
  skillsExtracted?: string[];
}

const SKILL_KEYWORDS = [
  'typescript',
  'javascript',
  'python',
  'java',
  'go',
  'golang',
  'rust',
  'c++',
  'react',
  'next.js',
  'node.js',
  'sql',
  'postgresql',
  'mongodb',
  'redis',
  'aws',
  'gcp',
  'azure',
  'docker',
  'kubernetes',
  'terraform',
  'graphql',
  'rest',
  'machine learning',
  'llm',
  'figma',
  'product management',
  'excel',
  'power bi',
  'tableau',
] as const;

export function extractSkillsFromText(text: string): string[] {
  const lower = text.toLowerCase();
  const found: string[] = [];
  for (const kw of SKILL_KEYWORDS) {
    const esc = kw.replace(/[.+]/g, '\\$&');
    const re =
      kw.includes(' ') || kw.includes('+') ? new RegExp(`(?:^|[^a-z0-9])${esc}(?:$|[^a-z0-9])`, 'i') : new RegExp(`\\b${esc}\\b`, 'i');
    if (re.test(lower)) found.push(kw);
  }
  return found.slice(0, 12);
}

export function extractExperienceBand(text: string): string | undefined {
  const m =
    /\b(\d{1,2})\s*(?:\+|to|-|–)\s*(\d{1,2})?\s*(?:years?|yrs?)\b/i.exec(text) ??
    /\b(\d{1,2})\+?\s*(?:years?|yrs?)\s+of\s+experience\b/i.exec(text);
  if (!m?.[1]) return undefined;
  return m[2] ? `${m[1]}-${m[2]} yrs` : `${m[1]}+ yrs`;
}

export function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ---------- Public ATS JSON API Normalizers (Greenhouse, Lever, Ashby, SmartRecruiters, Workable) ---------- */

export function parseGreenhouseBoardJson(boardToken: string, companyName: string, payload: unknown): RawJobCard[] {
  const jobs = (payload as { jobs?: unknown[] })?.jobs;
  if (!Array.isArray(jobs)) return [];
  return jobs.flatMap(item => {
    const j = item as {
      id?: number | string;
      title?: string;
      absolute_url?: string;
      updated_at?: string;
      location?: { name?: string };
      content?: string;
    };
    if (!j.title || !j.absolute_url) return [];
    const postedAt = j.updated_at ? Date.parse(j.updated_at) : undefined;
    const desc = j.content ? stripHtmlTags(j.content) : '';
    return [
      {
        ...(j.id !== undefined ? { sourceJobId: String(j.id) } : {}),
        title: j.title.trim(),
        company: companyName || boardToken,
        location: j.location?.name?.trim() ?? '',
        url: j.absolute_url,
        ...(postedAt && Number.isFinite(postedAt) ? { postedAt } : {}),
        ...(desc ? { snippet: desc.slice(0, 600), extra: { description: desc.slice(0, 8000) } } : {}),
      } satisfies RawJobCard,
    ];
  });
}

export function parseLeverPostingsJson(boardToken: string, companyName: string, payload: unknown): RawJobCard[] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap(item => {
    const j = item as {
      id?: string;
      text?: string;
      hostedUrl?: string;
      applyUrl?: string;
      createdAt?: number;
      categories?: { location?: string; commitment?: string; team?: string };
      workplaceType?: string;
      descriptionPlain?: string;
    };
    if (!j.text || !(j.hostedUrl || j.applyUrl)) return [];
    const loc = j.categories?.location ?? '';
    return [
      {
        ...(j.id ? { sourceJobId: j.id } : {}),
        title: j.text.trim(),
        company: companyName || boardToken,
        location: [loc, j.workplaceType].filter(Boolean).join(' · '),
        url: j.hostedUrl ?? j.applyUrl!,
        ...(j.createdAt ? { postedAt: j.createdAt } : {}),
        ...(j.categories?.commitment ? { employmentTypeText: j.categories.commitment } : {}),
        ...(j.descriptionPlain
          ? { snippet: j.descriptionPlain.slice(0, 600), extra: { description: j.descriptionPlain.slice(0, 8000) } }
          : {}),
      } satisfies RawJobCard,
    ];
  });
}

export function parseAshbyBoardJson(boardToken: string, companyName: string, payload: unknown): RawJobCard[] {
  const jobs = (payload as { jobs?: unknown[]; jobPostings?: unknown[] })?.jobs ?? (payload as { jobPostings?: unknown[] })?.jobPostings;
  if (!Array.isArray(jobs)) return [];
  return jobs.flatMap(item => {
    const j = item as {
      id?: string;
      title?: string;
      jobUrl?: string;
      applyUrl?: string;
      location?: string;
      employmentType?: string;
      isRemote?: boolean;
      publishedAt?: string;
      descriptionPlain?: string;
    };
    const url =
      j.jobUrl ?? j.applyUrl ?? (j.id ? `https://jobs.ashbyhq.com/${encodeURIComponent(boardToken)}/${encodeURIComponent(j.id)}` : '');
    if (!j.title || !url) return [];
    const postedAt = j.publishedAt ? Date.parse(j.publishedAt) : undefined;
    return [
      {
        ...(j.id ? { sourceJobId: j.id } : {}),
        title: j.title.trim(),
        company: companyName || boardToken,
        location: [j.location, j.isRemote ? 'Remote' : ''].filter(Boolean).join(' · '),
        url,
        ...(postedAt && Number.isFinite(postedAt) ? { postedAt } : {}),
        ...(j.employmentType ? { employmentTypeText: j.employmentType } : {}),
        ...(j.descriptionPlain
          ? { snippet: j.descriptionPlain.slice(0, 600), extra: { description: j.descriptionPlain.slice(0, 8000) } }
          : {}),
      } satisfies RawJobCard,
    ];
  });
}

export function parseSmartRecruitersJson(boardToken: string, companyName: string, payload: unknown): RawJobCard[] {
  const content = (payload as { content?: unknown[] })?.content;
  if (!Array.isArray(content)) return [];
  return content.flatMap(item => {
    const j = item as {
      id?: string;
      name?: string;
      ref?: string;
      releasedDate?: string;
      location?: { city?: string; country?: string; remote?: boolean };
      typeOfEmployment?: { label?: string };
      company?: { name?: string };
    };
    if (!j.name || !j.id) return [];
    const url = `https://jobs.smartrecruiters.com/${encodeURIComponent(boardToken)}/${encodeURIComponent(j.id)}`;
    const postedAt = j.releasedDate ? Date.parse(j.releasedDate) : undefined;
    const loc = [j.location?.city, j.location?.country, j.location?.remote ? 'Remote' : ''].filter(Boolean).join(', ');
    return [
      {
        sourceJobId: j.id,
        title: j.name.trim(),
        company: j.company?.name ?? (companyName || boardToken),
        location: loc,
        url,
        ...(postedAt && Number.isFinite(postedAt) ? { postedAt } : {}),
        ...(j.typeOfEmployment?.label ? { employmentTypeText: j.typeOfEmployment.label } : {}),
      } satisfies RawJobCard,
    ];
  });
}

export function parseWorkableJson(boardToken: string, companyName: string, payload: unknown): RawJobCard[] {
  const jobs = (payload as { jobs?: unknown[]; results?: unknown[] })?.jobs ?? (payload as { results?: unknown[] })?.results;
  if (!Array.isArray(jobs)) return [];
  return jobs.flatMap(item => {
    const j = item as {
      shortcode?: string;
      id?: string;
      title?: string;
      url?: string;
      shortlink?: string;
      location?: string;
      city?: string;
      country?: string;
      remote?: boolean;
      employment_type?: string;
      published?: string;
    };
    const code = j.shortcode ?? j.id;
    const url =
      j.url ?? j.shortlink ?? (code ? `https://apply.workable.com/${encodeURIComponent(boardToken)}/j/${encodeURIComponent(code)}/` : '');
    if (!j.title || !url) return [];
    const loc = j.location ?? ([j.city, j.country, j.remote ? 'Remote' : ''].filter(Boolean).join(', ') || '');
    const postedAt = j.published ? Date.parse(j.published) : undefined;
    return [
      {
        ...(code ? { sourceJobId: code } : {}),
        title: j.title.trim(),
        company: companyName || boardToken,
        location: loc,
        url,
        ...(postedAt && Number.isFinite(postedAt) ? { postedAt } : {}),
        ...(j.employment_type ? { employmentTypeText: j.employment_type } : {}),
      } satisfies RawJobCard,
    ];
  });
}

export function publicBoardEndpoint(target: PublicBoardTarget): { url: string; origin: string } {
  const token = encodeURIComponent(target.boardToken.trim());
  switch (target.provider) {
    case 'greenhouse':
      return {
        url: `https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true`,
        origin: 'https://boards-api.greenhouse.io/*',
      };
    case 'lever':
      return {
        url: `https://api.lever.co/v0/postings/${token}?mode=json`,
        origin: 'https://api.lever.co/*',
      };
    case 'ashby':
      return {
        url: `https://api.ashbyhq.com/posting-api/job-board/${token}`,
        origin: 'https://api.ashbyhq.com/*',
      };
    case 'smartrecruiters':
      return {
        url: `https://api.smartrecruiters.com/v1/companies/${token}/postings?limit=50`,
        origin: 'https://api.smartrecruiters.com/*',
      };
    case 'workable':
      return {
        url: `https://apply.workable.com/api/v3/accounts/${token}/jobs`,
        origin: 'https://apply.workable.com/*',
      };
  }
}

export async function fetchPublicAtsBoard(
  target: PublicBoardTarget,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<{ jobs: DiscoveredPortalJob[]; sourceId: PublicAtsBoardProvider; endpoint: string }> {
  const { url } = publicBoardEndpoint(target);
  const res = await fetcher(url, {
    ...(target.provider === 'workable'
      ? {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ query: '', location: [], department: [], worktype: [], remote: [] }),
        }
      : { method: 'GET' }),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) {
    throw new Error(`${target.provider} board "${target.boardToken}" returned HTTP ${res.status}. Check the company board token.`);
  }
  const json = (await res.json()) as unknown;
  const company = target.companyName?.trim() || target.boardToken;
  let cards: RawJobCard[] = [];
  if (target.provider === 'greenhouse') cards = parseGreenhouseBoardJson(target.boardToken, company, json);
  else if (target.provider === 'lever') cards = parseLeverPostingsJson(target.boardToken, company, json);
  else if (target.provider === 'ashby') cards = parseAshbyBoardJson(target.boardToken, company, json);
  else if (target.provider === 'smartrecruiters') cards = parseSmartRecruitersJson(target.boardToken, company, json);
  else if (target.provider === 'workable') cards = parseWorkableJson(target.boardToken, company, json);

  const now = Date.now();
  const normalized = cards.map(card => normalizePortalCard(target.provider, company, card, undefined, now));
  return { jobs: normalized, sourceId: target.provider, endpoint: url };
}

/* ---------- Portal & URL Identification (ATS + India Portals) ---------- */

const PORTAL_HOST_RULES: [RegExp, SourceId, string][] = [
  [/(^|\.)greenhouse\.io$/i, 'greenhouse', 'Greenhouse'],
  [/(^|\.)lever\.co$/i, 'lever', 'Lever'],
  [/(^|\.)ashbyhq\.com$/i, 'ashby', 'Ashby'],
  [/(^|\.)smartrecruiters\.com$/i, 'smartrecruiters', 'SmartRecruiters'],
  [/(^|\.)workable\.com$/i, 'workable', 'Workable'],
  [/(^|\.)recruitee\.com$/i, 'recruitee', 'Recruitee'],
  [/(^|\.)personio\.(de|com)$/i, 'personio', 'Personio'],
  [/(^|\.)rippling\.com$/i, 'rippling', 'Rippling'],
  [/(^|\.)teamtailor\.com$/i, 'teamtailor', 'Teamtailor'],
  [/(^|\.)breezy\.hr$/i, 'breezy', 'Breezy HR'],
  [/(^|\.)naukri\.com$/i, 'naukri', 'Naukri'],
  [/(^|\.)internshala\.com$/i, 'internshala', 'Internshala'],
  [/(^|\.)instahyre\.com$/i, 'instahyre', 'Instahyre'],
  [/(^|\.)wellfound\.com$/i, 'wellfound', 'Wellfound'],
  [/(^|\.)unstop\.com$/i, 'unstop', 'Unstop'],
  [/(^|\.)joinsuperset\.com$/i, 'superset', 'Superset'],
  [/(^|\.)cutshort\.io$/i, 'cutshort', 'Cutshort'],
  [/(^|\.)hirist\.tech$/i, 'hirist', 'Hirist'],
  [/(^|\.)iimjobs\.com$/i, 'iimjobs', 'IIMJobs'],
  [/(^|\.)foundit\.in$/i, 'foundit', 'Foundit'],
];

export function classifyPortalUrl(rawUrl: string): { sourceId: SourceId; sourceName: string; atsHost?: string } {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    for (const [re, id, name] of PORTAL_HOST_RULES) {
      if (re.test(host)) return { sourceId: id, sourceName: name, atsHost: host };
    }
    return { sourceId: 'user-url', sourceName: host.replace(/^www\./, ''), atsHost: host };
  } catch {
    return { sourceId: 'user-url', sourceName: 'Manual URL' };
  }
}

export function normalizePortalCard(
  source: SourceId,
  sourceName: string,
  card: RawJobCard,
  details?: JobDetails,
  now = Date.now(),
): DiscoveredPortalJob {
  const description = details?.description ?? card.extra?.description ?? card.snippet ?? '';
  const combinedText = `${card.title} ${card.location ?? ''} ${card.snippet ?? ''} ${description}`;
  const workMode = details?.workMode ?? parseWorkMode(combinedText);
  const employmentType = details?.employmentType ?? parseEmploymentType(`${card.employmentTypeText ?? ''} ${card.title}`);
  const compensation = details?.compensation ?? parseCompensation(card.compensationText ?? description);
  const skillsExtracted = extractSkillsFromText(combinedText);
  const experienceBand = extractExperienceBand(combinedText);

  const key = dedupeKey({
    company: card.company,
    title: card.title,
    location: card.location ?? '',
    source,
    ...(card.sourceJobId ? { sourceJobId: card.sourceJobId } : {}),
    canonicalUrl: card.url,
    employmentType,
  });

  return {
    id: `job:${source}:${card.sourceJobId ?? hashText(card.url)}`,
    sourceId: card.sourceJobId ?? hashText(card.url),
    sourceName,
    canonicalUrl: card.url,
    alternateUrls: [],
    duplicateGroupId: key,
    companyName: card.company,
    title: card.title,
    normalizedTitle: normalizeTitle(card.title),
    seniority: /\b(intern|trainee)\b/i.test(card.title)
      ? 'intern'
      : /\b(senior|sr\.?|staff|principal)\b/i.test(card.title)
        ? 'senior'
        : /\b(lead|manager|head)\b/i.test(card.title)
          ? 'lead'
          : 'entry',
    employmentType,
    location: card.location ?? '',
    workMode,
    ...(compensation ? { compensation } : {}),
    ...(card.postedAt ? { postedAt: card.postedAt } : {}),
    observedAt: now,
    ...(details?.deadline ? { deadline: details.deadline } : {}),
    availability: 'open',
    ...(description ? { description: description.slice(0, 8000), descriptionHash: hashText(description) } : {}),
    requirements: details?.requirements ?? skillsExtracted,
    responsibilities: details?.responsibilities ?? [],
    applyType:
      source === 'naukri' || source === 'internshala' || source === 'instahyre' || source === 'wellfound' ? 'employer-site' : 'ats',
    applyUrl: details?.applyUrl ?? card.url,
    ...(details?.atsHost ? { atsHost: details.atsHost } : {}),
    effort: 'medium',
    createdAt: now,
    updatedAt: now,
    ...(experienceBand ? { experienceBand } : {}),
    skillsExtracted,
  };
}

/* ---------- Cross-Source Deduplication ---------- */

const SOURCE_PRIORITY: Partial<Record<string, number>> = {
  greenhouse: 100,
  lever: 95,
  ashby: 95,
  workable: 90,
  smartrecruiters: 88,
  recruitee: 85,
  personio: 85,
  rippling: 85,
  teamtailor: 85,
  breezy: 85,
  wellfound: 75,
  instahyre: 70,
  cutshort: 70,
  naukri: 65,
  internshala: 65,
  unstop: 65,
  superset: 65,
  hirist: 60,
  iimjobs: 60,
  foundit: 55,
  'user-url': 50,
};

function canonicalizeUrlForDedupe(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) {
      if (/^utm_|^gh_src$|^source$|^ref$/i.test(k)) u.searchParams.delete(k);
    }
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}${u.search}`.toLowerCase();
  } catch {
    return raw.trim().toLowerCase();
  }
}

function dedupeSignature(job: Job): string {
  const co = canonicalCompany(job.companyName);
  const title = normalizeTitle(job.title);
  const loc = (job.location || '').split(',')[0]!.trim().toLowerCase();
  return `${co}|${title}|${loc}`;
}

/**
 * Merges duplicate postings discovered across multiple ATS & Indian portals while preserving alternate URLs
 * and keeping direct ATS application links prioritized over aggregator listings.
 */
export function deduplicateJobs<T extends Job>(jobs: readonly T[]): T[] {
  const bySignature = new Map<string, T>();
  const byUrl = new Map<string, string>();

  const scoreOf = (j: T): number => {
    const src = j.id.split(':')[1] ?? '';
    return (SOURCE_PRIORITY[src] ?? 40) + (j.description ? 15 : 0) + (j.compensation ? 5 : 0);
  };

  for (const job of jobs) {
    const urlKey = canonicalizeUrlForDedupe(job.canonicalUrl);
    const sig = byUrl.get(urlKey) ?? dedupeSignature(job);
    byUrl.set(urlKey, sig);

    const existing = bySignature.get(sig);
    if (!existing) {
      bySignature.set(sig, { ...job, duplicateGroupId: job.duplicateGroupId || sig, alternateUrls: [...job.alternateUrls] });
      continue;
    }

    const preferNew = scoreOf(job) > scoreOf(existing);
    const winner = preferNew ? job : existing;
    const loser = preferNew ? existing : job;
    const mergedAlts = Array.from(
      new Set([
        ...winner.alternateUrls,
        ...loser.alternateUrls,
        ...(canonicalizeUrlForDedupe(loser.canonicalUrl) !== canonicalizeUrlForDedupe(winner.canonicalUrl) ? [loser.canonicalUrl] : []),
      ]),
    );
    bySignature.set(sig, {
      ...winner,
      duplicateGroupId: existing.duplicateGroupId || sig,
      alternateUrls: mergedAlts,
    });
  }

  return [...bySignature.values()];
}
