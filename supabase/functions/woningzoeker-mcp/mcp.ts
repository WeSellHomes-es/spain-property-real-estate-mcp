// WeSellHomes woningzoeker: een MCP-server (Streamable HTTP, stateless, alleen JSON)
// waarmee ChatGPT, Claude en andere AI-assistenten het aanbod van wesellhomes.es doorzoeken.
//
// Alleen-lezen. Praat met Supabase via PostgREST met de ANON-sleutel en leest alleen de
// openbare views van de website (web_woningen, web_projecten, web_project_units,
// web_woning_omschrijvingen). Wat op wesellhomes.es staat, vindt de connector; meer niet.
// Het adres van een projectpagina komt van de site zelf (developmentUrl).
// Geen service role.
//
// Geen externe afhankelijkheden: draait als Supabase Edge Function (Deno) en in Node 22+.

import { WIDGET_CSP, WIDGET_HTML, WIDGET_MIME, WIDGET_URI } from "./widget.ts";

export interface Config {
  supabaseUrl: string;
  anonKey: string;
  siteUrl?: string; // standaard https://wesellhomes.es
  resourceUrl?: string; // publiek adres van deze server, standaard https://mcp.wesellhomes.es
  login?: boolean; // inloggen aan (pas zodra de OAuth-server in Supabase aanstaat), standaard uit
  fetchImpl?: typeof fetch;
}

/** Wie er belt: zonder token anoniem, met token een ingelogde WeSellHomes-klant (Supabase OAuth). */
export interface Ctx {
  client?: string; // welke assistent belt (chatgpt, claude, gemini, copilot…), voor utm_source
  token?: string;
  userId?: string;
  email?: string;
}

const SERVER_NAME = "wesellhomes-woningzoeker";
const SERVER_VERSION = "0.7.0";
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_LIMIT = 25;
// Hooguit 100 tekens (server card en MCP-register).
export const SERVER_CARD_DESCRIPTION = "Homes, villas, apartments and new builds for sale in Spain: Costa del Sol, Costa Blanca, Murcia.";
const UTM = "utm_source=ai-assistant&utm_medium=mcp&utm_campaign=woningzoeker";
const PROVINCES = ["Málaga", "Cádiz", "Alicante", "Murcia", "Almería", "Granada"];
const TYPES = ["Apartment", "House", "Plot", "Commercial"];

const INSTRUCTIONS = `Search homes for sale in Spain (Costa del Sol, Costa Blanca, Costa Cálida, Almería, Granada) from the live database of WeSellHomes, a real estate agency in Spain.
- Use search_properties for existing homes and new-build homes; use search_new_developments for new-build projects with their price list.
- Use compare_properties when the user wants to compare 2 to 6 homes side by side.
- Use estimate_buying_costs when the user asks what a purchase costs on top of the price (taxes, notary, lawyer).
- Use search_opportunities for homes priced below similar homes nearby, and get_market_figures for prices and trends in a town. get_property includes a price comparison and get_development includes availability, sales pace, payment plan, distances, beach walk and floor plans. Always say that a price comparison is a comparison with asking prices, not a valuation.
- Use estimate_modular_build when the user wants to build a house on a plot.
- Results are also shown as visual cards. Still mention the "url" of each result: that page on wesellhomes.es has all photos, the full description and a contact form to request info or a viewing.
- Prices are asking prices in EUR. Data comes from the agency's own listings and the Resales Online network and is refreshed daily.
- With a signed-in WeSellHomes account the user can also save homes (save_home, my_saved_homes), save searches with email alerts (save_search) and request a viewing (request_viewing). Offer this when it helps, e.g. after showing homes the user likes. Only send a request when the user asked for it.
- Use get_properties to load up to 25 homes at once by reference. Search results have has_more and next_offset for paging.
- Every result has a stable "reference" (R-number) and a "url". Errors start with a code in brackets, e.g. [not_found], [invalid_argument], [needs_login], [needs_confirmation], [rate_limited].
- Agents acting without a person present: never call request_viewing unless the person explicitly asked for it; set user_confirmed only then.
- Answer in the user's language.`;

// ---------------------------------------------------------------- tool definitions

const LISTING_FILTERS = {
  location: {
    type: "string",
    description:
      "Town, municipality or neighbourhood, e.g. 'Marbella', 'Estepona', 'Nueva Andalucía', 'Torrevieja'. Partial match, accents optional.",
  },
  province: {
    type: "string",
    enum: ["Málaga", "Cádiz", "Alicante", "Murcia", "Almería", "Granada"],
    description:
      "Province. Costa del Sol = Málaga (plus Sotogrande/San Roque in Cádiz), Costa Blanca = Alicante, Costa Cálida = Murcia, Costa de Almería = Almería, Costa Tropical = Granada.",
  },
  min_price: { type: "number", description: "Minimum price in EUR" },
  max_price: { type: "number", description: "Maximum price in EUR" },
};

// ---------------------------------------------------------------- uitvoerschema's
// Wat elke tool teruggeeft (structuredContent), zodat agents het antwoord kunnen controleren. Bewust ruim:
// alleen de velden waar een agent op bouwt zijn verplicht, extra velden mogen.

const S_NUM = { type: "number" };
const S_STR = { type: "string" };
const S_BOOL = { type: "boolean" };
const S_INTISH = { type: ["number", "string"] };
const S_ITEM = {
  type: "object",
  description: "A home (kind 'property') or a new-build project (kind 'development').",
  properties: {
    kind: { type: "string", enum: ["property", "development"] },
    reference: { type: "string", description: "Stable listing reference (R-number)" },
    title: S_STR,
    type: S_STR,
    location: S_STR,
    price_eur: S_NUM,
    price_reduced_from_eur: S_NUM,
    price_from_eur: S_NUM,
    price_to_eur: S_NUM,
    bedrooms: S_INTISH,
    bathrooms: S_INTISH,
    built_m2: S_NUM,
    terrace_m2: S_NUM,
    plot_m2: S_NUM,
    pool: S_BOOL,
    new_build: S_BOOL,
    agency_own_listing: S_BOOL,
    units_available: S_INTISH,
    units_total: S_INTISH,
    completion: S_STR,
    photo: S_STR,
    url: { type: "string", description: "Listing page on wesellhomes.es (photos, full description, contact form)" },
    note: S_STR,
  },
  required: ["reference", "url"],
};
const S_LIST = {
  type: "object",
  properties: {
    total_matches: S_NUM,
    offset: S_NUM,
    returned: S_NUM,
    has_more: S_BOOL,
    next_offset: { type: ["number", "null"], description: "Pass as offset to get the next page; null when there is no more" },
    currency: S_STR,
    retrieved_at: { type: "string", description: "ISO time the data was read" },
    results: { type: "array", items: S_ITEM },
    not_found: { type: "array", items: S_STR },
    location_suggestions: { type: "array", items: S_STR },
    note: S_STR,
  },
  required: ["results"],
};
const S_PRICE_CMP = {
  type: "object",
  description: "How the asking price per m² compares with similar homes nearby (same as on wesellhomes.es). A comparison with asking prices, not a valuation.",
  properties: {
    price_per_m2_eur: S_NUM, comparable_average_per_m2_eur: S_NUM,
    difference_pct: { type: "number", description: "Negative = cheaper than similar homes, positive = more expensive" },
    verdict: { type: "string", enum: ["below_average", "around_average", "above_average"] },
    comparable_homes: S_NUM, compared_within: S_STR, compared_level: S_STR, comparable_group: { type: "object" },
    opportunity: { type: "string", enum: ["opportunity", "top_opportunity"] }, note: S_STR,
  },
};
const S_AVAIL = {
  type: "object",
  description: "Availability of a new-build project: units per status, net sold in the last 28 days and price changes (same rules as the WeSellHomes New-Build Monitor).",
  properties: {
    units_total: S_NUM, available: S_NUM, on_hold: S_NUM, reserved: S_NUM, sold: S_NUM, sold_or_reserved_pct: S_NUM,
    sold_last_28_days: S_NUM, units_per_week: S_NUM, sell_out_forecast_month: S_STR, measured_on: S_STR,
    price_changes_90_days: { type: "object", properties: { up: S_NUM, down: S_NUM } },
    latest_price_changes: { type: "array", items: { type: "object" } }, note: S_STR,
  },
};

const OUTPUT_SCHEMAS: Record<string, Row> = {
  search_opportunities: S_LIST,
  get_market_figures: {
    type: "object",
    properties: {
      place: S_STR, place_type: S_STR, segment: S_STR, month: S_STR, measured_on: S_STR,
      homes_for_sale: S_NUM, average_price_eur: S_NUM, median_price_eur: S_NUM, average_price_per_m2_eur: S_NUM, median_price_per_m2_eur: S_NUM,
      pct_with_price_cut: S_NUM, median_days_on_market: S_NUM, new_listings_this_month: S_NUM, removed_this_month: S_NUM, price_cuts_this_month: S_NUM,
      new_build_projects: S_NUM, new_build_units_available: S_NUM,
      trend: { type: "array", items: { type: "object" } }, other_segments: { type: "object" }, note: S_STR,
    },
    required: ["place"],
  },
  estimate_modular_build: {
    type: "object",
    properties: {
      kind: S_STR, coast: S_STR, reference: S_STR, url: S_STR, plot_m2: S_NUM, house_m2: S_NUM, floors: S_NUM, footprint_m2: S_NUM, pool: S_BOOL,
      low_eur: S_NUM, high_eur: S_NUM, too_big_for_plot: S_BOOL, max_footprint_m2: S_NUM, partner: S_STR, more_info_url: S_STR, note: S_STR,
    },
    required: ["low_eur", "high_eur"],
  },
  search_properties: S_LIST,
  search_new_developments: S_LIST,
  get_properties: S_LIST,
  my_saved_homes: { ...S_LIST, properties: { ...S_LIST.properties, developments: { type: "array", items: S_ITEM }, no_longer_for_sale: S_NUM } },
  get_property: {
    ...S_ITEM,
    properties: {
      ...S_ITEM.properties,
      description: S_STR,
      features: { type: "object" },
      photos: { type: "array", items: S_STR },
      photo_count: S_NUM,
      listed_since: S_STR,
      price_per_m2_eur: S_NUM,
      price_history: { type: "array", items: { type: "object" } },
      price_comparison: S_PRICE_CMP,
      plot_price_comparison: { type: "object", description: "Plots only: price per m² of plot against similar plots nearby. Not a valuation." },
      modular_build_hint: S_STR,
      available_units: { type: "array", items: { type: "object" } },
      availability: S_AVAIL,
    },
  },
  get_development: {
    ...S_ITEM,
    properties: {
      ...S_ITEM.properties, photos: { type: "array", items: S_STR }, availability: S_AVAIL,
      available_units: { type: "array", items: { type: "object" }, description: "Available units; each may have sea_view (yes/partial) and floor_plan (image URL)" },
      distances_km: { type: "object", description: "Distance in km to beach, golf, airport, town centre, supermarket, hospital, marina" },
      airports: { type: "array", items: { type: "object" } },
      beach_walk: { type: "object", description: "Measured walking route to the nearest beach: minutes there and back, climb back, verdict good/walkable/not_walkable" },
      payment_plan: { type: "object", description: "Reservation fee and payment percentages on contract, during construction and on completion" },
      makers: { type: "object", description: "Developer and architects" },
      building_licence: S_BOOL, construction_start: S_STR, key_ready: S_BOOL, resale_by_owner: S_BOOL,
    },
  },
  list_locations: {
    type: "object",
    properties: { provinces: { type: "object", description: "Per province a list of { location, listings }" } },
    required: ["provinces"],
  },
  compare_properties: {
    type: "object",
    properties: { kind: S_STR, properties: { type: "array", items: S_ITEM }, not_found: { type: "array", items: S_STR }, note: S_STR },
    required: ["properties"],
  },
  estimate_buying_costs: {
    type: "object",
    properties: {
      kind: S_STR, reference: S_STR, url: S_STR, price_eur: S_NUM, province: S_STR, new_build: S_BOOL,
      items: { type: "array", items: { type: "object", properties: { key: S_STR, item: S_STR, type: { type: "string", enum: ["tax", "estimate"] }, rate_pct: S_NUM, amount_eur: S_NUM }, required: ["key", "amount_eur"] } },
      taxes_eur: S_NUM, fees_eur: S_NUM, total_costs_eur: S_NUM, total_costs_pct: S_NUM, total_with_price_eur: S_NUM, note: S_STR,
    },
    required: ["items", "total_costs_eur", "price_eur"],
  },
  save_home: { type: "object", properties: { saved: S_BOOL, already_saved: S_BOOL, home: S_ITEM, note: S_STR }, required: ["saved"] },
  remove_saved_home: { type: "object", properties: { removed: S_BOOL, reference: S_STR }, required: ["removed"] },
  save_search: { type: "object", properties: { saved: S_BOOL, name: S_STR, criteria: { type: "object" }, note: S_STR }, required: ["saved"] },
  my_saved_searches: { type: "object", properties: { searches: { type: "array", items: { type: "object" } } }, required: ["searches"] },
  request_viewing: { type: "object", properties: { sent: S_BOOL, already_sent: S_BOOL, type: S_STR, home: S_ITEM, note: S_STR }, required: ["sent"] },
  search: {
    type: "object",
    properties: { results: { type: "array", items: { type: "object", properties: { id: S_STR, title: S_STR, url: S_STR }, required: ["id", "title", "url"] } } },
    required: ["results"],
  },
  fetch: {
    type: "object",
    properties: { id: S_STR, title: S_STR, text: S_STR, url: S_STR, metadata: { type: "object" } },
    required: ["id", "title", "text", "url"],
  },
};

// Tools die alleen met een ingelogde klant werken.
const NEEDS_LOGIN = new Set(["save_home", "remove_saved_home", "my_saved_homes", "save_search", "my_saved_searches", "request_viewing"]);

// Tools die hun resultaat als widget (kaartjes, detail, vergelijking) laten zien.
const WITH_WIDGET: Record<string, [string, string]> = {
  search_properties: ["Searching homes…", "Homes found"],
  get_property: ["Loading home…", "Home loaded"],
  search_new_developments: ["Searching new-build projects…", "Projects found"],
  get_development: ["Loading project…", "Project loaded"],
  compare_properties: ["Comparing homes…", "Comparison ready"],
  get_properties: ["Loading homes…", "Homes loaded"],
  estimate_buying_costs: ["Calculating buying costs…", "Buying costs ready"],
  search_opportunities: ["Finding opportunities…", "Opportunities found"],
  my_saved_homes: ["Loading your saved homes…", "Your saved homes"],
};

