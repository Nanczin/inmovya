// O Plano: o Inmovya grava um "pedido" no banco e abre o Claude com o comando pronto.
// A skill orquestrar-vendas (time de agentes) lê o pedido, gera o plano e grava em "planos".
// A aba O Plano mostra os planos ao vivo; só mensagens aprovadas ou editadas são enviadas.
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { checarExtensao, enviarPeloWhatsApp, extensaoAtualizada, telefoneWhatsApp } from "@/lib/esteiras";
import { isWhatsAppOcupado, setWhatsAppOcupado } from "@/lib/whatsappOcupado";

const db = supabase as any; // tabelas novas ainda não estão nos tipos gerados

export type StatusPedido = "pendente" | "processando" | "pronto" | "erro";
export type StatusMensagem = "pendente" | "aprovada" | "editada" | "descartada" | "enviada";

export interface PlanoPedido {
  id: string;
  created_at: string;
  tipo: "lead" | "dia" | "leads";
  lead_id: string | null;
  origem: "crm" | "scale";
  contexto: any;
  status: StatusPedido;
  erro_msg: string | null;
}
export interface PlanoMensagem {
  ordem: number;
  texto: string;
  agente?: string;
  porque?: string;
  status: StatusMensagem;
  lead_id?: string | null; // no plano do dia, cada mensagem pode ser de um lead
  enviada_em?: string | null;
  erro?: string | null;
}
export type SituacaoLead = "agir_hoje" | "esperar" | "nutricao";
export interface PlanoPrioridade {
  ordem: number;
  lead_id?: string | null;
  acao: string;
  bloco?: string;
  // opcionais (planos novos): como fazer o lead subir de etapa
  etapa_atual?: string | null; // "20%" | "50%" | "70%"
  proxima_etapa?: string | null; // "50%" | "70%" | "Fechado"
  o_que_falta?: string | null;
  situacao?: SituacaoLead | null;
  nome?: string | null; // para lead que ainda não está no Inmovya
  telefone?: string | null;
  feito?: boolean; // marcado pelo Estevão como executado
  feito_em?: string | null;
}
export interface Plano {
  id: string;
  created_at: string;
  pedido_id: string | null;
  lead_id: string | null;
  diagnostico: string | null;
  proximo_passo: string | null;
  prazo: string | null;
  mensagens: PlanoMensagem[];
  prioridades: PlanoPrioridade[];
}

const dig = (t?: string | null) => String(t || "").replace(/\D/g, "");

// ---------- conversas do WhatsApp (pelo Inmovya Scale, com o WhatsApp Web aberto) ----------
export type ConversaWA = {
  chatId?: string;
  telefone: string;
  nome: string;
  etiquetas: string[];
  ultima: string | null;
  naoLidas: number;
  mensagens: { quem: "lead" | "corretor"; texto: string; hora: string | null }[];
  conversaIncompleta?: boolean;
  motivoIncompleta?: string;
};
/** Lê as conversas do WhatsApp Web aberto (só leitura). null = WhatsApp/Scale indisponível. */
type ArgsConversas = { telefones?: string[]; etiquetas?: string[]; limite?: number; maxConversas?: number; todas?: boolean };
/**
 * Lê as conversas do WhatsApp. 1º tenta o Inmovya Scale (WhatsApp Web aberto neste computador);
 * se não der, usa o WhatsApp do servidor (OpenWA na Oracle), que funciona com o notebook desligado.
 */
export async function lerConversas(args: ArgsConversas, timeoutMs = 30000): Promise<({ conversas: ConversaWA[]; fonte?: string }) | { erro: string }> {
  let erro = "";
  if (!(await checarExtensao(1500))) erro = "o Inmovya Scale não está neste navegador (o Inmovya aberto no computador completa com o WhatsApp)";
  else if (!extensaoAtualizada("1.39.0")) erro = "o Inmovya Scale está desatualizado (precisa da versão 1.39 para ler as conversas)";
  else {
    const r = await lerConversasAgora(args, timeoutMs);
    if ("conversas" in r) return { ...r, fonte: "WhatsApp Web (Inmovya Scale)" };
    erro = r.erro;
  }
  const srv = await lerConversasServidor(args).catch(() => null);
  if (srv) return { conversas: srv, fonte: "WhatsApp do servidor" };
  return { erro };
}

/** Situação do WhatsApp do servidor (null = não existe / sem sinal). */
export async function servidorWhatsApp() {
  const { data } = await db.from("whatsapp_servidor").select("status, aprovado, ultimo_sinal, ultima_etiquetas, telefone").maybeSingle();
  if (!data?.aprovado) return null;
  const sinal = data.ultimo_sinal ? Date.now() - new Date(data.ultimo_sinal).getTime() : Infinity;
  return { ...data, ativo: data.status === "conectado" && sinal < 15 * 60_000 } as any;
}

/** Conversas gravadas pelo servidor (tabelas whatsapp_mensagens e whatsapp_etiquetas). */
async function lerConversasServidor(args: ArgsConversas): Promise<ConversaWA[] | null> {
  const srv = await servidorWhatsApp();
  if (!srv) return null;
  const limite = Math.min(60, Math.max(1, args.limite || 20));
  const max = args.todas ? 3000 : Math.min(150, Math.max(1, args.maxConversas || 60));
  let chats: { chat_id: string; telefone: string | null; nome: string | null; etiquetas: string[]; ultima_atividade: string | null; nao_lidas: number }[] = [];
  if (args.etiquetas?.length) {
    // etiquetas lidas há no máximo 2 h; senão, o servidor não está em dia
    if (!srv.ultima_etiquetas || Date.now() - new Date(srv.ultima_etiquetas).getTime() > 2 * 3600_000) return null;
    const { data } = await db.from("whatsapp_etiquetas").select("chat_id, telefone, nome, etiquetas, ultima_atividade, nao_lidas").overlaps("etiquetas", args.etiquetas).order("ultima_atividade", { ascending: false, nullsFirst: false }).limit(max);
    chats = data || [];
  } else if (args.telefones?.length) {
    const finais = args.telefones.map((t) => dig(t).slice(-8)).filter((k) => k.length === 8);
    for (const k of finais.slice(0, 20)) {
      const { data: e } = await db.from("whatsapp_etiquetas").select("chat_id, telefone, nome, etiquetas, ultima_atividade, nao_lidas").like("telefone", `%${k}`).limit(1);
      if (e?.[0]) chats.push(e[0]);
      else {
        const { data: m } = await db.from("whatsapp_mensagens").select("chat_id, telefone, nome, hora").like("telefone", `%${k}`).order("hora", { ascending: false }).limit(1);
        if (m?.[0]) chats.push({ chat_id: m[0].chat_id, telefone: m[0].telefone, nome: m[0].nome, etiquetas: [], ultima_atividade: m[0].hora, nao_lidas: 0 });
      }
    }
    if (!chats.length) return null;
  } else return null;
  const conversas: ConversaWA[] = [];
  for (let i = 0; i < chats.length; i += 25) {
    const grupo = chats.slice(i, i + 25);
    const { data: msgs } = await db
      .from("whatsapp_mensagens")
      .select("chat_id, de_mim, texto, hora")
      .in("chat_id", grupo.map((c) => c.chat_id))
      .order("hora", { ascending: false })
      .limit(grupo.length * limite);
    grupo.forEach((c) => {
      const minhas = ((msgs as any[]) || []).filter((m) => m.chat_id === c.chat_id).slice(0, limite).reverse();
      conversas.push({
        telefone: c.telefone || "",
        nome: c.nome || "",
        etiquetas: c.etiquetas || [],
        ultima: c.ultima_atividade || minhas[minhas.length - 1]?.hora || null,
        naoLidas: c.nao_lidas || 0,
        mensagens: minhas.map((m) => ({ quem: m.de_mim ? "corretor" : "lead", texto: m.texto, hora: m.hora })),
      });
    });
  }
  return conversas;
}
export const lerConversasAgora = (args: ArgsConversas & { chatIds?: string[]; carregar?: boolean; modo?: "lista"; diagnostico?: boolean }, timeoutMs: number) =>
  new Promise<{ conversas: ConversaWA[]; diag?: any } | { erro: string }>((resolve) => {
    const token = crypto.randomUUID();
    const fim = window.setTimeout(() => {
      window.removeEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
      resolve({ erro: "o Inmovya Scale não respondeu (WhatsApp Web aberto e Scale 1.39 ou mais novo?)" });
    }, timeoutMs);
    const ouvir = (ev: CustomEvent) => {
      if (ev.detail?.token !== token) return;
      window.clearTimeout(fim);
      window.removeEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
      resolve(ev.detail?.ok ? { conversas: ev.detail.conversas || [], diag: ev.detail.diag || undefined } : { erro: ev.detail?.error || "não consegui ler o WhatsApp" });
    };
    window.addEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
    window.dispatchEvent(new CustomEvent("INMOVYA_LER_CONVERSAS", { detail: { token, args } }));
  });
