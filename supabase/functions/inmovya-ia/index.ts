// inmovya-ia: a inteligência do Inmovya (modelo aberto no Groq, chave do próprio Estevão).
// Ações: testar · analisar (lê a conversa de um lead e devolve etapa, perfil, próximo passo…)
//        buscar (procura imóveis no QuintoAndar pelo perfil) · resumo_dia (insights do dia)
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-inmovya-origem",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const responder = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const REGRAS = `Você é a Inmovya IA, assistente de um corretor de imóveis de São Paulo (Estevão), que atende principalmente investidores.
Etapas do funil (use exatamente estes nomes):
- "20%": primeiro contato; o lead ainda não foi qualificado ou ainda não recebeu material.
- "50%": já recebeu material E está qualificado (sabemos o objetivo e pelo menos região ou ticket/entrada).
- "70%": em negociação: pediu/recebeu simulação ou proposta, visita marcada ou feita, mandou documentos, discute valores/condições.
- "Fechado": venda fechada (assinou, pagou sinal/ato, confirmou a compra).
Qualificação que o corretor busca: objetivo (investimento ou moradia), dormitórios, vaga, região, ticket (valor máximo), entrada disponível, planta ou pronto, prazo.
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

// ---------- QuintoAndar ----------
const slug = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
async function buscarQuintoAndar(perfil: any) {
  const regioes: string[] = (Array.isArray(perfil?.regioes) ? perfil.regioes : []).map(String).filter(Boolean).slice(0, 3);
  const max = Number(perfil?.ticket_max) || 0;
  const dorms = Number(perfil?.dorms) || 0;
  const faixa = max ? `/de-${Math.round(max * 0.55 / 1000) * 1000}-a-${Math.round(max * 1.05 / 1000) * 1000}-venda` : "";
  const quartos = dorms ? `/${dorms}-quartos` : "";
  const lugares = regioes.length ? regioes.map((r) => `${slug(r)}-sao-paulo-sp-brasil`) : ["sao-paulo-sp-brasil"];
  const achados = new Map<string, any>();
  for (const lugar of lugares) {
    const url = `https://www.quintoandar.com.br/comprar/imovel/${lugar}${faixa}${quartos}`;
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html", "Accept-Language": "pt-BR" } });
      if (!r.ok) continue;
      const html = await r.text();
      const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
      if (!m) continue;
      const casas = JSON.parse(m[1])?.props?.pageProps?.initialState?.houses || {};
      for (const h of Object.values<any>(casas)) {
        if (!h?.id || !h.forSale || !h.salePrice) continue;
        if (max && h.salePrice > max * 1.08) continue;
        achados.set(String(h.id), {
          fonte: "QuintoAndar",
          id: String(h.id),
          titulo: `${h.type || "Imóvel"} ${h.bedrooms ? `${h.bedrooms} quartos` : ""} · ${h.neighbourhood || h.regionName || ""}`.replace(/\s+/g, " ").trim(),
          bairro: h.neighbourhood || h.regionName || "",
          preco: h.salePrice,
          area: h.area || null,
          quartos: h.bedrooms ?? null,
          vagas: h.parkingSpots ?? null,
          condominio_iptu: h.condoIptu || null,
          aluguel: h.forRent ? h.rentPrice || null : null,
          rentabilidade: typeof h.yield === "number" ? h.yield : null, // ao mês (ex.: 0.0052 = 0,52%)
          foto: h.banner ? `https://www.quintoandar.com.br/img/med/${h.banner}` : null,
          link: `https://www.quintoandar.com.br/imovel/${h.id}/comprar`,
        });
      }
    } catch { /* tenta o próximo lugar */ }
  }
  const lista = [...achados.values()];
  const invest = String(perfil?.objetivo || "").startsWith("invest");
  lista.sort((a, b) => (invest ? (b.rentabilidade || 0) - (a.rentabilidade || 0) : Math.abs((max || a.preco) - a.preco) - Math.abs((max || b.preco) - b.preco)));
  return { imoveis: lista.slice(0, 8), buscou: lugares.length, filtros: { regioes, ticket_max: max || null, dorms: dorms || null } };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const auth = req.headers.get("Authorization") || "";
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: u } = await sb.auth.getUser();
    if (!u?.user) return responder({ ok: false, erro: "Faça login no Inmovya." }, 401);
    const corpo = await req.json().catch(() => ({}));
    const acao = String(corpo?.acao || "");

    if (acao === "buscar") return responder({ ok: true, ...(await buscarQuintoAndar(corpo.perfil || {})) });

    const { data: cfg } = await sb.from("ia_config").select("groq_key, modelo").maybeSingle();
    const chave = String(corpo?.chave || cfg?.groq_key || "").trim();
    const modelo = String(cfg?.modelo || "llama-3.3-70b-versatile");
    if (!chave) return responder({ ok: false, erro: "Cole a sua chave do Groq na tela Inmovya IA." });

    if (acao === "testar") {
      const r = await chamarGroq(chave, modelo, [{ role: "system", content: "Responda só com JSON." }, { role: "user", content: 'Responda {"ok":true,"frase":"uma frase curta de boas-vindas para um corretor"}' }], 500);
      if (r.json) await sb.from("ia_config").update({ modelo: r.modelo }).eq("user_id", u.user.id);
      return responder(r.json ? { ok: true, frase: r.json.frase || "Pronto!", modelo: r.modelo } : { ok: false, erro: r.erro === "limite" ? "Limite do Groq atingido agora; tente em 1 minuto." : r.erro });
    }

    if (acao === "analisar") {
      const r = await chamarGroq(chave, modelo, [{ role: "system", content: REGRAS }, { role: "user", content: promptConversa(corpo.lead, corpo.mensagens) }]);
      if (r.erro === "limite") return responder({ ok: false, limite: true, espera: (r as any).espera });
      if (!r.json) return responder({ ok: false, erro: r.erro });
      return responder({ ok: true, analise: r.json, uso: r.uso });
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
