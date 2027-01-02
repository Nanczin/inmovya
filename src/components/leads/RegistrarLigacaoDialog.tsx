// Registrar uma ligação feita por telefone (celular ou WhatsApp): o que conversaram vira parte da leitura da Inmovya IA.
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { Loader2, Phone } from "lucide-react";

const db = supabase as any;
const RESULTADOS = ["Atendeu e conversamos", "Não atendeu", "Pediu para ligar depois", "Caixa postal"];

export async function registrarLigacao(leadId: string, resultado: string, notas: string) {
  const { error } = await db.from("lead_timeline").insert({
    lead_id: leadId,
    type: "call",
    title: `📞 Ligação: ${resultado}`,
    description: notas.trim() || null,
    author: "Você",
  });
  if (error) throw error;
  // a leitura do lead refaz na próxima análise (a ligação conta como novidade)
  await db.from("lead_ia").update({ ultima_msg: null }).eq("lead_id", leadId);
}

export function RegistrarLigacaoDialog({ lead, onFechar }: { lead: { id: string; nome?: string | null } | null; onFechar: () => void }) {
  const [resultado, setResultado] = useState(RESULTADOS[0]);
  const [notas, setNotas] = useState("");
  const [salvando, setSalvando] = useState(false);
  const salvar = async () => {
    if (!lead) return;
    if (resultado === RESULTADOS[0] && !notas.trim()) return toast.error("Escreva o que vocês conversaram (é isso que a IA vai ler).");
    setSalvando(true);
    try {
      await registrarLigacao(lead.id, resultado, notas);
      toast.success("Ligação registrada. A Inmovya IA vai considerar na próxima leitura.");
      setNotas("");
      onFechar();
    } catch (e: any) {
      toast.error("Não consegui registrar: " + (e?.message || ""));
    } finally {
      setSalvando(false);
    }
  };
  return (
    <Dialog open={!!lead} onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Phone className="w-4 h-4" /> Registrar ligação</DialogTitle>
          <DialogDescription>{lead?.nome || "Lead"} — o que foi tratado por telefone entra na leitura da Inmovya IA e no histórico.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm min-w-0">
          <div className="flex flex-wrap gap-1.5">
            {RESULTADOS.map((r) => (
              <button key={r} type="button" onClick={() => setResultado(r)} className={`rounded-full border px-2.5 py-1 text-xs ${resultado === r ? "bg-[#013459] text-white border-[#013459]" : "hover:bg-muted"}`}>
                {r}
              </button>
            ))}
          </div>
          <Textarea value={notas} onChange={(e) => setNotas(e.target.value.slice(0, 3000))} rows={5} className="w-full" placeholder="Ex.: quer visitar o decorado sábado às 10h; entrada de 100 mil; vai falar com a esposa sobre o 2 dorms." />
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={onFechar}>Cancelar</Button>
            <Button onClick={salvar} disabled={salvando} className="gap-1.5">{salvando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Phone className="w-4 h-4" />} Registrar</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