const ult8 = (t?: string | null) => dig(t).slice(-8);
const norm = (t: string) => String(t || "").trim().toLowerCase();
/** Etapa pela etiqueta do WhatsApp (a etiqueta é a referência). */
export const etapaPelasEtiquetas = (etqs: string[]) => {
  const n = etqs.map(norm);
  if (n.includes("fechado")) return "Fechado";
  if (n.includes("70%") || n.includes("75%")) return "70%";
  if (n.includes("50%")) return "50%";
  if (n.includes("20%")) return "20%";
  return null;
};

/** Texto curto (uma linha, até 280 letras) para o contexto. */
const curta = (s?: string | null) => (s ? String(s).replace(/\s+/g, " ").slice(0, 280) : null);

// ---------- contexto (foto do momento) ----------
export async function contextoDoLead(leadId: string, opts: { semWhatsApp?: boolean } = {}) {
  const [{ data: lead, error }, { data: tarefas }] = await Promise.all([
    supabase
      .from("leads")
      .select("id, nome, telefone, email, status, tags, origem, observacoes, ultimo_contato, projeto_origem, etiqueta_projeto, esteira_id, esteira_passo, created_at")
      .eq("id", leadId)
      .maybeSingle(),
    supabase.from("tasks").select("title, description, due_date, status").eq("lead_id", leadId).order("due_date", { ascending: true }).limit(20),
  ]);
  if (error) throw error;
  if (!lead) throw new Error("Lead não encontrado.");
  const l: any = lead;
  // a conversa do WhatsApp é a fonte principal (o CRM nem sempre está atualizado)
  // pergunta a versão do Scale antes: a 1.41+ carrega a conversa inteira (até 40 mensagens), sem abrir a conversa
  const carregar = !opts.semWhatsApp && (await checarExtensao(1500)) && extensaoAtualizada("1.41.0");
  const wa = opts.semWhatsApp
    ? { erro: motivoSemWhatsApp() }
    : ult8(l.telefone).length === 8 ? await lerConversas({ telefones: [l.telefone], limite: 40, maxConversas: 1, ...(carregar ? { carregar: true } : {}) } as any, 30000) : { erro: "lead sem telefone" };
  const conv = "conversas" in wa ? wa.conversas[0] : null;
  return {
    fonte_principal: conv ? "whatsapp" : "crm",
    ...(conv
      ? { fonte_whatsapp: (wa as any).fonte || null, conversa_whatsapp: conv.mensagens, etiquetas_whatsapp: conv.etiquetas, etapa_whatsapp: etapaPelasEtiquetas(conv.etiquetas), ultima_mensagem_whatsapp: conv.ultima, nao_lidas: conv.naoLidas }
      : {
          aviso_whatsapp: "erro" in wa ? `Não li o WhatsApp: ${wa.erro}.` : "Conversa não encontrada no WhatsApp.",
          // pedido feito no celular: o Inmovya aberto no computador completa com a conversa
          precisa_whatsapp: !!opts.semWhatsApp || ("erro" in wa && /não está neste navegador/.test(wa.erro)),
        }),
    lead: {
      id: l.id,
      nome: l.nome,
      telefone: l.telefone,
      email: l.email,
      etapa: l.status,
      tags: l.tags || [],
      origem: l.origem,
      empreendimento: l.projeto_origem || (Array.isArray(l.etiqueta_projeto) ? l.etiqueta_projeto.join(", ") : null),
      observacoes: l.observacoes,
      ultimo_contato: l.ultimo_contato,
      criado_em: l.created_at,
      na_esteira: !!l.esteira_id,
      dia_da_esteira: l.esteira_id ? (Number(l.esteira_passo) || 0) + 1 : null,
    },
    lembretes: (tarefas || []).map((t: any) => ({ titulo: t.title, descricao: t.description, quando: t.due_date, status: t.status })),
    gerado_em: new Date().toISOString(),
  };
}

// ---------- O WhatsApp está pronto? (antes de criar qualquer pedido) ----------
export type MotivoWA = "pronto" | "sem_extensao" | "desatualizada" | "sem_aba" | "carregando" | "sem_resposta" | "erro";
export type ProntidaoWA = { pronto: boolean; motivo: MotivoWA; texto: string; dica: string; total?: number; parcial?: { lidos: number; total: number; faltam: string[] } };

const PRONTIDAO: Record<Exclude<MotivoWA, "pronto">, { texto: string; dica: string }> = {
  sem_extensao: { texto: "A extensão Inmovya Scale não respondeu", dica: "Confira se o Inmovya Scale está instalado (Configurações → Inmovya Scale) e recarregue esta página (F5)." },
  desatualizada: { texto: "O Inmovya Scale está desatualizado", dica: "Baixe a versão nova em Configurações → Inmovya Scale e depois aperte F5 aqui." },
  sem_aba: { texto: "O WhatsApp Web não está aberto", dica: "Abra web.whatsapp.com neste Chrome e espere as conversas aparecerem. (O Inmovya Scale 1.44 ou mais novo abre sozinho.)" },
  carregando: { texto: "O WhatsApp Web ainda está carregando as conversas", dica: "Espere a lista de conversas aparecer no WhatsApp Web. Se demorar, recarregue a aba do WhatsApp (F5)." },
  sem_resposta: { texto: "O WhatsApp Web não respondeu", dica: "Recarregue a aba do WhatsApp Web (F5) e espere as conversas carregarem." },
  erro: { texto: "Não consegui ler o WhatsApp", dica: "Recarregue a aba do WhatsApp Web (F5) e tente de novo." },
};
const prontidao = (motivo: Exclude<MotivoWA, "pronto">, detalhe?: string): ProntidaoWA => ({
  pronto: false,
  motivo,
  texto: PRONTIDAO[motivo].texto + (motivo === "erro" && detalhe ? `: ${detalhe}` : ""),
  dica: PRONTIDAO[motivo].dica,
});

