// Fila do WhatsApp (feita para o celular): esteira de hoje e 1º contato, enviados pelo WhatsApp do próprio celular.
// O Inmovya abre a conversa com o texto pronto; você aperta enviar; o Inmovya registra e avança o lead.
// Mesmas regras do computador: no mínimo 2 minutos entre envios, nada sai sem o seu toque.
import { supabaseComOrigem } from "@/lib/historicoAcoes";
import {
  ANEXOS_BUCKET,
  avancarLead,
  cortarNaEtapaFinal,
  getMeuNome,
  montarMensagem,
  setMeuNome,
  telefoneWhatsApp,
  type Esteira,
  type EsteiraAnexo,
  type EsteiraPasso,
} from "@/lib/esteiras";
import { carregarConfigAgente } from "@/lib/primeiroContato";
import { INTERVALO_MIN_ENVIO_MS, registrarEnvio, ultimoEnvio } from "@/lib/oPlano";

// mudanças feitas aqui aparecem no Histórico de ações como "fila-celular"
const supabase = supabaseComOrigem("fila-celular");
const db = supabase as any;
const fimDeHoje = () => {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.getTime();
};
const ehHoje = (iso?: string | null) => !!iso && new Date(iso).toDateString() === new Date().toDateString();
const semente = (leadId: string, passoId: string) => `${leadId}:${passoId}:${new Date().toDateString()}`;
const textoWhats = (t: string) => String(t || "").replace(/\n?\s*===\s*\n?/g, "\n\n").trim();

export type LeadFila = {
  id: string;
  nome: string;
  telefone: string | null;
  status: string | null;
  tags: string[] | null;
  observacoes: string | null;
  esteira_id: string | null;
  esteira_passo: number | null;
  esteira_proximo: string | null;
  esteira_ultimo_envio: string | null;
  ultimo_contato: string | null;
};
export type ItemEsteira = { lead: LeadFila; esteira: Esteira; passos: EsteiraPasso[]; passo: EsteiraPasso; dia: number; total: number; texto: string; fone: string };
export type ItemPrimeiro = { lead: LeadFila & { origem?: string | null; created_at?: string }; texto: string; fone: string };

const CAMPOS = "id, nome, telefone, status, tags, observacoes, esteira_id, esteira_passo, esteira_proximo, esteira_ultimo_envio, ultimo_contato";

// ---------- esteira de hoje ----------
export async function filaDaEsteira(): Promise<ItemEsteira[]> {
  const [{ data: es }, { data: ps }, { data: ls }] = await Promise.all([
    supabase.from("esteiras").select("*").order("ordem"),
    supabase.from("esteira_passos").select("*").order("ordem"),
    supabase.from("leads").select(CAMPOS).not("esteira_id", "is", null).lte("esteira_proximo", new Date(fimDeHoje()).toISOString()).limit(1000),
  ]);
  const esteiras = (es as Esteira[]) || [];
  const passos = (ps as EsteiraPasso[]) || [];
  const itens: ItemEsteira[] = [];
  ((ls as LeadFila[]) || []).forEach((lead) => {
    const esteira = esteiras.find((e) => e.id === lead.esteira_id);
    if (!esteira) return;
    const p = cortarNaEtapaFinal(esteira, passos.filter((x) => x.esteira_id === esteira.id).sort((a, b) => a.ordem - b.ordem));
    const i = Math.max(0, lead.esteira_passo || 0);
    if (!p.length || i >= p.length) return; // já recebeu tudo: aguardando resposta
    const passo = p[i];
    itens.push({
      lead,
      esteira,
      passos: p,
      passo,
      dia: i + 1,
      total: p.length,
      texto: textoWhats(montarMensagem(passo.mensagem, lead.nome, lead.observacoes, semente(lead.id, passo.id))),
      fone: telefoneWhatsApp(lead.telefone),
    });
  });
  return itens.sort((a, b) => (a.esteira.ordem ?? 0) - (b.esteira.ordem ?? 0) || a.dia - b.dia);
}

// ---------- 1º contato ----------
export async function filaDoPrimeiroContato(): Promise<{ itens: ItemPrimeiro[]; agenteLigado: boolean }> {
  const { cfg } = await carregarConfigAgente();
  if (!getMeuNome() && cfg.meuNome) setMeuNome(cfg.meuNome); // o celular ainda não sabe o seu nome
  const desde = new Date(Math.max(Date.now() - 3 * 86400000, cfg.ativadoEm ? new Date(cfg.ativadoEm).getTime() : 0)).toISOString();
  const { data } = await supabase
    .from("leads")
    .select(`${CAMPOS}, origem, created_at, primeiro_contato_status, primeiro_contato_tentativas`)
    .gte("created_at", desde)
    .or("primeiro_contato_status.is.null,primeiro_contato_status.eq.erro")
    .order("created_at", { ascending: true })
    .limit(100);
  const captura = (l: any) =>
    (l.tags || []).some((t: string) => ["meta ads", "bitrix", "roleta"].includes(String(t).toLowerCase())) ||
    ["roleta", "facebook", "instagram", "formulário", "formulario"].includes(String(l.origem || "").toLowerCase());
  const itens = ((data as any[]) || [])
    .filter((l) => cfg.quais === "todos" || captura(l))
    .filter((l) => (l.primeiro_contato_tentativas || 0) < 3 || l.primeiro_contato_status == null)
    .map((l) => ({
      lead: l,
      texto: textoWhats(montarMensagem(cfg.mensagemReserva, l.nome, l.observacoes, `${l.id}:primeiro`)),
      fone: telefoneWhatsApp(l.telefone),
    }));
  return { itens, agenteLigado: cfg.ativo };
}

