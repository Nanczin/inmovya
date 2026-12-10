// Lista fria: o lead terminou a esteira sem responder e o Estevão decide em que etiqueta ele fica.
// Muda a etapa/tags no Inmovya e, se o Inmovya Scale estiver no computador, a etiqueta no WhatsApp.
import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { checarExtensao, extensaoAtualizada } from "@/lib/esteiras";
import { FotoLead } from "@/components/FotoLead";

type LeadMini = { id: string; nome: string; telefone?: string | null; tags?: string[] | null };

const ETIQUETAS_DE_ETAPA = ["20%", "50%", "70%", "Fechado", "Lead", "Nutrição"];
const OPCOES: { etiqueta: string; titulo: string; desc: string; status: string; tirarTags: string[]; porTags: string[] }[] = [
  { etiqueta: "20%", titulo: "20%", desc: "Volta para o 1º contato", status: "20%", tirarTags: ["disparo", "nutrição", "nutricao"], porTags: [] },
  { etiqueta: "50%", titulo: "50%", desc: "Já recebeu material / qualificado", status: "50%", tirarTags: ["disparo", "nutrição", "nutricao"], porTags: [] },
  { etiqueta: "70%", titulo: "70%", desc: "Em negociação", status: "70%", tirarTags: ["disparo", "nutrição", "nutricao"], porTags: [] },
  { etiqueta: "Nutrição", titulo: "Nutrição", desc: "Fica para conteúdo de longo prazo", status: "Nenhuma", tirarTags: [], porTags: ["nutrição"] },
  { etiqueta: "Lead", titulo: "Lead (disparo)", desc: "Sai do funil e entra nos disparos", status: "Nenhuma", tirarTags: [], porTags: ["disparo"] },
  { etiqueta: "", titulo: "Perdido", desc: "Tira as etiquetas de etapa", status: "Perdido", tirarTags: [], porTags: [] },
];

const pedirScale = (args: any) =>
  new Promise<any | null>((resolve) => {
    const token = crypto.randomUUID();
    const fim = window.setTimeout(() => {
      window.removeEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
      resolve(null);
    }, 20000);
    const ouvir = (ev: CustomEvent) => {
      if (ev.detail?.token !== token) return;
      window.clearTimeout(fim);
      window.removeEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
      resolve(ev.detail?.ok ? (ev.detail.conversas || [])[0] ?? null : null);
    };
    window.addEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
    window.dispatchEvent(new CustomEvent("INMOVYA_LER_CONVERSAS", { detail: { token, args } }));
  });

export function DefinirEtiquetaDialog({ lead, onOpenChange, aoConcluir }: { lead: LeadMini | null; onOpenChange: (v: boolean) => void; aoConcluir?: () => void }) {
  const [salvando, setSalvando] = useState<string | null>(null);

  const escolher = async (op: (typeof OPCOES)[number]) => {
    if (!lead) return;
    setSalvando(op.titulo);
    try {
      const norm = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
      const tirar = new Set(op.tirarTags.map(norm));
      const atuais = (lead.tags || []).filter((t) => !tirar.has(norm(t)));
      const tags = Array.from(new Set([...atuais, ...op.porTags.filter((t) => !atuais.some((a) => norm(a) === norm(t)))]));
      const { error } = await supabase.from("leads").update({ status: op.status, tags }).eq("id", lead.id);
      if (error) throw error;
      await supabase.from("lead_timeline").insert({ lead_id: lead.id, type: "note", title: `Lista fria → ${op.titulo}`, description: "Etiqueta definida pelo Estevão no Negócios.", author: "Inmovya" } as any);

      // WhatsApp: deixa só a etiqueta escolhida entre as de etapa (20/50/70/Fechado/Lead/Nutrição)
      let extra = "";
      if (lead.telefone && (await checarExtensao(1500)) && extensaoAtualizada("1.43.0")) {
        const adicionar = op.etiqueta ? [op.etiqueta] : [];
        const remover = ETIQUETAS_DE_ETAPA.filter((x) => x !== op.etiqueta);
        const r = await pedirScale({ modo: "etiquetar", telefone: lead.telefone, adicionar, remover });
        extra = r?.ok ? (op.etiqueta ? ` e etiqueta ${op.etiqueta} no WhatsApp` : " e tirei as etiquetas de etapa do WhatsApp") : " (a etiqueta do WhatsApp não mudou: mude manualmente)";
      } else extra = " (no WhatsApp, mude a etiqueta manualmente)";
      toast.success(`${lead.nome}: ${op.titulo}${extra}`);
      aoConcluir?.();
      onOpenChange(false);
    } catch (e: any) {
      toast.error("Não consegui definir", { description: e?.message });
    } finally {
      setSalvando(null);
    }
  };

  return (
    <Dialog open={!!lead} onOpenChange={(v) => !salvando && onOpenChange(v)}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <div className="flex items-center gap-3">
            {lead && <FotoLead leadId={lead.id} nome={lead.nome} tamanho={40} />}
            <div className="min-w-0">
              <DialogTitle className="truncate">{lead?.nome}</DialogTitle>
              <DialogDescription>Terminou a esteira sem responder. Em que etiqueta ele fica?</DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <div className="grid gap-2">
          {OPCOES.map((op) => (
            <Button key={op.titulo} variant="outline" className="h-auto justify-start py-2.5 text-left" disabled={!!salvando} onClick={() => escolher(op)}>
              {salvando === op.titulo ? <Loader2 className="w-4 h-4 mr-2 animate-spin shrink-0" /> : null}
              <span className="min-w-0">
                <span className="block font-semibold">{op.titulo}</span>
                <span className="block text-xs text-muted-foreground font-normal">{op.desc}</span>
              </span>
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