/** true quando o WhatsApp Web foi aberto agora há pouco (estava fechado): vale esperar mais. */
let abriuWhatsApp = false;
/** Abre o WhatsApp Web numa aba nova (precisa ser chamado num clique, senão o navegador bloqueia). */
export function abrirWhatsAppWeb() {
  abriuWhatsApp = true;
  try {
    return !!window.open("https://web.whatsapp.com/", "_blank");
  } catch {
    return false;
  }
}
/** Uma checagem rápida: a extensão responde e o WhatsApp Web está com as conversas e etiquetas carregadas? */
export async function verificarWhatsApp(): Promise<ProntidaoWA> {
  if (!(await checarExtensao(2000))) return prontidao("sem_extensao");
  if (!extensaoAtualizada("1.41.0")) return prontidao("desatualizada");
  const r = await lerConversasAgora({ modo: "lista", etiquetas: ETIQUETAS_PLANO }, 8000);
  if ("conversas" in r) return { pronto: true, motivo: "pronto", texto: "WhatsApp conectado", dica: `${r.conversas.length} leads com etiqueta 20/50/70`, total: r.conversas.length };
  const e = String(r.erro || "");
  if (/não está aberto/i.test(e)) return prontidao("sem_aba");
  if (/abri o WhatsApp Web/i.test(e)) abriuWhatsApp = true;
  if (/ainda não carregaram/i.test(e)) return prontidao("carregando");
  if (/demorou|timeout|não respondeu|Receiving end|Could not establish/i.test(e)) return prontidao("sem_resposta");
  return prontidao("erro", e);
}

/** Tenta de novo a cada `intervalo` ms, até `tentativas` vezes (padrão: a cada 3 s por até 30 s). */
let ultimoEstadoWA: ProntidaoWA | null = null;
export async function esperarWhatsApp(aoTentar?: (tentativa: number, total: number, ultimo: ProntidaoWA | null) => void, tentativas = 10, intervalo = 3000) {
  let ultimo: ProntidaoWA | null = null;
  const limite = Date.now() + tentativas * intervalo; // ex.: 10 × 3 s = no máximo 30 s
  for (let i = 1; i <= tentativas; i++) {
    aoTentar?.(i, tentativas, ultimo);
    ultimo = await verificarWhatsApp();
    ultimoEstadoWA = ultimo;
    if (ultimo.pronto || ultimo.motivo === "desatualizada") return ultimo;
    const falta = limite - Date.now();
    if (falta <= 0) break;
    await dormir(Math.min(intervalo, falta));
  }
  return ultimo!;
}
/** Motivo do último "WhatsApp não pronto" (vai no aviso_whatsapp do pedido gerado sem WhatsApp). */
const motivoSemWhatsApp = () => (ultimoEstadoWA && !ultimoEstadoWA.pronto ? ultimoEstadoWA.texto.charAt(0).toLowerCase() + ultimoEstadoWA.texto.slice(1) : "o WhatsApp Web não estava pronto quando o pedido foi criado");

// janela "o WhatsApp não carregou": o componente DecisaoWhatsApp (montado no Inmovya) se registra aqui
export type DecisaoWA = "tentar" | "gerar" | "cancelar" | "abrir";
/** Mensagem do erro lançado quando o Estevão cancela na janela do WhatsApp (a tela não mostra como erro). */
export const CANCELADO = "cancelado pelo usuário";
let abrirDecisao: ((estado: ProntidaoWA) => Promise<DecisaoWA>) | null = null;
export function registrarDecisaoWhatsApp(fn: typeof abrirDecisao) {
  abrirDecisao = fn;
  return () => {
    if (abrirDecisao === fn) abrirDecisao = null;
  };
}

/**
 * Antes de criar um pedido: espera o WhatsApp ficar pronto (3 s em 3 s, até 30 s). Se não ficar, pergunta:
 * "Tentar de novo" ou "Gerar mesmo assim, sem WhatsApp". Nunca cria pedido sem WhatsApp em silêncio.
 * - "ok": WhatsApp pronto.  - "sem_whatsapp": gerar mesmo assim (o pedido vai com precisa_whatsapp = true).
 * - "cancelar": não gerar.  - "celular": celular sem o Scale (o computador completa o pedido, como antes).
 */
export async function prepararWhatsApp(aoStatus?: (texto: string) => void): Promise<"ok" | "sem_whatsapp" | "cancelar" | "celular"> {
  if (ehCelular() && !(await checarExtensao(1500))) return "celular";
  abriuWhatsApp = false;
  // WhatsApp fechado logo de cara: abre agora, ainda dentro do clique no botão (o Scale 1.44+ também abre sozinho)
  const primeiro = await verificarWhatsApp();
  if (primeiro.motivo === "sem_aba") abrirWhatsAppWeb();
  for (;;) {
    let r = await esperarWhatsApp((n, total) => aoStatus?.(n === 1 ? "Carregando conversas do WhatsApp…" : `Carregando conversas do WhatsApp… (tentativa ${n} de ${total})`));
    // o Scale 1.44+ abre o WhatsApp Web sozinho quando está fechado: o primeiro carregamento demora, espera mais 2 min
    if (!r.pronto && (r.motivo === "carregando" || r.motivo === "sem_resposta" || r.motivo === "sem_aba") && abriuWhatsApp) {
      aoStatus?.("Abri o WhatsApp Web para ler as conversas. Esperando carregar…");
      abriuWhatsApp = false; // espera longa uma vez por abertura
      r = await esperarWhatsApp((n, total) => aoStatus?.(`Abri o WhatsApp Web. Esperando as conversas carregarem… (${n} de ${total})`), 40, 3000);
    }
    if (r.pronto) return "ok";
    aoStatus?.("");
    if (!abrirDecisao) {
      toast.error(r.texto, { description: r.dica });
      return "cancelar";
    }
    const d = await abrirDecisao(r);
    if (d === "gerar") return "sem_whatsapp";
    if (d === "cancelar") return "cancelar";
    if (d === "abrir") abriuWhatsApp = true; // a janela já abriu a aba no clique: espera até 2 min
  }
}

// ---------- Plano do Dia: TODOS os leads 20%, 50% e 70% do WhatsApp, em lotes ----------
export type ProgressoLeitura = { lidos: number; total: number; fase: "lista" | "conversas" | "pronto"; aviso?: string };
type NaoLido = { nome: string; telefone: string; etapa: string | null; motivo: string };
const ETIQUETAS_PLANO = ["70%", "75%", "50%", "20%"];
const LOTE_CONVERSAS = 5;

/** Erro de "o WhatsApp ainda não está pronto" (carregando, aba recarregada, extensão sem resposta): vale esperar e tentar de novo. */
const ehFalhaDeCarregamento = (e?: string) => /ainda não carregaram|Receiving end|Could not establish|não respondeu|demorou|timeout|não está aberto/i.test(String(e || ""));
const TENTATIVAS_LOTE = 4;

