// inmovya-ia: a inteligência do Inmovya (modelo aberto no Groq, chave do próprio Estevão).
// Ações: testar · analisar (lê a conversa de um lead e devolve etapa, perfil, próximo passo…)
//        buscar (procura imóveis no QuintoAndar pelo perfil) · resumo_dia (insights do dia)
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
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-inmovya-origem",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  'Vary': 'Origin',
};
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const responder = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const REGRAS = `Você é a Inmovya IA, assistente de um corretor de imóveis de São Paulo (Estevão), que atende principalmente investidores.
Etapas do funil (use exatamente estes nomes):
- "20%": primeiro contato; o lead ainda não foi qualificado ou ainda não recebeu material.
- "50%": QUALIFICADO. Só quando: (1) o lead já recebeu material E (2) o próprio LEAD informou o VALOR (ticket máximo ou entrada disponível) E (3) pelo menos mais DOIS destes: objetivo (investimento/moradia), região, dormitórios/tipo, vaga, planta ou pronto. Perguntar preço, pedir valores ou dizer só "investimento no Brooklin" NÃO qualifica: fica em 20%.
- "70%": NEGOCIAÇÃO. Só quando: visita marcada ou feita, OU o lead pediu proposta/simulação de uma UNIDADE ESPECÍFICA que escolheu, OU mandou/está mandando documentos. Dúvida geral sobre fluxo de pagamento, "precisa ser à vista?", pedir tabela ou condições NÃO é negociação: fica em 50%.
- "Fechado": venda fechada (assinou, pagou sinal/ato, confirmou a compra).
Etapas do NEGÓCIOS (o quadro do CRM), em ordem — devolva em "etapa_negocio" a etapa em que o lead ESTÁ agora:
1 "Validação": lead novo, ainda sem nenhum contato.
2 "Primeiro impacto": o corretor já mandou mensagem (1º contato ou esteira) e o lead ainda não respondeu.
3 "Respondeu": o lead respondeu, mas ainda não deu as informações de qualificação.
4 "Diagnóstico": o lead está sendo qualificado / já informou objetivo e valor (ticket ou entrada) e o corretor está entendendo o perfil.
5 "Visita": visita (ou reunião) marcada ou feita.
6 "Fluxo de pagamento": o corretor montou/enviou ou o lead pediu o fluxo de pagamento de uma unidade específica.
7 "Proposta": proposta feita ou pedida para uma unidade específica.
8 "Envio de CNH": o lead está mandando ou já mandou documento pessoal (CNH/RG) para a proposta.
9 "Documentação completa": o lead mandou todos os documentos pedidos.
10 "Fluxo de pagamento incorporadora": a incorporadora está analisando/aprovou o fluxo.
11 "Contrato enviado": contrato enviado ao lead.
12 "Contrato aberto": o lead abriu/leu o contrato.
13 "Objeções de contrato": o lead levantou dúvidas ou objeções sobre o contrato.
14 "Contrato assinado": o lead assinou.
15 "Ato de pagamento": o lead pagou o ato/sinal.
16 "Fechado": venda concluída.
Fora da ordem: "Lista fria" (o lead disse que não tem interesse agora ou pediu para falar só bem mais pra frente) e "Perdido" (desistiu, comprou com outro, pediu para não ser mais chamado).
Regras: devolva a etapa em que o lead REALMENTE está pela conversa (não pela etiqueta); "Visita" só se a visita/reunião foi marcada ou feita; "Diagnóstico" só se ele já deu objetivo e valor; na dúvida, fique na etapa atual. O "motivo_negocio" tem que combinar com a etapa escolhida e citar a frase do lead. O "etapa" (etiqueta 20/50/70) tem que combinar com a etapa do Negócios: Validação/Primeiro impacto/Respondeu = 20%, Diagnóstico = 50%, Visita em diante = 70%.
Qualificação que o corretor busca: objetivo (investimento ou moradia), dormitórios, vaga, região, ticket (valor máximo), entrada disponível, planta ou pronto, prazo.
IMPORTANTE — quem disse o quê: só o que o LEAD escreveu conta para a etapa e para o perfil. Mensagens do CORRETOR (perguntas, materiais, fichas, simulações, propostas e esteiras enviadas) NÃO são respostas do lead: nunca tire objetivo, região, ticket ou entrada do texto do corretor.
Lead que não respondeu nada fica na etapa em que está (ou 20%). Na dúvida, fique na etapa menor. Nunca pule etapa: de 20% só vai para 50%. No "motivo", cite a frase do LEAD que justifica a etapa.
Regras das mensagens sugeridas: escreva como o corretor, espelhando o jeito de escrever do lead (formal/informal, tamanho, emojis); curta (no máximo 3 frases);
SEMPRE termine com uma pergunta inteligente que leve o cliente a um próximo passo; nunca cite descontos, bônus ou "novo valor" (só o preço cheio);
quando falar de rentabilidade, use SEMPRE a referência de 1% ao mês sobre o valor do imóvel (ex.: imóvel de R$ 500 mil ≈ R$ 5 mil/mês de aluguel); em imóvel que ainda não está pronto (lançamento, na planta, em obra), cite SEMPRE a data de entrega prevista;
nunca mande link de anúncio nem a rua/endereço exato (endereço só no agendamento da visita); respeite prazos, condições e o que o lead pediu (ex.: "me chama em janeiro").
Seja objetivo e honesto: se a conversa não traz informação, diga que não traz. Responda SEMPRE em português do Brasil e SOMENTE com JSON válido.`;

const FORMATO = `Responda neste JSON:
{"etapa":"20%|50%|70%|Fechado","confianca":0.0,"motivo":"por que essa etapa, citando o que o lead disse",
"etapa_negocio":"uma das etapas do Negócios","confianca_negocio":0.0,"motivo_negocio":"por que, citando o lead",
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

// Negócios: a ordem que a IA segue (P1–P10 = esteira, contam como "Primeiro impacto"; 20/50/70 da etiqueta viram a etapa equivalente)
const ORDEM_NEG = ["Validação", "Primeiro impacto", "Respondeu", "Diagnóstico", "Visita", "Fluxo de pagamento", "Proposta", "Envio de CNH", "Documentação completa", "Fluxo de pagamento incorporadora", "Contrato enviado", "Contrato aberto", "Objeções de contrato", "Contrato assinado", "Ato de pagamento", "Fechado"];
const semAc = (x: string) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
function posNegocio(status: string): number {
  const s = semAc(status);
  if (!s || s === "nenhuma" || s === "novo" || s === "pendente") return 0;
  if (/^p\d+$/.test(s) || s === "contatado" || s === "nao atendeu" || s === "20%" || s === "20") return 1;
  if (s === "interessado") return 2;
  if (s === "50%" || s === "50" || s === "qualificado") return 3;
  if (s === "70%" || s === "75%" || s === "70" || s === "75" || s === "visita agendada") return 4;
  if (s === "90%" || s === "90") return 13;
  if (s === "vendeu" || s === "vendido" || s === "ganho") return 15;
  return ORDEM_NEG.findIndex((e) => semAc(e) === s);
}
// etiqueta do WhatsApp que combina com cada etapa do Negócios (uma leitura só, sem contradição)
function etiquetaDaEtapa(etapa: string): string {
  const i = ORDEM_NEG.findIndex((e) => semAc(e) === semAc(etapa));
  if (i < 0) return "";
  if (i <= 2) return "20%"; // Validação, Primeiro impacto, Respondeu
  if (i === 3) return "50%"; // Diagnóstico
  if (i >= 15) return "Fechado";
  return "70%"; // Visita em diante
}
function corrigirNegocio(a: any, mensagens: any[], atual: string, emEsteira = false) {
  if (!a || typeof a !== "object") return a;
  const doLead = (mensagens || []).filter((m: any) => m.quem === "lead" && String(m.texto || "").trim().length > 1);
  const pedida = String(a.etapa_negocio || "").trim();
  const pp = ORDEM_NEG.findIndex((e) => semAc(e) === semAc(pedida));
  const conf = Number(a.confianca_negocio) || 0;
  a.negocio_avanca = false;
  const manter = () => { a.etapa_negocio = atual; a.etapa = a.etapa_atual_etiqueta || a.etapa; return a; };
  // lead na esteira e sem responder depois do último envio: continua no passo da esteira (P1…P10). Quando ele
  // responder, o servidor já tira da esteira e põe em "Respondeu".
  if (emEsteira) return manter();
  // Lista fria / Perdido: só sugestão (quem decide é o corretor)
  if (/lista fria|perdido/i.test(pedida)) { a.negocio_sugestao = pedida; return manter(); }
  if (pp < 0) return manter();
  const sa = semAc(atual);
  // etapa atual é só a etiqueta (20/50/70), vazia ou antiga: a IA classifica de onde ele está de verdade (pode ser qualquer etapa)
  const soEtiqueta = !sa || /^(20|50|70|75)%?$/.test(sa) || ["nenhuma", "novo", "pendente", "contatado", "interessado", "qualificado"].includes(sa) || /^p\d+$/.test(sa);
  let destino = -1;
  if (soEtiqueta) {
    if (conf < 0.6) return manter();
    destino = pp;
    if (!doLead.length && destino > 1) destino = 1; // sem resposta do lead, no máximo "Primeiro impacto"
  } else {
    const pa = ORDEM_NEG.findIndex((e) => semAc(e) === sa);
    if (pa < 0 || pp <= pa || !doLead.length || conf < 0.6) return manter(); // nunca volta; sem evidência, fica
    destino = conf >= 0.85 ? pp : pa + 1; // uma etapa de cada vez; pula mais de uma só com muita certeza
  }
  if (ORDEM_NEG[destino] === "Fechado") { a.negocio_sugestao = "Fechado"; destino = Math.max(0, destino - 1); }
  a.etapa_negocio = ORDEM_NEG[destino];
  a.negocio_avanca = semAc(a.etapa_negocio) !== sa;
  // a etiqueta sugerida acompanha a etapa (nada de "IA sugere 20%" com o lead em Diagnóstico)
  a.etapa = etiquetaDaEtapa(a.etapa_negocio) || a.etapa;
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
Lead: ${lead?.nome || "?"} · etapa atual (etiqueta): ${lead?.etapa || "?"} · etapa atual no Negócios: ${lead?.etapa_negocio || "?"} · etiquetas no WhatsApp: ${(lead?.etiquetas || []).join(", ") || "nenhuma"}
Tags no CRM: ${(lead?.tags || []).join(", ") || "—"} · origem: ${lead?.origem || "—"}
Observações do corretor: ${corta(String(lead?.observacoes || "—"), 600)}
Lembretes/compromissos: ${corta(String(lead?.lembretes || "—"), 400)}

Conversa (mais antiga → mais nova):
${ult.join("\n") || "(sem mensagens)"}

${FORMATO}`;
}


// ---------- treino do Copiloto: orientações (sempre seguidas) e conhecimento (consultado quando precisa) ----------
const normal = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// ---------- Conhecimento de projeto: lê book, tabela, mapa… (o texto vem do navegador; os arquivos não ficam guardados) ----------
async function pesquisarWeb(chave: string, pergunta: string, termos = ""): Promise<string> {
  // 1) gpt-oss do Groq com a busca na internet embutida (browser_search)
  for (const modelo of ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]) {
    try {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: modelo, temperature: 0.2, max_tokens: 1600, reasoning_effort: "low", tools: [{ type: "browser_search" }], messages: [{ role: "user", content: pergunta }] }),
      });
      if (r.status === 429) break;
      const j = await r.json().catch(() => null);
      if (r.ok) { anotarUso(modelo, j, r.headers); const t = String(j?.choices?.[0]?.message?.content || "").trim(); if (t) return t; }
      else console.error("pesquisarWeb", modelo, r.status, j?.error?.message);
    } catch (e) { console.error("pesquisarWeb", (e as Error).message); }
  }
  // 2) reserva: trechos da busca do DuckDuckGo (a IA da ficha resume)
  if (!termos) return "";
  try {
    const h = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(termos)}&kl=br-pt`, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36" } }).then((r) => r.text());
    const limpa = (x: string) => x.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
    const blocos = [...h.matchAll(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g)].slice(0, 8);
    return blocos.map((m) => { let u = m[1]; const q = u.match(/uddg=([^&]+)/); if (q) u = decodeURIComponent(q[1]); return `- ${limpa(m[2])}: ${limpa(m[3])} (fonte: ${u.replace(/^https?:\/\//, "").split("/")[0]})`; }).join("\n");
  } catch (e) { console.error("ddg", (e as Error).message); return ""; }
}
async function wikipedia(termo: string): Promise<string> {
  try {
    const b = await fetch(`https://pt.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=1&srsearch=${encodeURIComponent(termo)}`).then((r) => r.json());
    const titulo = b?.query?.search?.[0]?.title;
    if (!titulo) return "";
    const e = await fetch(`https://pt.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(titulo)}`).then((r) => r.json());
    return e?.extract ? `${titulo} (Wikipédia): ${e.extract}` : "";
  } catch { return ""; }
}

async function lerTreino(sb: any, uid?: string) {
  let q = sb.from("copiloto_treino").select("id, tipo, titulo, conteudo").eq("ativo", true).order("updated_at", { ascending: false }).limit(300);
  if (uid) q = q.eq("user_id", uid);
  const { data } = await q;
  const L = (data || []) as any[];
  const orient = L.filter((x) => x.tipo === "orientacao");
  const conhec = L.filter((x) => x.tipo === "conhecimento");
  const textoOrient = corta(orient.map((x) => `- ${x.titulo}: ${x.conteudo.replace(/\s+/g, " ")}`).join("\n"), 3000);
  const totalConhec = conhec.reduce((n, x) => n + x.conteudo.length, 0);
  return { textoOrient, conhec, totalConhec };
}
function blocoOrientacoes(t: { textoOrient: string }) {
  return t.textoOrient ? `\n\nORIENTAÇÕES DO ESTEVÃO (siga sempre, acima das regras gerais quando forem mais específicas):\n${t.textoOrient}` : "";
}
function buscarConhecimento(conhec: any[], busca: string) {
  const termos = normal(busca).split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const pont = conhec
    .map((x) => {
      const tt = normal(x.titulo), cc = normal(x.conteudo);
      const p = termos.reduce((n, w) => n + (tt.includes(w) ? 5 : 0) + Math.min(5, cc.split(w).length - 1), 0);
      return { x, p };
    })
    .filter((y) => y.p > 0 || !termos.length)
    .sort((a, b) => b.p - a.p)
    .slice(0, 3);
  if (!pont.length) return { achou: false, dica: "Nada no conhecimento sobre isso. Diga que não tem essa informação guardada." };
  // ficha grande: manda as seções que têm a ver com a busca (e o começo), não só o começo cortado
  const trecho = (c: string, max: number) => {
    if (c.length <= max) return c;
    const secs = c.split(/\n(?=## )/);
    const pontua = (sec: string) => termos.reduce((n, w) => n + (normal(sec).split(w).length - 1), 0);
    const ordem = secs.map((sec, i) => ({ sec, i, p: i === 0 ? 999 : pontua(sec) })).sort((a, b) => b.p - a.p);
    const escolhidas: { sec: string; i: number }[] = [];
    let tam = 0;
    for (const o of ordem) { if (tam + o.sec.length > max) continue; escolhidas.push(o); tam += o.sec.length; }
    return escolhidas.sort((a, b) => a.i - b.i).map((o) => o.sec).join("\n") || corta(c, max);
  };
  return { achou: true, trechos: pont.map(({ x }, i) => ({ titulo: x.titulo, conteudo: trecho(x.conteudo, i === 0 ? 7000 : 2600) })) };
}

// ---------- QuintoAndar: busca com filtros de verdade e ranking pelo perfil ----------
const slug = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const norm = (s: string) => slug(String(s || "")).replace(/-/g, " ");
// bairros vizinhos (usados só quando o bairro pedido tem poucas opções)
const VIZINHOS: Record<string, string[]> = {
  brooklin: ["Cidade Monções", "Campo Belo", "Vila Olímpia", "Itaim Bibi", "Moema", "Chácara Santo Antônio"],
  "campo belo": ["Brooklin", "Moema", "Vila Olímpia", "Aeroporto"],
  moema: ["Vila Nova Conceição", "Campo Belo", "Indianópolis", "Ibirapuera"],
  "vila olimpia": ["Itaim Bibi", "Brooklin", "Vila Nova Conceição"],
  "itaim bibi": ["Vila Olímpia", "Jardim Paulistano", "Pinheiros", "Vila Nova Conceição"],
  pinheiros: ["Vila Madalena", "Jardim Paulistano", "Butantã", "Itaim Bibi"],
  "vila madalena": ["Pinheiros", "Sumarezinho", "Vila Beatriz"],
  perdizes: ["Pompeia", "Sumaré", "Água Branca", "Vila Romana"],
  pompeia: ["Perdizes", "Vila Romana", "Água Branca", "Lapa"],
  paraiso: ["Vila Mariana", "Bela Vista", "Jardim Paulista", "Aclimação"],
  "vila mariana": ["Paraíso", "Chácara Klabin", "Saúde", "Aclimação"],
  "bela vista": ["Consolação", "Paraíso", "Jardim Paulista", "Liberdade"],
  consolacao: ["Bela Vista", "Higienópolis", "Jardim Paulista", "Cerqueira César"],
  "jardim paulista": ["Cerqueira César", "Jardim América", "Bela Vista", "Paraíso"],
  "santo amaro": ["Jardim Marajoara", "Chácara Santo Antônio", "Alto da Boa Vista", "Socorro"],
  "jardim da hipica": ["Santo Amaro", "Jardim Marajoara", "Interlagos", "Socorro"],
  "vila clementino": ["Vila Mariana", "Saúde", "Moema", "Indianópolis"],
  saude: ["Vila Mariana", "Vila Clementino", "Jabaquara", "Mirandópolis"],
  tatuape: ["Anália Franco", "Vila Gomes Cardim", "Carrão", "Mooca"],
  mooca: ["Tatuapé", "Cambuci", "Belém", "Ipiranga"],
  butanta: ["Pinheiros", "Jardim Bonfiglioli", "Rio Pequeno"],
  "vila leopoldina": ["Lapa", "Alto de Pinheiros", "Jaguaré"],
  lapa: ["Vila Leopoldina", "Pompeia", "Água Branca"],
  "republica": ["Centro", "Santa Cecília", "Consolação", "Bela Vista"],
  "santa cecilia": ["Higienópolis", "Barra Funda", "República", "Campos Elíseos"],
};
const TIPO_NOME: Record<string, string> = { StudioOuKitchenette: "Studio", Apartamento: "Apartamento", Casa: "Casa", CasaCondominio: "Casa em condomínio", Cobertura: "Cobertura" };
const brl = (n: number) => "R$ " + Math.round(n).toLocaleString("pt-BR");
const mil = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2).replace(".", ",").replace(/,?0+$/, "")} mi` : `${Math.round(n / 1000)} mil`);

type Filtros = { ordenar?: string; regioes: string[]; ticket_min: number | null; ticket_max: number | null; dorms: number | null; vagas: number | null; area_min: number | null; area_max: number | null; tipo: string; objetivo: string; planta_ou_pronto: string; perto_de: string; etapa: string; entrega_ate: string; construtora: string };

function montarFiltros(perfil: any, extra: any = {}): { f: Filtros; avisos: string[] } {
  const avisos: string[] = [];
  const num = (v: any) => (v === null || v === undefined || v === "" || isNaN(Number(v)) ? null : Number(v));
  const regioes = (Array.isArray(extra.regioes) && extra.regioes.length ? extra.regioes : Array.isArray(perfil?.regioes) ? perfil.regioes : []).map(String).map((x: string) => x.trim()).filter(Boolean).slice(0, 4);
  let ticket_max = num(extra.ticket_max) ?? num(perfil?.ticket_max);
  const entrada = num(extra.entrada) ?? num(perfil?.entrada);
  if (!ticket_max && entrada) {
    ticket_max = Math.round(entrada / 0.2 / 10000) * 10000; // entrada de ~20% no financiamento
    avisos.push(`Sem valor máximo: usei ${brl(ticket_max)} (entrada de ${brl(entrada)} como 20%).`);
  }
  let ticket_min = num(extra.ticket_min);
  // "até 900 mil" = algo perto do teto (de ~65% a 100%), não um studio de 400 mil
  if (!ticket_min && ticket_max && extra.ordenar !== "menor_preco") ticket_min = Math.round(ticket_max * 0.65 / 10000) * 10000;
  const tipo = String(extra.tipo || "").toLowerCase();
  const doPedido = !!extra.__pedido; // com pedido escrito, quartos/vaga/área vêm só do pedido
  const dorms = num(extra.dorms) ?? (doPedido ? null : num(perfil?.dorms));
  const f: Filtros = {
    regioes,
    ticket_min,
    ticket_max,
    dorms: tipo.startsWith("studio") ? 1 : dorms,
    vagas: doPedido ? (num(extra.vagas) || null) : num(extra.vagas) ?? num(perfil?.vagas),
    area_min: num(extra.area_min),
    area_max: num(extra.area_max),
    tipo: /studio|kitnet|kitchenette/.test(tipo) ? "studio" : /casa/.test(tipo) ? "casa" : /apart/.test(tipo) ? "apartamento" : "",
    objetivo: String(extra.objetivo || perfil?.objetivo || ""),
    planta_ou_pronto: String(perfil?.planta_ou_pronto || ""),
    perto_de: String(extra.perto_de || ""),
    ordenar: String(extra.ordenar || ""),
    etapa: "",
    entrega_ate: /^\d{4}-\d{2}/.test(String(extra.entrega_ate || "")) ? String(extra.entrega_ate).slice(0, 7) : "",
    construtora: String(extra.construtora || "").trim(),
  };
  // situação do imóvel: pronto (novo ou usado), pronto_novo, usado, planta (lançamento ou em obra), lancamento, em_obra
  const et = normal(String(extra.etapa || "")).replace(/[^a-z_ ]/g, "");
  f.etapa = /lanc/.test(et) ? "lancamento" : /obra|constru/.test(et) ? "em_obra" : /planta/.test(et) ? "planta" : /usad/.test(et) ? "usado" : /novo/.test(et) ? "pronto_novo" : /pront/.test(et) ? "pronto" : "";
  // com um pedido escrito, a situação (planta/pronto) vem só do pedido: o perfil antigo não manda
  if (!f.etapa && !doPedido && f.planta_ou_pronto === "planta") f.etapa = "planta";
  if (!f.etapa && !doPedido && f.planta_ou_pronto === "pronto") f.etapa = "pronto";
  if (f.planta_ou_pronto === "planta" && !extra.etapa && !doPedido) avisos.push("O lead prefere na planta: o QuintoAndar só tem imóveis prontos (usados ou novos). Use como comparação de preço do bairro.");
  if (!f.ticket_max && !f.ordenar) avisos.push("Sem valor máximo nem entrada: a busca ficou ampla. Pergunte o ticket ao lead para acertar.");
  return { f, avisos };
}

async function lerPagina(url: string): Promise<any[]> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html", "Accept-Language": "pt-BR" } });
    if (!r.ok) return [];
    const html = await r.text();
    const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (!m) return [];
    const casas = JSON.parse(m[1])?.props?.pageProps?.initialState?.houses || {};
    return Object.values<any>(casas);
  } catch {
    return [];
  }
}

function urlsDe(lugar: string, f: Filtros, comQuartos: boolean) {
  const faixa = f.ticket_max ? `/de-${Math.max(50000, f.ticket_min || 0)}-a-${Math.round(f.ticket_max * 1.03 / 1000) * 1000}-venda` : "";
  const q = comQuartos && f.dorms && f.tipo !== "studio" ? `/${f.dorms}-quartos` : "";
  const tipo = f.tipo === "studio" ? "/kitnet" : f.tipo === "casa" ? "/casa" : f.tipo === "apartamento" ? "/apartamento" : "";
  const base = `https://www.quintoandar.com.br/comprar/imovel/${lugar}`;
  const lista = [`${base}${faixa}${q}`];
  if (tipo) lista.unshift(`${base}${faixa}${q}${tipo}`);
  return lista;
}

