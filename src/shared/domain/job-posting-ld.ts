/**
 * schema.org `JobPosting` read out of a page's JSON-LD.
 *
 * Two copies of this walk already existed in `content/apply.ts`: one assembling prompt text for the model, one
 * filling in a job's title, company and location. Both re-implemented the same awkward parts — a root that may be
 * an object or an array, an `@graph` wrapper, a `@type` that may itself be an array — and neither produced a
 * structured record anything else could use. This is the one implementation, and it returns fields rather than
 * sentences, which is what a source adapter needs.
 *
 * Why it is worth having beyond removing the duplication: Google requires this markup on a job page for the page
 * to be eligible for its job-search results, so publishers emit it deliberately, for machines. That makes it the
 * one extraction route that works the same on an employer's careers page, an ATS-hosted posting and a good share
 * of job boards, without a parser per site.
 *
 * It is deliberately free of dependencies and of any DOM API beyond `querySelectorAll`, so the content-script
 * bundle, the service worker and the tests can all use it. Nothing here guesses: a field the markup does not
 * carry comes back undefined, because a job record with an invented posting date is worse than one without.
 */

export interface JobPostingLd {
  title?: string;
  company?: string;
  companyUrl?: string;
  /** The description as the markup gave it, which is usually HTML. */
  descriptionHtml?: string;
  /** Plain text, when a converter was supplied or the markup was already plain. */
  description?: string;
  locality?: string;
  region?: string;
  country?: string;
  /** Joined "City, Region, Country" from whatever parts were present. */
  location?: string;
  datePosted?: number;
  validThrough?: number;
  employmentType?: string;
  /**
   * The employer's own requisition identifier. schema.org puts it in `identifier`, which is how a careers page
   * states the number the employer uses internally, and it is the strongest cross-source identity signal there is.
   */
  employerRequisitionId?: string;
  salaryMin?: number;
  salaryMax?: number;
  salaryCurrency?: string;
  salaryUnit?: string;
  /** True only where the markup says so explicitly, via `jobLocationType: TELECOMMUTE`. */
  remote?: boolean;
}

type Bag = Record<string, unknown>;
const isBag = (v: unknown): v is Bag => !!v && typeof v === 'object';
const str = (v: unknown): string | undefined => {
  if (typeof v === 'string') return v.trim() || undefined;
  if (typeof v === 'number') return String(v);
  return undefined;
};
const time = (v: unknown): number | undefined => {
  const text = str(v);
  if (!text) return undefined;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : undefined;
};
const num = (v: unknown): number | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const text = str(v);
  if (!text) return undefined;
  const parsed = Number(text.replace(/[,\s]/g, ''));
  return Number.isFinite(parsed) ? parsed : undefined;
};

/** `@type` may be a string or an array of them, and casing is not guaranteed. */
const isJobPosting = (node: Bag): boolean => {
  const type = node['@type'];
  const types = Array.isArray(type) ? type : [type];
  return types.some(t => typeof t === 'string' && t.toLowerCase() === 'jobposting');
};

/** Flattens the shapes a page may use: a bare object, an array, or either wrapped in `@graph`. */
function flatten(data: unknown): Bag[] {
  const roots = Array.isArray(data) ? data : [data];
  const out: Bag[] = [];
  for (const root of roots) {
    if (!isBag(root)) continue;
    const graph = root['@graph'];
    if (Array.isArray(graph)) {
      for (const node of graph) if (isBag(node)) out.push(node);
      continue;
    }
    out.push(root);
  }
  return out;
}

/**
 * The requisition identifier. schema.org allows a bare string or a `PropertyValue`; a `PropertyValue` whose name
 * says it is a requisition is the clearest case, but the value is taken either way because that is what the field
 * is for. Anything implausibly short is ignored rather than turned into a dedup key.
 */
function requisitionOf(node: Bag): string | undefined {
  const raw = node['identifier'];
  const candidates = Array.isArray(raw) ? raw : [raw];
  for (const candidate of candidates) {
    const direct = str(candidate);
    if (direct && direct.length >= 2) return direct;
    if (isBag(candidate)) {
      const value = str(candidate['value']) ?? str(candidate['name']);
      if (value && value.length >= 2) return value;
    }
  }
  return undefined;
}