/**
 * Lê todos os leads com etiqueta 20/50/70 e as últimas 15 mensagens de cada um.
 * Scale 1.41+: lista primeiro (rápido) e depois lê as conversas de 5 em 5, carregando as mensagens que faltam.
 * Se o WhatsApp para de responder no meio (aba recarregou, conversas ainda sincronizando), espera ele ficar
 * pronto de novo e tenta outra vez. No fim, relê quem faltou. Com `perguntar`, se ainda faltar alguém,
 * mostra a janela "Tentar de novo / Gerar com o que foi lido / Cancelar" antes de criar o pedido.
 */
export async function lerLeadsDoPlano(
  aoProgresso?: (p: ProgressoLeitura) => void,
  opts: { perguntar?: boolean } = {}
): Promise<{ conversas: ConversaWA[]; naoLidos: NaoLido[]; fonte: string; total: number; diag?: any } | { erro: string }> {
  const temScale = await checarExtensao(1500);
  if (temScale && extensaoAtualizada("1.41.0")) {
    aoProgresso?.({ lidos: 0, total: 0, fase: "lista" });
    let lista = await lerConversasAgora({ modo: "lista", etiquetas: ETIQUETAS_PLANO }, 30000);
    // as etiquetas ainda não carregaram: espera o WhatsApp (até 60 s) e tenta a lista de novo
    if (!("conversas" in lista) && ehFalhaDeCarregamento(lista.erro)) {
      aoProgresso?.({ lidos: 0, total: 0, fase: "lista", aviso: "Esperando o WhatsApp carregar as etiquetas…" });
      if ((await esperarWhatsApp(undefined, 20, 3000)).pronto) lista = await lerConversasAgora({ modo: "lista", etiquetas: ETIQUETAS_PLANO }, 30000);
    }
    if ("conversas" in lista) {
      const todos = lista.conversas;
      const lidas = new Map<string, ConversaWA>(); // chatId -> conversa
      const erros = new Map<string, string>(); // chatId -> motivo
      let diag: any;
      let feitos = 0;
      const progresso = (aviso?: string) => aoProgresso?.({ lidos: Math.min(todos.length, feitos), total: todos.length, fase: "conversas", ...(aviso ? { aviso } : {}) });

      // lê um lote; se o WhatsApp não estiver pronto, espera ele voltar e tenta de novo
      const lerLote = async (lote: ConversaWA[], primeira: boolean) => {
        const ids = lote.map((c) => c.chatId!).filter(Boolean);
        let ultimoErro = "";
        for (let t = 1; t <= TENTATIVAS_LOTE; t++) {
          const r = await lerConversasAgora({ chatIds: ids, carregar: true, limite: 15, ...(primeira && t === 1 ? { diagnostico: true } : {}) }, 60000);
          if ("conversas" in r) {
            if (r.diag) diag = r.diag;
            const porId = new Map(r.conversas.map((c) => [c.chatId, c]));
            lote.forEach((c) => {
              const lida = porId.get(c.chatId);
              if (!lida) return void erros.set(c.chatId!, "o WhatsApp não devolveu esta conversa");
              const antes = lidas.get(c.chatId!);
              // releitura: só troca se a nova estiver completa (ou se não havia nenhuma)
              if (!antes || !lida.conversaIncompleta || antes.conversaIncompleta) lidas.set(c.chatId!, lida);
              erros.delete(c.chatId!);
            });
            return;
          }
          ultimoErro = r.erro;
          if (t === TENTATIVAS_LOTE) break;
          if (ehFalhaDeCarregamento(r.erro)) {
            progresso("O WhatsApp parou de responder. Esperando ele carregar de novo…");
            await esperarWhatsApp(undefined, 20, 3000); // até 60 s
            progresso();
          } else await dormir(2000);
        }
        lote.forEach((c) => { if (!lidas.has(c.chatId!)) erros.set(c.chatId!, `não consegui ler: ${ultimoErro}`); });
      };
      const lerVarios = async (alvo: ConversaWA[]) => {
        for (let i = 0; i < alvo.length; i += LOTE_CONVERSAS) {
          await lerLote(alvo.slice(i, i + LOTE_CONVERSAS), i === 0 && !diag);
          feitos = Math.max(feitos, lidas.size);
          progresso();
          await dormir(300); // respiro para o WhatsApp Web
        }
      };

      progresso();
      await lerVarios(todos);
      // releitura: quem não foi lido ou ficou com a última mensagem faltando
      const faltando = () => todos.filter((c) => !lidas.has(c.chatId!) || lidas.get(c.chatId!)!.conversaIncompleta);
      if (faltando().length) {
        progresso(`Relendo ${faltando().length} conversas que faltaram…`);
        await esperarWhatsApp(undefined, 10, 3000);
        await dormir(1500);
        await lerVarios(faltando());
      }
      // ainda faltou alguém (sem conversa nenhuma): pergunta antes de criar o pedido
      while (opts.perguntar && abrirDecisao && todos.some((c) => !lidas.has(c.chatId!))) {
        const semLer = todos.filter((c) => !lidas.has(c.chatId!));
        const d = await abrirDecisao({
          pronto: false,
          motivo: "carregando",
          texto: `Li ${lidas.size} de ${todos.length} conversas do WhatsApp`,
          dica: "Recarregue a aba do WhatsApp Web (F5), espere a lista de conversas aparecer inteira e clique em Tentar de novo.",
          parcial: { lidos: lidas.size, total: todos.length, faltam: semLer.map((c) => c.nome || c.telefone) },
        });
        if (d === "cancelar") throw new Error(CANCELADO);
        if (d === "gerar") break;
        progresso("Esperando o WhatsApp carregar…");
        await esperarWhatsApp(undefined, 20, 3000);
        await lerVarios(semLer);
      }

      const conversas = todos.filter((c) => lidas.has(c.chatId!)).map((c) => lidas.get(c.chatId!)!);
      const naoLidos: NaoLido[] = todos
        .filter((c) => !lidas.has(c.chatId!))
        .map((c) => ({ nome: c.nome, telefone: c.telefone, etapa: etapaPelasEtiquetas(c.etiquetas), motivo: erros.get(c.chatId!) || "não consegui ler" }));
      aoProgresso?.({ lidos: todos.length, total: todos.length, fase: "pronto" });
      return { conversas, naoLidos, fonte: "WhatsApp Web (Inmovya Scale)", total: todos.length, diag };
    }
  }
  // Scale antigo, ausente ou sem resposta: servidor ou leitura antiga (avisa que pode estar incompleta)
  const srv = await lerConversasServidor({ etiquetas: ETIQUETAS_PLANO, limite: 15, todas: true }).catch(() => null);
  if (srv) return { conversas: srv.map((c) => ({ ...c, conversaIncompleta: c.mensagens.length === 0 || undefined })), naoLidos: [], fonte: "WhatsApp do servidor", total: srv.length };
  if (temScale) {
    const r = await lerConversasAgora({ etiquetas: ETIQUETAS_PLANO, limite: 15, maxConversas: 150 }, 40000);
    if ("conversas" in r)
      return {
        conversas: r.conversas.map((c) => ({ ...c, conversaIncompleta: true, motivoIncompleta: "Inmovya Scale antigo: só as mensagens já carregadas (atualize para a 1.41)" })),
        naoLidos: [],
        fonte: "WhatsApp Web (Inmovya Scale antigo)",
        total: r.conversas.length,
      };
    return { erro: r.erro };
  }
  return { erro: "o Inmovya Scale não está neste navegador (o Inmovya aberto no computador completa com o WhatsApp)" };
}

