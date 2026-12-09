// De widget die ChatGPT en Claude tonen bij een zoekresultaat (MCP Apps, spec 2026-01-26).
// Eén HTML-bestand, geen externe scripts. Werkt met de standaard (postMessage, ui/*)
// en valt terug op window.openai in oudere ChatGPT-versies.
// Huisstijl: pas de CSS-variabelen in :root aan.

export const WIDGET_URI = "ui://wesellhomes/resultaten-v2.html";
export const WIDGET_MIME = "text/html;profile=mcp-app";
export const WIDGET_CSP = {
  resourceDomains: ["https://cdn.resales-online.com", "https://wesellhomes.es", "https://fpqavvxvdnzjcgokmrvi.supabase.co", "https://fonts.googleapis.com", "https://fonts.gstatic.com"],
  connectDomains: [] as string[],
};

export const WIDGET_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800&display=swap">
<style>
/* Huisstijl wesellhomes.es (overgenomen van de live site, dec 2026) */
:root{
  --navy-900:#0c2340;--navy-600:#1b3a5c;--green-700:#183319;--green-100:#e6eee4;
  --orange-600:#ea580c;--orange-500:#f97316;--orange-50:#fff7ec;--sand-100:#f3ecdf;
  --ink:#0c2340;--ink-soft:#5f5e5a;--ink-faint:#75726a;--line:#ede7da;--line-strong:#e0ddd6;
  --surface:#fff;--ground:#fbf9f4;
  --font-display:"Montserrat","Avenir Next","Segoe UI",system-ui,sans-serif;
  --font-body:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
  --shadow-lifted:0 10px 24px #0c234024;
}
@media (prefers-color-scheme:dark){:root{--ink:#f3ecdf;--ink-soft:#c9c3b6;--ink-faint:#a29d92;--line:#25384f;--line-strong:#33475f;--surface:#12294a;--ground:transparent}}
html[data-theme=dark]{--ink:#f3ecdf;--ink-soft:#c9c3b6;--ink-faint:#a29d92;--line:#25384f;--line-strong:#33475f;--surface:#12294a;--ground:transparent}
html[data-theme=light]{--ink:#0c2340;--ink-soft:#5f5e5a;--ink-faint:#75726a;--line:#ede7da;--line-strong:#e0ddd6;--surface:#fff;--ground:#fbf9f4}
*{box-sizing:border-box;min-width:0}
body{margin:0;font-family:var(--font-body);color:var(--ink);background:var(--ground);font-size:15px;line-height:1.5}
.wrap{padding:12px 4px 8px}
.head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 8px 12px}
.head h2{margin:0;font-family:var(--font-display);font-weight:800;letter-spacing:-.02em;font-size:18px;line-height:1.15}
.brand{display:flex;align-items:center;gap:8px;text-decoration:none;color:var(--ink);flex:none}
.mark{width:28px;height:28px;border-radius:7px;background:var(--navy-900);overflow:hidden;flex:none}
.mark img{width:100%;height:100%;display:block}
.brand b{font-family:var(--font-display);font-weight:800;letter-spacing:-.02em;font-size:13px}
.rail{display:flex;gap:16px;overflow-x:auto;scroll-snap-type:x mandatory;padding:2px 8px 14px;scrollbar-width:none;overscroll-behavior-x:contain}
.rail::-webkit-scrollbar{display:none}
.card{flex:0 0 272px;scroll-snap-align:start;background:var(--surface);border:1px solid var(--line);border-radius:16px;overflow:hidden;display:flex;flex-direction:column;transition:transform .3s,box-shadow .3s}
.card:hover{box-shadow:var(--shadow-lifted);transform:translateY(-4px)}
.ph{position:relative;aspect-ratio:4/3;background:var(--sand-100);overflow:hidden}
.ph img{width:100%;height:100%;object-fit:cover;display:block}
.labels{position:absolute;top:12px;left:12px;right:12px;display:flex;flex-wrap:wrap;gap:4px}
.label{border-radius:999px;font-family:var(--font-display);padding:2px 10px;font-size:12px;font-weight:700;background:#fff;color:var(--navy-900)}
.label.own{background:var(--navy-900);color:#fff}.label.nb{background:var(--green-700);color:#fff}
.bd{padding:16px;display:flex;flex-direction:column;gap:2px;flex:1}
.price{font-family:var(--font-display);font-weight:800;letter-spacing:-.02em;font-size:20px;white-space:nowrap}
.price small{font-size:13px;font-weight:700;color:var(--ink-soft)}
.was{margin-left:8px;color:var(--ink-faint);font-size:14px;font-weight:600}
.ttl{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.loc{color:var(--ink-soft);font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.facts{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:14px;color:var(--ink-soft)}
.facts span{white-space:nowrap}
.acts{display:flex;gap:8px;margin-top:auto;padding-top:12px}.acts button{flex:1 1 0;padding:9px 12px}
.pick{position:absolute;right:12px;bottom:12px;min-height:40px;width:40px;padding:0;background:#fff;border-color:#fff;color:var(--navy-900);box-shadow:0 2px 8px #0c234033}.pick.on{background:var(--navy-900);border-color:var(--navy-900);color:#fff}
button{font-family:var(--font-display);font-size:14px;font-weight:700;border-radius:999px;padding:9px 14px;min-height:40px;cursor:pointer;border:2px solid var(--line-strong);background:transparent;color:var(--ink);line-height:1.2;transition:background .2s,color .2s,border-color .2s}
button:hover{border-color:var(--ink)}
button.pri{background:var(--orange-500);border-color:var(--orange-500);color:var(--navy-900);flex:1}
button.pri:hover{background:var(--orange-600);border-color:var(--orange-600)}
button.on{background:var(--navy-900);border-color:var(--navy-900);color:#fff}
html[data-theme=dark] button.on{background:var(--sand-100);border-color:var(--sand-100);color:var(--navy-900)}
button:focus-visible{outline:3px solid var(--orange-500);outline-offset:2px}
.bar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 8px;padding:10px 10px 10px 16px;background:var(--navy-900);color:#fff;border-radius:999px;font-family:var(--font-display);font-weight:700;font-size:14px}
.bar[hidden]{display:none}.bar button.pri{flex:0}
.detail{margin:0 8px;background:var(--surface);border:1px solid var(--line);border-radius:16px;overflow:hidden}
.gal{display:grid;grid-template-columns:2fr 1fr;grid-template-rows:1fr 1fr;gap:3px;aspect-ratio:16/8;background:var(--line)}
.gal img{width:100%;height:100%;object-fit:cover;display:block}.gal img:first-child{grid-row:1/3}
.detail .bd{padding:18px 20px 20px;gap:6px}
.detail .ttl{font-family:var(--font-display);font-weight:800;font-size:18px;letter-spacing:-.01em;white-space:normal}
.detail .price{font-size:24px}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}.chip{font-size:13px;font-weight:700;padding:4px 12px;border-radius:999px;border:2px solid var(--line-strong);color:var(--ink)}
.hist{margin-top:6px;padding:10px 14px;border-radius:12px;background:var(--orange-50);color:var(--navy-900);font-size:14px}
html[data-theme=dark] .hist{background:#1b3a5c;color:var(--ink)}
.hist b{font-family:var(--font-display)}
.desc{font-size:14px;max-height:7.5em;overflow:hidden;white-space:pre-line;color:var(--ink-soft);margin-top:4px}
h3{font-family:var(--font-display);font-weight:800;font-size:15px;margin:12px 0 4px}
table{border-collapse:collapse;width:100%;font-size:14px;font-variant-numeric:tabular-nums}
th,td{padding:9px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{color:var(--ink-soft);font-weight:600;white-space:nowrap}
.cmp{overflow-x:auto;margin:0 8px;border:1px solid var(--line);border-radius:16px;background:var(--surface)}
.cmp td{min-width:150px}.cmp tr:last-child td,.cmp tr:last-child th{border-bottom:0}
.cmp img{width:150px;height:100px;object-fit:cover;border-radius:10px;display:block}
.cmp .p{font-family:var(--font-display);font-weight:800;white-space:nowrap}
.best{display:inline-block;background:var(--green-100);color:var(--green-700);font-weight:800;padding:1px 8px;border-radius:999px;white-space:nowrap}
.units td:last-child,.units th:last-child{text-align:right;white-space:nowrap}
.foot{padding:10px 8px 0;color:var(--ink-faint);font-size:12px}
.foot a{color:inherit}
.empty{padding:20px;color:var(--ink-soft);text-align:center}
@media (prefers-reduced-motion:reduce){.card{transition:none}.card:hover{transform:none}}
</style></head><body><div class="wrap" id="app"><div class="empty" id="msg">…</div></div>
<script>
(function(){
var L={
 nl:{vsAvg:"t.o.v. vergelijkbaar",walk:"Lopen naar het strand",walkLine:"{s}: {h} min heen, {t} min terug",pay:"Betaling",payLine:"Reservering {r} · {c}% bij contract · {b}% tijdens de bouw · {o}% bij oplevering",dev:"Ontwikkelaar",pc:"Prijsvergelijking",pcLine:"{m} per m², gemiddeld {g} bij {n} vergelijkbare woningen in {w}",below:"onder het gemiddelde",above:"boven het gemiddelde",around:"rond het gemiddelde",kans:"Kans",pcNote:"Vergelijking van vraagprijzen, geen taxatie.",av:"Beschikbaarheid",avFree:"vrij",avRes:"gereserveerd",avSold:"verkocht",av28:"{n} verkocht in 28 dagen",avOut:"bij dit tempo uitverkocht rond {m}",exact:"Exacte berekening",costs:"Aankoopkosten",total:"Totaal bijkomende kosten",allin:"Totaal inclusief koopprijs",est:"schatting",costNote:"Indicatie. Belastingen volgens de actuele tarieven per regio; notaris, register en advocaat zijn gangbare bedragen.",askCalc:"Ik wil een exacte kostenberekening voor woning {r}.",compared:"vergeleken",bedrooms:"Slaapkamers",homes:"woningen",projects:"nieuwbouwprojecten",found:"gevonden",view:"Bekijk",viewing:"Bezichtiging",compare:"Vergelijk",compareN:"Vergelijk {n} woningen",bed:"slk",bath:"badk.",from:"vanaf",units:"vrij",of:"van",own:"Exclusief",nb:"Nieuwbouw",ready:"Oplevering",price:"Prijs",ppm:"Prijs per m²",built:"Woonopp.",plot:"Perceel",terr:"Terras",pool:"Zwembad",yes:"ja",no:"nee",cut:"Prijsverlaging",avail:"Beschikbare woningen",type:"Type",floor:"Verdieping",listed:"Sinds",reduced:"Prijs verlaagd",none:"Geen resultaten",askView:"Ik wil graag een bezichtiging plannen voor woning {r}.",askCmp:"Vergelijk deze woningen: {r}",src:"Bron: WeSellHomes, dagelijks bijgewerkt"},
 en:{vsAvg:"vs similar",walk:"Walk to the beach",walkLine:"{s}: {h} min there, {t} min back",pay:"Payment plan",payLine:"Reservation {r} · {c}% on contract · {b}% during construction · {o}% on completion",dev:"Developer",pc:"Price comparison",pcLine:"{m} per m², average {g} for {n} similar homes in {w}",below:"below average",above:"above average",around:"around average",kans:"Opportunity",pcNote:"A comparison with asking prices, not a valuation.",av:"Availability",avFree:"available",avRes:"reserved",avSold:"sold",av28:"{n} sold in the last 28 days",avOut:"at this pace sold out around {m}",exact:"Exact calculation",costs:"Buying costs",total:"Total extra costs",allin:"Total including price",est:"estimate",costNote:"Indicative. Taxes use the current regional rates; notary, registry and lawyer are typical amounts.",askCalc:"I would like an exact cost calculation for property {r}.",compared:"compared",bedrooms:"Bedrooms",homes:"homes",projects:"new-build projects",found:"found",view:"View",viewing:"Viewing",compare:"Compare",compareN:"Compare {n} homes",bed:"bed",bath:"bath",from:"from",units:"available",of:"of",own:"Exclusive",nb:"New build",ready:"Completion",price:"Price",ppm:"Price per m²",built:"Built",plot:"Plot",terr:"Terrace",pool:"Pool",yes:"yes",no:"no",cut:"Price cut",avail:"Available units",type:"Type",floor:"Floor",listed:"Listed",reduced:"reduced",none:"No results",askView:"I would like to arrange a viewing for property {r}.",askCmp:"Compare these homes: {r}",src:"Source: WeSellHomes, updated daily"},
 es:{vsAvg:"vs similares",walk:"A pie a la playa",walkLine:"{s}: {h} min ida, {t} min vuelta",pay:"Forma de pago",payLine:"Reserva {r} · {c}% en contrato · {b}% durante la obra · {o}% a la entrega",dev:"Promotora",pc:"Comparación de precio",pcLine:"{m} por m², media {g} en {n} viviendas similares en {w}",below:"por debajo de la media",above:"por encima de la media",around:"en la media",kans:"Oportunidad",pcNote:"Comparación de precios de oferta, no una tasación.",av:"Disponibilidad",avFree:"disponibles",avRes:"reservadas",avSold:"vendidas",av28:"{n} vendidas en 28 días",avOut:"a este ritmo agotado hacia {m}",exact:"Cálculo exacto",costs:"Gastos de compra",total:"Total gastos",allin:"Total con precio",est:"estimación",costNote:"Orientativo. Impuestos según las tarifas regionales vigentes; notaría, registro y abogado son importes habituales.",askCalc:"Quiero un cálculo exacto de gastos para la vivienda {r}.",compared:"comparadas",bedrooms:"Dormitorios",homes:"viviendas",projects:"obras nuevas",found:"encontradas",view:"Ver",viewing:"Visita",compare:"Comparar",compareN:"Comparar {n} viviendas",bed:"dorm",bath:"baños",from:"desde",units:"disponibles",of:"de",own:"Exclusiva",nb:"Obra nueva",ready:"Entrega",price:"Precio",ppm:"Precio por m²",built:"Construidos",plot:"Parcela",terr:"Terraza",pool:"Piscina",yes:"sí",no:"no",cut:"Rebaja",avail:"Unidades disponibles",type:"Tipo",floor:"Planta",listed:"Desde",reduced:"rebajado",none:"Sin resultados",askView:"Me gustaría concertar una visita para la vivienda {r}.",askCmp:"Compara estas viviendas: {r}",src:"Fuente: WeSellHomes, actualizado a diario"},
 de:{vsAvg:"ggü. vergleichbar",walk:"Zu Fuß zum Strand",walkLine:"{s}: {h} Min. hin, {t} Min. zurück",pay:"Zahlungsplan",payLine:"Reservierung {r} · {c}% bei Vertrag · {b}% während des Baus · {o}% bei Übergabe",dev:"Bauträger",pc:"Preisvergleich",pcLine:"{m} pro m², Durchschnitt {g} bei {n} vergleichbaren Immobilien in {w}",below:"unter dem Durchschnitt",above:"über dem Durchschnitt",around:"im Durchschnitt",kans:"Chance",pcNote:"Vergleich von Angebotspreisen, keine Bewertung.",av:"Verfügbarkeit",avFree:"frei",avRes:"reserviert",avSold:"verkauft",av28:"{n} verkauft in 28 Tagen",avOut:"bei diesem Tempo ausverkauft um {m}",exact:"Genaue Berechnung",costs:"Kaufnebenkosten",total:"Nebenkosten gesamt",allin:"Gesamt inkl. Kaufpreis",est:"Schätzung",costNote:"Richtwert. Steuern nach aktuellen regionalen Sätzen; Notar, Grundbuch und Anwalt sind übliche Beträge.",askCalc:"Ich möchte eine genaue Kostenberechnung für Immobilie {r}.",compared:"verglichen",bedrooms:"Schlafzimmer",homes:"Immobilien",projects:"Neubauprojekte",found:"gefunden",view:"Ansehen",viewing:"Besichtigung",compare:"Vergleichen",compareN:"{n} Immobilien vergleichen",bed:"Schlafz.",bath:"Bad",from:"ab",units:"frei",of:"von",own:"Exklusiv",nb:"Neubau",ready:"Fertigstellung",price:"Preis",ppm:"Preis pro m²",built:"Wohnfläche",plot:"Grundstück",terr:"Terrasse",pool:"Pool",yes:"ja",no:"nein",cut:"Preissenkung",avail:"Verfügbare Einheiten",type:"Typ",floor:"Etage",listed:"Seit",reduced:"reduziert",none:"Keine Ergebnisse",askView:"Ich möchte eine Besichtigung für Immobilie {r} vereinbaren.",askCmp:"Vergleiche diese Immobilien: {r}",src:"Quelle: WeSellHomes, täglich aktualisiert"}
};
var lang=(navigator.language||"en").slice(0,2), T=L[lang]||L.en;
function setLang(l){if(l&&L[l.slice(0,2)]){lang=l.slice(0,2);T=L[lang];}}
var app=document.getElementById("app"), picked=[], data=null, rid=1, pending={};
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function eur(n){if(n==null)return"";try{return new Intl.NumberFormat(lang==="en"?"en-GB":lang,{style:"currency",currency:"EUR",maximumFractionDigits:0}).format(n)}catch(e){return"€"+n}}
function num(n){try{return new Intl.NumberFormat(lang==="en"?"en-GB":lang).format(n)}catch(e){return n}}
function post(msg){if(window.parent&&window.parent!==window)window.parent.postMessage(msg,"*")}
function request(method,params){var id=rid++;post({jsonrpc:"2.0",id:id,method:method,params:params});return new Promise(function(res){pending[id]=res;setTimeout(function(){if(pending[id]){delete pending[id];res(null)}},4000)})}
function notify(method,params){post({jsonrpc:"2.0",method:method,params:params})}
function openLink(url){if(window.openai&&window.openai.openExternal){window.openai.openExternal({href:url});return}request("ui/open-link",{url:url}).then(function(r){if(r===null)window.open(url,"_blank","noopener")})}
function say(text){if(window.openai&&window.openai.sendFollowUpMessage){window.openai.sendFollowUpMessage({prompt:text});return}request("ui/message",{role:"user",content:{type:"text",text:text}})}
function size(){notify("ui/notifications/size-changed",{width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight})}
function img(u,alt){return u?'<img loading="lazy" src="'+esc(u)+'" alt="'+esc(alt||"")+'" onerror="var g=this.parentNode;this.remove();if(g&&g.classList.contains(&quot;gal&quot;)&&!g.querySelector(&quot;img&quot;))g.remove()">':""}
function facts(r){var f=[];if(r.bedrooms!=null)f.push(r.bedrooms+" "+T.bed);if(r.bathrooms!=null)f.push(r.bathrooms+" "+T.bath);if(r.built_m2)f.push(num(r.built_m2)+" m²");if(r.plot_m2)f.push(T.plot+" "+num(r.plot_m2)+" m²");if(r.pool)f.push(T.pool);return f.map(function(x){return"<span>"+esc(x)+"</span>"}).join("")}
function propCard(r){var on=picked.indexOf(r.reference)>=0;return '<div class="card"><div class="ph">'+img(r.photo,r.title)+'<span class="labels">'+(r.agency_own_listing?'<span class="label own">'+T.own+'</span>':"")+(r.new_build?'<span class="label nb">'+T.nb+'</span>':"")+(r.price_reduced_from_eur?'<span class="label">'+T.reduced+'</span>':"")+(r.price_comparison&&r.price_comparison.difference_pct<=-10?'<span class="label nb">'+esc(r.price_comparison.difference_pct)+'% '+T.vsAvg+'</span>':"")+'</span><button class="pick'+(on?" on":"")+'" data-pick="'+esc(r.reference)+'" title="'+T.compare+'" aria-label="'+T.compare+'">'+(on?"✓":"⇄")+'</button></div><div class="bd"><div><span class="price">'+eur(r.price_eur)+'</span>'+(r.price_reduced_from_eur?'<span class="was">'+eur(r.price_reduced_from_eur)+'</span>':"")+'</div><div class="ttl">'+esc(r.title)+'</div><div class="loc">'+esc(r.location)+'</div><div class="facts">'+facts(r)+'</div><div class="acts"><button class="pri" data-open="'+esc(r.url)+'">'+T.view+'</button><button data-view="'+esc(r.reference)+'">'+T.viewing+'</button></div></div></div>'}
function devCard(d){return '<div class="card"><div class="ph">'+img(d.photo,d.title)+'<span class="labels"><span class="label nb">'+T.nb+'</span>'+(d.completion?'<span class="label">'+T.ready+' '+esc(d.completion)+'</span>':"")+'</span>'+'</div><div class="bd"><div><span class="price"><small>'+T.from+'</small> '+eur(d.price_from_eur)+'</span></div><div class="ttl">'+esc(d.title)+'</div><div class="loc">'+esc(d.location)+'</div><div class="facts"><span>'+esc(d.units_available)+" "+T.units+(d.units_total?" "+T.of+" "+esc(d.units_total):"")+'</span>'+(d.price_to_eur&&d.price_to_eur!==d.price_from_eur?"<span>– "+eur(d.price_to_eur)+"</span>":"")+'</div><div class="acts"><button class="pri" data-open="'+esc(d.url)+'">'+T.view+'</button><button data-view="'+esc(d.reference)+'">'+T.viewing+'</button></div></div></div>'}
var BRAND='<span class="brand"><span class="mark"><img src="https://wesellhomes.es/favicon.svg" alt="" onerror="this.remove()"></span><b>WeSellHomes.es</b></span>';
function head(n,what,verb){return '<div class="head"><h2>'+esc(num(n))+" "+what+" "+(verb||T.found)+'</h2>'+BRAND+'</div>'}
function list(sc){var rs=sc.results||[];if(!rs.length)return'<div class="empty">'+T.none+'</div>';var isDev=rs[0].price_from_eur!==undefined&&rs[0].price_eur===undefined;return head(sc.total_matches||rs.length,isDev?T.projects:T.homes)+'<div class="rail">'+rs.map(isDev?devCard:propCard).join("")+'</div><div class="bar" id="cmpbar" '+(picked.length>1?"":"hidden")+'><span>'+T.compareN.replace("{n}",picked.length)+'</span><button class="pri" data-cmp="1" style="flex:0">'+T.compare+'</button></div>'}
function detail(r){var ph=(r.photos||[]).slice(0,3);var dev=r.available_units!==undefined;var chips=[];if(r.new_build||dev)chips.push(T.nb);if(r.agency_own_listing)chips.push(T.own);if(r.completion)chips.push(T.ready+" "+r.completion);if(r.energy_rating)chips.push("EPC "+r.energy_rating);if(r.features&&r.features.Views)chips=chips.concat(r.features.Views.slice(0,3));if(r.features&&r.features.Setting)chips=chips.concat(r.features.Setting.slice(0,3));
var units="";if(dev&&r.available_units.length){units='<h3>'+T.avail+'</h3><table class="units"><tr><th>'+T.type+'</th><th>'+T.bedrooms+'</th><th>m²</th><th>'+T.terr+'</th><th>'+T.price+'</th></tr>'+r.available_units.slice(0,12).map(function(u){return"<tr><td>"+esc(u.type||"")+(u.floor?" · "+esc(u.floor):"")+"</td><td>"+esc(u.bedrooms==null?"":u.bedrooms)+"</td><td>"+esc(u.internal_m2||"")+"</td><td>"+esc(u.terrace_m2||"")+"</td><td>"+eur(u.price_eur)+"</td></tr>"}).join("")+"</table>"}
var pcb="";var pc=r.price_comparison;if(pc&&pc.comparable_average_per_m2_eur){var dp=pc.difference_pct;pcb='<div class="hist"><b>'+T.pc+'</b>'+(pc.opportunity?' <span class="best">'+T.kans+'</span>':"")+'<br>'+esc(T.pcLine.replace("{m}",eur(pc.price_per_m2_eur)).replace("{g}",eur(pc.comparable_average_per_m2_eur)).replace("{n}",pc.comparable_homes).replace("{w}",pc.compared_within||""))+': <b>'+(dp>0?"+":"")+esc(dp)+'%</b> ('+T[pc.verdict==="below_average"?"below":pc.verdict==="above_average"?"above":"around"]+')<br><small>'+T.pcNote+'</small></div>'}
var avb="";var av=r.availability;if(av&&av.units_total){avb='<div class="hist"><b>'+T.av+'</b><br>'+esc(av.available)+" "+T.avFree+" · "+esc(av.reserved)+" "+T.avRes+" · "+esc(av.sold)+" "+T.avSold+" "+T.of+" "+esc(av.units_total)+(av.sold_last_28_days!=null?"<br>"+esc(T.av28.replace("{n}",av.sold_last_28_days)):"")+(av.sell_out_forecast_month?" · "+esc(T.avOut.replace("{m}",av.sell_out_forecast_month)):"")+"</div>"}
var wk="";var bw=r.beach_walk;if(bw&&bw.walk_there_min!=null&&bw.verdict!=="not_walkable"){wk='<div class="hist"><b>'+T.walk+'</b><br>'+esc(T.walkLine.replace("{s}",bw.beach||"").replace("{h}",Math.round(bw.walk_there_min)).replace("{t}",Math.round(bw.walk_back_min)))+"</div>"}
var py="";var pp=r.payment_plan;if(pp&&pp.on_contract_pct!=null){py='<div class="hist"><b>'+T.pay+'</b><br>'+esc(T.payLine.replace("{r}",pp.reservation_fee_eur?eur(pp.reservation_fee_eur):"–").replace("{c}",pp.on_contract_pct).replace("{b}",pp.during_construction_pct||0).replace("{o}",pp.on_completion_pct||0))+(r.makers&&r.makers.developer?"<br>"+T.dev+": "+esc(r.makers.developer):"")+"</div>"}
var hist="";if(r.price_history&&r.price_history.length){hist='<div class="hist"><b>'+T.cut+'</b><br>'+r.price_history.slice(0,4).map(function(h){return esc(h.date)+": "+eur(h.old_price_eur)+" → "+eur(h.new_price_eur)}).join("<br>")+"</div>"}
return '<div class="detail">'+(ph.length?'<div class="gal" style="'+(ph.length<3?"grid-template-columns:1fr;grid-template-rows:1fr":"")+'">'+ph.map(function(u){return img(u,r.title)}).join("")+'</div>':"")+'<div class="bd"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px"><span class="price">'+(dev?'<small>'+T.from+'</small> '+eur(r.price_from_eur):eur(r.price_eur))+(r.price_reduced_from_eur?'<span class="was">'+eur(r.price_reduced_from_eur)+'</span>':"")+'</span>'+BRAND+'</div><div class="ttl">'+esc(r.title)+'</div><div class="loc">'+esc(r.location)+' · '+esc(r.reference)+'</div>'+(dev?"":'<div class="facts">'+facts(r)+(r.terrace_m2?"<span>"+T.terr+" "+num(r.terrace_m2)+" m²</span>":"")+'</div>')+(chips.length?'<div class="chips">'+chips.map(function(c){return'<span class="chip">'+esc(c)+'</span>'}).join("")+'</div>':"")+pcb+avb+wk+py+hist+(r.description?'<div class="desc">'+esc(r.description.slice(0,600))+'</div>':"")+units+'<div class="acts"><button class="pri" data-open="'+esc(r.url)+'">'+T.view+'</button><button data-view="'+esc(r.reference)+'">'+T.viewing+'</button></div></div></div>'}
function compare(sc){var rs=sc.properties||[];if(!rs.length)return'<div class="empty">'+T.none+'</div>';var best=Math.min.apply(null,rs.map(function(r){return r.price_per_m2_eur||1e12}));
function row(label,f){return"<tr><th>"+label+"</th>"+rs.map(function(r){return"<td>"+f(r)+"</td>"}).join("")+"</tr>"}
return head(rs.length,T.homes,T.compared)+'<div class="cmp"><table>'+row("",function(r){return img(r.photo,r.title)})+row("",function(r){return'<div class="ttl" style="white-space:normal">'+esc(r.title)+'</div><div class="loc">'+esc(r.location)+"</div>"})+row(T.price,function(r){return'<span class="p">'+eur(r.price_eur)+"</span>"})+row(T.ppm,function(r){return r.price_per_m2_eur?'<span class="'+(r.price_per_m2_eur===best?"best":"")+'">'+eur(r.price_per_m2_eur)+"</span>":""})+row(T.bedrooms,function(r){return esc(r.bedrooms==null?"":r.bedrooms)})+row(T.built,function(r){return r.built_m2?num(r.built_m2)+" m²":""})+row(T.terr,function(r){return r.terrace_m2?num(r.terrace_m2)+" m²":""})+row(T.plot,function(r){return r.plot_m2?num(r.plot_m2)+" m²":""})+row(T.pool,function(r){return r.pool?T.yes:T.no})+row(T.cut,function(r){return r.price_history&&r.price_history.length?r.price_history.length+"× ("+esc(r.price_history[0].date)+")":"–"})+row("",function(r){return'<button class="pri" data-open="'+esc(r.url)+'">'+T.view+"</button>"})+"</table></div>"}
var CI={nl:{itp:"Overdrachtsbelasting (ITP)",iva:"Btw (IVA)",ajd:"Zegelbelasting (AJD)",notary:"Notaris",registry:"Eigendomsregister",lawyer:"Advocaat (incl. 21% btw)"},es:{itp:"ITP",iva:"IVA",ajd:"AJD",notary:"Notaría",registry:"Registro de la Propiedad",lawyer:"Abogado (IVA incl.)"},de:{itp:"Grunderwerbsteuer (ITP)",iva:"MwSt. (IVA)",ajd:"Stempelsteuer (AJD)",notary:"Notar",registry:"Grundbuch",lawyer:"Anwalt (inkl. 21% MwSt.)"}};
function costs(sc){var it=sc.items||[];return '<div class="head"><h2>'+T.costs+'</h2>'+BRAND+'</div>'+'<div class="detail"><div class="bd">'+(sc.title?'<div class="ttl">'+esc(sc.title)+'</div>':"")+'<div class="loc">'+esc(sc.province||"")+(sc.reference?" · "+esc(sc.reference):"")+(sc.new_build?" · "+T.nb:"")+'</div><div class="price" style="margin:4px 0">'+eur(sc.price_eur)+'</div><table class="units">'+it.map(function(i){return"<tr><td>"+esc((CI[lang]&&CI[lang][i.key])||i.item)+(i.type!=="tax"?' <span class="loc">('+T.est+')</span>':"")+"</td><td>"+(i.rate_pct!=null?esc(i.rate_pct)+"%":"")+"</td><td>"+eur(i.amount_eur)+"</td></tr>"}).join("")+'<tr><th>'+T.total+'</th><th>'+esc(sc.total_costs_pct)+'%</th><th><span class="p">'+eur(sc.total_costs_eur)+'</span></th></tr><tr><th>'+T.allin+'</th><th></th><th><span class="p">'+eur(sc.total_with_price_eur)+'</span></th></tr></table><div class="foot" style="padding:8px 0 0">'+T.costNote+'</div><div class="acts">'+(sc.url?'<button class="pri" data-open="'+esc(sc.url)+'">'+T.view+'</button>':"")+(sc.reference?'<button data-calc="'+esc(sc.reference)+'">'+T.exact+'</button>':"")+'</div></div></div>'}
function render(){if(!data){return}var sc=data.structuredContent||data;var h="";
 if(sc.kind==="comparison")h=compare(sc);else if(sc.kind==="buying_costs")h=costs(sc);else if(sc.results)h=list(sc);else if(sc.reference)h=detail(sc);else h='<div class="empty">'+T.none+'</div>';
 app.innerHTML=h+'<div class="foot">'+T.src+'</div>';size()}
app.addEventListener("click",function(e){var b=e.target.closest("button");if(!b)return;
 if(b.dataset.open)openLink(b.dataset.open);
 else if(b.dataset.calc)say(T.askCalc.replace("{r}",b.dataset.calc));
 else if(b.dataset.view)say(T.askView.replace("{r}",b.dataset.view));
 else if(b.dataset.pick){var r=b.dataset.pick,i=picked.indexOf(r);if(i>=0)picked.splice(i,1);else if(picked.length<6)picked.push(r);render()}
 else if(b.dataset.cmp)say(T.askCmp.replace("{r}",picked.join(", ")))});
window.addEventListener("message",function(ev){if(ev.source!==window.parent)return;var m=ev.data;if(!m||m.jsonrpc!=="2.0")return;
 if(m.id!=null&&pending[m.id]){var f=pending[m.id];delete pending[m.id];f(m.error?null:(m.result||{}));if(m.result&&m.result.hostContext)ctx(m.result.hostContext);return}
 if(m.method==="ui/notifications/tool-result"){data=m.params;render()}
 else if(m.method==="ui/notifications/host-context-changed"){ctx(m.params||{});render()}});
function ctx(c){if(c.theme)document.documentElement.setAttribute("data-theme",c.theme);if(c.locale)setLang(c.locale)}
// Standaard handshake
request("ui/initialize",{protocolVersion:"2026-01-26",appInfo:{name:"wesellhomes-widget",version:"1.0.0"},clientInfo:{name:"wesellhomes-widget",version:"1.0.0"},appCapabilities:{},capabilities:{}}).then(function(r){notify("ui/notifications/initialized",{});if(r&&r.hostContext){ctx(r.hostContext);render()}});
// ChatGPT-terugval
function fromOpenAI(){if(window.openai){if(window.openai.locale)setLang(window.openai.locale);if(window.openai.theme)document.documentElement.setAttribute("data-theme",window.openai.theme);if(window.openai.toolOutput&&!data){data={structuredContent:window.openai.toolOutput};render()}}}
fromOpenAI();window.addEventListener("openai:set_globals",function(){data=null;fromOpenAI()});
window.__wshRender=function(d,l){if(l)setLang(l);data=d;render()};
if("ResizeObserver" in window)new ResizeObserver(size).observe(document.body);
})();
</script></body></html>`;
