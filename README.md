# Thred API documentation

This Mintlify site helps developers build apps and AI assistants with information gathered over the phone. The [introduction](introduction.mdx) leads to the [REST quickstart](quickstart.mdx) and the [MCP guide](guides/mcp-server.mdx).

## Public API

The [OpenAPI document](api-reference/openapi.json) describes nine operations at `https://api.thred.dev`. Each has one MDX page in `api-reference/`. Only the health check accepts unauthenticated requests.

| Area | Operations |
| --- | --- |
| Search | `POST /v1/search`, `GET /v1/search/{id}`, `POST /v1/search/{id}/cancel` |
| Calls | `GET /v1/calls`, `GET /v1/calls/{id}`, `POST /v1/calls/{id}/cancel` |
| Account and utilities | `GET /v1/auth/me`, `GET /v1/usage`, `GET /v1/health` |

## Update the contract

Compare changes with the public parsers and serializers in `../thred-search/apps/backend/`.

| Topic | Source files |
| --- | --- |
| Routes, authentication and errors | `src/index.ts`, `src/public-api-routes.ts`, `convex/http.ts`, `src/search-errors.ts` |
| Search input and outcomes | `src/search-contracts.ts`, `src/identities.ts`, `src/search-response.ts`, `convex/searches.ts` |
| Calls, evidence and timing | `convex/calls.ts`, `src/business-call-timing.ts` |
| Account, quotas and billing | `convex/workspaces.ts`, `convex/usage.ts`, `convex/lib/workspaceLimits.ts`, `convex/lib/searchBilling.ts` |
| MCP and webhooks | `src/mcp/server.ts`, `convex/lib/searchViews.ts`, `convex/webhookDelivery.ts` |

- Start example queries with the product, service or rental. Keep specs, quantities and details such as `weekly rate` in `query`. Put the market in `location` and match the Playground link to the example.
- Keep the quickstart focused on one fictional search. Match the first request, accepted search and completed answer in OpenAPI. Mintlify generates cURL, JavaScript and Python examples from that file.
- For REST creation, supply `query` and either `results` or `include`. Explain optional controls such as `location`, `ignoreClosed` (default `true`), scoring and identity selection in the reference.
- A search read returns the full snapshot. Each record contains `id`, `score`, `cost_minor`, `content` and `source`. Keep timing, costs, quotes and IDs consistent across examples, including webhook `data.result`.
- Put optional workflows in `guides/`. Keep old page links working when changing `docs.json`. Preserve required response fields in OpenAPI even though `style.css` hides their badges on the page.

## Preview and validate

Install the [Mintlify CLI](https://www.mintlify.com/docs/cli/install) and run `npm ci` in this checkout. The offline audit also uses the sibling backend’s installed `tsx` and error catalog.

```bash
npm run og:generate
npm run check:search-errors
mint validate
mint broken-links
git diff --check
```

Regenerate social previews after changing navigation, titles, descriptions or the logo. The generator writes a 1200 × 630 PNG per page under `images/og/` and updates the matching frontmatter.

The audit checks operation bindings, field inventories, schema examples, quickstart consistency, error codes and navigation links. Run `mint dev` to inspect default examples and navigation at desktop and mobile widths. These checks need no API key or live calls.
