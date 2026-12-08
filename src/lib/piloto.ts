// Piloto do dia: números de hoje (para o progresso de cada bloco) e o que foi marcado como feito.
import { supabase } from "@/integrations/supabase/client";
import type { Metrica } from "@/lib/playbook";

const db = supabase as any;
export const hojeChave = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export type NumerosHoje = Record<Metrica, number>;
const COLUNA: Partial<Record<Metrica, string>> = { interacoes: "interacao_ajuste", negociacoes: "negociacao", visitas: "visitas" };

export async function numerosDeHoje(): Promise<NumerosHoje> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const vazio: NumerosHoje = { interacoes: 0, negociacoes: 0, visitas: 0, ligacoes: 0, esteira: 0, propostas: 0 };
  if (!user) return vazio;
  const agora = new Date();
  const inicio = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
  const fim = new Date(inicio.getTime() + 86400000);
  const [reg, lig, est, prop] = await Promise.all([
    supabase.from("powerbi_funnel_metrics").select("*").eq("user_id", user.id).eq("period", `dia:${hojeChave()}`).maybeSingle(),
    supabase.from("ligacoes").select("id", { count: "exact", head: true }).eq("user_id", user.id).gte("data_ligacao", inicio.toISOString()),
    supabase.from("leads").select("id", { count: "exact", head: true }).eq("user_id", user.id).not("esteira_id", "is", null).or(`esteira_proximo.is.null,esteira_proximo.lt.${fim.toISOString()}`),
    supabase.from("leads").select("id", { count: "exact", head: true }).eq("user_id", user.id).in("status", ["70%", "70", "75%", "75", "Proposta"]),
  ]);
  const r: any = reg.data || {};
  return {
    interacoes: Number(r.interacao_ajuste) || 0,
    negociacoes: Number(r.negociacao) || 0,
    visitas: Number(r.visitas) || 0,
    ligacoes: lig.count || 0,
    esteira: est.count || 0,
    propostas: prop.count || 0,
  };
}

/** +1 no nine box de hoje (interações, negociações ou visitas). */
export async function registrarMais1(m: Metrica) {
  const col = COLUNA[m];
  if (!col) return;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Faça login.");
  const period = `dia:${hojeChave()}`;
  const { data: r } = await supabase.from("powerbi_funnel_metrics").select("*").eq("user_id", user.id).eq("period", period).maybeSingle();
  const atual: any = r || {};
  const novo: any = {
    user_id: user.id,
    period,
    ligacoes: Number(atual.ligacoes) || 0,
    interacao_ajuste: Number(atual.interacao_ajuste) || 0,
    negociacao: Number(atual.negociacao) || 0,
    visitas: Number(atual.visitas) || 0,
    documentacao: Number(atual.documentacao) || 0,
    venda: Number(atual.venda) || 0,
    updated_at: new Date().toISOString(),
  };
  novo[col] = (Number(atual[col]) || 0) + 1;
  const { error } = await supabase.from("powerbi_funnel_metrics").upsert(novo, { onConflict: "user_id, period" });
  if (error) throw error;
  window.dispatchEvent(new Event("piloto:atualizar"));
}

// ---------- checklist (no banco: vale no computador e no celular) ----------
export async function lerChecks(dia = hojeChave()): Promise<Record<string, boolean>> {
  const { data } = await db.from("piloto_checks").select("itens").eq("dia", dia).maybeSingle();
  return (data?.itens as Record<string, boolean>) || {};
}
export async function salvarChecks(itens: Record<string, boolean>, dia = hojeChave()) {
  const { error } = await db.from("piloto_checks").upsert({ dia, itens, updated_at: new Date().toISOString() }, { onConflict: "user_id,dia" });
  if (error) throw error;
  window.dispatchEvent(new Event("piloto:atualizar"));
}
