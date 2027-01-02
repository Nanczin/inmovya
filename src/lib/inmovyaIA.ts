// Inmovya IA: lê as conversas do WhatsApp (pelo Inmovya Scale, com o WhatsApp Web aberto), manda cada
// conversa nova para a IA (modelo aberto no Groq, chave do Estevão), muda a etapa do lead quando a conversa
// mostra que ele AVANÇOU (20% → 50% → 70%) — no Inmovya E na etiqueta do WhatsApp — e guarda os insights
// (resumo, próximo passo, mensagem sugerida, perfil) e imóveis do QuintoAndar que combinam com o perfil.
// Nunca envia mensagem para lead: a mensagem sugerida só vai para a caixa de texto quando ele clica.
import { pedirEtiquetasPeloPC } from "@/lib/etiquetasOpenWA";
import { supabase } from "@/integrations/supabase/client";
import { supabaseComOrigem, registrarAcao } from "@/lib/historicoAcoes";
import { lerConversasAgora, etapaPelasEtiquetas, type ConversaWA } from "@/lib/oPlano";
import { checarExtensao, extensaoAtualizada } from "@/lib/esteiras";
import { conversaParaIA } from "@/lib/midiaIA";

const db = supabase as any;
const dbIA = supabaseComOrigem("ia") as any;

export type IAConfig = { orulo_client_id?: string | null; orulo_client_secret?: string | null; groq_key: string | null; modelo: string; ligada: boolean; intervalo_min: number; ultima_rodada: string | null; ultima_rodada_resumo: any };
export type Perfil = { objetivo?: string; dorms?: number | null; vagas?: number | null; regioes?: string[]; ticket_max?: number | null; entrada?: number | null; planta_ou_pronto?: string; prazo?: string };
export type Imovel = { fonte: string; id: string; titulo: string; bairro: string; preco: number; area: number | null; quartos: number | null; vagas: number | null; condominio_iptu: number | null; aluguel: number | null; rentabilidade: number | null; foto: string | null; link: string; vizinho?: boolean; porque?: string; ideal?: boolean; porque_ia?: string; empreendimento?: boolean; etapa?: string };

// onde buscar imóveis: QuintoAndar (prontos/usados) e/ou Órulo (lançamentos e empreendimentos)
export type FonteBusca = "quintoandar" | "orulo";
const CHAVE_FONTES = "inmovya.busca.fontes";
export function getFontes(): FonteBusca[] {
  try { const v = JSON.parse(localStorage.getItem(CHAVE_FONTES) || "null"); if (Array.isArray(v) && v.length) return v; } catch { /* ok */ }
  return ["quintoandar", "orulo"];
}
export function setFontes(f: FonteBusca[]) {
  try { localStorage.setItem(CHAVE_FONTES, JSON.stringify(f.length ? f : ["quintoandar"])); } catch { /* ok */ }
  window.dispatchEvent(new CustomEvent("inmovya:fontes"));
}
export type LeadIA = {
  lead_id: string;
  telefone: string | null;
  etapa: string | null;
  etapa_antes: string | null;
  etapa_negocio?: string | null;
  negocio_antes?: string | null;
  negocio_sugestao?: string | null;
  mudou_etapa: boolean;
  motivo: string | null;
  temperatura: string | null;
  prioridade: number | null;
  resumo: string | null;
  proximo_passo: string | null;
  mensagem_sugerida: string | null;
  objecoes: string[] | null;
  perfil: Perfil;
  imoveis: Imovel[];
  ultima_msg: string | null;
  analisado_em: string;
  erro: string | null;
};

export const ETIQUETAS_IA = ["20%", "50%", "70%", "75%"];
const ETAPAS_WA = ["20%", "50%", "70%", "75%"];
const ORDEM: Record<string, number> = { "20%": 1, "50%": 2, "70%": 3, "75%": 3, Fechado: 4 };
const MAX_POR_RODADA = 40;
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ult8 = (t?: string | null) => String(t || "").replace(/\D/g, "").slice(-8);

