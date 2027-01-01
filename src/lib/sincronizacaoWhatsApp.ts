// SINCRONIZAÇÃO NA HORA WhatsApp → Inmovya (também quando o Estevão mexe pelo celular).
// O Inmovya Scale, no WhatsApp Web, percebe etiqueta posta/tirada e contato salvo/renomeado e manda para cá.
// Regras (as mesmas da conferência): as etiquetas do WhatsApp são a verdade.
//  • 20% / 50% / 70% / Fechado → etapa do Negócios · Lead → etapa Nenhuma + tag disparo · Nutrição → tag nutrição
//  • outras etiquetas (de projeto, Midrah…) → viram tag; tirou a etiqueta → sai a tag
//  • contato salvo/renomeado → nome do lead
//  • contato com etiqueta que não está no Inmovya → é cadastrado (Bitrix sozinha não: vem pelo cadastro da roleta)
//  • ficou sem nenhuma etiqueta → NÃO apaga sozinho: avisa e o Estevão decide
import { supabaseComOrigem } from "@/lib/historicoAcoes";
import { chaveDaEtiqueta, julgar, type LeadBase } from "@/lib/conferenciaWhatsApp";

// mudanças feitas aqui aparecem no Histórico de ações como "sinc-whatsapp"
const supabase = supabaseComOrigem("sinc-whatsapp");
export type MudancaWA = { telefone: string; nome: string; etiquetas: string[]; antes: string[] | null; mudouEtiqueta: boolean; mudouNome: boolean; t: number };
export type ResultadoSinc = { atualizados: { id: string; nome: string; o: string }[]; cadastrados: { id: string; nome: string }[]; semEtiqueta: { id: string; nome: string }[]; erros: string[] };

const semAcento = (s: string) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").toLowerCase().trim();
const ult8 = (t?: string | null) => String(t || "").replace(/\D/g, "").slice(-8);
const pareceTelefone = (n: string) => /^[\d\s()+-]{8,}$/.test(String(n || "").trim());
const ehSistema = (nome: string) => !!chaveDaEtiqueta(nome) || /^p\d{1,2}$/i.test(semAcento(nome).replace(/\s+/g, ""));

// etiqueta de etapa de uma lista (a de maior peso), para saber se ela mudou
const PESO: Record<string, number> = { fechado: 5, "70": 4, "50": 3, "20": 2, lead: 1 };
const etapaDe = (lista: string[]) => (lista.map(chaveDaEtiqueta).filter((c) => !!c && c in PESO) as string[]).sort((a, b) => PESO[b] - PESO[a])[0] || "";

const LIGADA = "inmovya:sinc-whatsapp";
export const sincLigada = () => {
  try {
    return localStorage.getItem(LIGADA) !== "0";
  } catch {
    return true;
  }
};
export const ligarSinc = (v: boolean) => {
  try {
    localStorage.setItem(LIGADA, v ? "1" : "0");
  } catch {
    /* segue */
  }
};

const telBonito = (t: string) => {
  const d = String(t).replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : t;
};

// etapas em que a etiqueta 20/50/70 ainda manda na etapa do Negócios
const ETAPAS_DE_ENTRADA = /^(|nenhuma|novo|pendente|validacao|primeiro impacto|contatado|nao atendeu|p\d+|respondeu|interessado|20%?|50%?|70%?|75%?|lista fria)$/;

// a etiqueta que combina com cada etapa do Negócios: se já combina, a etiqueta não muda a etapa
// (ex.: lead em "Respondeu" com 20% continua "Respondeu"; em esteira, P3 com 20% continua P3)
function etiquetaDaEtapa(status: string): string {
  const e = semAcento(status);
  if (/^p\d+$/.test(e) || ["validacao", "primeiro impacto", "respondeu"].includes(e)) return "20%";
  if (e === "diagnostico") return "50%";
  if (["visita", "fluxo de pagamento", "proposta", "envio de cnh", "documentacao completa", "fluxo de pagamento incorporadora", "contrato enviado", "contrato aberto", "objecoes de contrato", "90%", "contrato assinado", "ato de pagamento"].includes(e)) return "70%";
  return "";
}

