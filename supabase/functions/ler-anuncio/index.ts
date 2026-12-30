

// ---- segurança: só as origens do Inmovya (CORS) e, quando exigido, só quem está logado ----
const ORIGENS_OK = /^(https:\/\/inmovya[a-z0-9-]*\.vercel\.app|https:\/\/[a-z0-9-]+\.lovableproject\.com|https?:\/\/localhost(:\d+)?|capacitor:\/\/localhost)$/;
function origemPermitida(req: Request) {
  const o = req.headers.get("Origin") || "";
  return ORIGENS_OK.test(o) ? o : "https://inmovya-main.vercel.app";
}
async function dentroDoLimite(uid: string, funcao: string, max: number): Promise<boolean> {
  if (uid === "servidor") return true;
  try {
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/limite_uso_ok`, {
      method: "POST",
      headers: { apikey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_user: uid, p_funcao: funcao, p_max: max, p_janela_min: 10 }),
    });
    return r.ok ? (await r.json()) !== false : true;
  } catch (_) { return true; }
}
async function usuarioDoPedido(req: Request): Promise<string | null> {
  const tk = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!tk) return null;
  const srv = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (srv && tk === srv) return "servidor";
  try {
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, { headers: { apikey: Deno.env.get("SUPABASE_ANON_KEY") ?? "", Authorization: `Bearer ${tk}` } });
    if (!r.ok) return null;
    const u = await r.json().catch(() => null);
    return u?.id ?? null;
  } catch (_) { return null; }
}
// ---- rotação de chaves do Groq: a chave guardada pode ter várias (separadas por vírgula, uma por conta).
// Cada pedido usa a próxima (divide o uso); se uma bater no limite (429) ou não valer mais, tenta a seguinte.
const _fetchOriginal = globalThis.fetch.bind(globalThis);
let _proximaChave = 0;
globalThis.fetch = (async (entrada: any, init?: any) => {
  const url = typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.toString() : entrada?.url || "";
  if (!/^https:\/\/api\.groq\.com\//.test(url) || !init?.headers) return _fetchOriginal(entrada, init);
  const cab = new Headers(init.headers);
  const chaves = (cab.get("Authorization") || "").replace(/^Bearer\s+/i, "").split(/[,;\s]+/).filter(Boolean);
  if (chaves.length <= 1) return _fetchOriginal(entrada, init);
  let ultima: Response | null = null;
  for (let t = 0; t < chaves.length; t++) {
    const i = (_proximaChave + t) % chaves.length;
    cab.set("Authorization", `Bearer ${chaves[i]}`);
    const r = await _fetchOriginal(entrada, { ...init, headers: cab });
    if (r.status !== 429 && r.status !== 401 && r.status !== 403) { _proximaChave = (i + 1) % chaves.length; return r; }
    ultima = r;
  }
  _proximaChave = (_proximaChave + 1) % chaves.length;
  return ultima!;
}) as typeof fetch;


// ler-anuncio: lê um anúncio de imóvel (QuintoAndar e outros portais) pelo link e devolve os dados
// organizados para a "Apresentação de imóvel" do Inmovya.
// Regra do Estevão: a apresentação nunca mostra a rua nem o link do anúncio — por isso esta função
// NÃO devolve rua, número, CEP nem coordenadas, e limpa a rua da descrição.
const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": 'https://inmovya-main.vercel.app',
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-inmovya-origem",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  'Vary': 'Origin',
};
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

type Anuncio = {
  fonte: string;
  entrega?: string; // "dezembro de 2028" (só imóvel que ainda não está pronto)
  etapa?: string;
  titulo: string;
  tipo: string;
  bairro: string;
  cidade: string;
  uf: string;
  area: number | null;
  quartos: number | null;
  suites: number | null;
  banheiros: number | null;
  vagas: number | null;
  andar: string;
  preco: number | null;
  condominio: number | null;
  iptu: number | null; // por mês
  aluguel: number | null; // aluguel anunciado (se o imóvel também está para alugar)
  descricao: string;
  fotos: { url: string; legenda: string }[];
  comodidades: string[];
  lazer: string[];
  perto: { nome: string; tipo: string }[];
  pertoMetro: boolean;
  mobiliado: boolean | null;
  avisos: string[];
  // só empreendimentos (Órulo): tabela do mês e plantas do projeto
  tabela?: Tabela | null;
  plantas?: { url: string; legenda: string }[];
};
type LinhaPlanta = { tipo: string; quartos: number | null; suites: number | null; banheiros: number | null; vagas: number | null; areaMin: number; areaMax: number; precoMin: number; precoMedio: number; precoMax: number; disponiveis: number; total: number | null };
type Tabela = { mes: string; disponiveis: number; precoMedio: number; m2Medio: number; precoMin: number; precoMax: number; plantas: LinhaPlanta[] };

const vazio = (fonte: string): Anuncio => ({
  fonte, titulo: "", tipo: "", bairro: "", cidade: "", uf: "", area: null, quartos: null, suites: null, banheiros: null,
  vagas: null, andar: "", preco: null, condominio: null, iptu: null, aluguel: null, descricao: "", fotos: [], comodidades: [],
  lazer: [], perto: [], pertoMetro: false, mobiliado: null, avisos: [],
});

const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const s = v.replace(/[^\d,.-]/g, "");
    if (!s) return null;
    const n = Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/\.(?=\d{3}(\D|$))/g, ""));
    return Number.isFinite(n) ? n : null;
  }
  return null;
};
const limpaTexto = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
// tira menções de rua/avenida + número da descrição (o cliente não pode ver o endereço)
const semRua = (s: string, rua?: string) => {
  let t = s;
  if (rua) t = t.split(rua).join("[endereço na visita]");
  return t.replace(/\b(rua|r\.|avenida|av\.|alameda|al\.|travessa|estrada|praça)\s+[A-ZÀ-Ú][^,.;\n]{2,60}?(,\s*n?º?\s*\d+)?(?=[,.;\n]|$)/gi, "[endereço na visita]");
};

const TIPO_PERTO: Record<string, string> = {
  ESTACAO_METRO_OU_TREM: "Metrô/trem", SHOPPING_MALL: "Shopping", HOSPITAL: "Hospital", SCHOOL: "Escola",
  UNIVERSITY_OR_COLLEGE: "Faculdade", PARK: "Parque", SUPERMARKET: "Mercado", GYM: "Academia",
};

function quintoAndar(html: string, avisos: string[]): Anuncio | null {
  const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) return null;
  let h: any;
  try {
    h = JSON.parse(m[1])?.props?.pageProps?.initialState?.house?.houseInfo;
  } catch {
    return null;
  }
  if (!h || !h.id) return null;
  const a = vazio("QuintoAndar");
  const rua = String(h.address?.street || "");
  a.tipo = String(h.type || "");
  a.bairro = String(h.address?.neighborhood || h.region?.name || "");
  a.cidade = String(h.address?.city || h.city || "");
  a.uf = String(h.address?.stateAcronym || "");
  a.area = num(h.area);
  a.quartos = num(h.bedrooms);
  a.suites = num(h.suites);
  a.banheiros = num(h.bathrooms);
  a.vagas = num(h.parkingSpaces);
  if (h.rangeFloor && (h.rangeFloor.min || h.rangeFloor.max)) a.andar = `entre o ${h.rangeFloor.min}º e o ${h.rangeFloor.max}º andar`;
  a.preco = num(h.salePrice);
  a.condominio = num(h.condoPrice);
  a.iptu = num(h.iptu);
  a.aluguel = h.forRent ? num(h.rentPrice) : null;
  a.mobiliado = typeof h.hasFurniture === "boolean" ? h.hasFurniture : null;
  a.descricao = semRua(limpaTexto(String(h.remarks || h.generatedDescription?.text || "")), rua);
  a.fotos = (Array.isArray(h.photos) ? h.photos : [])
    .filter((f: any) => f?.url)
    .map((f: any) => ({ url: `https://www.quintoandar.com.br/img/xlg/${f.url}`, legenda: String(f.subtitle || "") }));
  const sim = (lista: any[]) => (Array.isArray(lista) ? lista : []).filter((x) => x?.value === "SIM" && x?.text).map((x) => String(x.text));
  a.comodidades = Array.from(new Set([...sim(h.amenities), ...sim(h.comfortCommodities), ...sim(h.practicalityCommodities)]));
  a.lazer = sim(h.installations);
  a.perto = (Array.isArray(h.placesNearby) ? h.placesNearby : []).map((p: any) => ({ nome: String(p.name || ""), tipo: TIPO_PERTO[p.type] || "" })).filter((p: any) => p.nome);
  a.pertoMetro = !!h.isNearSubway || a.perto.some((p) => p.tipo === "Metrô/trem");
  const q = a.quartos ? `${a.quartos} ${a.quartos === 1 ? "quarto" : "quartos"}` : "";
  a.titulo = [a.tipo || "Imóvel", q, a.bairro && `em ${a.bairro}`].filter(Boolean).join(" ");
  a.avisos = avisos;
  return a;
}

// Outros portais: dados estruturados (JSON-LD / Open Graph) + leitura do texto da página
function generico(html: string, host: string, avisos: string[]): Anuncio {
  const a = vazio(host.replace(/^www\./, ""));
  const meta = (p: string) => {
    const r = new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]*content=["']([^"']*)["']`, "i").exec(html) ||
      new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${p}["']`, "i").exec(html);
    return r ? limpaTexto(r[1]) : "";
  };
  const ld: any[] = [];
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const j = JSON.parse(m[1].trim());
      const junta = (x: any) => (Array.isArray(x) ? x.forEach(junta) : x && (x["@graph"] ? junta(x["@graph"]) : ld.push(x)));
      junta(j);
    } catch { /* bloco quebrado */ }
  }
  const item = ld.find((x) => /Apartment|House|Residence|Accommodation|Product|RealEstateListing|SingleFamilyResidence|Offer/i.test(String(x?.["@type"] || ""))) || {};
  const oferta = Array.isArray(item.offers) ? item.offers[0] : item.offers || {};
  const end = item.address || item.itemOffered?.address || {};
  const rua = String(end.streetAddress || "");
  a.titulo = limpaTexto(String(item.name || meta("og:title") || (html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? "")));
  a.cidade = String(end.addressLocality || "");
  a.uf = String(end.addressRegion || "");
  a.preco = num(oferta.price ?? item.price);
  a.area = num(item.floorSize?.value ?? item.itemOffered?.floorSize?.value);
  a.quartos = num(item.numberOfRooms ?? item.numberOfBedrooms ?? item.itemOffered?.numberOfRooms);
  a.banheiros = num(item.numberOfBathroomsTotal ?? item.numberOfBathrooms);
  a.descricao = semRua(limpaTexto(String(item.description || meta("og:description") || meta("description"))), rua);

  // texto da página para completar o que faltou
  const texto = limpaTexto(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " "));
  const achar = (rx: RegExp) => {
    const m = rx.exec(texto);
    return m ? num(m[1]) : null;
  };
  a.preco ??= achar(/(?:venda|valor|pre[çc]o)[^R]{0,30}R\$\s*([\d.]{5,})/i) ?? achar(/R\$\s*([\d.]{6,})/);
  a.condominio ??= achar(/condom[íi]nio[^R\d]{0,20}R\$\s*([\d.,]+)/i);
  a.iptu ??= achar(/IPTU[^R\d]{0,20}R\$\s*([\d.,]+)/i);
  a.area ??= achar(/(\d{2,4})\s*m(?:²|2)/i);
  a.quartos ??= achar(/(\d{1,2})\s*(?:quartos?|dormit[óo]rios?|dorms?)/i);
  a.suites ??= achar(/(\d{1,2})\s*su[íi]tes?/i);
  a.banheiros ??= achar(/(\d{1,2})\s*banheiros?/i);
  a.vagas ??= achar(/(\d{1,2})\s*vagas?/i);
  const bairroTitulo = a.titulo.match(/\b(?:em|no|na)\s+([A-ZÀ-Ú][\wÀ-ú ]{2,40}?)(?:,|\s-|\s\||$)/);
  if (bairroTitulo) a.bairro = bairroTitulo[1].trim();

  const fotos = new Set<string>();
  const addFoto = (u: unknown) => {
    const s = String(u || "").trim();
    if (/^https?:\/\//.test(s) && !/logo|icon|sprite|avatar|placeholder|\.svg/i.test(s)) fotos.add(s);
  };
  [].concat(item.image || [], item.photo || [], item.itemOffered?.image || []).forEach((x: any) => addFoto(typeof x === "string" ? x : x?.url || x?.contentUrl));
  addFoto(meta("og:image"));
  for (const m of html.matchAll(/<img[^>]+(?:data-src|src)=["']([^"']+\.(?:jpe?g|webp)(?:\?[^"']*)?)["']/gi)) if (fotos.size < 40) addFoto(m[1]);
  a.fotos = Array.from(fotos).slice(0, 40).map((url) => ({ url, legenda: "" }));
  a.tipo = /casa|sobrado/i.test(a.titulo) ? "Casa" : /studio|st[uú]dio/i.test(a.titulo) ? "Studio" : /apart/i.test(a.titulo) ? "Apartamento" : "";
  a.pertoMetro = /metr[ôo]/i.test(texto.slice(0, 20000));
  a.avisos = [...avisos, "Portal sem leitura dedicada: confira os números antes de gerar o PDF."];
  return a;
}


// Órulo: lê o empreendimento pela página pública do site (igual ao QuintoAndar, sem login)
function objetoEm(t: string, ancora: number): any {
  let d = 0, ini = -1;
  for (let j = ancora - 1; j >= 0; j--) {
    const c = t[j];
    if (c === "}") d++;
    else if (c === "{") { if (d === 0) { ini = j; break; } d--; }
  }
  if (ini < 0) return null;
  let prof = 0, emStr = false;
  for (let j = ini; j < t.length; j++) {
    const c = t[j];
    if (emStr) { if (c === "\\") j++; else if (c === '"') emStr = false; continue; }
    if (c === '"') emStr = true;
    else if (c === "{" || c === "[") prof++;
    else if (c === "}" || c === "]") { prof--; if (!prof) { try { return JSON.parse(t.slice(ini, j + 1)); } catch { return null; } } }
  }
  return null;
}
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const media = (v: number[]) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0);
function montarTabela(unidades: any[], tip: any[]): Tabela | null {
  const disp = unidades.filter((u) => u?.available !== false && !/vendid|reservad|indispon/i.test(String(u?.status || "")) && Number(u?.original_price) > 0 && Number(u?.private_area) > 0);
  const porTip = new Map<string, any>(tip.map((t) => [String(t.id), t]));
  let linhas: LinhaPlanta[] = [];
  let datas: string[] = [];
  if (disp.length) {
    const grupos = new Map<string, any[]>();
    for (const u of disp) {
      const k = u.typology_id != null ? String(u.typology_id) : `${u.type}|${u.bedrooms}|${u.suites}|${u.parking}`;
      (grupos.get(k) || grupos.set(k, []).get(k)!).push(u);
      if (u.updated_at) datas.push(String(u.updated_at));
    }
    linhas = [...grupos.entries()].map(([k, us]) => {
      const t = porTip.get(k) || {};
      const precos = us.map((u) => Number(u.original_price)), areas = us.map((u) => Number(u.private_area));
      return { tipo: String(us[0].type || t.type || "Apartamento"), quartos: us[0].bedrooms ?? t.bedrooms ?? null, suites: us[0].suites ?? t.suites ?? null, banheiros: us[0].bathrooms ?? t.bathrooms ?? null, vagas: us[0].parking ?? t.parking ?? null, areaMin: Math.min(...areas), areaMax: Math.max(...areas), precoMin: Math.min(...precos), precoMedio: Math.round(media(precos)), precoMax: Math.max(...precos), disponiveis: us.length, total: t.total_units ?? null };
    });
  } else {
    // sem a lista de unidades: usa a unidade de referência de cada planta
    linhas = tip.filter((t) => Number(t.original_price) > 0).map((t) => ({ tipo: String(t.type || "Apartamento"), quartos: t.bedrooms ?? null, suites: t.suites ?? null, banheiros: t.bathrooms ?? null, vagas: t.parking ?? null, areaMin: Number(t.private_area) || 0, areaMax: Number(t.private_area) || 0, precoMin: Number(t.original_price), precoMedio: Number(t.original_price), precoMax: Number(t.original_price), disponiveis: Number(t.stock) || 0, total: t.total_units ?? null }));
    datas = tip.map((t) => String(t.updated_at || "")).filter(Boolean);
  }
  if (!linhas.length) return null;
  linhas.sort((x, y) => x.areaMin - y.areaMin || x.precoMin - y.precoMin);
  const base = disp.length ? disp : tip.filter((t) => Number(t.original_price) > 0);
  const precos = base.map((u: any) => Number(u.original_price));
  const m2 = base.map((u: any) => Number(u.original_price) / Number(u.private_area)).filter((x: number) => Number.isFinite(x));
  const ultima = datas.map((d) => d.match(/(\d{2})\/(\d{2})\/(\d{4})/)).filter(Boolean).map((m) => `${m![3]}-${m![2]}`).sort().pop();
  const agora = new Date();
  const mes = ultima ? `${MESES[Number(ultima.slice(5)) - 1]} de ${ultima.slice(0, 4)}` : `${MESES[agora.getMonth()]} de ${agora.getFullYear()}`;
  return { mes, disponiveis: disp.length || linhas.reduce((s, l) => s + l.disponiveis, 0), precoMedio: Math.round(media(precos)), m2Medio: Math.round(media(m2)), precoMin: Math.min(...precos), precoMax: Math.max(...precos), plantas: linhas };
}
async function orulo(id: string): Promise<{ dados?: Anuncio; erro?: string }> {
  const r = await fetch(`https://www.orulo.com.br/empreendimentos/${id}`, { headers: { "User-Agent": UA, Accept: "text/html", "Accept-Language": "pt-BR,pt;q=0.9" } });
  if (!r.ok) return { erro: `A Órulo não abriu esse empreendimento (código ${r.status}).` };
  const html = await r.text();
  const t = [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)].map((m) => { try { return JSON.parse('"' + m[1] + '"'); } catch { return ""; } }).join("");
  const ancora = t.indexOf(`"orulo_url":"https://www.orulo.com.br/buildings/${id}"`);
  const b: any = ancora >= 0 ? objetoEm(t, ancora) : null;
  if (!b) return { erro: "Não consegui ler os dados desse empreendimento na Órulo. Preencha à mão." };
  const a = vazio("Órulo");
  const tip: any[] = Array.isArray(b.typologies) ? b.typologies : [];
  const comEstoque = tip.filter((x) => Number(x.stock) > 0 && Number(x.original_price) > 0);
  const base = comEstoque.length ? comEstoque : tip.filter((x) => Number(x.original_price) > 0);
  const maisBarata = base.sort((x, y) => Number(x.original_price) - Number(y.original_price))[0];
  a.titulo = String(b.name || "Empreendimento");
  a.tipo = String(maisBarata?.type || (Number(b.min_bedrooms) <= 1 ? "Studio" : "Apartamento"));
  a.bairro = String(b.address?.area || "");
  a.cidade = String(b.address?.city || "");
  a.uf = String(b.address?.state || "");
  // preço cheio da tabela (nunca o valor com desconto) da unidade mais barata
  a.preco = num(maisBarata?.original_price) ?? num(b.min_price);
  a.area = num(maisBarata?.private_area) ?? num(b.min_area);
  a.quartos = num(maisBarata?.bedrooms) ?? num(b.min_bedrooms);
  a.suites = num(maisBarata?.suites) ?? num(b.min_suites);
  a.banheiros = num(maisBarata?.bathrooms) ?? num(b.min_bathrooms);
  a.vagas = num(maisBarata?.parking) ?? num(b.min_parking);
  a.condominio = num(b.min_condominium_value);
  a.iptu = num(b.min_urban_land_tax_value);
  a.aluguel = num(b.min_rental_price);
  a.descricao = semRua(limpaTexto(String(b.description || "")), b.address?.street ? String(b.address.street) : undefined).slice(0, 3000);
  // fotos: a lista pública de imagens do empreendimento (a mesma que o site mostra)
  const fotos = new Map<string, string>();
  try {
    const ri = await fetch(`https://www.orulo.com.br/api/portal/buildings/${id}/images?dimensions[]=1024x1024`, { headers: { "User-Agent": UA, Accept: "application/json", Referer: `https://www.orulo.com.br/empreendimentos/${id}` } });
    const ji: any = ri.ok ? await ri.json().catch(() => null) : null;
    for (const x of (ji?.images || []) as any[]) if (x?.["1024x1024"]) fotos.set(String(x["1024x1024"]), String(x.description || "").replace(/^\d{2,3}\s+/, ""));
  } catch { /* segue só com a foto principal */ }
  // plantas (implantação, pavimento tipo, plantas das unidades) também entram, no fim
  try {
    const rp = await fetch(`https://www.orulo.com.br/api/portal/buildings/${id}/floor_plans?dimensions[]=1024x1024`, { headers: { "User-Agent": UA, Accept: "application/json", Referer: `https://www.orulo.com.br/empreendimentos/${id}` } });
    const jp: any = rp.ok ? await rp.json().catch(() => null) : null;
    a.plantas = ((jp?.floor_plans || []) as any[]).filter((x) => x?.["1024x1024"]).map((x) => ({ url: String(x["1024x1024"]), legenda: String(x.description || "").replace(/^\d{2,3}\s+/, "").trim() || "Planta" })).slice(0, 24);
  } catch { /* sem plantas */ }
  // tabela do mês: todas as unidades disponíveis, pelo preço cheio (sem desconto)
  try {
    const ru = await fetch(`https://www.orulo.com.br/api/portal/v2/buildings/${id}/units`, { headers: { "User-Agent": UA, Accept: "application/json", Referer: `https://www.orulo.com.br/empreendimentos/${id}` } });
    const ju: any = ru.ok ? await ru.json().catch(() => null) : null;
    a.tabela = montarTabela(((ju?.units || []) as any[]), tip);
  } catch { a.tabela = montarTabela([], tip); }
  if (a.tabela?.precoMin) a.preco = a.tabela.precoMin;
  if (!fotos.size && b.default_image?.["1024x1024"]) fotos.set(String(b.default_image["1024x1024"]), String(b.default_image.description || ""));
  a.fotos = [...fotos].slice(0, 50).map(([url, legenda]) => ({ url, legenda }));
  const feats = [...(b.features || []), ...((b.building_features || []) as any[]).map((x) => x?.name), ...((b.unit_features || []) as any[]).map((x) => (typeof x === "string" ? x : x?.name))].map((x) => String(x || "")).filter(Boolean);
  const unicos = [...new Set(feats)];
  a.lazer = unicos.filter((x) => /piscina|academia|fitness|sal[aã]o|churrasq|playground|brinquedo|quadra|sauna|spa|coworking|rooftop|gourmet|pet|bicic|jogos|cinema|lavander|jardim|solarium/i.test(x)).slice(0, 14);
  a.comodidades = unicos.filter((x) => !a.lazer.includes(x)).slice(0, 14);
  a.pertoMetro = /metr[ôo]/i.test(`${a.descricao} ${unicos.join(" ")}`);
  const etapa = String(b.stage || b.status || "");
  a.etapa = etapa;
  a.entrega = dataEntrega(b.opening_date);
  a.avisos = [
    `Empreendimento ${etapa ? `(${etapa}) ` : ""}da Órulo: valores "a partir de", da unidade mais barata, pelo preço cheio da tabela${b.opening_date ? ` · entrega ${String(b.opening_date).slice(3)}` : ""}.`,
    a.tabela ? `Tabela de ${a.tabela.mes}: ${a.tabela.disponiveis} unidades disponíveis, ${a.tabela.plantas.length} plantas${a.plantas?.length ? ` e ${a.plantas.length} imagens de planta` : ""} (página "Plantas e valores" da apresentação).` : "",
    "Os valores da Órulo saem da tabela do mês e podem mudar: confira com a incorporadora antes de enviar.",
  ].filter(Boolean);
  return { dados: a };
}

