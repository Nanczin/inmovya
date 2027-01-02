// openwa-webhook: recebe as mensagens do WhatsApp que o OpenWA (rodando no PC do Estevão) manda.
// Guarda cada mensagem, junta no histórico do lead (uma linha por dia), e quando o lead escreve
// a Inmovya IA lê a conversa: avança a etapa (20→50→70) e deixa
// a etiqueta do WhatsApp pendente para a extensão trocar.
// Gerado a partir de inmovya-ia (REGRAS/FORMATO/Groq) — ao mudar lá, copie para cá.
import { createClient } from "jsr:@supabase/supabase-js@2";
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



const ok = (b: unknown = { ok: true }, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });

const REGRAS = `Você é a Inmovya IA, assistente de um corretor de imóveis de São Paulo (Estevão), que atende principalmente investidores.
Etapas do funil (use exatamente estes nomes):
- "20%": primeiro contato; o lead ainda não foi qualificado ou ainda não recebeu material.
- "50%": QUALIFICADO. Só quando: (1) o lead já recebeu material E (2) o próprio LEAD informou o VALOR (ticket máximo ou entrada disponível) E (3) pelo menos mais DOIS destes: objetivo (investimento/moradia), região, dormitórios/tipo, vaga, planta ou pronto. Perguntar preço, pedir valores ou dizer só "investimento no Brooklin" NÃO qualifica: fica em 20%.
- "70%": NEGOCIAÇÃO. Só quando: visita marcada ou feita, OU o lead pediu proposta/simulação de uma UNIDADE ESPECÍFICA que escolheu, OU mandou/está mandando documentos. Dúvida geral sobre fluxo de pagamento, "precisa ser à vista?", pedir tabela ou condições NÃO é negociação: fica em 50%.
- "Fechado": venda fechada (assinou, pagou sinal/ato, confirmou a compra).
Qualificação que o corretor busca: objetivo (investimento ou moradia), dormitórios, vaga, região, ticket (valor máximo), entrada disponível, planta ou pronto, prazo.
IMPORTANTE — quem disse o quê: só o que o LEAD escreveu conta para a etapa e para o perfil. Mensagens do CORRETOR (perguntas, materiais, fichas, simulações, propostas e esteiras enviadas) NÃO são respostas do lead: nunca tire objetivo, região, ticket ou entrada do texto do corretor.
Lead que não respondeu nada fica na etapa em que está (ou 20%). Na dúvida, fique na etapa menor. Nunca pule etapa: de 20% só vai para 50%. No "motivo", cite a frase do LEAD que justifica a etapa.
Regras das mensagens sugeridas: escreva como o corretor, espelhando o jeito de escrever do lead (formal/informal, tamanho, emojis); curta (no máximo 3 frases);
SEMPRE termine com uma pergunta inteligente que leve o cliente a um próximo passo; nunca cite descontos, bônus ou "novo valor" (só o preço cheio);
nunca mande link de anúncio nem a rua/endereço exato (endereço só no agendamento da visita); respeite prazos, condições e o que o lead pediu (ex.: "me chama em janeiro").
Seja objetivo e honesto: se a conversa não traz informação, diga que não traz. Responda SEMPRE em português do Brasil e SOMENTE com JSON válido.`;

const FORMATO = `Responda neste JSON:
{"etapa":"20%|50%|70%|Fechado","confianca":0.0,"motivo":"por que essa etapa, citando o que o lead disse",
"temperatura":"quente|morno|frio","prioridade":1,"resumo":"2 frases sobre o momento do lead",
"proximo_passo":"a ação mais útil para o corretor agora","mensagem_sugerida":"texto pronto para o corretor revisar e enviar (ou vazio se não for hora de mandar nada)",
"objecoes":["..."],"perfil":{"objetivo":"investimento|moradia|","dorms":null,"vagas":null,"regioes":["bairros citados"],"ticket_max":null,"entrada":null,"planta_ou_pronto":"planta|pronto|tanto faz|","prazo":""},
"precisa_imoveis":false}
prioridade: 5 = trabalhar hoje sem falta … 1 = pode esperar. precisa_imoveis = true se o lead está buscando opções e já dá para procurar (tem região ou ticket).
Valores em reais como número inteiro (ex.: 650000). Se não souber, null ou "".`;