export async function lerConfig(): Promise<IAConfig | null> {
  const { data } = await db.from("ia_config").select("*").maybeSingle();
  return data || null;
}
export async function salvarConfig(p: Partial<IAConfig>) {
  const { data: u } = await supabase.auth.getUser();
  const { error } = await db.from("ia_config").upsert({ user_id: u?.user?.id, ...p, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) throw error;
}

async function chamar(acao: string, corpo: any = {}) {
  const { data, error } = await supabase.functions.invoke("inmovya-ia", { body: { acao, ...corpo } });
  if (error) throw new Error("O servidor da Inmovya IA não respondeu. Tente de novo.");
  return data;
}
export const testarChave = (chave?: string) => chamar("testar", chave ? { chave } : {});
// o texto legal da Órulo ("preço a partir de… IMPORTANTE…") não serve para o corretor: fica de fora
const semAvisoLegal = (l?: string[]) => (l || []).filter((x) => !/^Órulo: empreendimentos com preço/i.test(String(x)) && !/IMPORTANTE: Os valores exibidos/i.test(String(x)));
export type ResultadoBusca = { imoveis: Imovel[]; avisos: string[]; resumo: string; entendi_pedido?: string; entendi?: string; evidencias?: string[]; falta_saber?: string[]; perfil?: Perfil; lido?: { mensagens: number; audios: number; fotos: number; fonte: string } };
/** Busca no QuintoAndar pelo perfil; `pedido` (texto livre) refina: "studio até 450 mil perto do metrô". */
export async function buscarImoveisDetalhado(perfil: Perfil, pedido = "", anteriores: Imovel[] = []): Promise<ResultadoBusca> {
  const r = await chamar("buscar", { perfil, pedido, fontes: getFontes(), anteriores: anteriores.slice(0, 8).map((x) => ({ titulo: x.titulo, preco: x.preco, area: x.area, vagas: x.vagas })) });
  if (!r?.ok) throw new Error(r?.erro || "Não consegui buscar imóveis.");
  return { imoveis: r.imoveis || [], avisos: semAvisoLegal(r.avisos), resumo: r.filtros?.resumo || "", entendi_pedido: r.entendi_pedido || "" };
}
/** Lê a conversa do lead (com áudios transcritos, se o OpenWA estiver ligado), entende o que ele procura e acha os imóveis ideais. */
export async function buscarIdealPelaConversa(leadId: string, telefone: string | null, perfil: Perfil, pedido = "", anteriores: Imovel[] = []): Promise<ResultadoBusca> {
  const { conversaParaIA } = await import("@/lib/midiaIA");
  const { conversaGuardada } = await import("@/lib/openwa");
  let conversa = telefone ? await conversaParaIA(telefone, leadId, 50, 10, 4) : null;
  let fonte = conversa?.length ? "WhatsApp (OpenWA)" : "";
  if (!conversa?.length) {
    conversa = (await conversaGuardada(leadId, 60)).map((m) => ({ quem: m.deMim ? "corretor" : "lead", texto: m.texto, hora: m.quando })) as any;
    if (conversa?.length) fonte = "mensagens guardadas no Inmovya";
  }
  if (!conversa?.length && telefone) {
    // sem OpenWA: lê pelo WhatsApp Web aberto (Inmovya Scale)
    const { lerConversas } = await import("@/lib/oPlano");
    const r = await lerConversas({ telefones: [telefone], limite: 40 }, 30000).catch(() => null);
    if (r && "conversas" in r) conversa = (r.conversas[0]?.mensagens || []) as any;
    if (conversa?.length) fonte = "WhatsApp Web (sem ouvir os áudios)";
  }
  if (!conversa?.length) throw new Error("Não achei a conversa desse lead. Ligue o OpenWA ou abra o WhatsApp Web neste computador.");
  const doLead = (conversa || []).filter((m: any) => m.quem === "lead");
  const lido = { mensagens: (conversa || []).length, audios: doLead.filter((m: any) => /^\[(áudio|vídeo)/i.test(m.texto) && String(m.texto).length > 12).length, fotos: doLead.filter((m: any) => /^\[foto/i.test(m.texto) && String(m.texto).length > 12).length, fonte };
  const r = await chamar("buscar", { perfil, pedido, conversa, fontes: getFontes(), anteriores: anteriores.slice(0, 8).map((x) => ({ titulo: x.titulo, preco: x.preco, area: x.area, vagas: x.vagas })) });
  if (!r?.ok) throw new Error(r?.erro || "Não consegui buscar imóveis.");
  return { imoveis: r.imoveis || [], avisos: semAvisoLegal(r.avisos), resumo: r.filtros?.resumo || "", entendi_pedido: r.entendi_pedido || "", entendi: r.entendi || "", evidencias: r.evidencias || [], falta_saber: r.falta_saber || [], perfil: r.perfil, lido };
}
export async function buscarImoveis(perfil: Perfil): Promise<Imovel[]> {
  return (await buscarImoveisDetalhado(perfil)).imoveis;
}

async function analisarComEspera(lead: any, mensagens: any[]) {
  for (let t = 0; t < 4; t++) {
    const r = await chamar("analisar", { lead, mensagens });
    if (r?.ok) return r.analise;
    if (r?.limite) {
      await dormir(Math.min(65, Math.max(5, Number(r.espera) || 20)) * 1000);
      continue;
    }
    throw new Error(r?.erro || "A IA não respondeu.");
  }
  throw new Error("O limite grátis do Groq está cheio agora; continuo na próxima rodada.");
}

export type Progresso = { fase: "lista" | "lendo" | "midias" | "analisando" | "imoveis" | "resumo" | "pronto"; feitos: number; total: number; atual?: string };
export type ResultadoRodada = { analisados: number; mudancas: { nome: string; de: string; para: string }[]; erros: string[]; semNovidade: number; insights?: any };

let rodando = false;
export const iaRodando = () => rodando;

/** Uma rodada: lê as conversas que mudaram, analisa, aplica as mudanças de etapa e guarda os insights. */
export async function rodadaIA(opts: { todas?: boolean; aoProgresso?: (p: Progresso) => void } = {}): Promise<ResultadoRodada> {
  if (rodando) throw new Error("A Inmovya IA já está analisando.");
  // trava entre abas do Inmovya
  const trava = Number(localStorage.getItem("inmovya.ia.rodando") || 0);
  if (Date.now() - trava < 20 * 60000) throw new Error("A Inmovya IA já está analisando em outra aba.");
  rodando = true;
  localStorage.setItem("inmovya.ia.rodando", String(Date.now()));
  const res: ResultadoRodada = { analisados: 0, mudancas: [], erros: [], semNovidade: 0 };
  const prog = (p: Progresso) => opts.aoProgresso?.(p);
  try {
    if (!(await checarExtensao(1500)) || !extensaoAtualizada("1.41.0")) throw new Error("Abra o WhatsApp Web neste computador com o Inmovya Scale atualizado.");
    prog({ fase: "lista", feitos: 0, total: 0 });
    const lista = await lerConversasAgora({ modo: "lista", etiquetas: ETIQUETAS_IA }, 30000);
    if (!("conversas" in lista)) throw new Error(`Não consegui ler o WhatsApp: ${lista.erro}`);

    const [{ data: leads }, { data: feitos }, { data: tarefas }] = await Promise.all([
      db.from("leads").select("id, nome, telefone, status, tags, origem, observacoes, esteira_id"),
      db.from("lead_ia").select("lead_id, ultima_msg, perfil, imoveis, analisado_em"),
      db.from("tasks").select("lead_id, title, due_date, status").neq("status", "completed").limit(500),
    ]);
    const porTel = new Map<string, any>();
    for (const l of leads || []) if (ult8(l.telefone).length === 8) porTel.set(ult8(l.telefone), l);
    const jaFeito = new Map<string, any>((feitos || []).map((f: any) => [f.lead_id, f]));
    const lembretes = new Map<string, string>();
    for (const t of tarefas || []) if (t.lead_id) lembretes.set(t.lead_id, [lembretes.get(t.lead_id), `${t.title}${t.due_date ? ` (${new Date(t.due_date).toLocaleDateString("pt-BR")})` : ""}`].filter(Boolean).join("; "));

    // só quem tem conversa nova desde a última análise
    const alvo = (lista.conversas as ConversaWA[])
      .map((c) => ({ c, lead: porTel.get(ult8(c.telefone)) }))
      .filter((x) => x.lead && x.c.chatId)
      // só leads do funil: etapa 20/50/70 (no Inmovya ou na etiqueta) ou em esteira
      .filter((x) => ["20%", "50%", "70%", "75%"].includes(x.lead.status) || x.lead.esteira_id || !!etapaPelasEtiquetas(x.c.etiquetas || []))
      .filter((x) => {
        const f = jaFeito.get(x.lead.id);
        if (opts.todas || !f?.ultima_msg) return true;
        return x.c.ultima && new Date(x.c.ultima).getTime() > new Date(f.ultima_msg).getTime() + 1000;
      })
      .sort((a, b) => new Date(b.c.ultima || 0).getTime() - new Date(a.c.ultima || 0).getTime())
      .slice(0, MAX_POR_RODADA);
    res.semNovidade = (lista.conversas as ConversaWA[]).length - alvo.length;

    // lê as conversas em lotes de 5
    const lidas = new Map<string, ConversaWA>();
    for (let i = 0; i < alvo.length; i += 5) {
      prog({ fase: "lendo", feitos: i, total: alvo.length });
      const r = await lerConversasAgora({ chatIds: alvo.slice(i, i + 5).map((x) => x.c.chatId!), carregar: true, limite: 30 }, 60000);
      if ("conversas" in r) for (const c of r.conversas) if (c.chatId) lidas.set(c.chatId, c);
      await dormir(300);
    }

    const analisados: any[] = [];
    for (let i = 0; i < alvo.length; i++) {
      const { c, lead } = alvo[i];
      const conversa = lidas.get(c.chatId!) || c;
      prog({ fase: "analisando", feitos: i, total: alvo.length, atual: lead.nome });
      if (!conversa.mensagens?.length) continue;
      try {
        const etapaWA = etapaPelasEtiquetas(conversa.etiquetas || []) || "";
        // com o OpenWA ligado, a IA lê também os áudios (transcritos) e as fotos (descritas)
        if (conversa.telefone) prog({ fase: "midias", feitos: i, total: alvo.length, atual: lead.nome });
        const comMidias = conversa.telefone ? await conversaParaIA(conversa.telefone, lead.id) : null;
        prog({ fase: "analisando", feitos: i, total: alvo.length, atual: lead.nome });
        // ligações registradas (o que foi tratado por telefone) entram na conversa, na ordem do tempo
        const { data: ligs } = await db.from("lead_timeline").select("title, description, created_at").eq("lead_id", lead.id).eq("type", "call").order("created_at", { ascending: false }).limit(10);
        const base = (comMidias?.length ? comMidias : conversa.mensagens) as any[];
        const comLigacoes = [
          ...base,
          ...((ligs as any[]) || []).map((l) => ({ quem: "corretor", hora: l.created_at, texto: `[${String(l.title || "📞 Ligação").replace(/^📞\s*/, "📞 ")} por telefone]${l.description ? ` O que conversamos: ${l.description}` : ""}` })),
        ].sort((x, y) => new Date(x.hora || 0).getTime() - new Date(y.hora || 0).getTime());
        const a = await analisarComEspera(
          { nome: lead.nome, etapa: etapaWA || lead.status, etapa_negocio: lead.status || "", em_esteira: !!lead.esteira_id, etiquetas: conversa.etiquetas, tags: lead.tags, origem: lead.origem, observacoes: lead.observacoes, lembretes: lembretes.get(lead.id) || "" },
          comLigacoes,
        );
        const etapaIA = String(a?.etapa || "").replace("75%", "70%");
        const confianca = Number(a?.confianca) || 0;
        // muda sozinha só quando AVANÇA entre 20/50/70 com boa confiança; "Fechado" e voltar de etapa ficam como sugestão
        const avanca = ["20%", "50%", "70%"].includes(etapaIA) && (ORDEM[etapaIA] || 0) > (ORDEM[etapaWA] || 0) && confianca >= 0.75;
        let mudou = false;
        if (avanca && conversa.telefone) {
          const w = await pedirEtiquetas(conversa.telefone, etapaIA);
          // a etiqueta 20/50/70 do WhatsApp continua acompanhando; a etapa do Negócios é decidida abaixo
          if (w) {
            await db.from("lead_timeline").insert({ lead_id: lead.id, type: "note", title: `Inmovya IA: etiqueta ${etapaWA || "sem etiqueta"} → ${etapaIA}`, description: a?.motivo || "", author: "Inmovya IA" });
            mudou = true;
          } else res.erros.push(`${lead.nome}: não consegui trocar a etiqueta no WhatsApp`);
        }
        // Negócios: a IA segue as etapas do quadro, uma de cada vez
        const etapaNeg = String(a?.etapa_negocio || "");
        const negAntes = lead.status || null;
        let mudouNeg = false;
        if (a?.negocio_avanca && etapaNeg && etapaNeg !== lead.status) {
          const { error: eNeg } = await dbIA.from("leads").update({ status: etapaNeg }).eq("id", lead.id);
          if (!eNeg) {
            await db.from("lead_timeline").insert({ lead_id: lead.id, type: "note", title: `Inmovya IA: ${lead.status || "sem etapa"} → ${etapaNeg}`, description: a?.motivo_negocio || a?.motivo || "", author: "Inmovya IA" });
            res.mudancas.push({ nome: lead.nome, de: lead.status || "sem etapa", para: etapaNeg });
            lead.status = etapaNeg;
            mudouNeg = true;
          } else res.erros.push(`${lead.nome}: não consegui mudar a etapa no Negócios`);
        }
        const perfil: Perfil = a?.perfil && typeof a.perfil === "object" ? a.perfil : {};
        const antes = jaFeito.get(lead.id);
        let imoveis: Imovel[] = antes?.imoveis || [];
        const perfilMudou = JSON.stringify(perfil) !== JSON.stringify(antes?.perfil || {});
        if (a?.precisa_imoveis && (perfil.regioes?.length || perfil.ticket_max) && (perfilMudou || !imoveis.length)) {
          prog({ fase: "imoveis", feitos: i, total: alvo.length, atual: lead.nome });
          imoveis = await buscarImoveis(perfil).catch(() => imoveis);
        }
        const linha = {
          lead_id: lead.id,
          telefone: conversa.telefone,
          etapa: mudou ? etapaIA : etapaIA || etapaWA,
          etapa_antes: etapaWA || null,
          mudou_etapa: mudou,
          etapa_negocio: mudouNeg ? etapaNeg : lead.status || null,
          negocio_antes: mudouNeg ? negAntes : null,
          negocio_sugestao: a?.negocio_sugestao || null,
          motivo: a?.motivo_negocio || a?.motivo || null,
          temperatura: a?.temperatura || null,
          prioridade: Number(a?.prioridade) || null,
          resumo: a?.resumo || null,
          proximo_passo: a?.proximo_passo || null,
          mensagem_sugerida: a?.mensagem_sugerida || null,
          objecoes: Array.isArray(a?.objecoes) ? a.objecoes.filter(Boolean).slice(0, 6) : [],
          perfil,
          imoveis,
          ultima_msg: conversa.ultima,
          analisado_em: new Date().toISOString(),
          erro: null,
        };
        await db.from("lead_ia").upsert(linha, { onConflict: "lead_id" });
        analisados.push({ nome: lead.nome, ...linha });
        res.analisados++;
      } catch (e: any) {
        res.erros.push(`${lead.nome}: ${e?.message || "erro"}`);
        if (/limite grátis/.test(e?.message || "")) break;
      }
      await dormir(1500); // respiro para o limite grátis
    }

    // insights do dia (com todos os analisados nas últimas 24h)
    prog({ fase: "resumo", feitos: alvo.length, total: alvo.length });
    const { data: recentes } = await db.from("lead_ia").select("lead_id, etapa, temperatura, prioridade, resumo, proximo_passo").gte("analisado_em", new Date(Date.now() - 24 * 3600e3).toISOString()).order("prioridade", { ascending: false }).limit(40);
    const nomes = new Map((leads || []).map((l: any) => [l.id, l.nome]));
    if ((recentes || []).length) {
      const r = await chamar("resumo_dia", { leads: (recentes || []).map((x: any) => ({ ...x, nome: nomes.get(x.lead_id) || "?" })) }).catch(() => null);
      if (r?.ok) res.insights = r.insights;
    }
    await salvarConfig({ ultima_rodada: new Date().toISOString(), ultima_rodada_resumo: { ...res, quando: new Date().toISOString() } } as any);
    if (res.analisados || res.mudancas.length)
      registrarAcao("ia", `🧠 Inmovya IA leu ${res.analisados} conversa${res.analisados === 1 ? "" : "s"}${res.mudancas.length ? ` e mudou ${res.mudancas.length} etapa${res.mudancas.length === 1 ? "" : "s"}` : ""}`);
    prog({ fase: "pronto", feitos: alvo.length, total: alvo.length });
    return res;
  } finally {
    rodando = false;
    localStorage.removeItem("inmovya.ia.rodando");
  }
}

// troca a etiqueta de etapa no WhatsApp: põe a nova e tira as outras de etapa
/** Aplica no WhatsApp as etiquetas que a IA mudou pelo servidor (mensagens que chegaram pelo OpenWA). */
export async function aplicarEtiquetasPendentes(): Promise<number> {
  const temScale = (await checarExtensao(1500)) && extensaoAtualizada("1.41.0");
  const { data } = await db.from("lead_ia").select("lead_id, telefone, etiqueta_pendente").not("etiqueta_pendente", "is", null).limit(20);
  let feitas = 0;
  for (const x of data || []) {
    if (!x.telefone) continue;
    // sem o Inmovya Scale (ex.: pelo celular): o OpenWA do PC aplica
    if (!temScale) {
      await pedirEtiquetasPeloPC(x.telefone, [x.etiqueta_pendente], ETAPAS_WA.filter((e) => e !== x.etiqueta_pendente)).then(
        () => db.from("lead_ia").update({ etiqueta_pendente: null }).eq("lead_id", x.lead_id),
        () => undefined,
      );
      feitas++;
      continue;
    }
    if (await pedirEtiquetas(x.telefone, x.etiqueta_pendente)) {
      await db.from("lead_ia").update({ etiqueta_pendente: null }).eq("lead_id", x.lead_id);
      feitas++;
    }
    await dormir(1500);
  }
  return feitas;
}

function pedirEtiquetas(telefone: string, etapa: string) {
  return new Promise<boolean>((resolve) => {
    const token = crypto.randomUUID();
    const fim = window.setTimeout(() => {
      window.removeEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
      resolve(false);
    }, 20000);
    const ouvir = (ev: CustomEvent) => {
      if (ev.detail?.token !== token) return;
      window.clearTimeout(fim);
      window.removeEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
      const d = ev.detail?.ok ? (ev.detail.conversas || [])[0] : null;
      resolve(!!d?.ok);
    };
    window.addEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
    window.dispatchEvent(new CustomEvent("INMOVYA_LER_CONVERSAS", { detail: { token, args: { modo: "etiquetar", telefone, adicionar: [etapa], remover: ETAPAS_WA.filter((x) => x !== etapa) } } }));
  });
}