function passa(h: any, f: Filtros) {
  if (!h?.id || !h.forSale || !h.salePrice) return false;
  const p = Number(h.salePrice);
  if (f.ticket_max && p > f.ticket_max * 1.03) return false;
  if (f.ticket_min && p < f.ticket_min * 0.85) return false;
  const q = Number(h.bedrooms ?? -1);
  const studio = h.type === "StudioOuKitchenette";
  if (f.tipo === "studio" && !(studio || q <= 1)) return false;
  if (f.tipo === "casa" && !/Casa/.test(String(h.type))) return false;
  if (f.tipo === "apartamento" && /Casa/.test(String(h.type))) return false;
  if (f.dorms && f.tipo !== "studio" && q >= 0 && q !== f.dorms) return false;
  if (f.vagas && Number(h.parkingSpots ?? 0) < f.vagas) return false;
  if (f.area_min && Number(h.area || 0) < f.area_min) return false;
  if (f.area_max && Number(h.area || 0) > f.area_max) return false;
  return true;
}

function pontuar(h: any, f: Filtros, pedidos: string[], medM2 = 0) {
  let s = 0;
  const motivos: string[] = [];
  const bairro = norm(h.neighbourhood || h.regionName || "");
  const naRegiao = !pedidos.length || pedidos.some((r) => bairro && (bairro.includes(r) || r.includes(bairro)));
  if (naRegiao) s += 30;
  if (f.ticket_max) {
    const alvo = f.ticket_max * 0.88; // o ideal é sobrar margem para negociar e custos
    s += Math.max(0, 25 - (Math.abs(h.salePrice - alvo) / f.ticket_max) * 60);
  }
  if (f.dorms && Number(h.bedrooms) === f.dorms) s += 10;
  if (f.vagas && Number(h.parkingSpots || 0) >= f.vagas) s += 6;
  const invest = f.objetivo.startsWith("invest");
  const y = typeof h.yield === "number" ? h.yield : null;
  if (invest && y) {
    s += Math.min(25, y * 100 * 30); // 0,6% a.m. ≈ 18 pontos
  }
  if (h.area && h.salePrice) {
    const m2 = h.salePrice / h.area;
    motivos.push(`${brl(m2)}/m²`);
    // custo-benefício: R$/m² abaixo da média das opções do bairro sobe, acima desce
    if (medM2) {
      const dif = (medM2 - m2) / medM2;
      s += Math.max(-20, Math.min(20, dif * 60));
      if (dif > 0.12) motivos.push(`${Math.round(dif * 100)}% abaixo do m² médio`);
    }
  }
  if (!invest && h.area) s += Math.min(8, h.area / 15);
  const cond = Number(h.condoIptu || 0);
  if (cond && h.salePrice && cond / h.salePrice > 0.004) s -= 6; // condomínio pesado para o valor
  return { s, naRegiao, motivos };
}

