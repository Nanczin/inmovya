// Histórico de ações: tudo o que o Inmovya (e você) fez nos leads, com QUEM fez — você, a esteira,
// a sincronização do WhatsApp, a Entrada automática… Atualiza ao vivo.
// Também exporta AcaoAoVivo: o aviso pequeno que aparece quando uma parte automática faz algo.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { History, Loader2, RefreshCw, X, Zap } from "lucide-react";
import { ORIGENS, origemInfo, type AcaoHistorico } from "@/lib/historicoAcoes";

const db = supabase as any;
const PAGINA = 200;

const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const dia = (iso: string) => {
  const d = new Date(iso);
  const hoje = new Date();
  const ontem = new Date(Date.now() - 86400000);
  if (d.toDateString() === hoje.toDateString()) return "Hoje";
  if (d.toDateString() === ontem.toDateString()) return "Ontem";
  return d.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit" });
};

/** Escuta as ações novas (tempo real). */
function useAcoesNovas(nomeCanal: string, aoChegar: (a: AcaoHistorico) => void) {
  const ref = useRef(aoChegar);
  ref.current = aoChegar;
  useEffect(() => {
    let canal: any = null;
    let vivo = true;
    supabase.auth.getUser().then(({ data }) => {
      if (!vivo || !data?.user) return;
      canal = supabase
        .channel(`${nomeCanal}-${data.user.id}`)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "acoes_historico", filter: `user_id=eq.${data.user.id}` }, (p: any) => ref.current(p.new as AcaoHistorico))
        .subscribe();
    });
    return () => {
      vivo = false;
      if (canal) supabase.removeChannel(canal);
    };
  }, [nomeCanal]);
}

type Filtro = "todas" | "auto" | "minhas" | string;

