// "Analisar leads": o Estevão escolhe 1 ou mais leads (e, se quiser, escreve o que quer saber) e o
// time de agentes faz a análise a fundo de cada um, a partir da conversa do WhatsApp. O resultado
// aparece n'O Plano para aprovar, como os outros planos. Nada é enviado sem aprovação.
import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Search, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { FotoLead } from "@/components/FotoLead";
import { gerarAnaliseDeLeads, MAX_LEADS_ANALISE, prepararWhatsApp } from "@/lib/oPlano";

type LeadMini = { id: string; nome: string; telefone: string | null; status: string | null };

export function AnalisarLeadsDialog({ open, onOpenChange, leadIds }: { open: boolean; onOpenChange: (v: boolean) => void; leadIds?: string[] }) {
  const [escolhidos, setEscolhidos] = useState<LeadMini[]>([]);
  const [busca, setBusca] = useState("");
  const [achados, setAchados] = useState<LeadMini[]>([]);
  const [pergunta, setPergunta] = useState("");
  const [gerando, setGerando] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setBusca("");
    setAchados([]);
    setPergunta("");
    setGerando(null);
    (async () => {
      if (leadIds?.length) {
        const { data } = await supabase.from("leads").select("id, nome, telefone, status").in("id", leadIds.slice(0, MAX_LEADS_ANALISE));
        setEscolhidos((data as LeadMini[]) || []);
      } else setEscolhidos([]);
    })();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const q = busca.trim().replace(/[,()%*\\]/g, " ").trim();
    if (q.length < 2) return setAchados([]);
    const t = window.setTimeout(async () => {
      const so = q.replace(/\D/g, "");
      const filtro = so.length >= 4 ? `nome.ilike.%${q}%,telefone.ilike.%${so.slice(-8)}%` : `nome.ilike.%${q}%`;
      const { data } = await supabase.from("leads").select("id, nome, telefone, status").or(filtro).order("updated_at", { ascending: false }).limit(15);
      setAchados((data as LeadMini[]) || []);
    }, 250);
    return () => window.clearTimeout(t);
  }, [busca]);

  const alternar = (l: LeadMini) =>
    setEscolhidos((s) => {
      if (s.some((x) => x.id === l.id)) return s.filter((x) => x.id !== l.id);
      if (s.length >= MAX_LEADS_ANALISE) {
        toast.info(`No máximo ${MAX_LEADS_ANALISE} leads por análise`);
        return s;
      }
      return [...s, l];
    });

  const analisar = async () => {
    if (!escolhidos.length) return;
    setGerando("Carregando conversas do WhatsApp…");
    try {
      const pronto = await prepararWhatsApp((txt) => txt && setGerando(txt));
      if (pronto === "cancelar") return;
      await gerarAnaliseDeLeads(
        escolhidos.map((l) => l.id),
        pergunta,
        (lidos, total) => setGerando(lidos < total ? `Lendo a conversa ${lidos + 1} de ${total}…` : "Criando o pedido…"),
        { semWhatsApp: pronto === "sem_whatsapp" }
      );
      toast.success("Pedido de análise criado", { description: "A análise aparece n'O Plano quando o Claude terminar." });
      onOpenChange(false);
    } catch (e: any) {
      toast.error("Não consegui criar a análise", { description: e?.message });
    } finally {
      setGerando(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !gerando && onOpenChange(v)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Analisar leads</DialogTitle>
          <DialogDescription>Escolha os leads e, se quiser, diga o que quer saber. O time lê a conversa do WhatsApp de cada um e devolve a análise n'O Plano.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {escolhidos.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {escolhidos.map((l) => (
                <span key={l.id} className="inline-flex items-center gap-1.5 rounded-full bg-muted pl-1 pr-1 py-0.5 text-sm max-w-full">
                  <FotoLead leadId={l.id} nome={l.nome} tamanho={22} />
                  <span className="truncate">{l.nome}</span>
                  <button className="rounded-full p-0.5 hover:bg-background" onClick={() => alternar(l)} aria-label={`Tirar ${l.nome}`}>
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar lead por nome ou telefone" className="pl-9" aria-label="Buscar lead" />
          </div>
          {achados.length > 0 && (
            <ul className="max-h-52 overflow-y-auto rounded-lg border divide-y">
              {achados.map((l) => {
                const marcado = escolhidos.some((x) => x.id === l.id);
                return (
                  <li key={l.id}>
                    <button className={`w-full flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/60 ${marcado ? "bg-primary/10" : ""}`} onClick={() => alternar(l)}>
                      <FotoLead leadId={l.id} nome={l.nome} tamanho={28} />
                      <span className="flex-1 min-w-0">
                        <span className="block font-medium truncate">{l.nome}</span>
                        <span className="block text-xs text-muted-foreground truncate">
                          {l.telefone || "sem telefone"}
                          {l.status ? ` · ${l.status}` : ""}
                        </span>
                      </span>
                      <span className={`text-xs font-semibold ${marcado ? "text-primary" : "text-muted-foreground"}`}>{marcado ? "✓ escolhido" : "escolher"}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          <Textarea
            value={pergunta}
            onChange={(e) => setPergunta(e.target.value)}
            rows={3}
            placeholder="O que você quer saber? (opcional) Ex.: por que esfriaram, qual está mais perto de fechar, como levar para a visita."
            aria-label="O que você quer saber"
          />
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={!!gerando}>
            Cancelar
          </Button>
          <Button onClick={analisar} disabled={!escolhidos.length || !!gerando} className="gap-2">
            {gerando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {gerando || `Analisar ${escolhidos.length || ""} lead${escolhidos.length === 1 ? "" : "s"}`.replace("  ", " ")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
