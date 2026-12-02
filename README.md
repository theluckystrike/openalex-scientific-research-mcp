# openalex-scientific-research-mcp

Search more than 250 million scholarly papers, citation graphs, researchers, institutions, and grant funders over Model Context Protocol (MCP). Every query reads live data from the public OpenAlex REST API with zero API keys and no sign-up.

## Hosted endpoint

Point any Streamable HTTP MCP client straight at the free Cloudflare Worker URL.

```text
https://openalex-scientific-research-mcp.lipmichal.workers.dev/mcp
```

## Available tools

| Tool | Purpose |
| --- | --- |
| `search_works` | Search 250M+ scholarly papers by keyword, publication year or year range, open-access status, minimum citations, and sort order |
| `get_work` | Fetch full paper metadata by OpenAlex ID, DOI, or PMID, including reconstructed abstract text, authors, affiliations, concepts, and yearly citations |
| `search_authors` | Find researchers by name, affiliated institution, minimum h-index, or published works count |
| `search_institutions` | Search universities, biotech and pharma R&D labs, hospitals, and research centers by country code, institution type, or citation impact |
| `get_citation_trends` | Inspect yearly citation counts and top citing papers for a specific work, or yearly publication volume and top papers for a topic |
| `search_funders` | Search grant agencies and research funders such as NIH, NSF, ERC, and Wellcome by name, country, or funded works |

## Client configuration

Add this remote server entry to Claude Desktop, Cursor, or VS Code MCP settings.

```json
{
  "mcpServers": {
    "openalex-scientific-research": {
      "url": "https://openalex-scientific-research-mcp.lipmichal.workers.dev/mcp"
    }
  }
}
```

## Run locally over stdio

Build the TypeScript source and start the local stdio transport with Node 20 or newer.

```bash
npm install
npm run build
npm start
```

## Compliance and reliability

Every upstream call to `api.openalex.org` includes the polite pool parameter (`mailto=hello@mcpstamp.com`) and an explicit `User-Agent` header. Cloudflare edge caching applies only to HTTP 2xx responses, so transient upstream errors never get cached. All six tools expose read-only, non-destructive, idempotent, open-world annotations and negotiate protocol version `2026-07-28` cleanly.

## More MCP Servers and Readiness Check

This server belongs to the public MCP directory maintained by MCPStamp and Zovo.

- [Free live-data MCP directory](https://mcpstamp.com/free-servers/) with hosted keyless endpoints and setup guides.
- [Free MCP readiness checker](https://mcpstamp.com/check/) to test any MCP server before submitting to Claude, ChatGPT, or public registries.
- [MCP Readiness Audit ($490)](https://mcpstamp.com/services/#audit) for engineering teams shipping a production server who want a hands-on security and schema review.
- [Zovo Pro MCP Bundle ($39 one-time)](https://mcp.zovo.one/buy/bundle?src=gh.openalex-scientific-research-mcp) with hosted commercial servers and priority endpoints.
