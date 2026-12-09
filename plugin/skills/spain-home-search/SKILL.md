---
name: spain-home-search
description: Use when someone wants to find, compare or follow up on homes, villas, apartments, plots or new-build projects for sale in Spain (Costa del Sol, Costa Blanca, Murcia, Almería, Granada). Explains which WeSellHomes tool to use for each step and how to present the results.
---

# Searching homes for sale in Spain with WeSellHomes

The WeSellHomes connector reads the WeSellHomes property database: the agency's own listings and the listings it receives from partner feeds. Every result has a reference (for example `R5288821`) and a link to the listing on wesellhomes.es.

## Pick the right tool

| The user wants to… | Tool |
|---|---|
| Find homes by place, price, type, bedrooms, pool, views or new build | `search_properties` |
| Check how a town is spelled, or which towns have homes for sale | `list_locations` |
| See everything about one home | `get_property` |
| Refresh a shortlist or check which homes are still for sale | `get_properties` |
| Put 2 to 6 homes side by side | `compare_properties` |
| Find new-build projects (also within walking distance of the beach, with sea views, or selling fastest) | `search_new_developments` |
| See availability, units, floor plans, payment plan, licence and key-ready date of one new-build project | `get_development` |
| Find homes asked below the price per m² of similar homes nearby | `search_opportunities` |
| See market figures for a town, area or coast: supply, average and median price, price per m², share with a price reduction, days on the market, monthly trend | `get_market_figures` |
| Get an indicative cost range for building a modular home on a residential plot (Costa del Sol or Costa Blanca) | `estimate_modular_build` |
| Know the taxes and fees on top of the price | `estimate_buying_costs` |
| Search in plain words (one sentence) | `search`, then `fetch` |
| Save a home, remove it, or list saved homes | `save_home`, `remove_saved_home`, `my_saved_homes` |
| Get emailed about new matching homes | `save_search`, `my_saved_searches` |
| Ask WeSellHomes for a viewing or more information | `request_viewing` |

The last three rows need the user to sign in with their WeSellHomes account. If a tool answers `[needs_login]`, tell the user to sign in to the WeSellHomes connector and try again.

## Searching well

1. Turn the request into filters. Regions map to provinces: Costa del Sol = Málaga (plus Sotogrande in Cádiz), Costa Blanca = Alicante, Costa Cálida = Murcia, Costa de Almería = Almería, Costa Tropical = Granada.
2. `property_type` is one of Apartment, House, Plot or Commercial. Villas, townhouses and semi-detached houses are all `House`; use `subtype` for something narrower, such as `Penthouse` or `Detached Villa`.
3. Views and settings go in `features` as `Category: Value`, for example `Views: Sea`, `Setting: Beachfront`, `Setting: Frontline Golf`, `Pool: Private`.
4. If a place gives no results, check the spelling with `list_locations` before you widen the search.
5. Results come in pages. Use `next_offset` from the answer as `offset` to get more.

## Presenting results

- Show price in euros, town, type, bedrooms, built size and the link to wesellhomes.es for each home.
- The price comparison in `get_property` and `compare_properties` compares the asking price per m² with similar homes nearby. It is not a valuation; say so when you mention it.
- `search_opportunities` uses the same comparison. A lower asking price per m² can have reasons (condition, size, location within the area), so present these homes as worth a closer look, not as guaranteed bargains.
- For new builds, `get_development` gives units available, reserved and sold, net sales in the last 28 days and a sell-out forecast. Present the forecast as an estimate.
- `get_market_figures` describes asking prices of homes currently for sale, not sale prices.
- `estimate_modular_build` gives an indicative range including VAT. Mention that the plot, licences and connections can change the final cost.
- Buying-cost figures from `estimate_buying_costs` are estimates based on regional tax rates. Mention that a lawyer confirms the final amounts.

## Acting for the user

- Save a home or a search only when the user asks for it.
- `request_viewing` sends a real request to a WeSellHomes agent in the user's name. Before calling it, confirm the home, the type of request (viewing or information) and any preferred date with the user, and set `user_confirmed` to true only after they agree. The same request within 24 hours is not sent twice.
- Never invent references, prices or availability. Use what the tools return.