// modelos em ordem de preferência (os grandes primeiro); usa o primeiro que a conta do Groq tiver
const PREFERIDOS = ["openai/gpt-oss-120b", "llama-3.3-70b-versatile", "moonshotai/kimi-k2-instruct", "meta-llama/llama-4-maverick-17b-128e-instruct", "qwen/qwen3-32b", "meta-llama/llama-4-scout-17b-16e-instruct", "openai/gpt-oss-20b", "llama-3.1-8b-instant"];
const cacheModelos = new Map<string, { lista: string[]; em: number }>();
async function modelosDaConta(chave: string): Promise<string[] | { erro: string }> {
  const c = cacheModelos.get(chave);
  if (c && Date.now() - c.em < 30 * 60000) return c.lista;
  const r = await fetch("https://api.groq.com/openai/v1/models", { headers: { Authorization: `Bearer ${chave}` } });
  const j = await r.json().catch(() => null);
  if (r.status === 401) return { erro: "A chave do Groq não foi aceita. Confira se colou a chave inteira (começa com gsk_)." };
  if (!r.ok) return { erro: `Groq respondeu ${r.status}: ${j?.error?.message || "sem detalhe"}` };
  const ids: string[] = (j?.data || []).filter((m: any) => m?.active !== false).map((m: any) => String(m.id));
  const lista = [...PREFERIDOS.filter((m) => ids.includes(m)), ...ids.filter((m) => !PREFERIDOS.includes(m) && !/whisper|tts|guard|playai|compound|prompt/i.test(m))];
  cacheModelos.set(chave, { lista, em: Date.now() });
  return lista;
}


// registro de uso (tokens) — cada resposta do Groq soma no ia_uso; os limites vêm dos cabeçalhos
let registrarUso: ((modelo: string, uso: any, limites: any) => Promise<unknown>) | null = null;
function limitesDe(h: Headers) {
  const n = (k: string) => (h.get(k) != null ? Number(h.get(k)) : null);
  return { req_dia_limite: n("x-ratelimit-limit-requests"), req_dia_restante: n("x-ratelimit-remaining-requests"), tok_min_limite: n("x-ratelimit-limit-tokens"), tok_min_restante: n("x-ratelimit-remaining-tokens"), reset_req: h.get("x-ratelimit-reset-requests"), reset_tok: h.get("x-ratelimit-reset-tokens") };
}
function anotarUso(modelo: string, j: any, h: Headers) {
  if (!registrarUso || !j?.usage) return;
  const p = registrarUso(modelo, j.usage, limitesDe(h)).catch((e) => console.error("uso:", e?.message));
  // @ts-ignore EdgeRuntime existe no Supabase: segura a função viva até gravar
  try { EdgeRuntime.waitUntil(p); } catch { /* ok */ }
}

async function chamarGroq(chave: string, _modelo: string, mensagens: { role: string; content: string }[], maxTokens = 1600): Promise<any> {
  const lista = await modelosDaConta(chave);
  if (!Array.isArray(lista)) { console.error("groq modelos:", lista.erro); return { erro: lista.erro }; }
  if (!lista.length) return { erro: "A sua conta do Groq não tem nenhum modelo de texto liberado." };
  let ultimoErro = "";
  for (const modelo of lista.slice(0, 4)) {
    for (const comJson of [true, false]) {
      const corpo: any = { model: modelo, messages: mensagens, temperature: 0.2, max_tokens: maxTokens };
      if (comJson) corpo.response_format = { type: "json_object" };
      if (/gpt-oss/.test(modelo)) corpo.reasoning_effort = "low"; // modelo que "pensa" antes: pensa pouco, responde rápido
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
        body: JSON.stringify(corpo),
      });
      if (r.status === 429) return { erro: "limite", espera: Number(r.headers.get("retry-after")) || 20 };
      if (r.status === 401) return { erro: "A chave do Groq não foi aceita. Confira se colou a chave inteira (começa com gsk_)." };
      const j = await r.json().catch(() => null);
      if (r.ok) anotarUso(modelo, j, r.headers);
      if (!r.ok) {
        ultimoErro = `${modelo}: ${j?.error?.message || `Groq respondeu ${r.status}`}`;
        console.error("groq erro:", ultimoErro);
        const msg = String(j?.error?.message || "").toLowerCase();
        if (comJson && /json|response_format|format/.test(msg)) continue; // tenta o mesmo modelo sem o modo JSON
        break; // tenta o próximo modelo
      }
      const txt = String(j?.choices?.[0]?.message?.content || "").replace(/<think>[\s\S]*?<\/think>/g, "");
      try {
        return { json: JSON.parse(txt), uso: j?.usage, modelo };
      } catch {
        const m = txt.match(/\{[\s\S]*\}/);
        if (m) try { return { json: JSON.parse(m[0]), uso: j?.usage, modelo }; } catch { /* segue */ }
        ultimoErro = `${modelo}: respondeu fora do formato`;
        console.error("groq formato:", txt.slice(0, 300));
      }
    }
  }
  return { erro: `A IA não respondeu (${ultimoErro || "sem detalhe"}).` };
}