function salaryOf(node: Bag): Pick<JobPostingLd, 'salaryMin' | 'salaryMax' | 'salaryCurrency' | 'salaryUnit'> {
  const base = node['baseSalary'];
  if (!isBag(base)) return {};
  const currency = str(base['currency']);
  const value = base['value'];
  if (!isBag(value)) {
    const flat = num(value);
    return { ...(flat !== undefined ? { salaryMin: flat, salaryMax: flat } : {}), ...(currency ? { salaryCurrency: currency } : {}) };
  }
  const min = num(value['minValue']) ?? num(value['value']);
  const max = num(value['maxValue']) ?? num(value['value']);
  const unit = str(value['unitText']);
  return {
    ...(min !== undefined ? { salaryMin: min } : {}),
    ...(max !== undefined ? { salaryMax: max } : {}),
    ...(currency ? { salaryCurrency: currency } : {}),
    ...(unit ? { salaryUnit: unit } : {}),
  };
}

function placeOf(node: Bag): Pick<JobPostingLd, 'locality' | 'region' | 'country' | 'location'> {
  const raw = node['jobLocation'];
  const first = (Array.isArray(raw) ? raw : [raw]).find(isBag);
  const address = first && isBag(first['address']) ? (first['address'] as Bag) : undefined;
  const locality = str(address?.['addressLocality']);
  const region = str(address?.['addressRegion']);
  const country = (() => {
    const c = address?.['addressCountry'];
    return str(c) ?? (isBag(c) ? str(c['name']) : undefined);
  })();
  const location = [locality, region, country].filter(Boolean).join(', ') || undefined;
  return {
    ...(locality ? { locality } : {}),
    ...(region ? { region } : {}),
    ...(country ? { country } : {}),
    ...(location ? { location } : {}),
  };
}

/** One `JobPosting` node turned into a record. `htmlToText`, when given, converts the description. */
export function fromNode(node: Bag, htmlToText?: (html: string) => string): JobPostingLd {
  const org = isBag(node['hiringOrganization']) ? (node['hiringOrganization'] as Bag) : undefined;
  const descriptionHtml = str(node['description']);
  const employmentType = (() => {
    const t = node['employmentType'];
    return str(Array.isArray(t) ? t.find(x => typeof x === 'string') : t);
  })();
  const remote = (() => {
    const t = str(node['jobLocationType']);
    return t && /telecommute/i.test(t) ? true : undefined;
  })();
  const requisition = requisitionOf(node);
  const title = str(node['title']);
  const company = str(org?.['name']);
  const companyUrl = str(org?.['sameAs']) ?? str(org?.['url']);
  const datePosted = time(node['datePosted']);
  const validThrough = time(node['validThrough']);
  const description = descriptionHtml
    ? htmlToText
      ? htmlToText(descriptionHtml)
      : descriptionHtml
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
    : undefined;
  return {
    ...(title ? { title } : {}),
    ...(company ? { company } : {}),
    ...(companyUrl ? { companyUrl } : {}),
    ...(descriptionHtml ? { descriptionHtml } : {}),
    ...(description ? { description } : {}),
    ...placeOf(node),
    ...(datePosted !== undefined ? { datePosted } : {}),
    ...(validThrough !== undefined ? { validThrough } : {}),
    ...(employmentType ? { employmentType } : {}),
    ...(requisition ? { employerRequisitionId: requisition } : {}),
    ...salaryOf(node),
    ...(remote !== undefined ? { remote } : {}),
  };
}

/** Every `JobPosting` in one JSON-LD payload. Unparseable JSON yields nothing rather than throwing. */
export function readJobPostingsFromJson(text: string, htmlToText?: (html: string) => string): JobPostingLd[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  return flatten(data)
    .filter(isJobPosting)
    .map(node => fromNode(node, htmlToText));
}

/** Every `JobPosting` carried by a document's `<script type="application/ld+json">` blocks. */
export function readJobPostings(doc: ParentNode, htmlToText?: (html: string) => string): JobPostingLd[] {
  const out: JobPostingLd[] = [];
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]'))
    out.push(...readJobPostingsFromJson(script.textContent ?? '', htmlToText));
  return out;
}

/**
 * The best single posting on a page, merged field by field across every node found. Pages routinely carry one
 * node with the description and another with the employer, so taking only the first loses half the record.
 */
export function readJobPosting(doc: ParentNode, htmlToText?: (html: string) => string): JobPostingLd | undefined {
  const all = readJobPostings(doc, htmlToText);
  if (!all.length) return undefined;
  const merged: JobPostingLd = {};
  for (const posting of all)
    for (const [key, value] of Object.entries(posting))
      if (value !== undefined && (merged as Record<string, unknown>)[key] === undefined) (merged as Record<string, unknown>)[key] = value;
  return merged;
}
