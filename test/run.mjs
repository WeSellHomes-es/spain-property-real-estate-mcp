// Protocoltest met een nep-database: node test/run.mjs
// Live test tegen Supabase: SUPABASE_URL=... SUPABASE_ANON_KEY=... node test/run.mjs --live
import { createHandler, placePattern } from "../supabase/functions/woningzoeker-mcp/mcp.ts";

const live = process.argv.includes("--live");
const calls = [];
let leadRows = [];
const writes = [];
// De lijst van de site met referentie -> pagina, zoals https://wesellhomes.es/data/referenties-nl.json.
const PAGES = { R4893106: "/nieuwbouw/sea-essence-santa-pola/", R5288821: "/woning/r5288821/" };
const fakeFetch = async (url, init = {}) => {
  calls.push(decodeURIComponent(url));
  if (url === "https://wesellhomes.es/data/referenties-nl.json") return new Response(JSON.stringify(PAGES));
  const auth = init.headers?.Authorization ?? "";
  if (url.endsWith("/auth/v1/user")) {
    return auth === "Bearer good-token"
      ? new Response(JSON.stringify({ id: "u1", email: "klant@example.com" }))
      : new Response("{}", { status: 401 });
  }
  if (init.method && init.method !== "GET" && !url.includes("/rpc/")) {
    writes.push({ method: init.method, url: decodeURIComponent(url), body: init.body ? JSON.parse(init.body) : null, auth });
    return new Response("", { status: 201 });
  }
  if (url.includes("/rest/v1/profiles")) return new Response(JSON.stringify([{ full_name: "Jan Klant", email: "klant@example.com", phone: "+31612345678", locale: "nl" }]));
  if (url.includes("/rest/v1/favorites")) return new Response(JSON.stringify(url.includes("property_id=eq.") ? [] : [{ property_id: "x", development_id: null, note: "mooi", created_at: "2026-12-06" }]));
  if (url.includes("/rest/v1/saved_searches")) return new Response("[]");
  if (url.includes("/rest/v1/leads")) return new Response(JSON.stringify(leadRows));
  const u = new URL(url);
  const table = u.pathname.split("/").pop();
  const data = {
    web_woningen: [{ id: "x", reference: "R5288821", property_type: "Apartment", subtypes: ["Penthouse"], province: "Málaga", location: "Marbella", price: "999000.00", original_price: "1100000", bedrooms: 3, bathrooms: 3, built_m2: "170.00", pool: "1", is_eigen: true, is_new_development: false, cover_url: "https://cdn/1.jpg", pictures: [{ url: "https://cdn/1.jpg" }], description: "Nice", first_seen_at: "2026-11-01T00:00:00Z" }],
    web_projecten: [{ id: "d1", reference: "R4893106", name: "Sea Essence", province: "Alicante", area: "Costa Blanca", location: "Santa Pola", units_total: 84, units_available: 2, price_min: "330000", price_max: "335000", cover_url: "https://cdn/p.jpg", fotos: ["https://cdn/p.jpg"], completion_label: "Q2 2027" }],
    web_project_units: [{ id: "u1", development_id: "d1", unit_name: "1A", bedrooms: 2, price: "330000", internal_m2: "80" }],
    web_woning_historie: [{ property_id: "x", datum: "2026-10-01", oude_prijs: "1100000", nieuwe_prijs: "999000" }],
    web_woning_omschrijvingen: [{ lang: "nl", body: "Mooi" }],
    web_kansen: [{ property_id: "x", groep_plaats: 8, groep_niveau: "gemeente", groep_n: 22, m2_prijs: "5876", gem_m2: "6885", groep_min_m2: "2679", groep_max_m2: "14335", pct_onder: "14.7", vergelijk_soort: "penthouse", zwembad: "gedeeld", slk_van: 3, slk_tot: 3, m2_van: 153, m2_tot: 187, is_kans: true, is_topkans: false }],
    web_plaatsen: [{ id: 8, kind: "municipality", name_en: "Marbella", woningen: 1500 }],
    web_project_units_alle: [...Array(2)].map(() => ({ status: "Available" })).concat([...Array(70)].map(() => ({ status: "Sold" })), [...Array(12)].map(() => ({ status: "Reserved" }))),
    web_project_verloop: [{ dag: "2026-10-01", totaal: 84, vrij: 10, gereserveerd: 10, verkocht: 64, markt_weg: 70 }, { dag: "2026-11-01", totaal: 84, vrij: 6, gereserveerd: 12, verkocht: 66, markt_weg: 74 }, { dag: "2026-12-08", totaal: 84, vrij: 2, gereserveerd: 12, verkocht: 70, markt_weg: 82 }],
    web_project_afstanden: [{ kind: "beach", name: "Playa Lisa", km: "0.6" }, { kind: "golf", name: "Golf X", km: "4.2" }],
    web_project_vliegvelden: [{ name: "Alicante", iata: "ALC", km: "18" }],
    web_project_ligging: [{ kust_m: 450, strand_naam: "Playa Lisa", heen_min: "8", terug_min: "9", stijgen_terug_m: 6, route_m: 620, oordeel: "goed", development_id: "d1" }],
    web_project_betaling: [{ reservation_fee: "6000", pay_contract_pct: "30", pay_construction_pct: "0", pay_completion_pct: "70" }],
    web_project_makers: [{ ontwikkelaar: "Promotora Y", architect: ["Studio Z"] }],
    web_project_feiten: [{ totaal: 84, vergunning: true, start_kwartaal: 1, start_jaar: 2026, doorverkoop: false }],
    web_unit_zeezicht: [{ unit_id: "u1", zeezicht: "ja" }],
    web_unit_plattegronden: [{ unit_id: "u1", pad_groot: "d1/u1-1600.webp", eigen: true }],
    web_marktcijfers: [{ month: "2026-11-01", segment: "alle", active: 1508, median_price: 649000, median_eur_m2: 4763, avg_price: 1032000, avg_eur_m2: 5545, pct_reduced: 34.2, new_listings: 371, removed: 318, price_drops: 171, median_days_on_market: 19, measured_on: "2026-12-09" }, { month: "2026-12-01", segment: "alle", active: 1507, median_price: 650000, median_eur_m2: 4778, avg_price: 1041000, avg_eur_m2: 5607, pct_reduced: 34.4, new_listings: 79, removed: 79, price_drops: 33, median_days_on_market: 30, measured_on: "2026-12-09" }, { month: "2026-12-01", segment: "huis", active: 600, median_price: 1500000, median_eur_m2: 5200 }],
    web_modulair_tarieven: [{ kust: "costa-del-sol", woning_m2_laag: "3247.86", woning_m2_hoog: "4102.56", grondvlak_m2: "945.3015", terras_pct: "0.3", tuin_m2: "201.9875", tuin_max_m2: "1000", zwembad: "56556.50", vast: "17690.00" }],
    web_unit_prijswijzigingen: [{ unit_name: "1A", old_price: "320000", new_price: "330000", dag: new Date().toISOString().slice(0, 10) }],
    aankoopkosten: [{ item: "itp", kind: "tax", rate: 0.07, amount: 69930, verified: true, note: "x" }, { item: "notary", kind: "estimate", rate: 0.002, amount: 1998, verified: false, note: null }],
  }[table] ?? [];
  return new Response(JSON.stringify(data), { headers: { "content-range": `0-0/${data.length}` } });
};

