// Dentro das configurações de UMA esteira: "o lead entra nesta esteira quando ganha a etiqueta X do WhatsApp".
// Usa as mesmas regras do card "Entrada automática" (tabela esteira_regras + gatilho no banco),
// então funciona mesmo com o Inmovya fechado e com a etiqueta posta pelo celular.
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useLeads } from "@/context/LeadsContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Check, Loader2, Plus, RefreshCw, X as XIcon } from "lucide-react";
import type { Esteira } from "@/lib/esteiras";
import { avisarRegrasMudaram, colocarLeads, EVENTO_REGRAS, leadsComEtiqueta, lerEtiquetasWhatsApp, SQL_ATIVACAO } from "@/components/esteiras/EntradaAutomatica";

type Regra = { id: string; etiqueta: string; esteira_id: string; comecar_hoje: boolean; ativo: boolean };

const igual = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function EntradaPorEtiqueta({ esteira, esteiras }: { esteira: Esteira; esteiras: Esteira[] }) {
  const { toast } = useToast();
  const { refreshLeads } = useLeads();
  const [regras, setRegras] = useState<Regra[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [faltaAtivar, setFaltaAtivar] = useState(false);
  const [etiquetasWA, setEtiquetasWA] = useState<string[] | null>(null);
  const [nova, setNova] = useState("");
  const [comecarHoje, setComecarHoje] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [copiado, setCopiado] = useState(false);
  // depois de ligar uma etiqueta: quem JÁ tem essa etiqueta (a regra sozinha só pega quem ganhar daqui para frente)
  const [jaTem, setJaTem] = useState<{ regra: Regra; ids: string[]; colocando: boolean } | null>(null);

  const nomeEsteira = useMemo(() => new Map(esteiras.map((e) => [e.id, e.nome])), [esteiras]);

  const carregar = useCallback(async () => {
    setCarregando(true);
    const { data, error } = await (supabase.from as any)("esteira_regras").select("*").order("created_at");
    if (error) {
      setFaltaAtivar(/esteira_regras|42P01|PGRST205|schema cache|does not exist/i.test(`${error.code} ${error.message}`));
      setRegras([]);
    } else {
      setFaltaAtivar(false);
      // as regras de "parou de responder" ficam no quadro próprio (SemRespostaEsteira)
      setRegras(((data || []) as any[]).filter((r) => (r.modo || "etiqueta") === "etiqueta") as Regra[]);
    }
    setCarregando(false);
  }, []);

  useEffect(() => {
    carregar();
    const recarregar = () => carregar();
    window.addEventListener(EVENTO_REGRAS, recarregar);
    return () => window.removeEventListener(EVENTO_REGRAS, recarregar);
  }, [carregar]);

  const lerWA = useCallback(async () => {
    setEtiquetasWA(null);
    setEtiquetasWA(await lerEtiquetasWhatsApp());
  }, []);
  useEffect(() => {
    lerWA();
  }, [lerWA]);

  const minhas = regras.filter((r) => r.esteira_id === esteira.id);
  // etiqueta já ligada a OUTRA esteira (ativa): não deixa ligar de novo, para o lead não ter duas esteiras
  const deOutra = (etq: string) => regras.find((r) => r.ativo && r.esteira_id !== esteira.id && igual(r.etiqueta, etq));

  const ligar = async (etiquetaBruta: string) => {
    const etiqueta = etiquetaBruta.trim();
    if (!etiqueta || salvando) return;
    if (minhas.some((r) => igual(r.etiqueta, etiqueta))) {
      toast({ title: "Essa etiqueta já está ligada a esta esteira" });
      return;
    }
    const outra = deOutra(etiqueta);
    if (outra) {
      toast({
        title: "Etiqueta já usada em outra esteira",
        description: `“${etiqueta}” já leva o lead para ${nomeEsteira.get(outra.esteira_id) || "outra esteira"}. Tire de lá antes, para o lead não cair em duas esteiras.`,
        variant: "destructive",
      });
      return;
    }
    setSalvando(true);
    const { data, error } = await (supabase.from as any)("esteira_regras")
      .insert({ etiqueta, esteira_id: esteira.id, comecar_hoje: comecarHoje })
      .select("*")
      .single();
    setSalvando(false);
    if (error) {
      toast({ title: "Não consegui ligar a etiqueta", description: error.message, variant: "destructive" });
      return;
    }
    setNova("");
    avisarRegrasMudaram();
    carregar();
    toast({ title: "Etiqueta ligada", description: `Quem ganhar “${etiqueta}” no WhatsApp entra em ${esteira.nome}.` });
    try {
      const leads = await leadsComEtiqueta(etiqueta);
      if (leads.length) setJaTem({ regra: data as Regra, ids: leads.map((l: any) => l.id), colocando: false });
    } catch {
      /* só a sugestão; a regra já está salva */
    }
  };

  const mudar = async (r: Regra, campos: Partial<Regra>) => {
    setRegras((lista) => lista.map((x) => (x.id === r.id ? { ...x, ...campos } : x)));
    const { error } = await (supabase.from as any)("esteira_regras").update(campos).eq("id", r.id);
    if (error) {
      toast({ title: "Não consegui salvar", description: error.message, variant: "destructive" });
      carregar();
    } else avisarRegrasMudaram();
  };

  const desligar = async (r: Regra) => {
    setRegras((lista) => lista.filter((x) => x.id !== r.id));
    if (jaTem?.regra.id === r.id) setJaTem(null);
    const { error } = await (supabase.from as any)("esteira_regras").delete().eq("id", r.id);
    if (error) {
      toast({ title: "Não consegui tirar a etiqueta", description: error.message, variant: "destructive" });
      carregar();
    } else avisarRegrasMudaram();
  };

  const colocarQuemJaTem = async () => {
    if (!jaTem) return;
    setJaTem({ ...jaTem, colocando: true });
    const erro = await colocarLeads(jaTem.ids, esteira.id, jaTem.regra.comecar_hoje);
    if (erro) toast({ title: "Alguns leads não entraram", description: erro, variant: "destructive" });
    else toast({ title: `${jaTem.ids.length} lead(s) entraram na esteira`, description: `Começam ${jaTem.regra.comecar_hoje ? "hoje" : "amanhã"} pelo 1º passo.` });
    setJaTem(null);
    refreshLeads();
  };

  if (carregando) {
    return (
      <div className="text-sm text-muted-foreground flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" /> Carregando…
      </div>
    );
  }

  if (faltaAtivar) {
    return (
      <div className="text-sm space-y-2">
        <p className="text-muted-foreground">
          Para isso funcionar até com o Inmovya fechado, precisa ativar uma vez no Supabase: abra o <b className="text-foreground">SQL Editor</b>, cole o comando e clique em{" "}
          <b className="text-foreground">Run</b>. Depois toque em “Já ativei”.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-9"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(SQL_ATIVACAO);
                setCopiado(true);
                setTimeout(() => setCopiado(false), 2000);
              } catch {
                /* sem permissão de copiar */
              }
            }}
          >
            {copiado ? <Check className="w-4 h-4 mr-1" /> : null}
            {copiado ? "Copiado" : "Copiar comando de ativação"}
          </Button>
          <Button size="sm" className="h-9" onClick={carregar}>
            Já ativei
          </Button>
        </div>
      </div>
    );
  }

  const disponiveis = (etiquetasWA || []).filter((n) => !minhas.some((r) => igual(r.etiqueta, n)));

  return (
    <div className="space-y-2.5">
      {/* etiquetas já ligadas a esta esteira */}
      {minhas.length ? (
        <div className="flex flex-col gap-1.5">
          {minhas.map((r) => (
            <div key={r.id} className={`flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm ${r.ativo ? "bg-emerald-500/5 border-emerald-500/30" : "opacity-60"}`}>
              <span className="font-semibold">🏷️ {r.etiqueta}</span>
              <select
                className="h-8 rounded-md border bg-background px-1.5 text-xs"
                value={r.comecar_hoje ? "hoje" : "amanha"}
                onChange={(ev) => mudar(r, { comecar_hoje: ev.target.value === "hoje" })}
                aria-label={`Quando começa quem entra por ${r.etiqueta}`}
              >
                <option value="amanha">começa no dia seguinte</option>
                <option value="hoje">começa no mesmo dia</option>
              </select>
              <span className="flex-1" />
              <Switch checked={r.ativo} onCheckedChange={(v) => mudar(r, { ativo: v })} aria-label={`Ligar ${r.etiqueta}`} />
              <button type="button" title="Tirar esta etiqueta" className="text-muted-foreground hover:text-destructive" onClick={() => desligar(r)}>
                <XIcon className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Nenhuma etiqueta ligada: ninguém entra nesta esteira pela etiqueta do WhatsApp.</p>
      )}

      {jaTem && (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-blue-50 border border-blue-200 px-2 py-1.5 text-xs text-blue-900">
          <span>
            {jaTem.ids.length} lead(s) já têm “{jaTem.regra.etiqueta}” e estão fora de esteira.
          </span>
          <Button size="sm" variant="outline" className="h-7 text-xs" disabled={jaTem.colocando} onClick={colocarQuemJaTem}>
            {jaTem.colocando ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : null}
            Colocar no D1
          </Button>
          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setJaTem(null)}>
            Agora não
          </Button>
        </div>
      )}

      {/* ligar uma etiqueta nova */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>Toque numa etiqueta do WhatsApp para ligar:</span>
          <button type="button" className="inline-flex items-center gap-1 hover:text-foreground" onClick={lerWA} title="Ler as etiquetas de novo">
            <RefreshCw className={`w-3 h-3 ${etiquetasWA === null ? "animate-spin" : ""}`} /> atualizar
          </button>
        </div>
        {etiquetasWA === null ? (
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Loader2 className="w-3 h-3 animate-spin" /> Lendo as etiquetas do WhatsApp…
          </p>
        ) : etiquetasWA.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">Abra o WhatsApp Web com o Inmovya Scale e toque em “atualizar” para escolher pela lista. Ou digite o nome da etiqueta abaixo.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {disponiveis.map((n) => {
              const outra = deOutra(n);
              return (
                <button
                  key={n}
                  type="button"
                  disabled={!!outra || salvando}
                  onClick={() => ligar(n)}
                  title={outra ? `Já leva para ${nomeEsteira.get(outra.esteira_id) || "outra esteira"}` : `Ligar a etiqueta ${n}`}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${outra ? "opacity-50" : "bg-background hover:bg-muted"}`}
                >
                  + {n}
                  {outra ? ` (em ${nomeEsteira.get(outra.esteira_id) || "outra"})` : ""}
                </button>
              );
            })}
            {!disponiveis.length && <span className="text-[11px] text-muted-foreground">Todas as etiquetas do WhatsApp já estão ligadas.</span>}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="h-9 w-[200px]"
            placeholder="ou digite a etiqueta (Enter)"
            value={nova}
            onChange={(ev) => setNova(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === "Enter") {
                ev.preventDefault();
                ligar(nova);
              }
            }}
          />
          <select
            className="h-9 rounded-md border bg-background px-2 text-sm"
            value={comecarHoje ? "hoje" : "amanha"}
            onChange={(ev) => setComecarHoje(ev.target.value === "hoje")}
            aria-label="Quando começa quem entra pela etiqueta nova"
          >
            <option value="amanha">começa no dia seguinte (recomendado)</option>
            <option value="hoje">começa no mesmo dia</option>
          </select>
          <Button className="h-9" variant="outline" disabled={!nova.trim() || salvando} onClick={() => ligar(nova)}>
            {salvando ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Plus className="w-4 h-4 mr-1" />} Ligar
          </Button>
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Pôs a etiqueta no lead (no computador ou no celular) → ele entra no 1º passo desta esteira. Se responder, sai sozinho. Quem fechou, perdeu, está na Deny List ou já está noutra esteira
        não entra. Salva na hora.
      </p>
    </div>
  );
}
