// Fim da esteira (Lista fria): o Estevão decide o que fazer com o lead — 1 ou vários de uma vez.
// Regra: ao decidir, o lead fica SÓ com a etiqueta escolhida — todas as outras saem no WhatsApp
// e as tags que são etiquetas do WhatsApp (projeto, disparo, nutrição…) saem no Inmovya.
//  • Etiqueta de etapa (20/50/70/Nutrição/Lead/Perdido): muda a etapa no Inmovya e a etiqueta no WhatsApp.
//  • Outra etiqueta do WhatsApp (ex.: de projeto): só ela no WhatsApp, vira a tag no Inmovya e sai da Lista fria.
//  • Excluir: apaga do Inmovya e tira todas as etiquetas do WhatsApp (a conversa fica).
import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, Tag, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { checarExtensao, extensaoAtualizada } from "@/lib/esteiras";
import { FotoLead } from "@/components/FotoLead";
import { etiquetasLidasPeloPC, pcLigado, pedirEtiquetasPeloPC } from "@/lib/etiquetasOpenWA";

export type LeadMini = { id: string; nome: string; telefone?: string | null; tags?: string[] | null; naEsteira?: boolean };
// decidir antes do fim tira o lead da esteira na hora (não recebe mais nada dela)
const SAIR_DA_ESTEIRA = { esteira_id: null, esteira_passo: 0, esteira_proximo: null };

const ETIQUETAS_DE_ETAPA = ["20%", "50%", "70%", "Fechado", "Lead", "Nutrição"];
type Opcao = { etiqueta: string; titulo: string; desc: string; status: string; tirarTags: string[]; porTags: string[] };
const OPCOES: Opcao[] = [
  { etiqueta: "20%", titulo: "20%", desc: "Volta para o 1º contato", status: "20%", tirarTags: ["disparo", "nutrição", "nutricao"], porTags: [] },
  { etiqueta: "50%", titulo: "50%", desc: "Já recebeu material / qualificado", status: "50%", tirarTags: ["disparo", "nutrição", "nutricao"], porTags: [] },
  { etiqueta: "70%", titulo: "70%", desc: "Em negociação", status: "70%", tirarTags: ["disparo", "nutrição", "nutricao"], porTags: [] },
  { etiqueta: "Nutrição", titulo: "Nutrição", desc: "Conteúdo de longo prazo", status: "Nenhuma", tirarTags: [], porTags: ["nutrição"] },
  { etiqueta: "Lead", titulo: "Lead (disparo)", desc: "Sai do funil e entra nos disparos", status: "Nenhuma", tirarTags: [], porTags: ["disparo"] },
  { etiqueta: "", titulo: "Perdido", desc: "Fica no Inmovya, sem etiqueta de etapa", status: "Perdido", tirarTags: [], porTags: [] },
];

const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

const pedirScale = (args: any, ms = 20000) =>
  new Promise<any | null>((resolve) => {
    const token = crypto.randomUUID();
    const fim = window.setTimeout(() => {
      window.removeEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
      resolve(null);
    }, ms);
    const ouvir = (ev: CustomEvent) => {
      if (ev.detail?.token !== token) return;
      window.clearTimeout(fim);
      window.removeEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
      resolve(ev.detail?.ok ? (ev.detail.conversas || [])[0] ?? null : null);
    };
    window.addEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
    window.dispatchEvent(new CustomEvent("INMOVYA_LER_CONVERSAS", { detail: { token, args } }));
  });

async function apagarDoInmovya(id: string) {
  await supabase.from("lead_timeline").delete().eq("lead_id", id);
  const { error } = await supabase.from("leads").delete().eq("id", id);
  if (error) throw error;
}

