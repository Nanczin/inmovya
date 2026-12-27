// Envios agendados: o corretor escreve a mensagem (e, se quiser, anexa o PDF da apresentação JÁ PRONTO),
// escolhe dia e hora, e o Inmovya envia sozinho pelo WhatsApp do OpenWA na hora marcada.
// Quem envia é o próprio Inmovya aberto no PC (o OpenWA roda lá): com o Inmovya fechado, o envio sai
// assim que ele for aberto de novo. Respeita o tempo mínimo entre envios (2 minutos ou o que ele configurou).
import { supabase } from "@/integrations/supabase/client";

const db = supabase as any;

export type EnvioAgendado = {
  id: string;
  lead_id: string | null;
  nome: string | null;
  telefone: string;
  quando: string;
  texto: string;
  pdf_caminho: string | null;
  pdf_nome: string | null;
  titulo: string | null;
  status: "agendado" | "enviando" | "enviado" | "erro" | "cancelado";
  como: string | null;
  erro: string | null;
  enviado_em: string | null;
  created_at: string;
};

export const MUDOU_AGENDA = "inmovya:agenda-envios";
const avisar = () => window.dispatchEvent(new CustomEvent(MUDOU_AGENDA));

/** Agenda um envio. Se vier um PDF, ele é guardado agora (pronto) e só é enviado na hora marcada. */
export async function agendarEnvio(p: { lead_id?: string | null; nome?: string | null; telefone: string; quando: Date; texto: string; pdf?: Blob | null; pdfNome?: string; titulo?: string }) {
  const { data: u } = await supabase.auth.getUser();
  if (!u?.user) throw new Error("Faça login no Inmovya.");
  if (!p.telefone) throw new Error("Esse lead não tem telefone.");
  if (!p.texto.trim() && !p.pdf) throw new Error("Escreva a mensagem ou anexe a apresentação.");
  if (p.quando.getTime() < Date.now() - 60000) throw new Error("Escolha um horário que ainda não passou.");
  let pdf_caminho: string | null = null;
  if (p.pdf) {
    pdf_caminho = `${u.user.id}/agendados/${crypto.randomUUID()}.pdf`;
    const { error } = await supabase.storage.from("apresentacoes").upload(pdf_caminho, p.pdf, { contentType: "application/pdf", upsert: false });
    if (error) throw new Error(`Não consegui guardar o PDF: ${error.message}`);
  }
  const { data, error } = await db
    .from("envios_agendados")
    .insert({ lead_id: p.lead_id || null, nome: p.nome || null, telefone: p.telefone, quando: p.quando.toISOString(), texto: p.texto, pdf_caminho, pdf_nome: p.pdf ? p.pdfNome || "Apresentacao.pdf" : null, titulo: p.titulo || null })
    .select()
    .single();
  if (error) throw new Error(`Não consegui agendar: ${error.message}`);
  if (p.lead_id) {
    await db.from("lead_timeline").insert({ lead_id: p.lead_id, type: "note", title: `Envio agendado para ${new Date(p.quando).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`, description: `${p.pdf ? "📄 Apresentação em PDF + " : ""}${p.texto.slice(0, 300)}`, author: "Você" }).then(() => {}, () => {});
  }
  avisar();
  return data as EnvioAgendado;
}

export async function listarAgendados(): Promise<EnvioAgendado[]> {
  const desde = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
  const { data } = await db.from("envios_agendados").select("*").or(`status.in.(agendado,enviando,erro),and(status.eq.enviado,enviado_em.gte.${desde})`).order("quando", { ascending: true }).limit(100);
  return (data || []) as EnvioAgendado[];
}

export async function cancelarAgendado(e: EnvioAgendado) {
  await db.from("envios_agendados").update({ status: "cancelado", updated_at: new Date().toISOString() }).eq("id", e.id);
  if (e.pdf_caminho) await supabase.storage.from("apresentacoes").remove([e.pdf_caminho]).then(() => {}, () => {});
  avisar();
}
export async function remarcarAgendado(id: string, quando: Date) {
  await db.from("envios_agendados").update({ quando: quando.toISOString(), status: "agendado", erro: null, updated_at: new Date().toISOString() }).eq("id", id);
  avisar();
}

