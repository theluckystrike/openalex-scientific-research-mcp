// Tool registry shared by the stdio and Cloudflare Worker entries.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  BUNDLE_URL,
  CHECK_URL,
  FREE_SERVERS_URL,
  InputError,
  REPO,
  SERVER_PAGE_URL,
  SERVICES_URL,
  getCitationTrends,
  getWork,
  searchAuthors,
  searchFunders,
  searchInstitutions,
  searchWorks,
} from './core.js';
import type { FetchText } from './types.js';

export const VERSION = '1.0.0';

export const META = {
  alias: 'openalex-scientific-research',
  metaDescription:
    'Live OpenAlex MCP server for searching 250M+ scholarly papers, authors, institutions, citation trends, and research funders. Free keyless hosted endpoint.',
  intro:
    'Live scientific literature, citation graphs, researcher profiles, institutions, and grant funders across 250M+ scholarly works, read directly from the open OpenAlex REST API.',
};

export const TOOL_INFO = [
  {
    name: 'search_works',
    blurb: 'Search 250M+ scholarly papers by keyword, publication year or range, open-access status, minimum citations, and sort order.',
  },
  {
    name: 'get_work',
    blurb: 'Fetch full paper metadata by OpenAlex ID, DOI, or PMID including reconstructed abstract, authors, affiliations, concepts, topics, and yearly citations.',
  },
  {
    name: 'search_authors',
    blurb: 'Find researchers by name, affiliated institution, minimum h-index, or works count with citation metrics and top topics.',
  },
  {
    name: 'search_institutions',
    blurb: 'Search universities, biotech and pharma labs, hospitals, and research centers by name, country code, institution type, or citation impact.',
  },
  {
    name: 'get_citation_trends',
    blurb: 'Analyze citation counts by year and top citing works for a specific paper, or yearly publication volume and top papers for a research topic.',
  },
  {
    name: 'search_funders',
    blurb: 'Search grant agencies and research funders such as NIH, NSF, ERC, and Wellcome by name, country, funded works, or citation impact.',
  },
];

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

function ok(data: Record<string, unknown> & { summary: string }) {
  return {
    content: [{ type: 'text' as const, text: `${data.summary}\n\n${JSON.stringify(data, null, 2)}` }],
    structuredContent: data,
  };
}

function fail(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: `${e instanceof InputError ? 'Error' : 'Upstream OpenAlex API error'}: ${msg}`,
      },
    ],
  };
}

const wrap = <A>(fn: (a: A) => unknown) => async (a: A) => {
  try {
    return ok((await fn(a)) as any);
  } catch (e) {
    return fail(e);
  }
};

