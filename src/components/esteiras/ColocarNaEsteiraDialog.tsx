// "Colocar na esteira": escolhe a esteira, o dia (D1, D2…) e os leads. Usado na aba Leads e na aba Esteiras.
import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { Loader2, Search, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { colocarNaEsteira, moverParaPasso, type EsteiraPasso } from "@/lib/esteiras";

type LeadMini = { id: string; nome: string; telefone: string | null; esteira_id: string | null; esteira_parou_id?: string | null; esteira_parou_passo?: number | null };
type EsteiraMini = { id: string; nome: string };

export function ColocarNaEsteiraDialog({
  open,
  onOpenChange,
  leadIds,
  esteiraId,
  aoConcluir,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  leadIds?: string[]; // leads já escolhidos (ex.: selecionados na aba Leads)
  esteiraId?: string | null; // esteira já escolhida
  aoConcluir?: () => void;
}) {
  const [esteiras, setEsteiras] = useState<EsteiraMini[]>([]);
  const [passos, setPassos] = useState<EsteiraPasso[]>([]);
  const [est, setEst] = useState<string>("");
  const [dia, setDia] = useState("0");
  const [escolhidos, setEscolhidos] = useState<LeadMini[]>([]);
  const [busca, setBusca] = useState("");
  const [achados, setAchados] = useState<LeadMini[]>([]);
  const [salvando, setSalvando] = useState(false);
  // rastro: a mesma esteira e o mesmo dia em que o lead parou (igual ao "Voltar" do Inmovya Scale)
  const [parou, setParou] = useState<{ esteira: string; passo: number } | null>(null);
  const fixos = !!leadIds?.length;

  // abre: carrega esteiras e, se vieram leads prontos, os nomes deles
  useEffect(() => {
    if (!open) return;
    setDia("0");
    setBusca("");
    setAchados([]);
    (async () => {
      const [e, p] = await Promise.all([
        supabase.from("esteiras").select("id, nome").order("nome"),
        supabase.from("esteira_passos").select("*").order("ordem"),
      ]);
      const lista = (e.data as EsteiraMini[]) || [];
      setEsteiras(lista);
      setPassos((p.data as EsteiraPasso[]) || []);
      setEst(esteiraId && lista.some((x) => x.id === esteiraId) ? esteiraId : lista[0]?.id || "");
      setParou(null);
      if (fixos) {
        const { data } = await supabase.from("leads").select("id, nome, telefone, esteira_id, esteira_parou_id, esteira_parou_passo").in("id", leadIds!.slice(0, 1000));
        const ls = (data as LeadMini[]) || [];
        setEscolhidos(ls);
        // todos fora de esteira e parados na mesma esteira: abre nela, no dia em que pararam
        const r = ls[0]?.esteira_parou_id;
        if (!esteiraId && r && lista.some((x) => x.id === r) && ls.every((l) => !l.esteira_id && l.esteira_parou_id === r)) {
          const total = ((p.data as EsteiraPasso[]) || []).filter((x) => x.esteira_id === r).length;
          const passo = Math.min(...ls.map((l) => Math.max(0, Number(l.esteira_parou_passo) || 0)));
          const d = total && passo < total ? passo : 0; // terminou a esteira: recomeça do D1
          setParou({ esteira: r, passo: d });
          setEst(r);
          setDia(String(d));
        }
      } else setEscolhidos([]);
    })();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // busca por nome ou telefone
  useEffect(() => {
    if (fixos) return;
    const q = busca.trim().replace(/[,()%*\\]/g, " ").trim();
    if (q.length < 2) return setAchados([]);
    const t = window.setTimeout(async () => {
      const so = q.replace(/\D/g, "");
      const filtro = so.length >= 4 ? `nome.ilike.%${q}%,telefone.ilike.%${so.slice(-8)}%` : `nome.ilike.%${q}%`;
      const { data } = await supabase.from("leads").select("id, nome, telefone, esteira_id").or(filtro).order("created_at", { ascending: false }).limit(20);
      setAchados((data as LeadMini[]) || []);
    }, 250);
    return () => window.clearTimeout(t);
  }, [busca, fixos]);

  const passosEst = useMemo(() => passos.filter((p) => p.esteira_id === est).sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0)), [passos, est]);
  const nomeEst = (id: string | null) => esteiras.find((x) => x.id === id)?.nome;
  const trocam = escolhidos.filter((l) => l.esteira_id && l.esteira_id !== est);
  const alternar = (l: LeadMini) => setEscolhidos((s) => (s.some((x) => x.id === l.id) ? s.filter((x) => x.id !== l.id) : [...s, l]));

  const confirmar = async () => {
    if (!est || !escolhidos.length) return;
    setSalvando(true);
    try {
      const ids = escolhidos.map((l) => l.id);
      const i = Number(dia) || 0;
      if (i === 0) await colocarNaEsteira(ids, est);
      else await moverParaPasso(ids, est, i, passosEst);
      toast.success(`${ids.length} ${ids.length === 1 ? "lead colocado" : "leads colocados"} em ${nomeEst(est)} no D${i + 1}`, {
        description: "A mensagem desse dia fica para hoje.",
      });
      window.dispatchEvent(new Event("refreshLeads"));
      aoConcluir?.();
      onOpenChange(false);
    } catch (e: any) {
      toast.error("Não consegui colocar na esteira", { description: e?.message });
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Colocar na esteira</DialogTitle>
          <DialogDescription>Escolha a esteira e o dia. A mensagem desse dia fica para hoje.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <Select value={est} onValueChange={(v) => { setEst(v); setDia(parou && parou.esteira === v ? String(parou.passo) : "0"); }}>
              <SelectTrigger aria-label="Esteira">
                <SelectValue placeholder="Esteira" />
              </SelectTrigger>
              <SelectContent>
                {esteiras.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.nome}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={dia} onValueChange={setDia} disabled={!passosEst.length}>
              <SelectTrigger className="w-24" aria-label="Dia da esteira">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(passosEst.length ? passosEst : [null]).map((p, i) => (
                  <SelectItem key={i} value={String(i)}>
                    D{i + 1}
                    {p?.titulo ? ` · ${String(p.titulo).slice(0, 18)}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {parou && parou.esteira === est && (
            <p className="text-xs rounded-md border border-violet-400/40 bg-violet-500/5 px-2.5 py-1.5">
              👣 {parou.passo > 0 ? `Parou no D${parou.passo}: continua no D${parou.passo + 1}.` : "Volta do D1."}
              {dia !== String(parou.passo) && <button type="button" className="ml-1 underline" onClick={() => setDia(String(parou.passo))}>Continuar de onde parou</button>}
            </p>
          )}
          {!fixos && (
            <div>
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 w-4 h-4 text-muted-foreground" />
                <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar lead por nome ou telefone…" className="pl-8" autoFocus aria-label="Buscar lead" />
              </div>
              {achados.length > 0 && (
                <div className="mt-1 rounded-lg border divide-y max-h-52 overflow-y-auto">
                  {achados.map((l) => {
                    const marcado = escolhidos.some((x) => x.id === l.id);
                    return (
                      <label key={l.id} className="flex items-center gap-2 px-2.5 py-2 text-sm cursor-pointer hover:bg-muted/50">
                        <Checkbox checked={marcado} onCheckedChange={() => alternar(l)} />
                        <span className="flex-1 min-w-0 truncate">
                          {l.nome} <span className="text-xs text-muted-foreground">{l.telefone}</span>
                        </span>
                        {l.esteira_id && <span className="text-[11px] text-muted-foreground shrink-0">em {nomeEst(l.esteira_id) || "outra"}</span>}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {escolhidos.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {escolhidos.slice(0, 30).map((l) => (
                <span key={l.id} className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs font-medium">
                  {l.nome}
                  {!fixos && (
                    <button onClick={() => alternar(l)} aria-label={`Tirar ${l.nome}`} className="opacity-60 hover:opacity-100">
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              ))}
              {escolhidos.length > 30 && <span className="text-xs text-muted-foreground self-center">+{escolhidos.length - 30}</span>}
            </div>
          )}

          {trocam.length > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              {trocam.length === 1 ? `${trocam[0].nome} sai de ${nomeEst(trocam[0].esteira_id) || "outra esteira"}` : `${trocam.length} leads saem da esteira em que estão`} e entra nesta.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={confirmar} disabled={salvando || !est || !escolhidos.length}>
            {salvando && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}
            Colocar {escolhidos.length || ""} na esteira
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