const ETAPAS_DIA = ["70%", "70", "75%", "75", "50%", "50", "20%", "20"];
export async function contextoDoDia(aoProgresso?: (p: ProgressoLeitura) => void, opts: { semWhatsApp?: boolean; perguntar?: boolean } = {}) {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Faça login no Inmovya.");
  const agora = new Date();
  const inicioDia = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
  const inicioMes = new Date(agora.getFullYear(), agora.getMonth(), 1);
  const chave = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  const contarLig = (de: Date) => supabase.from("ligacoes").select("id", { count: "exact", head: true }).eq("user_id", user.id).gte("data_ligacao", de.toISOString());
  const [ligDia, ligMes, reg, metas, leads, agenda] = await Promise.all([
    contarLig(inicioDia),
    contarLig(inicioMes),
    supabase.from("powerbi_funnel_metrics").select("*").eq("user_id", user.id).like("period", "dia:%"),
    db.from("arena_metas").select("metas").eq("user_id", user.id).maybeSingle(),
    supabase
      .from("leads")
      .select("id, nome, telefone, status, ultimo_contato, projeto_origem, observacoes")
      .eq("user_id", user.id)
      .in("status", ETAPAS_DIA)
      .order("ultimo_contato", { ascending: true, nullsFirst: true })
      .limit(1000),
    // Agenda do Inmovya: atrasados, hoje e os próximos 7 dias (o plano não pode conflitar com o que já foi combinado)
    supabase
      .from("tasks")
      .select("title, description, due_date, lead_id, status")
      .eq("user_id", user.id)
      .neq("status", "completed")
      .lte("due_date", new Date(inicioDia.getTime() + 8 * 86400000).toISOString())
      .order("due_date", { ascending: true })
      .limit(200),
  ]);

  const soma = (de: Date) => {
    const t = { ligacoes: (de === inicioDia ? ligDia.count : ligMes.count) || 0, interacoes: 0, negociacoes: 0, visitas: 0, documentacoes: 0, vendas: 0 };
    (reg.data || []).forEach((r: any) => {
      const k = String(r.period).slice(4);
      if (k < chave(de) || k > chave(agora)) return;
      t.interacoes += Number(r.interacao_ajuste) || 0;
      t.negociacoes += Number(r.negociacao) || 0;
      t.visitas += Number(r.visitas) || 0;
      t.documentacoes += Number(r.documentacao) || 0;
      t.vendas += Number(r.venda) || 0;
    });
    return t;
  };
  const porEtapa = (alvo: string[]) =>
    ((leads.data as any[]) || [])
      .filter((l) => alvo.includes(String(l.status)))
      .map((l) => ({ lead_id: l.id, nome: l.nome, telefone: l.telefone, etapa: l.status, ultimo_contato: l.ultimo_contato, empreendimento: l.projeto_origem, observacoes: curta(l.observacoes) }));

  // TODOS os leads pelas ETIQUETAS do WhatsApp (70%, 50%, 20%), com as últimas 15 mensagens de cada um.
  // As etiquetas mandam; o CRM só complementa (nome, empreendimento, observações, lembretes).
  // "Gerar mesmo assim, sem WhatsApp": não tenta ler agora; o computador completa o pedido quando o WhatsApp carregar
  const wa = opts.semWhatsApp ? { erro: motivoSemWhatsApp() } : await lerLeadsDoPlano(aoProgresso, { perguntar: opts.perguntar });
  let porWhatsApp: Record<string, any> | null = null;
  if ("conversas" in wa) {
    const { data: todos } = await supabase.from("leads").select("id, nome, telefone, status, projeto_origem, observacoes").eq("user_id", user.id).limit(5000);
    const porTel = new Map<string, any>();
    ((todos as any[]) || []).forEach((l) => {
      const k = ult8(l.telefone);
      if (k.length === 8 && !porTel.has(k)) porTel.set(k, l);
    });
    // lembretes pendentes de cada lead
    const ids = Array.from(new Set(wa.conversas.map((c) => porTel.get(ult8(c.telefone))?.id).filter(Boolean))) as string[];
    const lembretes = new Map<string, any[]>();
    for (let i = 0; i < ids.length; i += 100) {
      const { data: ts } = await supabase.from("tasks").select("lead_id, title, description, due_date, status").in("lead_id", ids.slice(i, i + 100)).neq("status", "completed").order("due_date", { ascending: true });
      ((ts as any[]) || []).forEach((t) => lembretes.set(t.lead_id, [...(lembretes.get(t.lead_id) || []), { titulo: t.title, descricao: curta(t.description), quando: t.due_date, status: t.status }]));
    }
    const dia = 86400000;
    const item = (c: ConversaWA) => {
      const l = porTel.get(ult8(c.telefone));
      const conversa = c.mensagens.slice(-15).map((m) => ({ ...m, texto: m.texto.slice(0, 400) }));
      const ultimaMsg = conversa[conversa.length - 1];
      const ultimaDoLead = [...conversa].reverse().find((m) => m.quem === "lead" && m.hora);
      const primeira = conversa.find((m) => m.hora);
      // dias sem resposta: 0 se o lead falou por último; senão, desde a última mensagem dele (ou desde o 1º contato)
      const desde = ultimaMsg?.quem === "lead" ? null : ultimaDoLead?.hora || primeira?.hora || null;
      return {
        nome: l?.nome || c.nome,
        lead_id: l?.id || null,
        telefone: c.telefone,
        etapa_whatsapp: etapaPelasEtiquetas(c.etiquetas),
        etapa_crm: l?.status || null,
        etiquetas_whatsapp: c.etiquetas,
        empreendimento: l?.projeto_origem || null,
        observacoes_crm: curta(l?.observacoes),
        nao_lidas: c.naoLidas,
        ultima_mensagem: c.ultima,
        quem_falou_por_ultimo: ultimaMsg?.quem || null,
        dias_sem_resposta: ultimaMsg?.quem === "lead" ? 0 : desde ? Math.max(0, Math.floor((Date.now() - new Date(desde).getTime()) / dia)) : null,
        lembretes: lembretes.get(l?.id) || [],
        conversa,
        ...(c.conversaIncompleta ? { conversa_incompleta: true, motivo_incompleta: c.motivoIncompleta || null } : {}),
      };
    };
    const etapa = (c: ConversaWA) => etapaPelasEtiquetas(c.etiquetas);
    const l70 = wa.conversas.filter((c) => etapa(c) === "70%").map(item);
    const l50 = wa.conversas.filter((c) => etapa(c) === "50%").map(item);
    const l20 = wa.conversas.filter((c) => etapa(c) === "20%").map(item);
    // compatibilidade com a skill de antes: 20% que falaram nos últimos 3 dias ou com não lidas
    const tresDias = Date.now() - 3 * dia;
    const ativos20 = l20.filter((c) => c.nao_lidas > 0 || c.conversa.some((m) => m.quem === "lead" && m.hora && new Date(m.hora).getTime() > tresDias));
    // enviados = lidos e mandados no pedido; totais = enviados + os que não consegui ler (por etapa da etiqueta)
    const enviados = { "20": l20.length, "50": l50.length, "70": l70.length };
    const faltou = (e: string) => wa.naoLidos.filter((n) => n.etapa === e).length;
    const totais = { "20": enviados["20"] + faltou("20%"), "50": enviados["50"] + faltou("50%"), "70": enviados["70"] + faltou("70%") };
    // leads do CRM em 20/50/70 sem etiqueta no WhatsApp (só para conferência; ninguém é alterado)
    const telsWA = new Set(wa.conversas.map((c) => ult8(c.telefone)).concat(wa.naoLidos.map((n) => ult8(n.telefone))));
    const crmSemEtiqueta = ((todos as any[]) || [])
      .filter((l) => ["20%", "20", "50%", "50", "70%", "70", "75%", "75"].includes(String(l.status)) && !telsWA.has(ult8(l.telefone)))
      .map((l) => ({ lead_id: l.id, nome: l.nome, telefone: l.telefone, etapa_crm: l.status }));
    porWhatsApp = {
      leads_70: l70,
      leads_50: l50,
      leads_20: l20,
      leads_20_ativos: ativos20,
      total_20: totais["20"],
      totais,
      enviados,
      total_no_whatsapp: wa.total,
      leads_nao_lidos: wa.naoLidos,
      conversas_incompletas: [...l70, ...l50, ...l20].filter((x: any) => x.conversa_incompleta).map((x: any) => ({ nome: x.nome, telefone: x.telefone, motivo: x.motivo_incompleta })),
      crm_sem_etiqueta_whatsapp: crmSemEtiqueta,
      ...(wa.diag ? { diagnostico_leitura: wa.diag } : {}),
    };
  }

  return {
    data: agora.toISOString(),
    fonte_dos_leads: porWhatsApp ? `etiquetas e conversas do ${("fonte" in wa && wa.fonte) || "WhatsApp"}` : "CRM (o WhatsApp não foi lido)",
    ...(porWhatsApp
      ? {}
      : {
          aviso_whatsapp: `Não li o WhatsApp: ${"erro" in wa ? wa.erro : ""}. Leads e etapas vieram do CRM, que pode estar desatualizado.`,
          precisa_whatsapp: !!opts.semWhatsApp || ("erro" in wa && /não está neste navegador/.test(wa.erro)),
        }),
    numeros_hoje: soma(inicioDia),
    numeros_mes: soma(inicioMes),
    metas_mes: (metas.data as any)?.metas || null,
    ...(porWhatsApp || { leads_70: porEtapa(["70%", "70", "75%", "75"]), leads_50: porEtapa(["50%", "50"]), leads_20: porEtapa(["20%", "20"]) }),
    ...(await agendaDoPlano((agenda.data as any[]) || [], inicioDia)),
  };
}