const ROTULO_ETAPA: Record<string, string> = { pronto: "pronto", pronto_novo: "pronto novo", usado: "usado", planta: "na planta / em obra", lancamento: "lançamento", em_obra: "em obra" };
async function buscarQuintoAndar(perfil: any, extra: any = {}) {
  const { f, avisos } = montarFiltros(perfil, extra);
  // "Brooklin" inclui Brooklin Novo/Paulista e Cidade Monções (não são "vizinhos")
  const pedidos = [...new Set(f.regioes.map(norm).flatMap((r) => [r, ...(NOMES_ORULO[r] || []).map(norm)]))];
  const lugares = f.regioes.length ? f.regioes.map((r) => `${slug(r)}-sao-paulo-sp-brasil`) : ["sao-paulo-sp-brasil"];
  const achados = new Map<string, any>();
  const juntar = (lista: any[]) => lista.forEach((h) => h?.id && !achados.has(String(h.id)) && achados.set(String(h.id), h));
  // 1) bairros pedidos, com e sem o filtro de quartos na URL (o site às vezes ignora um deles)
  for (const lugar of lugares) {
    const urls = [...urlsDe(lugar, f, true), ...(f.dorms ? urlsDe(lugar, f, false).slice(-1) : [])];
    const res = await Promise.all([...new Set(urls)].map(lerPagina));
    res.forEach(juntar);
  }
  let bons = [...achados.values()].filter((h) => passa(h, f));
  // 2) poucos? inclui bairros vizinhos
  const naRegiaoQtd = bons.filter((h) => pontuar(h, f, pedidos).naRegiao).length;
  let usouVizinhos = false;
  if (naRegiaoQtd < 4 && f.regioes.length) {
    const viz = [...new Set(f.regioes.flatMap((r) => VIZINHOS[norm(r)] || []))].filter((v) => !pedidos.includes(norm(v))).slice(0, 4);
    if (viz.length) {
      usouVizinhos = true;
      const res = await Promise.all(viz.map((v) => lerPagina(urlsDe(`${slug(v)}-sao-paulo-sp-brasil`, f, true).slice(-1)[0])));
      res.forEach(juntar);
      bons = [...achados.values()].filter((h) => passa(h, f));
    }
  }
  // 3) tira repetidos (mesmo prédio/planta anunciada várias vezes)
  const vistos = new Set<string>();
  const unicos = bons.filter((h) => {
    const k = `${norm(h.neighbourhood || "")}|${Math.round(Number(h.area || 0))}|${h.bedrooms}|${h.parkingSpots}|${Math.round(h.salePrice / 10000)}`;
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
  const m2s = unicos.map((h) => Number(h.salePrice) / Number(h.area)).filter((x) => Number.isFinite(x) && x > 1000).sort((a, b) => a - b);
  const medM2 = m2s.length >= 4 ? m2s[Math.floor(m2s.length / 2)] : 0;
  const ranqueados = unicos
    .map((h) => ({ h, ...pontuar(h, f, pedidos, medM2) }))
    .sort((a, b) => Number(b.naRegiao) - Number(a.naRegiao) || (f.ordenar === "menor_preco" ? a.h.salePrice - b.h.salePrice : f.ordenar === "maior_preco" ? b.h.salePrice - a.h.salePrice : f.ordenar === "maior_area" ? (b.h.area || 0) - (a.h.area || 0) : f.ordenar === "rentabilidade" ? (b.h.yield || 0) - (a.h.yield || 0) : b.s - a.s))
    .slice(0, 40)
    .map(({ h, naRegiao, motivos }) => ({
      fonte: "QuintoAndar",
      id: String(h.id),
      titulo: `${TIPO_NOME[h.type] || h.type || "Imóvel"}${h.type === "StudioOuKitchenette" ? "" : h.bedrooms ? ` ${h.bedrooms} ${h.bedrooms === 1 ? "dorm." : "dorms."}` : ""} · ${h.neighbourhood || h.regionName || ""}`.trim(),
      bairro: h.neighbourhood || h.regionName || "",
      preco: h.salePrice,
      area: h.area || null,
      quartos: h.bedrooms ?? null,
      vagas: h.parkingSpots ?? null,
      condominio_iptu: h.condoIptu || null,
      aluguel: h.forRent ? h.rentPrice || null : null,
      rentabilidade: typeof h.yield === "number" ? h.yield : null,
      foto: h.banner ? `https://www.quintoandar.com.br/img/med/${h.banner}` : null,
      link: `https://www.quintoandar.com.br/imovel/${h.id}/comprar`,
      vizinho: !naRegiao,
      porque: motivos.join(" · "),
    }));
  if (usouVizinhos && ranqueados.some((x) => x.vizinho)) avisos.push("Poucas opções no bairro pedido: incluí bairros vizinhos (marcados).");
  if (!ranqueados.length) avisos.push("Nada passou nos filtros. Tente subir o valor máximo, tirar a vaga ou outro bairro.");
  const resumo = [f.regioes.join(", ") || "São Paulo", f.tipo || "", f.dorms ? `${f.dorms} dorm.` : "", f.vagas ? `${f.vagas}+ vaga` : "", f.ticket_max ? `${f.ticket_min ? mil(f.ticket_min) + " a " : "até "}${mil(f.ticket_max)}` : "", f.area_min ? `${f.area_min}+ m²` : "", f.ordenar === "menor_preco" ? "mais baratos primeiro" : f.ordenar === "maior_preco" ? "mais caros primeiro" : f.ordenar === "maior_area" ? "maiores primeiro" : f.ordenar === "rentabilidade" ? "melhor aluguel primeiro" : f.ordenar === "entrega" ? "entrega mais próxima primeiro" : "", ROTULO_ETAPA[f.etapa] || "", f.entrega_ate ? `entrega até ${f.entrega_ate.slice(5)}/${f.entrega_ate.slice(0, 4)}` : "", f.construtora ? `construtora ${f.construtora}` : ""].filter(Boolean).join(" · ");
  return { imoveis: ranqueados, avisos, filtros: { ...f, resumo }, analisados: achados.size };
}


// ---------- Órulo: empreendimentos (lançamentos, em obra e prontos novos) pela busca pública do site, igual ao QuintoAndar ----------
const ORULO = "https://www.orulo.com.br";
async function elasticOrulo(p: URLSearchParams): Promise<{ total: number; lista: any[]; disclaimer: string }> {
  const r = await fetch(`${ORULO}/api/elastic?${p}`, { method: "POST", body: "{}", headers: { "User-Agent": UA, Accept: "application/json", "Content-Type": "application/json", Origin: ORULO, Referer: `${ORULO}/empreendimentos` } });
  if (!r.ok) throw new Error(`a Órulo não respondeu (código ${r.status})`);
  const j: any = await r.json().catch(() => null);
  const lista = Array.isArray(j?.buildings) ? j.buildings : [];
  return { total: Number(j?.quantity_found) || lista.length, lista, disclaimer: Array.isArray(j?.disclaimer?.paragraphs) ? j.disclaimer.paragraphs.join(" ") : "" };
}
// a Órulo devolve no máximo 500 por vez: se a faixa de preço tiver mais, divide a faixa em duas
async function coletarOrulo(base: URLSearchParams, min: number, max: number, prof = 0): Promise<{ lista: any[]; disclaimer: string }> {
  const p = new URLSearchParams(base);
  if (min) p.set("min_price", String(Math.round(min)));
  if (max) p.set("max_price", String(Math.round(max)));
  const r = await elasticOrulo(p);
  if (r.total <= r.lista.length || prof >= 2 || !max || max - min < 60000) return r;
  const meio = Math.round((min + max) / 2);
  const [a, b] = await Promise.all([coletarOrulo(base, min, meio, prof + 1), coletarOrulo(base, meio, max, prof + 1)]);
  return { lista: [...a.lista, ...b.lista], disclaimer: a.disclaimer || b.disclaimer };
}
// nomes de bairro como a Órulo escreve (ela só acha com o nome exato); os que aparecem nas buscas ficam guardados aqui
const NOMES_ORULO: Record<string, string[]> = {
  brooklin: ["Brooklin Paulista", "Brooklin Novo", "Cidade Monções"],
  jardins: ["Jardim Paulista", "Jardim América", "Jardim Europa", "Cerqueira César"],
  itaim: ["Itaim Bibi"],
  "vila nova conceicao": ["Vila Nova Conceição"],
  "chacara santo antonio": ["Chácara Santo Antônio (Zona Sul)"],
  "granja julieta": ["Chácara Santo Antônio (Zona Sul)"],
  ibirapuera: ["Moema", "Vila Nova Conceição"],
  "jardim da hipica": ["Jardim Marajoara", "Santo Amaro"],
  berrini: ["Brooklin Paulista", "Brooklin Novo", "Cidade Monções", "Itaim Bibi", "Vila Olímpia"],
  "faria lima": ["Itaim Bibi", "Pinheiros", "Vila Olímpia", "Jardim Paulistano"],
  fl: ["Itaim Bibi", "Pinheiros", "Vila Olímpia", "Jardim Paulistano"],
};
const bairrosVistosOrulo = new Set<string>();
// "dd/mm/aaaa" da Órulo → "aaaa-mm" (para comparar datas de entrega)
const entregaOrulo = (b: any) => { const m = String(b?.opening_date || "").match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}` : ""; };
const FAIXAS_ORULO: [number, number][] = [[0, 350000], [350000, 500000], [500000, 700000], [700000, 1000000], [1000000, 1500000], [1500000, 2500000], [2500000, 5000000], [5000000, 0]];
async function buscarOrulo(perfil: any, extra: any = {}) {
  const { f } = montarFiltros(perfil, extra);
  const base = new URLSearchParams({ state: "SP", city: "São Paulo" });
  if (f.tipo === "studio") { base.append("bedrooms[]", "1"); }
  else if (f.dorms) base.append("bedrooms[]", String(f.dorms));
  if (f.vagas) base.append("parking[]", String(f.vagas));
  if (f.etapa === "pronto") { base.append("status[]", "ready"); base.append("status[]", "used"); }
  else if (f.etapa === "pronto_novo") base.append("status[]", "ready");
  else if (f.etapa === "usado") base.append("status[]", "used");
  else if (f.etapa === "em_obra" || f.etapa === "planta" || f.etapa === "lancamento") base.append("status[]", "under_construction");
  const pedidos = f.regioes.map(norm);
  const casa = (area: string) => { const a = norm(area); return !!a && pedidos.some((r) => a.includes(r) || r.includes(a)); };
  const minP = f.ticket_min ? f.ticket_min * 0.85 : 0, maxP = f.ticket_max ? f.ticket_max * 1.03 : 0;
  const achados = new Map<number, any>();
  let disclaimer = "";
  const juntar = (r: { lista: any[]; disclaimer: string }) => { disclaimer ||= r.disclaimer; r.lista.forEach((b) => { if (!b?.id) return; achados.set(b.id, b); if (b.address?.area) bairrosVistosOrulo.add(String(b.address.area)); }); };
  // 1) tenta pelo nome do bairro (a Órulo só acha com o nome exato, com acento)
  let faltou = !f.regioes.length;
  if (f.regioes.length) {
    const p = new URLSearchParams(base);
    const nomes = new Set<string>(f.regioes);
    for (const r of pedidos) {
      (NOMES_ORULO[r] || []).forEach((n) => nomes.add(n));
      // "Berrini-FL", "Brooklin/Itaim": cada pedaço conta
      r.split(/[-\/,\s]+/).map((x) => x.trim()).filter((x) => x.length > 1).forEach((x) => (NOMES_ORULO[x] || []).forEach((n) => nomes.add(n)));
      bairrosVistosOrulo.forEach((n) => { const a = norm(n); if (a.includes(r) || r.includes(a)) nomes.add(n); });
    }
    [...nomes].slice(0, 20).forEach((n) => p.append("area[]", n));
    // os bairros que vieram de um apelido (Berrini, FL) também contam como "no bairro pedido"
    for (const n of nomes) { const k = norm(n); if (k && !pedidos.includes(k)) pedidos.push(k); }
    const r = await coletarOrulo(p, minP, maxP);
    juntar(r);
    faltou = f.regioes.some((reg) => { const rr = norm(reg); return !r.lista.some((b: any) => { const a = norm(b.address?.area || ""); return !!a && (a.includes(rr) || rr.includes(a)); }); });
  }
  // 2) bairro com outro nome na Órulo (ex.: "Brooklin Paulista") ou sem bairro: busca a cidade na faixa de preço e filtra aqui
  if (faltou) {
    if (maxP) juntar(await coletarOrulo(base, minP, maxP));
    else {
      const faixas = FAIXAS_ORULO.filter(([a, b]) => (!minP || !b || b > minP));
      (await Promise.all(faixas.map(([a, b]) => coletarOrulo(base, Math.max(a, minP), b, 1).catch(() => ({ lista: [], disclaimer: "" }))))).forEach(juntar);
    }
  }
  const passaOr = (b: any) => {
    const preco = Number(b.min_price) || 0;
    if (preco < 50000) return false; // sem tabela ainda (breve lançamento)
    if (maxP && preco > maxP) return false;
    if (f.tipo === "studio" && Number(b.min_bedrooms ?? 9) > 1) return false;
    if (f.tipo === "casa" && !/horizontal|casa/i.test(String(b.type))) return false;
    if (f.dorms && f.tipo !== "studio" && !(Number(b.min_bedrooms ?? 0) <= f.dorms && f.dorms <= Number(b.max_bedrooms ?? 99))) return false;
    if (f.vagas && Number(b.max_parking ?? 0) < f.vagas) return false;
    if (f.area_min && Number(b.max_area || 0) < f.area_min) return false;
    if (f.area_max && Number(b.min_area || 9999) > f.area_max) return false;
    const st = normal(`${b.status || ""} ${b.stage || ""}`);
    // escritório, sala, loja, laje corporativa: fora (o lead procura apartamento para morar ou alugar)
    if (/comercial|corporativ/i.test(String(b.finality || "")) && !/residencial/i.test(String(b.finality || ""))) return false;
    if (/\b(offices?|office|corporate|sala[s]? comerciais|lajes?|lojas?|mall|business|empresarial|comercial)\b/i.test(String(b.name || ""))) return false;
    // usado na Órulo = apartamento de revenda anunciado por imobiliária (código no nome): só entra se pediram usado
    if (/usado/.test(st) && f.etapa !== "usado" && f.etapa !== "pronto") return false;
    if (f.etapa === "pronto" && !/pronto|usado/.test(st)) return false;
    if (f.etapa === "pronto_novo" && !/pronto novo/.test(st)) return false;
    if (f.etapa === "usado" && !/usado/.test(st)) return false;
    if ((f.etapa === "planta" || f.etapa === "em_obra") && !/constru|lanc/.test(st)) return false;
    // "lançamento" para o corretor = comprar na planta: a Órulo marca quase todos como "Em construção" (os poucos "Lançamento" vêm primeiro)
    if (f.etapa === "lancamento" && !/lanc|constru/.test(st)) return false;
    if (f.entrega_ate) { const e = entregaOrulo(b); if (!e || e > f.entrega_ate) return false; }
    if (f.construtora) { const c = norm(f.construtora); const d = norm(`${b.developer?.name || ""} ${b.publisher?.name || ""}`); if (!d.includes(c) && !c.split(" ").every((w) => w.length < 3 || d.includes(w))) return false; }
    return true;
  };
  let bons = [...achados.values()].filter(passaOr);
  // poucos no bairro? inclui os vizinhos (marcados)
  const viz = f.regioes.flatMap((r) => VIZINHOS[norm(r)] || []).map(norm);
  const noBairro = bons.filter((b) => !pedidos.length || casa(String(b.address?.area || "")));
  const vizinhos = noBairro.length < 4 ? bons.filter((b) => { const a = norm(b.address?.area || ""); return !casa(a) && viz.some((v) => a.includes(v) || v.includes(a)); }) : [];
  bons = [...noBairro, ...vizinhos];
  // 3) confere as UNIDADES disponíveis de cada prédio (o "a partir de" da Órulo é a unidade mais barata do prédio,
  //    muitas vezes um studio): fica só quem tem unidade do perfil pedido, com o preço e a metragem dela
  const studioPedido = f.tipo === "studio";
  const unidadeServe = (u: any) => {
    const pr = Number(u.original_price || u.price) || 0, ar = Number(u.private_area) || 0, q = Number(u.bedrooms ?? -1);
    if (!pr || (u.available === false) || /vendid|reservad|indispon/i.test(String(u.status || ""))) return false;
    if (/sala|loja|escrit|comercial|laje|garagem|vaga/i.test(String(u.type || ""))) return false;
    if (maxP && pr > maxP) return false;
    if (minP && pr < minP) return false;
    if (studioPedido && !(q <= 1 && (ar < 40 || /studio|kit/i.test(String(u.type || ""))))) return false;
    if (!studioPedido && f.dorms && q !== f.dorms) return false;
    if (f.vagas && Number(u.parking ?? 0) < f.vagas) return false;
    if (f.area_min && ar < f.area_min) return false;
    if (f.area_max && ar > f.area_max) return false;
    return true;
  };
  const alvo = f.ticket_max ? f.ticket_max * 0.88 : 0;
  bons.sort((a, b) => Number(!casa(String(a.address?.area || ""))) - Number(!casa(String(b.address?.area || ""))) || (alvo ? Math.abs(Number(a.min_price) - alvo) - Math.abs(Number(b.min_price) - alvo) : 0));
  const conferir = bons.slice(0, 45);
  const unidadesDe = new Map<number, any[] | null>();
  for (let i = 0; i < conferir.length; i += 12) {
    await Promise.all(conferir.slice(i, i + 12).map(async (b) => {
      try {
        const r = await fetch(`${ORULO}/api/portal/v2/buildings/${b.id}/units`, { headers: { "User-Agent": UA, Accept: "application/json", Referer: `${ORULO}/empreendimentos/${b.id}` } });
        const j: any = r.ok ? await r.json().catch(() => null) : null;
        unidadesDe.set(b.id, Array.isArray(j?.units) ? j.units : null);
      } catch { unidadesDe.set(b.id, null); }
    }));
  }
  const refinados: any[] = [];
  for (const b of bons) {
    const us = unidadesDe.get(b.id);
    if (us === undefined) continue; // fora dos conferidos
    if (us === null || !us.length) {
      // sem lista de unidades: só fica se o prédio inteiro já cabe (todas as plantas no perfil)
      const unico = (!f.dorms || (Number(b.min_bedrooms) === f.dorms && Number(b.max_bedrooms) === f.dorms)) && (!f.vagas || Number(b.min_parking ?? 0) >= f.vagas);
      if (unico) refinados.push({ b, sem_tabela: true });
      continue;
    }
    const servem = us.filter(unidadeServe);
    if (!servem.length) continue;
    servem.sort((x, y) => Number(x.original_price || x.price) - Number(y.original_price || y.price));
    const areas = servem.map((u) => Number(u.private_area) || 0).filter(Boolean);
    refinados.push({ b, u: servem[0], qtd: servem.length, aMin: Math.min(...areas), aMax: Math.max(...areas), pMax: Number(servem[servem.length - 1].original_price || servem[servem.length - 1].price) });
  }
  const lista = refinados.map(({ b, u, qtd, aMin, aMax, pMax, sem_tabela }: any) => {
    const bairro = String(b.address?.area || "");
    const preco = u ? Number(u.original_price || u.price) : Number(b.min_price) || 0;
    const aluguel = Number(b.min_rental_price) || null;
    const etapa = String(b.stage || b.status || "");
    const dq = u ? Number(u.bedrooms) : null;
    return {
      fonte: "Órulo",
      id: `orulo-${b.id}`,
      titulo: `${b.name}${bairro ? ` · ${bairro}` : ""}`,
      bairro,
      preco,
      area: u ? Number(u.private_area) || null : Number(b.min_area) || null,
      quartos: u ? dq : b.min_bedrooms == null ? null : Number(b.min_bedrooms),
      vagas: u ? Number(u.parking ?? 0) : b.min_parking ?? null,
      condominio_iptu: (Number(b.min_condominium_value) || 0) + (Number(b.min_urban_land_tax_value) || 0) || null,
      aluguel,
      rentabilidade: aluguel && preco ? aluguel / preco : null,
      foto: b.default_image?.["520x280"] || b.default_image?.["1024x1024"] || b.default_image?.["200x140"] || null,
      link: `${ORULO}/empreendimentos/${b.id}`,
      vizinho: pedidos.length ? !casa(bairro) : false,
      porque: [etapa, b.developer?.name, b.opening_date ? `entrega ${String(b.opening_date).slice(3)}` : "",
        u ? `${qtd} ${qtd === 1 ? "unidade" : "unidades"} no perfil${aMin && aMax && Math.round(aMin) !== Math.round(aMax) ? ` (${Math.round(aMin)} a ${Math.round(aMax)} m²)` : ""}${pMax && pMax !== preco ? ` · até ${brl(pMax)}` : ""}` : sem_tabela ? "sem tabela de unidades na Órulo" : "",
        preco && (u?.private_area || b.min_area) ? `${brl(preco / Number(u?.private_area || b.min_area))}/m²` : "",
        "a partir de"].filter(Boolean).join(" · "),
      sem_tabela: !!sem_tabela,
      empreendimento: true,
      etapa,
      entrega: entregaOrulo(b),
      construtora: String(b.developer?.name || ""),
    };
  });
  return { imoveis: lista, disclaimer };
}

/** Busca nas fontes escolhidas (QuintoAndar e/ou Órulo) e junta os resultados. */
async function buscarImoveisFontes(sb: any, cfg: any, uid: string, perfil: any, extra: any, fontes?: string[]) {
  const temOrulo = true; // busca pública do site da Órulo (não precisa de Client ID/Secret)
  const quer = (Array.isArray(fontes) && fontes.length ? fontes : ["quintoandar", "orulo"]).map((x) => normal(String(x)));
  const fx = montarFiltros(perfil, extra).f;
  const soNovos = ["planta", "lancamento", "em_obra", "pronto_novo"].includes(fx.etapa) || !!fx.construtora || !!fx.entrega_ate;
  const pediuQA = quer.some((x) => /quinto/.test(x));
  const usaOR = quer.some((x) => /orulo/.test(x));
  // marcou só o QuintoAndar: busca nele mesmo assim (prontos), em vez de devolver nada
  const soQA = pediuQA && !usaOR;
  const usaQA = pediuQA && (!soNovos || soQA);
  if (soQA && soNovos) extra = { ...extra, etapa: "", entrega_ate: "", construtora: "" };
  const [qa, or] = await Promise.all([
    usaQA ? buscarQuintoAndar(perfil, extra) : Promise.resolve(null),
    usaOR && temOrulo ? buscarOrulo(perfil, extra).catch((e) => ({ erro: (e as Error).message })) : Promise.resolve(null),
  ]);
  const base: any = qa || { imoveis: [], avisos: [], filtros: { ...montarFiltros(perfil, extra).f, resumo: "" }, analisados: 0 };
  if (!qa) base.filtros = { ...fx, resumo: [fx.regioes.join(", ") || "São Paulo", fx.dorms ? `${fx.dorms} dorm.` : "", fx.vagas ? `${fx.vagas}+ vaga` : "", fx.ticket_max ? `até ${mil(fx.ticket_max)}` : "", ROTULO_ETAPA[fx.etapa] || "", fx.entrega_ate ? `entrega até ${fx.entrega_ate.slice(5)}/${fx.entrega_ate.slice(0, 4)}` : "", fx.construtora ? `construtora ${fx.construtora}` : ""].filter(Boolean).join(" · ") };
  const avisos = [...(base.avisos || [])];
  if (soQA && soNovos) avisos.push("O QuintoAndar só tem imóveis prontos: mostrei os prontos. Para lançamentos e obras, marque Órulo em \"Buscar em\".");
  else if (pediuQA && soNovos) avisos.push(`QuintoAndar ficou de fora: ${fx.construtora ? "ele não informa a construtora" : fx.entrega_ate ? "ele não tem data de entrega (só imóveis prontos)" : "ele só tem imóveis prontos"}. ${usaOR ? "Busquei só na Órulo." : "Marque Órulo em \"Buscar em\" para achar esses."}`);
  const lisOr: any[] = (or as any)?.imoveis || [];
  if ((or as any)?.erro) avisos.push(`Órulo: ${(or as any).erro}`);
  else if (usaOR && !lisOr.length) avisos.push(`Na Órulo não há lançamento nem obra com unidade nesse perfil${fx.regioes.length ? ` em ${fx.regioes.join(", ")}` : ""}${fx.ticket_max ? ` até ${mil(fx.ticket_max)}` : ""}${fx.vagas ? " com vaga" : ""}. Para achar: suba o valor, tire a vaga ou inclua um bairro vizinho.`);
  if (fx.etapa === "lancamento") lisOr.sort((a, b) => Number(!/lanc/i.test(a.etapa || "")) - Number(!/lanc/i.test(b.etapa || "")));
  const f = base.filtros || {};
  if (f.ordenar === "menor_preco") lisOr.sort((a, b) => a.preco - b.preco);
  else if (f.ordenar === "maior_preco") lisOr.sort((a, b) => b.preco - a.preco);
  else if (f.ordenar === "maior_area") lisOr.sort((a, b) => (b.area || 0) - (a.area || 0));
  else if (f.ordenar === "entrega") lisOr.sort((a, b) => String(a.entrega || "9999").localeCompare(String(b.entrega || "9999")));
  else lisOr.sort((a, b) => Number(a.vizinho) - Number(b.vizinho) || Number(!!a.sem_tabela) - Number(!!b.sem_tabela) || (f.ticket_max ? Math.abs(a.preco - f.ticket_max * 0.88) - Math.abs(b.preco - f.ticket_max * 0.88) : 0));
  const lqa: any[] = base.imoveis || [];
  // intercala as duas fontes (o melhor de cada uma primeiro)
  const juntos: any[] = [];
  for (let i = 0; i < Math.max(lqa.length, lisOr.length) && juntos.length < 60; i++) { if (lqa[i]) juntos.push(lqa[i]); if (lisOr[i]) juntos.push(lisOr[i]); }
  const nomes = [usaQA ? "QuintoAndar" : "", usaOR && temOrulo ? "Órulo" : ""].filter(Boolean).join(" + ");
  return { ...base, imoveis: juntos, avisos, filtros: { ...f, resumo: `${f.resumo || ""}${nomes ? ` · ${nomes}` : ""}`.replace(/^ · /, "") }, analisados: (base.analisados || 0) + lisOr.length };
}

// leitura simples do pedido, sem IA: "2 dorms com vaga até 600 mil em Pinheiros, pronto"
function pedidoSimples(t: string) {
  const x = normal(t);
  const valor = (m: RegExpMatchArray | null) => (m ? Math.round(Number(m[1].replace(",", ".")) * (/^(mil|k)$/.test(m[2] || "") ? 1e3 : /^mi/.test(m[2] || "") ? 1e6 : 1)) : null);
  const ate = valor(x.match(/(?:ate|max(?:imo)?|teto)\s*(?:r\s*)?(\d+(?:[.,]\d+)?)\s*(mil|k|mi|milhao|milhoes)?/));
  const regioes = [...new Set([...Object.keys(VIZINHOS), ...Object.keys(NOMES_ORULO)].filter((b) => b.length > 3 && new RegExp(`\\b${b}\\b`).test(x)))];
  const dorms = x.match(/(\d)\s*(?:dorm|quarto|qto)/);
  const vagas = x.match(/(\d)\s*vaga/) ? Number(x.match(/(\d)\s*vaga/)![1]) : /\bvaga\b|garagem/.test(x) && !/sem vaga/.test(x) ? 1 : null;
  return {
    __pedido: true,
    regioes,
    ticket_max: ate && ate < 1000 ? ate * 1000 : ate,
    dorms: dorms ? Number(dorms[1]) : null,
    vagas,
    tipo: /studio|kitnet|kitchenette/.test(x) ? "studio" : /\bcasa\b/.test(x) ? "casa" : /apart|apto/.test(x) ? "apartamento" : "",
    etapa: /lancamento/.test(x) ? "lancamento" : /planta|obra|construcao/.test(x) ? "planta" : /usado/.test(x) ? "usado" : /pronto/.test(x) ? "pronto" : "",
    ordenar: /barat/.test(x) ? "menor_preco" : /rentab|aluguel/.test(x) ? "rentabilidade" : "",
    entendi: "",
  };
}

// entende um pedido em texto livre ("algo mais barato", "studio até 450 mil com vaga em Pinheiros") e vira filtros
async function filtrosDoPedido(chave: string, modelo: string, pedido: string, perfil: any, anteriores: any[] = []) {
  if (!pedido.trim() || !chave) return {};
  const vistos = (anteriores || []).slice(0, 8).map((x: any) => `${x.titulo || ""} · R$ ${Math.round(Number(x.preco) || 0).toLocaleString("pt-BR")} · ${x.area || "?"} m² · ${x.vagas ?? 0} vaga`).join("\n");
  const r = await chamarGroq(chave, modelo, [
    { role: "system", content: "Você transforma pedidos de busca de imóveis em São Paulo em filtros, entendendo o jeito que um corretor fala. Responda só JSON." },
    { role: "user", content: `Perfil do lead: ${JSON.stringify(perfil || {})}
Imóveis que o corretor já está vendo agora:
${vistos || "(nenhum)"}
Pedido do corretor: "${pedido}"

Regras:
- O PEDIDO manda. Só use o perfil para o que o pedido não falar (região e objetivo, principalmente).
- "mais barato"/"mais em conta"/"menor preço" sem valor: ticket_max = 90% do MAIS BARATO já mostrado (se houver) e ordenar = "menor_preco".
- "mais caro"/"mais alto padrão": ticket_min = o mais caro já mostrado e ordenar = "maior_preco".
- "maior"/"mais espaço": area_min = maior área já mostrada e ordenar = "maior_area". "menor": area_max.
- "melhor rentabilidade"/"pra alugar": ordenar = "rentabilidade".
- "com vaga" = vagas 1; "sem vaga", "não precisa de vaga" ou o pedido não falar de vaga = vagas 0.
- "1 dormitório"/"1 quarto" = dorms 1; "studio" = tipo studio.
- Valores em reais inteiros ("450 mil" = 450000, "1,2 mi" = 1200000).
- Se citar um lugar (metrô, avenida, shopping), coloque em perto_de e escolha os bairros onde ele fica.
- Situação (etapa): "pronto" (pronto para morar, novo ou usado), "pronto_novo" (pronto novo, nunca habitado), "usado", "planta" (na planta, lançamento ou em obra), "lancamento", "em_obra". Se não falar, deixe vazio.
- Entrega: "entrega até 2027", "fica pronto em até 1 ano", "próximo de entregar"/"entrega próxima" (= até 12 meses) viram entrega_ate no formato AAAA-MM (hoje é ${new Date().toISOString().slice(0, 7)}); "entregando primeiro" = ordenar "entrega".
- Construtora/incorporadora citada (Cyrela, Eztec, Even, Vitacon, Lavvi…): coloque em construtora.
Responda: {"entendi":"1 frase dizendo o que você entendeu do pedido","regioes":["bairros"],"ticket_min":null,"ticket_max":null,"dorms":null,"vagas":0,"area_min":null,"area_max":null,"tipo":"studio|apartamento|casa|","objetivo":"investimento|moradia|","ordenar":"menor_preco|maior_preco|maior_area|rentabilidade|entrega|","perto_de":"","etapa":"pronto|pronto_novo|usado|planta|lancamento|em_obra|","entrega_ate":"","construtora":""}` },
  ], 700);
  const j: any = r?.json && typeof r.json === "object" ? r.json : {};
  // garantia: "mais barato" sempre baixa o teto e ordena pelo preço, mesmo se a IA esquecer
  const precos = (anteriores || []).map((x: any) => Number(x.preco) || 0).filter((x: number) => x > 0);
  if (/mais\s+barat|mais\s+em\s+conta|menor\s+pre|mais\s+acess|baratinh/i.test(pedido)) {
    j.ordenar = "menor_preco";
    if (!Number(j.ticket_max) && precos.length) j.ticket_max = Math.round(Math.min(...precos) * 0.9 / 5000) * 5000;
    j.ticket_min = null;
  }
  if (!/vaga/i.test(pedido)) j.vagas = 0;
  return { ...j, __pedido: true };
}

// lê a CONVERSA do lead e tira o que ele procura (só o que o LEAD disse)
async function filtrosDaConversa(chave: string, modelo: string, mensagens: any[], perfil: any) {
  const dia = (h: any) => (h ? new Date(h).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" }) : "");
  const ult = (mensagens || []).slice(-40).map((m: any) => `[${dia(m.hora)}] ${m.quem === "lead" ? "LEAD" : "CORRETOR"}: ${corta(String(m.texto || "").replace(/\s+/g, " "), 500)}`).join("\n");
  const r = await chamarGroq(chave, modelo, [
    { role: "system", content: "Você lê conversas de WhatsApp de um corretor de imóveis em São Paulo e descobre o imóvel que o cliente procura. Só vale o que o LEAD disse (o texto do CORRETOR é oferta, não é desejo do lead). Responda só JSON." },
    { role: "user", content: `Perfil já anotado: ${JSON.stringify(perfil || {})}\nConversa:\n${ult || "(vazia)"}\n\nMensagens marcadas "[áudio transcrito]" ou "[áudio]" seguidas de texto são o que o LEAD falou em áudio: leve em conta igual ao texto. Responda: {"entendi":"de 2 a 4 frases, em linguagem simples, explicando para o corretor o que o lead pediu (objetivo, região, tamanho, valor, entrada, prazo) e o que ainda não disse; quando algo veio de um áudio, diga 'no áudio de dd/mm ele disse…'","evidencias":["até 4 frases curtas do próprio LEAD que mostram o pedido, com a data e se foi áudio"],"regioes":["bairros de SP"],"ticket_min":null,"ticket_max":null,"entrada":null,"dorms":null,"vagas":null,"area_min":null,"area_max":null,"tipo":"studio|apartamento|casa|","objetivo":"investimento|moradia|","planta_ou_pronto":"planta|pronto|tanto faz|","etapa":"pronto|pronto_novo|usado|planta|lancamento|em_obra|","entrega_ate":"AAAA-MM ou vazio (hoje é ${new Date().toISOString().slice(0, 7)}; 'entrega próxima' = até 12 meses)","construtora":"se o lead citou uma construtora","falta_saber":["o que ainda falta perguntar"]}. Valores em reais inteiros. Se o lead não disse, deixe null/vazio e use o perfil anotado.` },
  ], 900);
  return r?.json && typeof r.json === "object" ? r.json : null;
}

// entre as opções achadas, escolhe as que mais combinam com o lead e diz por quê
async function escolherIdeais(chave: string, modelo: string, entendi: string, f: any, imoveis: any[]) {
  if (imoveis.length < 2) return imoveis;
  const lista = imoveis.slice(0, 25).map((x, i) => `${i + 1}. ${x.titulo} · ${brl(x.preco)} · ${x.area || "?"} m² · ${x.quartos ?? "?"} dorm · ${x.vagas ?? 0} vaga · cond+IPTU ${x.condominio_iptu ? brl(x.condominio_iptu) : "?"} · aluguel ${x.rentabilidade ? (x.rentabilidade * 100).toFixed(2) + "% a.m." : "?"}${x.vizinho ? " · bairro vizinho" : ""}`).join("\n");
  const r = await chamarGroq(chave, modelo, [
    { role: "system", content: "Você é um corretor sênior de São Paulo que atende investidores. Responda só JSON, em português." },
    { role: "user", content: `O lead procura: ${entendi || JSON.stringify(f)}\nOpções:\n${lista}\n\nEscolha até 3 opções que melhor atendem (por número) e diga em 1 frase por que cada uma combina com ele. Responda: {"ideais":[{"n":1,"porque":"..."}]}` },
  ], 700);
  const ideais: any[] = Array.isArray(r?.json?.ideais) ? r.json.ideais : [];
  const marcados = new Map<number, string>();
  ideais.forEach((x: any) => { const n = Number(x?.n); if (n >= 1 && n <= Math.min(25, imoveis.length) && !marcados.has(n)) marcados.set(n, String(x?.porque || "")); });
  const out = imoveis.map((x, i) => (marcados.has(i + 1) ? { ...x, ideal: true, porque_ia: marcados.get(i + 1) } : x));
  return [...out.filter((x: any) => x.ideal), ...out.filter((x: any) => !x.ideal)];
}

// ---------- Copiloto: conversa com acesso (só leitura) aos dados do negócio ----------
const hojeSP = () => new Date(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
const isoDia = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const inicioDoDiaUTC = (diasAtras = 0) => { const d = hojeSP(); d.setDate(d.getDate() - diasAtras); return new Date(`${isoDia(d)}T00:00:00-03:00`).toISOString(); };
const inicioDoMesUTC = () => { const d = hojeSP(); return new Date(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01T00:00:00-03:00`).toISOString(); };
const contar = (arr: any[], chave: (x: any) => string) => arr.reduce((m: Record<string, number>, x) => { const k = chave(x) || "—"; m[k] = (m[k] || 0) + 1; return m; }, {});