// trava: a IA não pode avançar a etapa sem resposta do lead (ela às vezes lê a mensagem do corretor como se fosse do lead)
function corrigirEtapa(a: any, mensagens: any[], etapaAtual: string) {
  if (!a || typeof a !== "object") return a;
  const doLead = (mensagens || []).filter((m: any) => m.quem === "lead" && String(m.texto || "").trim().length > 1);
  const atual = /^P\d+$/i.test(etapaAtual || "") ? "20%" : ["20%", "50%", "70%", "75%", "Fechado"].includes(etapaAtual) ? etapaAtual.replace("75%", "70%") : "20%";
  const ORD: Record<string, number> = { "20%": 1, "50%": 2, "70%": 3, Fechado: 4 };
  const pedida = String(a.etapa || "").replace("75%", "70%");
  if (!doLead.length) {
    a.etapa = atual;
    a.confianca = 0;
    a.motivo = "O lead ainda não respondeu nesta conversa — a etapa fica como está.";
    a.perfil = {};
    a.temperatura = "frio";
    a.prioridade = Math.min(Number(a.prioridade) || 1, 2);
    return a;
  }
  let teto = doLead.length >= 2 ? 4 : 2; // com 1 resposta só, no máximo 50%
  // um passo por vez: de 20% só vai para 50% (nunca direto para 70%)
  teto = Math.min(teto, (ORD[atual] || 1) + 1);
  const nova = ORD[pedida] ? Math.min(ORD[pedida], Math.max(teto, ORD[atual] || 1)) : ORD[atual] || 1;
  const nome = Object.keys(ORD).find((k) => ORD[k] === nova) || atual;
  if (nome !== pedida) {
    a.etapa = nome;
    a.confianca = Math.min(Number(a.confianca) || 0, 0.5);
  }
  return a;
}

const corta = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);

function promptConversa(lead: any, mensagens: any[]) {
  const ult = (mensagens || []).slice(-30).map((m: any) => {
    const quem = m.quem === "lead" ? "LEAD" : "CORRETOR";
    const hora = m.hora ? new Date(m.hora).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
    return `[${hora}] ${quem}: ${corta(String(m.texto || "").replace(/\s+/g, " "), 400)}`;
  });
  const hoje = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "2-digit", month: "long", year: "numeric" });
  return `Hoje é ${hoje}.
Lead: ${lead?.nome || "?"} · etapa atual: ${lead?.etapa || "?"} · etiquetas no WhatsApp: ${(lead?.etiquetas || []).join(", ") || "nenhuma"}
Tags no CRM: ${(lead?.tags || []).join(", ") || "—"} · origem: ${lead?.origem || "—"}
Observações do corretor: ${corta(String(lead?.observacoes || "—"), 600)}
Lembretes/compromissos: ${corta(String(lead?.lembretes || "—"), 400)}

Conversa (mais antiga → mais nova):
${ult.join("\n") || "(sem mensagens)"}

${FORMATO}`;
}


const FORMATO_TAREFA = `
Inclua também "tarefa": se o lead pediu ou combinou algo concreto que o corretor precisa fazer (visita, mandar material/simulação, ligar, retomar numa data), {"titulo":"verbo + o quê, curto","quando":"AAAA-MM-DD ou vazio"}; senão {"titulo":"","quando":""}.`;

const ORDEM: Record<string, number> = { "20%": 1, "50%": 2, "70%": 3, "75%": 3, Fechado: 4 };
const ult8 = (t: string | null | undefined) => String(t || "").replace(/\D/g, "").slice(-8);
const dig = (jid: string | undefined) => (jid && /@c\.us$|@s\.whatsapp\.net$/.test(jid) ? jid.split("@")[0].replace(/\D/g, "") : "");
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ROTULO: Record<string, string> = { image: "[foto]", voice: "[áudio]", ptt: "[áudio]", audio: "[áudio]", video: "[vídeo]", document: "[documento]", sticker: "[figurinha]", location: "[localização]", vcard: "[contato]", call: "[ligação]", call_log: "[📞 ligação pelo WhatsApp]" };