export async function processarMudancas(itens: MudancaWA[], todas: string[]): Promise<ResultadoSinc> {
  const res: ResultadoSinc = { atualizados: [], cadastrados: [], semEtiqueta: [], erros: [] };
  if (!itens.length) return res;
  const { data: auth } = await supabase.auth.getUser();
  const userId = auth.user?.id;
  if (!userId) return res;
  // todos os leads, para casar pelo TELEFONE (últimos 8 dígitos), nunca pelo nome
  const { data: base, error } = await supabase.from("leads").select("id, nome, telefone, status, tags, created_at, esteira_id").limit(10000);
  if (error) {
    res.erros.push(error.message);
    return res;
  }
  const porTel = new Map<string, LeadBase[]>();
  for (const l of (base as LeadBase[]) || []) {
    const k = ult8(l.telefone);
    if (k.length === 8) porTel.set(k, [...(porTel.get(k) || []), l]);
  }
  const etiquetasProjeto = new Set(todas.filter((n) => !ehSistema(n)).map(semAcento));
  // esteiras de cada projeto: pela regra da esteira (etiqueta) ou pelo nome parecido ("Paes e Gregori" ↔ "SCP Paes & Gregori Brooklin")
  const [{ data: ests }, { data: regras }] = await Promise.all([
    (supabase as any).from("esteiras").select("id, nome"),
    (supabase as any).from("esteira_regras").select("esteira_id, etiqueta"),
  ]);
  const palavras = (t: string) => semAcento(t).replace(/&/g, " e ").split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !["scp", "das", "dos", "the"].includes(w));
  const esteirasDaEtiqueta = (etiqueta: string): { id: string; nome: string }[] => {
    const e = semAcento(etiqueta);
    const ids = new Set<string>(((regras as any[]) || []).filter((r) => semAcento(r.etiqueta || "") === e).map((r) => r.esteira_id));
    const pe = palavras(etiqueta);
    for (const x of (ests as any[]) || []) {
      const pn = palavras(x.nome || "");
      if (pe.length && pe.every((w) => pn.includes(w))) ids.add(x.id);
    }
    return ((ests as any[]) || []).filter((x) => ids.has(x.id));
  };

  for (const it of itens) {
    try {
      const k = ult8(it.telefone);
      const leads = porTel.get(k) || [];
      const etq = (it.etiquetas || []).filter(Boolean);
      const projetoAgora = etq.filter((n) => !ehSistema(n));
      if (leads.length) {
        for (const lead of leads) {
          const upd: Record<string, any> = {};
          const notas: string[] = [];
          if (it.mudouNome && it.nome && !pareceTelefone(it.nome) && semAcento(it.nome) !== semAcento(lead.nome || "")) {
            upd.nome = it.nome;
            notas.push(`Nome: ${lead.nome || "—"} → ${it.nome}`);
          }
          if (it.mudouEtiqueta) {
            let tags = [...(lead.tags || [])];
            const j = julgar(lead, etq);
            // a etapa só muda se a etiqueta de ETAPA mudou agora (20→50, Lead…). Assim um lead na esteira (P1–P10)
            // ou na Lista fria com 20% não "volta" para 20% só porque ganhou uma etiqueta de projeto.
            const mudouEtapa = it.antes === null || etapaDe(it.antes) !== etapaDe(etq);
            // lead que já avançou no Negócios (Diagnóstico, Visita, Proposta…) não volta para 20/50/70 por causa da etiqueta
            const etiquetaDeFunil = /^(20|50|70|75)%$/.test(String(j.correcao?.status || ""));
            const avancadoNoNegocio = etiquetaDeFunil && (!ETAPAS_DE_ENTRADA.test(semAcento(lead.status || "")) || etiquetaDaEtapa(lead.status || "") === j.correcao?.status);
            if (mudouEtapa && j.correcao?.status && j.correcao.status !== lead.status && !avancadoNoNegocio) {
              upd.status = j.correcao.status;
              notas.push(`Etapa: ${lead.status || "Nenhuma"} → ${j.correcao.status}`);
            }
            const por = [...(j.correcao?.addTags || []), ...projetoAgora];
            for (const t of por) if (!tags.some((x) => semAcento(x) === semAcento(t))) { tags.push(t); notas.push(`+ tag ${t}`); }
            // tirou etiqueta de projeto no WhatsApp → sai a tag
            const tiradas = tags.filter((t) => etiquetasProjeto.has(semAcento(t)) && !projetoAgora.some((p) => semAcento(p) === semAcento(t)));
            // tirou a Nutrição → sai a tag nutrição
            const tinhaNutri = (it.antes || []).some((n) => chaveDaEtiqueta(n) === "nutricao");
            const temNutri = etq.some((n) => chaveDaEtiqueta(n) === "nutricao");
            if (tinhaNutri && !temNutri) tiradas.push(...tags.filter((t) => semAcento(t) === "nutricao"));
            if (tiradas.length) {
              tags = tags.filter((t) => !tiradas.includes(t));
              notas.push(`− tag ${tiradas.join(", ")}`);
            }
            if (JSON.stringify(tags) !== JSON.stringify(lead.tags || [])) upd.tags = tags;
            // tirou a etiqueta do projeto no WhatsApp → sai da esteira daquele projeto
            const projetoAntes = (it.antes || []).filter((n) => !ehSistema(n));
            const projetoTirado = projetoAntes.filter((n) => !projetoAgora.some((p) => semAcento(p) === semAcento(n)));
            const estLead = (lead as any).esteira_id as string | null;
            if (estLead && projetoTirado.length) {
              const daqui = projetoTirado.flatMap(esteirasDaEtiqueta).find((x) => x.id === estLead);
              // não tira se o lead ainda tem outra etiqueta que também é dessa esteira
              const aindaTem = daqui && projetoAgora.some((n) => esteirasDaEtiqueta(n).some((x) => x.id === daqui.id));
              if (daqui && !aindaTem) {
                Object.assign(upd, { esteira_id: null, esteira_passo: 0, esteira_proximo: null });
                notas.push(`Saiu da esteira ${daqui.nome} (tirou a etiqueta ${projetoTirado.join(", ")})`);
              }
            }
            if (!etq.length && (it.antes?.length ?? 0) > 0) res.semEtiqueta.push({ id: lead.id, nome: lead.nome || telBonito(it.telefone) });
          }
          if (!Object.keys(upd).length) continue;
          const { error: e } = await supabase.from("leads").update(upd).eq("id", lead.id);
          if (e) throw e;
          await supabase.from("lead_timeline").insert({
            lead_id: lead.id,
            type: "note",
            title: "Atualizado pelo WhatsApp",
            description: [`Etiquetas no WhatsApp: ${etq.length ? etq.join(", ") : "nenhuma"}`, ...notas].join("\n"),
            author: "WhatsApp",
          } as any);
          res.atualizados.push({ id: lead.id, nome: upd.nome || lead.nome || "", o: notas.join(" · ") });
        }
      } else if (it.mudouEtiqueta && etq.length) {
        const chaves = etq.map(chaveDaEtiqueta);
        const relevante = projetoAgora.length > 0 || chaves.some((c) => c && c !== "bitrix");
        if (!relevante) continue;
        const j = julgar({ id: "", nome: it.nome, telefone: it.telefone, status: null, tags: [], created_at: new Date().toISOString() }, etq);
        const nome = it.nome && !pareceTelefone(it.nome) ? it.nome : telBonito(it.telefone);
        const tags = Array.from(new Set([...(j.correcao?.addTags || []), ...projetoAgora]));
        const { data: novo, error: e } = await supabase
          .from("leads")
          .insert({ user_id: userId, nome, telefone: telBonito(it.telefone), origem: "whatsapp", status: j.correcao?.status || "Nenhuma", tags } as any)
          .select("id")
          .single();
        if (e) throw e;
        await supabase.from("lead_timeline").insert({
          lead_id: (novo as any).id,
          type: "note",
          title: "Cadastrado pelo WhatsApp",
          description: `Recebeu etiqueta no WhatsApp: ${etq.join(", ")}`,
          author: "WhatsApp",
        } as any);
        res.cadastrados.push({ id: (novo as any).id, nome });
        porTel.set(k, [{ id: (novo as any).id, nome, telefone: it.telefone, status: j.correcao?.status || "Nenhuma", tags, created_at: new Date().toISOString() }]);
      }
    } catch (e: any) {
      res.erros.push(`${it.nome || it.telefone}: ${e?.message || e}`);
    }
  }
  return res;
}