const FERRAMENTAS_BASE: any[] = [
  { type: "function", function: { name: "resumo_negocio", description: "Visão geral do negócio agora: leads por etapa, leads novos (hoje/7 dias/mês), leads em esteiras, tarefas pendentes, ligações da Oferta Ativa (hoje e no mês), metas do mês e os leads mais quentes segundo a Inmovya IA.", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "buscar_leads", description: "Procura leads por nome, telefone, texto das observações, etapa ou tag.", parameters: { type: "object", properties: { texto: { type: "string", description: "nome, parte do telefone ou palavra" }, etapa: { type: "string", description: "20%, 50%, 70%, Fechado, Perdido, Nenhuma, P1…P10" }, tag: { type: "string" }, limite: { type: "integer" } } } } },
  { type: "function", function: { name: "detalhes_lead", description: "Tudo sobre um lead: dados, etapa, esteira, análise da IA (resumo, perfil, próximo passo, imóveis), histórico recente e tarefas.", parameters: { type: "object", properties: { lead_id: { type: "string" }, nome: { type: "string" } } } } },
  { type: "function", function: { name: "agenda", description: "Tarefas e compromissos pendentes da agenda (atrasados e dos próximos dias).", parameters: { type: "object", properties: { dias: { type: "integer", description: "quantos dias para a frente (padrão 7)" } } } } },
  { type: "function", function: { name: "ligacoes", description: "Ligações da Oferta Ativa num período: total e por resultado (Cliente Interessado, Caixa Postal, Deny List, Número não existe…).", parameters: { type: "object", properties: { dias: { type: "integer", description: "1 = hoje, 7 = últimos 7 dias, 30 = mês" } } } } },
  { type: "function", function: { name: "metricas_e_metas", description: "Metas do mês (vendas, VGV, visitas, negociações, interações, ligações…) e os números registrados nos Relatórios (nine box) no mês.", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "esteiras", description: "Esteiras de follow-up: nome, quantos passos e quantos leads estão em cada uma agora.", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "historico_acoes", description: "O que mudou recentemente nos leads e quem fez (você, a esteira, a sincronização do WhatsApp, a Inmovya IA…).", parameters: { type: "object", properties: { horas: { type: "integer", description: "padrão 24" } } } } },
  { type: "function", function: { name: "cadastrar_lead", description: "Cadastra um lead novo no Inmovya. Confira antes se já existe (buscar_leads pelo telefone).", parameters: { type: "object", properties: { nome: { type: "string" }, telefone: { type: "string", description: "com DDD" }, email: { type: "string" }, origem: { type: "string", description: "ex.: roleta, Midrah, indicação, Instagram" }, etapa: { type: "string", description: "padrão 20%" }, tags: { type: "array", items: { type: "string" } }, observacoes: { type: "string", description: "o empreendimento que ele quer e o que já se sabe" } }, required: ["nome", "telefone"] } } },
  { type: "function", function: { name: "editar_lead", description: "Corrige dados do lead: nome, telefone, e-mail, origem ou temperatura (quente/morno/frio).", parameters: { type: "object", properties: { lead_id: { type: "string" }, nome: { type: "string", description: "nome atual do lead (para achar)" }, novo_nome: { type: "string" }, telefone: { type: "string" }, email: { type: "string" }, origem: { type: "string" }, temperatura: { type: "string" } } } } },
  { type: "function", function: { name: "excluir_lead", description: "EXCLUI o lead para sempre (não tem como desfazer). Só chame com confirmado=true DEPOIS de perguntar 'Posso excluir X? Não dá para desfazer.' e o Estevão responder que sim.", parameters: { type: "object", properties: { lead_id: { type: "string" }, nome: { type: "string" }, confirmado: { type: "boolean" } }, required: ["confirmado"] } } },
  { type: "function", function: { name: "colocar_na_esteira", description: "Coloca o lead numa esteira de follow-up (começa no 1º passo, ou no passo pedido). Não manda mensagem agora: o envio sai quando as esteiras rodarem.", parameters: { type: "object", properties: { lead_id: { type: "string" }, nome: { type: "string" }, esteira: { type: "string", description: "nome da esteira" }, passo: { type: "integer", description: "1 = D1 (padrão)" } }, required: ["esteira"] } } },
  { type: "function", function: { name: "tirar_da_esteira", description: "Tira o lead da esteira em que ele está.", parameters: { type: "object", properties: { lead_id: { type: "string" }, nome: { type: "string" } } } } },
  { type: "function", function: { name: "editar_tarefa", description: "Remarca, renomeia ou apaga uma tarefa/lembrete. Passe o id (da agenda) ou busca = parte do título ou o nome do lead.", parameters: { type: "object", properties: { tarefa_id: { type: "string" }, busca: { type: "string", description: "parte do título ou nome do lead" }, titulo: { type: "string" }, descricao: { type: "string" }, quando: { type: "string", description: "nova data ISO com -03:00" }, apagar: { type: "boolean" } } } } },
  { type: "function", function: { name: "agendar_mensagem", description: "Agenda uma mensagem de WhatsApp para um lead numa data/hora. MANDA MENSAGEM: só com permissão (mostre o texto exato, a data e pergunte 'Posso agendar?').", parameters: { type: "object", properties: { lead_id: { type: "string" }, nome: { type: "string" }, texto: { type: "string" }, quando: { type: "string", description: "ISO com -03:00" }, confirmado: { type: "boolean" } }, required: ["texto", "quando", "confirmado"] } } },
  { type: "function", function: { name: "cancelar_mensagem_agendada", description: "Cancela uma mensagem agendada de um lead (que ainda não saiu).", parameters: { type: "object", properties: { lead_id: { type: "string" }, nome: { type: "string" } } } } },
  { type: "function", function: { name: "registrar_numeros_do_dia", description: "Registra os números do dia em Relatórios (nine box): interações, negociações, visitas, documentações e vendas. Soma ao que já tem, a menos que substituir=true.", parameters: { type: "object", properties: { dia: { type: "string", description: "AAAA-MM-DD (padrão hoje)" }, interacoes: { type: "integer" }, negociacoes: { type: "integer" }, visitas: { type: "integer" }, documentacoes: { type: "integer" }, vendas: { type: "integer" }, substituir: { type: "boolean" } } } } },
  { type: "function", function: { name: "calcular_fluxo", description: "Calcula um fluxo de pagamento: ato/entrada, parcelas mensais, balões/anuais, chaves/financiamento, a partir do valor e dos percentuais.", parameters: { type: "object", properties: { valor: { type: "number" }, ato_pct: { type: "number" }, mensais_pct: { type: "number" }, meses: { type: "integer" }, baloes_pct: { type: "number" }, baloes: { type: "integer" }, chaves_pct: { type: "number" } }, required: ["valor"] } } },
  { type: "function", function: { name: "guardar_modelo_mensagem", description: "Guarda um modelo (template) de mensagem para usar depois.", parameters: { type: "object", properties: { nome: { type: "string" }, conteudo: { type: "string" }, categoria: { type: "string" } }, required: ["nome", "conteudo"] } } },
  { type: "function", function: { name: "registrar_ligacao", description: "Registra uma ligação que o Estevão fez ou recebeu (celular ou WhatsApp) e o que conversaram. Use quando ele contar 'liguei pro X…', 'falei com X por telefone…'. Entra no histórico e na leitura do lead.", parameters: { type: "object", properties: { lead_id: { type: "string" }, nome: { type: "string" }, resultado: { type: "string", description: "Atendeu e conversamos, Não atendeu, Pediu para ligar depois, Caixa postal" }, notas: { type: "string", description: "o que foi tratado, nas palavras dele" } }, required: ["resultado"] } } },
  { type: "function", function: { name: "guardar_conhecimento", description: "Guarda ou atualiza o conhecimento do Copiloto (projetos, preços, fluxos, condições, roteiros, objeções, regras). Use SEMPRE que o Estevão pedir para colocar/guardar/salvar/atualizar algo no conhecimento ou na memória. PRIMEIRO chame SEM destino: a ferramenta devolve a lista dos conhecimentos que existem e mostra botões para ele escolher; aí PERGUNTE se é Novo ou qual dos existentes (liste os títulos). Só chame de novo com destino = 'novo' ou o título exato que ele escolheu.", parameters: { type: "object", properties: { destino: { type: "string", description: "'novo' ou o título exato do conhecimento escolhido pelo Estevão; vazio para perguntar" }, titulo: { type: "string", description: "título do conhecimento, ex.: Projeto — Paes & Gregori SCP Brooklin" }, conteudo: { type: "string", description: "o que guardar, em tópicos curtos (markdown). Só o preço de tabela cheio; nunca descontos." }, modo: { type: "string", description: "novo, adicionar (no fim) ou atualizar (junta com o que existe e corrige o que mudou)" } }, required: ["titulo", "conteudo"] } } },
  { type: "function", function: { name: "consultar_conhecimento", description: "Consulta o conhecimento que o Estevão ensinou ao Copiloto (projetos, condições, roteiros, objeções, regras da imobiliária…). Use sempre que a pergunta for sobre algo que pode estar nesse conhecimento.", parameters: { type: "object", properties: { busca: { type: "string", description: "palavras-chave do que procurar" } }, required: ["busca"] } } },
  { type: "function", function: { name: "buscar_imoveis", description: "Procura imóveis à venda no QuintoAndar (prontos/usados) e no Órulo (lançamentos e empreendimentos) com filtros exatos (bairros, faixa de valor, dormitórios, vagas, área, tipo) e ordena pelo que mais combina com o perfil (para investidor, pela rentabilidade de aluguel). Se houver poucas opções no bairro, inclui vizinhos e marca. Devolve preço, área, R$/m², rentabilidade e link (o link é só para o corretor). Entende também situação (pronto, usado, na planta, em obra, lançamento), prazo de entrega e construtora. Passe TODOS os critérios que o corretor ou o lead disseram; se for de um lead, passe lead_id para usar o perfil dele.", parameters: { type: "object", properties: { lead_id: { type: "string", description: "id do lead, para completar com o perfil dele" }, nome: { type: "string", description: "nome do lead que vai receber (se n\u00e3o tiver o id)" }, regioes: { type: "array", items: { type: "string" } }, ticket_min: { type: "integer" }, ticket_max: { type: "integer" }, entrada: { type: "integer" }, dorms: { type: "integer" }, vagas: { type: "integer" }, area_min: { type: "integer" }, area_max: { type: "integer" }, tipo: { type: "string", description: "studio, apartamento ou casa" }, objetivo: { type: "string", description: "investimento ou moradia" }, etapa: { type: "string", description: "situação: pronto, pronto_novo, usado, planta, lancamento ou em_obra" }, entrega_ate: { type: "string", description: "entrega até AAAA-MM (ex.: próximo de entregar = hoje + 12 meses)" }, construtora: { type: "string", description: "nome da construtora/incorporadora" }, ordenar: { type: "string", description: "menor_preco, maior_preco, maior_area, rentabilidade ou entrega" }, fontes: { type: "array", items: { type: "string" }, description: "onde buscar: quintoandar (prontos/usados) e/ou orulo (lançamentos e empreendimentos). Vazio = o que o corretor marcou." } } } } },
  // ---- ações: o Copiloto também FAZ coisas no Inmovya (fica tudo no Histórico como "Copiloto") ----
  { type: "function", function: { name: "mudar_etapa", description: "Muda a etapa de um lead: 20%, 50%, 70%, Fechado, Perdido ou qualquer etapa do Negócios (Validação, Primeiro impacto, Respondeu, Lista fria, Diagnóstico, Visita, Fluxo de pagamento, Proposta, Envio de CNH, Documentação completa, Contrato enviado, Contrato assinado, Ato de pagamento…). A etiqueta do WhatsApp acompanha. Use quando o corretor pedir.", parameters: { type: "object", properties: { lead_id: { type: "string" }, nome: { type: "string", description: "se não tiver o id" }, etapa: { type: "string" }, motivo: { type: "string" } }, required: ["etapa"] } } },
  { type: "function", function: { name: "criar_tarefa", description: "Cria uma tarefa/lembrete na Agenda (com ou sem lead). quando = data e hora ISO no fuso de São Paulo (ex.: 2026-12-26T10:00:00-03:00).", parameters: { type: "object", properties: { titulo: { type: "string" }, quando: { type: "string" }, descricao: { type: "string" }, lead_id: { type: "string" }, nome: { type: "string" } }, required: ["titulo", "quando"] } } },
  { type: "function", function: { name: "concluir_tarefa", description: "Marca uma tarefa da agenda como feita (use o id que a ferramenta agenda devolve).", parameters: { type: "object", properties: { tarefa_id: { type: "string" } }, required: ["tarefa_id"] } } },
  { type: "function", function: { name: "adicionar_nota", description: "Escreve uma anotação no histórico do lead.", parameters: { type: "object", properties: { lead_id: { type: "string" }, nome: { type: "string" }, texto: { type: "string" } }, required: ["texto"] } } },
  { type: "function", function: { name: "editar_tags", description: "Adiciona e/ou tira tags de um lead (ex.: disparo, nutrição, nome do projeto).", parameters: { type: "object", properties: { lead_id: { type: "string" }, nome: { type: "string" }, adicionar: { type: "array", items: { type: "string" } }, remover: { type: "array", items: { type: "string" } } } } } },
  { type: "function", function: { name: "atualizar_observacoes", description: "Acrescenta um texto nas observações do lead (com a data).", parameters: { type: "object", properties: { lead_id: { type: "string" }, nome: { type: "string" }, texto: { type: "string" } }, required: ["texto"] } } },
  { type: "function", function: { name: "preparar_mensagem", description: "Deixa pronta uma mensagem de WhatsApp para um lead. NÃO envia: aparece um botão para o corretor revisar e enviar ele mesmo.", parameters: { type: "object", properties: { lead_id: { type: "string" }, nome: { type: "string" }, texto: { type: "string" } }, required: ["texto"] } } },
  { type: "function", function: { name: "ler_conversa", description: "Lê a conversa do WhatsApp com um lead (últimas mensagens), já com os ÁUDIOS TRANSCRITOS e as FOTOS DESCRITAS. Use sempre que precisar saber o que o lead falou/pediu.", parameters: { type: "object", properties: { lead_id: { type: "string" }, nome: { type: "string" } } } } },
  { type: "function", function: { name: "botao_acao", description: "Mostra um botão para o corretor rodar algo que só funciona no computador dele: analisar_leads (a Inmovya IA lê as conversas e atualiza etapas), conferir_etiquetas (confere etiquetas do WhatsApp x Inmovya), abrir_esteiras (abre a tela de Esteiras para ele apertar Enviar — esteiras e disparos mandam mensagem, então quem aperta é ele).", parameters: { type: "object", properties: { acao: { type: "string", description: "analisar_leads, conferir_etiquetas ou abrir_esteiras" }, rotulo: { type: "string" } }, required: ["acao"] } } },
  { type: "function", function: { name: "executar_com_permissao", description: "EXECUTA no computador do corretor uma ação que mexe no WhatsApp, depois que ele DEU PERMISSÃO: enviar_mensagem (manda o texto para o lead pelo WhatsApp), rodar_esteiras (envia o passo de hoje das esteiras; 'esteiras' = nomes, vazio = todas), analisar_leads, conferir_etiquetas. Para enviar_mensagem, o texto EXATO precisa ter sido mostrado a ele na sua resposta anterior e ele ter dito que pode.", parameters: { type: "object", properties: { acao: { type: "string", description: "enviar_mensagem, rodar_esteiras, analisar_leads ou conferir_etiquetas" }, lead_id: { type: "string" }, nome: { type: "string" }, texto: { type: "string" }, esteiras: { type: "array", items: { type: "string" } } }, required: ["acao"] } } },
  { type: "function", function: { name: "abrir_tela", description: "Mostra um botão para abrir uma tela do Inmovya: hoje, agenda, conversas, leads, negocios, esteiras, oferta_ativa, relatorios, fluxo, apresentacao, historico, configuracoes. Com lead_id abre o lead.", parameters: { type: "object", properties: { tela: { type: "string" }, lead_id: { type: "string" }, rotulo: { type: "string" } }, required: ["tela"] } } },
];
// a Groq confere o formato à risca e os modelos mandam null no que não usam: todo campo aceita null
const FERRAMENTAS: any[] = FERRAMENTAS_BASE.map((t) => ({ ...t, function: { ...t.function, parameters: { ...t.function.parameters, properties: Object.fromEntries(Object.entries(t.function.parameters.properties || {}).map(([k, v]: any) => [k, { ...v, type: [v.type, "null"] }])) } } }));