// ---------- abrir o WhatsApp ----------
/** Espera dos 2 minutos (0 = pode enviar). */
export const esperaEnvio = () => Math.max(0, ultimoEnvio() + INTERVALO_MIN_ENVIO_MS - Date.now());
export const linkConversa = (fone: string, texto?: string) => `https://wa.me/${fone}${texto ? `?text=${encodeURIComponent(texto)}` : ""}`;
/** Abre a conversa (com o texto, se tiver). Chame logo depois do toque. */
export function abrirConversa(fone: string, texto?: string) {
  const url = linkConversa(fone, texto);
  const w = window.open(url, "_blank", "noopener");
  if (!w) window.location.href = url;
}

// ---------- registrar ----------
/** Registra o envio do dia da esteira (confere antes se ninguém já mandou). Devolve como o lead estava, para desfazer. */
export async function registrarEsteira(item: ItemEsteira) {
  const { data: atual } = await supabase.from("leads").select(CAMPOS).eq("id", item.lead.id).maybeSingle();
  const a = atual as LeadFila | null;
  if (!a || a.esteira_id !== item.esteira.id || (a.esteira_passo || 0) !== item.dia - 1) throw new Error("Este lead já mudou de dia (talvez pelo computador). Atualize a fila.");
  if (ehHoje(a.esteira_ultimo_envio)) throw new Error("Este lead já recebeu a esteira hoje.");
  const antes = { status: a.status, esteira_passo: a.esteira_passo, esteira_proximo: a.esteira_proximo, esteira_ultimo_envio: a.esteira_ultimo_envio, ultimo_contato: a.ultimo_contato };
  await avancarLead(a, item.esteira, item.passos, item.passo, `${item.texto}\n\n(enviado pelo celular)`);
  registrarEnvio();
  return antes;
}
export async function desfazerEsteira(leadId: string, antes: Record<string, any>) {
  const { error } = await supabase.from("leads").update(antes).eq("id", leadId);
  if (error) throw error;
}

/** Reserva e marca o 1º contato como enviado (se o computador ainda não mandou). */
export async function registrarPrimeiro(item: ItemPrimeiro) {
  const { data, error } = await db
    .from("leads")
    .update({ primeiro_contato_status: "enviado", primeiro_contato_em: new Date().toISOString(), primeiro_contato_msg: item.texto, primeiro_contato_erro: null, ultimo_contato: new Date().toISOString() })
    .eq("id", item.lead.id)
    .or("primeiro_contato_status.is.null,primeiro_contato_status.eq.erro")
    .select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("O 1º contato deste lead já foi enviado (talvez pelo computador).");
  await supabase.from("lead_timeline").insert({ lead_id: item.lead.id, type: "note", title: "1º contato", description: `${item.texto}\n\n(enviado pelo celular)`, author: "1º contato" });
  registrarEnvio();
}
export async function desfazerPrimeiro(leadId: string) {
  const { error } = await db.from("leads").update({ primeiro_contato_status: null, primeiro_contato_em: null, primeiro_contato_msg: null }).eq("id", leadId);
  if (error) throw error;
}

// ---------- anexos do passo (compartilhar pelo celular) ----------
export const anexosNaNuvem = (anexos?: EsteiraAnexo[] | null) => (anexos || []).filter((a) => !!a.path);
export async function compartilharAnexos(anexos: EsteiraAnexo[]) {
  const arquivos: File[] = [];
  for (const a of anexos) {
    const { data, error } = await supabase.storage.from(ANEXOS_BUCKET).download(a.path!);
    if (error || !data) throw new Error(`Não consegui baixar ${a.name}`);
    arquivos.push(new File([data], a.name, { type: a.type || data.type || "application/octet-stream" }));
  }
  const nav: any = navigator;
  if (!nav.canShare || !nav.canShare({ files: arquivos })) throw new Error("Este celular não deixa compartilhar arquivos daqui.");
  await nav.share({ files: arquivos });
}

// ---------- buscar lead (cartão) ----------
let cacheLeads: { em: number; lista: LeadFila[] } | null = null;
export async function buscarLeads(termo: string) {
  const q = termo.trim();
  if (q.length < 2) return [];
  if (!cacheLeads || Date.now() - cacheLeads.em > 60000) {
    const { data } = await supabase.from("leads").select(CAMPOS).order("updated_at", { ascending: false }).limit(5000);
    cacheLeads = { em: Date.now(), lista: (data as LeadFila[]) || [] };
  }
  const so = q.replace(/\D/g, "");
  const nome = q.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return cacheLeads.lista
    .filter((l) => {
      if (so.length >= 4 && String(l.telefone || "").replace(/\D/g, "").includes(so.slice(-8))) return true;
      return String(l.nome || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").includes(nome);
    })
    .slice(0, 15);
}
export const esquecerBusca = () => (cacheLeads = null);
