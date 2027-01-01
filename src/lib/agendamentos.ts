// Envios agendados: o corretor escreve a mensagem (e, se quiser, anexa o PDF da apresentação JÁ PRONTO),
// escolhe dia e hora, e o Inmovya envia sozinho pelo WhatsApp do OpenWA na hora marcada.
// Quem envia é o próprio Inmovya aberto no PC (o OpenWA roda lá): com o Inmovya fechado, o envio sai
// assim que ele for aberto de novo. Respeita o tempo mínimo entre envios (2 minutos ou o que ele configurou).
import { supabase } from "@/integrations/supabase/client";

const db = supabase as any;

export type EnvioAgendado = {
  id: string;
  apresentacao_id?: string | null;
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

// ---------- fila de envio (proteção contra bloqueio do WhatsApp) ----------
export type ConfigFila = { ativa: boolean; variacaoSeg: number; maxHora: number; maxDia: number; inicio: string; fim: string; pausada: boolean };
const CHAVE_FILA = "inmovya.fila.config";
const CHAVE_LIBERA = "inmovya.fila.proximo"; // próximo horário liberado (intervalo + variação sorteada)
export const FILA_PADRAO: ConfigFila = { ativa: true, variacaoSeg: 90, maxHora: 15, maxDia: 60, inicio: "08:00", fim: "20:00", pausada: false };
export function lerConfigFila(): ConfigFila {
  try { return { ...FILA_PADRAO, ...(JSON.parse(localStorage.getItem(CHAVE_FILA) || "{}") || {}) }; } catch { return { ...FILA_PADRAO }; }
}
export function salvarConfigFila(c: Partial<ConfigFila>) {
  try { localStorage.setItem(CHAVE_FILA, JSON.stringify({ ...lerConfigFila(), ...c })); } catch { /* ok */ }
  window.dispatchEvent(new CustomEvent("inmovya:agenda-envios"));
}
const minutosDe = (hhmm: string) => { const [h, m] = String(hhmm || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
/** Se o horário cai fora da janela permitida, devolve o próximo início da janela; se não, o próprio horário. */
export function ajustarJanela(d: Date, c: ConfigFila): Date {
  const ini = minutosDe(c.inicio), fim = minutosDe(c.fim);
  if (ini === fim) return d; // janela desligada (o dia todo)
  const min = d.getHours() * 60 + d.getMinutes();
  if (min >= ini && min < fim) return d;
  const r = new Date(d);
  if (min >= fim) r.setDate(r.getDate() + 1);
  r.setHours(Math.floor(ini / 60), ini % 60, 0, 0);
  return r;
}
async function intervaloMs() {
  const { getIntervaloEnvioMin } = await import("@/lib/openwa");
  return getIntervaloEnvioMin() * 60000;
}
/** Quantos agendados saíram na última hora e no dia de hoje (para os limites). */
async function enviadosRecentes() {
  const hora = new Date(Date.now() - 3600000).toISOString();
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const [h, d, u] = await Promise.all([
    db.from("envios_agendados").select("id", { count: "exact", head: true }).eq("status", "enviado").gte("enviado_em", hora),
    db.from("envios_agendados").select("id", { count: "exact", head: true }).eq("status", "enviado").gte("enviado_em", hoje.toISOString()),
    db.from("envios_agendados").select("enviado_em").eq("status", "enviado").order("enviado_em", { ascending: false }).limit(1),
  ]);
  return { naHora: h.count || 0, noDia: d.count || 0, ultimo: u.data?.[0]?.enviado_em ? new Date(u.data[0].enviado_em).getTime() : 0 };
}
/** Previsão de saída de cada envio da fila (posição e horário aproximado), seguindo intervalo, variação, limites e janela. */
export function previsaoFila(lista: EnvioAgendado[], cfgFila: ConfigFila, intervaloMin: number, ultimoEnvio = 0): Map<string, { pos: number; sai: Date }> {
  const c: ConfigFila = cfgFila.ativa ? cfgFila : { ...cfgFila, variacaoSeg: 0, maxHora: 0, maxDia: 0, inicio: "00:00", fim: "00:00" };
  const passo = intervaloMin * 60000 + (c.variacaoSeg * 1000) / 2;
  const fila = lista.filter((e) => e.status === "agendado").sort((x, y) => +new Date(x.quando) - +new Date(y.quando));
  const res = new Map<string, { pos: number; sai: Date }>();
  let cursor = Math.max(Date.now(), ultimoEnvio ? ultimoEnvio + passo : 0);
  const porHora: number[] = [];
  fila.forEach((e, i) => {
    let t = ajustarJanela(new Date(Math.max(+new Date(e.quando), cursor)), c).getTime();
    // limite por hora: se já tem o máximo na última hora prevista, empurra
    while (c.maxHora > 0 && porHora.filter((x) => x > t - 3600000).length >= c.maxHora) t = ajustarJanela(new Date(Math.min(...porHora.filter((x) => x > t - 3600000)) + 3600000 + 1000), c).getTime();
    porHora.push(t);
    res.set(e.id, { pos: i + 1, sai: new Date(t) });
    cursor = t + passo;
  });
  return res;
}
const avisar = () => window.dispatchEvent(new CustomEvent(MUDOU_AGENDA));

/** Agenda um envio. Se vier um PDF, ele é guardado agora (pronto) e só é enviado na hora marcada. */
export async function agendarEnvio(p: { lead_id?: string | null; nome?: string | null; telefone: string; quando: Date; texto: string; pdf?: Blob | null; pdfNome?: string; titulo?: string; apresentacaoId?: string | null }) {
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
    .insert({ lead_id: p.lead_id || null, nome: p.nome || null, telefone: p.telefone, quando: p.quando.toISOString(), texto: p.texto, pdf_caminho, pdf_nome: p.pdf ? p.pdfNome || "Apresentacao.pdf" : null, titulo: p.titulo || null, apresentacao_id: p.pdf ? p.apresentacaoId || null : null })
    .select()
    .single();
  if (error) throw new Error(`Não consegui agendar: ${error.message}`);
  if (p.lead_id) {
    await db.from("lead_timeline").insert({ lead_id: p.lead_id, type: "note", title: `Envio agendado para ${new Date(p.quando).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`, description: `${p.pdf ? "📄 Apresentação em PDF + " : ""}${p.texto.slice(0, 300)}`, author: "Você" }).then(() => {}, () => {});
  }
  avisar();
  return data as EnvioAgendado;
}

export async function ultimoEnvioAgendado(): Promise<number> {
  return (await enviadosRecentes()).ultimo;
}
export async function contagemFila() {
  const r = await enviadosRecentes();
  return { naHora: r.naHora, noDia: r.noDia };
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
  // fila: pausada, fora do horário, dentro do intervalo (com variação) ou no limite por hora/dia → espera
  const cfg = lerConfigFila();
  if (cfg.pausada) return null;
  if (esperaParaEnviar() > 0) return null; // o intervalo mínimo (2 min) vale sempre
  const rec = await enviadosRecentes();
  if (rec.ultimo && rec.ultimo + (await intervaloMs()) > Date.now()) return null; // enviado por outro aparelho há pouco
  if (cfg.ativa) {
    if (ajustarJanela(new Date(), cfg).getTime() > Date.now() + 1000) return null;
    const libera = Number(localStorage.getItem(CHAVE_LIBERA) || 0);
    if (libera > Date.now()) return null;
    if (cfg.maxHora > 0 && rec.naHora >= cfg.maxHora) return null;
    if (cfg.maxDia > 0 && rec.noDia >= cfg.maxDia) return null;
  }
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
    // próximo envio da fila só depois do intervalo + uma variação sorteada (não parecer robô)
    if (cfg.ativa) try { localStorage.setItem(CHAVE_LIBERA, String(Date.now() + (await intervaloMs()) + Math.round(Math.random() * cfg.variacaoSeg * 1000))); } catch { /* ok */ }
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
export async function editarAgendado(e: EnvioAgendado, p: { texto: string; quando: Date; pdf?: Blob | null; pdfNome?: string; titulo?: string | null; apresentacaoId?: string | null }) {
  const { data: u } = await supabase.auth.getUser();
  if (!u?.user) throw new Error("Faça login no Inmovya.");
  // só reclama do horário se ele foi trocado (corrigir o PDF de um envio atrasado mantém o horário dele)
  if (p.quando.getTime() !== new Date(e.quando).getTime() && p.quando.getTime() < Date.now() - 60000) throw new Error("Escolha um horário que ainda não passou.");
  const mudar: any = { texto: p.texto, quando: p.quando.toISOString(), status: "agendado", erro: null, updated_at: new Date().toISOString() };
  let antigo: string | null = null;
  if (p.pdf === null) {
    antigo = e.pdf_caminho;
    Object.assign(mudar, { pdf_caminho: null, pdf_nome: null, titulo: null, apresentacao_id: null });
  } else if (p.pdf) {
    const caminho = `${u.user.id}/agendados/${crypto.randomUUID()}.pdf`;
    const { error } = await supabase.storage.from("apresentacoes").upload(caminho, p.pdf, { contentType: "application/pdf", upsert: false });
    if (error) throw new Error(`Não consegui guardar o PDF: ${error.message}`);
    antigo = e.pdf_caminho;
    Object.assign(mudar, { pdf_caminho: caminho, pdf_nome: p.pdfNome || "Apresentacao.pdf", titulo: p.titulo || null, ...(p.apresentacaoId !== undefined ? { apresentacao_id: p.apresentacaoId } : {}) });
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

/** Abre a Apresentação de imóvel para corrigir o PDF de um envio agendado (ao salvar, o envio leva o PDF novo). */
export const editarApresentacaoDoEnvio = (envioId: string) => window.dispatchEvent(new CustomEvent("inmovya:editar-apresentacao", { detail: { envioId } }));