// manda para a IA só as ferramentas que têm a ver com o pedido (menos texto = cabe no limite grátis do Groq)
const SEMPRE = new Set(["resumo_negocio", "buscar_leads", "detalhes_lead", "agenda", "consultar_conhecimento", "abrir_tela", "ler_conversa", "mudar_etapa", "criar_tarefa", "adicionar_nota"]);
const GATILHOS: Record<string, RegExp> = {
  ligacoes: /liga|oferta ativa|mailing/,
  metricas_e_metas: /meta|numero|resultado|relat|nine|vgv|venda/,
  esteiras: /esteira|follow|disparo/,
  historico_acoes: /hist|o que (eu )?fiz|acoes/,
  buscar_imoveis: /imove|opc|apartament|studio|quintoandar|orulo|procur|achar|busca/,
  concluir_tarefa: /conclu|feit|termin|tarefa|lembrete/,
  editar_tags: /tag|etiqueta/,
  atualizar_observacoes: /observ|anot|descri/,
  preparar_mensagem: /mensag|texto|escrev|respond|manda|whats/,
  botao_acao: /analis|confer|etiqueta|esteira/,
  executar_com_permissao: /mand|envi|rod|analis|confer|pode|sim|ok|bora|vai/,
  cadastrar_lead: /cadastr|lead novo|novo lead|adicion|registr|inclu/,
  editar_lead: /corrig|telefone|e-?mail|nome|origem|temperatura|quente|frio|morno|edit|mud/,
  excluir_lead: /exclu|apag|delet|remov|pode|sim/,
  colocar_na_esteira: /esteira|follow|coloc|volt/,
  tirar_da_esteira: /esteira|tir|remov|sai/,
  editar_tarefa: /remarc|adi|mud|tarefa|lembrete|apag|exclu|edit/,
  agendar_mensagem: /agend|program|mensag|pode|sim/,
  cancelar_mensagem_agendada: /cancel|agend/,
  registrar_numeros_do_dia: /registr|nine|numero|interac|negocia|visita|document|venda|relat/,
  calcular_fluxo: /fluxo|parcel|ato|entrada|financ|bal[aã]o|calcul/,
  guardar_modelo_mensagem: /modelo|template/,
  guardar_conhecimento: /conhec|memor|guard|salv|registr|atualiz|anot|corrig|coloc/,
  registrar_ligacao: /lig|telefon|falei|conversei|atendeu/,
};
function ferramentasDoPedido(ultima: string, anterior: string) {
  const t = normal(`${ultima} ${ultima.length < 25 ? anterior : ""}`);
  return FERRAMENTAS.filter((f: any) => SEMPRE.has(f.function.name) || !GATILHOS[f.function.name] || GATILHOS[f.function.name].test(t));
}

type Ctx = { uid: string; cfg?: any; fontes?: string[]; feitas: string[]; ui: any[]; conversas?: Record<string, any[]>; tentadas?: string[]; pedir: any[]; ultimaUser?: string; ultimaAssistente?: string };
const PERMISSAO = /\b(sim|pode|podes|manda|mande|envia|envie|enviar|dispara|dispare|roda|rode|rodar|executa|execute|executar|autorizo|autorizado|confirmo|confirmado|ok|okay|vai|bora|fechou|beleza|claro|faz|fa[çc]a|liberado)\b/i;
const ETAPAS = ["20%", "50%", "70%", "Fechado", "Perdido", "Validação", "Primeiro impacto", "Respondeu", "Lista fria", "Diagnóstico", "Visita", "Fluxo de pagamento", "Proposta", "Envio de CNH", "Documentação completa", "Fluxo de pagamento incorporadora", "Contrato enviado", "Contrato aberto", "Objeções de contrato", "90%", "Contrato assinado", "Ato de pagamento", "Nenhuma"];
// a intelig\u00eancia s\u00f3 olha os leads do funil: 20%, 50%, 70% (75% antigo) e quem est\u00e1 em esteira
const FUNIL = 'status.in.("20%","50%","70%","75%"),esteira_id.not.is.null';
const noFunil = (l: any) => !!l && (["20%", "50%", "70%", "75%"].includes(l.status) || !!l.esteira_id);
async function acharLead(sb: any, a: any) {
  if (a?.lead_id) {
    const { data } = await sb.from("leads").select("id, nome, telefone, status, tags, observacoes").eq("id", String(a.lead_id)).maybeSingle();
    if (data) return { lead: data };
  }
  const n = String(a?.nome || "").trim();
  if (!n) return { erro: "Diga qual lead (id ou nome)." };
  const filtro = `%${n.replace(/[%,()]/g, " ")}%`;
  let { data } = await sb.from("leads").select("id, nome, telefone, status, tags, observacoes").ilike("nome", filtro).or(FUNIL).limit(6);
  if (!data?.length) ({ data } = await sb.from("leads").select("id, nome, telefone, status, tags, observacoes").ilike("nome", filtro).limit(6));
  if (!data?.length) return { erro: `Nenhum lead com o nome "${n}".` };
  const exato = data.filter((l: any) => normal(String(l.nome || "")).trim() === normal(n).trim());
  if (exato.length === 1) return { lead: exato[0] };
  if (data.length > 1) return { erro: "Mais de um lead com esse nome: pergunte qual é.", opcoes: data.map((l: any) => ({ id: l.id, nome: l.nome, telefone: l.telefone, etapa: l.status })) };
  return { lead: data[0] };
}