// "31/12/2028" ou "2028-12-31" → "dezembro de 2028"
function dataEntrega(v: any): string {
  const t = String(v || "").trim();
  let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/), mes = 0, ano = 0;
  if (m) { mes = Number(m[2]); ano = Number(m[3]); }
  else if ((m = t.match(/^(\d{4})-(\d{1,2})/))) { ano = Number(m[1]); mes = Number(m[2]); }
  else if ((m = t.match(/^(\d{1,2})\/(\d{4})$/))) { mes = Number(m[1]); ano = Number(m[2]); }
  return mes >= 1 && mes <= 12 && ano > 2000 ? `${MESES[mes - 1]} de ${ano}` : "";
}

// ---------- comparativo de mercado: imóveis parecidos (QuintoAndar + Órulo) e a rentabilidade de aluguel do bairro ----------
const semAcento = (s: string) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const slugQA = (s: string) => semAcento(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const VIZ: Record<string, string[]> = {
  brooklin: ["Campo Belo", "Vila Olímpia", "Moema"], "campo belo": ["Brooklin", "Moema"], moema: ["Vila Nova Conceição", "Campo Belo", "Indianópolis"],
  "vila olimpia": ["Itaim Bibi", "Brooklin"], "itaim bibi": ["Vila Olímpia", "Pinheiros"], pinheiros: ["Vila Madalena", "Itaim Bibi"],
  "vila madalena": ["Pinheiros", "Sumarezinho"], perdizes: ["Pompeia", "Sumaré"], pompeia: ["Perdizes", "Vila Romana"],
  paraiso: ["Vila Mariana", "Bela Vista"], "vila mariana": ["Paraíso", "Saúde"], "bela vista": ["Consolação", "Paraíso"],
  consolacao: ["Bela Vista", "Higienópolis"], "jardim paulista": ["Cerqueira César", "Bela Vista"], "santo amaro": ["Jardim Marajoara", "Chácara Santo Antônio"],
  "vila clementino": ["Vila Mariana", "Moema"], saude: ["Vila Mariana", "Jabaquara"], tatuape: ["Anália Franco", "Mooca"], mooca: ["Tatuapé", "Ipiranga"],
  ipiranga: ["Vila Mariana", "Sacomã", "Cambuci"], "alto do ipiranga": ["Ipiranga", "Vila Mariana", "Saúde"], butanta: ["Pinheiros", "Rio Pequeno"],
  lapa: ["Vila Leopoldina", "Pompeia"], "santa cecilia": ["Higienópolis", "Barra Funda"], republica: ["Santa Cecília", "Consolação"],
};
// a Órulo escreve o bairro do jeito do cadastro ("Brooklin Novo", "Brooklin Paulista", "Chácara Santo Antônio (Zona Sul)"),
// o QuintoAndar usa outros nomes: tenta o nome como veio, o nome sem o complemento e os apelidos conhecidos
const APELIDO_QA: Record<string, string[]> = {
  "brooklin novo": ["Brooklin"], "brooklin paulista": ["Brooklin"], "brooklin velho": ["Brooklin"], "cidade moncoes": ["Cidade Monções", "Brooklin"],
  "jardim das acacias": ["Brooklin", "Campo Belo"], "vila cordeiro": ["Brooklin", "Campo Belo"], "itaim": ["Itaim Bibi"], "jardim paulistano": ["Jardim Paulistano", "Pinheiros"],
  "cerqueira cesar": ["Cerqueira César", "Jardim Paulista"], "jardim america": ["Jardim América", "Jardim Paulista"], "jardim europa": ["Jardim Europa", "Jardim Paulista"],
  "vila nova conceicao": ["Vila Nova Conceição", "Moema"], "indianopolis": ["Indianópolis", "Moema"], "planalto paulista": ["Planalto Paulista", "Moema"],
  "chacara santo antonio": ["Chácara Santo Antônio", "Santo Amaro"], "jardim marajoara": ["Jardim Marajoara", "Santo Amaro"], "vila andrade": ["Vila Andrade", "Morumbi"],
  "vila leopoldina": ["Vila Leopoldina", "Lapa"], "agua branca": ["Água Branca", "Perdizes"], "barra funda": ["Barra Funda", "Santa Cecília"],
};
function nomesQA(bairro: string): string[] {
  const limpo = String(bairro || "").replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+/g, " ").trim();
  const base = limpo.replace(/\s+(novo|nova|velho|velha|paulista|alto|baixo)$/i, "").trim();
  const lista = [limpo, ...(APELIDO_QA[semAcento(limpo)] || []), base, ...(APELIDO_QA[semAcento(base)] || [])].filter(Boolean);
  const vistos = new Set<string>();
  return lista.filter((n) => { const k = slugQA(n); if (vistos.has(k)) return false; vistos.add(k); return true; }).slice(0, 3);
}
async function paginaQA(url: string): Promise<any[]> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html", "Accept-Language": "pt-BR" } });
    if (!r.ok) return [];
    const m = (await r.text()).match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    return m ? Object.values<any>(JSON.parse(m[1])?.props?.pageProps?.initialState?.houses || {}) : [];
  } catch {
    return [];
  }
}
const pct = (v: number[], p: number) => { if (!v.length) return 0; const s = [...v].sort((a, b) => a - b); const i = (s.length - 1) * p; const lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };
function semForaDaCurva<T>(l: T[], valor: (x: T) => number): T[] {
  const v = l.map(valor).filter((x) => Number.isFinite(x) && x > 0);
  if (v.length < 4) return l;
  const med = pct(v, 0.5);
  return l.filter((x) => { const y = valor(x); return y >= med * 0.65 && y <= med * 1.5; });
}
async function comparaveis(c: any) {
  const bairro = String(c?.bairro || "").trim();
  const preco = Number(c?.preco) || 0, area = Number(c?.area) || 0;
  const studio = /studio|kitnet|loft/i.test(`${c?.tipo || ""} ${c?.titulo || ""}`) || (!!area && area < 32 && (Number(c?.quartos) || 1) <= 1);
  const dorms = studio ? 1 : c?.quartos != null && Number(c.quartos) > 0 ? Number(c.quartos) : null;
  // lançamento / obra: compara com outros lançamentos e obras (a régua do investidor), e só depois com prontos
  const lancamento = !!c?.empreendimento;
  if (!bairro || !preco) return { comparaveis: [], mercado: null };
  const min = Math.round(preco * 0.7 / 1000) * 1000, max = Math.round(preco * 1.35 / 1000) * 1000;
  const faixa = `/de-${Math.max(50000, min)}-a-${max}-venda`;
  const q = dorms && !studio ? `/${dorms}-quartos` : "";
  const achados = new Map<string, any>();
  const juntar = (l: any[]) => l.forEach((h) => h?.id && h.forSale && h.salePrice && achados.set(String(h.id), h));
  const ehStudioQA = (h: any) => /studio|kitnet|loft/i.test(String(h.type || "")) || (Number(h.area) < 32 && Number(h.bedrooms ?? 1) <= 1);
  // mesmo perfil de verdade: mesma tipologia (studio com studio, 2 dorms. com 2 dorms.), metragem parecida (±25%) e preço parecido
  // mobiliado com mobiliado, vazio com vazio (o aluguel e o preço mudam muito); sem informação no anúncio, passa
  const mobAlvo: boolean | null = typeof c?.mobiliado === "boolean" ? c.mobiliado : null;
  const mobQA = (h: any): boolean | null => (typeof h.hasFurniture === "boolean" ? h.hasFurniture : typeof h.isFurnished === "boolean" ? h.isFurnished : /semi.?mobiliad/i.test(String(h.title || "")) ? null : /mobiliad/i.test(String(h.title || "")) ? true : null);
  const mesmoMob = (h: any) => mobAlvo === null || mobQA(h) === null || mobQA(h) === mobAlvo;
  let folga = 0.2; // metragem: ±20% (sobe para ±30% só se faltar opção)
  const mesmoPerfil = (quartos: number, ehStudio: boolean, ar: number) => {
    if (studio !== ehStudio) return false;
    if (dorms && !studio && quartos !== dorms) return false;
    if (area && ar && Math.abs(ar - area) / area > folga) return false;
    return true;
  };
  const parecido = (h: any) => {
    const ar = Number(h.area || 0), p = Number(h.salePrice || 0);
    if (!ar || !p || p < min || p > max) return false;
    if (!mesmoPerfil(Number(h.bedrooms), ehStudioQA(h), ar)) return false;
    if (!mesmoMob(h)) return false;
    if (Math.abs(p - preco) < 1000 && Math.abs(ar - area) < 1) return false; // o próprio imóvel
    return true;
  };
  const nomes = nomesQA(bairro);
  const vizinhos = (VIZ[semAcento(nomes[0] || bairro)] || nomes.map((n) => VIZ[semAcento(n)]).find(Boolean) || []).filter((v) => !nomes.some((n) => slugQA(n) === slugQA(v)));
  const doBairro = (h: any) => nomes.some((n) => semAcento(h.neighbourhood || h.regionName || "").includes(semAcento(n)) || semAcento(n).includes(semAcento(h.neighbourhood || "zz")));
  (await Promise.all(nomes.flatMap((n) => [`${faixa}${q}`, faixa].map((s) => paginaQA(`https://www.quintoandar.com.br/comprar/imovel/${slugQA(n)}-sao-paulo-sp-brasil${s}`))))).forEach(juntar);
  let iguais = [...achados.values()].filter(parecido);
  if (iguais.length < 3 && area) { folga = 0.3; iguais = [...achados.values()].filter(parecido); folga = 0.2; }
  // bairro vizinho só entra se o próprio bairro não tiver o suficiente
  if (iguais.filter(doBairro).length < 3 && vizinhos.length) {
    (await Promise.all(vizinhos.slice(0, 2).map((v) => paginaQA(`https://www.quintoandar.com.br/comprar/imovel/${slugQA(v)}-sao-paulo-sp-brasil${faixa}${q}`)))).forEach(juntar);
    iguais = [...achados.values()].filter(parecido);
  }
  iguais = semForaDaCurva(iguais, (h) => Number(h.salePrice) / Number(h.area));
  // rentabilidade de aluguel que o próprio QuintoAndar calcula para cada anúncio (aluguel ÷ preço, ao mês)
  const rendas = iguais.map((h) => Number(h.yield)).filter((y) => y > 0.001 && y < 0.03);
  const m2 = iguais.map((h) => Number(h.salePrice) / Number(h.area)).filter((x) => Number.isFinite(x) && x > 1000);
  const distancia = (ar: number, p: number, mesmoBairro: boolean) => (area && ar ? Math.abs(ar - area) / area : 0) + Math.abs(p - preco) / preco + (mesmoBairro ? 0 : 0.6);
  const prontos = iguais
    .map((h) => ({ h, d: distancia(Number(h.area), Number(h.salePrice), doBairro(h)) }))
    .sort((x, y) => x.d - y.d)
    .map(({ h }) => ({
      fonte: "QuintoAndar",
      titulo: `${ehStudioQA(h) ? "Studio" : h.bedrooms ? `${h.bedrooms} ${h.bedrooms === 1 ? "dorm." : "dorms."}` : "Apartamento"} · ${h.neighbourhood || h.regionName || bairro}`,
      bairro: String(h.neighbourhood || h.regionName || ""),
      preco: Number(h.salePrice), area: Number(h.area) || null, quartos: h.bedrooms ?? null, vagas: h.parkingSpots ?? null,
      m2: Number(h.area) ? Math.round(Number(h.salePrice) / Number(h.area)) : null,
      renda: Number(h.yield) > 0 ? Number(h.yield) : null,
      foto: h.banner ? `https://www.quintoandar.com.br/img/med/${h.banner}` : null,
      situacao: "Pronto",
      mobiliado: mobQA(h),
    }));
  // lançamentos e obras da Órulo no mesmo perfil (mesmo bairro primeiro)
  let novos: any[] = [];
  try {
    const p = new URLSearchParams({ state: "SP", city: "São Paulo", min_price: String(min), max_price: String(max) });
    const areasOrulo = [bairro, ...nomes, ...(iguais.filter(doBairro).length < 3 || lancamento ? vizinhos.slice(0, 2) : [])];
    [...new Set(areasOrulo)].forEach((n) => p.append("area[]", n));
    if (dorms) p.append("bedrooms[]", String(dorms));
    const r = await fetch(`https://www.orulo.com.br/api/elastic?${p}`, { method: "POST", body: "{}", headers: { "User-Agent": UA, Accept: "application/json", "Content-Type": "application/json", Origin: "https://www.orulo.com.br", Referer: "https://www.orulo.com.br/empreendimentos" } });
    const j: any = r.ok ? await r.json().catch(() => null) : null;
    const nomeAtual = semAcento(String(c?.titulo || "")).slice(0, 12);
    const noBairro = (b: any) => nomes.some((n) => semAcento(String(b.address?.area || "")).includes(semAcento(n)) || semAcento(n).includes(semAcento(String(b.address?.area || "zz"))));
    novos = ((j?.buildings || []) as any[])
      .filter((b) => Number(b.min_price) > 50000 && (!nomeAtual || !semAcento(String(b.name || "")).startsWith(nomeAtual)))
      .filter((b) => {
        const a1 = Number(b.min_area) || 0, a2 = Number(b.max_area) || a1;
        const ehSt = /studio/i.test(String(b.name || "")) || (a2 > 0 && a2 < 32);
        if (studio !== ehSt && !(studio && Number(b.min_bedrooms) <= 1)) return false;
        if (dorms && !studio && !(Number(b.min_bedrooms) <= dorms && Number(b.max_bedrooms || b.min_bedrooms) >= dorms)) return false;
        if (area && a1 && (a2 < area * 0.75 || a1 > area * 1.25)) return false;
        return !/usado/i.test(String(b.stage || b.status || ""));
      })
      .map((b) => ({ b, d: distancia(Number(b.min_area), Number(b.min_price), noBairro(b)) }))
      .sort((x, y) => x.d - y.d)
      .map(({ b }) => ({
        fonte: "Órulo",
        titulo: String(b.name || "Empreendimento").replace(/\s*-\s*(residencial|nr|breve lan[cç]amento)\s*$/i, ""),
        bairro: String(b.address?.area || ""),
        preco: Number(b.min_price), area: Number(b.min_area) || null, quartos: dorms ?? b.min_bedrooms ?? null, vagas: b.min_parking ?? null,
        m2: Number(b.price_per_private_square_meter) || (b.min_area ? Math.round(Number(b.min_price) / Number(b.min_area)) : null),
        renda: null,
        foto: b.default_image?.["520x280"] || b.default_image?.["1024x1024"] || null,
        situacao: String(b.stage || b.status || "Lançamento"),
      }));
  } catch { /* sem Órulo */ }
  // lançamento: até 4 lançamentos/obras + 2 prontos de referência. Imóvel pronto: até 6 prontos (+ novos se faltar)
  const escolhidos = lancamento
    ? [...novos.slice(0, 4), ...prontos.slice(0, 6 - Math.min(4, novos.length))].slice(0, 6)
    : [...prontos.slice(0, 6), ...novos.slice(0, Math.max(0, 3 - prontos.length))].slice(0, 6);
  escolhidos.forEach((x) => x.fonte === "Órulo" && x.m2 && m2.push(x.m2));
  // imóveis para ALUGAR no mesmo perfil (mesma região, tamanho e dormitórios): quanto se cobra de aluguel por perto
  const valorAluguel = (h: any) => Number(h.rentPrice ?? h.rent ?? h.rentValue ?? 0);
  const alugueisAchados = new Map<string, any>();
  const juntarAluguel = (l: any[]) => l.forEach((h) => h?.id && valorAluguel(h) > 300 && alugueisAchados.set(String(h.id), h));
  const parecidoAluguel = (h: any) => {
    const ar = Number(h.area || 0);
    if (!ar) return false;
    return mesmoPerfil(Number(h.bedrooms), ehStudioQA(h), ar) && mesmoMob(h);
  };
  const urlAluguel = (b: string) => `https://www.quintoandar.com.br/alugar/imovel/${slugQA(b)}-sao-paulo-sp-brasil${q}`;
  (await Promise.all(nomes.map((n) => paginaQA(urlAluguel(n))))).forEach(juntarAluguel);
  let paraAlugar = [...alugueisAchados.values()].filter(parecidoAluguel);
  if (paraAlugar.length < 3 && area) { folga = 0.3; paraAlugar = [...alugueisAchados.values()].filter(parecidoAluguel); folga = 0.2; }
  if (paraAlugar.filter(doBairro).length < 3 && vizinhos.length) {
    (await Promise.all(vizinhos.slice(0, 2).map((v) => paginaQA(urlAluguel(v))))).forEach(juntarAluguel);
    paraAlugar = [...alugueisAchados.values()].filter(parecidoAluguel);
  }
  // fora da curva (mobiliado de temporada, erro de anúncio): só fica quem está perto do R$/m² típico
  // régua: aluguel normal fica entre ~0,3% e 1,2% ao mês do valor de um imóvel igual (ajustado pela metragem)
  const regua = (h: any) => { const ar = Number(h.area) || area || 1; const valorIgual = preco * (area ? ar / area : 1); const pctMes = valorAluguel(h) / valorIgual; return pctMes >= 0.003 && pctMes <= 0.012; };
  paraAlugar = semForaDaCurva(paraAlugar.filter(regua), (h) => valorAluguel(h) / Number(h.area));
  const valoresAluguel = paraAlugar.map(valorAluguel);
  const aluguelM2 = paraAlugar.map((h) => valorAluguel(h) / Number(h.area)).filter((x) => Number.isFinite(x) && x > 0);
  const alugueis = paraAlugar
    .map((h) => ({ h, d: (area ? Math.abs(Number(h.area) - area) / area : 0) + (doBairro(h) ? 0 : 0.6) }))
    .sort((x, y) => x.d - y.d)
    .slice(0, 6)
    .map(({ h }) => ({
      fonte: "QuintoAndar",
      titulo: `${ehStudioQA(h) ? "Studio" : h.bedrooms ? `${h.bedrooms} ${h.bedrooms === 1 ? "dorm." : "dorms."}` : "Apartamento"} · ${h.neighbourhood || h.regionName || bairro}`,
      bairro: String(h.neighbourhood || h.regionName || ""),
      preco: 0,
      aluguel: valorAluguel(h),
      condominio: Number(h.condoPrice ?? h.condominium ?? 0) || null,
      area: Number(h.area) || null, quartos: h.bedrooms ?? null, vagas: h.parkingSpots ?? null,
      m2: Number(h.area) ? Math.round((valorAluguel(h) / Number(h.area)) * 10) / 10 : null,
      renda: null,
      foto: h.banner ? `https://www.quintoandar.com.br/img/med/${h.banner}` : null,
      situacao: "Para alugar",
      mobiliado: mobQA(h),
    }));
  const mes = (() => { const d = new Date(); return `${MESES[d.getMonth()]} de ${d.getFullYear()}`; })();
  const temAluguel = valoresAluguel.length >= 3;
  const mercado = rendas.length >= 3 || m2.length >= 3 || temAluguel
    ? {
      bairro, mes, anuncios: iguais.length, comRenda: rendas.length, rendaP25: rendas.length >= 3 ? pct(rendas, 0.25) : null, rendaP50: rendas.length >= 3 ? pct(rendas, 0.5) : null, rendaP75: rendas.length >= 3 ? pct(rendas, 0.75) : null, m2Medio: m2.length ? Math.round(m2.reduce((s, x) => s + x, 0) / m2.length) : null, m2P25: m2.length >= 3 ? Math.round(pct(m2, 0.25)) : null, m2P75: m2.length >= 3 ? Math.round(pct(m2, 0.75)) : null,
      paraAlugar: valoresAluguel.length,
      aluguelP25: temAluguel ? Math.round(pct(valoresAluguel, 0.25)) : null, aluguelP50: temAluguel ? Math.round(pct(valoresAluguel, 0.5)) : null, aluguelP75: temAluguel ? Math.round(pct(valoresAluguel, 0.75)) : null,
      aluguelMedio: temAluguel ? Math.round(valoresAluguel.reduce((s, x) => s + x, 0) / valoresAluguel.length) : null,
      aluguelM2: aluguelM2.length >= 3 ? Math.round(pct(aluguelM2, 0.5) * 10) / 10 : null,
    }
    : null;
  return { comparaveis: escolhidos, alugueis, mercado };
}

