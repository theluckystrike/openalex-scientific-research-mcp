import { describe, expect, it } from 'vitest';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import {
  InputError,
  getCitationTrends,
  getWork,
  normalizeWorkId,
  reconstructAbstract,
  searchAuthors,
  searchFunders,
  searchInstitutions,
  searchWorks,
} from '../src/core.js';
import { createWorkerHandler, normalizeProtocolVersion } from '../src/worker.js';
import type { FetchText } from '../src/types.js';

const MOCK_WORK = {
  id: 'https://openalex.org/W2179438025',
  doi: 'https://doi.org/10.1186/s13059-014-0550-8',
  title: 'Moderated estimation of fold change and dispersion for RNA-seq data with DESeq2',
  publication_year: 2014,
  publication_date: '2014-12-05',
  type: 'article',
  language: 'en',
  cited_by_count: 107858,
  fwci: 412.5,
  referenced_works_count: 42,
  primary_location: { source: { display_name: 'Genome Biology' } },
  open_access: {
    is_oa: true,
    oa_status: 'gold',
    oa_url: 'https://genomebiology.biomedcentral.com/counter/pdf/10.1186/s13059-014-0550-8',
  },
  abstract_inverted_index: {
    Differential: [0],
    gene: [1],
    expression: [2],
    analysis: [3],
    with: [4],
    'DESeq2.': [5],
  },
  authorships: [
    {
      author_position: 'first',
      author: {
        id: 'https://openalex.org/A5001',
        display_name: 'Michael I. Love',
        orcid: 'https://orcid.org/0000-0001-8401-0545',
      },
      institutions: [{ id: 'https://openalex.org/I136199984', display_name: 'Harvard University', country_code: 'US' }],
    },
  ],
  concepts: [{ id: 'https://openalex.org/C86803240', display_name: 'Biology', score: 0.92 }],
  topics: [
    {
      id: 'https://openalex.org/T10885',
      display_name: 'Gene expression and cancer classification',
      field: { display_name: 'Biochemistry, Genetics and Molecular Biology' },
      domain: { display_name: 'Life Sciences' },
    },
  ],
  counts_by_year: [
    { year: 2026, cited_by_count: 17001 },
    { year: 2025, cited_by_count: 15176 },
  ],
};

function makeMockFetch(routes: Record<string, unknown>, seenUrls: string[] = []): FetchText {
  return async (url: string) => {
    seenUrls.push(url);
    for (const [pattern, payload] of Object.entries(routes)) {
      if (url.includes(pattern)) {
        if (payload instanceof Error) throw payload;
        return typeof payload === 'string' ? payload : JSON.stringify(payload);
      }
    }
    throw new Error(`Unexpected URL in mock: ${url}`);
  };
}

describe('OpenAlex core helpers', () => {
  it('reconstructs abstracts from inverted index in position order', () => {
    const text = reconstructAbstract({
      CRISPR: [0],
      enables: [1],
      precise: [2],
      genome: [3],
      'editing.': [4],
    });
    expect(text).toBe('CRISPR enables precise genome editing.');
    expect(reconstructAbstract(null)).toBeNull();
  });

  it('normalizes OpenAlex IDs, URLs, DOIs, and PMIDs', () => {
    expect(normalizeWorkId('w2179438025')).toBe('W2179438025');
    expect(normalizeWorkId('https://openalex.org/W2179438025')).toBe('W2179438025');
    expect(normalizeWorkId('10.1186/s13059-014-0550-8')).toBe('https://doi.org/10.1186/s13059-014-0550-8');
    expect(normalizeWorkId('doi:10.1186/s13059-014-0550-8')).toBe('https://doi.org/10.1186/s13059-014-0550-8');
    expect(normalizeWorkId('PMID:25516281')).toBe('pmid:25516281');
    expect(() => normalizeWorkId('not-a-valid-id')).toThrow(InputError);
  });
});

