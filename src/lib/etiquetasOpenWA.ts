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

/** Pede ao PC (OpenWA) para mudar as etiquetas de uma conversa no WhatsApp. */
export async function pedirEtiquetasPeloPC(telefone: string, adicionar: string[], remover: string[]) {
  const { error } = await db.from("wa_etiquetas_pedidos").insert({ telefone: String(telefone).replace(/\D/g, ""), adicionar: adicionar.filter(Boolean), remover: remover.filter(Boolean) });
  if (error) throw error;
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
