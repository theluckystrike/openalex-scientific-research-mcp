import type { FetchText } from './types.js';

export const REPO = 'openalex-scientific-research-mcp';
export const OPENALEX_API = 'https://api.openalex.org';
export const POLITE_MAILTO = 'hello@mcpstamp.com';
export const FREE_SERVERS_URL = 'https://mcpstamp.com/free-servers/';
export const SERVER_PAGE_URL = 'https://mcpstamp.com/free-servers/openalex-scientific-research-mcp/';
export const CHECK_URL = 'https://mcpstamp.com/check/';
export const SERVICES_URL = 'https://mcpstamp.com/services/#audit';
export const BUNDLE_URL = `https://mcp.zovo.one/buy/bundle?src=gh.${REPO}`;

export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InputError';
  }
}

export function shortId(id: string | null | undefined): string | null {
  if (!id) return null;
  const trimmed = id.trim();
  const match = trimmed.match(/\/([A-Z]\d+)$/i);
  if (match) return match[1].toUpperCase();
  if (/^[A-Z]\d+$/i.test(trimmed)) return trimmed.toUpperCase();
  return trimmed;
}

export function reconstructAbstract(
  invertedIndex: Record<string, number[]> | null | undefined,
  maxChars = 3000
): string | null {
  if (!invertedIndex || typeof invertedIndex !== 'object') return null;
  const words: string[] = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === 'number' && pos >= 0) {
        words[pos] = word;
      }
    }
  }
  const joined = words.filter((w) => typeof w === 'string' && w.length > 0).join(' ').trim();
  if (!joined) return null;
  if (joined.length <= maxChars) return joined;
  return `${joined.slice(0, maxChars).trimEnd()}...`;
}

export function normalizeWorkId(raw: string): string {
  const value = raw.trim();
  if (!value) throw new InputError('work id or DOI is required.');
  if (/^https?:\/\/openalex\.org\/W\d+$/i.test(value)) {
    return value.split('/').pop()!.toUpperCase();
  }
  if (/^W\d+$/i.test(value)) {
    return value.toUpperCase();
  }
  if (/^https?:\/\/doi\.org\//i.test(value)) {
    return value;
  }
  if (/^doi:/i.test(value)) {
    return `https://doi.org/${value.slice(4).trim()}`;
  }
  if (/^10\.\d{4,9}\/\S+$/.test(value)) {
    return `https://doi.org/${value}`;
  }
  if (/^pmid:\d+$/i.test(value)) {
    return value.toLowerCase();
  }
  throw new InputError(
    `Invalid work identifier "${raw}". Provide an OpenAlex ID (e.g. "W2179438025"), a DOI (e.g. "10.1186/s13059-014-0550-8"), or a PMID (e.g. "pmid:25516281").`
  );
}