describe('OpenAlex 6 core tools', () => {
  it('search_works builds polite mailto URL, applies filters, and maps results', async () => {
    const seen: string[] = [];
    const fetchText = makeMockFetch(
      { '/works?': { meta: { count: 421573 }, results: [MOCK_WORK] } },
      seen
    );
    const res = await searchWorks(fetchText, {
      query: 'CRISPR',
      year_from: 2020,
      year_to: 2026,
      open_access: true,
      min_citations: 100,
      sort: 'cited_by_count',
      limit: 5,
    });
    expect(seen[0]).toContain('mailto=hello%40mcpstamp.com');
    expect(seen[0]).toContain('publication_year%3A2020-2026');
    expect(seen[0]).toContain('open_access.is_oa%3Atrue');
    expect(seen[0]).toContain('cited_by_count%3A%3E99');
    expect(res.total_count).toBe(421573);
    expect(res.works[0].id).toBe('W2179438025');
    expect(res.works[0].open_access.is_oa).toBe(true);
  });

  it('search_works rejects invalid year range and empty query', async () => {
    const fetchText = makeMockFetch({});
    await expect(searchWorks(fetchText, { query: '   ' })).rejects.toThrow(InputError);
    await expect(
      searchWorks(fetchText, { query: 'CRISPR', year_from: 2025, year_to: 2020 })
    ).rejects.toThrow(InputError);
  });

  it('get_work fetches paper details and reconstructs abstract', async () => {
    const seen: string[] = [];
    const fetchText = makeMockFetch({ '/works/W2179438025': MOCK_WORK }, seen);
    const res = await getWork(fetchText, { id: 'W2179438025' });
    expect(seen[0]).toContain('mailto=hello%40mcpstamp.com');
    expect(res.id).toBe('W2179438025');
    expect(res.abstract).toBe('Differential gene expression analysis with DESeq2.');
    expect(res.authors[0].name).toBe('Michael I. Love');
    expect(res.concepts[0].name).toBe('Biology');
    expect(res.counts_by_year).toHaveLength(2);
  });

  it('search_authors resolves institution names and applies h-index filters', async () => {
    const seen: string[] = [];
    const fetchText = makeMockFetch(
      {
        '/institutions?': {
          meta: { count: 1 },
          results: [{ id: 'https://openalex.org/I136199984', display_name: 'Harvard University' }],
        },
        '/authors?': {
          meta: { count: 12 },
          results: [
            {
              id: 'https://openalex.org/A5067184382',
              orcid: 'https://orcid.org/0000-0001-9161-999X',
              display_name: 'Jennifer A. Doudna',
              works_count: 735,
              cited_by_count: 133953,
              summary_stats: { h_index: 157, i10_index: 395, '2yr_mean_citedness': 19.274 },
              last_known_institutions: [
                { id: 'https://openalex.org/I136199984', display_name: 'Harvard University', country_code: 'US' },
              ],
              topics: [{ display_name: 'CRISPR and Genetic Engineering' }],
            },
          ],
        },
      },
      seen
    );
    const res = await searchAuthors(fetchText, {
      query: 'Jennifer Doudna',
      institution: 'Harvard',
      min_h_index: 100,
    });
    expect(res.resolved_institution?.id).toBe('I136199984');
    expect(res.authors[0].h_index).toBe(157);
    expect(res.authors[0].two_yr_mean_citedness).toBe(19.27);
    expect(seen[1]).toContain('last_known_institutions.id%3AI136199984');
  });

  it('search_institutions filters by country_code and type and rejects invalid country', async () => {
    const seen: string[] = [];
    const fetchText = makeMockFetch(
      {
        '/institutions?': {
          meta: { count: 35 },
          results: [
            {
              id: 'https://openalex.org/I136199984',
              ror: 'https://ror.org/03vek6s52',
              display_name: 'Harvard University',
              country_code: 'US',
              type: 'education',
              homepage_url: 'https://www.harvard.edu',
              works_count: 983221,
              cited_by_count: 68239124,
              summary_stats: { h_index: 2213 },
            },
          ],
        },
      },
      seen
    );
    const res = await searchInstitutions(fetchText, {
      query: 'Harvard',
      country_code: 'us',
      type: 'education',
    });
    expect(seen[0]).toContain('country_code%3AUS');
    expect(seen[0]).toContain('type%3Aeducation');
    expect(res.institutions[0].display_name).toBe('Harvard University');

    await expect(searchInstitutions(fetchText, { country_code: 'USA' })).rejects.toThrow(InputError);
  });

  it('get_citation_trends supports work_id mode with counts_by_year and top citing works', async () => {
    const fetchText = makeMockFetch({
      '/works/W2179438025': MOCK_WORK,
      'filter=cites%3AW2179438025': {
        meta: { count: 95289 },
        results: [
          {
            id: 'https://openalex.org/W2134526812',
            title: 'HTSeq framework',
            publication_year: 2015,
            cited_by_count: 23416,
            open_access: { is_oa: true, oa_status: 'gold' },
          },
        ],
      },
    });
    const res = await getCitationTrends(fetchText, { work_id: 'W2179438025', limit: 3 });
    expect(res.mode).toBe('work');
    if (res.mode === 'work') {
      expect(res.counts_by_year[0].year).toBe(2026);
      expect(res.total_citing_works).toBe(95289);
      expect(res.top_citing_works[0].id).toBe('W2134526812');
    }
  });

  it('get_citation_trends supports topic mode and validates missing inputs', async () => {
    const fetchText = makeMockFetch({
      'group_by=publication_year': {
        group_by: [
          { key: '2026', count: 67683 },
          { key: '2025', count: 64236 },
        ],
      },
      'sort=cited_by_count%3Adesc': {
        meta: { count: 421573 },
        results: [MOCK_WORK],
      },
    });
    const res = await getCitationTrends(fetchText, { topic: 'CRISPR', limit: 2 });
    expect(res.mode).toBe('topic');
    if (res.mode === 'topic') {
      expect(res.total_works).toBe(421573);
      expect(res.counts_by_year[0]).toEqual({ year: 2026, works_count: 67683 });
      expect(res.top_cited_works[0].id).toBe('W2179438025');
    }

    await expect(getCitationTrends(fetchText, {})).rejects.toThrow(InputError);
  });

  it('search_funders searches grant agencies and maps awards_count', async () => {
    const fetchText = makeMockFetch({
      '/funders?': {
        meta: { count: 42 },
        results: [
          {
            id: 'https://openalex.org/F4320337376',
            display_name: 'National Institutes of Health',
            country_code: 'US',
            description: 'US biomedical research agency',
            homepage_url: 'https://www.nih.gov',
            awards_count: 950000,
            works_count: 3500000,
            cited_by_count: 180000000,
            summary_stats: { h_index: 1800 },
          },
        ],
      },
    });
    const res = await searchFunders(fetchText, { query: 'NIH', country_code: 'US' });
    expect(res.funders[0].display_name).toBe('National Institutes of Health');
    expect(res.funders[0].awards_count).toBe(950000);
    await expect(searchFunders(fetchText, {})).rejects.toThrow(InputError);
  });

  it('falls back transparently to zero-cost /autocomplete + single-record enrichment on HTTP 429', async () => {
    const fetchText = makeMockFetch({
      '/autocomplete/works': {
        meta: { count: 50970 },
        results: [{ id: 'https://openalex.org/W2179438025', display_name: 'DESeq2', cited_by_count: 107858 }],
      },
      '/works/W2179438025': MOCK_WORK,
      '/works?': new Error('HTTP 429'),
    });
    const res = await searchWorks(fetchText, { query: 'CRISPR', sort: 'cited_by_count', limit: 2 });
    expect(res.total_count).toBe(50970);
    expect(res.works[0].id).toBe('W2179438025');
    expect(res.works[0].venue).toBe('Genome Biology');
    expect(res.source_url).toContain('/autocomplete/works');
  });
});