async function hmacOk(segredo: string, corpo: string, assinatura: string | null) {
  if (!assinatura) return false;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(corpo)));
  const hex = "sha256=" + [...s].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex.length !== assinatura.length) return false;
  let d = 0;
  for (let i = 0; i < hex.length; i++) d |= hex.charCodeAt(i) ^ assinatura.charCodeAt(i);
  return d === 0;
}

const diaSP = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const horaSP = (d: Date) => d.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

const b64ParaBytes = (b64: string) => {
  const bin = atob(String(b64).replace(/^data:[^,]*,/, ""));
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
};
async function transcreverAudio(chave: string, b64: string, mime: string): Promise<string> {
  const tipo = String(mime).split(";")[0].trim() || "audio/ogg";
  const fd = new FormData();
  fd.append("file", new Blob([b64ParaBytes(b64)], { type: tipo }), tipo.startsWith("video") ? "midia.mp4" : tipo.includes("mpeg") ? "midia.mp3" : tipo.includes("mp4") ? "midia.m4a" : "midia.ogg");
  fd.append("model", "whisper-large-v3-turbo");
  fd.append("language", "pt");
  fd.append("response_format", "json");
  fd.append("prompt", "Conversa de WhatsApp com corretor de imóveis em São Paulo: apartamento, studio, dormitórios, vaga, entrada, financiamento, investimento, aluguel.");
  const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${chave}` }, body: fd });
  if (!r.ok) return "";
  const j = await r.json().catch(() => null);
  return String(j?.text || "").trim();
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
async function descreverImagem(chave: string, b64: string, mime: string, legenda = "") {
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

async function guardarMensagem(sb: any, uid: string, m: any) {
  const chat = String(m.chatId || (m.fromMe ? m.to : m.from) || "");
  if (m.isGroup || m.isStatusBroadcast || /@g\.us$|@broadcast$|@newsletter$/.test(chat)) return null;
  const fromMe = !!m.fromMe;
  let telefone = fromMe ? dig(m.to) || dig(chat) : String(m.senderPhone || "").replace(/\D/g, "") || String(m.contact?.number || "").replace(/\D/g, "") || dig(m.from) || dig(chat);
  if (!telefone && chat) {
    const { data: ant } = await sb.from("mensagens_whatsapp").select("telefone").eq("user_id", uid).eq("chat_id", chat).not("telefone", "is", null).limit(1).maybeSingle();
    telefone = ant?.telefone || "";
  }
  const corpoMsg = String(m.body || "").trim();
  let texto = (/^\[[a-z_ ]+\]$/i.test(corpoMsg) ? "" : corpoMsg) || ROTULO[m.type] || (m.type ? `[${m.type}]` : "");
  if (!texto) return null;
  const quando = new Date((Number(m.timestamp) || Date.now() / 1000) * (Number(m.timestamp) > 1e12 ? 1 : 1000));

  let lead: any = null;
  if (ult8(telefone).length === 8) {
    const { data: ls } = await sb.from("leads").select("id, nome, telefone, status, tags, origem, observacoes").eq("user_id", uid).like("telefone", `%${ult8(telefone).slice(0, 4)}%${ult8(telefone).slice(4)}`).limit(5);
    lead = (ls || []).find((l: any) => ult8(l.telefone) === ult8(telefone)) || null;
  }
  // áudio/foto/vídeo do cliente que chega junto (até ~1 MB) de um LEAD: vira texto para a IA e para o Estevão ler
  let textoMidia = "";
  const md = m.media && typeof m.media === "object" ? m.media : null;
  if (lead && !fromMe && md?.data && ["ptt", "voice", "audio", "image", "video"].includes(String(m.type))) {
    try {
      const { data: cfgIA } = await sb.from("ia_config").select("groq_key").eq("user_id", uid).maybeSingle();
      if (cfgIA?.groq_key) {
        const r = m.type === "image" ? (await descreverImagem(cfgIA.groq_key, md.data, md.mimetype || "image/jpeg", String(m.body || ""))).texto || "" : await transcreverAudio(cfgIA.groq_key, md.data, md.mimetype || "audio/ogg");
        if (r) {
          textoMidia = r;
          texto = `${ROTULO[m.type] || "[mídia]"} ${r}${m.body && m.type !== "ptt" && m.type !== "voice" && m.type !== "audio" ? ` (legenda: ${String(m.body).trim()})` : ""}`;
        }
      }
    } catch (e) {
      console.error("midia:", (e as Error).message);
    }
  }
  const { error } = await sb.from("mensagens_whatsapp").insert({
    user_id: uid, lead_id: lead?.id || null, msg_id: String(m.id || crypto.randomUUID()), chat_id: chat || null, telefone: telefone || null,
    nome: fromMe ? null : m.contact?.pushName || m.contact?.name || null, from_me: fromMe, tipo: m.type || null, texto, enviada_em: quando.toISOString(),
  });
  if (error) return error.code === "23505" ? null : (console.error("guardar:", error.message), null); // repetida: ignora
  if (textoMidia) await sb.from("midia_texto").upsert({ user_id: uid, msg_id: String(m.id), chat_id: chat || null, lead_id: lead?.id || null, tipo: m.type, texto: textoMidia }, { onConflict: "user_id,msg_id" });

  if (lead) {
    // histórico do lead: uma linha por dia com a conversa
    const dia = diaSP(quando);
    const linha = `${horaSP(quando)} ${fromMe ? "Você" : primeiro(lead.nome)}: ${texto.length > 500 ? texto.slice(0, 500) + "…" : texto}`;
    const { data: hoje } = await sb.from("lead_timeline").select("id, description").eq("lead_id", lead.id).eq("type", "whatsapp").eq("metadata->>openwa_dia", dia).limit(1).maybeSingle();
    if (hoje) await sb.from("lead_timeline").update({ description: `${hoje.description || ""}\n${linha}`.slice(-8000) }).eq("id", hoje.id);
    else await sb.from("lead_timeline").insert({ lead_id: lead.id, type: "whatsapp", title: `💬 Conversa no WhatsApp · ${dia.split("-").reverse().join("/")}`, description: linha, author: "OpenWA", metadata: { openwa_dia: dia } });
    await sb.from("leads").update({ ultimo_contato: quando.toISOString() }).eq("id", lead.id);
  }
  return { lead, fromMe, quando };
}
const primeiro = (n: string) => String(n || "Lead").trim().split(/\s+/)[0];

async function analisar(sb: any, uid: string, lead: any, quando: Date) {
  await dormir(40000); // espera o lead terminar de escrever; se chegar mensagem nova, a análise fica com ela
  const { data: nova } = await sb.from("mensagens_whatsapp").select("id").eq("lead_id", lead.id).eq("from_me", false).gt("enviada_em", quando.toISOString()).limit(1);
  if (nova?.length) return;
  const { data: cfg } = await sb.from("ia_config").select("groq_key, modelo, ligada").eq("user_id", uid).maybeSingle();
  if (!cfg?.groq_key || cfg.ligada === false) return;
  registrarUso = async (modelo, uso, limites) => await sb.rpc("somar_uso_ia", { p_modelo: modelo, p_onde: "openwa", p_entrada: uso.prompt_tokens || 0, p_saida: uso.completion_tokens || 0, p_limites: limites, p_user: uid });
  const { data: l } = await sb.from("leads").select("id, nome, telefone, status, tags, origem, observacoes").eq("id", lead.id).maybeSingle();
  if (!l) return;
  const etapaAgora = /^P\d+$/i.test(l.status || "") ? "20%" : String(l.status || "");
  if (!["20%", "50%", "70%", "75%"].includes(etapaAgora)) return; // Fechado, Perdido etc.: não mexe
  const [{ data: msgs }, { data: tarefas }, { data: ligs }] = await Promise.all([
    sb.from("mensagens_whatsapp").select("from_me, texto, enviada_em").eq("lead_id", l.id).order("enviada_em", { ascending: false }).limit(30),
    sb.from("tasks").select("title, due_date").eq("lead_id", l.id).neq("status", "completed").limit(10),
    sb.from("lead_timeline").select("title, description, created_at").eq("lead_id", l.id).eq("type", "call").order("created_at", { ascending: false }).limit(10),
  ]);
  // ligações registradas pelo Estevão (o que foi tratado por telefone) entram na conversa
  const mensagens = [
    ...(msgs || []).map((x: any) => ({ quem: x.from_me ? "corretor" : "lead", hora: x.enviada_em, texto: x.texto })),
    ...(ligs || []).map((x: any) => ({ quem: "corretor", hora: x.created_at, texto: `[${x.title || "📞 Ligação"} por telefone]${x.description ? ` O que conversamos: ${x.description}` : ""}` })),
  ].sort((a: any, b: any) => new Date(a.hora).getTime() - new Date(b.hora).getTime());
  const { data: orient } = await sb.from("copiloto_treino").select("titulo, conteudo").eq("user_id", uid).eq("tipo", "orientacao").eq("ativo", true).limit(60);
  const extraOrient = (orient || []).length ? `\n\nORIENTAÇÕES DO ESTEVÃO (siga sempre):\n${corta((orient || []).map((x: any) => `- ${x.titulo}: ${String(x.conteudo).replace(/\s+/g, " ")}`).join("\n"), 3000)}` : "";
  const lembretes = (tarefas || []).map((t: any) => `${t.title} (${new Date(t.due_date).toLocaleDateString("pt-BR")})`).join("; ");
  let r: any = null;
  for (let t = 0; t < 3; t++) {
    r = await chamarGroq(cfg.groq_key, cfg.modelo || "", [{ role: "system", content: REGRAS + extraOrient }, { role: "user", content: promptConversa({ nome: l.nome, etapa: l.status, etiquetas: [], tags: l.tags, origem: l.origem, observacoes: l.observacoes, lembretes }, mensagens) }]);
    if (r?.erro === "limite") { await dormir(Math.min(30, Math.max(5, Number(r.espera) || 15)) * 1000); continue; }
    break;
  }
  const a = corrigirEtapa(r?.json, mensagens, String(l.status || ""));
  if (!a) { await sb.from("lead_ia").upsert({ lead_id: l.id, user_id: uid, erro: r?.erro || "sem resposta", analisado_em: new Date().toISOString() }, { onConflict: "lead_id" }); return; }

  const etapaIA = String(a.etapa || "").replace("75%", "70%");
  const conf = Number(a.confianca) || 0;
  const avanca = ["20%", "50%", "70%"].includes(etapaIA) && (ORDEM[etapaIA] || 0) > (ORDEM[etapaAgora] || 0) && conf >= 0.75;
  if (avanca) {
    await sb.from("leads").update({ status: etapaIA }).eq("id", l.id);
    await sb.from("lead_timeline").insert({ lead_id: l.id, type: "note", title: `Inmovya IA: ${l.status || "sem etapa"} → ${etapaIA}`, description: a.motivo || "", author: "Inmovya IA" });
  }
  const { data: antes } = await sb.from("lead_ia").select("etiqueta_pendente, perfil, imoveis").eq("lead_id", l.id).maybeSingle();
  await sb.from("lead_ia").upsert({
    lead_id: l.id, user_id: uid, telefone: l.telefone, etapa: avanca ? etapaIA : etapaIA || etapaAgora, etapa_antes: etapaAgora, mudou_etapa: avanca,
    motivo: a.motivo || null, temperatura: a.temperatura || null, prioridade: Number(a.prioridade) || null, resumo: a.resumo || null,
    proximo_passo: a.proximo_passo || null, mensagem_sugerida: a.mensagem_sugerida || null,
    objecoes: Array.isArray(a.objecoes) ? a.objecoes.filter(Boolean).slice(0, 6) : [], perfil: a.perfil && typeof a.perfil === "object" ? a.perfil : antes?.perfil || {},
    imoveis: antes?.imoveis || [], ultima_msg: quando.toISOString(), analisado_em: new Date().toISOString(), erro: null,
    etiqueta_pendente: avanca ? etapaIA : antes?.etiqueta_pendente || null,
  }, { onConflict: "lead_id" });

  // A agenda NÃO é preenchida aqui: tarefa "de agora" (mandar material, buscar opções) só polui.
  // Compromissos de verdade (o cliente pediu: "me chama sexta às 15h", "quero visitar sábado") são marcados
  // pela rotina "agenda" (inmovya-rotinas, a cada 10 min), com o dia e a hora que o cliente disse.
}


// ---------- etiquetas (o script do PC lê do OpenWA a cada 2 min e manda a foto aqui) ----------
// Compara com a foto anterior: o que mudou vira uma "mudança" que qualquer aparelho com o Inmovya aberto aplica
// (inclusive o celular). Devolve os pedidos Inmovya → WhatsApp que o PC deve aplicar no OpenWA.
const normEtq = (l: string[]) => [...new Set((l || []).map((x) => String(x).trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
async function receberEtiquetas(sb: any, uid: string, p: any) {
  const agora = new Date().toISOString();
  for (const f of (Array.isArray(p.feitos) ? p.feitos : []).slice(0, 200)) {
    await sb.from("wa_etiquetas_pedidos").update({ feito_em: agora, erro: f.erro ? String(f.erro).slice(0, 300) : null }).eq("id", Number(f.id)).eq("user_id", uid);
  }
  const chats = (Array.isArray(p.chats) ? p.chats : []).slice(0, 5000)
    .map((c: any) => ({ chat: String(c.chat || "").slice(0, 80), telefone: String(c.telefone || "").replace(/\D/g, "").slice(0, 15), nome: String(c.nome || "").slice(0, 120), etiquetas: normEtq((Array.isArray(c.etiquetas) ? c.etiquetas : []).map((x: unknown) => String(x).slice(0, 40)).slice(0, 20)) }))
    .filter((c: any) => c.chat);
  if (p.completo === true) {
    const { data: antes } = await sb.from("wa_etiquetas_foto").select("chat_id, telefone, nome, etiquetas").eq("user_id", uid).limit(20000);
    const mapa = new Map<string, any>((antes || []).map((a: any) => [a.chat_id, a]));
    // etiquetas que o PC não conseguiu listar desta vez: ficam como estavam em cada conversa
    const falhas = new Set(normEtq(Array.isArray(p.falhas) ? p.falhas : []));
    const manter = (ant: string[] | undefined) => (ant || []).filter((e) => falhas.has(e));
    const primeiraVez = !(antes || []).length;
    const mudancas: any[] = [];
    const vistos = new Set<string>();
    for (const c of chats) {
      vistos.add(c.chat);
      const a = mapa.get(c.chat);
      if (falhas.size) c.etiquetas = normEtq([...c.etiquetas, ...manter(a?.etiquetas)]);
      const tel = c.telefone || a?.telefone || "";
      if (primeiraVez || tel.length < 10) continue;
      const ant = normEtq(a?.etiquetas || []);
      if (JSON.stringify(ant) !== JSON.stringify(c.etiquetas)) mudancas.push({ user_id: uid, telefone: tel, nome: c.nome || a?.nome || null, etiquetas: c.etiquetas, antes: a ? ant : [] });
    }
    // conversas que perderam todas as etiquetas
    if (!primeiraVez) for (const [chat, a] of mapa) {
      if (vistos.has(chat) || !(a.etiquetas || []).length || String(a.telefone || "").length < 10) continue;
      const fica = normEtq(manter(a.etiquetas));
      if (JSON.stringify(fica) === JSON.stringify(normEtq(a.etiquetas))) continue;
      mudancas.push({ user_id: uid, telefone: a.telefone, nome: a.nome, etiquetas: fica, antes: normEtq(a.etiquetas) });
      chats.push({ chat, telefone: a.telefone, nome: a.nome, etiquetas: fica });
    }
    for (let i = 0; i < mudancas.length; i += 500) await sb.from("wa_mudancas").insert(mudancas.slice(i, i + 500));
    const linhas = chats.map((c: any) => ({ user_id: uid, chat_id: c.chat, telefone: c.telefone || null, nome: c.nome || null, etiquetas: c.etiquetas, visto_em: agora }));
    for (let i = 0; i < linhas.length; i += 500) await sb.from("wa_etiquetas_foto").upsert(linhas.slice(i, i + 500), { onConflict: "user_id,chat_id" });
    await sb.from("openwa_config").update({ etiquetas_todas: normEtq(Array.isArray(p.todas) ? p.todas : []).slice(0, 200), etiquetas_lidas_em: agora }).eq("user_id", uid);
  }
  const { data: pedidos } = await sb.from("wa_etiquetas_pedidos").select("id, telefone, adicionar, remover").eq("user_id", uid).is("feito_em", null).order("criado_em").limit(30);
  // acha a conversa certa pelo telefone (últimos 8 dígitos): o número do WhatsApp às vezes vem sem o 9 ou como @lid
  const lista: any[] = [];
  for (const pd of pedidos || []) {
    const d8 = String(pd.telefone || "").replace(/\D/g, "").slice(-8);
    const { data: f } = d8.length === 8 ? await sb.from("wa_etiquetas_foto").select("chat_id").eq("user_id", uid).like("telefone", `%${d8}`).limit(1) : { data: [] };
    let d = String(pd.telefone || "").replace(/\D/g, "");
    if (d.length === 10 || d.length === 11) d = "55" + d;
    lista.push({ ...pd, chat: f?.[0]?.chat_id || `${d}@c.us` });
  }
  return { ok: true, pedidos: lista };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return ok({ ok: true, servico: "openwa-webhook" });
  const uid = new URL(req.url).searchParams.get("u") || "";
  const corpo = await req.text();
  if (!/^[0-9a-f-]{36}$/.test(uid)) return ok({ ok: false }, 400);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { global: { headers: { "x-inmovya-origem": "openwa" } } });
  const { data: cfg } = await sb.from("openwa_config").select("segredo, msgs_hoje, ultima_msg").eq("user_id", uid).maybeSingle();
  if (!cfg || !(await hmacOk(cfg.segredo, corpo, req.headers.get("X-OpenWA-Signature")))) return ok({ ok: false, erro: "assinatura" }, 401);
  let p: any;
  try { p = JSON.parse(corpo); } catch { return ok({ ok: false }, 400); }
  const ev = String(p.event || req.headers.get("X-OpenWA-Event") || "");
  const d = p.data?.message?.id ? p.data.message : p.data || {};
  const agora = new Date();
  try {
    if (ev === "inmovya.etiquetas") return ok(await receberEtiquetas(sb, uid, p));
    if (ev.startsWith("session.")) {
      const st = ev === "session.disconnected" ? "desconectado" : ev === "session.qr" ? "esperando_qr" : ev === "session.authenticated" ? "conectado" : String(d.status || d.state || ev.replace("session.", "")).toLowerCase();
      await sb.from("openwa_config").update({ status: st, numero: d.phone || d.me?.id || undefined, ultimo_evento: agora.toISOString(), updated_at: agora.toISOString() }).eq("user_id", uid);
      return ok();
    }
    if (ev.startsWith("call.")) {
      // ligação pelo WhatsApp: vira uma linha na conversa do lead (a IA lê junto com as mensagens)
      const c = p.data?.call || p.data || {};
      const como = ev === "call.accepted" ? "atendida" : ev === "call.missed" ? "perdida (não atendida)" : ev === "call.rejected" ? "recusada" : "recebida";
      if (ev === "call.received") return ok(); // espera o resultado (atendida/perdida/recusada)
      const de = c.from || c.peerJid || c.chatId || "";
      const meu = !!c.fromMe || c.outgoing === true;
      await guardarMensagem(sb, uid, {
        id: `call_${c.id || crypto.randomUUID()}_${ev}`,
        from: meu ? undefined : de,
        to: meu ? de : undefined,
        chatId: de,
        fromMe: meu,
        type: "call",
        body: `[📞 ligação pelo WhatsApp${c.isVideo ? " (vídeo)" : ""}: ${meu ? "você ligou" : "o lead ligou"} — ${como}]`,
        timestamp: Number(c.timestamp) || Math.floor(Date.now() / 1000),
      });
      return ok();
    }
    if (ev === "message.received" || ev === "message.sent") {
      const g = await guardarMensagem(sb, uid, d);
      const mesmoDia = cfg.ultima_msg && diaSP(new Date(cfg.ultima_msg)) === diaSP(agora);
      await sb.from("openwa_config").update({ status: "conectado", ultimo_evento: agora.toISOString(), ultima_msg: agora.toISOString(), msgs_hoje: (mesmoDia ? cfg.msgs_hoje || 0 : 0) + (g ? 1 : 0) }).eq("user_id", uid);
      if (g?.lead && !g.fromMe) {
        // @ts-ignore EdgeRuntime existe no Supabase
        EdgeRuntime.waitUntil(analisar(sb, uid, g.lead, g.quando).catch((e) => console.error("analisar:", e?.message)));
      }
    }
    return ok();
  } catch (e) {
    console.error("webhook:", (e as Error).message);
    return ok({ ok: false }, 200);
  }
});