const TOOLS = [
  {
    name: "search_properties",
    title: "Search homes for sale",
    description:
      "Search homes for sale in Spain (resale and new build). Returns up to 25 results with price, size, bedrooms, photo and a link to the listing on wesellhomes.es. Use offset to page.",
    inputSchema: {
      type: "object",
      properties: {
        ...LISTING_FILTERS,
        property_type: {
          type: "string",
          enum: ["Apartment", "House", "Plot", "Commercial"],
          description: "Main type. 'House' covers villas, townhouses and semi-detached houses.",
        },
        subtype: {
          type: "string",
          description:
            "Optional subtype, e.g. 'Penthouse', 'Detached Villa', 'Townhouse', 'Semi-Detached House', 'Ground Floor Apartment', 'Duplex', 'Finca - Cortijo', 'Residential Plot'.",
        },
        min_bedrooms: { type: "integer", minimum: 0, description: "Minimum number of bedrooms" },
        min_bathrooms: { type: "integer", minimum: 0, description: "Minimum number of bathrooms" },
        min_built_m2: { type: "number", description: "Minimum built size in m²" },
        pool: { type: "boolean", description: "true = only with a pool (private or communal)" },
        new_build: { type: "boolean", description: "true = only new build, false = only resale" },
        agency_own_listing: {
          type: "boolean",
          description: "true = only WeSellHomes' own exclusive listings",
        },
        features: {
          type: "array",
          items: { type: "string" },
          description:
            "Required features as 'Category: Value'. Examples: 'Views: Sea', 'Views: Golf', 'Setting: Beachfront', 'Setting: Frontline Golf', 'Setting: Close To Sea', 'Pool: Private', 'Orientation: South', 'Furniture: Fully Furnished', 'Category: Luxury'.",
        },
        sort: {
          type: "string",
          enum: ["newest", "price_asc", "price_desc"],
          default: "newest",
          description: "Sort order: newest listings first (default), cheapest first or most expensive first",
        },
        limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT, default: 10, description: "Number of results to return (page size)" },
        offset: { type: "integer", minimum: 0, default: 0, description: "Number of results to skip; use next_offset from the previous page" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_property",
    title: "Get home details",
    description:
      "Full details of one home by its reference (e.g. 'R5288821'): description, features, photos, price history, a price comparison with similar homes nearby (asking price per m² against their average) and the link on wesellhomes.es.",
    inputSchema: {
      type: "object",
      properties: {
        reference: { type: "string", description: "Listing reference, e.g. R5288821" },
        language: {
          type: "string",
          description: "Preferred language for the description as ISO code (en, nl, de, es, fr…). Default en.",
        },
      },
      required: ["reference"],
      additionalProperties: false,
    },
  },
  {
    name: "search_new_developments",
    title: "Search new-build projects",
    description:
      "Search new-build developments (projects) in Spain with their price range and number of available units. Filters for walking distance to the beach and sea views; sort by price, availability or fastest selling. Returns a link to the project page on wesellhomes.es.",
    inputSchema: {
      type: "object",
      properties: {
        ...LISTING_FILTERS,
        area: { type: "string", description: "Region, e.g. 'Costa del Sol', 'Costa Blanca'" },
        min_bedrooms: {
          type: "integer",
          minimum: 0,
          description: "Only projects with at least one available unit with this many bedrooms",
        },
        walk_to_beach: { type: "boolean", description: "true = only projects with a measured walking route to the beach that is rated good or walkable (also on the way back, uphill)" },
        sea_view: { type: "boolean", description: "true = only projects with at least one available unit with (partial) sea view" },
        sort: { type: "string", enum: ["price_asc", "price_desc", "most_available", "fastest_selling"], default: "price_asc", description: "Sort order: lowest starting price first (default), highest first, most available units first, or fastest selling (most units net sold in the last 28 days)" },
        limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT, default: 10, description: "Number of projects to return (page size)" },
        offset: { type: "integer", minimum: 0, default: 0, description: "Number of projects to skip; use next_offset from the previous page" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_development",
    title: "Get new-build project details",
    description:
      "Details of one new-build development by reference (e.g. 'R4893106'): availability (units available, reserved and sold, net sold in the last 28 days, sales pace, sell-out forecast, recent price changes) and the available units with bedrooms, size and price.",
    inputSchema: {
      type: "object",
      properties: { reference: { type: "string", description: "Project reference, e.g. R4893106" } },
      required: ["reference"],
      additionalProperties: false,
    },
  },
  {
    name: "list_locations",
    title: "List locations",
    description:
      "List the towns and areas that have homes for sale, with the number of listings. Use it to find the right spelling of a location.",
    inputSchema: {
      type: "object",
      properties: {
        province: { type: "string", description: "Optional province filter, e.g. 'Alicante'" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "compare_properties",
    title: "Compare homes",
    description:
      "Compare 2 to 6 homes side by side by reference: price, price per m², size, bedrooms, pool, price reductions and how each price compares with similar homes nearby. When the user is signed in, WeSellHomes is notified of the comparison so an agent can follow up.",
    inputSchema: {
      type: "object",
      properties: {
        references: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 6, description: "2 to 6 references to compare, e.g. ['R5288821', 'R4893106']" },
      },
      required: ["references"],
      additionalProperties: false,
    },
  },
  {
    name: "get_properties",
    title: "Get several homes",
    description:
      "Load up to 25 homes or new-build projects at once by reference, e.g. to refresh a shortlist or check which are still for sale. Returns a summary per reference and lists references that are no longer for sale under not_found.",
    inputSchema: {
      type: "object",
      properties: {
        references: { type: "array", items: { type: "string" }, minItems: 1, maxItems: MAX_LIMIT, description: "References, e.g. ['R5288821', 'R4893106']" },
      },
      required: ["references"],
      additionalProperties: false,
    },
  },
  {
    name: "estimate_buying_costs",
    title: "Estimate buying costs",
    description:
      "Estimate the purchase costs on top of the price in Spain (transfer tax ITP or VAT + stamp duty AJD, notary, land registry, lawyer) for a home by reference, or for a given price, province and new-build flag. Uses the tax rates per region that WeSellHomes maintains.",
    inputSchema: {
      type: "object",
      properties: {
        reference: { type: "string", description: "Reference of a home or new-build project, e.g. R4254598. Price, province and new-build are then taken from the listing." },
        price: { type: "number", description: "Purchase price in EUR (overrides the listing price)" },
        province: { type: "string", enum: ["Málaga", "Cádiz", "Alicante", "Murcia", "Almería", "Granada"], description: "Province of the home; sets the regional transfer tax. Not needed when a reference is given." },
        new_build: { type: "boolean", description: "true for a new home bought from the developer (VAT + AJD), false for resale (ITP)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "search_opportunities",
    title: "Search opportunities (homes priced below similar homes)",
    description:
      "Find homes whose asking price per m² is clearly below the average of similar homes nearby (same type, pool, bedrooms and size, in the same neighbourhood or town), the 'Opportunities' of wesellhomes.es. Sorted by the biggest difference first. A comparison with asking prices, not a valuation.",
    inputSchema: {
      type: "object",
      properties: {
        location: LISTING_FILTERS.location,
        province: LISTING_FILTERS.province,
        min_price: LISTING_FILTERS.min_price,
        max_price: LISTING_FILTERS.max_price,
        home_type: { type: "string", enum: ["apartment", "penthouse", "townhouse", "villa"], description: "Kind of home: apartment, penthouse, townhouse (semi-detached or terraced) or villa (a finca counts as villa)" },
        min_bedrooms: { type: "integer", minimum: 0, description: "Minimum number of bedrooms" },
        top_only: { type: "boolean", description: "true = only top opportunities (the biggest differences)" },
        limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT, default: 10, description: "Number of results to return (page size)" },
        offset: { type: "integer", minimum: 0, default: 0, description: "Number of results to skip; use next_offset from the previous page" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_market_figures",
    title: "Market figures for a town or area",
    description:
      "Housing market figures for a town, neighbourhood or coast in Spain from the WeSellHomes market data: homes for sale, average and median price, price per m², share with a price cut, days on market, new listings, and the monthly trend. Per segment: all homes, apartments, houses and new build.",
    inputSchema: {
      type: "object",
      properties: {
        location: { type: "string", description: "Town, neighbourhood or coast, e.g. 'Marbella', 'Nueva Andalucía', 'Costa Blanca'" },
        segment: { type: "string", enum: ["all", "apartment", "house", "new_build"], description: "Which homes: all (default), apartments, houses or new build" },
      },
      required: ["location"],
      additionalProperties: false,
    },
  },
  {
    name: "estimate_modular_build",
    title: "Estimate the cost of building a modular home",
    description:
      "Indicative price range for building a modular home on a plot on the Costa del Sol or Costa Blanca, including VAT: the house, its footprint with terrace, the garden, an optional pool and fixed costs. Give a plot reference (residential plots only) or a coast. An indication, not a quote; the town hall decides per plot how much may be built (we assume at most 25% of the plot).",
    inputSchema: {
      type: "object",
      properties: {
        reference: { type: "string", description: "Reference of a residential plot for sale, e.g. R5123456. Sets the coast and the plot size." },
        coast: { type: "string", enum: ["costa-del-sol", "costa-blanca"], description: "Coast, when no plot reference is given" },
        plot_m2: { type: "number", description: "Plot size in m², when no plot reference is given (optional)" },
        house_m2: { type: "number", minimum: 40, maximum: 1000, description: "Living area of the house in m² (default 150)" },
        floors: { type: "integer", enum: [1, 2], description: "Number of floors: 1 (default) or 2" },
        pool: { type: "boolean", description: "true = include a private pool" },
      },
      additionalProperties: false,
    },
  },
  // ---- Met account (inloggen met het WeSellHomes-account via OAuth). Zonder login antwoorden ze met
  // een verzoek om in te loggen (mcp/www_authenticate), zodat ChatGPT en Claude het inloggen starten.
  {
    name: "save_home",
    title: "Save a home",
    description:
      "Save a home or new-build project to the user's WeSellHomes favourites (same list as on wesellhomes.es and in the WeSellHomes app). Requires the user to sign in with their WeSellHomes account.",
    inputSchema: {
      type: "object",
      properties: {
        reference: { type: "string", description: "Reference, e.g. R4254598" },
        note: { type: "string", description: "Optional short note, e.g. 'nice view, check parking'" },
      },
      required: ["reference"],
      additionalProperties: false,
    },
  },
  {
    name: "remove_saved_home",
    title: "Remove a saved home",
    description: "Remove a home or project from the user's WeSellHomes favourites. Requires sign-in.",
    inputSchema: {
      type: "object",
      properties: { reference: { type: "string", description: "Reference of the saved home or project, e.g. R4254598" } },
      required: ["reference"],
      additionalProperties: false,
    },
  },
  {
    name: "my_saved_homes",
    title: "My saved homes",
    description: "List the homes and projects the user saved in their WeSellHomes account, with current price. Requires sign-in.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "save_search",
    title: "Save a search",
    description:
      "Save a search to the user's WeSellHomes account. WeSellHomes then emails the user when new matching homes come on the market (Costa del Sol and Costa Blanca). Requires sign-in.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Short name, e.g. 'Villa Marbella up to 1.5M'" },
        location: { type: "string", description: "Town or area, e.g. 'Marbella'. Leave empty for everywhere." },
        property_type: { type: "string", enum: ["Apartment", "House", "Plot", "Commercial"], description: "Main type. 'House' covers villas, townhouses and semi-detached houses." },
        min_price: { type: "number", description: "Minimum price in EUR" },
        max_price: { type: "number", description: "Maximum price in EUR" },
        min_bedrooms: { type: "integer", description: "Minimum number of bedrooms" },
        min_bathrooms: { type: "integer", description: "Minimum number of bathrooms" },
        pool: { type: "boolean", description: "true = only homes with a pool" },
        new_build: { type: "boolean", description: "true: only new builds; otherwise resale homes" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "my_saved_searches",
    title: "My saved searches",
    description: "List the searches the user saved in their WeSellHomes account. Requires sign-in.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "request_viewing",
    title: "Request a viewing or information",
    description:
      "Send a request for a viewing (or more information) about a home or project to WeSellHomes, in the user's name. A WeSellHomes agent contacts the user. Only call this after the user clearly asked for it, and set user_confirmed to true only then. Sending the same request twice within 24 hours is ignored (already_sent). Requires sign-in.",
    inputSchema: {
      type: "object",
      properties: {
        reference: { type: "string", description: "Reference of the home or project, e.g. R4254598" },
        user_confirmed: { type: "boolean", description: "true only if the user explicitly asked to send this request. Without it nothing is sent." },
        type: { type: "string", enum: ["viewing", "info"], description: "viewing (default) or info" },
        preferred_date: { type: "string", description: "Preferred date or period in the user's words, e.g. 'week of 12 January' or ISO date" },
        message: { type: "string", description: "The user's question or wishes, in their own words" },
        phone: { type: "string", description: "Phone number, only if the user gave it" },
        language: { type: "string", enum: ["nl", "en", "es", "de"], description: "Language the user writes in" },
      },
      required: ["reference", "user_confirmed"],
      additionalProperties: false,
    },
  },
  // ChatGPT (deep research / company knowledge) verwacht precies deze twee tools.
  {
    name: "search",
    title: "Search",
    description:
      "Free-text search for homes for sale in Spain, e.g. '3 bedroom villa Marbella under 1.5 million with sea views'. Returns ids that can be passed to fetch.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", description: "What the user is looking for, in plain words, e.g. '3 bedroom villa Marbella under 1.5 million with sea views'" } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "fetch",
    title: "Fetch",
    description: "Fetch the full details of a home or new-build project by the id returned from search.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "An id returned by search, e.g. 'property:R5288821'" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
].map((t) => {
  const login = NEEDS_LOGIN.has(t.name);
  const writes = login && !t.name.startsWith("my_");
  // Inloggen per tool (ChatGPT Apps SDK): openbare tools werken zonder én met login.
  const securitySchemes = login ? [{ type: "oauth2", scopes: ["openid", "email"] }] : [{ type: "noauth" }, { type: "oauth2", scopes: ["openid", "email"] }];
  return {
    ...t,
    outputSchema: OUTPUT_SCHEMAS[t.name],
    annotations: {
      title: t.title,
      // compare_properties maakt bij een ingelogde klant een taak voor de makelaar, dus niet alleen lezen.
      readOnlyHint: !writes && t.name !== "compare_properties",
      destructiveHint: t.name === "remove_saved_home",
      idempotentHint: t.name !== "request_viewing",
      openWorldHint: t.name === "request_viewing",
    },
    securitySchemes,
    _meta: {
      securitySchemes,
      ...(WITH_WIDGET[t.name]
        ? {
            ui: { resourceUri: WIDGET_URI },
            "openai/outputTemplate": WIDGET_URI,
            "openai/toolInvocation/invoking": WITH_WIDGET[t.name][0],
            "openai/toolInvocation/invoked": WITH_WIDGET[t.name][1],
          }
        : {}),
    },
  };
});

// ---------------------------------------------------------------- helpers

type ErrCode = "invalid_argument" | "not_found" | "unavailable" | "needs_confirmation" | "rate_limited" | "needs_profile";
class ToolError extends Error {
  code: ErrCode;
  details?: Row;
  constructor(message: string, code: ErrCode = "invalid_argument", details?: Row) {
    super(message);
    this.code = code;
    this.details = details;
  }
}
/** Het token ontbreekt of verliep: de assistent moet (opnieuw) laten inloggen. */
class AuthError extends Error {}

function clampInt(v: unknown, def: number, min: number, max: number): number {
  const n = typeof v === "number" ? Math.floor(v) : typeof v === "string" ? parseInt(v, 10) : NaN;
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function num(v: unknown): number | undefined {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

// Letters die met en zonder accent hetzelfde zijn: 'Malaga' vindt 'Málaga' en 'Almunecar' vindt 'Almuñecar'.
const ACCENTS: Record<string, string> = { a: "aáàä", e: "eéèë", i: "iíìï", o: "oóòö", u: "uúùü", n: "nñ", c: "cç" };

// Maakt van een plaatsnaam een veilige Postgres-regex voor PostgREST (imatch, niet hoofdlettergevoelig).
// Een klinker past alleen op zichzelf, met of zonder accent, en elk woord moet aan het begin van een woord staan (\m).
// Eerder stond elke klinker voor een willekeurig teken: 'Javea' vond toen San Javier en 'Ronda' vond Sotogrande.
// Alleen letters, cijfers, spatie, - ' en · blijven over, dus er kan geen regexteken uit de invoer komen.
export function placePattern(text: string): string {
  const cleaned = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N} \-'·]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .toLowerCase();
  // Losse streepjes ('Malaga - Este') tellen niet als woord.
  const words = cleaned.split(" ").map((w) => w.replace(/^[-'·]+/, "")).filter(Boolean);
  return words.map((w) => "\\m" + w.replace(/[aeiounc]/g, (l) => `[${ACCENTS[l]}]`)).join(".*");
}

// Waarden binnen or=(...) of in.(...) moeten tussen dubbele aanhalingstekens.
function quoteValue(v: string): string {
  return '"' + v.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

function normRef(ref: unknown): string {
  const r = String(ref ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9\-]{3,30}$/.test(r)) throw new ToolError("Invalid reference: use something like R5288821.");
  return r;
}

function shorten(text: string | null | undefined, max: number): string | undefined {
  if (!text) return undefined;
  const t = text.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  return t.length <= max ? t : t.slice(0, max).replace(/\s+\S*$/, "") + "…";
}

function money(n: unknown): number | undefined {
  const v = num(n);
  return v === undefined ? undefined : Math.round(v);
}

type Row = Record<string, any>;

/** Controleert de filters die een agent kan meegeven, met een foutmelding die zegt wat wel mag. */
function checkFilters(a: Row) {
  const oneOf = (field: string, allowed: string[], hint = "") => {
    const v = a[field];
    if (v === undefined || v === null || v === "") return;
    if (typeof v !== "string" || !allowed.includes(v))
      throw new ToolError(`${field} must be one of: ${allowed.join(", ")}.${hint}`, "invalid_argument", { field, allowed });
  };
  oneOf("property_type", TYPES, " For villas, townhouses and semi-detached houses use House (optionally with subtype, e.g. 'Detached Villa').");
  if (a.province !== undefined && a.province !== null && a.province !== "") {
    const strip = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const hit = PROVINCES.find((p) => strip(p) === strip(String(a.province)));
    if (!hit)
      throw new ToolError(`province must be one of: ${PROVINCES.join(", ")}. Use location for a town or area.`, "invalid_argument", { field: "province", allowed: PROVINCES });
    a.province = hit;
  }
  const minP = num(a.min_price), maxP = num(a.max_price);
  if (minP !== undefined && maxP !== undefined && minP > maxP)
    throw new ToolError("min_price is higher than max_price.", "invalid_argument", { field: "min_price" });
  for (const f of ["min_price", "max_price", "min_bedrooms", "min_bathrooms", "min_built_m2"])
    if (a[f] !== undefined && a[f] !== null && (num(a[f]) === undefined || num(a[f])! < 0))
      throw new ToolError(`${f} must be a number of 0 or more.`, "invalid_argument", { field: f });
}

/** Paginering voor agents: is er meer, en waar begint de volgende pagina. */
function page(total: number | undefined, offset: number, returned: number) {
  const t = total ?? offset + returned;
  const more = offset + returned < t;
  return { total_matches: t, offset, returned, has_more: more, next_offset: more ? offset + returned : null };
}

// ---------------------------------------------------------------- database

class Db {
  private cfg: Config;
  constructor(cfg: Config) {
    this.cfg = cfg;
  }

  private headers(token?: string): Record<string, string> {
    const h: Record<string, string> = { apikey: this.cfg.anonKey, Accept: "application/json" };
    if (token) h.Authorization = "Bearer " + token;
    else if (!this.cfg.anonKey.startsWith("sb_")) h.Authorization = "Bearer " + this.cfg.anonKey;
    return h;
  }

  /** Schrijven of lezen namens de ingelogde klant: RLS van de database beslist wat mag. */
  async asUser(
    method: "GET" | "POST" | "DELETE" | "PATCH",
    path: string,
    token: string,
    params: [string, string][] = [],
    body?: unknown,
  ): Promise<{ ok: boolean; status: number; rows: Row[]; code?: string; message?: string }> {
    const url = new URL(this.cfg.supabaseUrl.replace(/\/$/, "") + "/rest/v1/" + path);
    for (const [k, v] of params) url.searchParams.append(k, v);
    const headers = this.headers(token);
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      headers.Prefer = "return=minimal";
    }
    const f = this.cfg.fetchImpl ?? fetch;
    const res = await f(url.toString(), { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text().catch(() => "");
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.status === 401) throw new AuthError();
    if (!res.ok) {
      console.error("PostgREST (user)", method, res.status, path, text.slice(0, 300));
      return { ok: false, status: res.status, rows: [], code: data?.code, message: data?.message };
    }
    return { ok: true, status: res.status, rows: Array.isArray(data) ? data : [] };
  }

  /** De klant achter een token (Supabase Auth), of null als het token niet (meer) geldt. */
  async user(token: string): Promise<{ id: string; email?: string } | null> {
    const f = this.cfg.fetchImpl ?? fetch;
    const res = await f(this.cfg.supabaseUrl.replace(/\/$/, "") + "/auth/v1/user", {
      headers: { apikey: this.cfg.anonKey, Authorization: "Bearer " + token, Accept: "application/json" },
    });
    if (!res.ok) return null;
    const u = await res.json().catch(() => null);
    return u?.id ? { id: String(u.id), email: u.email ?? undefined } : null;
  }

  async get(path: string, params: [string, string][], count = false): Promise<{ rows: Row[]; total?: number }> {
    const url = new URL(this.cfg.supabaseUrl.replace(/\/$/, "") + "/rest/v1/" + path);
    for (const [k, v] of params) url.searchParams.append(k, v);
    const headers: Record<string, string> = {
      apikey: this.cfg.anonKey,
      Accept: "application/json",
    };
    if (!this.cfg.anonKey.startsWith("sb_")) headers.Authorization = "Bearer " + this.cfg.anonKey;
    if (count) headers.Prefer = "count=exact";
    const f = this.cfg.fetchImpl ?? fetch;
    const res = await f(url.toString(), { headers });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error("PostgREST", res.status, path, body.slice(0, 300));
      throw new ToolError("The property database is temporarily unavailable. Please try again.", "unavailable");
    }
    const rows = (await res.json()) as Row[];
    let total: number | undefined;
    const cr = res.headers.get("content-range");
    if (cr && cr.includes("/")) {
      const t = parseInt(cr.split("/")[1], 10);
      if (Number.isFinite(t)) total = t;
    }
    return { rows, total };
  }

  async rpc(fn: string, body: Row): Promise<Row[]> {
    const url = this.cfg.supabaseUrl.replace(/\/$/, "") + "/rest/v1/rpc/" + fn;
    const headers: Record<string, string> = {
      apikey: this.cfg.anonKey,
      Accept: "application/json",
      "Content-Type": "application/json",
    };
    if (!this.cfg.anonKey.startsWith("sb_")) headers.Authorization = "Bearer " + this.cfg.anonKey;
    const f = this.cfg.fetchImpl ?? fetch;
    const res = await f(url, { method: "POST", headers, body: JSON.stringify(body) });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      console.error("PostgREST rpc", res.status, fn, t.slice(0, 300));
      throw new ToolError("The cost calculator is temporarily unavailable. Please try again.", "unavailable");
    }
    const out = await res.json();
    return Array.isArray(out) ? out as Row[] : [];
  }
}

// ---------------------------------------------------------------- formatting

const LIST_FIELDS =
  "reference,name,property_type,subtypes,province,location,sublocation,price,original_price,bedrooms,bathrooms,built_m2,terrace_m2,plot_m2,pool,is_new_development,is_eigen,cover_url,first_seen_at";

// De site zet bij elke build (elke nacht) in dit bestand welke pagina bij welke referentie hoort.
const PAGES_PATH = "/data/referenties-nl.json";
const PAGES_FRESH = 3600_000; // een uur
const PAGES_RETRY = 60_000; // na een mislukte poging een minuut wachten, niet bij elke vraag opnieuw proberen
const PAGES_TIMEOUT = 3_000;

export class Server {
  db: Db;
  private fetchImpl: typeof fetch;
  private site: string;
  resource: string;
  authServer: string;
  storage: string;
  login: boolean;
  tools: typeof TOOLS;

  constructor(cfg: Config) {
    this.db = new Db(cfg);
    this.fetchImpl = cfg.fetchImpl ?? ((u, i) => fetch(u, i));
    this.site = (cfg.siteUrl ?? "https://wesellhomes.es").replace(/\/$/, "");
    this.resource = (cfg.resourceUrl ?? "https://mcp.wesellhomes.es").replace(/\/$/, "");
    this.authServer = cfg.supabaseUrl.replace(/\/$/, "") + "/auth/v1";
    this.storage = cfg.supabaseUrl.replace(/\/$/, "") + "/storage/v1/object/public";
    this.login = cfg.login ?? false;
    // Zonder inloggen geen account-tools en geen OAuth in de tool-beschrijving.
    this.tools = this.login
      ? TOOLS
      : TOOLS.filter((t) => !NEEDS_LOGIN.has(t.name)).map(({ securitySchemes: _s, _meta, ...t }) => {
          const { securitySchemes: _m, ...meta } = _meta as Row;
          return Object.keys(meta).length ? { ...t, _meta: meta } : t;
        }) as typeof TOOLS;
  }

  get siteUrl(): string {
    return this.site;
  }

  /** MCP Server Card (SEP-2127): wie we zijn en waar je verbindt, zonder eerst te verbinden. */
  serverCard(): Row {
    const remotes: Row[] = [{ type: "streamable-http", url: this.resource, supportedProtocolVersions: PROTOCOL_VERSIONS }];
    if (this.login) remotes.push({ type: "streamable-http", url: this.resource + "/account", supportedProtocolVersions: PROTOCOL_VERSIONS });
    return {
      $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
      name: "es.wesellhomes/spain-property-real-estate",
      title: "Spain Property Search: homes and new builds for sale (WeSellHomes)",
      version: SERVER_VERSION,
      description: SERVER_CARD_DESCRIPTION,
      websiteUrl: this.site,
      icons: [{ src: this.site + "/favicon.svg", mimeType: "image/svg+xml" }],
      remotes,
      _meta: {
        "es.wesellhomes/links": {
          openapi: this.resource + "/openapi.json",
          rest_api: this.resource + "/api",
          llms_txt: this.site + "/llms.txt",
        },
      },
    };
  }

  propertyUrl(ref: string): string {
    return `${this.site}/woning/${ref.toLowerCase()}/?${UTM}`;
  }

  /**
   * De projectpagina zelf (/nieuwbouw/<naam>-<gemeente>/). De naam in dat adres rekent de site uit en staat niet
   * in de database, daarom uit de lijst van de site. De korte link /R… geeft een 404 die pas met JavaScript
   * doorstuurt: een assistent of een linkvoorbeeld komt daar niet verder. Die blijft alleen de noodgreep als de
   * lijst niet te laden is. Staat een project er (nog) niet in, dan heeft het geen pagina: het nieuwbouwoverzicht.
   */
  async developmentUrl(ref: string): Promise<string> {
    const r = ref.toUpperCase();
    const pages = await this.projectPages();
    if (!pages && /^R[0-9]{5,}$/.test(r)) return `${this.site}/${r}?${UTM}`;
    return `${this.site}${pages?.get(r) ?? "/nieuwbouw/"}?${UTM}`;
  }

  private pages: { next: number; map: Promise<Map<string, string> | null> } | null = null;
  private projectPages(): Promise<Map<string, string> | null> {
    if (this.pages && Date.now() < this.pages.next) return this.pages.map;
    const old = this.pages?.map ?? Promise.resolve(null);
    const entry = { next: Date.now() + PAGES_FRESH, map: old };
    entry.map = this.loadProjectPages().catch((e) => {
      console.error("projectpagina's laden", e instanceof Error ? e.message : e);
      entry.next = Date.now() + PAGES_RETRY;
      return old; // liever de vorige lijst dan geen
    });
    this.pages = entry;
    return entry.map;
  }

  private async loadProjectPages(): Promise<Map<string, string>> {
    const res = await this.fetchImpl(this.site + PAGES_PATH, { signal: AbortSignal.timeout(PAGES_TIMEOUT) });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const map = new Map<string, string>();
    for (const [ref, path] of Object.entries((await res.json()) ?? {}))
      if (typeof path === "string" && /^\/nieuwbouw\/[a-z0-9-]+\/$/.test(path)) map.set(ref.toUpperCase(), path);
    if (!map.size) throw new Error("geen projecten in de lijst");
    return map;
  }

  private summarizeProperty(p: Row) {
    const type = [p.property_type, ...(Array.isArray(p.subtypes) ? p.subtypes : [])].filter(Boolean);
    const out: Row = {
      kind: "property",
      reference: p.reference,
      title:
        p.name ||
        `${(Array.isArray(p.subtypes) && p.subtypes[0]) || p.property_type || "Property"} in ${p.location ?? "Spain"}`,
      type: [...new Set(type)].join(" / "),
      location: [p.sublocation, p.location, p.province].filter(Boolean).join(", "),
      price_eur: money(p.price),
      price_reduced_from_eur:
        money(p.original_price) && money(p.original_price)! > (money(p.price) ?? 0) ? money(p.original_price) : undefined,
      bedrooms: p.bedrooms,
      bathrooms: p.bathrooms,
      built_m2: num(p.built_m2),
      terrace_m2: num(p.terrace_m2) || undefined,
      plot_m2: num(p.plot_m2) || undefined,
      pool: p.pool === "1" ? true : p.pool === "0" ? false : undefined,
      new_build: !!p.is_new_development,
      agency_own_listing: !!p.is_eigen || undefined,
      photo: p.cover_url ?? undefined,
      url: this.propertyUrl(p.reference),
    };
    for (const k of Object.keys(out)) if (out[k] === undefined || out[k] === null) delete out[k];
    return out;
  }

  // -------------------------------------------------------------- tools

  async searchProperties(a: Row) {
    checkFilters(a);
    if (a.sort !== undefined && !["newest", "price_asc", "price_desc"].includes(a.sort))
      throw new ToolError("sort must be one of: newest, price_asc, price_desc.", "invalid_argument", { field: "sort" });
    const limit = clampInt(a.limit, 10, 1, MAX_LIMIT);
    const offset = clampInt(a.offset, 0, 0, 5000);
    const params: [string, string][] = [
      ["select", LIST_FIELDS],
    ];
    if (typeof a.location === "string" && a.location.trim()) {
      const pat = placePattern(a.location);
      if (pat) {
        const q = quoteValue(pat);
        params.push(["or", `(location.imatch.${q},sublocation.imatch.${q})`]);
      }
    }
    if (typeof a.province === "string" && a.province.trim()) {
      const pat = placePattern(a.province);
      if (pat) params.push(["province", "imatch." + pat]);
    }
    const minP = num(a.min_price), maxP = num(a.max_price);
    if (minP !== undefined) params.push(["price", "gte." + minP]);
    if (maxP !== undefined) params.push(["price", "lte." + maxP]);
    if (typeof a.property_type === "string" && ["Apartment", "House", "Plot", "Commercial"].includes(a.property_type))
      params.push(["property_type", "eq." + a.property_type]);
    if (typeof a.subtype === "string" && a.subtype.trim())
      params.push(["subtypes", "cs." + JSON.stringify([a.subtype.trim().slice(0, 60)])]);
    const minBed = num(a.min_bedrooms);
    if (minBed !== undefined) params.push(["bedrooms", "gte." + Math.floor(minBed)]);
    const minBath = num(a.min_bathrooms);
    if (minBath !== undefined) params.push(["bathrooms", "gte." + Math.floor(minBath)]);
    const minM2 = num(a.min_built_m2);
    if (minM2 !== undefined) params.push(["built_m2", "gte." + minM2]);
    if (a.pool === true) params.push(["pool", "eq.1"]);
    if (typeof a.new_build === "boolean") params.push(["is_new_development", "eq." + a.new_build]);
    if (a.agency_own_listing === true) params.push(["is_eigen", "eq.true"]);
    if (Array.isArray(a.features) && a.features.length) {
      const obj: Record<string, string[]> = {};
      for (const f of a.features.slice(0, 8)) {
        const m = String(f).match(/^\s*([^:]{2,40}):\s*(.{1,60}?)\s*$/);
        if (!m) throw new ToolError(`Feature '${f}' must look like 'Views: Sea'.`);
        (obj[m[1]] ??= []).push(m[2]);
      }
      params.push(["features", "cs." + JSON.stringify(obj)]);
    }
    const sort = a.sort === "price_asc" ? "price.asc.nullslast" : a.sort === "price_desc" ? "price.desc.nullslast" : "first_seen_at.desc";
    // Eigen aanbod van WeSellHomes eerst bij gelijke relevantie.
    params.push(["order", `${sort},is_eigen.desc,reference.asc`]);
    params.push(["limit", String(limit)], ["offset", String(offset)]);

    // PostgREST staat maar één 'or' toe per niveau; combineer ze met and=(...).
    const ors = params.filter(([k]) => k === "or").map(([, v]) => "or" + v);
    let final = params.filter(([k]) => k !== "or");
    if (ors.length === 1) final.push(["or", ors[0].slice(2)]);
    else if (ors.length > 1) final.push(["and", `(${ors.join(",")})`]);

    const { rows, total } = await this.db.get("web_woningen", final, true);
    const results = rows.map((r) => this.summarizeProperty(r));
    const suggestions = results.length === 0 && offset === 0 && typeof a.location === "string" && a.location.trim()
      ? await this.suggestLocations(a.location).catch(() => [])
      : undefined;
    return {
      ...page(total, offset, results.length),
      currency: "EUR",
      retrieved_at: new Date().toISOString(),
      results,
      location_suggestions: suggestions?.length ? suggestions : undefined,
      note:
        results.length === 0
          ? "No matches. Try a wider price range, fewer filters, or check the location spelling with list_locations" + (suggestions?.length ? ` (similar: ${suggestions.join(", ")}).` : ".")
          : "Show each result's url: it links to the full listing and contact form on wesellhomes.es.",
    };
  }

  async getProperty(a: Row) {
    const ref = normRef(a.reference);
    const { rows } = await this.db.get("web_woningen", [
      ["select", "id," + LIST_FIELDS + ",pictures,description,garden,parking,features,energy_rated"],
      ["reference", "eq." + ref],
      ["limit", "1"],
    ]);
    if (!rows.length) {
      // Misschien is het een nieuwbouwproject.
      const dev = await this.getDevelopment({ reference: ref }).catch(() => null);
      if (dev) return dev;
      throw new ToolError(`No active listing with reference ${ref}. It may have been sold or withdrawn.`, "not_found");
    }
    const p = rows[0];
    let description: string | undefined = p.description ?? undefined;
    const lang = typeof a.language === "string" ? a.language.toLowerCase().slice(0, 2) : "en";
    if (lang !== "en" && /^[a-z]{2}$/.test(lang)) {
      // property_descriptions: vertaling uit Resales (alleen talen die afwijken van Engels).
      try {
        const { rows: tr } = await this.db.get("web_woning_omschrijvingen", [
          ["select", "lang,body"],
          ["id", "eq." + p.id],
          ["limit", "20"],
        ]);
        const hit = tr.find((t) => String(t.lang ?? "").toLowerCase().startsWith(lang));
        if (hit?.body) description = hit.body;
      } catch { /* val terug op Engels */ }
    }
    const base = this.summarizeProperty(p);
    const [histMap, cmpMap, plotCmp] = await Promise.all([
      this.priceHistory([p.id]),
      this.priceComparisons([p.id]),
      p.property_type === "Plot" ? this.plotComparison(p.id) : Promise.resolve(undefined),
    ]);
    const history = histMap.get(p.id) ?? [];
    const pics = (Array.isArray(p.pictures) ? p.pictures : []).map((x: Row) => x?.url).filter(Boolean);
    return {
      ...base,
      garden: p.garden === "1" ? true : p.garden === "0" ? false : undefined,
      parking: p.parking === "1" ? true : p.parking === "0" ? false : undefined,
      energy_rating: p.energy_rated ?? undefined,
      features: p.features ?? undefined,
      description: shorten(description, 4000),
      photos: pics.slice(0, 12),
      photo_count: pics.length,
      listed_since: p.first_seen_at ? String(p.first_seen_at).slice(0, 10) : undefined,
      price_history: history.length ? history : undefined,
      price_per_m2_eur: num(p.built_m2) && money(p.price) ? Math.round(money(p.price)! / num(p.built_m2)!) : undefined,
      price_comparison: cmpMap.get(p.id),
      plot_price_comparison: plotCmp,
      modular_build_hint: p.property_type === "Plot" && (p.subtypes ?? []).includes("Residential Plot") && ["Málaga", "Cádiz", "Alicante"].includes(p.province)
        ? "This is a residential plot: use estimate_modular_build with this reference for the cost of building a home on it." : undefined,
      how_to_contact: "Request info or a viewing via the url (wesellhomes.es).",
    };
  }

  private async priceHistory(ids: string[]): Promise<Map<string, Row[]>> {
    const out = new Map<string, Row[]>();
    if (!ids.length) return out;
    try {
      const { rows } = await this.db.get("web_woning_historie", [
        ["select", "property_id,datum,oude_prijs,nieuwe_prijs"],
        ["property_id", `in.(${ids.join(",")})`],
        ["order", "datum.desc"],
        ["limit", "200"],
      ]);
      for (const h of rows) {
        const list = out.get(h.property_id) ?? [];
        list.push({ date: String(h.datum).slice(0, 10), old_price_eur: money(h.oude_prijs), new_price_eur: money(h.nieuwe_prijs) });
        out.set(h.property_id, list);
      }
    } catch { /* geschiedenis is extra */ }
    return out;
  }

  // ------------------------------------------------------- prijsvergelijking en beschikbaarheid

  /**
   * Prijsvergelijking per woning, dezelfde als op wesellhomes.es: uit web_kansen (de database kiest per woning
   * een groep vergelijkbare woningen: zelfde soort en zwembad, slaapkamers, woonoppervlak binnen 10%, eerst de
   * buurt en anders de gemeente). Meer dan 50% onder of meer dan het dubbele is vrijwel altijd een datafout:
   * dan geen vergelijking, net als op de site.
   */
  async priceComparisons(ids: string[]): Promise<Map<string, Row>> {
    const out = new Map<string, Row>();
    if (!ids.length) return out;
    try {
      const { rows } = await this.db.get("web_kansen", [
        ["select", "property_id,groep_plaats,groep_niveau,groep_n,m2_prijs,gem_m2,groep_min_m2,groep_max_m2,pct_onder,vergelijk_soort,soortgroep,zwembad,slk_van,slk_tot,m2_van,m2_tot,is_kans,is_topkans"],
        ["property_id", `in.(${ids.join(",")})`],
      ]);
      const placeIds = [...new Set(rows.map((r) => r.groep_plaats).filter((x) => x != null))];
      const names = new Map<string, string>();
      if (placeIds.length) {
        try {
          const { rows: pl } = await this.db.get("web_plaatsen", [["select", "id,name_en"], ["id", `in.(${placeIds.join(",")})`]]);
          for (const x of pl) names.set(String(x.id), x.name_en);
        } catch { /* naam is extra */ }
      }
      for (const r of rows) {
        const m2 = num(r.m2_prijs), gem = num(r.gem_m2), onder = num(r.pct_onder);
        if (!m2 || !gem || onder === undefined || onder > 50 || onder < -100) continue;
        const pct = -Math.round(onder);
        const o: Row = {
          price_per_m2_eur: Math.round(m2),
          comparable_average_per_m2_eur: Math.round(gem),
          difference_pct: pct,
          verdict: Math.abs(pct) < 10 ? "around_average" : pct < 0 ? "below_average" : "above_average",
          comparable_homes: num(r.groep_n),
          compared_within: names.get(String(r.groep_plaats)),
          compared_level: r.groep_niveau ?? undefined,
          comparable_group: {
            type: r.vergelijk_soort ?? r.soortgroep ?? undefined,
            pool: r.zwembad ?? undefined,
            bedrooms: r.slk_van != null && r.slk_tot != null ? [num(r.slk_van), num(r.slk_tot)] : undefined,
            built_m2: r.m2_van != null && r.m2_tot != null ? [num(r.m2_van), num(r.m2_tot)] : undefined,
            price_per_m2_range_eur: [Math.round(num(r.groep_min_m2) ?? 0), Math.round(num(r.groep_max_m2) ?? 0)],
          },
          opportunity: r.is_topkans === true ? "top_opportunity" : r.is_kans === true ? "opportunity" : undefined,
          note: "A comparison with asking prices of similar homes, not a valuation.",
        };
        for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
        for (const k of Object.keys(o.comparable_group)) if (o.comparable_group[k] === undefined) delete o.comparable_group[k];
        out.set(r.property_id, o);
      }
    } catch { /* vergelijking is extra */ }
    return out;
  }

  /**
   * Beschikbaarheid van een nieuwbouwproject, dezelfde regels als de Nieuwbouwmonitor op wesellhomes.es: de stand
   * per status uit web_project_units_alle, en "van de markt in 28 dagen" netto uit de dagstanden
   * (web_project_verloop.markt_weg; zonder die kolom gereserveerd + verkocht), nooit negatief.
   */
  async developmentAvailability(devId: string): Promise<Row | undefined> {
    try {
      const sinds = new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10);
      const [units, verloop, wijz] = await Promise.all([
        this.db.get("web_project_units_alle", [["select", "status"], ["development_id", "eq." + devId], ["limit", "2000"]]),
        this.db.get("web_project_verloop", [["select", "dag,totaal,vrij,gereserveerd,verkocht,markt_weg"], ["development_id", "eq." + devId], ["dag", "gte." + sinds], ["order", "dag.asc"], ["limit", "200"]]).catch(() => ({ rows: [] as Row[] })),
        this.db.get("web_unit_prijswijzigingen", [["select", "unit_name,old_price,new_price,dag"], ["development_id", "eq." + devId], ["order", "dag.desc"], ["limit", "200"]]).catch(() => ({ rows: [] as Row[] })),
      ]);
      const c: Record<string, number> = {};
      for (const u of units.rows) { const k = String(u.status ?? "Unknown"); c[k] = (c[k] ?? 0) + 1; }
      const total = units.rows.length;
      const out: Row = {
        units_total: total || undefined,
        available: c.Available ?? 0,
        on_hold: c.Hold ?? 0,
        reserved: c.Reserved ?? 0,
        sold: c.Sold ?? 0,
        sold_or_reserved_pct: total ? Math.round((((c.Reserved ?? 0) + (c.Sold ?? 0)) / total) * 100) : undefined,
      };
      const st = verloop.rows.map((r) => ({
        dag: String(r.dag).slice(0, 10),
        vrij: Number(r.vrij),
        markt: r.markt_weg == null ? Number(r.gereserveerd) + Number(r.verkocht) : Number(r.markt_weg),
      }));
      if (st.length) {
        const nu = st[st.length - 1];
        const grens = new Date(new Date(nu.dag + "T12:00:00Z").getTime() - 28 * 86400000).toISOString().slice(0, 10);
        let toen: typeof nu | undefined;
        for (const x of st) { if (x.dag > grens) break; toen = x; }
        if (toen) {
          const weg = Math.max(0, nu.markt - toen.markt);
          const perWeek = weg / 4;
          out.sold_last_28_days = weg;
          out.units_per_week = Math.round(perWeek * 10) / 10;
          if (perWeek > 0 && out.available > 0) {
            const dagen = Math.round((out.available / perWeek) * 7);
            if (dagen <= 36 * 30.44) out.sell_out_forecast_month = new Date(Date.now() + dagen * 86400000).toISOString().slice(0, 7);
          }
        }
        out.measured_on = nu.dag;
      }
      const wz = wijz.rows.map((w) => ({ unit: w.unit_name ?? undefined, date: String(w.dag).slice(0, 10), old_price_eur: money(w.old_price), new_price_eur: money(w.new_price) }))
        .filter((w) => w.old_price_eur && w.new_price_eur && w.old_price_eur !== w.new_price_eur);
      if (wz.length) {
        const d90 = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
        const recent = wz.filter((w) => w.date >= d90);
        out.price_changes_90_days = {
          up: recent.filter((w) => w.new_price_eur! > w.old_price_eur!).length,
          down: recent.filter((w) => w.new_price_eur! < w.old_price_eur!).length,
        };
        out.latest_price_changes = wz.slice(0, 8);
      }
      out.note = "Sold in the last 28 days is net: units that left the market minus units that came back.";
      for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
      return out;
    } catch {
      return undefined;
    }
  }

  // ------------------------------------------------------- nieuwbouwfilters, kansen, markt, modulair

  /** Alle rijen van een view, in pagina's van 1000 (hooguit max rijen). */
  private async all(path: string, params: [string, string][], max = 30000): Promise<Row[]> {
    const out: Row[] = [];
    for (let off = 0; off < max; off += 1000) {
      const { rows } = await this.db.get(path, [...params, ["limit", "1000"], ["offset", String(off)]]);
      out.push(...rows);
      if (rows.length < 1000) break;
    }
    return out;
  }

  private async devIdsWithAvailableUnits(extra?: [string, string]): Promise<Set<string>> {
    const rows = await this.all("web_project_units", [["select", "development_id"], ["is_available", "eq.true"], ...(extra ? [extra] : []), ["order", "id.asc"]]);
    return new Set(rows.map((x) => x.development_id));
  }

  /** Projecten met een gemeten looproute naar het strand met oordeel goed of loopbaar (ook terug, bergop). */
  private async devIdsWalkToBeach(): Promise<Set<string>> {
    const rows = await this.all("web_project_ligging", [["select", "development_id"], ["oordeel", "in.(goed,loopbaar)"], ["order", "development_id.asc"]]);
    return new Set(rows.map((x) => x.development_id));
  }

  /** Projecten met minstens één vrije unit met (gedeeltelijk) zeezicht. */
  private async devIdsSeaView(): Promise<Set<string>> {
    const [zee, units] = await Promise.all([
      this.all("web_unit_zeezicht", [["select", "unit_id"], ["zeezicht", "in.(ja,gedeeltelijk)"], ["order", "unit_id.asc"]]),
      this.all("web_project_units", [["select", "id,development_id"], ["is_available", "eq.true"], ["order", "id.asc"]]),
    ]);
    const z = new Set(zee.map((x) => x.unit_id));
    return new Set(units.filter((u) => z.has(u.id)).map((u) => u.development_id));
  }

  /**
   * Netto van de markt in 28 dagen per project, met de regel van de Nieuwbouwmonitor: markt_weg nu min markt_weg
   * op (of vlak voor) 28 dagen eerder, nooit negatief. Projecten zonder stand van toen ontbreken.
   */
  async salesLast28(ids: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!ids.length) return out;
    try {
      const { rows: last } = await this.db.get("web_project_verloop", [["select", "dag"], ["order", "dag.desc"], ["limit", "1"]]);
      if (!last.length) return out;
      const nu = String(last[0].dag).slice(0, 10);
      const toen = new Date(new Date(nu + "T12:00:00Z").getTime() - 28 * 86400000).toISOString().slice(0, 10);
      const van = new Date(new Date(toen + "T12:00:00Z").getTime() - 7 * 86400000).toISOString().slice(0, 10);
      const want = new Set(ids);
      const rows = await this.all("web_project_verloop", [
        ["select", "development_id,dag,gereserveerd,verkocht,markt_weg"],
        ["or", `(dag.eq.${nu},and(dag.gte.${van},dag.lte.${toen}))`],
        ["order", "id.asc"],
      ], 40000);
      const nuM = new Map<string, number>(), toenM = new Map<string, { dag: string; m: number }>();
      for (const r of rows) {
        if (!want.has(r.development_id)) continue;
        const m = r.markt_weg == null ? Number(r.gereserveerd) + Number(r.verkocht) : Number(r.markt_weg);
        const dag = String(r.dag).slice(0, 10);
        if (dag === nu) nuM.set(r.development_id, m);
        else {
          const prev = toenM.get(r.development_id);
          if (!prev || dag > prev.dag) toenM.set(r.development_id, { dag, m });
        }
      }
      for (const [id, m] of nuM) { const t = toenM.get(id); if (t) out.set(id, Math.max(0, m - t.m)); }
    } catch { /* zonder verloop geen snelheid */ }
    return out;
  }

  async searchOpportunities(a: Row) {
    checkFilters(a);
    const limit = clampInt(a.limit, 10, 1, MAX_LIMIT);
    const offset = clampInt(a.offset, 0, 0, 5000);
    const soort: Record<string, string> = { apartment: "appartement", penthouse: "penthouse", townhouse: "geschakeld", villa: "villa" };
    if (a.home_type !== undefined && !soort[a.home_type])
      throw new ToolError("home_type must be one of: apartment, penthouse, townhouse, villa.", "invalid_argument", { field: "home_type" });
    const kp: [string, string][] = [["select", "property_id,pct_onder,gem_m2,m2_prijs,groep_n,groep_plaats,is_topkans"], [a.top_only === true ? "is_topkans" : "is_kans", "eq.true"], ["order", "property_id.asc"]];
    if (a.home_type) kp.push(["vergelijk_soort", "eq." + soort[a.home_type]]);
    const minBed = num(a.min_bedrooms);
    if (minBed !== undefined) kp.push(["slaapkamers", "gte." + Math.floor(minBed)]);
    const kansen = await this.all("web_kansen", kp, 10000);
    const byId = new Map(kansen.map((k) => [k.property_id, k]));
    const ids = [...byId.keys()];
    const wp: [string, string][] = [["select", "id," + LIST_FIELDS]];
    if (typeof a.location === "string" && a.location.trim()) {
      const pat = placePattern(a.location);
      if (pat) { const q = quoteValue(pat); wp.push(["or", `(location.imatch.${q},sublocation.imatch.${q})`]); }
    }
    if (typeof a.province === "string" && a.province.trim()) { const pat = placePattern(a.province); if (pat) wp.push(["province", "imatch." + pat]); }
    const minP = num(a.min_price), maxP = num(a.max_price);
    if (minP !== undefined) wp.push(["price", "gte." + minP]);
    if (maxP !== undefined) wp.push(["price", "lte." + maxP]);
    const batches: string[][] = [];
    for (let i = 0; i < ids.length; i += 120) batches.push(ids.slice(i, i + 120));
    const homes = (await Promise.all(batches.map((b) => this.db.get("web_woningen", [...wp, ["id", `in.(${b.join(",")})`]]).then((r) => r.rows)))).flat();
    homes.sort((x, y) => Number(byId.get(y.id)?.pct_onder ?? 0) - Number(byId.get(x.id)?.pct_onder ?? 0));
    const pg = homes.slice(offset, offset + limit);
    const cmp = await this.priceComparisons(pg.map((h) => h.id));
    const results = pg.map((h) => ({ ...this.summarizeProperty(h), price_comparison: cmp.get(h.id) }));
    return {
      ...page(homes.length, offset, results.length),
      currency: "EUR",
      retrieved_at: new Date().toISOString(),
      results,
      note: results.length
        ? "Each home's price_comparison shows how much below similar homes nearby it is priced. A comparison with asking prices, not a valuation. Show each result's url."
        : "No opportunities match these filters right now. Try a wider price range or another location.",
    };
  }

  async marketFigures(a: Row) {
    const q = typeof a.location === "string" ? a.location.trim() : "";
    const pat = placePattern(q);
    if (!pat) throw new ToolError("Give a town, neighbourhood or coast in location.", "invalid_argument", { field: "location" });
    const segMap: Record<string, string> = { all: "alle", apartment: "appartement", house: "huis", new_build: "nieuwbouw" };
    const seg = segMap[a.segment ?? "all"];
    if (!seg) throw new ToolError("segment must be one of: all, apartment, house, new_build.", "invalid_argument", { field: "segment" });
    const qv = quoteValue(pat);
    const { rows: places } = await this.db.get("web_plaatsen", [
      ["select", "id,kind,name_en,province,woningen"],
      ["or", `(name_en.imatch.${qv},name_nl.imatch.${qv},name_es.imatch.${qv},name_de.imatch.${qv})`],
      ["order", "woningen.desc.nullslast"],
      ["limit", "10"],
    ]);
    if (!places.length) throw new ToolError(`No market figures for '${q}'. Use list_locations to see the towns we cover.`, "not_found");
    const strip = (x: string) => x.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    const place = places.find((p) => strip(p.name_en ?? "") === strip(q)) ?? places[0];
    const { rows } = await this.db.get("web_marktcijfers", [
      ["select", "month,segment,active,median_price,median_eur_m2,avg_price,avg_eur_m2,pct_reduced,new_listings,removed,price_drops,median_days_on_market,projects,units_available,measured_on"],
      ["place_id", "eq." + place.id],
      ["order", "month.asc"],
      ["limit", "200"],
    ]);
    if (!rows.length) throw new ToolError(`No market figures for ${place.name_en} yet.`, "not_found");
    const mine = rows.filter((r) => r.segment === seg);
    const last = mine[mine.length - 1];
    if (!last) throw new ToolError(`No figures for segment ${a.segment} in ${place.name_en}.`, "not_found");
    const kinds: Record<string, string> = { municipality: "town", area: "neighbourhood", part: "part of a coast", region: "coast" };
    const lastMonth = String(last.month).slice(0, 7);
    const other: Row = {};
    for (const [en, nl] of Object.entries(segMap)) {
      if (nl === seg) continue;
      const r = rows.filter((x) => x.segment === nl && String(x.month).slice(0, 7) === lastMonth)[0];
      if (r) other[en] = { homes_for_sale: num(r.active), average_price_eur: money(r.avg_price), median_price_eur: money(r.median_price), median_price_per_m2_eur: num(r.median_eur_m2) };
    }
    const out: Row = {
      place: place.name_en,
      place_type: kinds[place.kind] ?? place.kind,
      segment: a.segment ?? "all",
      month: lastMonth,
      measured_on: last.measured_on ? String(last.measured_on).slice(0, 10) : undefined,
      homes_for_sale: num(last.active),
      average_price_eur: money(last.avg_price),
      median_price_eur: money(last.median_price),
      average_price_per_m2_eur: num(last.avg_eur_m2),
      median_price_per_m2_eur: num(last.median_eur_m2),
      pct_with_price_cut: num(last.pct_reduced),
      median_days_on_market: num(last.median_days_on_market),
      new_listings_this_month: num(last.new_listings),
      removed_this_month: num(last.removed),
      price_cuts_this_month: num(last.price_drops),
      new_build_projects: num(last.projects),
      new_build_units_available: num(last.units_available),
      trend: mine.map((r) => ({ month: String(r.month).slice(0, 7), homes_for_sale: num(r.active), median_price_eur: money(r.median_price), median_price_per_m2_eur: num(r.median_eur_m2), pct_with_price_cut: num(r.pct_reduced) })),
      other_segments: Object.keys(other).length ? other : undefined,
      note: "Asking prices of homes for sale, measured by WeSellHomes. The current month is still running. Measurement started in September 2026, so the trend is short.",
    };
    for (const k of Object.keys(out)) if (out[k] === undefined || out[k] === null) delete out[k];
    return out;
  }

  async modularBuild(a: Row) {
    let coast: string | undefined = typeof a.coast === "string" ? a.coast : undefined;
    let plot = num(a.plot_m2);
    let reference: string | undefined, url: string | undefined;
    if (a.reference) {
      const ref = normRef(a.reference);
      const { rows } = await this.db.get("web_woningen", [["select", "reference,province,property_type,subtypes,plot_m2"], ["reference", "eq." + ref], ["limit", "1"]]);
      if (!rows.length) throw new ToolError(`No active listing with reference ${ref}.`, "not_found");
      const w = rows[0];
      if (w.property_type !== "Plot" || !(w.subtypes ?? []).includes("Residential Plot"))
        throw new ToolError(`${ref} is not a residential plot. The modular build estimate is only for residential plots.`, "invalid_argument", { field: "reference" });
      coast = ["Málaga", "Cádiz"].includes(w.province) ? "costa-del-sol" : w.province === "Alicante" ? "costa-blanca" : undefined;
      if (!coast) throw new ToolError(`We only estimate modular builds on the Costa del Sol and Costa Blanca; ${ref} is in ${w.province}.`, "invalid_argument");
      plot = num(w.plot_m2);
      reference = ref;
      url = this.propertyUrl(ref);
    }
    if (coast !== "costa-del-sol" && coast !== "costa-blanca")
      throw new ToolError("Give a plot reference or coast: costa-del-sol or costa-blanca.", "invalid_argument", { field: "coast" });
    if (plot !== undefined && plot < 160)
      throw new ToolError(`A plot of ${plot} m² is too small: even the smallest house (40 m²) needs a plot of at least 160 m² at 25% coverage.`, "invalid_argument", { field: "plot_m2" });
    const { rows: tr } = await this.db.get("web_modulair_tarieven", [["select", "kust,woning_m2_laag,woning_m2_hoog,grondvlak_m2,terras_pct,tuin_m2,tuin_max_m2,zwembad,vast"], ["kust", "eq." + coast]]);
    if (!tr.length) throw new ToolError("The modular build calculator is not available for this coast yet.", "unavailable");
    const t = tr[0];
    const T = (k: string) => Number(t[k]);
    const floors = a.floors === 2 ? 2 : 1;
    const maxFoot = plot !== undefined ? plot * 0.25 : undefined;
    let m2 = num(a.house_m2);
    if (m2 === undefined) m2 = maxFoot !== undefined ? Math.max(40, Math.min(150, Math.floor(maxFoot / 10) * 10)) : 150;
    m2 = Math.min(1000, Math.max(40, Math.round(m2)));
    const foot = m2 / floors;
    const open = plot === undefined ? 0 : Math.min(Math.max(0, plot - foot * (1 + T("terras_pct"))), T("tuin_max_m2"));
    const rest = foot * T("grondvlak_m2") + open * T("tuin_m2") + (a.pool === true ? T("zwembad") : 0) + T("vast");
    const round = (n: number) => Math.round(n / 1000) * 1000;
    const out: Row = {
      kind: "modular_build",
      coast,
      reference,
      url,
      plot_m2: plot,
      house_m2: m2,
      floors,
      footprint_m2: Math.round(foot),
      pool: a.pool === true,
      low_eur: round(m2 * T("woning_m2_laag") + rest),
      high_eur: round(m2 * T("woning_m2_hoog") + rest),
      too_big_for_plot: maxFoot !== undefined ? foot > maxFoot : undefined,
      max_footprint_m2: maxFoot !== undefined ? Math.floor(maxFoot) : undefined,
      partner: "WeSellHomes guides the purchase of the plot and the build with its modular building partner C&R Housing & Living.",
      more_info_url: this.site + "/en/modular-homes-spain/?" + UTM,
      note: "Indicative range including VAT for house, footprint with terrace, garden, optional pool and fixed costs; excludes the plot itself. Not a quote. We assume at most 25% of the plot is built on; the town hall decides per plot.",
    };
    for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
    return out;
  }

  /** Bouwgrond: prijs per m² perceel tegen vergelijkbare percelen (web_grond_vergelijking), zoals op de site. */
  async plotComparison(id: string): Promise<Row | undefined> {
    try {
      const { rows } = await this.db.get("web_grond_vergelijking", [["select", "grondsoort,groep_plaats,groep_niveau,groep_n,m2_prijs,gem_m2,pct_onder,perceel_van,perceel_tot"], ["property_id", "eq." + id], ["limit", "1"]]);
      const r = rows[0];
      if (!r) return undefined;
      const m2 = num(r.m2_prijs), gem = num(r.gem_m2), onder = num(r.pct_onder);
      if (!m2 || !gem || onder === undefined || onder > 50 || onder < -100) return undefined;
      let place: string | undefined;
      try { const { rows: pl } = await this.db.get("web_plaatsen", [["select", "name_en"], ["id", "eq." + r.groep_plaats]]); place = pl[0]?.name_en; } catch { /* */ }
      const pct = -Math.round(onder);
      return {
        plot_price_per_m2_eur: Math.round(m2),
        comparable_average_per_m2_eur: Math.round(gem),
        difference_pct: pct,
        verdict: Math.abs(pct) < 10 ? "around_average" : pct < 0 ? "below_average" : "above_average",
        comparable_plots: num(r.groep_n),
        land_type: r.grondsoort === "bouwgrond" ? "building_plot" : "rural_land",
        compared_within: place,
        plot_size_range_m2: [num(r.perceel_van), num(r.perceel_tot)],
        note: "Price per m² of plot against similar plots nearby. A comparison with asking prices, not a valuation.",
      };
    } catch { return undefined; }
  }

  /** Extra gegevens van een nieuwbouwproject: ligging, afstanden, betaling, makers, feiten, zeezicht en plattegronden per unit. */
  async developmentDetails(d: Row, unitIds: string[]): Promise<{ details: Row; perUnit: Map<string, Row> }> {
    const id = d.id;
    const safe = <T,>(p: Promise<T>, dflt: T) => p.catch(() => dflt);
    const empty = { rows: [] as Row[] };
    const [afst, vlieg, lig, bet, makers, feiten, zee, plans] = await Promise.all([
      safe(this.db.get("web_project_afstanden", [["select", "kind,name,km"], ["development_id", "eq." + id], ["limit", "50"]]), empty),
      safe(this.db.get("web_project_vliegvelden", [["select", "name,iata,km"], ["development_id", "eq." + id], ["order", "km.asc"], ["limit", "5"]]), empty),
      safe(this.db.get("web_project_ligging", [["select", "kust_m,strand_naam,heen_min,terug_min,stijgen_terug_m,route_m,oordeel"], ["development_id", "eq." + id], ["limit", "1"]]), empty),
      safe(this.db.get("web_project_betaling", [["select", "reservation_fee,pay_contract_pct,pay_construction_pct,pay_completion_pct"], ["id", "eq." + id], ["limit", "1"]]), empty),
      safe(this.db.get("web_project_makers", [["select", "ontwikkelaar,architect"], ["development_id", "eq." + id], ["limit", "1"]]), empty),
      safe(this.db.get("web_project_feiten", [["select", "totaal,vergunning,start_kwartaal,start_jaar,doorverkoop"], ["id", "eq." + id], ["limit", "1"]]), empty),
      unitIds.length ? safe(this.db.get("web_unit_zeezicht", [["select", "unit_id,zeezicht"], ["unit_id", `in.(${unitIds.slice(0, 120).join(",")})`]]), empty) : Promise.resolve(empty),
      safe(this.db.get("web_unit_plattegronden", [["select", "unit_id,pad_groot,eigen"], ["development_id", "eq." + id], ["limit", "500"]]), empty),
    ]);
    const details: Row = {};
    const nearby: Row = {};
    for (const x of afst.rows) nearby[x.kind] = { name: x.name ?? undefined, km: num(x.km) };
    if (Object.keys(nearby).length) details.distances_km = nearby;
    if (vlieg.rows.length) details.airports = vlieg.rows.map((x) => ({ name: x.name, iata: x.iata ?? undefined, km: num(x.km) }));
    const l = lig.rows[0];
    if (l) {
      const walk: Row = { straight_line_to_coast_m: num(l.kust_m) };
      if (l.oordeel) Object.assign(walk, {
        beach: l.strand_naam ?? undefined, walk_there_min: num(l.heen_min), walk_back_min: num(l.terug_min),
        climb_back_m: num(l.stijgen_terug_m), route_m: num(l.route_m),
        verdict: l.oordeel === "goed" ? "good" : l.oordeel === "loopbaar" ? "walkable" : "not_walkable",
      });
      for (const k of Object.keys(walk)) if (walk[k] === undefined) delete walk[k];
      details.beach_walk = walk;
    }
    const b = bet.rows[0];
    if (b && (b.reservation_fee || b.pay_contract_pct || b.pay_construction_pct || b.pay_completion_pct)) {
      details.payment_plan = { reservation_fee_eur: money(b.reservation_fee), on_contract_pct: num(b.pay_contract_pct), during_construction_pct: num(b.pay_construction_pct), on_completion_pct: num(b.pay_completion_pct) };
    }
    const m = makers.rows[0];
    if (m && (m.ontwikkelaar || (m.architect ?? []).length)) details.makers = { developer: m.ontwikkelaar ?? undefined, architects: (m.architect ?? []).length ? m.architect : undefined };
    const f = feiten.rows[0];
    if (f) {
      if (f.vergunning !== null && f.vergunning !== undefined) details.building_licence = f.vergunning === true;
      if (f.start_jaar) details.construction_start = (f.start_kwartaal ? `Q${f.start_kwartaal} ` : "") + f.start_jaar;
      if (f.doorverkoop === true) details.resale_by_owner = true;
    }
    if (d.key_ready === true) details.key_ready = true;
    const perUnit = new Map<string, Row>();
    for (const z of zee.rows) perUnit.set(z.unit_id, { ...(perUnit.get(z.unit_id) ?? {}), sea_view: z.zeezicht === "ja" ? "yes" : z.zeezicht === "gedeeltelijk" ? "partial" : undefined });
    for (const p of plans.rows) if (p.pad_groot) perUnit.set(p.unit_id, { ...(perUnit.get(p.unit_id) ?? {}), floor_plan: `${this.storage}/plattegronden-web/${p.pad_groot}`, floor_plan_is_own: p.eigen === true ? true : undefined });
    return { details, perUnit };
  }

  async compareProperties(a: Row) {
    const refs = [...new Set((Array.isArray(a.references) ? a.references : []).map(normRef))].slice(0, 6);
    if (refs.length < 2) throw new ToolError("Give at least 2 references to compare.");
    const { rows } = await this.db.get("web_woningen", [
      ["select", "id," + LIST_FIELDS],
      ["reference", `in.(${refs.map(quoteValue).join(",")})`],
    ]);
    const [hist, cmp] = await Promise.all([this.priceHistory(rows.map((r) => r.id)), this.priceComparisons(rows.map((r) => r.id))]);
    const byRef = new Map(rows.map((r) => [r.reference, r]));
    const properties = refs.filter((r) => byRef.has(r)).map((ref) => {
      const r = byRef.get(ref)!;
      const s = this.summarizeProperty(r);
      const m2 = num(r.built_m2);
      return {
        ...s,
        price_per_m2_eur: m2 && money(r.price) ? Math.round(money(r.price)! / m2) : undefined,
        price_history: hist.get(r.id) ?? [],
        price_comparison: cmp.get(r.id),
      };
    });
    const missing = refs.filter((r) => !byRef.has(r));
    return {
      kind: "comparison",
      properties,
      not_found: missing.length ? missing : undefined,
      note: "Prices in EUR. Price per m² uses the built size. Show the url of each home.",
    };
  }

  async getProperties(a: Row) {
    const refs = [...new Set((Array.isArray(a.references) ? a.references : []).map(normRef))].slice(0, MAX_LIMIT);
    if (!refs.length) throw new ToolError("Give at least 1 reference.", "invalid_argument", { field: "references" });
    const list = refs.map(quoteValue).join(",");
    const [{ rows }, { rows: devs }] = await Promise.all([
      this.db.get("web_woningen", [["select", LIST_FIELDS], ["reference", `in.(${list})`]]),
      this.db.get("web_projecten", [
        ["select", "id,reference,name,province,area,location,units_total,units_available,price_min,price_max,price_list_updated_at,completion_label,cover_url"],
        ["reference", `in.(${list})`],
      ]),
    ]);
    const byRef = new Map<string, Row>();
    for (const r of rows) byRef.set(r.reference, this.summarizeProperty(r));
    for (const d of devs) if (!byRef.has(d.reference)) byRef.set(d.reference, await this.summarizeDevelopment(d, d.cover_url));
    const results = refs.filter((r) => byRef.has(r)).map((r) => byRef.get(r)!);
    const missing = refs.filter((r) => !byRef.has(r));
    return {
      ...page(results.length, 0, results.length),
      currency: "EUR",
      retrieved_at: new Date().toISOString(),
      results,
      not_found: missing.length ? missing : undefined,
      note: missing.length ? "References under not_found are sold, withdrawn or do not exist." : "Show each result's url.",
    };
  }

  // -------------------------------------------------------------- account (ingelogd)

  /** Een referentie wordt een woning (property_id) of een nieuwbouwproject (development_id), met samenvatting. */
  private async resolveRef(reference: unknown): Promise<{ ref: string; property_id?: string; development_id?: string; summary: Row; plaats?: string }> {
    const ref = normRef(reference);
    if (!/^R\d{3,12}$/.test(ref)) throw new ToolError("Give a valid reference, e.g. R4254598.");
    const { rows } = await this.db.get("web_woningen", [["select", "id," + LIST_FIELDS], ["reference", "eq." + ref], ["limit", "1"]]);
    if (rows.length) return { ref, property_id: rows[0].id, summary: this.summarizeProperty(rows[0]), plaats: rows[0].location ?? undefined };
    const { rows: d } = await this.db.get("web_projecten", [
      ["select", "id,reference,name,province,area,location,units_total,units_available,price_min,price_max,completion_label,cover_url"],
      ["reference", "eq." + ref],
      ["limit", "1"],
    ]);
    if (d.length) return { ref, development_id: d[0].id, summary: await this.summarizeDevelopment(d[0], d[0].cover_url), plaats: d[0].location ?? undefined };
    throw new ToolError(`No active listing with reference ${ref}. It may have been sold or withdrawn.`, "not_found");
  }

  private profielTekst = "To save or request, the WeSellHomes account needs a name and email address. Ask the user to complete it at https://wesellhomes.es/mijn/#gegevens (or tell you their name so they can add it), then try again.";

  async saveHome(a: Row, ctx: Ctx) {
    const r = await this.resolveRef(a.reference);
    const col = r.property_id ? "property_id" : "development_id";
    const id = r.property_id ?? r.development_id!;
    const have = await this.db.asUser("GET", "favorites", ctx.token!, [["select", "id"], ["user_id", "eq." + ctx.userId], [col, "eq." + id], ["limit", "1"]]);
    if (have.ok && have.rows.length) return { saved: true, already_saved: true, home: r.summary };
    const row: Row = { user_id: ctx.userId, [col]: id };
    if (typeof a.note === "string" && a.note.trim()) row.note = a.note.trim().slice(0, 500);
    // bron = 'ai': zo telt de database bewaren via een assistent apart (makelaar-taak bij drie). Kent de
    // database die kolom nog niet (PGRST204), dan zonder.
    let res = await this.db.asUser("POST", "favorites", ctx.token!, [], { ...row, bron: "ai" });
    if (!res.ok && res.code === "PGRST204") res = await this.db.asUser("POST", "favorites", ctx.token!, [], row);
    if (!res.ok) {
      if (res.code === "42501") throw new ToolError(this.profielTekst, "needs_profile");
      throw new ToolError("Saving did not work right now. Please try again.", "unavailable");
    }
    return {
      saved: true,
      home: r.summary,
      note: "Saved to the user's WeSellHomes favourites. They also see it on wesellhomes.es (My account) and in the WeSellHomes app.",
    };
  }

  async removeSaved(a: Row, ctx: Ctx) {
    const r = await this.resolveRef(a.reference);
    const col = r.property_id ? "property_id" : "development_id";
    const res = await this.db.asUser("DELETE", "favorites", ctx.token!, [["user_id", "eq." + ctx.userId], [col, "eq." + (r.property_id ?? r.development_id)]]);
    if (!res.ok) throw new ToolError("Removing did not work right now. Please try again.", "unavailable");
    return { removed: true, reference: r.ref };
  }

  async mySaved(ctx: Ctx) {
    const fav = await this.db.asUser("GET", "favorites", ctx.token!, [
      ["select", "property_id,development_id,note,created_at"],
      ["user_id", "eq." + ctx.userId],
      ["saved_search_id", "is.null"],
      ["order", "created_at.desc"],
      ["limit", "60"],
    ]);
    if (!fav.ok) throw new ToolError("Could not load the saved homes right now.", "unavailable");
    const pIds = fav.rows.map((f) => f.property_id).filter(Boolean);
    const dIds = fav.rows.map((f) => f.development_id).filter(Boolean);
    const notes = new Map<string, string>();
    for (const f of fav.rows) if (f.note) notes.set(f.property_id ?? f.development_id, f.note);
    const [props, devs] = await Promise.all([
      pIds.length ? this.db.get("web_woningen", [["select", "id," + LIST_FIELDS], ["id", `in.(${pIds.map(quoteValue).join(",")})`]]) : { rows: [] as Row[] },
      dIds.length ? this.db.get("web_projecten", [["select", "id,reference,name,province,area,location,units_total,units_available,price_min,price_max,completion_label,cover_url"], ["id", `in.(${dIds.map(quoteValue).join(",")})`]]) : { rows: [] as Row[] },
    ]);
    const byId = new Map<string, Row>(props.rows.map((p) => [p.id, p]));
    const results = pIds.filter((i) => byId.has(i)).map((i) => ({ ...this.summarizeProperty(byId.get(i)!), note: notes.get(i) }));
    const developments = await Promise.all(devs.rows.map(async (d) => ({ ...(await this.summarizeDevelopment(d, d.cover_url)), note: notes.get(d.id) })));
    const gone = pIds.length - results.length;
    return {
      kind: "saved",
      total_matches: results.length,
      results,
      developments: developments.length ? developments : undefined,
      no_longer_for_sale: gone || undefined,
      note: "These are the user's saved homes on WeSellHomes. Homes that are sold or withdrawn are not listed.",
    };
  }

  /** De Resales-plaatsnamen (properties.location) die bij een plaatsnaam passen, zoals de app ze in een zoekprofiel zet. */
  private async locationNames(location: string): Promise<string[]> {
    const pat = placePattern(location);
    if (!pat) return [];
    const q = quoteValue(pat);
    const names = new Set<string>();
    for (let off = 0; off < 6000; off += 1000) {
      const { rows } = await this.db.get("web_woningen", [
        ["select", "location"],
        ["or", `(location.imatch.${q},sublocation.imatch.${q})`],
        ["order", "id.asc"],
        ["limit", "1000"],
        ["offset", String(off)],
      ]);
      for (const r of rows) if (r.location) names.add(r.location);
      if (rows.length < 1000) break;
    }
    return [...names].sort();
  }

  async saveSearch(a: Row, ctx: Ctx) {
    let locations: string[] = [];
    if (typeof a.location === "string" && a.location.trim()) {
      locations = await this.locationNames(a.location);
      if (!locations.length) throw new ToolError(`No homes found in "${a.location}". Use list_locations to find the right name.`, "not_found", { suggestions: await this.suggestLocations(String(a.location)) });
    }
    const types = ["Apartment", "House", "Plot", "Commercial"].includes(a.property_type) ? [a.property_type] : [];
    const pos = (v: unknown) => { const n = num(v); return n && n > 0 ? Math.round(n) : null; };
    // Gelijk aan Criteria in de app (criteria-kern.ts) en naarCriteria() op de website.
    const criteria = {
      locations,
      types,
      priceMin: pos(a.min_price),
      priceMax: pos(a.max_price),
      bedroomsMin: pos(a.min_bedrooms),
      bathroomsMin: pos(a.min_bathrooms),
      pool: a.pool === true,
      bronnen: a.new_build === true ? ["nieuwbouw"] : ["bestaand"],
      opleverJaren: [],
      sleutelklaar: false,
    };
    const eur = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : `${Math.round(n / 1000)}k`);
    const name = (typeof a.name === "string" && a.name.trim() ? a.name.trim() : [
      types[0] ?? "Home",
      a.location ? `in ${String(a.location).trim()}` : "",
      criteria.priceMax ? `up to €${eur(criteria.priceMax)}` : "",
    ].filter(Boolean).join(" ")).slice(0, 80);
    const res = await this.db.asUser("POST", "saved_searches", ctx.token!, [], { user_id: ctx.userId, name, criteria, notify: true });
    if (!res.ok) {
      if (res.code === "42501") throw new ToolError(this.profielTekst, "needs_profile");
      throw new ToolError("Saving the search did not work right now. Please try again.", "unavailable");
    }
    return {
      saved: true,
      name,
      criteria,
      note: "Saved. WeSellHomes emails the user when new matching homes come on the market. They can change or stop it on wesellhomes.es (My account) or in the app.",
    };
  }

  async mySearches(ctx: Ctx) {
    const res = await this.db.asUser("GET", "saved_searches", ctx.token!, [
      ["select", "name,criteria,created_at"],
      ["user_id", "eq." + ctx.userId],
      ["order", "created_at.desc"],
      ["limit", "30"],
    ]);
    if (!res.ok) throw new ToolError("Could not load the saved searches right now.", "unavailable");
    return { searches: res.rows };
  }

  async requestViewing(a: Row, ctx: Ctx) {
    if (a.user_confirmed !== true)
      throw new ToolError("Nothing was sent. Only send a request when the user explicitly asked for it: confirm with the user, then call request_viewing again with user_confirmed: true.", "needs_confirmation");
    const r = await this.resolveRef(a.reference);
    const kind = a.type === "info" ? "info" : "viewing";
    // Geen dubbele aanvragen (een agent die het opnieuw probeert) en hooguit 5 per dag per klant.
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const recent = await this.db.asUser("GET", "leads", ctx.token!, [
      ["select", "property_id,development_id"],
      ["user_id", "eq." + ctx.userId],
      ["created_at", "gte." + since],
      ["limit", "50"],
    ]).catch(() => null);
    if (recent?.ok) {
      if (recent.rows.some((x) => (r.property_id && x.property_id === r.property_id) || (r.development_id && x.development_id === r.development_id)))
        return { sent: true, already_sent: true, type: kind, home: r.summary, note: "This request was already sent in the last 24 hours. WeSellHomes will contact the user; nothing new was sent." };
      if (recent.rows.length >= 5)
        throw new ToolError("The user already sent 5 requests in the last 24 hours. Ask them to wait for the agent's reply, or to call or WhatsApp WeSellHomes via wesellhomes.es.", "rate_limited");
    }
    const prof = await this.db.asUser("GET", "profiles", ctx.token!, [["select", "full_name,phone,email,locale"], ["id", "eq." + ctx.userId], ["limit", "1"]]);
    const p = prof.rows[0] ?? {};
    const email = (p.email || ctx.email || "").trim();
    const name = (p.full_name || "").trim();
    if (name.length < 2 || !email) throw new ToolError(this.profielTekst, "needs_profile");
    const given = typeof a.phone === "string" && a.phone.replace(/\D/g, "").length >= 6 ? a.phone.trim().slice(0, 40) : null;
    const phone = given ?? (p.phone || null);
    // Een aanvraag vraagt een telefoonnummer in het profiel (profiel_compleet_voor_aanvraag in de database).
    if (!phone || String(phone).replace(/\D/g, "").length < 6) {
      throw new ToolError("To send a request, WeSellHomes needs the user's phone number. Ask the user for it (with country code), then call request_viewing again with phone.", "needs_profile");
    }
    if (given && given !== p.phone) {
      await this.db.asUser("PATCH", "profiles", ctx.token!, [["id", "eq." + ctx.userId]], { phone: given });
    }
    const lang = ["nl", "en", "es", "de"].includes(a.language) ? a.language : (["nl", "en", "es", "de"].includes(p.locale) ? p.locale : "en");
    // Eerste regel = onderwerp voor kantoor (altijd Nederlands, zoals web-aanvraag).
    const soort = kind === "viewing" ? "Bezichtiging" : "Vraag";
    const wat = r.property_id ? `woning ${r.ref}` : `nieuwbouw ${r.ref}`;
    const regels = [`${soort}: ${wat}${r.plaats ? " in " + r.plaats : ""}`, `Via een AI-assistent (${ctx.client ?? "onbekend"}), WeSellHomes-connector.`];
    if (typeof a.preferred_date === "string" && a.preferred_date.trim()) regels.push(`Voorkeur datum: ${a.preferred_date.trim().slice(0, 120)}`);
    if (typeof a.message === "string" && a.message.trim()) regels.push("", a.message.trim().slice(0, 2000));
    const fav = await this.db.asUser("GET", "favorites", ctx.token!, [["select", "id"], ["user_id", "eq." + ctx.userId], ["limit", "100"]]).catch(() => null);
    const row: Row = {
      user_id: ctx.userId,
      kind,
      full_name: name.slice(0, 120),
      email,
      phone,
      message: regels.join("\n"),
      taal: lang,
      utm_source: ctx.client ?? "ai-assistant",
      utm_medium: "mcp",
      utm_campaign: "woningzoeker",
      favorites_at_request: fav?.ok ? Math.min(fav.rows.length, 30000) : null,
    };
    if (r.property_id) row.property_id = r.property_id;
    else row.development_id = r.development_id;
    // Nooit .select() terug na een lead-insert (app-repo CLAUDE.md): return=minimal.
    const res = await this.db.asUser("POST", "leads", ctx.token!, [], row);
    if (!res.ok) {
      if (res.code === "42501") throw new ToolError(this.profielTekst, "needs_profile");
      throw new ToolError("The request could not be sent right now. Please try again, or use the form on the listing page.", "unavailable");
    }
    return {
      sent: true,
      type: kind,
      home: r.summary,
      note: "Request sent to WeSellHomes. The user receives a confirmation email, and an agent contacts them, usually within one working day. They can follow it on wesellhomes.es (My account).",
    };
  }

  async buyingCosts(a: Row) {
    let price = num(a.price);
    let province = typeof a.province === "string" ? a.province : undefined;
    let newBuild = typeof a.new_build === "boolean" ? a.new_build : undefined;
    let reference: string | undefined, url: string | undefined, title: string | undefined;
    if (typeof a.reference === "string" && a.reference.trim()) {
      reference = normRef(a.reference);
      const { rows } = await this.db.get("web_woningen", [
        ["select", "reference,name,property_type,location,province,price,is_new_development"],
        ["reference", "eq." + reference],
        ["limit", "1"],
      ]);
      if (rows.length) {
        const r = rows[0];
        price ??= money(r.price);
        province ??= r.province ?? undefined;
        newBuild ??= !!r.is_new_development;
        url = this.propertyUrl(r.reference);
        title = this.summarizeProperty(r).title;
      } else {
        const { rows: d } = await this.db.get("web_projecten", [
          ["select", "reference,name,location,province,price_min"],
          ["reference", "eq." + reference],
          ["limit", "1"],
        ]).catch(() => ({ rows: [] as Row[] }));
        if (!d.length) throw new ToolError(`No active listing with reference ${reference}.`, "not_found");
        price ??= money(d[0].price_min);
        province ??= d[0].province ?? undefined;
        newBuild ??= true;
        title = d[0].name ?? undefined;
        url = await this.developmentUrl(reference);
      }
    }
    if (!price || price <= 0) throw new ToolError("Give a reference or a price in EUR.");
    if (!province) throw new ToolError("Give the province (Málaga, Cádiz, Alicante, Murcia, Almería or Granada).");
    newBuild ??= false;
    const rows = await this.db.rpc("aankoopkosten", { p_prijs: price, p_provincie: province, p_nieuwbouw: newBuild });
    if (!rows.length) throw new ToolError(`No cost rates known for ${province}.`, "not_found");
    const NAMES: Record<string, string> = {
      itp: "Transfer tax (ITP)", iva: "VAT (IVA)", ajd: "Stamp duty (AJD)",
      notary: "Notary", registry: "Land registry", lawyer: "Lawyer (incl. 21% VAT)",
    };
    const items = rows.map((r) => ({
      key: String(r.item),
      item: NAMES[String(r.item)] ?? String(r.item),
      type: r.kind === "tax" ? "tax" : "estimate",
      rate_pct: r.rate != null ? Math.round(Number(r.rate) * 100000) / 1000 : undefined,
      amount_eur: Math.round(Number(r.amount) || 0),
      verified: !!r.verified,
      note: r.note ?? undefined,
    }));
    const taxes = items.filter((i) => i.type === "tax").reduce((t, i) => t + i.amount_eur, 0);
    const fees = items.filter((i) => i.type !== "tax").reduce((t, i) => t + i.amount_eur, 0);
    const total = taxes + fees;
    return {
      kind: "buying_costs",
      reference, title, url,
      price_eur: Math.round(price),
      province,
      new_build: newBuild,
      items,
      taxes_eur: taxes,
      fees_eur: fees,
      total_costs_eur: total,
      total_costs_pct: Math.round((total / price) * 1000) / 10,
      total_with_price_eur: Math.round(price) + total,
      note:
        "Indicative estimate. Taxes use the regional rates WeSellHomes keeps up to date; notary, registry and lawyer are typical amounts. Mortgage costs are not included. A WeSellHomes advisor can give an exact calculation" +
        (url ? " via the listing page." : " at https://wesellhomes.es."),
    };
  }

  async searchDevelopments(a: Row) {
    checkFilters(a);
    if (a.sort !== undefined && !["price_asc", "price_desc", "most_available", "fastest_selling"].includes(a.sort))
      throw new ToolError("sort must be one of: price_asc, price_desc, most_available, fastest_selling.", "invalid_argument", { field: "sort" });
    const limit = clampInt(a.limit, 10, 1, MAX_LIMIT);
    const offset = clampInt(a.offset, 0, 0, 5000);
    const minBed = num(a.min_bedrooms);
    const select =
      "id,reference,name,province,area,location,units_total,units_available,price_min,price_max,price_list_updated_at,completion_label,cover_url";
    const params: [string, string][] = [["select", select]];
    if (typeof a.location === "string" && a.location.trim()) {
      const pat = placePattern(a.location);
      if (pat) params.push(["or", `(location.imatch.${quoteValue(pat)},name.imatch.${quoteValue(pat)})`]);
    }
    if (typeof a.area === "string" && a.area.trim()) {
      const pat = placePattern(a.area);
      if (pat) params.push(["area", "imatch." + pat]);
    }
    if (typeof a.province === "string" && a.province.trim()) {
      const pat = placePattern(a.province);
      if (pat) params.push(["province", "imatch." + pat]);
    }
    const minP = num(a.min_price), maxP = num(a.max_price);
    // Overlap van prijsrange: het project heeft iets binnen [min,max].
    if (minP !== undefined) params.push(["price_max", "gte." + minP]);
    if (maxP !== undefined) params.push(["price_min", "lte." + maxP]);
    params.push(["units_available", "gt.0"]);
    // Filters die in andere views staan (vrije units, looproute, zeezicht) en de sortering op verkoopsnelheid gaan
    // via een lijst kandidaten: eerst alle projecten die aan de gewone filters voldoen, dan de doorsnede.
    const sets: Set<string>[] = [];
    if (minBed !== undefined) sets.push(await this.devIdsWithAvailableUnits(["bedrooms", "gte." + Math.floor(minBed)]));
    if (a.walk_to_beach === true) sets.push(await this.devIdsWalkToBeach());
    if (a.sea_view === true) sets.push(await this.devIdsSeaView());
    const fastest = a.sort === "fastest_selling";
    if (sets.length || fastest) {
      const order0 =
        a.sort === "price_desc" ? "price_min.desc.nullslast" : a.sort === "most_available" ? "units_available.desc" : "price_min.asc.nullslast";
      const { rows: cand } = await this.db.get("web_projecten", [
        ["select", "id,units_available"],
        ...params.filter(([k]) => k !== "select"),
        ["order", order0 + ",reference.asc"],
        ["limit", "2000"],
      ]);
      let match = cand.filter((r) => sets.every((st) => st.has(r.id))).map((r) => r.id as string);
      let sales = new Map<string, number>();
      if (fastest) {
        sales = await this.salesLast28(match);
        const avail = new Map(cand.map((r) => [r.id as string, Number(r.units_available) || 0]));
        match = [...match].sort((x, y) => (sales.get(y) ?? -1) - (sales.get(x) ?? -1) || (avail.get(y)! - avail.get(x)!));
      }
      const pg = match.slice(offset, offset + limit);
      if (!pg.length)
        return { ...page(match.length, offset, 0), currency: "EUR", retrieved_at: new Date().toISOString(), results: [], note: "No new-build projects match all these filters here. Try fewer filters or another location." };
      const { rows: det } = await this.db.get("web_projecten", [["select", select], ["id", `in.(${pg.join(",")})`]]);
      const byId = new Map(det.map((r) => [r.id, r]));
      const results = await Promise.all(pg.map((i) => byId.get(i)).filter((d): d is Row => !!d).map(async (d) => {
        const o = await this.summarizeDevelopment(d, d.cover_url);
        if (fastest && sales.has(d.id)) o.sold_last_28_days = sales.get(d.id);
        return o;
      }));
      return {
        ...page(match.length, offset, results.length),
        currency: "EUR",
        retrieved_at: new Date().toISOString(),
        results,
        note: (fastest ? "sold_last_28_days is net: units that left the market minus units that came back. " : "") +
          "Show each project's url: the project page on wesellhomes.es has the full price list, floor plans and a contact form.",
      };
    }
    const order =
      a.sort === "price_desc" ? "price_min.desc.nullslast" : a.sort === "most_available" ? "units_available.desc" : "price_min.asc.nullslast";
    params.push(["order", order + ",reference.asc"], ["limit", String(limit)], ["offset", String(offset)]);

    const { rows, total } = await this.db.get("web_projecten", params, true);
    const results = await Promise.all(rows.map((d) => this.summarizeDevelopment(d, d.cover_url)));
    return {
      ...page(total, offset, results.length),
      currency: "EUR",
      retrieved_at: new Date().toISOString(),
      results,
      location_suggestions: results.length || offset || !a.location ? undefined : await this.suggestLocations(String(a.location)).then((l) => (l.length ? l : undefined), () => undefined),
      note:
        results.length === 0
          ? "No matching new-build projects. Try a wider price range or another location (see location_suggestions if present)."
          : "Show each project's url: the project page on wesellhomes.es has the full price list, floor plans and a contact form.",
    };
  }

  private async summarizeDevelopment(d: Row, foto?: string) {
    const out: Row = {
      kind: "development",
      reference: d.reference,
      title: d.name || `New development in ${d.location ?? "Spain"}`,
      location: [d.location, d.area, d.province].filter(Boolean).join(", "),
      price_from_eur: money(d.price_min),
      price_to_eur: money(d.price_max),
      units_available: d.units_available,
      units_total: d.units_total,
      completion: d.completion_label ?? undefined,
      price_list_updated: d.price_list_updated_at ? String(d.price_list_updated_at).slice(0, 10) : undefined,
      photo: foto,
      url: await this.developmentUrl(d.reference),
    };
    for (const k of Object.keys(out)) if (out[k] === undefined || out[k] === null) delete out[k];
    return out;
  }

  async getDevelopment(a: Row) {
    const ref = normRef(a.reference);
    const { rows } = await this.db.get("web_projecten", [
      ["select", "id,reference,name,province,area,location,units_total,units_available,price_min,price_max,price_list_updated_at,completion_label,cover_url,fotos,key_ready"],
      ["reference", "eq." + ref],
      ["limit", "1"],
    ]);
    if (!rows.length) throw new ToolError(`No active new-build project with reference ${ref}.`, "not_found");
    const d = rows[0];
    const { rows: units } = await this.db.get("web_project_units", [
      ["select", "id,block_name,unit_name,floor_name,property_type,sub_type,bedrooms,bathrooms,internal_m2,terrace_m2,garden_m2,price"],
      ["development_id", "eq." + d.id],
      ["is_available", "eq.true"],
      ["order", "price.asc.nullslast"],
      ["limit", "60"],
    ]);
    const photos: string[] = Array.isArray(d.fotos) ? d.fotos.slice(0, 8) : d.cover_url ? [d.cover_url] : [];
    const [availability, extra] = await Promise.all([this.developmentAvailability(d.id), this.developmentDetails(d, units.map((u) => u.id))]);
    return {
      ...(await this.summarizeDevelopment(d, photos[0])),
      photos,
      availability,
      ...extra.details,
      available_units: units.map((u) => {
        const o: Row = {
          unit: [u.block_name, u.unit_name].filter(Boolean).join(" ") || undefined,
          floor: u.floor_name ?? undefined,
          type: u.sub_type || u.property_type || undefined,
          bedrooms: u.bedrooms ?? undefined,
          bathrooms: u.bathrooms ?? undefined,
          internal_m2: num(u.internal_m2),
          terrace_m2: num(u.terrace_m2) || undefined,
          garden_m2: num(u.garden_m2) || undefined,
          price_eur: money(u.price),
          ...(extra.perUnit.get(u.id) ?? {}),
        };
        for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
        return o;
      }),
      how_to_contact: "Request the full price list, floor plans or a viewing via the url (wesellhomes.es).",
    };
  }

  async listLocations(a: Row) {
    // Geen aggregaten via PostgREST zonder extra rechten: haal compacte kolommen op en tel hier.
    const params: [string, string][] = [
      ["select", "province,location"],
    ];
    if (typeof a.province === "string" && a.province.trim()) {
      const pat = placePattern(a.province);
      if (pat) params.push(["province", "imatch." + pat]);
    }
    const counts = new Map<string, number>();
    const pageSize = 1000;
    for (let off = 0; off < 20000; off += pageSize) {
      const { rows } = await this.db.get("web_woningen", [...params, ["order", "id.asc"], ["limit", String(pageSize)], ["offset", String(off)]]);
      for (const r of rows) {
        const key = `${r.province ?? "?"}|${r.location ?? "?"}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      if (rows.length < pageSize) break;
    }
    const byProvince: Record<string, { location: string; listings: number }[]> = {};
    for (const [key, n] of counts) {
      const [prov, location] = key.split("|");
      (byProvince[prov] ??= []).push({ location, listings: n });
    }
    for (const k of Object.keys(byProvince)) byProvince[k].sort((x, y) => y.listings - x.listings);
    return { provinces: byProvince };
  }

  // Heel eenvoudige vrije-tekst-parser voor de ChatGPT 'search'-tool.
  parseQuery(q: string): Row {
    const s = q.toLowerCase();
    const a: Row = { limit: 15 };
    const mult = (m: string | undefined) => (m && /^(m|mil|million|miljoen|mio)/.test(m) ? 1_000_000 : m && /^(k|thousand|duizend|mil euros)/.test(m) ? 1000 : 1);
    const parseAmount = (n: string, unit?: string) => {
      const v = parseFloat(n.replace(/[.,](?=\d{3}\b)/g, "").replace(",", "."));
      return v * mult(unit);
    };
    const under = s.match(/(?:under|below|max(?:imum)?|tot|onder|hasta|bis|up to|<)\s*€?\s*([\d.,]+)\s*(m\w*|k|thousand|duizend)?/);
    if (under) a.max_price = parseAmount(under[1], under[2]);
    const over = s.match(/(?:over|above|from|vanaf|min(?:imum)?|desde|ab|>)\s*€?\s*([\d.,]+)\s*(m\w*|k|thousand|duizend)?/);
    if (over) a.min_price = parseAmount(over[1], over[2]);
    const bed = s.match(/(\d+)\s*(?:\+\s*)?(?:bed|bd|br|slaapkamer|slpk|dormitor|habitaci|schlafzimmer|chambre)/);
    if (bed) a.min_bedrooms = parseInt(bed[1], 10);
    if (/villa|house|huis|casa|townhouse|woonhuis|haus|maison/.test(s)) a.property_type = "House";
    else if (/apartment|appartement|apartamento|flat|penthouse|wohnung/.test(s)) a.property_type = "Apartment";
    else if (/\bplot|kavel|grond|terreno|parcela|land\b/.test(s)) a.property_type = "Plot";
    if (/penthouse/.test(s)) a.subtype = "Penthouse";
    if (/new ?build|nieuwbouw|obra nueva|neubau|off.plan/.test(s)) a.new_build = true;
    if (/pool|zwembad|piscina|schwimmbad/.test(s)) a.pool = true;
    const feats: string[] = [];
    if (/sea ?view|zeezicht|vistas al mar|meerblick|vue mer/.test(s)) feats.push("Views: Sea");
    if (/golf/.test(s)) feats.push("Setting: Close To Golf");
    if (/beachfront|eerste lijn|first line|primera l[ií]nea/.test(s)) feats.push("Setting: Beachfront");
    if (feats.length) a.features = feats;
    const regions: [RegExp, string][] = [
      [/costa blanca|alicante/, "Alicante"],
      [/costa c[aá]lida|murcia/, "Murcia"],
      [/almer[ií]a/, "Almería"],
      [/costa tropical|granada/, "Granada"],
      [/c[aá]diz|sotogrande/, "Cádiz"],
      [/costa del sol|m[aá]laga/, "Málaga"],
    ];
    for (const [re, prov] of regions) if (re.test(s)) { a.province = prov; break; }
    return a;
  }

  async search(a: Row) {
    const query = String(a.query ?? "").slice(0, 300);
    const args = this.parseQuery(query);
    // Locatie: probeer bekende plaatsnamen uit de vraag te halen.
    const loc = await this.guessLocation(query);
    if (loc) args.location = loc;
    const res = await this.searchProperties(args);
    return {
      results: res.results.map((r: Row) => ({
        id: "property:" + r.reference,
        title: `${r.title} – €${(r.price_eur ?? 0).toLocaleString("en")}${r.bedrooms != null ? `, ${r.bedrooms} bed` : ""}`,
        url: r.url,
      })),
    };
  }

  private locationCache: { at: number; names: string[] } | null = null;
  private async locationList(): Promise<string[]> {
    if (!this.locationCache || Date.now() - this.locationCache.at > 6 * 3600_000) {
      const { provinces } = await this.listLocations({});
      const names = new Set<string>();
      for (const locs of Object.values(provinces)) for (const l of locs) names.add(l.location);
      this.locationCache = { at: Date.now(), names: [...names].filter((n) => n && n !== "?") };
    }
    return this.locationCache.names;
  }

  /** Hooguit drie bestaande plaatsnamen die op een (verkeerd gespelde) plaatsnaam lijken. */
  async suggestLocations(q: string): Promise<string[]> {
    const strip = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
    const sq = strip(q);
    if (sq.length < 2) return [];
    const dist = (a: string, b: string) => {
      const d = Array.from({ length: b.length + 1 }, (_, i) => i);
      for (let i = 1; i <= a.length; i++) {
        let prev = d[0];
        d[0] = i;
        for (let j = 1; j <= b.length; j++) {
          const t = d[j];
          d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
          prev = t;
        }
      }
      return d[b.length];
    };
    const known = await this.locationList();
    if (known.some((n) => strip(n) === sq)) return []; // goed gespeld: er is hier alleen niets dat past
    const scored = known.map((n) => {
      const sn = strip(n);
      const score = sn.startsWith(sq) || sq.startsWith(sn) ? 0 : sn.includes(sq) ? 1 : dist(sq, sn.slice(0, Math.max(sq.length, 3)) ) + 1;
      return { n, score };
    }).filter((x) => x.score <= Math.max(2, Math.floor(sq.length / 3)));
    scored.sort((x, y) => x.score - y.score || x.n.length - y.n.length);
    return [...new Set(scored.map((x) => x.n))].slice(0, 3);
  }

  private async guessLocation(q: string): Promise<string | undefined> {
    const strip = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    await this.locationList();
    const sq = strip(q);
    // Langste naam die in de vraag staat wint ('Benalmadena Costa' boven 'Benalmadena').
    const hits = this.locationCache!.names.filter((n) => {
      const sn = strip(n);
      return sn.length >= 3 && new RegExp(`(^|[^a-z])${sn.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`).test(sq);
    });
    hits.sort((x, y) => y.length - x.length);
    return hits[0];
  }

  async fetchDoc(a: Row) {
    const id = String(a.id ?? "");
    const [kind, ref] = id.includes(":") ? id.split(":", 2) : ["property", id];
    const doc = kind === "development" ? await this.getDevelopment({ reference: ref }) : await this.getProperty({ reference: ref });
    const { url, title, description, ...meta } = doc as Row;
    return {
      id,
      title,
      text: (description ? description + "\n\n" : "") + JSON.stringify(meta, null, 1),
      url,
      metadata: { source: "wesellhomes.es" },
    };
  }

  async callTool(name: string, args: Row, ctx: Ctx = {}): Promise<Row> {
    if (NEEDS_LOGIN.has(name)) {
      if (!ctx.token || !ctx.userId) throw new AuthError();
      switch (name) {
        case "save_home": return this.saveHome(args, ctx);
        case "remove_saved_home": return this.removeSaved(args, ctx);
        case "my_saved_homes": return this.mySaved(ctx);
        case "save_search": return this.saveSearch(args, ctx);
        case "my_saved_searches": return this.mySearches(ctx);
        case "request_viewing": return this.requestViewing(args, ctx);
      }
    }
    if (name === "compare_properties" && ctx.token) {
      // Vergelijken door een ingelogde klant is een koopsignaal: de database maakt er een taak van voor de
      // makelaar (functie wsh_ai_vergelijking, als die er is). Mislukt dat, dan gewoon vergelijken.
      const refs = (Array.isArray(args.references) ? args.references : []).map(normRef).slice(0, 6);
      this.db.asUser("POST", "rpc/wsh_ai_vergelijking", ctx.token, [], { p_refs: refs }).catch(() => {});
    }
    switch (name) {
      case "search_properties": return this.searchProperties(args);
      case "get_property": return this.getProperty(args);
      case "search_new_developments": return this.searchDevelopments(args);
      case "get_development": return this.getDevelopment(args);
      case "list_locations": return this.listLocations(args);
      case "compare_properties": return this.compareProperties(args);
      case "get_properties": return this.getProperties(args);
      case "estimate_buying_costs": return this.buyingCosts(args);
      case "search_opportunities": return this.searchOpportunities(args);
      case "get_market_figures": return this.marketFigures(args);
      case "estimate_modular_build": return this.modularBuild(args);
      case "search": return this.search(args);
      case "fetch": return this.fetchDoc(args);
      default: throw new ToolError(`Unknown tool: ${name}`);
    }
  }

  // -------------------------------------------------------------- JSON-RPC

  wwwAuthenticate(description?: string): string {
    return `Bearer resource_metadata="${this.resource}/.well-known/oauth-protected-resource"` +
      (description ? `, error="insufficient_scope", error_description="${description}"` : "");
  }

  protectedResourceMetadata(): Row {
    return {
      resource: this.resource,
      authorization_servers: [this.authServer],
      scopes_supported: ["openid", "email", "profile"],
      bearer_methods_supported: ["header"],
      resource_name: "WeSellHomes",
      resource_documentation: this.site,
    };
  }

  async handleMessage(msg: Row, ctx: Ctx = {}): Promise<Row | null> {
    const id = msg?.id;
    const isRequest = id !== undefined && id !== null;
    if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      return isRequest ? rpcError(id, -32600, "Invalid Request") : null;
    }
    if (!isRequest) return null; // notificaties (bijv. notifications/initialized)
    try {
      switch (msg.method) {
        case "initialize": {
          const asked = msg.params?.protocolVersion;
          return rpcResult(id, {
            protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
            capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
            serverInfo: {
              name: SERVER_NAME,
              title: "WeSellHomes – Homes for sale in Spain",
              version: SERVER_VERSION,
              websiteUrl: this.site,
            },
            instructions: INSTRUCTIONS,
          });
        }
        case "ping":
          return rpcResult(id, {});
        case "tools/list":
          return rpcResult(id, { tools: this.tools });
        case "tools/call": {
          const name = msg.params?.name;
          const args = msg.params?.arguments ?? {};
          if (typeof name !== "string" || typeof args !== "object") return rpcError(id, -32602, "Invalid params");
          if (!this.tools.some((t) => t.name === name)) return rpcError(id, -32602, `Unknown tool: ${name}`);
          try {
            const data = withSource(await this.callTool(name, args, ctx), ctx.client);
            return rpcResult(id, {
              content: [{ type: "text", text: JSON.stringify(data) }],
              structuredContent: data,
            });
          } catch (e) {
            if (e instanceof AuthError) {
              // ChatGPT start hierop het inloggen; Claude toont de tekst.
              return rpcResult(id, {
                content: [{ type: "text", text: "[needs_login] The user needs to sign in with their WeSellHomes account first. Ask them to connect / sign in to the WeSellHomes connector (it opens wesellhomes.es), then try again. In Claude, use the connector address ending in /account." }],
                isError: true,
                _meta: { "mcp/www_authenticate": [this.wwwAuthenticate("Sign in to WeSellHomes to save homes and send requests")] },
              });
            }
            const message = e instanceof ToolError ? `[${e.code}] ${e.message}` : "[unavailable] Something went wrong while searching. Please try again.";
            if (!(e instanceof ToolError)) console.error("tool error", name, e);
            const out: Row = { content: [{ type: "text", text: message }], isError: true };
            if (e instanceof ToolError && e.details) out._meta = { "wesellhomes/error": { code: e.code, ...e.details } };
            return rpcResult(id, out);
          }
        }
        case "resources/list":
          return rpcResult(id, {
            resources: [{ uri: WIDGET_URI, name: "wesellhomes-results", title: "WeSellHomes results", mimeType: WIDGET_MIME }],
          });
        case "resources/templates/list":
          return rpcResult(id, { resourceTemplates: [] });
        case "resources/read": {
          if (msg.params?.uri !== WIDGET_URI) return rpcError(id, -32002, "Resource not found");
          return rpcResult(id, {
            contents: [{
              uri: WIDGET_URI,
              mimeType: WIDGET_MIME,
              text: WIDGET_HTML,
              _meta: {
                ui: { csp: WIDGET_CSP, prefersBorder: false },
                "openai/widgetCSP": { connect_domains: WIDGET_CSP.connectDomains, resource_domains: WIDGET_CSP.resourceDomains },
                "openai/widgetPrefersBorder": false,
                "openai/widgetDescription": "Cards with homes for sale in Spain from WeSellHomes, with photo, price, key facts and links.",
              },
            }],
          });
        }
        case "prompts/list":
          return rpcResult(id, { prompts: [] });
        default:
          return rpcError(id, -32601, `Method not found: ${msg.method}`);
      }
    } catch (e) {
      console.error("rpc error", e);
      return rpcError(id, -32603, "Internal error");
    }
  }
}

/** Welke assistent belt er, uit de User-Agent of clientInfo. Gaat mee als utm_source, zodat we zien welke bot bezoekers brengt. */
export function clientSource(ua: string): string | undefined {
  const s = ua.toLowerCase();
  const known: [RegExp, string][] = [
    [/openai|chatgpt/, "chatgpt"],
    [/claude|anthropic/, "claude"],
    [/gemini|google/, "gemini"],
    [/copilot|microsoft|msft/, "copilot"],
    [/perplexity/, "perplexity"],
    [/mistral|le ?chat/, "mistral"],
    [/cursor/, "cursor"],
    [/n8n/, "n8n"],
    [/langchain|langgraph/, "langchain"],
  ];
  for (const [re, name] of known) if (re.test(s)) return name;
  return undefined;
}

/** Zet de naam van de assistent in de UTM-links van een antwoord. */
function withSource<T>(data: T, client?: string): T {
  if (!client || client === "ai-assistant") return data;
  return JSON.parse(JSON.stringify(data).replaceAll("utm_source=ai-assistant", "utm_source=" + client));
}

function rpcResult(id: unknown, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}
function rpcError(id: unknown, code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

// ---------------------------------------------------------------- HTTP

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, accept, authorization, mcp-protocol-version, mcp-session-id, last-event-id",
  "Access-Control-Expose-Headers": "mcp-session-id, retry-after, ratelimit-limit, ratelimit-remaining, ratelimit-reset",
};

// Eenvoudige rem per IP (per instantie): 60 verzoeken per minuut. Geeft terug hoeveel seconden een
// client moet wachten (0 = mag door), zodat agents netjes Retry-After krijgen.
const RATE = 60;
const hits = new Map<string, { n: number; t: number }>();
function rateLimit(ip: string): { wait: number; remaining: number; reset: number } {
  const now = Date.now();
  let h = hits.get(ip);
  if (!h || now - h.t > 60_000) {
    h = { n: 0, t: now };
    hits.set(ip, h);
    if (hits.size > 5000) hits.clear();
  }
  h.n++;
  const reset = Math.max(1, Math.ceil((h.t + 60_000 - now) / 1000));
  return { wait: h.n > RATE ? reset : 0, remaining: Math.max(0, RATE - h.n), reset };
}
function rateHeaders(r: { remaining: number; reset: number }): Record<string, string> {
  return { "RateLimit-Limit": String(RATE), "RateLimit-Remaining": String(r.remaining), "RateLimit-Reset": String(r.reset) };
}

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", ...extra } });
}

// Tokens kort onthouden (per instantie), zodat niet elk verzoek Supabase Auth hoeft te vragen.
const tokenCache = new Map<string, { id: string; email?: string; t: number }>();

// ---------------------------------------------------------------- REST + OpenAPI
// Een gewone API naast MCP, voor bots die geen MCP spreken (Custom GPT Actions, agent-bouwers, scripts).
// Alleen de openbare leestools, met dezelfde code en dezelfde limieten. Geen inloggen.

const REST_ROUTES: { path: string; tool: string; param?: string }[] = [
  { path: "/properties", tool: "search_properties" },
  { path: "/properties/lookup", tool: "get_properties" },
  { path: "/properties/{reference}", tool: "get_property", param: "reference" },
  { path: "/developments", tool: "search_new_developments" },
  { path: "/developments/{reference}", tool: "get_development", param: "reference" },
  { path: "/compare", tool: "compare_properties" },
  { path: "/buying-costs", tool: "estimate_buying_costs" },
  { path: "/locations", tool: "list_locations" },
  { path: "/opportunities", tool: "search_opportunities" },
  { path: "/market", tool: "get_market_figures" },
  { path: "/modular-build", tool: "estimate_modular_build" },
  { path: "/search", tool: "search" },
];

const STATUS: Record<string, number> = { invalid_argument: 400, needs_confirmation: 400, needs_profile: 400, not_found: 404, rate_limited: 429, unavailable: 503 };

function matchRoute(sub: string): { tool: string; args: Row } | null {
  const parts = sub.replace(/^\/+|\/+$/g, "").split("/");
  for (const r of REST_ROUTES) {
    const rp = r.path.slice(1).split("/");
    if (rp.length !== parts.length) continue;
    const args: Row = {};
    let ok = true;
    for (let i = 0; i < rp.length; i++) {
      if (rp[i].startsWith("{")) args[r.param!] = decodeURIComponent(parts[i]);
      else if (rp[i] !== parts[i]) { ok = false; break; }
    }
    if (ok) return { tool: r.tool, args };
  }
  return null;
}

/** Querystring naar tool-argumenten, met de typen uit het invoerschema. Onbekende parameters geven een fout. */
function queryArgs(tool: string, q: URLSearchParams, base: Row): Row {
  const t = TOOLS.find((x) => x.name === tool)!;
  const props = (t.inputSchema as Row).properties ?? {};
  const args: Row = { ...base };
  for (const key of new Set(q.keys())) {
    if (key === "client") continue;
    const name = tool === "search" && key === "q" ? "query" : key;
    const def = props[name];
    if (!def) throw new ToolError(`Unknown parameter '${key}'. Allowed: ${Object.keys(props).join(", ")}.`, "invalid_argument", { field: key });
    const vals = q.getAll(key);
    const raw = vals[vals.length - 1];
    if (def.type === "array") args[name] = vals.flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean);
    else if (def.type === "number" || def.type === "integer") {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new ToolError(`${key} must be a number.`, "invalid_argument", { field: key });
      args[name] = n;
    } else if (def.type === "boolean") {
      if (!["true", "false", "1", "0"].includes(raw)) throw new ToolError(`${key} must be true or false.`, "invalid_argument", { field: key });
      args[name] = raw === "true" || raw === "1";
    } else args[name] = raw;
  }
  for (const req of ((t.inputSchema as Row).required ?? []) as string[])
    if (args[req] === undefined) throw new ToolError(`Missing parameter '${tool === "search" && req === "query" ? "q" : req}'.`, "invalid_argument", { field: req });
  return args;
}

function openApi(server: Server): Row {
  const errorSchema = {
    type: "object",
    properties: {
      error: {
        type: "object",
        properties: {
          code: { type: "string", enum: ["invalid_argument", "not_found", "rate_limited", "unavailable"] },
          message: { type: "string" },
          field: { type: "string" },
          allowed: { type: "array", items: { type: "string" } },
          suggestions: { type: "array", items: { type: "string" } },
        },
        required: ["code", "message"],
      },
    },
    required: ["error"],
  };
  const paths: Row = {};
  for (const r of REST_ROUTES) {
    const t = TOOLS.find((x) => x.name === r.tool)!;
    const props = (t.inputSchema as Row).properties ?? {};
    const required = new Set(((t.inputSchema as Row).required ?? []) as string[]);
    const parameters: Row[] = [];
    for (const [name, def] of Object.entries(props) as [string, Row][]) {
      const isPath = name === r.param;
      parameters.push({
        name: r.tool === "search" && name === "query" ? "q" : name,
        in: isPath ? "path" : "query",
        required: isPath || required.has(name),
        description: def.description,
        schema: Object.fromEntries(Object.entries(def).filter(([k]) => k !== "description")),
        ...(def.type === "array" ? { style: "form", explode: false } : {}),
      });
    }
    parameters.push({
      name: "client",
      in: "query",
      required: false,
      description: "Short name of your app or agent (letters, digits, dashes). Used as utm_source in the links, so we can see where visitors come from.",
      schema: { type: "string", pattern: "^[a-z0-9-]{2,30}$" },
    });
    paths[r.path] = {
      get: {
        operationId: r.tool === "search" ? "free_text_search" : r.tool,
        summary: t.title,
        description: t.description,
        parameters,
        responses: {
          "200": { description: "OK", content: { "application/json": { schema: OUTPUT_SCHEMAS[r.tool] } } },
          "400": { description: "Invalid argument", content: { "application/json": { schema: errorSchema } } },
          "404": { description: "Not found (sold, withdrawn or unknown reference)", content: { "application/json": { schema: errorSchema } } },
          "429": { description: "Too many requests; see Retry-After", content: { "application/json": { schema: errorSchema } } },
        },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "WeSellHomes – Homes for sale in Spain",
      version: SERVER_VERSION,
      description:
        "Read-only API with the homes and new-build projects for sale on wesellhomes.es (Costa del Sol, Costa Blanca, Costa Cálida, Almería, Granada). Prices are asking prices in EUR, refreshed daily. Every result links to its page on wesellhomes.es, where people can see all photos and contact the agency. The same data is available as an MCP server at " + server.resource + ". Limit: 60 requests per minute per IP.",
      contact: { name: "WeSellHomes", url: server.siteUrl },
    },
    servers: [{ url: server.resource + "/api" }],
    paths,
  };
}

export function createHandler(cfg: Config) {
  const server = new Server(cfg);
  const f = cfg.fetchImpl ?? fetch;
  const unauthorized = (description?: string) =>
    new Response(JSON.stringify({ error: "unauthorized", error_description: description ?? "Sign in to WeSellHomes" }), {
      status: 401,
      headers: { ...CORS, "Content-Type": "application/json", "WWW-Authenticate": server.wwwAuthenticate() },
    });
  const cached = { "Cache-Control": "public, max-age=3600" };

  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    const url = new URL(req.url);
    const path = url.pathname;
    // Het IP voor de limiet: Cloudflare zet cf-connecting-ip zelf en overschrijft wat een client stuurt. Het eerste
    // adres in x-forwarded-for kiest de client zelf, dus dat alleen als er geen cf-connecting-ip is.
    const ip = (req.headers.get("cf-connecting-ip") ?? "").trim() ||
      (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
    const ua = req.headers.get("user-agent") ?? "";

    // Ontdekking door bots: server card (MCP-standaard SEP-2127) en OpenAPI. Altijd openbaar.
    if (req.method === "GET" && (/\/server-card\/?$/.test(path) || path.endsWith("/.well-known/mcp/server-card.json"))) {
      return new Response(JSON.stringify(server.serverCard()), {
        status: 200,
        headers: { ...CORS, "Content-Type": "application/mcp-server-card+json", ...cached },
      });
    }
    if (req.method === "GET" && /\/openapi\.json$/.test(path)) return json(openApi(server), 200, cached);

    // REST: /api/...
    const api = path.match(/\/api(\/.*)?$/);
    if (api) {
      if (req.method !== "GET") return json({ error: { code: "invalid_argument", message: "Only GET is supported." } }, 405, { Allow: "GET, OPTIONS" });
      const rl = rateLimit(ip);
      if (rl.wait) return json({ error: { code: "rate_limited", message: `Too many requests. Try again in ${rl.wait} seconds.` } }, 429, { "Retry-After": String(rl.wait), ...rateHeaders(rl) });
      const route = matchRoute(api[1] ?? "/");
      if (!route) return json({ error: { code: "not_found", message: "Unknown endpoint. See " + server.resource + "/openapi.json" } }, 404, rateHeaders(rl));
      const given = url.searchParams.get("client") ?? "";
      const client = /^[a-z0-9-]{2,30}$/.test(given) ? given : clientSource(ua) ?? "api";
      try {
        const args = queryArgs(route.tool, url.searchParams, route.args);
        const data = withSource(await server.callTool(route.tool, args, {}), client);
        return json(data, 200, { "Cache-Control": "public, max-age=300", ...rateHeaders(rl) });
      } catch (e) {
        if (e instanceof ToolError)
          return json({ error: { code: e.code, message: e.message, ...(e.details ?? {}) } }, STATUS[e.code] ?? 400, rateHeaders(rl));
        console.error("api error", route.tool, e);
        return json({ error: { code: "unavailable", message: "Something went wrong. Please try again." } }, 503, rateHeaders(rl));
      }
    }

    // OAuth-ontdekking (MCP-spec 2025-06-18): wie mag tokens uitgeven voor deze server.
    if (!server.login && path.includes("/.well-known/")) return json({ error: "not_found" }, 404);
    if (req.method === "GET" && path.includes("/.well-known/oauth-protected-resource")) {
      return json(server.protectedResourceMetadata());
    }
    // Oudere clients zoeken de gegevens van de autorisatieserver op het adres van de server zelf.
    if (req.method === "GET" && (path.includes("/.well-known/oauth-authorization-server") || path.includes("/.well-known/openid-configuration"))) {
      const base = cfg.supabaseUrl.replace(/\/$/, "");
      const r = await f(base + "/.well-known/oauth-authorization-server/auth/v1").catch(() => null);
      if (!r || !r.ok) return json({ error: "not_available" }, 404);
      return new Response(await r.text(), { status: 200, headers: { ...CORS, "Content-Type": "application/json" } });
    }

    // /account: dezelfde server, maar inloggen is verplicht (voor clients zonder inloggen per tool, zoals Claude).
    const accountPath = /\/account\/?$/.test(path);

    if (req.method === "GET") {
      // Geen SSE-stroom: deze server antwoordt alleen met JSON. Een browser of bot krijgt uitleg en adressen.
      if ((req.headers.get("accept") ?? "").includes("text/event-stream"))
        return new Response("Method Not Allowed", { status: 405, headers: { ...CORS, Allow: "POST, OPTIONS" } });
      return json({
        name: "WeSellHomes woningzoeker (MCP)",
        about: "Search homes for sale in Spain. Add this URL as a custom connector (MCP, Streamable HTTP) in ChatGPT, Claude, Gemini, Copilot or any MCP client." +
          (server.login ? " Use /account to sign in and save homes." : ""),
        mcp: server.resource,
        server_card: server.resource + "/server-card",
        openapi: server.resource + "/openapi.json",
        rest_api: server.resource + "/api",
        website: server.siteUrl,
      });
    }
    if (req.method === "DELETE") return new Response(null, { status: 405, headers: CORS });
    if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405, headers: CORS });

    const rl = rateLimit(ip);
    if (rl.wait) return json(rpcError(null, -32000, `[rate_limited] Too many requests. Try again in ${rl.wait} seconds.`), 429, { "Retry-After": String(rl.wait), ...rateHeaders(rl) });

    // Wie belt er? Een ongeldig of verlopen token geeft 401, zodat de assistent het token ververst.
    const ctx: Ctx = { client: clientSource(ua) };
    const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    if (server.login && bearer && bearer !== cfg.anonKey) {
      const hit = tokenCache.get(bearer);
      let user = hit && Date.now() - hit.t < 60_000 ? hit : null;
      if (!user) {
        const u = await server.db.user(bearer).catch(() => null);
        if (!u) return unauthorized("The WeSellHomes sign-in expired");
        user = { ...u, t: Date.now() };
        tokenCache.set(bearer, user);
        if (tokenCache.size > 2000) tokenCache.clear();
      }
      ctx.token = bearer;
      ctx.userId = user.id;
      ctx.email = user.email;
    } else if (accountPath && server.login) {
      return unauthorized();
    }

    let body: unknown;
    try {
      const text = await req.text();
      if (text.length > 100_000) return json(rpcError(null, -32600, "Request too large"), 413);
      body = JSON.parse(text);
    } catch {
      return json(rpcError(null, -32700, "Parse error"), 400);
    }
    // In dezelfde batch kan initialize met clientInfo zitten: gebruik die naam als de User-Agent niets zegt.
    if (!ctx.client) {
      const msgs = (Array.isArray(body) ? body : [body]) as Row[];
      const info = msgs.find((m) => m?.method === "initialize")?.params?.clientInfo?.name;
      if (typeof info === "string") ctx.client = clientSource(info);
    }
    // Lazy authentication (Claude): een login-tool zonder token krijgt een echte HTTP 401 met WWW-Authenticate,
    // dan toont Claude de knop Verbinden en probeert het daarna opnieuw. ChatGPT verwacht juist een toolresultaat
    // met _meta mcp/www_authenticate (zie handleMessage), dus voor ChatGPT blijft het zoals het was.
    if (server.login && !ctx.token && ctx.client !== "chatgpt") {
      const msgs = (Array.isArray(body) ? body : [body]) as Row[];
      if (msgs.some((m) => m?.method === "tools/call" && NEEDS_LOGIN.has(String(m?.params?.name ?? "")))) {
        return new Response(JSON.stringify({ error: "invalid_token", error_description: "Sign in to WeSellHomes to use this tool" }), {
          status: 401,
          headers: {
            ...CORS,
            "Content-Type": "application/json",
            "WWW-Authenticate": `Bearer error="invalid_token", error_description="Sign in to WeSellHomes to use this tool", resource_metadata="${server.resource}/.well-known/oauth-protected-resource", scope="openid email"`,
          },
        });
      }
    }
    try {
      if (Array.isArray(body)) {
        const out = (await Promise.all(body.slice(0, 20).map((m) => server.handleMessage(m, ctx)))).filter(Boolean);
        return out.length ? json(out, 200, rateHeaders(rl)) : new Response(null, { status: 202, headers: CORS });
      }
      const out = await server.handleMessage(body as Row, ctx);
      return out ? json(out, 200, rateHeaders(rl)) : new Response(null, { status: 202, headers: CORS });
    } catch (e) {
      if (e instanceof AuthError) return unauthorized();
      throw e;
    }
  };
}