describe('Cloudflare Worker MCP JSON-RPC & protocol 2026-07-28', () => {
  const mockFetch = makeMockFetch({
    '/works?': { meta: { count: 421573 }, results: [MOCK_WORK] },
    '/works/W2179438025': MOCK_WORK,
  });
  const handler = createWorkerHandler(mockFetch);

  it('normalizes future mcp-protocol-version 2026-07-28 to SDK LATEST_PROTOCOL_VERSION', () => {
    const req = new Request('https://example.workers.dev/mcp', {
      method: 'POST',
      headers: { 'mcp-protocol-version': '2026-07-28' },
    });
    const normalized = normalizeProtocolVersion(req);
    expect(normalized.headers.get('mcp-protocol-version')).toBe(LATEST_PROTOCOL_VERSION);
  });

  it('serves /health, /, OPTIONS CORS, 404, and 405 on GET /mcp', async () => {
    const health = await handler(new Request('https://example.workers.dev/health'));
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({
      ok: true,
      name: 'openalex-scientific-research-mcp',
      version: '1.0.0',
    });

    const home = await handler(new Request('https://example.workers.dev/'));
    expect(home.status).toBe(200);
    expect(await home.text()).toContain('openalex-scientific-research-mcp');

    const opt = await handler(new Request('https://example.workers.dev/mcp', { method: 'OPTIONS' }));
    expect(opt.status).toBe(204);

    const notFound = await handler(new Request('https://example.workers.dev/unknown'));
    expect(notFound.status).toBe(404);

    const methodNotAllowed = await handler(new Request('https://example.workers.dev/mcp', { method: 'GET' }));
    expect(methodNotAllowed.status).toBe(405);
  });

  it('handles MCP initialize with protocolVersion 2026-07-28', async () => {
    const res = await handler(
      new Request('https://example.workers.dev/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2026-07-28',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2026-07-28',
            capabilities: {},
            clientInfo: { name: 'vitest', version: '1.0.0' },
          },
        }),
      })
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.result.serverInfo.name).toBe('openalex-scientific-research-mcp');
    expect(body.result.protocolVersion).toBe(LATEST_PROTOCOL_VERSION);
  });

  it('handles MCP tools/list and exposes Grade A annotations on all 6 tools', async () => {
    const res = await handler(
      new Request('https://example.workers.dev/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2026-07-28',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/list',
          params: {},
        }),
      })
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    const tools = body.result.tools as any[];
    expect(tools).toHaveLength(6);
    expect(tools.map((t) => t.name)).toEqual([
      'search_works',
      'get_work',
      'search_authors',
      'search_institutions',
      'get_citation_trends',
      'search_funders',
    ]);
    for (const tool of tools) {
      expect(tool.annotations.readOnlyHint).toBe(true);
      expect(tool.annotations.destructiveHint).toBe(false);
      expect(tool.annotations.idempotentHint).toBe(true);
      expect(tool.annotations.openWorldHint).toBe(true);
    }
  });

  it('handles MCP tools/call for search_works and returns structuredContent', async () => {
    const res = await handler(
      new Request('https://example.workers.dev/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2026-07-28',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'search_works',
            arguments: { query: 'CRISPR', limit: 2 },
          },
        }),
      })
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.result.isError).toBeUndefined();
    expect(body.result.structuredContent.total_count).toBe(421573);
    expect(body.result.content[0].text).toContain('W2179438025');
  });

  it('returns isError=true cleanly when upstream OpenAlex fails', async () => {
    const failingHandler = createWorkerHandler(async () => {
      throw new Error('HTTP 503');
    });
    const res = await failingHandler(
      new Request('https://example.workers.dev/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2026-07-28',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'search_works',
            arguments: { query: 'CRISPR' },
          },
        }),
      })
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain('Upstream OpenAlex API error: HTTP 503');
  });
});
