// Uso da Inmovya IA (Groq grátis): tokens por dia, onde foram gastos e quanto ainda resta nos limites.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Brain, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

const db = supabase as any;
type Linha = { dia: string; modelo: string; onde: string; chamadas: number; tokens_entrada: number; tokens_saida: number };

const ONDE: Record<string, string> = { copiloto: "Copiloto", analisar: "Leitura das conversas", openwa: "OpenWA (mensagens novas)", resumo_dia: "Insights do dia", testar: "Teste da chave", outros: "Outros" };
const fmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(".", ",")} mi` : n >= 1e3 ? `${(n / 1e3).toFixed(1).replace(".", ",")} mil` : String(n));
const diaSP = (d = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

export function UsoIA() {
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  const [lim, setLim] = useState<any>(null);
  const [nChaves, setNChaves] = useState(1);

  const ler = async () => {
    const desde = diaSP(new Date(Date.now() - 29 * 86400e3));
    const [{ data }, { data: cfg }] = await Promise.all([db.from("ia_uso").select("dia, modelo, onde, chamadas, tokens_entrada, tokens_saida").gte("dia", desde).limit(2000), db.from("ia_config").select("groq_limites, groq_key").maybeSingle()]);
    setLinhas((data as Linha[]) || []);
    setLim(cfg?.groq_limites || null);
    setNChaves(Math.max(1, String(cfg?.groq_key || "").split(/[,;\s]+/).filter(Boolean).length));
  };
  useEffect(() => {
    ler();
  }, []);

  const r = useMemo(() => {
    const L = linhas || [];
    const hoje = diaSP();
    const tot = (xs: Linha[]) => xs.reduce((s, x) => ({ ent: s.ent + Number(x.tokens_entrada), sai: s.sai + Number(x.tokens_saida), ch: s.ch + x.chamadas }), { ent: 0, sai: 0, ch: 0 });
    const dias: { dia: string; total: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = diaSP(new Date(Date.now() - i * 86400e3));
      const t = tot(L.filter((x) => x.dia === d));
      dias.push({ dia: d, total: t.ent + t.sai });
    }
    const porOnde = new Map<string, number>();
    L.filter((x) => x.dia === hoje).forEach((x) => porOnde.set(x.onde, (porOnde.get(x.onde) || 0) + Number(x.tokens_entrada) + Number(x.tokens_saida)));
    const modelos = new Map<string, number>();
    L.forEach((x) => modelos.set(x.modelo, (modelos.get(x.modelo) || 0) + Number(x.tokens_entrada) + Number(x.tokens_saida)));
    return { hoje: tot(L.filter((x) => x.dia === hoje)), mes: tot(L), dias, porOnde: [...porOnde.entries()].sort((a, b) => b[1] - a[1]), modelos: [...modelos.entries()].sort((a, b) => b[1] - a[1]) };
  }, [linhas]);

  const max = Math.max(1, ...r.dias.map((d) => d.total));
  const reqPct = lim?.req_dia_limite ? Math.round(((lim.req_dia_limite - (lim.req_dia_restante ?? lim.req_dia_limite)) / lim.req_dia_limite) * 100) : null;

  return (
    <section className="rounded-2xl border bg-card p-5 sm:p-6 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-400/15 text-amber-600 dark:text-amber-300 flex items-center justify-center">
            <Brain className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-bold text-lg leading-tight">Uso da Inmovya IA (Groq)</h2>
            <p className="text-sm text-muted-foreground">Tokens gastos pelo Copiloto, pela leitura das conversas e pelo OpenWA. A conta grátis do Groq não cobra — só tem limites.</p>
          </div>
        </div>
        <Button variant="ghost" size="sm" className="gap-1" onClick={ler}>
          <RefreshCw className="w-3.5 h-3.5" /> Atualizar
        </Button>
      </div>

      {!linhas ? (
        <p className="text-sm text-muted-foreground">Carregando…</p>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border p-3">
              <div className="text-xs text-muted-foreground">Tokens hoje</div>
              <div className="text-2xl font-extrabold tabular-nums">{fmt(r.hoje.ent + r.hoje.sai)}</div>
              <div className="text-[11px] text-muted-foreground">{fmt(r.hoje.ent)} lidos · {fmt(r.hoje.sai)} escritos</div>
            </div>
            <div className="rounded-xl border p-3">
              <div className="text-xs text-muted-foreground">Pedidos à IA hoje</div>
              <div className="text-2xl font-extrabold tabular-nums">{r.hoje.ch}</div>
              {lim?.req_dia_limite ? <div className="text-[11px] text-muted-foreground">somando todas as chaves · limite {fmt(lim.req_dia_limite)}/dia por chave</div> : null}
            </div>
            <div className="rounded-xl border p-3">
              <div className="text-xs text-muted-foreground">Últimos 30 dias</div>
              <div className="text-2xl font-extrabold tabular-nums">{fmt(r.mes.ent + r.mes.sai)}</div>
              <div className="text-[11px] text-muted-foreground">{r.mes.ch} pedidos</div>
            </div>
            <div className="rounded-xl border p-3">
              <div className="text-xs text-muted-foreground">Sobra no minuto</div>
              <div className="text-2xl font-extrabold tabular-nums">{lim?.tok_min_restante != null ? fmt(lim.tok_min_restante) : "—"}</div>
              <div className="text-[11px] text-muted-foreground">{lim?.tok_min_limite ? `de ${fmt(lim.tok_min_limite)} tokens/min (na última chave usada)` : "aparece após o 1º uso"}</div>
            </div>
          </div>

          {reqPct != null && (
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span>Limite do dia da última chave usada{nChaves > 1 ? ` (1 de ${nChaves})` : ""}</span>
                <span className="tabular-nums">
                  {reqPct}% · restam {fmt(lim.req_dia_restante ?? 0)}
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-muted overflow-hidden">
                <div className={`h-full rounded-full ${reqPct > 85 ? "bg-red-500" : reqPct > 60 ? "bg-amber-400" : "bg-emerald-500"}`} style={{ width: `${Math.max(2, reqPct)}%` }} />
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">Medido na última resposta do Groq{lim.em ? ` (${new Date(lim.em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })})` : ""}. Cada chave tem o próprio limite (se forem de contas diferentes do Groq); quando uma acaba, o sistema passa para a próxima. Os totais de tokens e pedidos acima somam todas as chaves.</p>
            </div>
          )}

          <div>
            <div className="text-xs font-semibold mb-2">Tokens por dia (últimos 14)</div>
            <div className="flex items-end gap-1 h-28">
              {r.dias.map((d) => (
                <div key={d.dia} className="flex-1 flex flex-col items-center gap-1 min-w-0" title={`${d.dia.split("-").reverse().join("/")}: ${d.total.toLocaleString("pt-BR")} tokens`}>
                  <div className="w-full rounded-t bg-gradient-to-t from-[#013459] to-sky-500 dark:to-sky-400" style={{ height: `${Math.max(d.total ? 4 : 1, (d.total / max) * 100)}%`, opacity: d.total ? 1 : 0.25 }} />
                  <span className="text-[9px] text-muted-foreground tabular-nums">{d.dia.slice(8)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4 text-sm">
            <div>
              <div className="text-xs font-semibold mb-1.5">Onde gastou hoje</div>
              {r.porOnde.length ? (
                <ul className="space-y-1">
                  {r.porOnde.map(([o, n]) => (
                    <li key={o} className="flex justify-between">
                      <span>{ONDE[o] || o}</span>
                      <b className="tabular-nums">{fmt(n)}</b>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">Nada hoje ainda.</p>
              )}
            </div>
            <div>
              <div className="text-xs font-semibold mb-1.5">Modelos (30 dias)</div>
              {r.modelos.length ? (
                <ul className="space-y-1">
                  {r.modelos.map(([m, n]) => (
                    <li key={m} className="flex justify-between gap-2">
                      <span className="truncate">{m}</span>
                      <b className="tabular-nums">{fmt(n)}</b>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">Ainda sem uso registrado (começa a contar a partir de agora).</p>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