async function executarFerramenta(sb: any, nome: string, a: any, ctx?: Ctx) {
  const lim = (n: any, d: number, max: number) => Math.min(max, Math.max(1, Number(n) || d));
  switch (nome) {
    case "resumo_negocio": {
      const [{ data: leads }, { data: tarefas }, { data: lig }, { data: metas }, { data: quentes }, { data: est }] = await Promise.all([
        sb.from("leads").select("id, status, created_at, esteira_id, tags").or(FUNIL),
        sb.from("tasks").select("title, due_date, status, lead_id").neq("status", "completed").order("due_date", { ascending: true }).limit(200),
        sb.from("ligacoes").select("resultado, data_ligacao, created_at").gte("created_at", inicioDoMesUTC()).limit(5000),
        sb.from("arena_metas").select("metas").maybeSingle(),
        sb.from("lead_ia").select("lead_id, temperatura, prioridade, resumo, proximo_passo, leads(nome, status, esteira_id)").gte("prioridade", 4).order("prioridade", { ascending: false }).limit(30),
        sb.from("esteiras").select("id, nome"),
      ]);
      const L = leads || [];
      const hoje = inicioDoDiaUTC(0), semana = inicioDoDiaUTC(6), mes = inicioDoMesUTC();
      const nomeEst = new Map((est || []).map((e: any) => [e.id, e.nome]));
      const agora = new Date().toISOString();
      const ligHoje = (lig || []).filter((x: any) => (x.created_at || "") >= hoje);
      return {
        total_leads: L.length,
        por_etapa: contar(L, (x) => x.status),
        novos: { hoje: L.filter((x: any) => x.created_at >= hoje).length, ultimos_7_dias: L.filter((x: any) => x.created_at >= semana).length, no_mes: L.filter((x: any) => x.created_at >= mes).length },
        em_esteira: contar(L.filter((x: any) => x.esteira_id), (x) => nomeEst.get(x.esteira_id) || "esteira"),
        tarefas_pendentes: (tarefas || []).length,
        tarefas_atrasadas: (tarefas || []).filter((t: any) => t.due_date && t.due_date < agora).length,
        proximas_tarefas: (tarefas || []).slice(0, 6).map((t: any) => ({ titulo: t.title, quando: t.due_date, lead_id: t.lead_id })),
        ligacoes_hoje: { total: ligHoje.length, por_resultado: contar(ligHoje, (x) => x.resultado) },
        ligacoes_mes: { total: (lig || []).length, por_resultado: contar(lig || [], (x) => x.resultado) },
        metas_do_mes: metas?.metas || null,
        observacao: "S\u00f3 leads do funil (20%, 50%, 70% e em esteira).",
        leads_quentes_ia: (quentes || []).filter((q: any) => noFunil(q.leads)).slice(0, 8).map((q: any) => ({ lead_id: q.lead_id, nome: q.leads?.nome, etapa: q.leads?.status, temperatura: q.temperatura, prioridade: q.prioridade, resumo: q.resumo, proximo_passo: q.proximo_passo })),
      };
    }
    case "buscar_leads": {
      let q = sb.from("leads").select("id, nome, telefone, status, tags, origem, observacoes, created_at, ultimo_contato, esteira_id").order("updated_at", { ascending: false }).limit(300);
      const t = String(a?.texto || "").trim();
      if (t) {
        const dig = t.replace(/\D/g, "");
        q = dig.length >= 4 ? q.ilike("telefone", `%${dig.slice(-8)}%`) : q.or(`nome.ilike.%${t.replace(/[,()]/g, " ")}%,observacoes.ilike.%${t.replace(/[,()]/g, " ")}%`);
      }
      if (a?.etapa) q = q.eq("status", String(a.etapa));
      if (a?.tag) q = q.contains("tags", [String(a.tag)]);
      const { data, error } = await q;
      if (error) return { erro: error.message };
      return (data || []).filter(noFunil).slice(0, lim(a?.limite, 15, 40)).map((l: any) => ({ ...l, observacoes: corta(String(l.observacoes || ""), 160) }));
    }
    case "detalhes_lead": {
      let id = String(a?.lead_id || "");
      if (!id && a?.nome) {
        let { data } = await sb.from("leads").select("id, nome").ilike("nome", `%${String(a.nome).trim()}%`).or(FUNIL).limit(5);
        if (!data?.length) ({ data } = await sb.from("leads").select("id, nome").ilike("nome", `%${String(a.nome).trim()}%`).limit(5));
        if (!data?.length) return { erro: "nenhum lead com esse nome" };
        if (data.length > 1) return { varios: data };
        id = data[0].id;
      }
      if (!id) return { erro: "informe o lead" };
      const [{ data: lead }, { data: ia }, { data: tl }, { data: tk }] = await Promise.all([
        sb.from("leads").select("*").eq("id", id).maybeSingle(),
        sb.from("lead_ia").select("*").eq("lead_id", id).maybeSingle(),
        sb.from("lead_timeline").select("type, title, description, created_at").eq("lead_id", id).order("created_at", { ascending: false }).limit(12),
        sb.from("tasks").select("title, due_date, status").eq("lead_id", id).order("due_date", { ascending: false }).limit(8),
      ]);
      if (!lead) return { erro: "lead não encontrado" };
      const { journey_map_data, ...resto } = lead as any;
      if (resto.esteira_id) { const { data: e } = await sb.from("esteiras").select("nome").eq("id", resto.esteira_id).maybeSingle(); resto.esteira_nome = e?.nome || null; }
      return { lead: resto, analise_ia: ia ? { ...ia, imoveis: (ia.imoveis || []).slice(0, 5) } : null, historico: (tl || []).map((x: any) => ({ ...x, description: corta(String(x.description || ""), 220) })), tarefas: tk || [] };
    }
    case "agenda": {
      const ate = new Date(Date.now() + lim(a?.dias, 7, 60) * 86400e3).toISOString();
      const { data } = await sb.from("tasks").select("id, title, description, due_date, status, lead_id").neq("status", "completed").lte("due_date", ate).order("due_date", { ascending: true }).limit(60);
      const ids = [...new Set((data || []).map((t: any) => t.lead_id).filter(Boolean))];
      const { data: nomes } = ids.length ? await sb.from("leads").select("id, nome").in("id", ids) : { data: [] };
      const nomeDe = new Map((nomes || []).map((l: any) => [l.id, l.nome]));
      const agora = new Date().toISOString();
      return (data || []).map((t: any) => ({ id: t.id, titulo: t.title, quando: t.due_date, atrasada: !!t.due_date && t.due_date < agora, lead: nomeDe.get(t.lead_id) || null, lead_id: t.lead_id, detalhe: corta(String(t.description || ""), 120) }));
    }
    case "ligacoes": {
      const dias = lim(a?.dias, 1, 90);
      const { data } = await sb.from("ligacoes").select("resultado, status, created_at, numero_telefone").gte("created_at", inicioDoDiaUTC(dias - 1)).limit(5000);
      const contam = (data || []).filter((x: any) => x.resultado !== "Número não existe");
      return { periodo_dias: dias, total: contam.length, por_resultado: contar(data || [], (x) => x.resultado), por_dia: contar(data || [], (x) => String(x.created_at || "").slice(0, 10)) };
    }
    case "metricas_e_metas": {
      const d = hojeSP();
      const prefixo = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const [{ data: metas }, { data: rel }] = await Promise.all([
        sb.from("arena_metas").select("metas").maybeSingle(),
        sb.from("powerbi_funnel_metrics").select("period, visitas, documentacao, negociacao, venda, interacao_ajuste, ligacoes, created_at").gte("created_at", inicioDoMesUTC()).limit(200),
      ]);
      const linhas = (rel || []).filter((r: any) => String(r.period || "").includes(prefixo) || String(r.created_at || "").startsWith(prefixo));
      const soma = (k: string) => linhas.reduce((s: number, r: any) => s + (Number(r[k]) || 0), 0);
      return { metas_do_mes: metas?.metas || null, registrado_no_mes: { visitas: soma("visitas"), documentacoes: soma("documentacao"), negociacoes: soma("negociacao"), vendas: soma("venda"), interacoes: soma("interacao_ajuste"), ligacoes: soma("ligacoes") }, dias_do_mes_passados: d.getDate(), linhas: linhas.slice(0, 40) };
    }
    case "esteiras": {
      const [{ data: est }, { data: passos }, { data: leads }] = await Promise.all([
        sb.from("esteiras").select("id, nome, etapa"),
        sb.from("esteira_passos").select("esteira_id"),
        sb.from("leads").select("esteira_id").not("esteira_id", "is", null),
      ]);
      return (est || []).map((e: any) => ({ nome: e.nome, etapa: e.etapa, passos: (passos || []).filter((p: any) => p.esteira_id === e.id).length, leads_agora: (leads || []).filter((l: any) => l.esteira_id === e.id).length }));
    }
    case "historico_acoes": {
      const horas = lim(a?.horas, 24, 24 * 14);
      const { data } = await sb.from("acoes_historico").select("criado_em, origem, lead_id, lead_nome, resumo").gte("criado_em", new Date(Date.now() - horas * 3600e3).toISOString()).order("id", { ascending: false }).limit(60);
      return data || [];
    }
    case "buscar_imoveis": {
      let perfil: any = {};
      if (a?.lead_id) { const { data } = await sb.from("lead_ia").select("perfil").eq("lead_id", String(a.lead_id)).maybeSingle(); perfil = data?.perfil || {}; }
      const r = await buscarImoveisFontes(sb, ctx?.cfg, ctx?.uid || "", perfil, a || {}, Array.isArray(a?.fontes) && a.fontes.length ? a.fontes : ctx?.fontes);
      let lead: any = null;
      if (a?.lead_id || a?.nome) { const q = await acharLead(sb, a); lead = q.lead || null; }
      if (r.imoveis.length) ctx?.ui.push({ tipo: "imoveis", lead_id: lead?.id || null, nome: lead?.nome || null, telefone: lead?.telefone || null, imoveis: r.imoveis });
      return { ...r, imoveis: r.imoveis.map(({ foto, link, ...x }: any) => x), aviso_tela: "Os im\u00f3veis j\u00e1 aparecem em cart\u00f5es com foto e o bot\u00e3o 'Criar e enviar apresenta\u00e7\u00e3o'. Na resposta, fa\u00e7a s\u00f3 um resumo curto (no m\u00e1ximo 1 linha por im\u00f3vel, pelo n\u00famero) e diga qual combina mais; n\u00e3o escreva links." };
    }
    case "mudar_etapa": {
      const etapa = String(a?.etapa || "").replace("75%", "70%").replace(/^fechad[oa]$/i, "Fechado").replace(/^perdid[oa]$/i, "Perdido");
      const etapaCerta = ETAPAS.find((e) => normal(e) === normal(etapa));
      if (!etapaCerta) return { erro: `Etapa inválida. Use: ${ETAPAS.join(", ")}.` };
      a = { ...a, etapa: etapaCerta };
      const r = await acharLead(sb, a);
      if (!r.lead) return r;
      const antes = r.lead.status || "sem etapa";
      const etapaFinal = a.etapa as string;
      if (antes === etapaFinal) return { ok: true, aviso: `${r.lead.nome} já está em ${etapa}.` };
      const { error } = await sb.from("leads").update({ status: etapaFinal }).eq("id", r.lead.id);
      if (error) return { erro: error.message };
      await sb.from("lead_timeline").insert({ lead_id: r.lead.id, type: "note", title: `Copiloto: ${antes} → ${etapaFinal}`, description: String(a?.motivo || "Pedido no Copiloto"), author: "Copiloto" });
      if (["20%", "50%", "70%", "Fechado"].includes(etapaFinal) && ctx) await sb.from("lead_ia").upsert({ lead_id: r.lead.id, user_id: ctx.uid, etiqueta_pendente: etapaFinal, etapa: etapaFinal, mudou_etapa: false }, { onConflict: "lead_id" });
      ctx?.feitas.push(`Etapa de ${r.lead.nome}: ${antes} → ${etapaFinal}`);
      return { ok: true, lead: r.lead.nome, de: antes, para: etapaFinal };
    }
    case "criar_tarefa": {
      let leadId: string | null = null, leadNome = "";
      if (a?.lead_id || a?.nome) { const r = await acharLead(sb, a); if (!r.lead) return r; leadId = r.lead.id; leadNome = r.lead.nome; }
      const q = new Date(String(a?.quando || ""));
      if (isNaN(q.getTime())) return { erro: "Data/hora inválida (use ISO, ex.: 2026-12-26T10:00:00-03:00)." };
      const titulo = String(a?.titulo || "").trim().slice(0, 140);
      if (!titulo) return { erro: "Falta o título." };
      // tarefa sobre um lead sem o lead ligado: tenta achar pelo nome que está no título
      if (!leadId) {
        const { data: cands } = await sb.from("leads").select("id, nome").limit(2000);
        const tn = normal(titulo);
        const achados = ((cands || []) as any[]).filter((l) => String(l.nome || "").trim().length >= 4 && tn.includes(normal(String(l.nome)).trim()));
        achados.sort((x, y) => String(y.nome).length - String(x.nome).length);
        if (achados[0]) { leadId = achados[0].id; leadNome = achados[0].nome; }
      }
      const { data, error } = await sb.from("tasks").insert({ user_id: ctx?.uid, lead_id: leadId, title: titulo, description: String(a?.descricao || "Criada pelo Copiloto."), due_date: q.toISOString(), status: "pending" }).select("id").single();
      if (error) return { erro: error.message };
      const quando = q.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      ctx?.feitas.push(`Tarefa criada: ${titulo}${leadNome ? ` (${leadNome})` : ""} · ${quando}`);
      return { ok: true, id: data?.id, quando };
    }
    case "concluir_tarefa": {
      const { data, error } = await sb.from("tasks").update({ status: "completed" }).eq("id", String(a?.tarefa_id || "")).select("title").maybeSingle();
      if (error || !data) return { erro: error?.message || "Tarefa não encontrada." };
      ctx?.feitas.push(`Tarefa concluída: ${data.title}`);
      return { ok: true };
    }
    case "adicionar_nota": {
      const r = await acharLead(sb, a);
      if (!r.lead) return r;
      const { error } = await sb.from("lead_timeline").insert({ lead_id: r.lead.id, type: "note", title: "Anotação do Copiloto", description: String(a?.texto || "").slice(0, 4000), author: "Copiloto" });
      if (error) return { erro: error.message };
      ctx?.feitas.push(`Anotação no histórico de ${r.lead.nome}`);
      return { ok: true };
    }
    case "editar_tags": {
      const r = await acharLead(sb, a);
      if (!r.lead) return r;
      const atuais: string[] = r.lead.tags || [];
      const add = (a?.adicionar || []).map((x: any) => String(x).trim()).filter(Boolean);
      const rem = new Set((a?.remover || []).map((x: any) => normal(String(x).trim())));
      const novas = [...new Set([...atuais.filter((t) => !rem.has(normal(t))), ...add])];
      const { error } = await sb.from("leads").update({ tags: novas }).eq("id", r.lead.id);
      if (error) return { erro: error.message };
      ctx?.feitas.push(`Tags de ${r.lead.nome}: ${novas.join(", ") || "nenhuma"}`);
      return { ok: true, tags: novas };
    }
    case "atualizar_observacoes": {
      const r = await acharLead(sb, a);
      if (!r.lead) return r;
      const dia = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
      const obs = `${r.lead.observacoes ? r.lead.observacoes + "\n" : ""}[${dia}] ${String(a?.texto || "").trim()}`;
      const { error } = await sb.from("leads").update({ observacoes: obs }).eq("id", r.lead.id);
      if (error) return { erro: error.message };
      ctx?.feitas.push(`Observações de ${r.lead.nome} atualizadas`);
      return { ok: true };
    }
    case "preparar_mensagem": {
      const r = await acharLead(sb, a);
      if (!r.lead) return r;
      ctx?.ui.push({ tipo: "mensagem", lead_id: r.lead.id, nome: r.lead.nome, telefone: r.lead.telefone, texto: String(a?.texto || "") });
      return { ok: true, aviso: "Mensagem preparada: o corretor revisa e envia pelo botão. Não foi enviada." };
    }
    case "ler_conversa": {
      const r = await acharLead(sb, a);
      if (!r.lead) return r;
      const vinda = ctx?.conversas?.[r.lead.id];
      if (vinda?.length) return { lead: r.lead.nome, fonte: "WhatsApp agora (áudios transcritos e fotos descritas)", mensagens: vinda.slice(-50).map((m: any) => ({ quem: m.quem, quando: m.hora, texto: corta(String(m.texto || ""), 600) })) };
      if (ctx && !(ctx.tentadas || []).includes(r.lead.id)) {
        // pede ao computador do corretor para ler pelo OpenWA (com áudios) e volta com a conversa
        if (!ctx.pedir.some((x) => x.lead_id === r.lead.id)) ctx.pedir.push({ lead_id: r.lead.id, nome: r.lead.nome, telefone: r.lead.telefone });
        return { aguarde: true, aviso: "Lendo a conversa no WhatsApp do computador..." };
      }
      const { data } = await sb.from("mensagens_whatsapp").select("from_me, texto, enviada_em").eq("lead_id", r.lead.id).order("enviada_em", { ascending: false }).limit(50);
      const msgs = (data || []).reverse().map((m: any) => ({ quem: m.from_me ? "corretor" : "lead", quando: m.enviada_em, texto: corta(String(m.texto || ""), 600) }));
      if (!msgs.length) return { lead: r.lead.nome, erro: "Não consegui ler a conversa: o OpenWA não está ligado no computador e não há mensagens guardadas desse lead." };
      return { lead: r.lead.nome, fonte: "mensagens guardadas no Inmovya", mensagens: msgs };
    }
    case "botao_acao": {
      const acao = String(a?.acao || "");
      if (!["analisar_leads", "conferir_etiquetas", "abrir_esteiras"].includes(acao)) return { erro: "Ação desconhecida." };
      ctx?.ui.push({ tipo: "acao", acao, rotulo: a?.rotulo || null });
      return { ok: true, aviso: "Botão mostrado para o corretor." };
    }
    case "executar_com_permissao": {
      const acao = String(a?.acao || "");
      const pediu = PERMISSAO.test(ctx?.ultimaUser || "");
      if (acao === "analisar_leads" || acao === "conferir_etiquetas") {
        ctx?.ui.push({ tipo: "executar", acao });
        return { ok: true, aviso: "Vai rodar agora no computador do corretor." };
      }
      if (acao === "rodar_esteiras") {
        if (!pediu) return { erro: "Antes, diga quantos leads vão receber e pergunte se pode rodar. Só execute depois que ele disser que sim." };
        ctx?.ui.push({ tipo: "executar", acao, esteiras: Array.isArray(a?.esteiras) ? a.esteiras.map(String) : [] });
        return { ok: true, aviso: "As esteiras vão começar a enviar na tela Esteiras (com o intervalo entre mensagens)." };
      }
      if (acao === "enviar_mensagem") {
        const r = await acharLead(sb, a);
        if (!r.lead) return r;
        const texto = String(a?.texto || "").trim();
        if (!texto) return { erro: "Falta o texto." };
        const mostrou = normal(ctx?.ultimaAssistente || "").includes(normal(texto).slice(0, 40));
        if (!pediu || !mostrou) return { erro: "Antes de enviar, mostre o texto exato para o corretor e pergunte se pode enviar. Envie só depois que ele disser que sim." };
        ctx?.ui.push({ tipo: "executar", acao, lead_id: r.lead.id, nome: r.lead.nome, telefone: r.lead.telefone, texto });
        return { ok: true, aviso: `Mensagem para ${r.lead.nome} vai sair agora pelo WhatsApp (respeitando 2 minutos entre envios).` };
      }
      return { erro: "Ação desconhecida." };
    }
    case "abrir_tela": {
      ctx?.ui.push({ tipo: "tela", tela: String(a?.tela || ""), lead_id: a?.lead_id || null, rotulo: a?.rotulo || null });
      return { ok: true };
    }
    case "cadastrar_lead": {
      const nomeL = String(a?.nome || "").trim();
      const dig = String(a?.telefone || "").replace(/\D/g, "");
      if (!nomeL || dig.length < 10) return { erro: "Preciso do nome e do telefone com DDD." };
      const fim8 = dig.slice(-8);
      const { data: ja } = await sb.from("leads").select("id, nome, telefone, status").ilike("telefone", `%${fim8.slice(0, 4)}%${fim8.slice(4)}%`).limit(3);
      const igual = (ja || []).find((l: any) => String(l.telefone || "").replace(/\D/g, "").endsWith(fim8));
      if (igual) return { erro: "Esse telefone já está cadastrado.", lead: { id: igual.id, nome: igual.nome, etapa: igual.status } };
      const tel = dig.startsWith("55") ? dig : `55${dig}`;
      const linha: any = { nome: nomeL, telefone: tel, email: String(a?.email || "").trim() || null, origem: String(a?.origem || "").trim() || null, status: String(a?.etapa || "20%"), tags: Array.isArray(a?.tags) ? a.tags.map(String) : [], observacoes: String(a?.observacoes || "").trim() || null, user_id: ctx?.uid };
      const { data, error } = await sb.from("leads").insert(linha).select("id, nome").single();
      if (error) return { erro: error.message };
      ctx?.feitas.push(`Lead cadastrado: ${data.nome}`);
      return { ok: true, lead: data };
    }
    case "editar_lead": {
      const r = await acharLead(sb, a);
      if (!r.lead) return r;
      const up: any = {};
      if (a?.novo_nome) up.nome = String(a.novo_nome).trim();
      if (a?.telefone) { const d = String(a.telefone).replace(/\D/g, ""); up.telefone = d.startsWith("55") ? d : `55${d}`; }
      if (a?.email) up.email = String(a.email).trim();
      if (a?.origem) up.origem = String(a.origem).trim();
      if (a?.temperatura) up.temperatura = String(a.temperatura).toLowerCase();
      if (!Object.keys(up).length) return { erro: "Diga o que mudar." };
      const { error } = await sb.from("leads").update(up).eq("id", r.lead.id);
      if (error) return { erro: error.message };
      ctx?.feitas.push(`Dados de ${r.lead.nome} atualizados`);
      return { ok: true, lead: r.lead.nome, mudou: Object.keys(up) };
    }
    case "excluir_lead": {
      if (a?.confirmado !== true) return { erro: "Pergunte antes: 'Posso excluir? Não dá para desfazer.'" };
      if (!/exclu|apag|delet|pode|sim|manda/i.test(ctx?.ultimaUser || "")) return { erro: "O Estevão ainda não confirmou a exclusão nesta mensagem. Pergunte e espere o sim." };
      const r = await acharLead(sb, a);
      if (!r.lead) return r;
      const { error } = await sb.from("leads").delete().eq("id", r.lead.id);
      if (error) return { erro: error.message };
      ctx?.feitas.push(`Lead excluído: ${r.lead.nome}`);
      return { ok: true, excluido: r.lead.nome };
    }
    case "colocar_na_esteira": {
      const r = await acharLead(sb, a);
      if (!r.lead) return r;
      const { data: ests } = await sb.from("esteiras").select("id, nome");
      const en = normal(String(a?.esteira || ""));
      const est = ((ests || []) as any[]).find((e) => normal(e.nome) === en) || ((ests || []) as any[]).find((e) => normal(e.nome).includes(en) || en.includes(normal(e.nome)));
      if (!est) return { erro: "Não achei essa esteira.", esteiras: (ests || []).map((e: any) => e.nome) };
      const passo = Math.max(1, Number(a?.passo) || 1) - 1;
      const { data: ps } = await sb.from("esteira_passos").select("ordem, etapa").eq("esteira_id", est.id).order("ordem");
      if (passo >= (ps || []).length) return { erro: `Essa esteira tem ${(ps || []).length} passos.` };
      const etapa = String((ps || [])[passo]?.etapa || "").trim();
      const { error } = await sb.from("leads").update({ esteira_id: est.id, esteira_passo: passo, esteira_proximo: new Date().toISOString(), esteira_entrada: new Date().toISOString(), ...(etapa ? { status: etapa } : {}) }).eq("id", r.lead.id);
      if (error) return { erro: error.message };
      ctx?.feitas.push(`${r.lead.nome} na esteira ${est.nome} (D${passo + 1})`);
      return { ok: true, lead: r.lead.nome, esteira: est.nome, passo: passo + 1, obs: "a mensagem sai quando as esteiras rodarem" };
    }
    case "tirar_da_esteira": {
      const r = await acharLead(sb, a);
      if (!r.lead) return r;
      const { error } = await sb.from("leads").update({ esteira_id: null, esteira_passo: 0, esteira_proximo: null }).eq("id", r.lead.id);
      if (error) return { erro: error.message };
      ctx?.feitas.push(`${r.lead.nome} saiu da esteira`);
      return { ok: true, lead: r.lead.nome };
    }
    case "editar_tarefa": {
      let id = String(a?.tarefa_id || "");
      let { data: t } = id ? await sb.from("tasks").select("id, title").eq("id", id).maybeSingle() : { data: null };
      if (!t) {
        // sem id: acha pela busca no título ou pelo lead
        const termo = String(a?.busca || a?.nome || "").trim();
        if (!termo) return { erro: "Diga qual tarefa (id da agenda, parte do título ou o nome do lead)." };
        let { data: ts } = await sb.from("tasks").select("id, title, due_date").neq("status", "completed").ilike("title", `%${termo.replace(/[%,()]/g, " ")}%`).order("due_date").limit(5);
        if (!ts?.length) { const r = await acharLead(sb, { nome: termo }); if (r.lead) ({ data: ts } = await sb.from("tasks").select("id, title, due_date").neq("status", "completed").eq("lead_id", r.lead.id).order("due_date").limit(5)); }
        if (!ts?.length) return { erro: `Não achei tarefa pendente com "${termo}".` };
        if (ts.length > 1) return { erro: "Mais de uma tarefa: pergunte qual.", opcoes: ts.map((x: any) => ({ id: x.id, titulo: x.title, quando: x.due_date })) };
        t = ts[0]; id = ts[0].id;
      }
      if (a?.apagar) {
        const { error } = await sb.from("tasks").delete().eq("id", id);
        if (error) return { erro: error.message };
        ctx?.feitas.push(`Tarefa apagada: ${t.title}`);
        return { ok: true, apagada: t.title };
      }
      const up: any = { updated_at: new Date().toISOString() };
      if (a?.titulo) up.title = String(a.titulo);
      if (a?.descricao) up.description = String(a.descricao);
      if (a?.quando) { const d = new Date(String(a.quando)); if (isNaN(+d)) return { erro: "Data inválida." }; up.due_date = d.toISOString(); up.push_em = null; up.status = "pending"; }
      const { error } = await sb.from("tasks").update(up).eq("id", id);
      if (error) return { erro: error.message };
      ctx?.feitas.push(`Tarefa ${a?.quando ? "remarcada" : "editada"}: ${up.title || t.title}`);
      return { ok: true };
    }
    case "agendar_mensagem": {
      if (a?.confirmado !== true) return { erro: "Mostre o texto e a data e pergunte 'Posso agendar?' antes." };
      const r = await acharLead(sb, a);
      if (!r.lead) return r;
      const quando = new Date(String(a?.quando || ""));
      if (isNaN(+quando) || +quando < Date.now() - 60000) return { erro: "Data inválida ou no passado." };
      const texto = String(a?.texto || "").trim();
      if (!texto) return { erro: "Faltou o texto." };
      const { error } = await sb.from("envios_agendados").insert({ user_id: ctx?.uid, lead_id: r.lead.id, nome: r.lead.nome, telefone: r.lead.telefone, quando: quando.toISOString(), texto, status: "agendado", titulo: "Agendada pelo Movy" });
      if (error) return { erro: error.message };
      ctx?.feitas.push(`Mensagem agendada para ${r.lead.nome} em ${quando.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`);
      return { ok: true };
    }
    case "cancelar_mensagem_agendada": {
      const r = await acharLead(sb, a);
      if (!r.lead) return r;
      const { data, error } = await sb.from("envios_agendados").update({ status: "cancelado", updated_at: new Date().toISOString() }).eq("lead_id", r.lead.id).eq("status", "agendado").select("id");
      if (error) return { erro: error.message };
      if (!data?.length) return { erro: `${r.lead.nome} não tem mensagem agendada.` };
      ctx?.feitas.push(`${data.length} mensagem(ns) agendada(s) de ${r.lead.nome} cancelada(s)`);
      return { ok: true, canceladas: data.length };
    }
    case "registrar_numeros_do_dia": {
      const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(a?.dia || "")) ? String(a.dia) : isoDia(hojeSP());
      const { data: ex } = await sb.from("powerbi_funnel_metrics").select("*").eq("period", `dia:${dia}`).maybeSingle();
      const soma = (col: string, v: any) => (a?.substituir ? Number(v) || 0 : (Number(ex?.[col]) || 0) + (Number(v) || 0));
      const linha: any = { user_id: ctx?.uid, period: `dia:${dia}`, ligacoes: Number(ex?.ligacoes) || 0, updated_at: new Date().toISOString() };
      const mapa: [string, string][] = [["interacoes", "interacao_ajuste"], ["negociacoes", "negociacao"], ["visitas", "visitas"], ["documentacoes", "documentacao"], ["vendas", "venda"]];
      for (const [k, col] of mapa) linha[col] = a?.[k] !== undefined ? soma(col, a[k]) : Number(ex?.[col]) || 0;
      const { error } = await sb.from("powerbi_funnel_metrics").upsert(linha, { onConflict: "user_id, period" });
      if (error) return { erro: error.message };
      ctx?.feitas.push(`Números de ${dia.split("-").reverse().join("/")} registrados`);
      return { ok: true, dia, registrado: Object.fromEntries(mapa.map(([k, col]) => [k, linha[col]])) };
    }
    case "calcular_fluxo": {
      const v = Number(a?.valor) || 0;
      if (v <= 0) return { erro: "Diga o valor." };
      const pct = (x: any) => Math.max(0, Number(x) || 0);
      const ato = pct(a?.ato_pct), men = pct(a?.mensais_pct), bal = pct(a?.baloes_pct);
      const chaves = a?.chaves_pct !== undefined ? pct(a.chaves_pct) : Math.max(0, 100 - ato - men - bal);
      const meses = Math.max(1, Number(a?.meses) || 1), nb = Math.max(1, Number(a?.baloes) || 1);
      const r2 = (x: number) => Math.round(x * 100) / 100;
      return { ok: true, valor: v, ato: r2((v * ato) / 100), mensais: men ? { parcelas: meses, cada: r2((v * men) / 100 / meses) } : null, baloes: bal ? { quantidade: nb, cada: r2((v * bal) / 100 / nb) } : null, chaves_financiamento: r2((v * chaves) / 100), soma_pct: ato + men + bal + chaves };
    }
    case "guardar_modelo_mensagem": {
      const { error } = await sb.from("mensagem_templates").insert({ nome: String(a?.nome || "Modelo").slice(0, 120), conteudo: String(a?.conteudo || ""), tipo: "whatsapp", categoria: String(a?.categoria || "geral"), user_id: ctx?.uid });
      if (error) return { erro: error.message };
      ctx?.feitas.push(`Modelo guardado: ${a?.nome}`);
      return { ok: true };
    }
    case "registrar_ligacao": {
      const r = await acharLead(sb, a);
      if (!r.lead) return r;
      const resultado = String(a?.resultado || "Atendeu e conversamos").slice(0, 60);
      const { error } = await sb.from("lead_timeline").insert({ lead_id: r.lead.id, type: "call", title: `📞 Ligação: ${resultado}`, description: String(a?.notas || "").trim() || null, author: "Você (pelo Movy)" });
      if (error) return { erro: error.message };
      await sb.from("lead_ia").update({ ultima_msg: null }).eq("lead_id", r.lead.id);
      ctx?.feitas.push(`Ligação registrada: ${r.lead.nome}`);
      return { ok: true, lead: r.lead.nome };
    }
    case "guardar_conhecimento": {
      const titulo = String(a?.titulo || "").trim().slice(0, 140);
      let conteudo = String(a?.conteudo || "").trim().split("\n").filter((l) => !/desconto|b[ôo]nus|novo valor/i.test(l)).join("\n");
      if (!titulo || !conteudo) return { erro: "faltou o título ou o conteúdo" };
      const { data: todos } = await sb.from("copiloto_treino").select("id, titulo, conteudo, ativo, updated_at").eq("tipo", "conhecimento").order("updated_at", { ascending: false });
      const lista = ((todos || []) as any[]).filter((x) => x.ativo !== false || !/^aprendido/i.test(x.titulo));
      let destino = String(a?.destino || "").trim();
      // o destino tem que ter vindo do Estevão (botão "Guarde em…" ou ele escreveu): senão, pergunta
      const falou = normal(ctx?.ultimaUser || "");
      const escolheu = destino && (normal(destino) === "novo" ? /\bnovo\b/.test(falou) : falou.includes(normal(destino)) || /guarde em:/.test(falou));
      if (!escolheu) destino = "";
      if (!destino) {
        // pergunta onde guardar: Novo ou um dos que existem (com botões)
        ctx?.ui.push({ tipo: "opcoes", rotulo: "Onde guardo?", opcoes: [{ rotulo: "➕ Novo", texto: `Guarde em Novo, com o título "${titulo}".` }, ...lista.slice(0, 12).map((x) => ({ rotulo: x.titulo, texto: `Guarde em: ${x.titulo}` }))] });
        return { pergunta: true, instrucao: "Pergunte ao Estevão se é para guardar como Novo ou em um dos conhecimentos que já existem, listando os títulos. Não guarde ainda.", existentes: lista.slice(0, 20).map((x) => x.titulo) };
      }
      const novoMesmo = normal(destino) === "novo";
      const modo = novoMesmo ? "novo" : String(a?.modo || "atualizar");
      const dn = normal(destino);
      const alvo = novoMesmo ? null : lista.find((x) => normal(x.titulo) === dn) || lista.find((x) => normal(x.titulo).includes(dn) || dn.includes(normal(x.titulo)));
      if (!novoMesmo && !alvo) return { erro: `Não achei o conhecimento "${destino}".`, existentes: lista.slice(0, 20).map((x) => x.titulo) };
      if (!alvo) {
        const { error } = await sb.from("copiloto_treino").insert({ tipo: "conhecimento", titulo, conteudo, ativo: true });
        if (error) return { erro: error.message };
        ctx?.feitas.push(`Conhecimento novo: ${titulo}`);
        return { ok: true, criado: titulo };
      }
      if (modo === "adicionar") {
        conteudo = `${alvo.conteudo.trim()}\n\n--- adicionado em ${hojeSP().toLocaleDateString("pt-BR")} ---\n${conteudo}`;
      } else {
        // atualizar: a IA só reescreve as SEÇÕES que a informação nova muda; o resto da ficha fica intacto
        // (nunca reescreve a ficha inteira: ficha grande não pode ser cortada)
        const secoes = alvo.conteudo.split(/\n(?=## )/);
        const indice = secoes.map((sec: string, i: number) => `${i}: ${sec.split("\n")[0].slice(0, 90)}`).join("\n");
        const r = await chamarGroq(String(ctx?.cfg?.groq_key || ""), "", [
          { role: "system", content: "Você atualiza a ficha de conhecimento de um corretor. Responda só JSON, em português correto." },
          { role: "user", content: `SEÇÕES DA FICHA (número: título):\n${indice}\n\nCONTEÚDO DAS SEÇÕES QUE PODEM MUDAR:\n${corta(secoes.map((sec: string, i: number) => `[${i}]\n${sec}`).filter((x: string) => /pre[çc]o|tabela|fluxo|pagamento|condi|investidor|rentab|entrega|produto|resumo/i.test(x.split("\n")[1] || "")).join("\n\n"), 9000)}\n\nINFORMAÇÃO NOVA (vale mais que a atual quando contradiz):\n${corta(conteudo, 5000)}\n\nReescreva SÓ as seções que a informação nova muda: troque o que mudou, refaça as contas que dependem disso (rentabilidade de 1% ao mês sobre o preço novo), apague o que ficou errado ou estimado e não perca nenhuma informação nova (ex.: todos os preços e datas que vieram). Se a informação nova não cabe em nenhuma seção, crie uma seção nova. Nunca escreva descontos. Responda {"trocar":[{"secao":0,"texto":"## Título\n..."}],"novas":["## Título\n..."]}` },
        ], 3200);
        if (!r.json) return { erro: r.erro === "limite" ? "o limite grátis da IA encheu agora; tente de novo em 1 minuto" : r.erro || "não consegui atualizar a ficha" };
        const trocar = Array.isArray(r.json.trocar) ? r.json.trocar : [];
        for (const t of trocar) {
          const i = Number(t?.secao);
          const txt = String(t?.texto || "").trim();
          if (Number.isInteger(i) && i >= 0 && i < secoes.length && txt) secoes[i] = i < secoes.length - 1 ? `${txt}\n` : txt;
        }
        const novas = (Array.isArray(r.json.novas) ? r.json.novas : []).map((x: any) => String(x || "").trim()).filter(Boolean);
        if (!trocar.length && !novas.length) novas.push(`## Atualização (${hojeSP().toLocaleDateString("pt-BR")})\n${conteudo}`);
        conteudo = [...secoes, ...novas.map((n: string) => `\n${n}`)].join("\n").split("\n").filter((l) => !/desconto|b[ôo]nus|novo valor/i.test(l)).join("\n");
      }
      const { error } = await sb.from("copiloto_treino").update({ conteudo, ativo: true, updated_at: new Date().toISOString() }).eq("id", alvo.id);
      if (error) return { erro: error.message };
      ctx?.feitas.push(`Conhecimento atualizado: ${alvo.titulo}`);
      return { ok: true, atualizado: alvo.titulo };
    }
    case "consultar_conhecimento": {
      const t = await lerTreino(sb);
      return buscarConhecimento(t.conhec, String(a?.busca || ""));
    }
  }
  return { erro: "ferramenta desconhecida" };
}

async function conversar(sb: any, chave: string, historico: { role: string; content: string }[], ctx: Ctx) {
  const lista = await modelosDaConta(chave);
  const treino = await lerTreino(sb);
  if (!Array.isArray(lista)) return { erro: lista.erro };
  const hoje = hojeSP().toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
  const sistema = `${REGRAS.replace("Responda SEMPRE em português do Brasil e SOMENTE com JSON válido.", "Responda SEMPRE em português do Brasil.")}
Agora você é o COPILOTO do Inmovya (o CRM do corretor). Hoje é ${hoje}. Converse de forma direta e prática, como um gerente comercial sênior.
Voc\u00ea trabalha s\u00f3 com os leads do FUNIL: etapas 20%, 50%, 70% e os que est\u00e3o em esteira (os outros n\u00e3o entram nas contas nem nas sugest\u00f5es). Para qualquer número ou fato do negócio, CONSULTE as ferramentas — nunca invente números, nomes ou valores. Se a ferramenta não trouxer, diga que não tem a informação.
Seja curto: vá direto ao ponto, use listas curtas quando ajudar, e termine com uma sugestão de próximo passo.
Sempre que citar um lead que veio das ferramentas, escreva assim: [[lead:ID|Nome]] (ID = o id do lead). Não mostre ids de outra forma.
Nunca diga que um lead deve ir para 50% ou 70% se ele não respondeu: confira na análise da IA (motivo) se há algo que o PRÓPRIO LEAD disse; sem isso, ele fica onde está. Links de anúncio são só para o corretor: pode mostrar, mas avise que não deve mandar ao cliente.
VOCÊ TAMBÉM EXECUTA: quando o corretor pedir para fazer algo (registrar ligação, cadastrar ou editar lead, mudar etapa — inclusive as do Negócios —, colocar/tirar da esteira, criar/remarcar/apagar tarefa, concluir tarefa, anotar, mexer em tags ou observações, registrar os números do dia, calcular fluxo, guardar modelo de mensagem, GUARDAR OU ATUALIZAR CONHECIMENTO), FAÇA com as ferramentas e depois confirme em 1 linha o que fez. NUNCA diga "vou registrar", "registrei", "marquei", "mudei" ou "anotei" sem ter chamado a ferramenta e recebido ok — se a ferramenta der erro, diga o erro. Pedido com várias coisas ("passa para X e marca como quente") = uma chamada de ferramenta para CADA coisa, antes de responder. Na resposta, confirme só o que as ferramentas devolveram ok. Datas relativas ("amanhã às 10h") viram data ISO com -03:00 a partir de hoje. Se o nome do lead for ambíguo, pergunte qual. Para mudar mais de 5 leads de uma vez, liste e peça confirmação antes. Só faça o que foi pedido: nunca mude nada por conta própria.
Para saber o que um lead falou ou pediu (inclusive em áudio ou foto), use ler_conversa — não adivinhe pela análise antiga.
Excluir lead é para sempre: pergunte "Posso excluir X? Não dá para desfazer." e só chame excluir_lead (confirmado=true) depois do sim. Se pedirem algo que nenhuma ferramenta faz, diga que ainda não consegue fazer isso por aqui e use abrir_tela para levar à tela certa.
Ações que MANDAM MENSAGEM no WhatsApp (enviar mensagem a um lead, rodar esteiras, agendar mensagem) só com permissão do Estevão: 1) diga exatamente o que vai fazer (para quem, quantos leads, e o TEXTO exato da mensagem) e pergunte "Posso?"; 2) quando ele responder que sim/pode/manda, chame executar_com_permissao — e aí a ação acontece de verdade. Se ele já pediu de forma direta ("roda as esteiras", "pode rodar"), isso já é a permissão para rodar_esteiras. "Analisa os leads" e "confere as etiquetas" não mandam mensagem: execute direto com executar_com_permissao.
Nunca use tabelas com | nas respostas: use listas curtas.
Mensagens: escreva espelhando o jeito do lead e terminando com uma pergunta. Sem permissão, use preparar_mensagem (ele revisa e envia pelo botão); com permissão, executar_com_permissao. Use abrir_tela quando ajudar a pessoa a ir direto para a tela certa. Quando o corretor achar um im\u00f3vel para um lead, os cart\u00f5es dos im\u00f3veis j\u00e1 trazem o bot\u00e3o "Criar e enviar apresenta\u00e7\u00e3o" (gera o PDF e o texto com todas as especifica\u00e7\u00f5es e envia pelo WhatsApp depois que ele revisa): diga isso a ele; se ele citar o lead, passe lead_id ou nome em buscar_imoveis. A busca de im\u00f3veis pode ser no QuintoAndar (prontos e usados) e no \u00d3rulo (lan\u00e7amentos, na planta e prontos novos): se ele pedir uma fonte s\u00f3 ("s\u00f3 no \u00f3rulo", "lan\u00e7amento", "na planta"), passe fontes; sen\u00e3o deixe vazio.${blocoOrientacoes(treino)}${treino.conhec.length ? `\n\nCONHECIMENTO GUARDADO (consulte com a ferramenta consultar_conhecimento antes de responder sobre esses assuntos): ${corta(treino.conhec.map((x: any) => x.titulo).join(" · "), 1200)}` : ""}`;
  const msgs: any[] = [{ role: "system", content: sistema }, ...historico.slice(-16).map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: corta(String(m.content || ""), 4000) }))];
  const usadas: string[] = [];
  let ultimoErro = "";
  for (const modelo of lista.filter((m) => !/allam|orpheus/i.test(m)).slice(0, 3)) {
    const conversa = [...msgs];
    try {
      for (let rodada = 0; rodada < 6; rodada++) {
        const corpo: any = { model: modelo, messages: conversa, temperature: 0.3, max_tokens: 1800, tools: ferramentasDoPedido(ctx?.ultimaUser || "", ctx?.ultimaAssistente || ""), tool_choice: "auto" };
        if (/gpt-oss/.test(modelo)) corpo.reasoning_effort = "low";
        const r = await fetch("https://api.groq.com/openai/v1/chat/completions", { method: "POST", headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
        if (r.status === 429) {
          if (ctx.feitas.length || ctx.ui.length) break; // já fez algo: responde com o que fez (sem repetir)
          return { erro: "limite", espera: Number(r.headers.get("retry-after")) || 20 };
        }
        const j = await r.json().catch(() => null);
        if (r.ok) anotarUso(modelo, j, r.headers);
        if (!r.ok) { ultimoErro = ultimoErro || `${modelo}: ${j?.error?.message || r.status}`; console.error("copiloto:", ultimoErro); break; }
        const m = j?.choices?.[0]?.message;
        const chamadas = m?.tool_calls || [];
        if (!chamadas.length) {
          const texto = String(m?.content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
          if (texto) return { resposta: texto, usadas, modelo, feitas: ctx.feitas, ui: ctx.ui };
          ultimoErro = `${modelo}: resposta vazia`;
          break;
        }
        conversa.push({ role: "assistant", content: m.content || "", tool_calls: chamadas });
        for (const c of chamadas) {
          let args: any = {};
          try { args = JSON.parse(c.function?.arguments || "{}"); } catch { args = {}; }
          const nome = String(c.function?.name || "");
          usadas.push(nome);
          let saida: any;
          try { saida = await executarFerramenta(sb, nome, args, ctx); } catch (e) { saida = { erro: (e as Error).message }; }
          conversa.push({ role: "tool", tool_call_id: c.id, content: corta(JSON.stringify(saida), 14000) });
        }
        // precisa da conversa lida no computador: volta para o navegador buscar (só se ainda não mudou nada)
        if (ctx.pedir.length && !ctx.feitas.length) return { precisa: ctx.pedir };
      }
    } catch (e) {
      ultimoErro = `${modelo}: ${(e as Error).message}`;
    }
    // já executou algo: não repete com outro modelo (faria tudo de novo)
    if (ctx.feitas.length || ctx.ui.length) return { resposta: ctx.feitas.length ? `Pronto, fiz isto:\n${ctx.feitas.map((x) => `- ${x}`).join("\n")}` : "Deixei pronto aqui embaixo.", usadas, modelo, feitas: ctx.feitas, ui: ctx.ui };
  }
  return { erro: `O copiloto não conseguiu responder (${ultimoErro || "sem detalhe"}).` };
}

Deno.serve(async (req) => {
  CORS['Access-Control-Allow-Origin'] = origemPermitida(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const auth = req.headers.get("Authorization") || "";
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: u } = await sb.auth.getUser();
    if (!u?.user) return responder({ ok: false, erro: "Faça login no Inmovya." }, 401);
    const corpo = await req.json().catch(() => ({}));
    const acao = String(corpo?.acao || "");
    registrarUso = async (modelo, uso, limites) => await sb.rpc("somar_uso_ia", { p_modelo: modelo, p_onde: acao === "conversar" ? "copiloto" : acao, p_entrada: uso.prompt_tokens || 0, p_saida: uso.completion_tokens || 0, p_limites: limites });

    const { data: cfg } = await sb.from("ia_config").select("groq_key, modelo").maybeSingle();
    const chave = String(corpo?.chave || cfg?.groq_key || "").trim();
    const modelo = String(cfg?.modelo || "llama-3.3-70b-versatile");

    if (acao === "buscar") {
      // "ler a conversa e achar o imóvel ideal": entende o pedido pela conversa, busca e escolhe os melhores
      if (Array.isArray(corpo.conversa) && corpo.conversa.length && chave) {
        const lido = await filtrosDaConversa(chave, modelo, corpo.conversa, corpo.perfil).catch(() => null);
        const doPedido: any = corpo.pedido ? await filtrosDoPedido(chave, modelo, String(corpo.pedido), corpo.perfil, corpo.anteriores).catch(() => ({})) : {};
        const limpo = Object.fromEntries(Object.entries(doPedido).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length)));
        const extra = { ...(lido || {}), ...limpo };
        const perfilNovo = { ...(corpo.perfil || {}) };
        for (const k of ["regioes", "ticket_max", "entrada", "dorms", "vagas", "objetivo", "planta_ou_pronto", "construtora"]) {
          const v = (lido as any)?.[k];
          if (v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && !v.length)) perfilNovo[k] = v;
        }
        const r = await buscarImoveisFontes(sb, cfg, u.user.id, perfilNovo, extra, corpo.fontes);
        const imoveis = await escolherIdeais(chave, modelo, String(lido?.entendi || ""), r.filtros, r.imoveis).catch(() => r.imoveis);
        return responder({ ok: true, ...r, imoveis, entendi_pedido: doPedido?.entendi || "", entendi: lido?.entendi || "", evidencias: Array.isArray(lido?.evidencias) ? lido.evidencias.slice(0, 4) : [], falta_saber: Array.isArray(lido?.falta_saber) ? lido.falta_saber.slice(0, 4) : [], perfil: perfilNovo });
      }
      let extra: any = corpo.pedido ? await filtrosDoPedido(chave, modelo, String(corpo.pedido), corpo.perfil, corpo.anteriores).catch(() => ({})) : {};
      // a IA não respondeu (limite do Groq): lê o pedido do jeito simples, para não cair no perfil antigo
      if (corpo.pedido && !extra?.__pedido) extra = pedidoSimples(String(corpo.pedido));
      return responder({ ok: true, ...(await buscarImoveisFontes(sb, cfg, u.user.id, corpo.perfil || {}, extra, corpo.fontes)), entendi_pedido: extra?.entendi || "" });
    }
    if (!chave) return responder({ ok: false, erro: "Cole a sua chave do Groq na tela Inmovya IA." });

    if (acao === "resumo_conhecimento") {
      // resume um arquivo no essencial para o conhecimento do Movy (não guarda o documento inteiro)
      const tema = String(corpo.tema || "").trim();
      const r = await chamarGroq(chave, modelo, [
        { role: "system", content: "Você é um corretor de imóveis sênior de São Paulo que organiza o conhecimento de trabalho do Estevão. Responda só JSON, em português correto." },
        { role: "user", content: `Arquivo: ${String(corpo.arquivo || "")}${tema ? `\nVai entrar no conhecimento: ${tema}` : ""}\n\n${corta(String(corpo.texto || ""), 18000)}\n\nTire só as informações PRIMORDIAIS deste material, de forma resumida, para o Copiloto consultar depois: tópicos curtos e objetivos (o que é, números, datas, condições, regras, argumentos, pendências). Nada de copiar parágrafos inteiros, nada de enrolação. Não invente nada. Preços: só o preço de tabela cheio — IGNORE descontos, bônus e "novo valor". Documentos (matrícula, certidão, contrato): tipo, número/cartório, datas, o que comprova e se tem ônus; nunca copie CPF, RG ou dados pessoais de pessoas físicas. Se for roteiro, objeção ou técnica de venda, guarde a ideia e as frases-chave.\nResponda: {"titulo":"título curto do assunto","resumo":"markdown em tópicos"}` },
      ], 1800);
      if (r.erro === "limite") return responder({ ok: false, limite: true, espera: (r as any).espera });
      const resumo = String(r.json?.resumo || "").split("\n").filter((l) => !/desconto|b[ôo]nus|novo valor/i.test(l)).join("\n").trim();
      return responder(resumo ? { ok: true, titulo: String(r.json?.titulo || ""), resumo } : { ok: false, erro: r.erro || "Não consegui resumir esse arquivo." });
    }

    if (acao === "projeto_trecho") {
      // 1ª passada: tira os fatos de um pedaço (book, tabela de preços, memorial…) sem inventar
      const r = await chamarGroq(chave, modelo, [
        { role: "system", content: "Você é um corretor de imóveis sênior de São Paulo organizando o material de um empreendimento. Responda só JSON, em português correto." },
        { role: "user", content: `Projeto: ${String(corpo.projeto || "?")}\nArquivo: ${String(corpo.arquivo || "")} (parte ${Number(corpo.parte) || 1})\n\n${corta(String(corpo.texto || ""), 18000)}\n\nTire TODOS os fatos úteis para vender, sem inventar nada: nome, incorporadora/construtora, endereço e bairro, referências de localização, entrega, torres/andares/unidades, tipologias (dorms, suítes, vagas, metragens), lazer, diferenciais, especificações, condições e fluxo de pagamento, a tabela de preços e a DOCUMENTAÇÃO (se o arquivo for documento: tipo — matrícula, certidão, contrato de SCP, alvará, registro de incorporação, memorial —, número da matrícula e cartório, área do terreno, proprietário quando for empresa, CNPJ da SCP/SPE, ônus, hipotecas, penhoras ou averbações, datas e situação). Nunca copie CPF, RG ou dados pessoais de pessoas físicas. Na tabela, guarde o PREÇO DE TABELA (cheio) por unidade ou tipologia — IGNORE por completo colunas e valores de desconto, bônus ou "novo valor" (não copie nem mencione). Se a tabela for grande, resuma por tipologia/final (faixa de preço e de metragem) e liste até 25 unidades representativas.\nResponda: {"fatos":"texto em tópicos curtos"}` },
      ], 2200);
      if (r.erro === "limite") return responder({ ok: false, limite: true, espera: (r as any).espera });
      return responder(r.json?.fatos ? { ok: true, fatos: String(r.json.fatos) } : { ok: false, erro: r.erro || "Não consegui ler esse pedaço." });
    }

    if (acao === "ficha_projeto") {
      // 2ª passada: junta os fatos (+ pesquisa da incorporadora e da região na internet) numa ficha só
      const projeto = String(corpo.projeto || "").trim();
      const fatos = corta(String(corpo.fatos || ""), 20000);
      const atual = corta(String(corpo.atual || ""), 9000);
      let web = "";
      if (corpo.pesquisar) {
        let inc = String(corpo.incorporadora || "").trim();
        let regiaoAchada = "";
        if (!inc || !corpo.regiao) {
          const q = await chamarGroq(chave, modelo, [{ role: "user", content: `Do material abaixo, diga a incorporadora/construtora e a localização (rua se houver, bairro, cidade) do empreendimento ${projeto}. Responda só JSON {"incorporadora":"","regiao":""}.\n\n${corta(fatos, 6000)}` }], 200);
          inc ||= String(q.json?.incorporadora || "").trim();
          regiaoAchada = String(q.json?.regiao || "").trim();
        }
        const p1 = inc ? await pesquisarWeb(chave, `Pesquise na internet e resuma em português, em tópicos curtos e com as fontes: histórico da incorporadora/construtora "${inc}" (São Paulo): fundação, tamanho, principais empreendimentos entregues, se costuma entregar no prazo, reputação (Reclame Aqui, notícias), selos/prêmios. Depois, se achar, o empreendimento "${projeto}": lançamento, entrega prevista e o que se fala dele.`, `${inc} incorporadora histórico empreendimentos entregues reclame aqui`) : "";
        const reg = String(corpo.regiao || regiaoAchada || "").trim();
        const p2 = reg ? await pesquisarWeb(chave, `Pesquise na internet e resuma em português, em tópicos curtos: o que tem perto de ${reg}, São Paulo (metrô e distância a pé, avenidas, shoppings, parques, hospitais, escolas, faculdades, polos de emprego), perfil do bairro, valor médio do m² e do aluguel, e projetos que estão valorizando a região.`, `${reg} São Paulo bairro metrô o que tem perto valor m2`) : "";
        const wk = inc && !p1 ? await wikipedia(`${inc} incorporadora`) : "";
        web = [p1 && `INCORPORADORA E PROJETO (internet):\n${p1}`, wk, p2 && `REGIÃO (internet):\n${p2}`].filter(Boolean).join("\n\n");
      }
      const r = await chamarGroq(chave, modelo, [
        { role: "system", content: "Você é um corretor de imóveis sênior de São Paulo, focado em investidores. Monta a ficha de conhecimento de um empreendimento para o Copiloto consultar. Responda só JSON, em português correto." },
        { role: "user", content: `Projeto: ${projeto || "(descubra pelo material)"}\n${atual ? `FICHA ATUAL (mantenha TUDO o que continua certo, junte o material novo e, se o novo contradizer, fique com o novo):\n${atual}\n\n` : ""}FATOS DO MATERIAL (book, tabela, memorial…):\n${fatos}\n\n${web}\n\nMonte a ficha em Markdown com estas seções (pule a seção que não tiver informação; NÃO invente nada — vagas, lazer, números, percentuais: só o que estiver no material ou na pesquisa. Número de unidade (ex.: "unidade 32") NÃO é quantidade de unidades. Se o material não diz vagas, não escreva vagas. Proximidades e projetos da região só se vierem da pesquisa, com a fonte. Dado da internet que não bate com o material (CNPJ, razão social ou endereço diferentes) é de OUTRA empresa: descarte e, em Pontos de atenção, diga que não achou informação pública confiável):
## Resumo (3 linhas: o que é, onde, para quem)
## Incorporadora (quem é, histórico, entregas, reputação — diga a fonte quando vier da internet)
## Localização (bairro e referências; perto de quê, metrô a pé; perfil da região). Coloque o endereço com rua numa linha separada começando com "Endereço (só para o corretor, não mandar ao cliente):"
## Produto (torres, andares, unidades, entrega mês/ano, tipologias com dorms/suítes/vagas/metragens)
## Lazer e diferenciais
## Tabela de preços (preço de tabela cheio, por tipologia/final; faixa e unidades exemplo; data da tabela se tiver). Só preços que estão no material: NUNCA estime nem calcule preço. Se não veio tabela, escreva "Tabela de preços não veio no material". PROIBIDO escrever desconto, bônus, "novo valor" ou a palavra desconto em qualquer parte da ficha.
## Condições e fluxo de pagamento
## Documentação (cada documento recebido: tipo, número/cartório, data, o que comprova e se tem ônus/pendência; sem dados pessoais de pessoas físicas. Termine com "Documentos que posso mandar ao cliente:" listando SÓ os arquivos que foram recebidos — os títulos ### dos fatos —, nunca documentos que não vieram)
## Argumentos para investidor (só se o material tiver o produto ou os preços das unidades; nunca aplique o 1% ao terreno inteiro. Referência do corretor: aluguel de 1% do preço de tabela por mês — ex.: R$ 520.000 → R$ 5.200/mês; faça a conta certa por tipologia. Valorização e liquidez só com dado do material ou da internet, citando a fonte; sem número inventado)
## Pontos de atenção (o que o material não diz e vale confirmar)
Responda: {"titulo":"Projeto — Nome do empreendimento (Bairro)","incorporadora":"","regiao":"bairro, cidade","ficha":"markdown"}` },
      ], 3200);
      if (r.erro === "limite") return responder({ ok: false, limite: true, espera: (r as any).espera });
      if (r.json?.ficha) r.json.ficha = String(r.json.ficha).split("\n").filter((l) => !/desconto|b[ôo]nus|novo valor/i.test(l)).join("\n");
      return responder(r.json?.ficha ? { ok: true, ...r.json, pesquisou: !!web } : { ok: false, erro: r.erro || "Não consegui montar a ficha." });
    }

    if (acao === "book_dados") {
      // junta o que a IA viu em cada página do book e tira os dados do empreendimento para a apresentação
      const ps: any[] = Array.isArray(corpo.paginas) ? corpo.paginas.slice(0, 120) : [];
      const resumo = ps.map((x: any) => `Pág. ${x.n} [${x.tipo || "?"}] ${x.legenda || ""} — ${corta(String(x.dados || ""), 500)}${x.texto ? ` | texto: ${corta(String(x.texto), 600)}` : ""}`).join("\n");
      const r = await chamarGroq(chave, modelo, [
        { role: "system", content: "Você é um corretor de imóveis sênior de São Paulo. Lê o resumo do book de vendas de um empreendimento e organiza os dados. Responda só JSON, em português correto." },
        { role: "user", content: `Arquivo: ${String(corpo.arquivo || "")}\nPáginas do book:\n${corta(resumo, 24000)}\n\nRegras: não invente nada que não esteja no book; deixe null/vazio o que não aparecer. NUNCA escreva a rua nem o número do endereço (só bairro e cidade). Valores em reais inteiros, áreas em m².\nResponda: {"nome":"nome do empreendimento","construtora":"incorporadora/construtora","bairro":"","cidade":"São Paulo","uf":"SP","tipo":"Apartamento|Studio|Cobertura|Casa|Sala comercial","area_min":null,"area_max":null,"quartos_min":null,"quartos_max":null,"suites":null,"vagas_min":null,"vagas_max":null,"preco_a_partir":null,"entrega":"mês/ano ou vazio","andares":null,"torres":null,"unidades":null,"lazer":["itens de lazer"],"diferenciais":["diferenciais do projeto e das unidades"],"descricao":"2 parágrafos curtos, vendedores e verdadeiros, sobre o empreendimento e a região (sem rua)","plantas":[{"pagina":0,"legenda":"Planta 2 dorms. · 68 m²"}]}` },
      ], 2200);
      if (r.erro === "limite") return responder({ ok: false, limite: true, espera: (r as any).espera });
      return responder(r.json ? { ok: true, dados: r.json } : { ok: false, erro: r.erro || "Não consegui organizar os dados do book." });
    }

    if (acao === "testar") {
      const r = await chamarGroq(chave, modelo, [{ role: "system", content: "Responda só com JSON." }, { role: "user", content: 'Responda {"ok":true,"frase":"uma frase curta de boas-vindas para um corretor"}' }], 500);
      if (r.json) await sb.from("ia_config").update({ modelo: r.modelo }).eq("user_id", u.user.id);
      return responder(r.json ? { ok: true, frase: r.json.frase || "Pronto!", modelo: r.modelo } : { ok: false, erro: r.erro === "limite" ? "Limite do Groq atingido agora; tente em 1 minuto." : r.erro });
    }

    if (acao === "analisar") {
      const treino = await lerTreino(sb);
      const r = await chamarGroq(chave, modelo, [{ role: "system", content: REGRAS + blocoOrientacoes(treino) }, { role: "user", content: promptConversa(corpo.lead, corpo.mensagens) }]);
      if (r.erro === "limite") return responder({ ok: false, limite: true, espera: (r as any).espera });
      if (!r.json) return responder({ ok: false, erro: r.erro });
      return responder({ ok: true, analise: corrigirNegocio({ ...corrigirEtapa(r.json, corpo.mensagens, String(corpo.lead?.etapa || "")), etapa_atual_etiqueta: String(corpo.lead?.etapa || "") }, corpo.mensagens, String(corpo.lead?.etapa_negocio || ""), !!corpo.lead?.em_esteira), uso: r.uso });
    }

    if (acao === "conversar") {
      const sbW = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth, "x-inmovya-origem": "copiloto" } } });
      const hist = Array.isArray(corpo.mensagens) ? corpo.mensagens : [];
      const ultimaUser = String([...hist].reverse().find((m: any) => m.role === "user")?.content || "").replace(/\(agora:[^)]*\)/, "");
      const idxU = hist.map((m: any) => m.role).lastIndexOf("user");
      const ultimaAssistente = String([...hist.slice(0, Math.max(0, idxU))].reverse().find((m: any) => m.role === "assistant")?.content || "");
      const ctx: Ctx = { uid: u.user.id, cfg, fontes: Array.isArray(corpo.fontes) ? corpo.fontes : undefined, feitas: [], ui: [], pedir: [], ultimaUser, ultimaAssistente, conversas: corpo.conversas && typeof corpo.conversas === "object" ? corpo.conversas : {}, tentadas: Array.isArray(corpo.conversas_tentadas) ? corpo.conversas_tentadas : [] };
      const r: any = await conversar(sbW, chave, Array.isArray(corpo.mensagens) ? corpo.mensagens : [], ctx);
      if (r.precisa) return responder({ ok: true, precisa: r.precisa });
      if (r.erro === "limite") return responder({ ok: false, limite: true, espera: r.espera, feitas: ctx.feitas });
      return responder(r.resposta ? { ok: true, resposta: r.resposta, usadas: r.usadas, modelo: r.modelo, feitas: r.feitas, ui: r.ui } : { ok: false, erro: r.erro, feitas: ctx.feitas });
    }

    if (acao === "resumo_dia") {
      const linhas = (corpo.leads || []).slice(0, 40).map((l: any) => `- ${l.nome} · ${l.etapa} · ${l.temperatura} · prioridade ${l.prioridade} · ${corta(String(l.resumo || ""), 200)} · próximo: ${corta(String(l.proximo_passo || ""), 150)}`);
      const metas = corpo.metas ? `Metas e números do mês: ${corta(JSON.stringify(corpo.metas), 800)}\n` : "";
      const r = await chamarGroq(chave, modelo, [
        { role: "system", content: REGRAS },
        { role: "user", content: `${metas}Leads analisados hoje:\n${linhas.join("\n")}\n\nDê os insights do dia em JSON: {"manchete":"1 frase","foco_hoje":[{"lead":"nome","porque":"…","acao":"…"}],"alertas":["…"],"oportunidades":["…"],"dica":"1 dica prática de vendas para hoje"}. Máximo 5 itens em foco_hoje.` },
      ], 1600);
      if (r.erro === "limite") return responder({ ok: false, limite: true, espera: (r as any).espera });
      return responder(r.json ? { ok: true, insights: r.json } : { ok: false, erro: r.erro });
    }

    return responder({ ok: false, erro: "ação desconhecida" }, 400);
  } catch (e) {
    return responder({ ok: false, erro: (e as Error).message }, 200);
  }
});
