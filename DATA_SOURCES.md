# Data sources and attribution

All scholarly metadata served by `openalex-scientific-research-mcp` comes directly from the public OpenAlex REST API at `https://api.openalex.org`.

## OpenAlex license and polite pool

OpenAlex data is released under the CC0 1.0 Universal Public Domain Dedication. Requests from this server identify themselves with `mailto=hello@mcpstamp.com` and `User-Agent: McpStamp-OpenAlex/1.0 (mailto:hello@mcpstamp.com)` to use the OpenAlex polite pool responsibly.

## Upstream endpoints queried

- `/works` for paper search, citation filters, and yearly topic grouping
- `/works/{id}` for single-work metadata and inverted-index abstract reconstruction
- `/authors` for researcher profiles and h-index filtering
- `/institutions` for universities, corporate R&D labs, hospitals, and research centers
- `/funders` for grant agencies and scientific funding bodies
