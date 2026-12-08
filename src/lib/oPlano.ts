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
  tipo: "lead" | "dia";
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
export interface PlanoPrioridade {
  ordem: number;
  lead_id?: string | null;
  acao: string;
  bloco?: string;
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

// ---------- contexto (foto do momento) ----------
export async function contextoDoLead(leadId: string) {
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
  return {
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

const ETAPAS_DIA = ["70%", "70", "75%", "75", "50%", "50"];
export async function contextoDoDia() {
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
      .limit(200),
    supabase
      .from("tasks")
      .select("title, due_date, lead_id")
      .eq("user_id", user.id)
      .neq("status", "completed")
      .lte("due_date", new Date(inicioDia.getTime() + 86400000).toISOString())
      .order("due_date", { ascending: true })
      .limit(50),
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
  const curta = (s?: string | null) => (s ? String(s).replace(/\s+/g, " ").slice(0, 280) : null);
  const porEtapa = (alvo: string[]) =>
    ((leads.data as any[]) || [])
      .filter((l) => alvo.includes(String(l.status)))
      .map((l) => ({ lead_id: l.id, nome: l.nome, telefone: l.telefone, etapa: l.status, ultimo_contato: l.ultimo_contato, empreendimento: l.projeto_origem, observacoes: curta(l.observacoes) }));

  return {
    data: agora.toISOString(),
    numeros_hoje: soma(inicioDia),
    numeros_mes: soma(inicioMes),
    metas_mes: (metas.data as any)?.metas || null,
    leads_70: porEtapa(["70%", "70", "75%", "75"]),
    leads_50: porEtapa(["50%", "50"]),
    agenda_hoje: (agenda.data || []).map((t: any) => ({ titulo: t.title, quando: t.due_date, lead_id: t.lead_id })),
  };
}

// ---------- pedido + abrir o Claude ----------
export async function criarPedido(tipo: "lead" | "dia", leadId: string | null, origem: "crm" | "scale", contexto: any) {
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

export async function gerarPlanoDoLead(leadId: string, origem: "crm" | "scale" = "crm", extra?: any) {
  const ctx = await contextoDoLead(leadId);
  const id = await criarPedido("lead", leadId, origem, extra ? { ...ctx, ...extra } : ctx);
  abrirNoClaude(id);
  window.dispatchEvent(new Event("oplano:atualizar"));
  return id;
}

export async function gerarPlanoDoDia() {
  const ctx = await contextoDoDia();
  const id = await criarPedido("dia", null, "crm", ctx);
  abrirNoClaude(id);
  window.dispatchEvent(new Event("oplano:atualizar"));
  return id;
}

// ---------- mensagens ----------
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

/** Para os botões "Gerar Plano" do lead: cria o pedido, abre o Claude e avisa. */
export async function gerarPlanoComAviso(leadId: string) {
  const t = toast.loading("Criando o pedido do plano…");
  try {
    await gerarPlanoDoLead(leadId, "crm");
    if (ehCelular()) toast.dismiss(t);
    else toast.success("Pedido criado. Abrindo o Claude…", { id: t, description: "O plano aparece na aba O Plano quando o Claude terminar." });
  } catch (e: any) {
    toast.error("Não consegui criar o pedido", { id: t, description: e?.message });
  }
}
