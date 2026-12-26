# Spain Property Search (WeSellHomes MCP server)

An MCP server that lets ChatGPT, Claude and other AI assistants search homes, villas, apartments and new-build projects for sale in Spain: Costa del Sol, Costa Blanca, Costa Cálida (Murcia), Costa de Almería and Costa Tropical. Data comes from [WeSellHomes](https://wesellhomes.es), and every result links to the listing on wesellhomes.es.

- **Endpoint:** `https://mcp.wesellhomes.es` (MCP Streamable HTTP, stateless)
- **With sign-in:** `https://mcp.wesellhomes.es/account` (OAuth 2.1; uses your WeSellHomes account)
- **Registry name:** `es.wesellhomes/spain-property-real-estate`
- **REST:** `https://mcp.wesellhomes.es/api/*`, described in [`/openapi.json`](https://mcp.wesellhomes.es/openapi.json)
- **Server card:** [`/server-card`](https://mcp.wesellhomes.es/server-card)

## Plugin

The [`plugin/`](plugin/) folder is a plugin for Claude (chat, Cowork and Claude Code) that bundles this connector with two skills: searching homes in Spain and how buying in Spain works. In Claude Code: `/plugin marketplace add WeSellHomes-es/spain-property-real-estate-mcp`, then `/plugin install wesellhomes@wesellhomes`.

## Tools

| Tool | What it does |
|---|---|
| `search_properties` | Search homes by town, province, price, type, bedrooms, bathrooms, size, pool, new build or resale, features (sea views, golf, beachfront) |
| `get_property` / `get_properties` | Full details of one or more homes, with a price comparison against similar homes nearby (asking price per m² against their average; not a valuation), and for plots a comparison with similar plots |
| `search_new_developments` / `get_development` | New-build projects. Filters for walking distance to the beach and sea views, sort by fastest selling. Details: availability (available, reserved, sold, net sold in the last 28 days, sales pace, sell-out forecast, price changes), payment plan, distances (beach, golf, airport), measured beach walk, developer, building licence, and per unit sea view and floor plan |
| `search_opportunities` | Homes priced clearly below similar homes nearby, biggest difference first (not a valuation) |
| `get_market_figures` | Market figures for a town, neighbourhood or coast: homes for sale, average and median price, price per m², price cuts, days on market, monthly trend |
| `estimate_modular_build` | Indicative cost of building a modular home on a residential plot (Costa del Sol, Costa Blanca) |
| `list_locations` | Towns per province with the number of listings |
| `compare_properties` | Compare 2 to 6 homes side by side, including each price comparison |
| `estimate_buying_costs` | Taxes and fees of buying in Spain, by region and new build or resale |
| `search` / `fetch` | Free-text search in the format ChatGPT deep research expects |
| `save_home`, `remove_saved_home`, `my_saved_homes`, `save_search`, `my_saved_searches`, `request_viewing` | Need sign-in. Saved homes and searches appear in the WeSellHomes app as well |

All public tools are read-only. `request_viewing` only sends when the user explicitly asked for it.

## How it is built

A single Supabase Edge Function (Deno). It reads only the public views that the website itself uses, with the publishable key and row level security. The address of a new-build project page comes from the list the website publishes with every build (`/data/referenties-nl.json`). It never uses a service-role key. Signed-in tools act as the user, so the database rules apply to them as to the app.

## Develop

```sh
node test/run.mjs   # protocol and every tool against a fake database
```

## Contact

Questions or problems: open an issue, or see [wesellhomes.es](https://wesellhomes.es).