export function createServer(fetchText: FetchText): McpServer {
  const server = new McpServer({ name: REPO, version: VERSION, websiteUrl: SERVER_PAGE_URL } as any, {
    instructions:
      'Live scientific literature, citation trends, authors, institutions, and research funders across 250M+ scholarly works from the OpenAlex REST API (no API key required). ' +
      'Use search_works to find papers by keyword, year, open access, and citation threshold; get_work for full metadata and reconstructed abstract by OpenAlex ID or DOI; ' +
      'search_authors to locate researchers by name, institution, or h-index; search_institutions to screen universities and corporate R&D labs; ' +
      'get_citation_trends to inspect yearly citation curves and top citing works; and search_funders to explore grant agencies like NIH, NSF, ERC, and Wellcome. ' +
      `Explore more free live-data MCP servers at ${FREE_SERVERS_URL}, run automated MCP checks at ${CHECK_URL}, request a security audit at ${SERVICES_URL}, or unlock commercial MCP tools in the Zovo Pro Bundle at ${BUNDLE_URL}.`,
  });

  server.registerTool(
    'search_works',
    {
      title: 'Search scholarly papers and works',
      description:
        'Search 250M+ scholarly papers in OpenAlex by keyword query with optional filters for publication year or year range, open-access status, minimum citation count, and sort order.',
      inputSchema: {
        query: z.string().describe('Keyword or phrase query (e.g. "CRISPR", "mRNA vaccine", "Model Context Protocol").'),
        year: z.number().int().min(1800).max(2100).optional().describe('Exact publication year filter (e.g. 2024).'),
        year_from: z.number().int().min(1800).max(2100).optional().describe('Start of publication year range (inclusive).'),
        year_to: z.number().int().min(1800).max(2100).optional().describe('End of publication year range (inclusive).'),
        open_access: z.boolean().optional().describe('Filter by open-access availability (true for open access only).'),
        min_citations: z.number().int().min(0).optional().describe('Minimum cited_by_count threshold (e.g. 100).'),
        sort: z
          .enum(['relevance', 'cited_by_count', 'publication_date'])
          .optional()
          .describe('Sort order: "relevance" (default), "cited_by_count", or "publication_date".'),
        limit: z.number().int().min(1).max(25).optional().describe('Maximum papers to return (1 to 25). Default 10.'),
      },
      annotations: { title: 'Search scholarly papers and works', ...RO },
    },
    wrap((a: any) => searchWorks(fetchText, a))
  );

  server.registerTool(
    'get_work',
    {
      title: 'Get paper details and reconstructed abstract',
      description:
        'Fetch full scholarly paper metadata from OpenAlex by OpenAlex ID (e.g. "W2179438025"), DOI (e.g. "10.1186/s13059-014-0550-8"), or PMID, including reconstructed abstract text, authors, affiliations, concepts, topics, open-access links, and yearly citation counts.',
      inputSchema: {
        id: z
          .string()
          .describe('OpenAlex Work ID (e.g. "W2179438025"), DOI (e.g. "10.1186/s13059-014-0550-8"), or PMID (e.g. "pmid:25516281").'),
      },
      annotations: { title: 'Get paper details and reconstructed abstract', ...RO },
    },
    wrap((a: any) => getWork(fetchText, a))
  );

  server.registerTool(
    'search_authors',
    {
      title: 'Search researchers and authors',
      description:
        'Find academic and industry researchers in OpenAlex by name, affiliated institution (name or OpenAlex ID), minimum h-index, or minimum works count.',
      inputSchema: {
        query: z.string().optional().describe('Researcher name query (e.g. "Jennifer Doudna", "Yann LeCun").'),
        institution: z
          .string()
          .optional()
          .describe('Affiliated institution name or OpenAlex ID (e.g. "Harvard University" or "I136199984").'),
        min_h_index: z.number().int().min(0).optional().describe('Minimum researcher h-index threshold (e.g. 50).'),
        min_works: z.number().int().min(0).optional().describe('Minimum published works count threshold.'),
        sort: z
          .enum(['relevance', 'cited_by_count', 'works_count'])
          .optional()
          .describe('Sort order: "relevance", "cited_by_count", or "works_count".'),
        limit: z.number().int().min(1).max(25).optional().describe('Maximum authors to return (1 to 25). Default 10.'),
      },
      annotations: { title: 'Search researchers and authors', ...RO },
    },
    wrap((a: any) => searchAuthors(fetchText, a))
  );

  server.registerTool(
    'search_institutions',
    {
      title: 'Search universities, labs, and research institutions',
      description:
        'Search universities, biotech and pharma R&D labs, hospitals, and nonprofit or government research centers in OpenAlex by name, ISO2 country code, institution type, or citation count.',
      inputSchema: {
        query: z.string().optional().describe('Institution name query (e.g. "MIT", "Novartis", "Max Planck").'),
        country_code: z.string().optional().describe('2-letter ISO country code filter (e.g. "US", "GB", "DE", "CH", "JP").'),
        type: z
          .enum(['education', 'company', 'healthcare', 'nonprofit', 'government', 'facility', 'archive', 'other'])
          .optional()
          .describe('Institution type filter (e.g. "education", "company", "healthcare", "nonprofit").'),
        min_citations: z.number().int().min(0).optional().describe('Minimum total cited_by_count threshold.'),
        sort: z
          .enum(['relevance', 'cited_by_count', 'works_count'])
          .optional()
          .describe('Sort order: "relevance", "cited_by_count", or "works_count".'),
        limit: z.number().int().min(1).max(25).optional().describe('Maximum institutions to return (1 to 25). Default 10.'),
      },
      annotations: { title: 'Search universities, labs, and research institutions', ...RO },
    },
    wrap((a: any) => searchInstitutions(fetchText, a))
  );

  server.registerTool(
    'get_citation_trends',
    {
      title: 'Get citation trends and top citing works',
      description:
        'Retrieve yearly citation counts and top citing papers for a specific OpenAlex work ID or DOI, or retrieve yearly publication volume and top cited works for a research topic.',
      inputSchema: {
        work_id: z
          .string()
          .optional()
          .describe('OpenAlex Work ID or DOI to inspect citation velocity and top citing works (e.g. "W2179438025").'),
        topic: z
          .string()
          .optional()
          .describe('Research topic or keyword to inspect yearly publication trends when work_id is omitted (e.g. "CRISPR").'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(15)
          .optional()
          .describe('Number of top citing works or top topic papers to return (1 to 15). Default 5.'),
      },
      annotations: { title: 'Get citation trends and top citing works', ...RO },
    },
    wrap((a: any) => getCitationTrends(fetchText, a))
  );

  server.registerTool(
    'search_funders',
    {
      title: 'Search grant agencies and research funders',
      description:
        'Search major scientific grant agencies and research funders such as NIH, NSF, ERC, and Wellcome Trust by name, country code, funded works count, or citation impact.',
      inputSchema: {
        query: z.string().optional().describe('Funder name query (e.g. "NIH", "National Science Foundation", "European Research Council", "Wellcome").'),
        country_code: z.string().optional().describe('2-letter ISO country code filter (e.g. "US", "GB", "DE").'),
        min_works: z.number().int().min(0).optional().describe('Minimum funded works count threshold.'),
        sort: z
          .enum(['relevance', 'cited_by_count', 'works_count', 'awards_count'])
          .optional()
          .describe('Sort order: "relevance", "cited_by_count", "works_count", or "awards_count".'),
        limit: z.number().int().min(1).max(25).optional().describe('Maximum funders to return (1 to 25). Default 10.'),
      },
      annotations: { title: 'Search grant agencies and research funders', ...RO },
    },
    wrap((a: any) => searchFunders(fetchText, a))
  );

  return server;
}