/** Compromissos da Agenda do Inmovya para o plano respeitar: hoje (com os horários ocupados) e os próximos 7 dias. */
async function agendaDoPlano(tarefas: any[], inicioDia: Date) {
  const ids = Array.from(new Set(tarefas.map((t) => t.lead_id).filter(Boolean))) as string[];
  const nomes = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await supabase.from("leads").select("id, nome").in("id", ids.slice(i, i + 100));
    ((data as any[]) || []).forEach((l) => nomes.set(l.id, l.nome));
  }
  const fmt = (iso: string, comDia: boolean) =>
    new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", ...(comDia ? { day: "2-digit", month: "2-digit" } : {}), hour: "2-digit", minute: "2-digit" });
  const fimHoje = inicioDia.getTime() + 86400000;
  const item = (t: any) => ({
    titulo: t.title,
    descricao: curta(t.description),
    quando: t.due_date,
    quando_local: t.due_date ? fmt(t.due_date, true) : null,
    lead_id: t.lead_id || null,
    lead_nome: (t.lead_id && nomes.get(t.lead_id)) || null,
    ...(t.due_date && new Date(t.due_date).getTime() < inicioDia.getTime() ? { atrasado: true } : {}),
  });
  const deHoje = tarefas.filter((t) => t.due_date && new Date(t.due_date).getTime() < fimHoje);
  const proximos = tarefas.filter((t) => t.due_date && new Date(t.due_date).getTime() >= fimHoje);
  return {
    agenda_hoje: deHoje.map(item),
    // horários de hoje já tomados: não marcar bloco, ligação ou visita por cima
    horarios_ocupados_hoje: deHoje.filter((t) => new Date(t.due_date).getTime() >= inicioDia.getTime()).map((t) => `${fmt(t.due_date, false)} ${t.title}`),
    agenda_proximos_dias: proximos.map(item),
  };
}

// ---------- pedido + abrir o Claude ----------
export async function criarPedido(tipo: "lead" | "dia" | "leads", leadId: string | null, origem: "crm" | "scale", contexto: any) {
  const { data, error } = await db.from("plano_pedidos").insert({ tipo, lead_id: leadId, origem, contexto }).select("id").single();
  if (error) throw error;
  return data.id as string;
}

export const comandoDoPedido = (id: string) => `Use a skill orquestrar-vendas para processar o pedido do Inmovya ${id}`;

