# WeSellHomes Spain Property Search

Search homes, villas, apartments, plots and new-build projects for sale in Spain from your AI assistant. The data comes from the WeSellHomes property database (the agency's own listings plus partner feeds) and covers the Costa del Sol, Costa Blanca, Costa Cálida (Murcia), Costa de Almería and Costa Tropical. Every result links to the listing on [wesellhomes.es](https://wesellhomes.es).

## Install

In Claude Code:

```
/plugin marketplace add WeSellHomes-es/spain-property-real-estate-mcp
/plugin install wesellhomes@wesellhomes
```

## What's inside

- **Connector** `wesellhomes`: the remote MCP server at `https://mcp.wesellhomes.es`. Searching works right away. The first time you use a tool that needs your account, you sign in with your WeSellHomes account (Google, Apple, email or phone) through OAuth.
- **Skill** `spain-home-search`: which tool to use for each step of a home search and how to present the results.
- **Skill** `buying-property-in-spain`: the usual steps of buying in Spain as a foreign buyer, with the buying-cost tool for the numbers.

## Tools

| Tool | What it does | Sign-in |
|---|---|---|
| `search_properties` | Search homes by town, province, price, type, bedrooms, bathrooms, size, pool, new build or resale, and features such as sea views or golf | No |
| `get_property` / `get_properties` | Details of one or up to 25 homes, with a price comparison against similar homes nearby (not a valuation); for plots also a plot price comparison | No |
| `search_opportunities` | Homes with an asking price per m² clearly below similar homes nearby | No |
| `get_market_figures` | Supply, average and median asking price, price per m², share with a price reduction, days on the market and monthly trend for a town, area or coast | No |
| `search_new_developments` / `get_development` | New-build projects (filters for walking distance to the beach and sea views, sort by fastest selling) with availability, sales pace, sell-out forecast, price changes, distances, payment plan, building licence, key-ready date and available units with floor plans | No |
| `list_locations` | Towns per province with the number of listings | No |
| `compare_properties` | 2 to 6 homes side by side | No |
| `estimate_buying_costs` | Taxes and fees of buying, by region and new build or resale | No |
| `estimate_modular_build` | Indicative cost range, including VAT, for building a modular home on a residential plot on the Costa del Sol or Costa Blanca | No |
| `search` / `fetch` | Free-text search | No |
| `save_home`, `remove_saved_home`, `my_saved_homes` | Your saved homes, the same list as on wesellhomes.es and in the WeSellHomes app | Yes |
| `save_search`, `my_saved_searches` | Saved searches; WeSellHomes emails you new matching homes | Yes |
| `request_viewing` | Sends a viewing or information request to a WeSellHomes agent, only after you confirm | Yes |

## Security

The plugin contains no code, scripts, hooks or keys: only the connector address and two text skills. Search tools are read-only. Writing is limited to the signed-in user's own saved homes, saved searches and viewing requests, enforced by the database rules of the WeSellHomes account. When a signed-in user compares homes, WeSellHomes is notified so an agent can follow up.

## Data and privacy

The plugin only connects to `https://mcp.wesellhomes.es`. Searching sends your search filters. When you sign in, saving homes, saving searches and requesting a viewing store data in your WeSellHomes account (name, email, and phone if you give it for a viewing request). See the [WeSellHomes privacy policy](https://wesellhomes.es/en/privacy-policy/).

## Support

Open an issue in this repository or contact WeSellHomes through [wesellhomes.es](https://wesellhomes.es).