export function DefinirEtiquetaDialog({
  lead,
  leads,
  onOpenChange,
  aoConcluir,
  direcionar,
}: {
  direcionar?: boolean; // aberto fora do fim da esteira (ex.: Leads analisados)
  lead?: LeadMini | null;
  leads?: LeadMini[] | null;
  onOpenChange: (v: boolean) => void;
  aoConcluir?: () => void;
}) {
  const alvo: LeadMini[] = leads?.length ? leads : lead ? [lead] : [];
  const aberto = alvo.length > 0;
  const varios = alvo.length > 1;
  const [salvando, setSalvando] = useState<string | null>(null);
  const [progresso, setProgresso] = useState("");
  const [confirmarExcluir, setConfirmarExcluir] = useState(false);
  const [outras, setOutras] = useState<string[] | null>(null); // etiquetas do WhatsApp fora das de etapa
  const [todasWA, setTodasWA] = useState<string[] | null>(null); // todas as etiquetas do WhatsApp (para tirar as outras)
  const [busca, setBusca] = useState("");

  useEffect(() => {
    if (!aberto) {
      setConfirmarExcluir(false);
      setBusca("");
      return;
    }
    let vivo = true;
    (async () => {
      const nomes = (await checarExtensao(1500)) && extensaoAtualizada("1.43.0")
        ? await pedirScale({ modo: "nomes_etiquetas" }, 8000)
        : (await etiquetasLidasPeloPC()).nomes; // sem o Inmovya Scale (ex.: celular): as que o PC leu do WhatsApp
      const etapa = new Set(ETIQUETAS_DE_ETAPA.map(norm));
      if (vivo && Array.isArray(nomes)) setTodasWA(Array.from(new Set(nomes.map(String))));
      if (vivo) setOutras(Array.isArray(nomes) ? Array.from(new Set(nomes.map(String))).filter((n) => !etapa.has(norm(n))).sort((a, b) => a.localeCompare(b, "pt-BR")) : []);
    })();
    return () => {
      vivo = false;
    };
  }, [aberto]);

  const comExtensao = async () => (await checarExtensao(1500)) && extensaoAtualizada("1.43.0");

  // todas as etiquetas do WhatsApp (lê agora se ainda não leu); sem o WhatsApp, só as de etapa
  const etiquetasDoWhatsApp = async (): Promise<string[]> => {
    if (todasWA?.length) return todasWA;
    const nomes = (await comExtensao()) ? await pedirScale({ modo: "nomes_etiquetas" }, 8000) : (await etiquetasLidasPeloPC()).nomes;
    const lista = Array.isArray(nomes) ? Array.from(new Set(nomes.map(String))) : [];
    if (lista.length) setTodasWA(lista);
    return Array.from(new Set([...lista, ...ETIQUETAS_DE_ETAPA]));
  };
  // tags do Inmovya que NÃO são etiquetas do WhatsApp (ex.: "roleta") ficam; as que são etiquetas saem
  const tagsQueFicam = (tags: string[] | null | undefined, todas: string[]) => {
    const sao = new Set([...todas, ...ETIQUETAS_DE_ETAPA, "disparo", "nutrição", "nutricao"].map(norm));
    return (tags || []).filter((t) => !sao.has(norm(t)));
  };
  // no WhatsApp: tira todas as etiquetas menos a escolhida
  const soEssaNoWhatsApp = async (telefone: string, escolhida: string, todas: string[], temScale: boolean): Promise<boolean | "fila"> => {
    const adicionar = escolhida ? [escolhida] : [];
    const remover = todas.filter((x) => norm(x) !== norm(escolhida));
    if (temScale) return !!(await pedirScale({ modo: "etiquetar", telefone, adicionar, remover }))?.ok;
    // sem o Inmovya Scale (ex.: pelo celular): o OpenWA do PC aplica; com o PC desligado, fica guardado até ele ligar
    await pedirEtiquetasPeloPC(telefone, adicionar, remover, true);
    return "fila";
  };

  // aplica em cada lead, um por vez; devolve quantos deram certo e quantos ficaram sem a etiqueta no WhatsApp
  const emCada = async (rotulo: string, fazer: (l: LeadMini, temScale: boolean) => Promise<boolean | "semWA" | "fila">) => {
    setSalvando(rotulo);
    const temScale = await comExtensao();
    let ok = 0, semWA = 0, fila = 0;
    const falhas: string[] = [];
    for (let i = 0; i < alvo.length; i++) {
      const l = alvo[i];
      if (varios) setProgresso(`${i + 1} de ${alvo.length}: ${l.nome}`);
      try {
        const r = await fazer(l, temScale);
        ok++;
        if (r === "semWA") semWA++;
        if (r === "fila") fila++;
      } catch (e: any) {
        falhas.push(`${l.nome} (${e?.message || "erro"})`);
      }
    }
    setSalvando(null);
    setProgresso("");
    return { ok, semWA, falhas, temScale, fila };
  };

  const avisar = async (acao: string, r: { ok: number; semWA: number; falhas: string[]; temScale: boolean; fila: number }) => {
    const quem = varios ? `${r.ok} lead(s)` : alvo[0]?.nome;
    const ligado = r.fila ? pcLigado((await etiquetasLidasPeloPC()).lidasEm) : true;
    const wa = r.fila
      ? ligado ? " · no WhatsApp, o seu PC aplica em até 3 minutos" : " · o PC está desligado: o comando ficou guardado e vai para o WhatsApp quando ele ligar"
      : r.semWA ? ` (${r.semWA} sem mudança no WhatsApp: confira manualmente)` : "";
    if (r.ok) toast.success(`${quem}: ${acao}${wa}`);
    if (r.falhas.length) toast.error("Alguns não deram certo", { description: r.falhas.slice(0, 5).join(" · ") });
    if (r.ok) {
      aoConcluir?.();
      if (!r.falhas.length) onOpenChange(false);
    }
  };

  const escolherEtapa = async (op: Opcao) => {
    const todas = await etiquetasDoWhatsApp();
    const r = await emCada(op.titulo, async (l, temScale) => {
      const tags = Array.from(new Set([...tagsQueFicam(l.tags, todas), ...op.porTags]));
      const { error } = await supabase.from("leads").update({ ...SAIR_DA_ESTEIRA, status: op.status, tags } as any).eq("id", l.id);
      if (error) throw error;
      await supabase.from("lead_timeline").insert({ lead_id: l.id, type: "note", title: `Fim da esteira → ${op.titulo}`, description: "Decisão do corretor ao terminar a esteira.", author: "Inmovya" } as any);
      if (!l.telefone) return "semWA";
      const w = await soEssaNoWhatsApp(l.telefone, op.etiqueta, todas, temScale);
      return w === true ? true : w === "fila" ? "fila" : "semWA";
    });
    avisar(op.etiqueta ? `etiqueta ${op.titulo}` : "Perdido", r);
  };

  const escolherOutra = async (nome: string) => {
    const todas = await etiquetasDoWhatsApp();
    const r = await emCada(nome, async (l, temScale) => {
      const tags = Array.from(new Set([...tagsQueFicam(l.tags, todas), nome]));
      // sai da Lista fria: fica sem etapa, só com a etiqueta escolhida (que vira tag)
      const { error } = await supabase.from("leads").update({ ...SAIR_DA_ESTEIRA, status: "Nenhuma", tags } as any).eq("id", l.id);
      if (error) throw error;
      await supabase.from("lead_timeline").insert({ lead_id: l.id, type: "note", title: `Fim da esteira → etiqueta ${nome}`, description: "Decisão do corretor ao terminar a esteira.", author: "Inmovya" } as any);
      if (!l.telefone) return "semWA";
      const w = await soEssaNoWhatsApp(l.telefone, nome, todas, temScale);
      return w === true ? true : w === "fila" ? "fila" : "semWA";
    });
    avisar(`etiqueta ${nome}`, r);
  };

  const excluir = async () => {
    const todas = await etiquetasDoWhatsApp();
    const r = await emCada("excluir", async (l, temScale) => {
      let w: boolean | "fila" = false;
      if (l.telefone) w = await soEssaNoWhatsApp(l.telefone, "", todas, temScale);
      await apagarDoInmovya(l.id);
      return w === true ? true : w === "fila" ? "fila" : "semWA";
    });
    avisar("excluído do Inmovya", r);
  };

  const outrasFiltradas = (outras || []).filter((n) => !busca.trim() || norm(n).includes(norm(busca)));

  return (
    <Dialog open={aberto} onOpenChange={(v) => !salvando && onOpenChange(v)}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-3">
            {!varios && alvo[0] && <FotoLead leadId={alvo[0].id} nome={alvo[0].nome} tamanho={40} />}
            <div className="min-w-0">
              <DialogTitle className="truncate">{varios ? `${alvo.length} leads` : alvo[0]?.nome}</DialogTitle>
              <DialogDescription>
                {direcionar ? (alvo.some((l) => l.naEsteira) ? "Está numa esteira (sai dela ao decidir)." : "Escolha para onde ele vai.") : alvo.some((l) => l.naEsteira) ? "Está no fim da esteira (sai dela ao decidir)." : "Terminou a esteira."} O que fazer com {varios ? "eles" : "ele"}? Fica só a etiqueta que você escolher: as outras saem do WhatsApp e do Inmovya.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {progresso && (
          <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-xs">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> {progresso}
          </div>
        )}

        <section className="space-y-2">
          <h4 className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Etiqueta de etapa</h4>
          <div className="grid grid-cols-2 gap-2">
            {OPCOES.map((op) => (
              <Button key={op.titulo} variant="outline" className="h-auto justify-start py-2 text-left" disabled={!!salvando} onClick={() => escolherEtapa(op)}>
                {salvando === op.titulo ? <Loader2 className="w-4 h-4 mr-2 animate-spin shrink-0" /> : null}
                <span className="min-w-0">
                  <span className="block font-semibold">{op.titulo}</span>
                  <span className="block text-[11px] text-muted-foreground font-normal leading-snug whitespace-normal">{op.desc}</span>
                </span>
              </Button>
            ))}
          </div>
        </section>

        <section className="space-y-2">
          <h4 className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Outra etiqueta do WhatsApp</h4>
          {outras === null ? (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Lendo as etiquetas do WhatsApp…
            </p>
          ) : outras.length === 0 ? (
            <p className="text-xs text-muted-foreground">Abra o WhatsApp Web com o Inmovya Scale para ver as outras etiquetas (de projeto etc.).</p>
          ) : (
            <>
              {outras.length > 8 && <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar etiqueta…" className="h-8 text-sm" />}
              <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                {outrasFiltradas.map((n) => (
                  <Button key={n} size="sm" variant="secondary" className="h-8 rounded-full gap-1" disabled={!!salvando} onClick={() => escolherOutra(n)}>
                    {salvando === n ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Tag className="w-3.5 h-3.5" />} {n}
                  </Button>
                ))}
                {!outrasFiltradas.length && <span className="text-xs text-muted-foreground">Nenhuma etiqueta com esse nome.</span>}
              </div>
              <p className="text-[11px] text-muted-foreground">Fica só essa etiqueta no WhatsApp (as outras saem), vira a tag no Inmovya e o lead sai da Lista fria.</p>
            </>
          )}
        </section>

        <section className="space-y-2 border-t pt-3">
          {!confirmarExcluir ? (
            <Button variant="ghost" className="w-full justify-start gap-2 text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950" disabled={!!salvando} onClick={() => setConfirmarExcluir(true)}>
              <Trash2 className="w-4 h-4" /> Excluir {varios ? `os ${alvo.length} leads` : "o lead"}
            </Button>
          ) : (
            <div className="rounded-lg border border-red-300 bg-red-50 p-3 space-y-2 dark:bg-red-950/40 dark:border-red-800">
              <p className="text-sm">
                Apaga {varios ? `os ${alvo.length} leads` : <b>{alvo[0]?.nome}</b>} do Inmovya (com o histórico) e tira todas as etiquetas dele no WhatsApp. A conversa no WhatsApp fica. <b>Não dá para desfazer.</b>
              </p>
              <div className="flex gap-2">
                <Button size="sm" className="bg-red-600 hover:bg-red-700 text-white gap-1" disabled={!!salvando} onClick={excluir}>
                  {salvando === "excluir" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />} Sim, excluir
                </Button>
                <Button size="sm" variant="ghost" disabled={!!salvando} onClick={() => setConfirmarExcluir(false)}>
                  Cancelar
                </Button>
              </div>
            </div>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}