function hostProibido(host: string) {
  return /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[?::1\]?$)/i.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host.endsWith(".internal") || host.endsWith(".local");
}

// ---------- "adicionar ao material": link de notícia, manchete ou texto que o corretor cola ----------
async function extraMaterial(bruto: string) {
  const texto = String(bruto || "").trim().slice(0, 4000);
  const achou = texto.match(/https?:\/\/\S+/i);
  if (!achou) {
    const linhas = texto.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    return { tipo: "texto", titulo: (linhas[0] || "").slice(0, 160), resumo: linhas.slice(1).join(" ").slice(0, 600), fonte: "", data: "", imagem: null, link: "" };
  }
  const url = achou[0].replace(/[),.;]+$/, "");
  let u: URL;
  try { u = new URL(url); } catch { return { erro: "Link inválido." }; }
  if (hostProibido(u.hostname)) return { erro: "Esse link não pode ser lido." };
  const doSlug = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() || "").replace(/\.\w+$/, "").replace(/[-_]+/g, " ").replace(/\b\d{6,}\b/g, "").trim();
  const site = u.hostname.replace(/^www\./, "");
  try {
    const r = await fetch(u.toString(), { headers: { "User-Agent": UA, Accept: "text/html", "Accept-Language": "pt-BR,pt;q=0.9" }, redirect: "follow" });
    const html = r.ok ? (await r.text()).slice(0, 2_000_000) : "";
    const meta = (p: string) => {
      const m = new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${p}["'][^>]*content=["']([^"']*)["']`, "i").exec(html) || new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name|itemprop)=["']${p}["']`, "i").exec(html);
      return m ? limpaTexto(m[1]) : "";
    };
    let ld: any = {};
    for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
      try {
        const j = JSON.parse(m[1].trim());
        const lista = [j, ...(Array.isArray(j) ? j : []), ...(j?.["@graph"] || [])].flat();
        const art = lista.find((x: any) => /Article|NewsArticle|BlogPosting|Report/i.test(String(x?.["@type"] || "")));
        if (art) { ld = art; break; }
      } catch { /* bloco quebrado */ }
    }
    const titulo = limpaTexto(String(ld.headline || meta("og:title") || meta("twitter:title") || (html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? "") || doSlug)).replace(/\s+[|\-–]\s+[^|\-–]{2,40}$/, "");
    const resumo = limpaTexto(String(ld.description || meta("og:description") || meta("description") || "")).slice(0, 400);
    const img = (() => { const i = ld.image; const v = typeof i === "string" ? i : Array.isArray(i) ? (typeof i[0] === "string" ? i[0] : i[0]?.url) : i?.url; return String(v || meta("og:image") || meta("twitter:image") || ""); })();
    const imagem = /^https?:\/\//.test(img) ? img : img.startsWith("/") ? `${u.origin}${img}` : null;
    const fonte = limpaTexto(String(ld.publisher?.name || meta("og:site_name") || site));
    const dataBruta = String(ld.datePublished || meta("article:published_time") || meta("datePublished") || "");
    const d = dataBruta ? new Date(dataBruta) : null;
    const data = d && !isNaN(d.getTime()) ? `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}` : "";
    if (!titulo) return { erro: "Não consegui ler esse link. Cole a manchete como texto." };
    return { tipo: "noticia", titulo: titulo.slice(0, 200), resumo, fonte, data, imagem, link: u.toString() };
  } catch {
    return doSlug ? { tipo: "noticia", titulo: doSlug.slice(0, 200), resumo: "", fonte: site, data: "", imagem: null, link: u.toString() } : { erro: "Não consegui abrir esse link." };
  }
}

// ---------- contexto do material adicional: por que essa notícia importa para ESTE imóvel ----------
const REGIAO_RX = /metr[ôo]|linha \d|esta[çc][ãa]o|monotrilho|trem|corredor|ônibus|onibus|avenida|obra|parque|shopping|hospital|escola|faculdade|universidade|com[ée]rcio|restaurante|seguran[çc]a|mobilidade|infraestrutura|revitaliza|morar|bairro|vizinhan|lazer|museu|prefeitura|plano diretor|zoneamento/i;
const MERCADO_RX = /pre[çc]o|valoriz|m²|metro quadrado|aluguel|loca[çc][ãa]o|rentab|investi|juros|selic|financiamento|lan[çc]amento|vendas|demanda|procura|fipezap|mercado imobili|incorporador|estoque|infla[çc][ãa]o|ipca/i;
function contextoPadrao(x: any, im: any) {
  const t = `${x?.titulo || ""} ${x?.resumo || ""}`;
  const mercado = MERCADO_RX.test(t) && !(/metr[ôo]|esta[çc][ãa]o|linha \d/i.test(t));
  const investe = im?.objetivo !== "moradia";
  const ehMetro = /metr[ôo]|linha \d|esta[çc][ãa]o|monotrilho|trem/i.test(t);
  const contexto = ehMetro
    ? investe ? "Transporte sobre trilhos perto do imóvel costuma aumentar a procura por aluguel e sustentar a valorização da região." : "Mais transporte por perto significa deslocamentos mais rápidos no dia a dia e valoriza a região onde você vai morar."
    : mercado
      ? investe ? "Ajuda a entender o momento do mercado e reforça a conta de rentabilidade e valorização apresentada neste material." : "Mostra o momento do mercado e ajuda a entender por que este é um bom momento para comprar."
      : investe ? "Uma região bem servida e em transformação atrai inquilinos e tende a valorizar o imóvel ao longo do tempo." : "Mostra como é o dia a dia por perto: estrutura, serviços e qualidade de vida para quem vai morar ali.";
  return { secao: mercado ? "mercado" : "regiao", contexto };
}
async function contextoIA(req: Request, x: any, im: any) {
  const base = contextoPadrao(x, im);
  try {
    const auth = req.headers.get("Authorization") || "";
    const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY");
    if (!auth || !url || !anon) return base;
    const rc = await fetch(`${url}/rest/v1/ia_config?select=groq_key,modelo&limit=1`, { headers: { apikey: anon, Authorization: auth } });
    const cfg: any = rc.ok ? (await rc.json())?.[0] : null;
    const chave = String(cfg?.groq_key || "").trim();
    if (!chave) return base;
    const imovel = [im?.tipo || "imóvel", im?.bairro ? `no bairro ${im.bairro}` : "", im?.cidade ? `(${im.cidade})` : ""].filter(Boolean).join(" ");
    const pedido = `Imóvel do material: ${imovel}. Objetivo do cliente: ${im?.objetivo === "moradia" ? "morar" : "investir (renda de aluguel e valorização)"}.
