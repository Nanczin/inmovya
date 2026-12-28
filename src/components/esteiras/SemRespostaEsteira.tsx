// "Parou de responder": o lead com a etiqueta do projeto que ficar X horas sem responder à nossa última mensagem
// entra (ou volta, do passo onde parou) nesta esteira. Roda no banco a cada 30 min (esteira_sem_resposta),
// mesmo com o Inmovya fechado. Quem foi tirado da esteira depois da última mensagem não volta sozinho.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { Loader2, Plus, X as XIcon } from "lucide-react";

type Regra = { id: string; etiqueta: string; ativo: boolean; horas_sem_resposta: number };

export function SemRespostaEsteira({ esteiraId }: { esteiraId: string }) {
  const [regras, setRegras] = useState<Regra[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [etiqueta, setEtiqueta] = useState("");
  const [horas, setHoras] = useState(24);
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    const { data } = await (supabase.from as any)("esteira_regras").select("id, etiqueta, ativo, horas_sem_resposta").eq("esteira_id", esteiraId).eq("modo", "sem_resposta").order("created_at");
    setRegras((data || []) as Regra[]);
    setCarregando(false);
  }, [esteiraId]);
  useEffect(() => { carregar(); }, [carregar]);

  const adicionar = async () => {
    const etq = etiqueta.trim();
    if (!etq) return;
    if (regras.some((r) => r.etiqueta.toLowerCase() === etq.toLowerCase())) return toast.info("Essa etiqueta já está aqui.");
    setSalvando(true);
    const { error } = await (supabase.from as any)("esteira_regras").insert({ etiqueta: etq, esteira_id: esteiraId, modo: "sem_resposta", horas_sem_resposta: Math.max(1, Math.round(horas)), comecar_hoje: true, ativo: true });
    setSalvando(false);
    if (error) return toast.error("Não consegui salvar.", { description: error.message });
    setEtiqueta("");
    toast.success(`Pronto: lead com "${etq}" que ficar ${horas >= 24 && horas % 24 === 0 ? (horas === 24 ? "1 dia" : `${horas / 24} dias`) : `${horas} h`} sem responder entra nesta esteira.`);
    carregar();
  };
  const mudar = async (r: Regra, p: Partial<Regra>) => {
    await (supabase.from as any)("esteira_regras").update(p).eq("id", r.id);
    carregar();
  };
  const tirar = async (r: Regra) => {
    await (supabase.from as any)("esteira_regras").delete().eq("id", r.id);
    carregar();
  };
  const tempo = (h: number) => (h % 24 === 0 ? (h === 24 ? "1 dia" : `${h / 24} dias`) : `${h} h`);

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Lead com a etiqueta do projeto que ficar sem responder à sua última mensagem entra sozinho nesta esteira (volta do passo onde parou). Funciona com o Inmovya fechado. Quem você tirar da esteira não volta sozinho.
      </p>
      {carregando ? <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" /> : regras.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-md border px-2 py-1.5 text-sm">
          <Switch checked={r.ativo} onCheckedChange={(v) => mudar(r, { ativo: v })} />
          <span>Etiqueta <b>{r.etiqueta}</b> · após <b>{tempo(r.horas_sem_resposta)}</b> sem resposta</span>
          <button type="button" className="ml-auto text-muted-foreground hover:text-red-600" title="Tirar" onClick={() => tirar(r)}><XIcon className="w-4 h-4" /></button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Input value={etiqueta} onChange={(e) => setEtiqueta(e.target.value)} placeholder="Etiqueta do projeto (ex.: Paes e Gregori)" className="h-8 max-w-xs" />
        <span className="text-xs text-muted-foreground">após</span>
        <select value={horas} onChange={(e) => setHoras(Number(e.target.value))} className="h-8 rounded-md border bg-background px-2 text-sm">
          {[12, 24, 48, 72].map((h) => <option key={h} value={h}>{tempo(h)}</option>)}
        </select>
        <Button size="sm" variant="outline" className="h-8 gap-1" onClick={adicionar} disabled={salvando || !etiqueta.trim()}>
          {salvando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />} Ligar
        </Button>
      </div>
    </div>
  );
}
