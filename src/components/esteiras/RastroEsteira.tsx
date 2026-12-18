// Rastro da esteira: quando o lead saiu (respondeu, foi tirado, terminou), mostra em que esteira e em que dia parou,
// e um botão para devolvê-lo ao mesmo ponto se ele parar de responder.
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Loader2, RotateCcw, Footprints } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

type Info = { nome: string; passos: string[] };
let cache: Promise<Record<string, Info>> | null = null;
const esteirasComPassos = () => {
  if (!cache)
    cache = (async () => {
      const [{ data: es }, { data: ps }] = await Promise.all([
        supabase.from("esteiras").select("id, nome"),
        supabase.from("esteira_passos").select("esteira_id, titulo, ordem, created_at").order("ordem").order("created_at"),
      ]);
      const m: Record<string, Info> = {};
      for (const e of (es as any[]) || []) m[e.id] = { nome: e.nome, passos: [] };
      for (const p of (ps as any[]) || []) m[p.esteira_id]?.passos.push(p.titulo || "");
      return m;
    })();
  return cache;
};

const ESTAGIOS_SEM_ETAPA = new Set(["respondeu", "nenhuma", "lista fria", "interessado", "novo", ""]);

export function RastroEsteira({ lead, compacto = false }: { lead: any; compacto?: boolean }) {
  const [info, setInfo] = useState<Record<string, Info> | null>(null);
  const [voltando, setVoltando] = useState(false);
  const parouId = lead?.esteira_parou_id as string | null;
  useEffect(() => {
    if (parouId) esteirasComPassos().then(setInfo);
  }, [parouId]);
  if (!lead || !parouId || lead.esteira_id) return null;
  const e = info?.[parouId];
  if (!e) return null;
  const total = e.passos.length;
  const passo = Math.max(0, Number(lead.esteira_parou_passo || 0)); // próximo a enviar (0 = nenhum enviado)
  const terminou = passo >= total;
  const recebeu = Math.min(passo, total);
  const ultimoTitulo = recebeu > 0 ? e.passos[recebeu - 1] : "";
  const proxTitulo = terminou ? e.passos[0] : e.passos[passo];
  const quando = lead.esteira_parou_em ? new Date(lead.esteira_parou_em).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) : "";

  const voltar = async (desde: number) => {
    setVoltando(true);
    const st = String(lead.status || "").trim().toLowerCase();
    const upd: Record<string, any> = { esteira_id: parouId, esteira_passo: desde, esteira_proximo: new Date().toISOString() };
    // sem etapa de funil: a coluna volta a ser a do passo (o banco põe P#); 20/50/70 continuam como estão
    if (ESTAGIOS_SEM_ETAPA.has(st)) upd.status = null;
    const { error } = await supabase.from("leads").update(upd).eq("id", lead.id);
    if (!error)
      await supabase.from("lead_timeline").insert({
        lead_id: lead.id,
        type: "note",
        title: `Voltou para a esteira ${e.nome}`,
        description: `Recomeça no passo ${desde + 1} de ${total}${e.passos[desde] ? ` (${e.passos[desde]})` : ""}, a partir de hoje.`,
        author: "Inmovya",
      } as any);
    setVoltando(false);
    if (error) return toast.error("Não consegui devolver para a esteira", { description: error.message });
    toast.success(`${lead.nome} voltou para ${e.nome}`, { description: `Passo ${desde + 1} de ${total} · sai na próxima rodada da esteira.` });
    window.dispatchEvent(new Event("refreshLeads"));
  };

  return (
    <div className={`rounded-lg border border-violet-400/40 bg-violet-500/5 ${compacto ? "p-2 text-xs" : "p-3 text-sm"} space-y-2`}>
      <div className="flex items-start gap-2">
        <Footprints className="w-4 h-4 text-violet-600 shrink-0 mt-0.5" />
        <div className="min-w-0">
          <div className="font-semibold">
            Parou na esteira {e.nome}
            {quando && <span className="font-normal text-muted-foreground"> · {quando}</span>}
          </div>
          <div className="text-xs text-muted-foreground">
            {terminou
              ? `Recebeu os ${total} passos (até "${ultimoTitulo}").`
              : recebeu > 0
                ? `Recebeu até o passo ${recebeu} de ${total} ("${ultimoTitulo}"). O próximo seria o ${passo + 1}: "${proxTitulo}".`
                : `Saiu antes do 1º envio. O próximo seria o passo 1: "${proxTitulo}".`}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {!terminou && (
          <Button size="sm" variant="outline" className="h-8 rounded-full gap-1.5" disabled={voltando} onClick={() => voltar(passo)}>
            {voltando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />} Voltar no passo {passo + 1}
          </Button>
        )}
        <Button size="sm" variant="ghost" className="h-8 rounded-full" disabled={voltando} onClick={() => voltar(0)}>
          Recomeçar do passo 1
        </Button>
      </div>
    </div>
  );
}