Conteúdo que o corretor quer colocar no material:
Título: ${String(x?.titulo || "").slice(0, 300)}
Resumo: ${String(x?.resumo || "").slice(0, 700)}
Fonte: ${String(x?.fonte || "")}

Responda só com JSON: {"secao":"regiao" ou "mercado","contexto":"1 ou 2 frases, até 240 caracteres, falando com o cliente (você), explicando por que isso importa para ESTE imóvel e para o objetivo dele"}.
Regras: português correto (concordância verbal e nominal); tom consultivo, sem exagero e sem promessa de resultado; NÃO invente números, datas, distâncias, nomes ou fatos que não estejam no título/resumo; se o conteúdo fala de um bairro vizinho ou maior, trate como "a região" sem dizer distância; "regiao" = localização, transporte, obras, serviços, comércio, qualidade de vida; "mercado" = preços, valorização, aluguel, demanda, juros, lançamentos.`;
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: String(cfg?.modelo || "llama-3.3-70b-versatile"), temperature: 0.3, max_tokens: 300, response_format: { type: "json_object" }, messages: [{ role: "system", content: "Você é um corretor de imóveis sênior em São Paulo montando um material para o cliente. Responda só com JSON." }, { role: "user", content: pedido }] }),
    });
    if (!r.ok) return base;
    const j: any = JSON.parse((await r.json())?.choices?.[0]?.message?.content || "{}");
    const contexto = limpaTexto(String(j?.contexto || "")).slice(0, 300);
    return { secao: j?.secao === "mercado" ? "mercado" : j?.secao === "regiao" ? "regiao" : base.secao, contexto: contexto || base.contexto, ia: !!contexto };
  } catch {
    return base;
  }
}

// ---------- região: centro do bairro (para o mapa) e lugares próximos pesquisados no OpenStreetMap ----------
// Só o bairro (nunca a rua): o mapa mostra a região e o endereço fica para a visita.
const distM = (a: number, b: number, c: number, d: number) => { const R = 6371000, r = Math.PI / 180; const x = (d - b) * r * Math.cos(((a + c) / 2) * r), y = (c - a) * r; return Math.round(Math.sqrt(x * x + y * y) * R); };
async function regiao(q: any) {
  const bairro = String(q?.bairro || "").trim(), cidade = String(q?.cidade || "São Paulo").trim(), uf = String(q?.uf || "SP").trim();
  if (!bairro) return { erro: "sem bairro" };
  const ua = { "User-Agent": "Inmovya/1.0 (apresentacao de imoveis; contato via inmovya-main.vercel.app)", "Accept-Language": "pt-BR" };
  // limita a busca à área da cidade (senão "Vila Nair, São Paulo" cai em outra cidade do estado)
  const SP_CAIXA = { s: -24.01, n: -23.35, w: -46.83, e: -46.36 };
  const nomin = async (params: string) => {
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&${params}`, { headers: ua });
      const j: any = r.ok ? await r.json().catch(() => []) : [];
      return j?.[0] || null;
    } catch { return null; }
  };
  const photon = async (t: string, cx?: any) => {
    try {
      const bb = cx ? `&bbox=${cx.w},${cx.s},${cx.e},${cx.n}` : "";
      const r = await fetch(`https://photon.komoot.io/api/?limit=1&lang=default&q=${encodeURIComponent(t)}${bb}`, { headers: ua });
      const f: any = r.ok ? (await r.json().catch(() => null))?.features?.[0] : null;
      return f ? { lat: Number(f.geometry.coordinates[1]), lon: Number(f.geometry.coordinates[0]), extent: f.properties?.extent } : null;
    } catch { return null; }
  };
  let caixa: any = /^s[ãa]o paulo$/i.test(cidade) ? SP_CAIXA : null;
  if (!caixa) {
    const c1 = await nomin(`city=${encodeURIComponent(cidade)}&state=${encodeURIComponent(uf)}`);
    if (c1?.boundingbox) caixa = { s: Number(c1.boundingbox[0]), n: Number(c1.boundingbox[1]), w: Number(c1.boundingbox[2]), e: Number(c1.boundingbox[3]) };
    else { const c2 = await photon(`${cidade} ${uf} Brasil`); if (c2?.extent) caixa = { w: c2.extent[0], n: c2.extent[1], e: c2.extent[2], s: c2.extent[3] }; }
  }
  const dentro = (p: any) => !caixa || (p.lat >= caixa.s && p.lat <= caixa.n && p.lon >= caixa.w && p.lon <= caixa.e);
  let centro: any = null;
  const n1 = await nomin(`q=${encodeURIComponent(`${bairro}, ${cidade}`)}${caixa ? `&viewbox=${caixa.w},${caixa.n},${caixa.e},${caixa.s}&bounded=1` : ""}`);
  if (n1) centro = { lat: Number(n1.lat), lon: Number(n1.lon) };
  if (!centro || !dentro(centro)) {
    const p1 = await photon(`${bairro} ${cidade}`, caixa);
    centro = p1 && dentro(p1) ? { lat: p1.lat, lon: p1.lon } : null;
  }
  if (!centro) return { erro: "bairro não encontrado" };
  const R = 1600;
  const consulta = `[out:json][timeout:20];(
    node(around:${R},${centro.lat},${centro.lon})["railway"="station"];
    node(around:${R},${centro.lat},${centro.lon})["public_transport"="station"]["subway"="yes"];
    nwr(around:${R},${centro.lat},${centro.lon})["shop"="mall"];
    nwr(around:${R},${centro.lat},${centro.lon})["shop"="supermarket"]["name"];
    nwr(around:${R},${centro.lat},${centro.lon})["leisure"="park"]["name"];
    nwr(around:${R},${centro.lat},${centro.lon})["amenity"="hospital"]["name"];
    nwr(around:${R},${centro.lat},${centro.lon})["amenity"="school"]["name"];
    nwr(around:${R},${centro.lat},${centro.lon})["amenity"="university"]["name"];
  );out center tags 400;`;
  let elementos: any[] = [];
  for (const host of ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]) {
    try {
      const r = await fetch(host, { method: "POST", headers: { ...ua, "Content-Type": "application/x-www-form-urlencoded" }, body: `data=${encodeURIComponent(consulta)}` });
      if (r.ok) { elementos = (await r.json())?.elements || []; break; }
    } catch { /* tenta o outro */ }
  }
  const tipoDe = (t: any) =>
    t.railway === "station" || t.subway === "yes" ? "Metrô/trem"
    : t.shop === "mall" ? "Shopping"
    : t.shop === "supermarket" ? "Mercado"
    : t.leisure === "park" ? "Parque"
    : t.amenity === "hospital" ? "Hospital"
    : t.amenity === "university" ? "Faculdade"
    : t.amenity === "school" ? "Escola" : "";
  const vistos = new Set<string>();
  const lugares = elementos
    .map((e) => {
      const t = e.tags || {}, lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
      let nome = String(t.name || "").trim();
      const tipo = tipoDe(t);
      if (!nome || !tipo || lat == null) return null;
      if (tipo === "Metrô/trem" && !/^(esta[çc][ãa]o|metr[ôo])/i.test(nome)) nome = `Estação ${nome}`;
      return { nome, tipo, m: distM(centro.lat, centro.lon, Number(lat), Number(lon)) };
    })
    .filter((x): x is { nome: string; tipo: string; m: number } => !!x)
    .sort((a, b) => a.m - b.m)
    .filter((x) => { const k = `${x.tipo}|${semAcento(x.nome)}`; if (vistos.has(k)) return false; vistos.add(k); return true; });
  const MAX: Record<string, number> = { "Metrô/trem": 3, Shopping: 2, Mercado: 3, Parque: 2, Hospital: 2, Escola: 3, Faculdade: 2 };
  const conta: Record<string, number> = {};
  const perto = lugares.filter((x) => (conta[x.tipo] = (conta[x.tipo] || 0) + 1) <= (MAX[x.tipo] || 2)).map(({ nome, tipo }) => ({ nome, tipo }));
  const metro = lugares.find((x) => x.tipo === "Metrô/trem");
  return { centro, perto, pertoMetro: !!metro && metro.m <= 1200 };
}