function buildUrl(path: string, params: Record<string, string | number | undefined>, apiKey?: string): string {
  const url = new URL(`${OPENALEX_API}${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }
  url.searchParams.set('mailto', POLITE_MAILTO);
  if (apiKey) url.searchParams.set('api_key', apiKey);
  return url.toString();
}

async function fetchJson<T>(fetchText: FetchText, url: string, cacheTtl = 3600): Promise<T> {
  const text = await fetchText(url, { cacheTtl });
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error('upstream returned invalid JSON');
  }
}

function isRateLimited(e: unknown): boolean {
  return e instanceof Error && /HTTP 429/.test(e.message);
}

function clamp(n: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

// Zero-cost OpenAlex fallback: /autocomplete/{entity} + parallel zero-cost single-record lookups
async function autocompleteAndEnrich(
  fetchText: FetchText,
  entity: 'works' | 'authors' | 'institutions' | 'funders',
  q: string | undefined,
  filter: string | undefined,
  limit: number,
  sortByCitations: boolean
): Promise<{ totalCount: number; results: any[]; sourceUrl: string }> {
  const acUrl = buildUrl(`/autocomplete/${entity}`, { q, filter });
  const acData = await fetchJson<any>(fetchText, acUrl, 1800);
  const rawItems: any[] = Array.isArray(acData.results) ? acData.results : [];
  const totalCount = acData.meta?.count ?? rawItems.length;

  const ordered = sortByCitations
    ? [...rawItems].sort((a, b) => (b.cited_by_count ?? 0) - (a.cited_by_count ?? 0))
    : rawItems;

  const slice = ordered.slice(0, Math.min(limit, 8));
  const enriched = await Promise.all(
    slice.map(async (item) => {
      const id = shortId(item.id);
      if (!id) return item;
      try {
        return await fetchJson<any>(fetchText, buildUrl(`/${entity}/${id}`, {}), 3600);
      } catch {
        return item;
      }
    })
  );

  return { totalCount, results: enriched, sourceUrl: acUrl };
}

function mapWorkSummary(w: any) {
  const authors = Array.isArray(w.authorships)
    ? w.authorships.slice(0, 5).map((a: any) => ({
        name: a?.author?.display_name ?? null,
        id: shortId(a?.author?.id),
        institution: a?.institutions?.[0]?.display_name ?? null,
      }))
    : w.hint
      ? [{ name: String(w.hint), id: null, institution: null }]
      : [];
  return {
    id: shortId(w.id),
    openalex_url: w.id ?? null,
    doi: w.doi ?? w.external_id ?? null,
    title: w.title ?? w.display_name ?? null,
    publication_year: w.publication_year ?? null,
    publication_date: w.publication_date ?? null,
    type: w.type ?? w.entity_type ?? null,
    venue: w.primary_location?.source?.display_name ?? null,
    cited_by_count: w.cited_by_count ?? 0,
    open_access: {
      is_oa: Boolean(w.open_access?.is_oa),
      oa_status: w.open_access?.oa_status ?? null,
      oa_url: w.open_access?.oa_url ?? null,
    },
    authors,
    topics: Array.isArray(w.topics)
      ? w.topics.slice(0, 3).map((t: any) => t?.display_name).filter(Boolean)
      : [],
  };
}

export interface SearchWorksParams {
  query: string;
  year?: number;
  year_from?: number;
  year_to?: number;
  open_access?: boolean;
  min_citations?: number;
  sort?: 'relevance' | 'cited_by_count' | 'publication_date';
  limit?: number;
}

export async function searchWorks(fetchText: FetchText, params: SearchWorksParams, apiKey?: string) {
  const query = params.query?.trim();
  if (!query) throw new InputError('query is required.');

  const limit = clamp(params.limit, 10, 1, 25);
  const filters: string[] = [];

  if (typeof params.year === 'number') {
    filters.push(`publication_year:${Math.trunc(params.year)}`);
  } else if (typeof params.year_from === 'number' || typeof params.year_to === 'number') {
    const from = typeof params.year_from === 'number' ? Math.trunc(params.year_from) : 1800;
    const to = typeof params.year_to === 'number' ? Math.trunc(params.year_to) : new Date().getUTCFullYear() + 1;
    if (from > to) throw new InputError('year_from must be less than or equal to year_to.');
    filters.push(`publication_year:${from}-${to}`);
  }

  if (typeof params.open_access === 'boolean') {
    filters.push(`open_access.is_oa:${params.open_access}`);
  }

  if (typeof params.min_citations === 'number' && params.min_citations > 0) {
    filters.push(`cited_by_count:>${Math.trunc(params.min_citations) - 1}`);
  }

  const sortMap: Record<string, string | undefined> = {
    relevance: 'relevance_score:desc',
    cited_by_count: 'cited_by_count:desc',
    publication_date: 'publication_date:desc',
  };
  const sort = params.sort ? sortMap[params.sort] : 'relevance_score:desc';
  const filterStr = filters.length > 0 ? filters.join(',') : undefined;

  let url = buildUrl(
    '/works',
    { search: query, filter: filterStr, sort, 'per-page': limit },
    apiKey
  );

  let results: ReturnType<typeof mapWorkSummary>[];
  let totalCount: number;

  try {
    const data = await fetchJson<any>(fetchText, url, 1800);
    results = Array.isArray(data.results) ? data.results.map(mapWorkSummary) : [];
    totalCount = data.meta?.count ?? results.length;
  } catch (e) {
    if (!isRateLimited(e)) throw e;
    const fb = await autocompleteAndEnrich(
      fetchText,
      'works',
      query,
      filterStr,
      limit,
      params.sort === 'cited_by_count'
    );
    results = fb.results.map(mapWorkSummary);
    if (params.sort === 'publication_date') {
      results.sort((a, b) => (b.publication_year ?? 0) - (a.publication_year ?? 0));
    }
    totalCount = fb.totalCount;
    url = fb.sourceUrl;
  }

  const top = results[0];
  const summary = top
    ? `Found ${totalCount.toLocaleString('en-US')} OpenAlex works for "${query}"; returning ${results.length}. Top result: "${top.title}" (${top.publication_year ?? 'n/a'}, ${top.cited_by_count} citations, ${top.id}).`
    : `Found 0 OpenAlex works matching "${query}".`;

  return {
    summary,
    query,
    total_count: totalCount,
    returned: results.length,
    filters_applied: filters,
    works: results,
    source_url: url,
  };
}

export interface GetWorkParams {
  id: string;
}

export async function getWork(fetchText: FetchText, params: GetWorkParams, apiKey?: string) {
  const normalized = normalizeWorkId(params.id);
  const url = buildUrl(
    `/works/${encodeURIComponent(normalized).replace(/%3A/g, ':').replace(/%2F/g, '/')}`,
    {},
    apiKey
  );

  const w = await fetchJson<any>(fetchText, url, 3600);
  const workId = shortId(w.id);
  const abstract = reconstructAbstract(w.abstract_inverted_index);

  const authors = Array.isArray(w.authorships)
    ? w.authorships.slice(0, 20).map((a: any) => ({
        name: a?.author?.display_name ?? null,
        id: shortId(a?.author?.id),
        orcid: a?.author?.orcid ?? null,
        position: a?.author_position ?? null,
        institutions: Array.isArray(a?.institutions)
          ? a.institutions.map((i: any) => ({
              id: shortId(i?.id),
              name: i?.display_name ?? null,
              country_code: i?.country_code ?? null,
            }))
          : [],
      }))
    : [];

  const concepts = Array.isArray(w.concepts)
    ? w.concepts.slice(0, 10).map((c: any) => ({
        id: shortId(c?.id),
        name: c?.display_name ?? null,
        score: c?.score ?? null,
      }))
    : [];

  const topics = Array.isArray(w.topics)
    ? w.topics.slice(0, 5).map((t: any) => ({
        id: shortId(t?.id),
        name: t?.display_name ?? null,
        field: t?.field?.display_name ?? null,
        domain: t?.domain?.display_name ?? null,
      }))
    : [];

  const countsByYear = Array.isArray(w.counts_by_year)
    ? w.counts_by_year.map((c: any) => ({
        year: c.year,
        cited_by_count: c.cited_by_count,
      }))
    : [];

  const title = w.title ?? w.display_name ?? 'Untitled work';
  const venue = w.primary_location?.source?.display_name ?? null;
  const summary = `${title} (${workId ?? normalized}, ${w.publication_year ?? 'n/a'}): ${w.cited_by_count ?? 0} citations, ${w.open_access?.is_oa ? `open access (${w.open_access?.oa_status ?? 'oa'})` : 'closed access'}${venue ? `, published in ${venue}` : ''}.`;

  return {
    summary,
    id: workId,
    openalex_url: w.id ?? null,
    doi: w.doi ?? null,
    title,
    publication_year: w.publication_year ?? null,
    publication_date: w.publication_date ?? null,
    type: w.type ?? null,
    language: w.language ?? null,
    venue,
    cited_by_count: w.cited_by_count ?? 0,
    fwci: w.fwci ?? null,
    referenced_works_count: w.referenced_works_count ?? (Array.isArray(w.referenced_works) ? w.referenced_works.length : 0),
    open_access: {
      is_oa: Boolean(w.open_access?.is_oa),
      oa_status: w.open_access?.oa_status ?? null,
      oa_url: w.open_access?.oa_url ?? null,
    },
    abstract,
    authors,
    concepts,
    topics,
    counts_by_year: countsByYear,
    source_url: url,
  };
}

export interface SearchAuthorsParams {
  query?: string;
  institution?: string;
  min_h_index?: number;
  min_works?: number;
  sort?: 'relevance' | 'cited_by_count' | 'works_count';
  limit?: number;
}

function mapAuthor(a: any) {
  return {
    id: shortId(a.id),
    openalex_url: a.id ?? null,
    orcid: a.orcid ?? a.external_id ?? null,
    display_name: a.display_name ?? null,
    works_count: a.works_count ?? 0,
    cited_by_count: a.cited_by_count ?? 0,
    h_index: a.summary_stats?.h_index ?? null,
    i10_index: a.summary_stats?.i10_index ?? null,
    two_yr_mean_citedness:
      typeof a.summary_stats?.['2yr_mean_citedness'] === 'number'
        ? Number(a.summary_stats['2yr_mean_citedness'].toFixed(2))
        : null,
    last_known_institutions: Array.isArray(a.last_known_institutions)
      ? a.last_known_institutions.slice(0, 3).map((i: any) => ({
          id: shortId(i?.id),
          name: i?.display_name ?? null,
          country_code: i?.country_code ?? null,
        }))
      : [],
    top_topics: Array.isArray(a.topics)
      ? a.topics.slice(0, 3).map((t: any) => t?.display_name).filter(Boolean)
      : [],
  };
}

export async function searchAuthors(fetchText: FetchText, params: SearchAuthorsParams, apiKey?: string) {
  const query = params.query?.trim();
  const institutionInput = params.institution?.trim();

  if (!query && !institutionInput && typeof params.min_h_index !== 'number' && typeof params.min_works !== 'number') {
    throw new InputError('Provide at least one filter: query, institution, min_h_index, or min_works.');
  }

  const limit = clamp(params.limit, 10, 1, 25);
  const filters: string[] = [];
  let resolvedInstitution: { id: string; name: string } | null = null;

  if (institutionInput) {
    if (/^(https?:\/\/openalex\.org\/)?I\d+$/i.test(institutionInput)) {
      const id = shortId(institutionInput)!;
      filters.push(`last_known_institutions.id:${id}`);
      resolvedInstitution = { id, name: id };
    } else {
      let match: any = null;
      try {
        const instUrl = buildUrl('/institutions', { search: institutionInput, 'per-page': 1 }, apiKey);
        const instData = await fetchJson<any>(fetchText, instUrl, 3600);
        match = instData.results?.[0];
      } catch (e) {
        if (!isRateLimited(e)) throw e;
        const acUrl = buildUrl('/autocomplete/institutions', { q: institutionInput }, apiKey);
        const acData = await fetchJson<any>(fetchText, acUrl, 3600);
        match = acData.results?.[0];
      }
      if (!match?.id) {
        throw new InputError(`No OpenAlex institution matched "${institutionInput}".`);
      }
      const id = shortId(match.id)!;
      filters.push(`last_known_institutions.id:${id}`);
      resolvedInstitution = { id, name: match.display_name ?? id };
    }
  }

  if (typeof params.min_h_index === 'number' && params.min_h_index > 0) {
    filters.push(`summary_stats.h_index:>${Math.trunc(params.min_h_index) - 1}`);
  }
  if (typeof params.min_works === 'number' && params.min_works > 0) {
    filters.push(`works_count:>${Math.trunc(params.min_works) - 1}`);
  }

  const defaultSort = query ? 'relevance_score:desc' : 'cited_by_count:desc';
  const sortMap: Record<string, string> = {
    relevance: 'relevance_score:desc',
    cited_by_count: 'cited_by_count:desc',
    works_count: 'works_count:desc',
  };
  const sort = params.sort ? sortMap[params.sort] : defaultSort;
  const filterStr = filters.length > 0 ? filters.join(',') : undefined;

  let url = buildUrl(
    '/authors',
    { search: query, filter: filterStr, sort, 'per-page': limit },
    apiKey
  );

  let results: ReturnType<typeof mapAuthor>[];
  let totalCount: number;

  try {
    const data = await fetchJson<any>(fetchText, url, 1800);
    results = Array.isArray(data.results) ? data.results.map(mapAuthor) : [];
    totalCount = data.meta?.count ?? results.length;
  } catch (e) {
    if (!isRateLimited(e)) throw e;
    const fb = await autocompleteAndEnrich(
      fetchText,
      'authors',
      query,
      filterStr,
      limit,
      params.sort !== 'works_count'
    );
    results = fb.results.map(mapAuthor);
    if (params.sort === 'works_count') {
      results.sort((a, b) => b.works_count - a.works_count);
    }
    totalCount = fb.totalCount;
    url = fb.sourceUrl;
  }

  const top = results[0];
  const summary = top
    ? `Found ${totalCount.toLocaleString('en-US')} OpenAlex authors; returning ${results.length}. Top match: ${top.display_name} (${top.id}, h-index ${top.h_index ?? 'n/a'}, ${top.cited_by_count} citations, ${top.works_count} works).`
    : 'Found 0 OpenAlex authors matching the requested criteria.';

  return {
    summary,
    total_count: totalCount,
    returned: results.length,
    resolved_institution: resolvedInstitution,
    authors: results,
    source_url: url,
  };
}

export interface SearchInstitutionsParams {
  query?: string;
  country_code?: string;
  type?: 'education' | 'company' | 'healthcare' | 'nonprofit' | 'government' | 'facility' | 'archive' | 'other';
  min_citations?: number;
  sort?: 'relevance' | 'cited_by_count' | 'works_count';
  limit?: number;
}

function mapInstitution(inst: any) {
  return {
    id: shortId(inst.id),
    openalex_url: inst.id ?? null,
    ror: inst.ror ?? inst.external_id ?? null,
    display_name: inst.display_name ?? null,
    country_code: inst.country_code ?? null,
    type: inst.type ?? null,
    homepage_url: inst.homepage_url ?? null,
    works_count: inst.works_count ?? 0,
    cited_by_count: inst.cited_by_count ?? 0,
    h_index: inst.summary_stats?.h_index ?? null,
  };
}

export async function searchInstitutions(fetchText: FetchText, params: SearchInstitutionsParams, apiKey?: string) {
  const query = params.query?.trim();
  const country = params.country_code?.trim().toUpperCase();

  if (country && !/^[A-Z]{2}$/.test(country)) {
    throw new InputError(`Invalid country_code "${params.country_code}". Use a 2-letter ISO code like "US", "GB", "DE", or "CH".`);
  }

  if (!query && !country && !params.type && typeof params.min_citations !== 'number') {
    throw new InputError('Provide at least one filter: query, country_code, type, or min_citations.');
  }

  const limit = clamp(params.limit, 10, 1, 25);
  const filters: string[] = [];
  if (country) filters.push(`country_code:${country}`);
  if (params.type) filters.push(`type:${params.type}`);
  if (typeof params.min_citations === 'number' && params.min_citations > 0) {
    filters.push(`cited_by_count:>${Math.trunc(params.min_citations) - 1}`);
  }

  const defaultSort = query ? 'relevance_score:desc' : 'cited_by_count:desc';
  const sortMap: Record<string, string> = {
    relevance: 'relevance_score:desc',
    cited_by_count: 'cited_by_count:desc',
    works_count: 'works_count:desc',
  };
  const sort = params.sort ? sortMap[params.sort] : defaultSort;
  const filterStr = filters.length > 0 ? filters.join(',') : undefined;

  let url = buildUrl(
    '/institutions',
    { search: query, filter: filterStr, sort, 'per-page': limit },
    apiKey
  );

  let results: ReturnType<typeof mapInstitution>[];
  let totalCount: number;

  try {
    const data = await fetchJson<any>(fetchText, url, 3600);
    results = Array.isArray(data.results) ? data.results.map(mapInstitution) : [];
    totalCount = data.meta?.count ?? results.length;
  } catch (e) {
    if (!isRateLimited(e)) throw e;
    const fb = await autocompleteAndEnrich(
      fetchText,
      'institutions',
      query,
      filterStr,
      limit,
      params.sort === 'cited_by_count'
    );
    results = fb.results.map(mapInstitution);
    if (params.sort === 'works_count') {
      results.sort((a, b) => b.works_count - a.works_count);
    }
    totalCount = fb.totalCount;
    url = fb.sourceUrl;
  }

  const top = results[0];
  const summary = top
    ? `Found ${totalCount.toLocaleString('en-US')} OpenAlex institutions; returning ${results.length}. Top match: ${top.display_name} (${top.country_code ?? 'n/a'}, ${top.type ?? 'n/a'}, ${top.cited_by_count.toLocaleString('en-US')} citations, ${top.works_count.toLocaleString('en-US')} works).`
    : 'Found 0 OpenAlex institutions matching the requested criteria.';

  return {
    summary,
    total_count: totalCount,
    returned: results.length,
    institutions: results,
    source_url: url,
  };
}

export interface GetCitationTrendsParams {
  work_id?: string;
  topic?: string;
  limit?: number;
}

export async function getCitationTrends(fetchText: FetchText, params: GetCitationTrendsParams, apiKey?: string) {
  const workInput = params.work_id?.trim();
  const topicInput = params.topic?.trim();
  if (!workInput && !topicInput) {
    throw new InputError('Provide either work_id (OpenAlex ID or DOI) or topic to analyze citation trends.');
  }

  const limit = clamp(params.limit, 5, 1, 15);

  if (workInput) {
    const normalized = normalizeWorkId(workInput);
    const workUrl = buildUrl(
      `/works/${encodeURIComponent(normalized).replace(/%3A/g, ':').replace(/%2F/g, '/')}`,
      {},
      apiKey
    );
    const work = await fetchJson<any>(fetchText, workUrl, 3600);
    const id = shortId(work.id) ?? normalized;

    let citingUrl = buildUrl(
      '/works',
      { filter: `cites:${id}`, sort: 'cited_by_count:desc', 'per-page': limit },
      apiKey
    );
    let topCiting: ReturnType<typeof mapWorkSummary>[];
    let totalCiting: number;

    try {
      const citingData = await fetchJson<any>(fetchText, citingUrl, 1800);
      topCiting = Array.isArray(citingData.results) ? citingData.results.map(mapWorkSummary) : [];
      totalCiting = citingData.meta?.count ?? topCiting.length;
    } catch (e) {
      if (!isRateLimited(e)) throw e;
      const fb = await autocompleteAndEnrich(fetchText, 'works', undefined, `cites:${id}`, limit, true);
      topCiting = fb.results.map(mapWorkSummary);
      totalCiting = fb.totalCount;
      citingUrl = fb.sourceUrl;
    }

    const countsByYear = Array.isArray(work.counts_by_year)
      ? work.counts_by_year
          .map((c: any) => ({ year: c.year, cited_by_count: c.cited_by_count }))
          .sort((a: any, b: any) => b.year - a.year)
      : [];

    const latestYear = countsByYear[0];
    const title = work.title ?? work.display_name ?? id;
    const summary = `Citation trend for "${title}" (${id}): ${work.cited_by_count ?? 0} total citations${latestYear ? `, ${latestYear.cited_by_count} in ${latestYear.year}` : ''}. Returning top ${topCiting.length} citing works.`;

    return {
      summary,
      mode: 'work' as const,
      work: {
        id,
        doi: work.doi ?? null,
        title,
        publication_year: work.publication_year ?? null,
        cited_by_count: work.cited_by_count ?? 0,
      },
      counts_by_year: countsByYear,
      total_citing_works: totalCiting,
      top_citing_works: topCiting,
      source_urls: [workUrl, citingUrl],
    };
  }

  // Topic mode: yearly publication volume + top cited works on the topic
  const groupUrl = buildUrl('/works', { search: topicInput, group_by: 'publication_year' }, apiKey);
  const topUrl = buildUrl(
    '/works',
    { search: topicInput, sort: 'cited_by_count:desc', 'per-page': limit },
    apiKey
  );

  try {
    const [groupData, topData] = await Promise.all([
      fetchJson<any>(fetchText, groupUrl, 1800),
      fetchJson<any>(fetchText, topUrl, 1800),
    ]);

    const countsByYear = Array.isArray(groupData.group_by)
      ? groupData.group_by
          .map((g: any) => ({ year: Number(g.key), works_count: Number(g.count) }))
          .filter((g: any) => Number.isFinite(g.year) && g.year >= 1900)
          .sort((a: any, b: any) => b.year - a.year)
          .slice(0, 15)
      : [];

    const topWorks = Array.isArray(topData.results) ? topData.results.map(mapWorkSummary) : [];
    const totalWorks = topData.meta?.count ?? 0;
    const latest = countsByYear[0];
    const summary = `Research trend for "${topicInput}": ${totalWorks.toLocaleString('en-US')} total works${latest ? `, ${latest.works_count.toLocaleString('en-US')} published in ${latest.year}` : ''}. Returning top ${topWorks.length} most-cited works.`;

    return {
      summary,
      mode: 'topic' as const,
      topic: topicInput,
      total_works: totalWorks,
      counts_by_year: countsByYear,
      top_cited_works: topWorks,
      source_urls: [groupUrl, topUrl],
    };
  } catch (e) {
    if (!isRateLimited(e)) throw e;
    const fb = await autocompleteAndEnrich(fetchText, 'works', topicInput, undefined, limit, true);
    const byYear = new Map<number, number>();
    for (const w of fb.results) {
      if (Array.isArray(w.counts_by_year)) {
        for (const c of w.counts_by_year) {
          if (typeof c.year === 'number' && typeof c.cited_by_count === 'number') {
            byYear.set(c.year, (byYear.get(c.year) ?? 0) + c.cited_by_count);
          }
        }
      }
    }
    const countsByYear = Array.from(byYear.entries())
      .map(([year, cited_by_count]) => ({ year, cited_by_count }))
      .sort((a, b) => b.year - a.year)
      .slice(0, 15);
    const topWorks = fb.results.map(mapWorkSummary);
    const summary = `Research trend for "${topicInput}": ${fb.totalCount.toLocaleString('en-US')} matching works. Returning top ${topWorks.length} cited works and aggregated yearly citation counts.`;

    return {
      summary,
      mode: 'topic' as const,
      topic: topicInput,
      total_works: fb.totalCount,
      counts_by_year: countsByYear,
      top_cited_works: topWorks,
      source_urls: [fb.sourceUrl],
    };
  }
}

export interface SearchFundersParams {
  query?: string;
  country_code?: string;
  min_works?: number;
  sort?: 'relevance' | 'cited_by_count' | 'works_count' | 'awards_count';
  limit?: number;
}

function mapFunder(f: any) {
  return {
    id: shortId(f.id),
    openalex_url: f.id ?? null,
    display_name: f.display_name ?? null,
    country_code: f.country_code ?? null,
    description: f.description ?? f.hint ?? null,
    homepage_url: f.homepage_url ?? null,
    awards_count: f.awards_count ?? f.grants_count ?? null,
    works_count: f.works_count ?? 0,
    cited_by_count: f.cited_by_count ?? 0,
    h_index: f.summary_stats?.h_index ?? null,
  };
}

export async function searchFunders(fetchText: FetchText, params: SearchFundersParams, apiKey?: string) {
  const query = params.query?.trim();
  const country = params.country_code?.trim().toUpperCase();

  if (country && !/^[A-Z]{2}$/.test(country)) {
    throw new InputError(`Invalid country_code "${params.country_code}". Use a 2-letter ISO code like "US", "GB", "DE", or "EU".`);
  }

  if (!query && !country && typeof params.min_works !== 'number') {
    throw new InputError('Provide at least one filter: query, country_code, or min_works.');
  }

  const limit = clamp(params.limit, 10, 1, 25);
  const filters: string[] = [];
  if (country) filters.push(`country_code:${country}`);
  if (typeof params.min_works === 'number' && params.min_works > 0) {
    filters.push(`works_count:>${Math.trunc(params.min_works) - 1}`);
  }

  const defaultSort = query ? 'relevance_score:desc' : 'cited_by_count:desc';
  const sortMap: Record<string, string> = {
    relevance: 'relevance_score:desc',
    cited_by_count: 'cited_by_count:desc',
    works_count: 'works_count:desc',
    awards_count: 'awards_count:desc',
  };
  const sort = params.sort ? sortMap[params.sort] : defaultSort;
  const filterStr = filters.length > 0 ? filters.join(',') : undefined;

  let url = buildUrl(
    '/funders',
    { search: query, filter: filterStr, sort, 'per-page': limit },
    apiKey
  );

  let results: ReturnType<typeof mapFunder>[];
  let totalCount: number;

  try {
    const data = await fetchJson<any>(fetchText, url, 3600);
    results = Array.isArray(data.results) ? data.results.map(mapFunder) : [];
    totalCount = data.meta?.count ?? results.length;
  } catch (e) {
    if (!isRateLimited(e)) throw e;
    const fb = await autocompleteAndEnrich(
      fetchText,
      'funders',
      query,
      filterStr,
      limit,
      params.sort === 'cited_by_count'
    );
    results = fb.results.map(mapFunder);
    if (params.sort === 'works_count') {
      results.sort((a, b) => b.works_count - a.works_count);
    } else if (params.sort === 'awards_count') {
      results.sort((a, b) => (b.awards_count ?? 0) - (a.awards_count ?? 0));
    }
    totalCount = fb.totalCount;
    url = fb.sourceUrl;
  }

  const top = results[0];
  const summary = top
    ? `Found ${totalCount.toLocaleString('en-US')} research funders; returning ${results.length}. Top match: ${top.display_name} (${top.country_code ?? 'n/a'}, ${top.works_count.toLocaleString('en-US')} funded works, ${top.cited_by_count.toLocaleString('en-US')} citations).`
    : 'Found 0 OpenAlex research funders matching the requested criteria.';

  return {
    summary,
    total_count: totalCount,
    returned: results.length,
    funders: results,
    source_url: url,
  };
}