/** Envia o próximo envio vencido (um por vez). Devolve o que aconteceu, ou null se não havia nada para enviar agora. */
export async function processarAgendados(): Promise<{ envio: EnvioAgendado; ok: boolean; erro?: string } | null> {
  const { statusOpenWA, esperaParaEnviar, enviarTexto } = await import("@/lib/openwa");
  if (esperaParaEnviar() > 0) return null;
  const agora = new Date().toISOString();
  const { data: fila } = await db.from("envios_agendados").select("*").eq("status", "agendado").lte("quando", agora).order("quando", { ascending: true }).limit(1);
  const e = fila?.[0] as EnvioAgendado | undefined;
  if (!e) return null;
  const st = await statusOpenWA();
  if (!st.ligado || st.status !== "ready") return null; // espera o WhatsApp do PC ficar pronto
  // trava o envio (se outra aba pegou antes, não manda duas vezes)
  const { data: travado } = await db.from("envios_agendados").update({ status: "enviando", updated_at: new Date().toISOString() }).eq("id", e.id).eq("status", "agendado").select("id");
  if (!travado?.length) return null;
  try {
    let como = "texto";
    if (e.pdf_caminho) {
      const { data: blob, error } = await supabase.storage.from("apresentacoes").download(e.pdf_caminho);
      if (error || !blob) throw new Error("Não achei o PDF guardado.");
      const { data: lk } = await supabase.storage.from("apresentacoes").createSignedUrl(e.pdf_caminho, 60 * 60 * 24 * 30);
      if (!lk?.signedUrl) throw new Error("Não consegui gerar o link do PDF.");
      const { enviarPdfOuLink } = await import("@/lib/enviarApresentacao");
      como = await enviarPdfOuLink(e.telefone, { url: lk.signedUrl, nome: e.pdf_nome || "Apresentacao.pdf" }, e.texto, blob);
    } else {
      await enviarTexto(e.telefone, e.texto);
    }
    await db.from("envios_agendados").update({ status: "enviado", como, enviado_em: new Date().toISOString(), erro: null, updated_at: new Date().toISOString() }).eq("id", e.id);
    if (e.lead_id) await db.from("lead_timeline").insert({ lead_id: e.lead_id, type: "note", title: `Envio agendado enviado${e.pdf_caminho ? " (com a apresentação em PDF)" : ""}`, description: e.texto.slice(0, 300), author: "Inmovya" }).then(() => {}, () => {});
    avisar();
    window.dispatchEvent(new CustomEvent("inmovya:dados-mudaram"));
    return { envio: e, ok: true };
  } catch (x: any) {
    const msg = String(x?.message || "Falhou o envio.");
    await db.from("envios_agendados").update({ status: "erro", erro: msg, updated_at: new Date().toISOString() }).eq("id", e.id);
    avisar();
    return { envio: e, ok: false, erro: msg };
  }
}

/** Horários rápidos para escolher. */
export function horariosRapidos(): { rotulo: string; quando: Date }[] {
  const agora = new Date();
  const em = (min: number) => new Date(agora.getTime() + min * 60000);
  const as = (diaMais: number, h: number, m = 0) => { const d = new Date(agora); d.setDate(d.getDate() + diaMais); d.setHours(h, m, 0, 0); return d; };
  const lista = [
    { rotulo: "Daqui 1 hora", quando: em(60) },
    { rotulo: "Hoje 18h", quando: as(0, 18) },
    { rotulo: "Amanhã 9h", quando: as(1, 9) },
    { rotulo: "Amanhã 14h", quando: as(1, 14) },
  ];
  return lista.filter((x) => x.quando.getTime() > agora.getTime() + 5 * 60000);
}
/** Valor para o campo datetime-local (hora do PC). */
export const paraCampo = (d: Date) => { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 16); };

/** Edita um envio agendado: texto, dia/hora e o material (pdf: undefined = mantém, null = tira, Blob = troca). */
export async function editarAgendado(e: EnvioAgendado, p: { texto: string; quando: Date; pdf?: Blob | null; pdfNome?: string; titulo?: string | null }) {
  const { data: u } = await supabase.auth.getUser();
  if (!u?.user) throw new Error("Faça login no Inmovya.");
  if (p.quando.getTime() < Date.now() - 60000) throw new Error("Escolha um horário que ainda não passou.");
  const mudar: any = { texto: p.texto, quando: p.quando.toISOString(), status: "agendado", erro: null, updated_at: new Date().toISOString() };
  let antigo: string | null = null;
  if (p.pdf === null) {
    antigo = e.pdf_caminho;
    Object.assign(mudar, { pdf_caminho: null, pdf_nome: null, titulo: null });
  } else if (p.pdf) {
    const caminho = `${u.user.id}/agendados/${crypto.randomUUID()}.pdf`;
    const { error } = await supabase.storage.from("apresentacoes").upload(caminho, p.pdf, { contentType: "application/pdf", upsert: false });
    if (error) throw new Error(`Não consegui guardar o PDF: ${error.message}`);
    antigo = e.pdf_caminho;
    Object.assign(mudar, { pdf_caminho: caminho, pdf_nome: p.pdfNome || "Apresentacao.pdf", titulo: p.titulo || null });
  }
  if (!p.texto.trim() && !(mudar.pdf_caminho ?? e.pdf_caminho)) throw new Error("Escreva a mensagem ou deixe uma apresentação.");
  const { error } = await db.from("envios_agendados").update(mudar).eq("id", e.id).in("status", ["agendado", "erro"]);
  if (error) throw new Error(`Não consegui salvar: ${error.message}`);
  if (antigo) await supabase.storage.from("apresentacoes").remove([antigo]).then(() => {}, () => {});
  avisar();
}

/** Link para abrir o PDF guardado de um envio agendado. */
export async function linkDoPdf(caminho: string) {
  const { data } = await supabase.storage.from("apresentacoes").createSignedUrl(caminho, 60 * 30);
  return data?.signedUrl || null;
}