Deno.serve(async (req) => {
  CORS['Access-Control-Allow-Origin'] = origemPermitida(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const __uid = await usuarioDoPedido(req);
  if (!__uid) return new Response(JSON.stringify({ error: 'Faça login no Inmovya' }), { status: 401, headers: { ...CORS, 'Content-Type': 'application/json' } });
  if (!(await dentroDoLimite(__uid, 'ler-anuncio', 120))) return new Response(JSON.stringify({ error: 'Muitos pedidos seguidos. Espere alguns minutos.' }), { status: 429, headers: { ...CORS, 'Content-Type': 'application/json' } });
  const responder = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  try {
    const corpo = await req.json();
    const { url } = corpo;
    // proxy de foto (para o PDF): só imagens de portais/CDNs conhecidos, devolvidas como data URL
    if (corpo?.proxy) {
      const pu = new URL(String(corpo.proxy));
      if (!/^https?:$/.test(pu.protocol) || hostProibido(pu.hostname)) return responder({ ok: false, erro: "host não permitido" }, 400);
      const ri = await fetch(pu.toString(), { headers: { "User-Agent": UA } });
      const tipo = ri.headers.get("content-type") || "";
      if (!ri.ok || !/^image\//.test(tipo)) return responder({ ok: false, erro: `foto indisponível (${ri.status})` });
      const buf = new Uint8Array(await ri.arrayBuffer());
      if (buf.length > 8_000_000) return responder({ ok: false, erro: "foto grande demais" });
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return responder({ ok: true, dataUrl: `data:${tipo};base64,${btoa(bin)}` });
    }
    // algo a mais para o material (notícia, manchete, texto)
    if (corpo?.extra) {
      const r: any = await extraMaterial(String(corpo.extra));
      if (r.erro) return responder({ ok: false, erro: r.erro });
      const cx = await contextoIA(req, r, corpo.imovel || {});
      return responder({ ok: true, extra: { ...r, secao: cx.secao, contexto: cx.contexto } });
    }
    // só o contexto (imagem enviada, ou "refazer contexto")
    if (corpo?.contexto) return responder({ ok: true, ...(await contextoIA(req, corpo.contexto.extra || {}, corpo.contexto.imovel || {})) });
    // região: centro do bairro + lugares próximos (quando o anúncio não traz)
    if (corpo?.regiao) { const r: any = await regiao(corpo.regiao); return responder(r.erro ? { ok: false, erro: r.erro } : { ok: true, ...r }); }
    // comparativo de mercado para a apresentação
    if (corpo?.comparaveis) return responder({ ok: true, ...(await comparaveis(corpo.comparaveis)) });
    let u: URL;
    try {
      u = new URL(String(url || "").trim());
    } catch {
      return responder({ ok: false, erro: "Link inválido. Copie o endereço completo do anúncio (começa com https://)." }, 400);
    }
    if (!/^https?:$/.test(u.protocol) || hostProibido(u.hostname)) return responder({ ok: false, erro: "Esse link não é de um anúncio." }, 400);
    const mOr = /(^|\.)orulo\.com\.br$/.test(u.hostname) && u.pathname.match(/\/(?:buildings|empreendimentos)\/(\d+)/);
    if (mOr) {
      const r = await orulo(mOr[1]);
      return responder(r.dados ? { ok: true, dados: r.dados } : { ok: false, erro: r.erro });
    }
    // QuintoAndar: o link do celular/compartilhar às vezes vem sem "/comprar" — tanto faz, a página traz os dados
    const r = await fetch(u.toString(), { headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "pt-BR,pt;q=0.9" }, redirect: "follow" });
    if (!r.ok) return responder({ ok: false, erro: `O portal recusou a leitura (código ${r.status}). Tente de novo ou preencha à mão.` }, 200);
    const html = (await r.text()).slice(0, 4_000_000);
    const host = new URL(r.url || u.toString()).hostname;
    const avisos: string[] = [];
    const dados = /quintoandar\.com\.br$/.test(host) ? quintoAndar(html, avisos) || generico(html, host, avisos) : generico(html, host, avisos);
    if (!dados.preco && !dados.area && !dados.fotos.length) {
      return responder({ ok: false, erro: "Não achei os dados do imóvel nessa página (o portal pode exigir login ou bloquear leitura). Preencha à mão." }, 200);
    }
    return responder({ ok: true, dados });
  } catch (e) {
    return responder({ ok: false, erro: `Não consegui ler o anúncio: ${(e as Error).message}` }, 200);
  }
});