async function copiar(texto: string) {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    try {
      const t = document.createElement("textarea");
      t.value = texto;
      t.style.position = "fixed";
      t.style.opacity = "0";
      document.body.appendChild(t);
      t.select();
      const ok = document.execCommand("copy");
      t.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export const ehCelular = () =>
  typeof navigator !== "undefined" && (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && window.innerWidth < 900));

/** Link do Claude com o comando já escrito (no celular abre o app do Claude, se estiver instalado). */
export const linkDoClaude = (pedidoId: string) => `https://claude.ai/new?q=${encodeURIComponent(comandoDoPedido(pedidoId))}`;

/** Tenta abrir o app do Claude; se em ~1,8 s a página não perder o foco, copia o comando e abre o claude.ai. */
export function abrirNoClaude(pedidoId: string) {
  const comando = comandoDoPedido(pedidoId);
  if (ehCelular()) {
    // no celular: abre o Claude (app ou site) com o comando já escrito, num toque (sem toque o celular bloqueia)
    copiar(comando);
    toast.success("Pedido criado", {
      description: "Toque em Abrir no Claude e envie o comando. O plano aparece aqui quando ele terminar.",
      duration: 20000,
      action: { label: "Abrir no Claude", onClick: () => window.open(linkDoClaude(pedidoId), "_blank") },
    });
    return;
  }
  let saiu = false;
  const marcar = () => (saiu = true);
  window.addEventListener("blur", marcar, { once: true });
  document.addEventListener("visibilitychange", marcar, { once: true });
  // copia já, por garantia (assim o comando está à mão mesmo se o app abrir)
  copiar(comando);
  try {
    const a = document.createElement("a");
    a.href = `claude://claude.ai/new?q=${encodeURIComponent(comando)}`;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch {
    /* sem o app */
  }
  window.setTimeout(() => {
    window.removeEventListener("blur", marcar);
    document.removeEventListener("visibilitychange", marcar);
    if (saiu) return;
    window.open("https://claude.ai/new", "_blank", "noopener");
    toast.success("Comando copiado, cole no Claude", { description: comando, duration: 12000 });
  }, 1800);
}

export async function gerarPlanoDoLead(leadId: string, origem: "crm" | "scale" = "crm", extra?: any, opts: { semWhatsApp?: boolean } = {}) {
  const ctx = await contextoDoLead(leadId, opts);
  const id = await criarPedido("lead", leadId, origem, extra ? { ...ctx, ...extra } : ctx);
  abrirNoClaude(id);
  window.dispatchEvent(new Event("oplano:atualizar"));
  return id;
}

/** Análise de leads escolhidos a dedo (1 ou mais), com a pergunta opcional do Estevão. */
export const MAX_LEADS_ANALISE = 12;
export async function contextoDeLeads(leadIds: string[], pergunta?: string, aoProgresso?: (lidos: number, total: number) => void, opts: { semWhatsApp?: boolean } = {}) {
  const ids = Array.from(new Set(leadIds)).slice(0, MAX_LEADS_ANALISE);
  const leads: any[] = [];
  for (let i = 0; i < ids.length; i++) {
    aoProgresso?.(i, ids.length);
    try {
      leads.push(await contextoDoLead(ids[i], opts));
    } catch (e: any) {
      leads.push({ lead: { id: ids[i] }, aviso_whatsapp: `Não consegui ler este lead: ${e?.message || e}` });
    }
  }
  aoProgresso?.(ids.length, ids.length);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const inicioDia = new Date();
  inicioDia.setHours(0, 0, 0, 0);
  const { data: tarefas } = user
    ? await supabase
        .from("tasks")
        .select("title, description, due_date, lead_id, status")
        .eq("user_id", user.id)
        .neq("status", "completed")
        .lte("due_date", new Date(inicioDia.getTime() + 8 * 86400000).toISOString())
        .order("due_date", { ascending: true })
        .limit(200)
    : { data: [] as any[] };
  return {
    pergunta: (pergunta || "").trim() || null,
    leads,
    ...(await agendaDoPlano((tarefas as any[]) || [], inicioDia)),
    precisa_whatsapp: leads.some((l) => l.precisa_whatsapp),
    gerado_em: new Date().toISOString(),
  };
}

export async function gerarAnaliseDeLeads(leadIds: string[], pergunta?: string, aoProgresso?: (lidos: number, total: number) => void, opts: { semWhatsApp?: boolean } = {}) {
  if (!leadIds.length) throw new Error("Escolha pelo menos um lead.");
  const ctx = await contextoDeLeads(leadIds, pergunta, aoProgresso, opts);
  const id = leadIds.length === 1 && !ctx.pergunta ? await criarPedido("lead", leadIds[0], "crm", ctx.leads[0]) : await criarPedido("leads", null, "crm", ctx);
  abrirNoClaude(id);
  window.dispatchEvent(new Event("oplano:atualizar"));
  return id;
}

export async function gerarPlanoDoDia(aoProgresso?: (p: ProgressoLeitura) => void, opts: { semWhatsApp?: boolean } = {}) {
  // só cria o pedido depois de ler as conversas (espera o WhatsApp e pergunta se faltar alguém)
  const ctx = await contextoDoDia(aoProgresso, { ...opts, perguntar: true });
  const id = await criarPedido("dia", null, "crm", ctx);
  abrirNoClaude(id);
  window.dispatchEvent(new Event("oplano:atualizar"));
  return id;
}

// ---------- mensagens ----------
export async function salvarPrioridades(planoId: string, prioridades: PlanoPrioridade[]) {
  const { error } = await db.from("planos").update({ prioridades }).eq("id", planoId);
  if (error) throw error;
}

export async function salvarMensagens(planoId: string, mensagens: PlanoMensagem[]) {
  const { error } = await db.from("planos").update({ mensagens }).eq("id", planoId);
  if (error) throw error;
}

// ---------- envio das aprovadas ----------
export const INTERVALO_MIN_ENVIO_MS = 2 * 60 * 1000; // no mínimo 2 minutos entre um envio e outro
const K_ULTIMO = "oplano_ultimo_envio";
const lerUltimo = () => {
  try {
    return Number(localStorage.getItem(K_ULTIMO)) || 0;
  } catch {
    return 0;
  }
};
const gravarUltimo = (t: number) => {
  try {
    localStorage.setItem(K_ULTIMO, String(t));
  } catch {
    /* ignore */
  }
};
export const ultimoEnvio = lerUltimo;
export const registrarEnvio = () => gravarUltimo(Date.now());
/** Texto para o WhatsApp do celular: os balões separados por === viram parágrafos. */
export const textoParaWhatsApp = (t: string) => String(t || "").replace(/\n?\s*===\s*\n?/g, "\n\n").trim();
export const linkWhatsApp = (telefone: string | null | undefined, texto: string) => {
  const fone = telefoneWhatsApp(telefone);
  return fone.replace(/\D/g, "").length >= 12 ? `https://wa.me/${fone}?text=${encodeURIComponent(textoParaWhatsApp(texto))}` : null;
};
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type ItemEnvio = { planoId: string; ordem: number; leadId: string; texto: string };
export type EstadoEnvio = { rodando: boolean; feitos: number; total: number; proximoEm: number; atual?: string; erro?: string };

let parar = false;
export const pararEnvio = () => (parar = true);

/** Monta a fila: só aprovada ou editada, e só quem tem lead com telefone. */
export function filaDeEnvio(planos: Plano[]): ItemEnvio[] {
  const fila: ItemEnvio[] = [];
  planos.forEach((p) =>
    (p.mensagens || [])
      .filter((m) => m.status === "aprovada" || m.status === "editada")
      .sort((a, b) => a.ordem - b.ordem)
      .forEach((m) => {
        const leadId = m.lead_id || p.lead_id;
        if (leadId && String(m.texto || "").trim()) fila.push({ planoId: p.id, ordem: m.ordem, leadId, texto: m.texto });
      })
  );
  return fila;
}

export async function enviarAprovadas(fila: ItemEnvio[], aoMudar: (e: EstadoEnvio) => void) {
  parar = false;
  if (!(await checarExtensao(2500))) throw new Error("O Inmovya Scale não respondeu. Abra o WhatsApp Web com a extensão ligada e tente de novo.");
  const estado: EstadoEnvio = { rodando: true, feitos: 0, total: fila.length, proximoEm: 0 };
  aoMudar({ ...estado });
  const telefones = new Map<string, string>();
  for (const item of fila) {
    if (parar) break;
    // regra: no mínimo 2 minutos entre um envio e outro (conta também o último envio de antes)
    const ultimo = lerUltimo();
    estado.proximoEm = ultimo ? ultimo + INTERVALO_MIN_ENVIO_MS : 0;
    aoMudar({ ...estado });
    while (Date.now() < estado.proximoEm && !parar) await dormir(1000);
    while (isWhatsAppOcupado() && !parar) await dormir(2000); // esteira ou disparo usando o WhatsApp
    if (parar) break;

    // confere de novo no banco: só envia se AINDA estiver aprovada/editada
    const { data: p } = await db.from("planos").select("mensagens").eq("id", item.planoId).maybeSingle();
    const msgs: PlanoMensagem[] = (p?.mensagens as PlanoMensagem[]) || [];
    const m = msgs.find((x) => x.ordem === item.ordem);
    if (!m || (m.status !== "aprovada" && m.status !== "editada")) continue;

    if (!telefones.has(item.leadId)) {
      const { data: l } = await supabase.from("leads").select("telefone").eq("id", item.leadId).maybeSingle();
      telefones.set(item.leadId, telefoneWhatsApp((l as any)?.telefone));
    }
    const fone = telefones.get(item.leadId) || "";
    estado.atual = m.texto.slice(0, 60);
    aoMudar({ ...estado, proximoEm: 0 });
    if (dig(fone).length < 12) {
      m.erro = "Lead sem telefone válido";
    } else {
      setWhatsAppOcupado(true);
      try {
        await enviarPeloWhatsApp(fone, m.texto, [], extensaoAtualizada("1.3.0"));
        m.status = "enviada";
        m.enviada_em = new Date().toISOString();
        m.erro = null;
        estado.feitos++;
      } catch (e: any) {
        m.erro = e?.message || "Falha no envio";
      } finally {
        setWhatsAppOcupado(false);
        gravarUltimo(Date.now());
      }
    }
    await salvarMensagens(item.planoId, msgs).catch(() => {});
    aoMudar({ ...estado });
  }
  estado.rodando = false;
  estado.proximoEm = 0;
  estado.atual = undefined;
  aoMudar({ ...estado });
  return estado;
}

// ---------- envio em segundo plano (continua enquanto você usa outras abas do Inmovya) ----------
let envioAtual: EstadoEnvio | null = null;
let filaGlobal: ItemEnvio[] = [];
const ouvintesEnvio = new Set<(e: EstadoEnvio | null) => void>();
function publicarEnvio(e: EstadoEnvio | null) {
  envioAtual = e ? { ...e, total: Math.max(e.total, filaGlobal.length) } : null;
  ouvintesEnvio.forEach((fn) => fn(envioAtual));
}
/** Acompanha o envio de qualquer tela. Devolve a função para parar de acompanhar. */
export function assinarEnvio(fn: (e: EstadoEnvio | null) => void) {
  ouvintesEnvio.add(fn);
  fn(envioAtual);
  return () => {
    ouvintesEnvio.delete(fn);
  };
}
export const envioRodando = () => !!envioAtual?.rodando;

/**
 * Envia as mensagens aprovadas em segundo plano. Se já tiver um envio rodando, as novas entram na fila
 * dele (sem duplicar). Mantém a regra de no mínimo 2 minutos entre um envio e outro.
 */
export async function enviarEmSegundoPlano(itens: ItemEnvio[]) {
  const novos = itens.filter((i) => !filaGlobal.some((f) => f.planoId === i.planoId && f.ordem === i.ordem));
  if (envioAtual?.rodando) {
    if (!novos.length) return toast.info("Essa mensagem já está na fila de envio");
    filaGlobal.push(...novos);
    publicarEnvio(envioAtual);
    toast.success(novos.length === 1 ? "Entrou na fila de envio" : `${novos.length} mensagens entraram na fila`, { description: "Sai com 2 minutos de intervalo entre uma e outra." });
    return;
  }
  filaGlobal = [...novos];
  if (!filaGlobal.length) return;
  try {
    const r = await enviarAprovadas(filaGlobal, publicarEnvio);
    if (r.feitos) toast.success(r.feitos === 1 ? "Mensagem do Plano enviada" : `${r.feitos} de ${filaGlobal.length} mensagens do Plano enviadas`);
    else toast.error("Nenhuma mensagem enviada", { description: "Veja o aviso nas mensagens, n'O Plano." });
  } catch (e: any) {
    toast.error("Envio parado", { description: e?.message });
  } finally {
    filaGlobal = [];
    publicarEnvio(null);
    window.dispatchEvent(new Event("oplano:atualizar"));
  }
}

/** Para os botões "Gerar Plano" do lead: cria o pedido, abre o Claude e avisa. */
export async function gerarPlanoComAviso(leadId: string) {
  const t = toast.loading("Carregando conversas do WhatsApp…");
  const pronto = await prepararWhatsApp((txt) => txt && toast.loading(txt, { id: t }));
  if (pronto === "cancelar") return void toast.dismiss(t);
  toast.loading(pronto === "sem_whatsapp" ? "Criando o pedido sem o WhatsApp…" : "Lendo a conversa no WhatsApp e criando o pedido…", { id: t });
  try {
    await gerarPlanoDoLead(leadId, "crm", undefined, { semWhatsApp: pronto === "sem_whatsapp" });
    if (ehCelular()) toast.dismiss(t);
    else toast.success("Pedido criado. Abrindo o Claude…", { id: t, description: "O plano aparece na aba O Plano quando o Claude terminar." });
  } catch (e: any) {
    toast.error("Não consegui criar o pedido", { id: t, description: e?.message });
  }
}


// ---------- pedido feito no celular: o computador completa com o WhatsApp ----------
// Roda em toda aba do Inmovya (PonteScale). Se este navegador tem o Scale e o WhatsApp Web aberto,
// pega os pedidos marcados "precisa_whatsapp", lê as conversas e atualiza o pedido antes do Claude processar.
const completando = new Set<string>();
async function completarPedido(p: PlanoPedido) {
  if (completando.has(p.id) || !p.contexto?.precisa_whatsapp || p.status === "pronto" || p.status === "erro") return;
  completando.add(p.id);
  try {
    if (!(await checarExtensao(1500))) return;
    // só uma aba faz (trava de 2 min por pedido)
    const k = `oplano_completar_${p.id}`;
    try {
      const v = Number(localStorage.getItem(k)) || 0;
      if (Date.now() - v < 120000) return;
      localStorage.setItem(k, String(Date.now()));
    } catch {
      /* segue */
    }
    // espera o WhatsApp Web terminar de carregar (até 2 minutos) antes de completar
    const pronto = await esperarWhatsApp(undefined, 40, 3000);
    if (!pronto.pronto) return;
    const novo =
      p.tipo === "dia"
        ? await contextoDoDia()
        : p.tipo === "leads"
          ? await contextoDeLeads(((p.contexto?.leads as any[]) || []).map((l) => l?.lead?.id).filter(Boolean), p.contexto?.pergunta || "")
          : p.lead_id
            ? await contextoDoLead(p.lead_id)
            : null;
    const n: any = novo;
    const naoLeu = (x: any) => /Não li o WhatsApp/.test(String(x?.aviso_whatsapp || ""));
    if (!n || n.precisa_whatsapp || naoLeu(n) || (p.tipo === "leads" && (n.leads || []).some(naoLeu))) return; // ainda sem WhatsApp: tenta de novo depois
    const contexto: any = { ...p.contexto, ...n, precisa_whatsapp: false, completado_pelo_computador: new Date().toISOString() };
    if (!("aviso_whatsapp" in n)) delete contexto.aviso_whatsapp; // o aviso de "não li o WhatsApp" do pedido antigo não vale mais
    await db.from("plano_pedidos").update({ contexto }).eq("id", p.id);
  } catch (e) {
    console.warn("[O Plano] não completei o pedido com o WhatsApp", e);
  } finally {
    completando.delete(p.id);
  }
}
export function iniciarCompletarPedidos() {
  let ativo = true;
  const buscar = () =>
    db
      .from("plano_pedidos")
      .select("*")
      .in("status", ["pendente", "processando"])
      .gte("created_at", new Date(Date.now() - 30 * 60000).toISOString())
      .then(({ data }: any) => ativo && (data || []).forEach((p: PlanoPedido) => completarPedido(p)));
  buscar();
  // de minuto em minuto: pedido que ficou sem WhatsApp é completado assim que o WhatsApp Web carregar
  const timer = window.setInterval(buscar, 60000);
  const canal = supabase
    .channel("o-plano-completar")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "plano_pedidos" }, (ev: any) => completarPedido(ev.new as PlanoPedido))
    .subscribe();
  return () => {
    ativo = false;
    window.clearInterval(timer);
    supabase.removeChannel(canal);
  };
}
