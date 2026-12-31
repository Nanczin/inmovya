// inmovya-midia: transcreve áudios/vídeos (Whisper no Groq) e descreve fotos (modelo de visão no Groq)
// das conversas do WhatsApp, com a chave grátis do Groq do próprio Estevão. Guarda em midia_texto.
import { createClient } from "jsr:@supabase/supabase-js@2";

// ---- segurança: só as origens do Inmovya (CORS) e, quando exigido, só quem está logado ----
const ORIGENS_OK = /^(https:\/\/inmovya[a-z0-9-]*\.vercel\.app|https:\/\/[a-z0-9-]+\.lovableproject\.com|https?:\/\/localhost(:\d+)?|capacitor:\/\/localhost)$/;
function origemPermitida(req: Request) {
  const o = req.headers.get("Origin") || "";
  return ORIGENS_OK.test(o) ? o : "https://inmovya-main.vercel.app";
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



const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": 'https://inmovya-main.vercel.app',
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  'Vary': 'Origin',
};
const responder = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

const b64ParaBytes = (b64: string) => {
  const bin = atob(b64.replace(/^data:[^,]*,/, ""));
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
};
const EXT: Record<string, string> = { "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "m4a", "audio/wav": "wav", "audio/webm": "webm", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };

async function transcrever(chave: string, b64: string, mime: string) {
  const tipo = (mime || "audio/ogg").split(";")[0].trim();
  const fd = new FormData();
  fd.append("file", new Blob([b64ParaBytes(b64)], { type: tipo }), `midia.${EXT[tipo] || (tipo.startsWith("video") ? "mp4" : "ogg")}`);
  fd.append("model", "whisper-large-v3-turbo");
  fd.append("language", "pt");
  fd.append("response_format", "json");
  fd.append("prompt", "Conversa de WhatsApp com corretor de imóveis em São Paulo: apartamento, studio, dormitórios, vaga, entrada, financiamento, investimento, aluguel.");
  const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${chave}` }, body: fd });
  const j = await r.json().catch(() => null);
  if (r.status === 429) return { erro: "O limite grátis do Groq para áudios encheu agora. Tente em alguns minutos." };
  if (!r.ok) return { erro: j?.error?.message || `Groq respondeu ${r.status}` };
  const t = String(j?.text || "").trim();
  return { texto: t || "(áudio sem fala)" };
}

const VISAO_PREF = ["qwen/qwen3.8-27b", "meta-llama/llama-4-scout-17b-16e-instruct", "meta-llama/llama-4-maverick-17b-128e-instruct"];
let visaoCache: { lista: string[]; em: number } | null = null;
async function modelosVisao(chave: string): Promise<string[]> {
  if (visaoCache && Date.now() - visaoCache.em < 30 * 60000) return visaoCache.lista;
  const r = await fetch("https://api.groq.com/openai/v1/models", { headers: { Authorization: `Bearer ${chave}` } });
  const j = await r.json().catch(() => null);
  const ids: string[] = (j?.data || []).map((m: any) => String(m.id));
  const extra = ids.filter((id) => !VISAO_PREF.includes(id) && /vision|-vl|llama-4|qwen3\.[5-9]|qwen3\.\d+-|gemma-3|pixtral|llava/i.test(id));
  const lista = [...VISAO_PREF.filter((m) => ids.includes(m)), ...extra];
  visaoCache = { lista, em: Date.now() };
  return lista;
}
async function descrever(chave: string, b64: string, mime: string, legenda = "") {
  const url = b64.startsWith("data:") ? b64 : `data:${(mime || "image/jpeg").split(";")[0]};base64,${b64}`;
  const lista = await modelosVisao(chave);
  if (!lista.length) return { erro: "A sua conta do Groq não tem nenhum modelo que lê imagens agora." };
  let erro = "";
  for (const modelo of lista.slice(0, 3)) {
    for (const oculto of [true, false]) {
      const corpo: any = {
        model: modelo,
        temperature: 0.2,
        max_tokens: 700,
        messages: [{ role: "user", content: [
          { type: "text", text: `Um cliente mandou esta imagem no WhatsApp para um corretor de imóveis${legenda ? ` (legenda: "${legenda}")` : ""}. Em português, em no máximo 3 frases curtas, diga o que ela mostra e o que importa para a venda. Se for print, documento, planta, tabela ou anúncio, copie os dados principais (valores, metragem, bairro, nomes de empreendimento, datas). Não invente nada.` },
          { type: "image_url", image_url: { url } },
        ] }],
      };
      if (oculto) corpo.reasoning_format = "hidden";
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", { method: "POST", headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
      const j = await r.json().catch(() => null);
      if (r.status === 429) return { erro: "O limite grátis do Groq encheu agora. Tente em alguns minutos." };
      if (r.ok) {
        const t = String(j?.choices?.[0]?.message?.content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
        return { texto: t || "(não consegui descrever)" };
      }
      erro = j?.error?.message || `Groq respondeu ${r.status}`;
      if (oculto && /reasoning/i.test(erro)) continue; // modelo sem esse ajuste: tenta sem
      break;
    }
  }
  return { erro };
}

// ---- book do projeto (PDF da incorporadora): a IA olha as páginas (até 4 por vez) e diz o que cada uma mostra
const TIPOS_BOOK = "capa | fachada | foto_area_comum | foto_apartamento | planta | implantacao | localizacao | tabela_precos | ficha_tecnica | texto | outro";
function jsonDe(t: string): any {
  const limpo = t.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/```json|```/g, "");
  const i = limpo.indexOf("{"), j = limpo.lastIndexOf("}");
  try { return i >= 0 ? JSON.parse(limpo.slice(i, j + 1)) : null; } catch { return null; }
}
async function classificarPaginas(chave: string, imagens: string[], textos: string[], inicio: number) {
  const lista = await modelosVisao(chave);
  if (!lista.length) return { erro: "A sua conta do Groq não tem nenhum modelo que lê imagens agora." };
  const pedido = `Estas são ${imagens.length} páginas (na ordem, começando na página ${inicio}) do book de vendas de um empreendimento imobiliário em São Paulo.
Para CADA página diga o que ela mostra. Tipos: ${TIPOS_BOOK}.
- "planta": desenho da planta de um apartamento/unidade (vista de cima, com cômodos).
- "implantacao": desenho do terreno/condomínio inteiro visto de cima, com as áreas de lazer numeradas.
- "fachada": perspectiva do prédio por fora. "foto_area_comum": piscina, academia, salão, rooftop, lobby etc. "foto_apartamento": sala, cozinha, quarto, varanda do decorado.
- "localizacao": mapa ou texto sobre a região. "ficha_tecnica": quadro com dados (terreno, torres, andares, unidades, vagas, entrega, arquitetura, construtora).
Em "dados", copie os números e nomes visíveis que importam (nome do empreendimento, metragens, dormitórios, suítes, vagas, entrega, construtora/incorporadora, itens de lazer, preços). Não invente.
${textos.some((t) => t) ? `Texto que já veio no PDF de cada página:\n${textos.map((t, k) => `Página ${inicio + k}: ${t ? t.slice(0, 700) : "(sem texto)"}`).join("\n")}\n` : ""}
Responda só JSON: {"paginas":[{"pagina":${inicio},"tipo":"...","legenda":"título curto em português para o cliente (ex.: Piscina adulto, Planta 2 dorms. 68 m²)","dados":"..."}]}`;
  let erro = "";
  for (const modelo of lista.slice(0, 3)) {
    for (const oculto of [true, false]) {
      const corpo: any = { model: modelo, temperature: 0.1, max_tokens: 1800, messages: [{ role: "user", content: [{ type: "text", text: pedido }, ...imagens.map((u) => ({ type: "image_url", image_url: { url: u } }))] }] };
      if (oculto) corpo.reasoning_format = "hidden";
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", { method: "POST", headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
      const j = await r.json().catch(() => null);
      if (r.status === 429) return { erro: "limite", espera: Number(r.headers.get("retry-after")) || 20 };
      if (r.ok) {
        const js = jsonDe(String(j?.choices?.[0]?.message?.content || ""));
        const ps = Array.isArray(js?.paginas) ? js.paginas : [];
        if (ps.length) return { paginas: ps };
        erro = "a IA não devolveu a lista das páginas";
        break;
      }
      erro = `${modelo}: ${j?.error?.message || `Groq respondeu ${r.status}`}`;
      console.error("book_paginas", r.status, erro);
      if (oculto && /reasoning/i.test(erro)) continue;
      break;
    }
  }
  // o modelo não aceitou várias imagens juntas: manda uma por vez
  if (imagens.length > 1) {
    const juntas: any[] = [];
    for (let k = 0; k < imagens.length; k++) {
      const r1: any = await classificarPaginas(chave, [imagens[k]], [textos[k] || ""], inicio + k);
      if (r1.erro === "limite") return r1;
      if (r1.paginas?.[0]) juntas.push({ ...r1.paginas[0], pagina: inicio + k });
    }
    if (juntas.length) return { paginas: juntas };
  }
  return { erro };
}


// documento (matrícula, certidão, contrato, alvará…): a IA transcreve o texto de cada página escaneada
async function transcreverDocumento(chave: string, imagens: string[], inicio: number) {
  const lista = await modelosVisao(chave);
  const pedido = `São ${imagens.length} página(s) de um documento imobiliário (matrícula, certidão, contrato, alvará, registro de incorporação, contrato de SCP…), da página ${inicio} em diante.
Transcreva FIELMENTE o texto de cada página, em português, mantendo números, datas, nomes de empresas, cartório, número da matrícula, áreas, averbações e registros (R.1, AV.2…). Não resuma e não invente; se um trecho estiver ilegível, escreva [ilegível].
NÃO transcreva CPF, RG, estado civil nem endereço residencial de pessoas físicas: troque por [dado pessoal].
Responda só JSON: {"paginas":[{"pagina":${inicio},"texto":"..."}]}`;
  let erro = "";
  for (const modelo of lista.slice(0, 3)) {
    const corpo: any = { model: modelo, temperature: 0, max_tokens: 3500, messages: [{ role: "user", content: [{ type: "text", text: pedido }, ...imagens.map((u) => ({ type: "image_url", image_url: { url: u } }))] }] };
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", { method: "POST", headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
    const j = await r.json().catch(() => null);
    if (r.status === 429) return { erro: "limite", espera: Number(r.headers.get("retry-after")) || 20 };
    if (r.ok) {
      const txt = String(j?.choices?.[0]?.message?.content || "");
      const js = jsonDe(txt);
      const ps = Array.isArray(js?.paginas) ? js.paginas : [];
      if (ps.length) return { paginas: ps };
      if (txt.trim()) return { paginas: [{ pagina: inicio, texto: txt.trim() }] };
      erro = "a IA não devolveu o texto";
      break;
    }
    erro = `${modelo}: ${j?.error?.message || `Groq respondeu ${r.status}`}`;
    console.error("documento_paginas", r.status, erro);
  }
  return { erro };
}

Deno.serve(async (req) => {
  CORS['Access-Control-Allow-Origin'] = origemPermitida(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const auth = req.headers.get("Authorization") || "";
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: u } = await sb.auth.getUser();
    if (!u?.user) return responder({ ok: false, erro: "Faça login no Inmovya." }, 401);
    const c = await req.json().catch(() => ({}));
    if (c.acao === "book_paginas") {
      const { data: cfgB } = await sb.from("ia_config").select("groq_key").maybeSingle();
      const chaveB = String(cfgB?.groq_key || "").trim();
      if (!chaveB) return responder({ ok: false, erro: "Ligue a Inmovya IA com a chave do Groq (Configurações)." });
      const imgs = (Array.isArray(c.imagens) ? c.imagens : []).slice(0, 5).map(String);
      if (!imgs.length) return responder({ ok: false, erro: "Sem páginas." });
      const r: any = await classificarPaginas(chaveB, imgs, (Array.isArray(c.textos) ? c.textos : []).map(String), Number(c.inicio) || 1);
      if (r.erro === "limite") return responder({ ok: false, limite: true, espera: r.espera });
      return responder(r.paginas ? { ok: true, paginas: r.paginas } : { ok: false, erro: r.erro || "Não consegui ler as páginas." });
    }
    if (c.acao === "documento_paginas") {
      const { data: cfgD } = await sb.from("ia_config").select("groq_key").maybeSingle();
      const chaveD = String(cfgD?.groq_key || "").trim();
      if (!chaveD) return responder({ ok: false, erro: "Ligue a Inmovya IA com a chave do Groq (Configurações)." });
      const imgs = (Array.isArray(c.imagens) ? c.imagens : []).slice(0, 3).map(String);
      if (!imgs.length) return responder({ ok: false, erro: "Sem páginas." });
      const r: any = await transcreverDocumento(chaveD, imgs, Number(c.inicio) || 1);
      if (r.erro === "limite") return responder({ ok: false, limite: true, espera: r.espera });
      return responder(r.paginas ? { ok: true, paginas: r.paginas } : { ok: false, erro: r.erro || "Não consegui ler o documento." });
    }
    const msgId = String(c.msg_id || "");
    if (msgId) {
      const { data: ja } = await sb.from("midia_texto").select("texto").eq("msg_id", msgId).maybeSingle();
      if (ja?.texto) return responder({ ok: true, texto: ja.texto, cache: true });
    }
    const b64 = String(c.b64 || "");
    if (!b64) return responder({ ok: false, erro: "Sem a mídia." });
    if (b64.length > 26 * 1024 * 1024) return responder({ ok: false, erro: "Arquivo grande demais (máximo ~19 MB)." });
    const { data: cfg } = await sb.from("ia_config").select("groq_key").maybeSingle();
    const chave = String(cfg?.groq_key || "").trim();
    if (!chave) return responder({ ok: false, erro: "Ligue a Inmovya IA com a chave do Groq (Copiloto → Leads analisados)." });
    const mime = String(c.mime || "");
    const ehImagem = c.acao === "descrever" || mime.startsWith("image/");
    const r = ehImagem ? await descrever(chave, b64, mime, String(c.legenda || "")) : await transcrever(chave, b64, mime);
    if (!r.texto) return responder({ ok: false, erro: r.erro || "Não consegui." });
    if (msgId) await sb.from("midia_texto").upsert({ user_id: u.user.id, msg_id: msgId, chat_id: c.chat || null, lead_id: c.lead_id || null, tipo: c.tipo || (ehImagem ? "image" : "ptt"), texto: r.texto }, { onConflict: "user_id,msg_id" });
    return responder({ ok: true, texto: r.texto });
  } catch (e) {
    return responder({ ok: false, erro: (e as Error).message });
  }
});
