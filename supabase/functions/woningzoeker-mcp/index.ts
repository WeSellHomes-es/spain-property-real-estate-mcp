// Supabase Edge Function: WeSellHomes woningzoeker (MCP-server).
// Deploy: supabase functions deploy woningzoeker-mcp --no-verify-jwt
// URL voor ChatGPT/Claude: https://<project>.supabase.co/functions/v1/woningzoeker-mcp
//
// Gebruikt alleen SUPABASE_URL en SUPABASE_ANON_KEY (staan standaard in elke Edge Function).
// Bewust GEEN service-role key: alleen de openbare web_*-views van de website.
import { createHandler } from "./mcp.ts";


const handler = createHandler({
  supabaseUrl: Deno.env.get("SUPABASE_URL")!,
  anonKey: Deno.env.get("WSH_PUBLIC_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY")!,
  siteUrl: Deno.env.get("WSH_SITE_URL") ?? "https://wesellhomes.es",
  resourceUrl: Deno.env.get("WSH_MCP_URL") ?? "https://mcp.wesellhomes.es",
  // Inloggen pas aan als de OAuth-server in Supabase aanstaat en de toestemmingspagina live is.
  login: Deno.env.get("WSH_LOGIN") === "aan",
});

Deno.serve(handler);