export function HistoricoAcoesModule({ onIr }: { onIr?: (m: string, p?: any) => void }) {
  const [acoes, setAcoes] = useState<AcaoHistorico[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [temMais, setTemMais] = useState(false);
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [busca, setBusca] = useState("");
  const [periodo, setPeriodo] = useState<1 | 7 | 30>(1);
  const [novos, setNovos] = useState<Set<number>>(new Set());

  const carregar = useCallback(
    async (mais = false) => {
      setCarregando(true);
      const desde = new Date();
      desde.setHours(0, 0, 0, 0);
      desde.setDate(desde.getDate() - (periodo - 1));
      let q = db.from("acoes_historico").select("*").gte("criado_em", desde.toISOString()).order("id", { ascending: false }).limit(PAGINA);
      if (mais && acoes.length) q = q.lt("id", acoes[acoes.length - 1].id);
      const { data } = await q;
      const lista = (data as AcaoHistorico[]) || [];
      setAcoes((a) => (mais ? [...a, ...lista] : lista));
      setTemMais(lista.length === PAGINA);
      setCarregando(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [periodo, acoes.length],
  );
  useEffect(() => {
    carregar(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodo]);

  useAcoesNovas("historico-tela", (a) => {
    setAcoes((x) => (x.some((y) => y.id === a.id) ? x : [a, ...x]));
    setNovos((s) => new Set(s).add(a.id));
    setTimeout(() => setNovos((s) => {
      const n = new Set(s);
      n.delete(a.id);
      return n;
    }), 6000);
  });

  const visiveis = useMemo(() => {
    const b = busca.trim().toLowerCase();
    return acoes.filter((a) => {
      const info = origemInfo(a.origem);
      if (filtro === "auto" && !info.auto) return false;
      if (filtro === "minhas" && info.auto) return false;
      if (filtro !== "todas" && filtro !== "auto" && filtro !== "minhas" && a.origem !== filtro) return false;
      if (b && !`${a.lead_nome || ""} ${a.resumo}`.toLowerCase().includes(b)) return false;
      return true;
    });
  }, [acoes, filtro, busca]);

  const contagem = useMemo(() => {
    const m: Record<string, number> = {};
    for (const a of acoes) m[a.origem] = (m[a.origem] || 0) + 1;
    return m;
  }, [acoes]);

  const grupos = useMemo(() => {
    const g: { dia: string; itens: AcaoHistorico[] }[] = [];
    for (const a of visiveis) {
      const d = dia(a.criado_em);
      if (!g.length || g[g.length - 1].dia !== d) g.push({ dia: d, itens: [] });
      g[g.length - 1].itens.push(a);
    }
    return g;
  }, [visiveis]);

  const chip = (id: Filtro, rotulo: string) => (
    <button
      type="button"
      onClick={() => setFiltro(id)}
      className={`px-3 py-1 rounded-full text-xs border transition ${filtro === id ? "bg-[#013459] text-white border-[#013459]" : "bg-white hover:bg-slate-50"}`}
    >
      {rotulo}
    </button>
  );

  return (
    <div className="p-4 md:p-6 max-w-5xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <History className="w-6 h-6 text-amber-500" />
        <div className="flex-1 min-w-[200px]">
          <h1 className="text-xl font-bold">Histórico de ações</h1>
          <p className="text-sm text-muted-foreground">Tudo o que mudou nos seus leads e quem fez: você ou uma parte automática do Inmovya.</p>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs text-green-700 bg-green-50 border border-green-200 rounded-full px-2.5 py-1">
          <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" /> ao vivo
        </span>
        <Button variant="outline" size="sm" onClick={() => carregar(false)} disabled={carregando}>
          <RefreshCw className={`w-4 h-4 mr-1 ${carregando ? "animate-spin" : ""}`} /> Atualizar
        </Button>
      </div>

      <div className="rounded-xl border bg-white p-3 space-y-3">
        <div className="flex flex-wrap gap-2 items-center">
          <span className="text-xs text-muted-foreground mr-1">Período:</span>
          {([1, 7, 30] as const).map((p) => (
            <button key={p} type="button" onClick={() => setPeriodo(p)} className={`px-3 py-1 rounded-full text-xs border ${periodo === p ? "bg-amber-100 border-amber-300 font-semibold" : "bg-white"}`}>
              {p === 1 ? "Hoje" : `${p} dias`}
            </button>
          ))}
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar lead ou ação…" className="h-8 w-full sm:w-60 sm:ml-auto" />
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <span className="text-xs text-muted-foreground mr-1">Quem fez:</span>
          {chip("todas", `Todas (${acoes.length})`)}
          {chip("auto", "⚡ Só automáticas")}
          {chip("minhas", "🙋 Só minhas")}
          {Object.keys(contagem)
            .sort((a, b) => contagem[b] - contagem[a])
            .map((o) => chip(o, `${origemInfo(o).icone} ${origemInfo(o).nome} (${contagem[o]})`))}
        </div>
      </div>

      {carregando && !acoes.length ? (
        <div className="flex items-center gap-2 text-muted-foreground p-6"><Loader2 className="w-4 h-4 animate-spin" /> Carregando…</div>
      ) : !visiveis.length ? (
        <div className="rounded-xl border border-dashed p-8 text-center text-muted-foreground text-sm">
          Nenhuma ação {filtro !== "todas" || busca ? "com esse filtro" : "neste período"}. O histórico começou a ser gravado em 18/12/2026.
        </div>
      ) : (
        <div className="space-y-5">
          {grupos.map((g) => (
            <div key={g.dia}>
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2 capitalize">{g.dia}</div>
              <ul className="rounded-xl border bg-white divide-y">
                {g.itens.map((a) => {
                  const info = origemInfo(a.origem);
                  return (
                    <li key={a.id} className={`flex gap-3 px-3 py-2.5 text-sm transition-colors ${novos.has(a.id) ? "bg-amber-400/15" : ""}`}>
                      <span className="text-xs text-muted-foreground tabular-nums w-16 shrink-0 pt-0.5">{hora(a.criado_em)}</span>
                      <span className="text-lg leading-none shrink-0" title={info.nome}>{info.icone}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2">
                          {a.lead_nome &&
                            (a.lead_id && onIr ? (
                              <button type="button" className="font-semibold text-[#013459] dark:text-sky-300 hover:underline text-left" onClick={() => onIr("leads", { id: a.lead_id })}>
                                {a.lead_nome}
                              </button>
                            ) : (
                              <span className="font-semibold">{a.lead_nome}</span>
                            ))}
                          <span className={`text-[11px] rounded px-1.5 py-0.5 ${info.auto ? "bg-violet-500/15 text-violet-700 dark:text-violet-300" : "bg-slate-500/15 text-slate-600 dark:text-slate-300"}`}>{info.nome}</span>
                        </div>
                        <div className="text-slate-700 dark:text-slate-200 break-words">{a.resumo}</div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {temMais && (
            <div className="text-center">
              <Button variant="outline" size="sm" onClick={() => carregar(true)} disabled={carregando}>Carregar mais</Button>
            </div>
          )}
        </div>
      )}

      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">O que cada origem quer dizer</summary>
        <ul className="mt-2 grid sm:grid-cols-2 gap-1">
          {Object.entries(ORIGENS).map(([k, v]) => (
            <li key={k}>{v.icone} <b>{v.nome}</b></li>
          ))}
        </ul>
      </details>
    </div>
  );
}

/** Aviso pequeno no canto quando uma parte automática do Inmovya faz alguma coisa. */
export function AcaoAoVivo({ onAbrir }: { onAbrir: () => void }) {
  const [ultimas, setUltimas] = useState<AcaoHistorico[]>([]);
  const [fechado, setFechado] = useState(false);
  const timer = useRef<any>(null);
  useAcoesNovas("historico-aviso", (a) => {
    if (!origemInfo(a.origem).auto) return;
    setFechado(false);
    setUltimas((u) => [a, ...u].slice(0, 30));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setUltimas([]), 12000);
  });
  useEffect(() => () => clearTimeout(timer.current), []);
  if (fechado || !ultimas.length) return null;
  const a = ultimas[0];
  const info = origemInfo(a.origem);
  return (
    <div className="fixed z-50 top-16 right-3 w-[min(92vw,340px)] rounded-xl border border-violet-300/60 bg-white text-slate-900 dark:bg-[#0b2a44] dark:text-slate-100 backdrop-blur shadow-lg text-sm print:hidden">
      <button type="button" className="w-full text-left p-3 pr-8" onClick={onAbrir} title="Abrir o Histórico de ações">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-violet-700 dark:text-violet-300">
          <Zap className="w-3.5 h-3.5" /> {info.icone} {info.nome}
          {ultimas.length > 1 && <span className="ml-auto font-normal text-muted-foreground">+{ultimas.length - 1} ações</span>}
        </div>
        <div className="mt-1 line-clamp-2">
          {a.lead_nome && <b>{a.lead_nome}: </b>}
          {a.resumo}
        </div>
        <div className="mt-1 text-[11px] text-muted-foreground">Clique para ver o histórico</div>
      </button>
      <button type="button" aria-label="Fechar aviso" className="absolute top-2 right-2 p-1 text-muted-foreground hover:text-foreground" onClick={() => setFechado(true)}>
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