const handler = createHandler(live
  ? { supabaseUrl: process.env.SUPABASE_URL, anonKey: process.env.SUPABASE_ANON_KEY }
  : { supabaseUrl: "https://example.supabase.co", anonKey: "anon", fetchImpl: fakeFetch, login: true });
const handlerOff = createHandler({ supabaseUrl: "https://example.supabase.co", anonKey: "anon", fetchImpl: fakeFetch });

let id = 0;
async function rpc(method, params) {
  const res = await handler(new Request("http://x/", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) }));
  return { status: res.status, body: res.status === 202 ? null : await res.json() };
}
let fails = 0;
function check(name, cond, extra) { if (!cond) { fails++; console.log("FAIL", name, extra ?? ""); } else console.log("ok  ", name); }

const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
check("initialize", init.body.result?.protocolVersion === "2025-06-18" && init.body.result.capabilities.tools);
const note = await handler(new Request("http://x/", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) }));
check("notification -> 202", note.status === 202);
const list = await rpc("tools/list", {});
check("tools/list has 19 tools", list.body.result.tools.length === 19, list.body.result.tools.map(t => t.name));
const call = (name, args) => rpc("tools/call", { name, arguments: args });
async function rpcAs(token, method, params, path = "/") {
  const res = await handler(new Request("http://x" + path, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + token }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) }));
  return { status: res.status, headers: res.headers, body: res.status === 200 ? await res.json() : null };
}
if (!live) {
  const off = await handlerOff(new Request("http://x/", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) }));
  const offTools = (await off.json()).result.tools;
  check("login off: 13 tools, no oauth", offTools.length === 13 && !JSON.stringify(offTools).includes("oauth2"));
  const offMeta = await handlerOff(new Request("http://x/.well-known/oauth-protected-resource"));
  check("login off: no metadata", offMeta.status === 404);
  // Zonder login: account-tools vragen om inloggen.
  // Claude en andere: echte HTTP 401 met WWW-Authenticate (lazy authentication).
  const n = await call("save_home", { reference: "R5288821" });
  const nw = n.status === 401 ? null : n;
  check("save_home without login -> HTTP 401 (lazy auth)", n.status === 401, JSON.stringify(n));
  const lz = await handler(new Request("http://x/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 99, method: "tools/call", params: { name: "save_home", arguments: { reference: "R5288821" } } }) }));
  check("lazy auth header", lz.status === 401 && /error="invalid_token".*resource_metadata=".*oauth-protected-resource"/.test(lz.headers.get("www-authenticate") ?? ""), lz.headers.get("www-authenticate"));
  // Openbare tools zonder token blijven gewoon 200.
  const pub = await handler(new Request("http://x/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 98, method: "tools/call", params: { name: "list_locations", arguments: {} } }) }));
  check("public tool without token -> 200", pub.status === 200);
  // ChatGPT: toolresultaat met _meta mcp/www_authenticate, zoals de Apps SDK vraagt.
  const cg = await handler(new Request("http://x/", { method: "POST", headers: { "content-type": "application/json", "user-agent": "openai-mcp/1.0" }, body: JSON.stringify({ jsonrpc: "2.0", id: 97, method: "tools/call", params: { name: "save_home", arguments: { reference: "R5288821" } } }) }));
  const cgb = await cg.json();
  check("save_home without login (ChatGPT) asks to sign in via _meta", cg.status === 200 && cgb.result?.isError && cgb.result._meta?.["mcp/www_authenticate"]?.[0]?.includes("oauth-protected-resource"));
  void nw;
  // Ongeldig token: 401 met WWW-Authenticate.
  const bad = await rpcAs("bad-token", "tools/list", {});
  check("bad token -> 401", bad.status === 401 && (bad.headers.get("www-authenticate") ?? "").includes("resource_metadata"));
  // /account zonder token: 401.
  const acc = await handler(new Request("http://x/functions/v1/woningzoeker-mcp/account", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) }));
  check("/account without token -> 401", acc.status === 401);
  // Metadata.
  const meta = await handler(new Request("http://x/functions/v1/woningzoeker-mcp/.well-known/oauth-protected-resource"));
  const mj = await meta.json();
  check("protected resource metadata", mj.resource === "https://mcp.wesellhomes.es" && mj.authorization_servers[0].endsWith("/auth/v1"));
  // Met login.
  const sv = await rpcAs("good-token", "tools/call", { name: "save_home", arguments: { reference: "R5288821", note: "zeezicht" } });
  const w = writes.find((x) => x.url.includes("/favorites"));
  check("save_home inserts favorite as user", sv.body.result?.structuredContent?.saved && w?.body.user_id === "u1" && w.body.property_id === "x" && w.auth === "Bearer good-token", JSON.stringify(sv.body).slice(0, 300));
  const ms = await rpcAs("good-token", "tools/call", { name: "my_saved_homes", arguments: {} });
  check("my_saved_homes lists cards", ms.body.result?.structuredContent?.results?.[0]?.reference === "R5288821" && ms.body.result.structuredContent.results[0].note === "mooi");
  const ss = await rpcAs("good-token", "tools/call", { name: "save_search", arguments: { location: "Marbella", property_type: "House", max_price: 1500000, pool: true } });
  const ws = writes.find((x) => x.url.includes("/saved_searches"));
  check("save_search writes app criteria", ss.body.result?.structuredContent?.saved && ws?.body.criteria.locations.includes("Marbella") && ws.body.criteria.types[0] === "House" && ws.body.criteria.priceMax === 1500000 && ws.body.notify === true, JSON.stringify(ss.body).slice(0, 300));
  const nc = await rpcAs("good-token", "tools/call", { name: "request_viewing", arguments: { reference: "R5288821" } });
  check("request_viewing without user_confirmed sends nothing", nc.body.result?.isError && nc.body.result.content[0].text.startsWith("[needs_confirmation]") && !writes.some((x) => x.url.includes("/leads")));
  const rv = await rpcAs("good-token", "tools/call", { name: "request_viewing", arguments: { reference: "R5288821", user_confirmed: true, preferred_date: "next week", message: "Graag zaterdag" } });
  const wl = writes.find((x) => x.url.includes("/leads"));
  check("request_viewing inserts lead with utm", rv.body.result?.structuredContent?.sent && wl?.body.kind === "viewing" && wl.body.utm_medium === "mcp" && wl.body.full_name === "Jan Klant" && wl.body.message.startsWith("Bezichtiging: woning R5288821"), JSON.stringify(wl?.body ?? rv.body).slice(0, 300));
  leadRows = [{ property_id: "x", development_id: null }];
  const dup = await rpcAs("good-token", "tools/call", { name: "request_viewing", arguments: { reference: "R5288821", user_confirmed: true } });
  check("request_viewing twice -> already_sent, no second insert", dup.body.result?.structuredContent?.already_sent === true && writes.filter((x) => x.url.includes("/leads")).length === 1, JSON.stringify(dup.body).slice(0, 200));
  leadRows = [1, 2, 3, 4, 5].map((i) => ({ property_id: "p" + i, development_id: null }));
  const cap = await rpcAs("good-token", "tools/call", { name: "request_viewing", arguments: { reference: "R5288821", user_confirmed: true } });
  check("request_viewing max 5 per day", cap.body.result?.content?.[0]?.text.startsWith("[rate_limited]"));
  leadRows = [];
  const tl = await rpcAs("good-token", "tools/list", {});
  check("tools carry securitySchemes", tl.body.result.tools.find((t) => t.name === "save_home").securitySchemes[0].type === "oauth2" && tl.body.result.tools.find((t) => t.name === "search_properties").securitySchemes[0].type === "noauth");
}
{
  const r = await call("estimate_buying_costs", { reference: "R5288821" });
  const sc = r.body.result?.structuredContent;
  check("buying costs by reference", sc?.kind === "buying_costs" && sc.total_costs_eur === 71928 && sc.price_eur === 999000 && sc.province === "Málaga" && sc.url, JSON.stringify(r.body).slice(0, 300));
  check("buying costs rpc is POST to aankoopkosten", calls.some(c => c.includes("/rpc/aankoopkosten")));
  const e = await call("estimate_buying_costs", { price: 300000 });
  check("buying costs needs province", e.body.result?.isError === true);
}

const s = await call("search_properties", { location: "Marbella", max_price: 1500000, min_bedrooms: 3, pool: true, features: ["Views: Sea"], sort: "price_asc", limit: 5 });
const sr = s.body.result.structuredContent;
check("search_properties returns results", !s.body.result.isError && sr.results.length > 0, JSON.stringify(s.body.result).slice(0, 400));
check("result has wesellhomes url", sr.results[0].url.startsWith("https://wesellhomes.es/woning/"), sr.results[0].url);
console.log("     ", JSON.stringify(sr.results[0]).slice(0, 300), "total", sr.total_matches);

const s2 = await call("search_properties", { location: "Malaga", province: "Murcia", min_bedrooms: 2 });
check("two or-filters combined", !s2.body.result.isError, JSON.stringify(s2.body.result).slice(0, 300));

const g = await call("get_property", { reference: (sr.results[0]?.reference) ?? "R5288821", language: "nl" });
check("get_property", !g.body.result.isError && g.body.result.structuredContent.photos, JSON.stringify(g.body.result).slice(0, 300));

const d = await call("search_new_developments", { location: "Estepona", max_price: 700000, min_bedrooms: 2, limit: 3 });
check("search_new_developments", !d.body.result.isError && d.body.result.structuredContent.results.length > 0, JSON.stringify(d.body.result).slice(0, 400));
const dref = d.body.result.structuredContent?.results?.[0]?.reference ?? "R4893106";
console.log("     ", JSON.stringify(d.body.result.structuredContent?.results?.[0]).slice(0, 300));
const gd = await call("get_development", { reference: dref });
check("get_development", !gd.body.result.isError && Array.isArray(gd.body.result.structuredContent.available_units), JSON.stringify(gd.body.result).slice(0, 300));
{
  const pc = g.body.result.structuredContent.price_comparison;
  check("get_property price_comparison", pc && pc.difference_pct === -15 && pc.verdict === "below_average" && pc.compared_within === "Marbella" && pc.opportunity === "opportunity", JSON.stringify(pc));
  const sd = gd.body.result.structuredContent;
  check("get_development details", sd.distances_km?.beach?.km === 0.6 && sd.beach_walk?.verdict === "good" && sd.payment_plan?.on_completion_pct === 70 && sd.makers?.developer === "Promotora Y" && sd.building_licence === true && sd.available_units[0].sea_view === "yes" && sd.available_units[0].floor_plan?.endsWith("/plattegronden-web/d1/u1-1600.webp"), JSON.stringify(sd).slice(0, 600));
  const op = await call("search_opportunities", { location: "Marbella", max_price: 2000000 });
  check("search_opportunities", !op.body.result.isError && op.body.result.structuredContent.results.length === 1 && op.body.result.structuredContent.results[0].price_comparison?.difference_pct === -15, JSON.stringify(op.body.result).slice(0, 400));
  const mf = await call("get_market_figures", { location: "Marbella" });
  const ms = mf.body.result.structuredContent;
  check("get_market_figures", !mf.body.result.isError && ms.place === "Marbella" && ms.month === "2026-12" && ms.median_price_eur === 650000 && ms.trend.length === 2 && ms.other_segments?.house?.median_price_eur === 1500000, JSON.stringify(mf.body.result).slice(0, 400));
  const mb = await call("estimate_modular_build", { coast: "costa-del-sol", house_m2: 150, plot_m2: 1000, pool: true });
  const mbs = mb.body.result.structuredContent;
  check("estimate_modular_build", !mb.body.result.isError && mbs.low_eur === 866000 && mbs.high_eur === 994000 && mbs.too_big_for_plot === false, JSON.stringify(mb.body.result).slice(0, 400));
  const mbx = await call("estimate_modular_build", { coast: "costa-tropical" });
  check("estimate_modular_build bad coast", mbx.body.result.isError === true);
  const fs = await call("search_new_developments", { sort: "fastest_selling", walk_to_beach: true, sea_view: true });
  check("search_new_developments fastest + filters", !fs.body.result.isError && fs.body.result.structuredContent.results.length === 1, JSON.stringify(fs.body.result).slice(0, 400));
  const av = gd.body.result.structuredContent.availability;
  check("get_development availability", av && av.available === 2 && av.sold === 70 && av.reserved === 12 && av.units_total === 84 && av.sold_last_28_days === 8 && av.units_per_week === 2 && av.price_changes_90_days?.up === 1, JSON.stringify(av));
}
console.log("      units:", gd.body.result.structuredContent?.available_units?.length);

check("search tool has widget meta", list.body.result.tools.find(t => t.name === "search_properties")._meta?.ui?.resourceUri === "ui://wesellhomes/resultaten-v2.html");
check("search (gpt) has no widget", !list.body.result.tools.find(t => t.name === "search")._meta?.ui);
const rl = await rpc("resources/list", {});
check("resources/list", rl.body.result.resources[0].mimeType === "text/html;profile=mcp-app");
const rr = await rpc("resources/read", { uri: "ui://wesellhomes/resultaten-v2.html" });
check("resources/read html", rr.body.result.contents[0].text.startsWith("<!doctype html>") && rr.body.result.contents[0]._meta.ui.csp.resourceDomains.length > 0);
const cmp = await call("compare_properties", { references: ["R5288821", "R5467243"] });
check("compare_properties", cmp.body.result.structuredContent?.kind === "comparison", JSON.stringify(cmp.body.result).slice(0, 300));
console.log("     ", JSON.stringify(cmp.body.result.structuredContent).slice(0, 250));
const bad = await call("get_property", { reference: "'; drop table" });
check("bad reference rejected", bad.body.result.isError === true);

if (live) {
  const ll = await call("list_locations", { area: "Costa Blanca" });
  check("list_locations", !ll.body.result.isError, JSON.stringify(ll.body.result).slice(0, 300));
  console.log("      ", JSON.stringify(ll.body.result.structuredContent).slice(0, 200));
  const q = await call("search", { query: "3 bedroom villa in Estepona under 2 million with sea views" });
  check("search (ChatGPT)", q.body.result.structuredContent.results.length > 0, JSON.stringify(q.body.result).slice(0, 300));
  console.log("      ", JSON.stringify(q.body.result.structuredContent.results.slice(0, 2)));
  const f = await call("fetch", { id: q.body.result.structuredContent.results[0]?.id });
  check("fetch (ChatGPT)", !f.body.result.isError && f.body.result.structuredContent.text, JSON.stringify(f.body.result).slice(0, 200));
}

// ---- v0.5: agents
function validate(schema, v, at = "$") {
  const errs = [];
  const types = [].concat(schema.type ?? []);
  const tOf = (x) => (x === null ? "null" : Array.isArray(x) ? "array" : typeof x);
  if (types.length && !types.some((t) => t === tOf(v) || (t === "integer" && Number.isInteger(v)))) return [`${at}: ${tOf(v)} is not ${types}`];
  if (schema.enum && !schema.enum.includes(v)) errs.push(`${at}: ${v} not in enum`);
  if (tOf(v) === "object") {
    for (const r of schema.required ?? []) if (!(r in v)) errs.push(`${at}.${r} missing`);
    for (const [k, sub] of Object.entries(schema.properties ?? {})) if (k in v) errs.push(...validate(sub, v[k], `${at}.${k}`));
  }
  if (tOf(v) === "array" && schema.items) v.forEach((x, i) => errs.push(...validate(schema.items, x, `${at}[${i}]`)));
  return errs;
}
const allTools = list.body.result.tools;
check("every tool has an outputSchema", allTools.every((t) => t.outputSchema?.type === "object"), allTools.filter((t) => !t.outputSchema).map((t) => t.name));
const samples = {
  search_properties: s, get_property: g, search_new_developments: d, get_development: gd, compare_properties: cmp,
  estimate_buying_costs: await call("estimate_buying_costs", { reference: "R5288821" }),
  get_properties: await call("get_properties", { references: ["R5288821", "R4893106", "R0000001"] }),
  list_locations: await call("list_locations", {}),
};
for (const [name, r] of Object.entries(samples)) {
  const schema = allTools.find((t) => t.name === name).outputSchema;
  const errs = r.body.result.isError ? ["isError: " + r.body.result.content[0].text] : validate(schema, r.body.result.structuredContent);
  check(`structuredContent of ${name} matches outputSchema`, errs.length === 0, errs.slice(0, 3));
}
const gp = samples.get_properties.body.result.structuredContent;
check("get_properties: property + development + not_found", gp.results.length === 2 && gp.results[1].kind === "development" && gp.not_found?.[0] === "R0000001", JSON.stringify(gp).slice(0, 200));
check("paging fields", sr.has_more === false && sr.next_offset === null && sr.currency === "EUR" && sr.retrieved_at);
const badType = await call("search_properties", { property_type: "Villa" });
check("invalid property_type explains allowed values", badType.body.result.isError && /\[invalid_argument\].*Apartment, House/.test(badType.body.result.content[0].text) && badType.body.result._meta?.["wesellhomes/error"]?.field === "property_type");
const prov = await call("search_properties", { province: "malaga" });
check("province without accent is accepted", !prov.body.result.isError);
const minmax = await call("search_properties", { min_price: 500000, max_price: 100000 });
check("min_price > max_price rejected", minmax.body.result.isError);
if (live) {
  const nf = await call("get_property", { reference: "R0000002" });
  check("not found has code", nf.body.result.isError && nf.body.result.content[0].text.startsWith("[not_found]"), nf.body.result.content[0].text);
  const sug = await call("search_properties", { location: "Marbela" });
  check("misspelled location gives suggestions", (sug.body.result.structuredContent.location_suggestions ?? []).includes("Marbella") || sug.body.result.structuredContent.results.length > 0, JSON.stringify(sug.body.result.structuredContent).slice(0, 300));
}

// De url van een nieuwbouwproject is de projectpagina zelf, nooit de korte link /R… (die geeft een 404).
if (!live) {
  const UTM = "?utm_source=ai-assistant&utm_medium=mcp&utm_campaign=woningzoeker";
  const page = "https://wesellhomes.es/nieuwbouw/sea-essence-santa-pola/" + UTM;
  const url = (r) => r.body.result?.structuredContent?.url;
  check("get_development url is the project page", url(gd) === page, url(gd));
  check("search_new_developments url is the project page", d.body.result.structuredContent.results[0].url === page, d.body.result.structuredContent.results[0].url);
  check("get_properties url of a project is the project page", gp.results[1].url === page, gp.results[1].url);
  check("get_properties url of a home stays the home page", gp.results[0].url === "https://wesellhomes.es/woning/r5288821/" + UTM, gp.results[0].url);
  check("project pages are loaded once", calls.filter((c) => c.endsWith("/data/referenties-nl.json")).length === 1);

  // Een eigen server per geval, want de lijst blijft in het geheugen.
  const devUrl = async (pages, times = 1) => {
    let loads = 0;
    const h = createHandler({ supabaseUrl: "https://example.supabase.co", anonKey: "anon", fetchImpl: async (u, i) => {
      if (!u.endsWith("/data/referenties-nl.json")) return fakeFetch(u, i);
      loads++;
      return pages();
    } });
    let got;
    for (let i = 0; i < times; i++) {
      // Eigen IP, zodat deze aanroepen niet meetellen voor de limiet van de tests hieronder.
      const res = await h(new Request("http://x/", { method: "POST", headers: { "cf-connecting-ip": "8.8.8.8" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_development", arguments: { reference: "R4893106" } } }) }));
      got = (await res.json()).result.structuredContent?.url;
    }
    return { got, loads };
  };
  const json = (o) => () => new Response(JSON.stringify(o));
  const overview = "https://wesellhomes.es/nieuwbouw/" + UTM, short = "https://wesellhomes.es/R4893106" + UTM;
  check("project without a page yet -> new-build overview", (await devUrl(json({ R5288821: "/woning/r5288821/", R1111111: "/nieuwbouw/iets-anders/" }))).got === overview);
  for (const odd of ["//elders.example/", "https://elders.example/", "/nieuwbouw/../mijn/", "/woning/r4893106/", 7])
    check(`odd path ${odd} is not used`, (await devUrl(json({ R4893106: odd, R1111111: "/nieuwbouw/iets-anders/" }))).got === overview);
  const down = await devUrl(() => { throw new Error("offline"); }, 3);
  check("site unreachable -> answer still works, with the short link", down.got === short, down.got);
  check("site unreachable -> not tried again on every call", down.loads === 1, down.loads);
  check("site gives an error -> short link", (await devUrl(() => new Response("nope", { status: 503 }))).got === short);
  check("site gives something else than the list -> short link", (await devUrl(json([]))).got === short);
}
// Live: de links die een assistent doorgeeft openen echt, zonder JavaScript en zonder tussenstap.
if (live) {
  for (const u of [sr.results[0].url, ...d.body.result.structuredContent.results.map((r) => r.url), gd.body.result.structuredContent.url]) {
    const r = await fetch(u, { redirect: "manual" });
    check(`opens with 200: ${u}`, r.status === 200, r.status);
  }
}

// Client in utm_source.
const asClient = async (ua, body) => (await (await handler(new Request("http://x/", { method: "POST", headers: { "content-type": "application/json", "user-agent": ua }, body: JSON.stringify(body) }))).json());
const viaGpt = await asClient("openai-mcp/1.0.0", { jsonrpc: "2.0", id: 99, method: "tools/call", params: { name: "get_properties", arguments: { references: ["R5288821"] } } });
check("utm_source = chatgpt for OpenAI user agent", viaGpt.result.structuredContent.results[0].url.includes("utm_source=chatgpt"), viaGpt.result.structuredContent.results[0].url);
const viaUnknown = await asClient("curl/8", { jsonrpc: "2.0", id: 98, method: "tools/call", params: { name: "get_properties", arguments: { references: ["R5288821"] } } });
check("utm_source default ai-assistant", viaUnknown.result.structuredContent.results[0].url.includes("utm_source=ai-assistant"));

// Server card, OpenAPI, REST.
const card = await handler(new Request("http://x/functions/v1/woningzoeker-mcp/server-card"));
const cj = await card.json();
check("server card", card.status === 200 && card.headers.get("content-type").includes("mcp-server-card") && cj.name === "es.wesellhomes/spain-property-real-estate" && cj.description.length <= 100 && cj.remotes[0].type === "streamable-http" && cj.remotes[0].url === "https://mcp.wesellhomes.es", JSON.stringify(cj).slice(0, 200));
const card2 = await handlerOff(new Request("http://x/.well-known/mcp/server-card.json"));
check("server card on .well-known, also with login off", card2.status === 200 && (await card2.json()).remotes.length === 1);
const oa = await (await handler(new Request("http://x/openapi.json"))).json();
check("openapi 3.1 with 12 paths", oa.openapi === "3.1.0" && Object.keys(oa.paths).length === 12 && oa.servers[0].url === "https://mcp.wesellhomes.es/api", Object.keys(oa.paths));
check("openapi has no account tools", !JSON.stringify(oa).includes("request_viewing") && !JSON.stringify(oa).includes("save_home"));
const api = async (q, ua = "") => { const r = await handler(new Request("http://x/functions/v1/woningzoeker-mcp/api" + q, { headers: { "user-agent": ua } })); return { status: r.status, headers: r.headers, body: await r.json() }; };
const a1 = await api("/properties?location=Marbella&max_price=1500000&pool=true&features=Views:%20Sea,Pool:%20Private&client=my-agent");
check("REST search", a1.status === 200 && a1.body.results.length > 0 && a1.body.results[0].url.includes("utm_source=my-agent") && a1.headers.get("ratelimit-limit") === "60", JSON.stringify(a1.body).slice(0, 200));
if (!live) check("REST passes array + boolean", calls.some((c) => c.includes('features=cs.{"Views":["Sea"],"Pool":["Private"]}') && c.includes("pool=eq.1")), calls.slice(-3));
const a2 = await api("/properties/R5288821");
check("REST get property", a2.status === 200 && a2.body.reference === "R5288821" && a2.body.url.includes("utm_source=api"));
const a3 = await api("/properties?colour=red");
check("REST unknown param -> 400", a3.status === 400 && a3.body.error.code === "invalid_argument" && a3.body.error.field === "colour");
const a4 = await api("/properties?max_price=cheap");
check("REST bad number -> 400", a4.status === 400);
const a5 = await api("/nope");
check("REST unknown endpoint -> 404", a5.status === 404);
const a6 = await api("/properties/lookup?references=R5288821,R4893106");
check("REST lookup", a6.status === 200 && a6.body.results.length === 2);
const a7 = await api("/search?q=villa%20marbella");
check("REST free text", a7.status === 200 && Array.isArray(a7.body.results));
const a8 = await api("/buying-costs?price=400000&province=Alicante&new_build=true");
check("REST buying costs", a8.status === 200 && a8.body.kind === "buying_costs");
const a9 = await api("/compare?references=R5288821");
check("REST compare needs 2", a9.status === 400);
const post = await handler(new Request("http://x/api/properties", { method: "POST", body: "{}" }));
check("REST POST -> 405", post.status === 405);
const root = await (await handler(new Request("http://x/"))).json();
check("GET root lists discovery links", root.server_card && root.openapi && root.rest_api);
if (!live) {
  let last;
  for (let i = 0; i < 70; i++) last = await handler(new Request("http://x/api/locations", { headers: { "x-forwarded-for": "9.9.9.9" } }));
  check("rate limit 429 with Retry-After", last.status === 429 && Number(last.headers.get("retry-after")) > 0 && (await last.json()).error.code === "rate_limited");
  // Een wisselend x-forwarded-for omzeilt de limiet niet als Cloudflare het echte IP meestuurt.
  let spoof;
  for (let i = 0; i < 70; i++) spoof = await handler(new Request("http://x/api/locations", { headers: { "cf-connecting-ip": "8.8.4.4", "x-forwarded-for": "10.0.0." + i } }));
  check("rate limit not bypassed by spoofed x-forwarded-for", spoof.status === 429);
}

// Plaatsnamen: placePattern is een Postgres-regex (imatch). \m (begin van een woord) heet in JavaScript \b.
const finds = (q, name) => new RegExp(placePattern(q).replaceAll("\\m", "\\b"), "i").test(name);
for (const [q, name] of [["Javea", "Javea"], ["Jávea", "Javea"], ["javea", "Balcon Al Mar, Jávea"], ["Malaga", "Málaga Centro"], ["Málaga", "MALAGA"], ["Almunecar", "Almuñecar"], ["Almuñécar", "Almuñecar"], ["Mijas", "La Cala de Mijas"], ["Alfas del Pi", "L'Alfás del Pi"], ["San Pedro Alcantara", "San Pedro de Alcántara"], ["Malaga - Este", "Málaga Este"], ["Torre Pacheco", "Torre-Pacheco"], ["Marbella", "Marbella"]])
  check(`place '${q}' finds '${name}'`, finds(q, name), placePattern(q));
for (const [q, name] of [["Javea", "San Javier"], ["Ronda", "Sotogrande"], ["Denia", "Benalmadena Costa"], ["Orba", "Marbella"], ["Altea", "Los Altos"], ["Vera", "Cabo Cervera"], ["Elda", "Novelda"], ["Campo", "El Campello"], ["Villena", "Villanueva de Tapia"]])
  check(`place '${q}' does not find '${name}'`, !finds(q, name), placePattern(q));
check("placePattern strips injection", !/[,()"*+?{}|^$]/.test(placePattern('a,b(c)"d*+?{2}|^$').replaceAll(".*", "")), placePattern('a,b(c)"d*+?{2}|^$'));
check("placePattern empty for symbols only", placePattern("()*") === "");
if (!live) {
  // De hele weg naar de database: overal imatch met een ge-escapete backslash, nergens meer ilike.
  calls.length = 0;
  const as = async (name, args) => (await rpcAs("good-token", "tools/call", { name, arguments: args })).body.result;
  for (const [n, a] of [["search_properties", { location: "Javea", province: "Alicante" }], ["search_new_developments", { location: "Javea", area: "Costa Blanca", province: "Alicante" }], ["search_opportunities", { location: "Javea" }], ["get_market_figures", { location: "Javea" }], ["save_search", { location: "Javea" }]]) await as(n, a);
  const loc = calls.filter((c) => c.includes("imatch"));
  check("place filters use imatch in all five tools", loc.length >= 5 && loc.some((c) => c.includes('location.imatch."\\\\mj[aáàä]v[eéèë][aáàä]"')), loc.slice(0, 2));
  check("no ilike left", !calls.some((c) => c.includes("ilike")));
}
const unk = await rpc("foo/bar", {});
check("unknown method", unk.body.error?.code === -32601);
if (!live) console.log("\nqueries:\n" + calls.slice(0, 6).join("\n"));
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
