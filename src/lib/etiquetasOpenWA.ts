// Etiquetas do WhatsApp pelo OpenWA do PC (funciona sem o WhatsApp Web aberto — inclusive pelo celular).
//  • O PC lê as etiquetas de todas as conversas a cada 2 minutos e manda para o Inmovya (wa_etiquetas_foto).
//  • O que mudou vira "mudança" (wa_mudancas), que qualquer aparelho com o Inmovya aberto aplica nos leads.
//  • Etiqueta escolhida no Inmovya sem o Inmovya Scale por perto vira pedido (wa_etiquetas_pedidos): o PC aplica no WhatsApp.
import { supabase } from "@/integrations/supabase/client";
import type { MudancaWA } from "@/lib/sincronizacaoWhatsApp";

const db = supabase as any;

/** Nomes de todas as etiquetas do WhatsApp, como o PC leu por último, e quando leu. */
export async function etiquetasLidasPeloPC(): Promise<{ nomes: string[]; lidasEm: string | null }> {
  const { data } = await db.from("openwa_config").select("etiquetas_todas, etiquetas_lidas_em").limit(1).maybeSingle();
  return { nomes: (data?.etiquetas_todas as string[]) || [], lidasEm: data?.etiquetas_lidas_em || null };
}

/** O PC leu as etiquetas nos últimos 10 minutos? (senão está desligado ou sem o OpenWA) */
export const pcLigado = (lidasEm: string | null) => !!lidasEm && Date.now() - new Date(lidasEm).getTime() < 10 * 60000;

/**
 * Pede ao PC (OpenWA) para mudar as etiquetas de uma conversa no WhatsApp.
 * Com o PC desligado o pedido fica guardado e é aplicado quando ele ligar.
 * `substituir`: este pedido define todas as etiquetas da conversa, então os mais antigos dela que ainda esperam são cancelados.
 */
export async function pedirEtiquetasPeloPC(telefone: string, adicionar: string[], remover: string[], substituir = false) {
  const tel = String(telefone).replace(/\D/g, "");
  if (substituir) {
    const d8 = tel.slice(-8);
    await db.from("wa_etiquetas_pedidos").update({ feito_em: new Date().toISOString(), erro: "substituído por um comando mais novo" }).is("feito_em", null).like("telefone", `%${d8}`);
  }
  const { error } = await db.from("wa_etiquetas_pedidos").insert({ telefone: tel, adicionar: adicionar.filter(Boolean), remover: remover.filter(Boolean) });
  if (error) throw error;
}

export type PedidoGuardado = { id: number; telefone: string; adicionar: string[]; remover: string[]; criado_em: string; nome?: string };
/** Comandos que ainda esperam o PC, com o nome do lead. */
export async function pedidosGuardados(): Promise<PedidoGuardado[]> {
  const { data } = await db.from("wa_etiquetas_pedidos").select("id, telefone, adicionar, remover, criado_em").is("feito_em", null).order("criado_em").limit(50);
  const lista: PedidoGuardado[] = data || [];
  if (!lista.length) return lista;
  const { data: leads } = await db.from("leads").select("nome, telefone").limit(10000);
  const porTel = new Map<string, string>();
  for (const l of leads || []) { const k = String(l.telefone || "").replace(/\D/g, "").slice(-8); if (k.length === 8) porTel.set(k, l.nome); }
  return lista.map((p) => ({ ...p, nome: porTel.get(p.telefone.slice(-8)) }));
}
export async function cancelarPedido(id: number) {
  await db.from("wa_etiquetas_pedidos").update({ feito_em: new Date().toISOString(), erro: "cancelado no Inmovya" }).eq("id", id).is("feito_em", null);
}

/** Pedidos que o PC ainda não aplicou. */
export async function pedidosNaFila(): Promise<number> {
  const { count } = await db.from("wa_etiquetas_pedidos").select("id", { count: "exact", head: true }).is("feito_em", null);
  return count || 0;
}

/** Pega um lote de mudanças vindas do PC (só este aparelho fica com elas por 3 minutos). */
export async function pegarMudancasDoPC(): Promise<{ ids: number[]; itens: MudancaWA[] }> {
  const { data, error } = await db.rpc("pegar_mudancas_wa", { p_limite: 100 });
  if (error || !Array.isArray(data)) return { ids: [], itens: [] };
  return {
    ids: data.map((m: any) => m.id),
    itens: data.map((m: any) => ({ telefone: m.telefone, nome: m.nome || "", etiquetas: m.etiquetas || [], antes: m.antes ?? null, mudouEtiqueta: true, mudouNome: false, t: new Date(m.criado_em).getTime() })),
  };
}

export async function marcarMudancasFeitas(ids: number[]) {
  if (ids.length) await db.from("wa_mudancas").update({ processado_em: new Date().toISOString() }).in("id", ids);
}
