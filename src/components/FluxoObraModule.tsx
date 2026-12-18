// Calculadora de fluxo de obra: monta o fluxo de pagamento de um imóvel na planta (ato, mensais,
// intermediárias, chaves, financiamento), com INCC estimado, parcela do financiamento e visão do investidor.
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertTriangle, ShieldAlert, Calculator, ChevronDown, ChevronUp, ClipboardPaste, Copy, Sparkles, Wand2, FolderOpen, Printer, RotateCcw, Save, Trash2, UserRound } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useLeads } from "@/context/LeadsContext";
import { htmlRelatorioFluxo } from "@/lib/relatorioFluxo";
import {
  FLUXO_PADRAO,
  brl,
  brl0,
  calcularFluxo,
  mesAtual,
  mesBonito,
  pct,
  somarMeses,
  lerFluxoTexto,
  normalizarEntrada,
  TETOS_HIS,
  TETOS_PADRAO,
  definirTetos,
  faixaHIS,
  sugerirFluxos,
  textoWhatsApp,
  type FluxoEntrada,
  type TetosHIS,
  type TipoUnidade,
  type Restricoes,
  type Sugestao,
} from "@/lib/fluxoObra";

const RASCUNHO = "inmovya:fluxo-rascunho";
const COR = {
  ato: "bg-sky-500",
  mensal: "bg-amber-500",
  interm: "bg-violet-500",
  chaves: "bg-emerald-500",
  sinal: "bg-cyan-400",
  fin: "bg-slate-400 dark:bg-slate-600",
};

// número no jeito brasileiro: "500.000" / "500000,50" / "1,5"
const lerNumero = (t: string) => {
  const s = String(t ?? "").trim().replace(/[^\d,.-]/g, "");
  if (!s) return 0;
  const n = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : /\.\d{3}(\.|$)/.test(s) ? s.replace(/\./g, "") : s;
  const v = Number(n);
  return Number.isFinite(v) ? v : 0;
};
// formata ENQUANTO digita: pontos de milhar na parte inteira e no máximo `casas` depois da vírgula.
// "383600" → "383.600" · "1234,5" → "1.234,5" · "5," fica "5," (esperando o centavo)
function formatarDigitando(bruto: string, casas: number) {
  let t = String(bruto || "").replace(/[^\d,]/g, "");
  const temVirgula = casas > 0 && t.includes(",");
  let [int, dec = ""] = t.split(",");
  int = int.replace(/^0+(?=\d)/, "");
  const intFmt = int ? Number(int).toLocaleString("pt-BR") : temVirgula ? "0" : "";
  dec = dec.replace(/,/g, "").slice(0, casas);
  return temVirgula ? `${intFmt},${dec}` : intFmt;
}
const fmtNum = (v: number, casas = 2) => (Number.isFinite(v) ? v : 0).toLocaleString("pt-BR", { maximumFractionDigits: casas });

// passo padrão das setinhas: inteiros de 1 em 1, % de 0,5 em 0,5, R$ de 1.000 em 1.000
const passoPadrao = (sufixo?: string, casas = 2) => (casas === 0 ? 1 : sufixo === "R$" ? 1000 : sufixo?.includes("%") ? 0.5 : 1);

function CampoNumero({ label, valor, onChange, sufixo, dica, casas = 2, className = "", passo, min = 0, opcional }: { label: string; valor: number; onChange: (v: number) => void; sufixo?: string; dica?: string; casas?: number; className?: string; passo?: number; min?: number; opcional?: boolean }) {
  const mostrar = (v: number) => (opcional && !v ? "" : fmtNum(v, casas));
  const [texto, setTexto] = useState(mostrar(valor));
  const [foco, setFoco] = useState(false);
  useEffect(() => {
    if (!foco) setTexto(mostrar(valor));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valor, foco, casas]);
  const p = passo ?? passoPadrao(sufixo, casas);
  // sobe/desce somando o passo exato (383.600 → 393.600)
  const mexer = (dir: 1 | -1, vezes = 1) => {
    const atual = Number.isFinite(valor) ? valor : 0;
    const prox = Math.max(min, atual + dir * p * vezes);
    const v = Number(prox.toFixed(4));
    onChange(v);
    setTexto(fmtNum(v, casas));
  };
  return (
    <label className={`block space-y-1 min-w-0 ${className}`}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <span className="relative block">
        <Input
          inputMode="decimal"
          value={texto}
          placeholder={opcional ? "—" : undefined}
          onFocus={() => setFoco(true)}
          onBlur={() => setFoco(false)}
          onChange={(e) => {
            const el = e.target;
            const bruto = el.value;
            // um ponto digitado sozinho no fim vira vírgula (teclado numérico)
            const ajustado = casas > 0 && /\.$/.test(bruto) && !bruto.includes(",") ? bruto.slice(0, -1) + "," : bruto;
            const novo = formatarDigitando(ajustado, casas);
            // mantém o cursor depois do mesmo dígito em que estava
            const pos = el.selectionStart ?? bruto.length;
            const digitosAntes = ajustado.slice(0, pos).replace(/[^\d,]/g, "").length;
            setTexto(novo);
            onChange(lerNumero(novo));
            requestAnimationFrame(() => {
              let n = 0, i = 0;
              while (i < novo.length && n < digitosAntes) {
                if (/[\d,]/.test(novo[i])) n++;
                i++;
              }
              try { el.setSelectionRange(i, i); } catch { /* campo saiu da tela */ }
            });
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              mexer(e.key === "ArrowUp" ? 1 : -1, e.shiftKey ? 10 : 1);
            }
          }}
          className={`h-9 tabular-nums ${sufixo ? "pr-[4.5rem]" : "pr-9"}`}
        />
        {sufixo && <span className="pointer-events-none absolute right-8 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{sufixo}</span>}
        <span className="absolute right-1 top-1 bottom-1 flex w-6 flex-col overflow-hidden rounded-md border bg-muted/60">
          <button type="button" tabIndex={-1} aria-label={`Aumentar ${label}`} title={`+${fmtNum(p, 2)} (Shift: +${fmtNum(p * 10, 2)})`} onClick={(e) => { e.preventDefault(); mexer(1, e.shiftKey ? 10 : 1); }} className="flex flex-1 items-center justify-center hover:bg-primary/15 active:bg-primary/25">
            <ChevronUp className="w-3.5 h-3.5" />
          </button>
          <button type="button" tabIndex={-1} aria-label={`Diminuir ${label}`} title={`-${fmtNum(p, 2)} (Shift: -${fmtNum(p * 10, 2)})`} onClick={(e) => { e.preventDefault(); mexer(-1, e.shiftKey ? 10 : 1); }} className="flex flex-1 items-center justify-center border-t hover:bg-primary/15 active:bg-primary/25">
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
        </span>
      </span>
      {dica && <span className="block text-[11px] text-muted-foreground leading-snug">{dica}</span>}
    </label>
  );
}

function CampoMes({ label, valor, onChange, dica, vazio }: { label: string; valor: string; onChange: (v: string) => void; dica?: string; vazio?: string }) {
  return (
    <label className="block space-y-1 min-w-0">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <Input type="month" value={valor} onChange={(e) => onChange(e.target.value)} className="h-9" placeholder={vazio} />
      {dica && <span className="block text-[11px] text-muted-foreground leading-snug">{dica}</span>}
    </label>
  );
}

// uma faixa da tabela de parcelas: nome e quantidade em cima; valor de cada parcela · total · % embaixo
// (editar qualquer um recalcula os outros)
function LinhaParcela({ cor, nome, sub, qtd, qtdFixa, qtdReal, auto, onAuto, parcela, total, pctV, valor, onQtd, onPct }: { cor: string; nome: string; sub?: string; qtd: number; qtdFixa?: boolean; qtdReal?: number; auto?: boolean; onAuto?: () => void; parcela: number; total: number; pctV: number; valor: number; onQtd?: (q: number) => void; onPct: (p: number) => void }) {
  const q = Math.max(1, qtdReal || qtd || 1);
  const vazio = !total;
  return (
    <div className={`rounded-lg border px-2.5 py-2 space-y-1.5 ${vazio ? "bg-transparent opacity-80" : "bg-background/50"}`}>
      <div className="flex items-center gap-2">
        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${cor}`} />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold leading-tight">{nome}</div>
          {sub && <div className="text-[10.5px] text-muted-foreground truncate">{sub}</div>}
          {total > 0 && <div className="sm:hidden text-[10.5px] font-semibold tabular-nums">total {brl(total)}</div>}
        </div>
        {qtdFixa ? (
          <span className="text-xs text-muted-foreground pr-1">1x</span>
        ) : (
          <div className="flex items-center gap-1.5">
            {onAuto && (auto ? <span className="text-[10px] text-muted-foreground">auto</span> : <button type="button" onClick={onAuto} className="text-[10px] text-primary hover:underline">usar auto</button>)}
            <CampoNumero label="" valor={qtd} onChange={(v) => onQtd?.(Math.max(0, Math.round(v)))} casas={0} className="w-[5.5rem]" />
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
        <CampoNumero label="" valor={parcela} onChange={(v) => onPct(valor > 0 ? ((v * q) / valor) * 100 : 0)} sufixo="R$" passo={100} />
        <CampoNumero label="" valor={total} onChange={(v) => onPct(valor > 0 ? (v / valor) * 100 : 0)} sufixo="R$" className="hidden sm:block" />
        <CampoNumero label="" valor={pctV} onChange={onPct} sufixo="%" casas={4} />
      </div>
    </div>
  );
}

// SAC x Price lado a lado, com a curva das duas parcelas ao longo do financiamento
function TabelasBanco({ e, r, escolher }: { e: FluxoEntrada; r: ReturnType<typeof calcularFluxo>; escolher: (s: "SAC" | "PRICE") => void }) {
  const anos = Math.max(1, Math.round(e.prazoMeses / 12));
  const W = 300, H = 90, max = Math.max(r.tabelas.SAC.primeira, r.tabelas.PRICE.primeira) * 1.08 || 1;
  const linha = (fn: (a: number) => number) =>
    Array.from({ length: anos }, (_, i) => `${((W * i) / Math.max(1, anos - 1)).toFixed(1)},${(H - (fn(i + 1) / max) * H).toFixed(1)}`).join(" ");
  const economia = r.tabelas.PRICE.juros - r.tabelas.SAC.juros;
  const col = (k: "SAC" | "PRICE", nome: string, cor: string, desc: string) => {
    const t = r.tabelas[k];
    const ativo = e.sistema === k;
    return (
      <button type="button" onClick={() => escolher(k)} aria-pressed={ativo} className={`rounded-xl border p-3 text-left transition-all ${ativo ? "ring-2 ring-primary bg-primary/5" : "hover:bg-muted/50"}`}>
        <div className="flex items-center justify-between gap-1">
          <span className="flex items-center gap-1.5 text-sm font-bold"><span className="w-3 h-1 rounded-full" style={{ background: cor }} />{nome}</span>
          {ativo && <span className="text-[10px] font-semibold text-primary">usando</span>}
        </div>
        <p className="text-[10.5px] text-muted-foreground mb-1.5">{desc}</p>
        <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-0.5 text-xs tabular-nums">
          <dt className="text-muted-foreground">1ª parcela</dt><dd className="text-right font-bold">{brl0(t.primeira)}</dd>
          <dt className="text-muted-foreground">Última</dt><dd className="text-right font-semibold">{brl0(t.ultima)}</dd>
          <dt className="text-muted-foreground">Juros no total</dt><dd className="text-right font-semibold">{brl0(t.juros)}</dd>
          <dt className="text-muted-foreground">Total pago</dt><dd className="text-right font-semibold">{brl0(t.totalPago)}</dd>
          <dt className="text-muted-foreground">Renda mínima</dt><dd className="text-right font-bold">{brl0(t.rendaMinima)}</dd>
        </dl>
      </button>
    );
  };
  return (
    <div className="rounded-xl border p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Financiamento: SAC x Price</div>
        <div className="text-[11px] text-muted-foreground tabular-nums">{brl0(r.financiadoCorrigido)} · {pct(e.taxaAno)} a.a. · {e.prazoMeses}x</div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {col("SAC", "SAC", "#0ea5e9", "Começa mais alta e cai todo mês")}
        {col("PRICE", "Price", "#f59e0b", "Parcela fixa do início ao fim")}
      </div>
      <svg viewBox={`-2 -4 ${W + 4} ${H + 18}`} className="w-full h-24" role="img" aria-label="Parcela SAC e Price ao longo dos anos">
        <line x1="0" x2={W} y1={H} y2={H} stroke="currentColor" opacity="0.2" />
        <polyline points={linha(r.tabelas.SAC.parcelaNoAno)} fill="none" stroke="#0ea5e9" strokeWidth="2.2" />
        <polyline points={linha(r.tabelas.PRICE.parcelaNoAno)} fill="none" stroke="#f59e0b" strokeWidth="2.2" />
        <text x="0" y={H + 13} fontSize="9" fill="currentColor" opacity="0.6">ano 1</text>
        <text x={W} y={H + 13} fontSize="9" fill="currentColor" opacity="0.6" textAnchor="end">ano {anos}</text>
      </svg>
      <p className="text-[11px] text-muted-foreground">
        {economia > 0 ? <>No SAC o cliente paga <b className="text-foreground">{brl0(economia)} a menos de juros</b>, mas a 1ª parcela é {brl0(r.tabelas.SAC.primeira - r.tabelas.PRICE.primeira)} maior e pede mais renda.</> : "As duas tabelas ficam iguais com juros zero."} Toque numa delas para usar no fluxo.
      </p>
    </div>
  );
}

// Visão do investidor: valorização, capital, revenda nas chaves (com TIR) e aluguel x parcela do banco
function VisaoInvestidor({ e, r }: { e: FluxoEntrada; r: ReturnType<typeof calcularFluxo> }) {
  const v = r.investidor;
  const tir = Number.isFinite(v.tirMes) ? v.tirMes : null;
  const bate = tir !== null && tir >= v.ref;
  const linha = (rot: string, val: React.ReactNode, sub?: React.ReactNode) => (
    <div className="flex items-baseline justify-between gap-3 py-1 border-b border-dashed last:border-0">
      <span className="text-muted-foreground">{rot}</span>
      <span className="text-right">
        <b className="tabular-nums">{val}</b>
        {sub && <span className="block text-[10.5px] text-muted-foreground tabular-nums">{sub}</span>}
      </span>
    </div>
  );
  return (
    <div className="rounded-xl border p-3 space-y-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Visão do investidor</div>
        <span className="text-[10.5px] text-muted-foreground">estimativa · valorização {pct(e.valorizacaoAno)} a.a.</span>
      </div>

      <section>
        <h4 className="text-xs font-bold mb-1">📈 Valorização até as chaves</h4>
        {linha("Hoje (tabela)", brl0(v.valorHoje))}
        {linha(`Na entrega (${mesBonito(e.entrega)})`, brl0(v.valorEntrega), v.limitadoTeto ? `limitado ao teto de ${e.tipoUnidade}` : undefined)}
        {linha("Valorização", `+${brl0(v.valorizacao)}`, `+${pct(v.valorizacaoPct)} em ${r.mesesObra} meses · ≈ ${pct(v.valorizacaoMes)} ao mês`)}
      </section>

      <section>
        <h4 className="text-xs font-bold mb-1">💰 Revendendo nas chaves</h4>
        {linha("Capital do bolso até as chaves", brl0(v.capital), `ato, sinais, mensais e anuais${e.incc > 0 ? " (com INCC)" : ""}`)}
        {linha("Saldo que fica com o banco", brl0(v.saldoBanco))}
        {linha("Recebe na revenda", brl0(v.recebeRevenda), "valor na entrega − saldo do banco")}
        {linha("Lucro", `${v.ganho >= 0 ? "+" : ""}${brl0(v.ganho)}`, `${pct(v.roiCapital)} sobre o capital`)}
        <div className={`mt-2 rounded-lg px-3 py-2 ${bate ? "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300" : "bg-amber-500/10 text-amber-800 dark:text-amber-300"}`}>
          {tir === null ? (
            <span className="text-xs">Sem rentabilidade mensal para calcular (sem capital ou sem prazo de obra).</span>
          ) : (
            <span className="text-xs">
              Rentabilidade ≈ <b className="text-sm tabular-nums">{pct(tir)} ao mês</b> sobre o dinheiro colocado, contando o mês em que cada parcela foi paga.{" "}
              {bate ? `Acima da referência de ${pct(v.ref)} a.m.` : `Abaixo da referência de ${pct(v.ref)} a.m.`}
            </span>
          )}
        </div>
      </section>

      {v.aluguel > 0 && (
        <section>
          <h4 className="text-xs font-bold mb-1">🏠 Alugando depois das chaves</h4>
          {linha("Aluguel estimado", `${brl0(v.aluguel)}/mês`, `${pct(v.aluguelPctValor)} do valor${r.his?.aluguelLimitado ? ` · limitado ao teto de ${e.tipoUnidade}` : ""}`)}
          {v.parcelaBanco > 0 && linha(`1ª parcela do banco (${e.sistema === "PRICE" ? "Price" : "SAC"})`, `${brl0(v.parcelaBanco)}/mês`)}
          {v.parcelaBanco > 0 && linha(v.sobraAluguel >= 0 ? "Sobra por mês" : "Falta por mês", `${v.sobraAluguel >= 0 ? "+" : "−"}${brl0(Math.abs(v.sobraAluguel))}`, v.sobraAluguel >= 0 ? "o aluguel paga a parcela" : e.sistema === "SAC" ? "no SAC a parcela cai todo mês" : undefined)}
          {linha("Aluguel sobre o capital", `${pct(v.rendaCapital)} ao mês`, `${brl0(v.aluguel)} ÷ ${brl0(v.capital)}`)}
        </section>
      )}
    </div>
  );
}

function Bloco({ titulo, cor, children, direita }: { titulo: string; cor?: string; children: React.ReactNode; direita?: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-card/60 p-3.5 space-y-3">
      <div className="flex items-center gap-2">
        {cor && <span className={`w-2.5 h-2.5 rounded-full ${cor}`} aria-hidden />}
        <h3 className="text-sm font-semibold flex-1">{titulo}</h3>
        {direita}
      </div>
      {children}
    </section>
  );
}

type Salva = { id: string; nome: string; lead_id: string | null; dados: FluxoEntrada; updated_at: string };

export function FluxoObraModule() {
  const { leads } = useLeads();
  const [e, setE] = useState<FluxoEntrada>(() => {
    try {
      const r = localStorage.getItem(RASCUNHO);
      if (r) return normalizarEntrada(JSON.parse(r));
    } catch {
      /* sem rascunho */
    }
    return { ...FLUXO_PADRAO, inicio: mesAtual(), entrega: somarMeses(mesAtual(), 36) };
  });
  const [leadId, setLeadId] = useState<string | null>(null);
  const [buscaLead, setBuscaLead] = useState("");
  const [salvas, setSalvas] = useState<Salva[]>([]);
  const [salvaId, setSalvaId] = useState<string | null>(null);
  const [verTabela, setVerTabela] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [restr, setRestr] = useState<Restricoes>({});
  const [opcoes, setSugestoesFluxo] = useState<Sugestao[] | null>(null);
  const [modo, setModo] = useState<"montar" | "colar" | "sugerir">("montar");
  const [comTabelas, setComTabelas] = useState(true);
  // tetos de HIS/HMP editáveis (a Prefeitura muda todo janeiro); versaoTetos força recalcular
  const [versaoTetos, setVersaoTetos] = useState(0);
  const [editarTetos, setEditarTetos] = useState(false);
  const [rascTetos, setRascTetos] = useState<TetosHIS>(TETOS_HIS);
  useEffect(() => {
    (async () => {
      const { data } = await (supabase as any).from("fluxo_tetos").select("dados").maybeSingle();
      if (data?.dados) {
        definirTetos(data.dados);
        setVersaoTetos((v) => v + 1);
      }
    })();
  }, []);
  const salvarTetos = async (t: TetosHIS | null) => {
    definirTetos(t);
    setVersaoTetos((v) => v + 1);
    const { error } = t
      ? await (supabase as any).from("fluxo_tetos").upsert({ dados: t, updated_at: new Date().toISOString() })
      : await (supabase as any).from("fluxo_tetos").delete().eq("user_id", (await supabase.auth.getUser()).data.user?.id ?? "");
    if (error) toast.error("Não consegui salvar os tetos", { description: error.message });
    else toast.success(t ? "Tetos de HIS/HMP salvos" : "Voltei aos tetos de 2026");
    setEditarTetos(false);
  };
  const [maisOpcoes, setMaisOpcoes] = useState(false);
  const [textoColado, setTextoColado] = useState("");
  const [leitura, setLeitura] = useState<ReturnType<typeof lerFluxoTexto> | null>(null);
  const montarDoTexto = () => {
    const l = lerFluxoTexto(textoColado, e);
    setLeitura(l);
    if (!l.achou.length) return toast.error("Não encontrei parcelas nesse texto.");
    setE(l.entrada);
    setSalvaId(null);
    toast.success("Fluxo montado a partir do texto. Confira na aba Montar.");
  };
  const setR = (k: keyof Restricoes, v: number) => setRestr((x) => ({ ...x, [k]: v > 0 ? v : null }));
  const sugerir = () => setSugestoesFluxo(sugerirFluxos(e, restr));
  const usar = (s: Sugestao) => {
    setE(s.entrada);
    toast.success(`Fluxo "${s.nome}" aplicado. Ajuste o que quiser nos campos.`);
  };
  const set = <K extends keyof FluxoEntrada>(k: K, v: FluxoEntrada[K]) => setE((x) => ({ ...x, [k]: v }));

  useEffect(() => {
    try {
      localStorage.setItem(RASCUNHO, JSON.stringify(e));
    } catch {
      /* segue */
    }
  }, [e]);

  const carregarSalvas = async () => {
    const { data } = await (supabase as any).from("fluxo_simulacoes").select("id, nome, lead_id, dados, updated_at").order("updated_at", { ascending: false }).limit(50);
    setSalvas((data as Salva[]) || []);
  };
  useEffect(() => {
    carregarSalvas();
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const r = useMemo(() => calcularFluxo(e), [e, versaoTetos]);
  const lead = leadId ? leads.find((l) => l.id === leadId) : null;
  const sugestoes = useMemo(() => {
    const q = buscaLead.trim().toLowerCase();
    if (q.length < 2) return [];
    return leads.filter((l) => l.nome?.toLowerCase().includes(q) || String(l.telefone || "").includes(q)).slice(0, 6);
  }, [buscaLead, leads]);

  const nomeSimulacao = () => [e.projeto, e.unidade, lead?.nome].filter(Boolean).join(" · ") || `Fluxo ${brl0(e.valor)}`;

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(textoWhatsApp(e, r, { tabelas: comTabelas }));
      toast.success("Fluxo copiado. É só colar no WhatsApp.");
    } catch {
      toast.error("Não consegui copiar. Selecione o texto da prévia e copie com Ctrl+C.");
    }
  };

  const salvar = async (noLead: boolean) => {
    setSalvando(true);
    try {
      const reg = { nome: nomeSimulacao(), lead_id: leadId, dados: e, updated_at: new Date().toISOString() };
      const q = (supabase as any).from("fluxo_simulacoes");
      const { data, error } = salvaId ? await q.update(reg).eq("id", salvaId).select("id").single() : await q.insert(reg).select("id").single();
      if (error) throw error;
      setSalvaId(data.id);
      if (noLead && leadId) {
        await supabase.from("lead_timeline").insert({ lead_id: leadId, type: "note", title: `Fluxo de pagamento: ${[e.projeto, e.unidade].filter(Boolean).join(" · ") || brl0(e.valor)}`, description: textoWhatsApp(e, r).replace(/[*_]/g, ""), author: "Inmovya" } as any);
      }
      toast.success(noLead && leadId ? `Salvo e anotado no histórico de ${lead?.nome}` : "Simulação salva");
      carregarSalvas();
    } catch (err: any) {
      toast.error("Não consegui salvar", { description: err?.message });
    } finally {
      setSalvando(false);
    }
  };

  const abrir = (s: Salva) => {
    setE(normalizarEntrada(s.dados));
    setLeadId(s.lead_id);
    setSalvaId(s.id);
    toast.success(`Aberto: ${s.nome}`);
  };
  const apagar = async (s: Salva) => {
    await (supabase as any).from("fluxo_simulacoes").delete().eq("id", s.id);
    if (salvaId === s.id) setSalvaId(null);
    carregarSalvas();
  };
  const novo = () => {
    setE({ ...FLUXO_PADRAO, inicio: mesAtual(), entrega: somarMeses(mesAtual(), 36) });
    setLeadId(null);
    setSalvaId(null);
  };

  const imprimir = () => {
    const w = window.open("", "_blank");
    if (!w) return toast.error("O navegador bloqueou a janela. Libere pop-ups para o Inmovya.");
    w.document.write(htmlRelatorioFluxo(e, r, lead?.nome));
    w.document.close();
  };

  const fatias = [
    { k: "ato", rot: "Ato", v: e.atoPct, cor: COR.ato },
    { k: "sinal", rot: "Sinais", v: e.sinaisPct || 0, cor: COR.sinal },
    { k: "mensal", rot: "Mensais", v: e.mensaisPct, cor: COR.mensal },
    { k: "interm", rot: e.intermPeriodo === "semestral" ? "Semestrais" : "Anuais", v: e.intermPct, cor: COR.interm },
    { k: "chaves", rot: "Chaves", v: e.chavesPct, cor: COR.chaves },
    { k: "fin", rot: "Financiamento", v: r.financiadoPct, cor: COR.fin },
  ].filter((f) => f.v > 0);

  // maior desembolso de um mês (para o gráfico de barras)
  const maxMes = Math.max(1, ...r.porMes.map((m) => m.corrigido));

  return (
    <div className="space-y-4 max-w-6xl">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Calculator className="w-6 h-6 text-primary" /> Calculadora de fluxo
          </h1>
          <p className="text-sm text-muted-foreground">Monte o fluxo de pagamento da obra e mande pronto para o cliente.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" className="gap-1.5 rounded-full" onClick={novo}>
            <RotateCcw className="w-4 h-4" /> Novo
          </Button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] items-start">
        {/* ---------- formulário ---------- */}
        <div className="space-y-3 min-w-0">
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted/60 p-1" role="tablist" aria-label="Como montar o fluxo">
            {([
              ["montar", "Montar", Calculator],
              ["colar", "Colar texto", ClipboardPaste],
              ["sugerir", "Sugerir", Sparkles],
            ] as const).map(([v, rot, Ic]) => (
              <button key={v} type="button" role="tab" aria-selected={modo === v} onClick={() => setModo(v)} className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-semibold transition-colors ${modo === v ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
                <Ic className="w-4 h-4" /> {rot}
              </button>
            ))}
          </div>

          {modo === "colar" && (
            <section className="rounded-xl border bg-card/60 p-3.5 space-y-3">
              <p className="text-xs text-muted-foreground">Cole o fluxo como você manda para o cliente (ato, sinais, mensais, anuais, chaves, financiamento, valor total). Datas como "entrega dez/2029" ou "(jan/2027 a abr/2029)" também são lidas.</p>
              <Textarea value={textoColado} onChange={(x) => setTextoColado(x.target.value)} rows={9} className="font-mono text-[12.5px]" placeholder={"Ato de R$ 23.016,00 (6,00%)\n5 sinais de R$ 5.800,00 (1,51% cada), total de R$ 29.000,00 (7,56%)\n28 mensais de R$ 1.400,00 …\n2 anuais de R$ 16.192,00 …\n\nFinanciamento bancário: R$ 260.000,00\nValor total do imóvel: R$ 383.600,00"} />
              <Button className="w-full gap-1.5 rounded-full" disabled={!textoColado.trim()} onClick={montarDoTexto}>
                <Wand2 className="w-4 h-4" /> Montar fluxo
              </Button>
              {leitura && (
                <div className="space-y-1.5 text-xs">
                  {leitura.achou.length > 0 && <p className="text-emerald-700 dark:text-emerald-300">✓ Entendi: {leitura.achou.join(" · ")}</p>}
                  {leitura.conferencia && <p className="flex gap-1 text-amber-700 dark:text-amber-300"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" /> {leitura.conferencia}</p>}
                  {leitura.naoEntendi.length > 0 && <p className="text-muted-foreground">Ignorei: {leitura.naoEntendi.join(" · ")}</p>}
                </div>
              )}
            </section>
          )}

          {modo === "sugerir" && (
            <section className="rounded-xl border bg-card/60 p-3.5 space-y-3">
              <p className="text-xs text-muted-foreground">Preencha só o que souber do cliente. Usa o valor e as datas do imóvel (aba Montar).</p>
                <div className="grid grid-cols-2 gap-2">
                  <CampoNumero opcional label="Tem para o ato" valor={restr.atoValor || 0} onChange={(v) => setR("atoValor", v)} sufixo="R$" />
                  <CampoNumero opcional label="ou ato fixo de" valor={restr.atoPct || 0} onChange={(v) => setR("atoPct", v)} sufixo="%" casas={4} />
                  <CampoNumero opcional label="Aguenta por mês" valor={restr.mensalMax || 0} onChange={(v) => setR("mensalMax", v)} sufixo="R$" passo={100} />
                  <CampoNumero opcional label="Anual de até" valor={restr.anualMax || 0} onChange={(v) => setR("anualMax", v)} sufixo="R$" dica="13º, PLR, FGTS…" />
                  <CampoNumero opcional label="Renda do cliente" valor={restr.renda || 0} onChange={(v) => setR("renda", v)} sufixo="R$" passo={500} dica="Para aprovar no banco" />
                  <div className="grid grid-cols-2 gap-2">
                    <CampoNumero opcional label="Obra mín." valor={restr.obraMin || 0} onChange={(v) => setR("obraMin", v)} sufixo="%" passo={5} />
                    <CampoNumero opcional label="Obra máx." valor={restr.obraMax || 0} onChange={(v) => setR("obraMax", v)} sufixo="%" passo={5} />
                  </div>
                </div>
                <Button className="w-full gap-1.5 rounded-full" onClick={sugerir}>
                  <Sparkles className="w-4 h-4" /> Sugerir fluxos
                </Button>
                {opcoes && opcoes.length === 0 && (
                  <p className="rounded-lg bg-amber-500/10 border border-amber-400/40 p-2.5 text-xs">Nenhuma combinação cabe nesses limites. Tente aumentar o que ele aguenta por mês ou a anual, ou diminuir a obra mínima.</p>
                )}
                {opcoes && opcoes.length > 0 && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {opcoes.map((s) => (
                      <article key={s.id} className="rounded-xl border bg-background/80 p-3 space-y-2 flex flex-col">
                        <div>
                          <h4 className="text-sm font-bold">{s.nome}</h4>
                          <p className="text-[11px] text-muted-foreground leading-snug">{s.porque}</p>
                        </div>
                        <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
                          <div className={COR.ato} style={{ width: `${s.entrada.atoPct}%` }} />
                          <div className={COR.mensal} style={{ width: `${s.entrada.mensaisPct}%` }} />
                          <div className={COR.interm} style={{ width: `${s.entrada.intermPct}%` }} />
                          <div className={COR.chaves} style={{ width: `${s.entrada.chavesPct}%` }} />
                        </div>
                        <dl className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-xs tabular-nums">
                          <dt className="text-muted-foreground">Ato</dt>
                          <dd className="text-right font-semibold">{brl0(s.res.ato.total)} <span className="font-normal text-muted-foreground">({pct(s.entrada.atoPct)})</span></dd>
                          <dt className="text-muted-foreground">Mensais</dt>
                          <dd className="text-right font-semibold">{s.res.mensal.qtd}x {brl0(s.res.mensal.parcela)}</dd>
                          <dt className="text-muted-foreground">Anuais</dt>
                          <dd className="text-right font-semibold">{s.res.interm.qtd ? `${s.res.interm.qtd}x ${brl0(s.res.interm.parcela)}` : "—"}</dd>
                          <dt className="text-muted-foreground">Obra / banco</dt>
                          <dd className="text-right font-semibold">{pct(s.res.obraPct)} / {pct(s.res.financiadoPct)}</dd>
                          <dt className="text-muted-foreground">Renda p/ banco</dt>
                          <dd className="text-right font-semibold">≈ {brl0(s.res.financiamento.rendaMinima)}</dd>
                        </dl>
                        {s.alertas.map((a) => (
                          <p key={a} className="flex gap-1 text-[11px] text-amber-700 dark:text-amber-300">
                            <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" /> {a}
                          </p>
                        ))}
                        <Button size="sm" variant="outline" className="mt-auto rounded-full" onClick={() => { usar(s); setModo("montar"); }}>
                          Usar este fluxo
                        </Button>
                      </article>
                    ))}
                  </div>
                )}
            </section>
          )}

          {modo === "montar" && (
            <>
          <Bloco titulo="Imóvel">
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-muted-foreground">Projeto</span>
                <Input value={e.projeto} onChange={(x) => set("projeto", x.target.value)} placeholder="Ex.: Sarutaia 45" className="h-9" />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-muted-foreground">Unidade</span>
                <Input value={e.unidade} onChange={(x) => set("unidade", x.target.value)} placeholder="Ex.: Apto 52 · 2 dorms" className="h-9" />
              </label>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_8.5rem] gap-2">
              <CampoNumero label="Valor do imóvel (tabela)" valor={e.valor} onChange={(v) => set("valor", v)} sufixo="R$" passo={10000} />
              <label className="block space-y-1">
                <span className="text-xs font-medium text-muted-foreground">Tipo de unidade</span>
                <select value={e.tipoUnidade || "mercado"} onChange={(x) => set("tipoUnidade", x.target.value as TipoUnidade)} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
                  <option value="mercado">Mercado</option>
                  <option value="HIS-1">HIS-1</option>
                  <option value="HIS-2">HIS-2</option>
                  <option value="HMP">HMP</option>
                </select>
              </label>
            </div>
            {faixaHIS(e.tipoUnidade) && (
              <div className="flex items-center gap-2 -mt-0.5">
                <span className="text-xs font-medium text-muted-foreground">Compra como</span>
                <div className="flex rounded-full bg-muted p-0.5 text-xs">
                  {(["morador", "investidor"] as const).map((c) => (
                    <button key={c} type="button" onClick={() => set("compraComo", c)} className={`rounded-full px-3 py-1 font-medium ${(e.compraComo || "morador") === c ? "bg-background shadow-sm" : "text-muted-foreground"}`}>
                      {c === "morador" ? "Morador (família da faixa)" : "Investidor"}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {faixaHIS(e.tipoUnidade) && (
              <p className="text-[11px] text-muted-foreground -mt-1">
                Teto {e.tipoUnidade} ({TETOS_HIS.ano}): imóvel até <b className={r.his?.acimaTeto ? "text-red-600" : "text-foreground"}>{brl(faixaHIS(e.tipoUnidade)!.teto)}</b> · renda familiar até <b className="text-foreground">{brl0(faixaHIS(e.tipoUnidade)!.renda)}</b>/mês ·{" "}
                <button type="button" className="text-primary hover:underline" onClick={() => { setRascTetos(JSON.parse(JSON.stringify(TETOS_HIS))); setEditarTetos(true); }}>
                  editar tetos
                </button>
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <CampoMes label="Mês do ato" valor={e.inicio} onChange={(v) => set("inicio", v)} />
              <CampoMes label="Entrega das chaves" valor={e.entrega} onChange={(v) => set("entrega", v)} dica={r.mesesObra > 0 ? `${r.mesesObra} meses de obra` : undefined} />
            </div>
            <div className="relative">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-muted-foreground flex items-center gap-1">
                  <UserRound className="w-3.5 h-3.5" /> Cliente (opcional)
                </span>
                {lead ? (
                  <div className="flex items-center gap-2 rounded-md border px-3 h-9 text-sm">
                    <span className="flex-1 truncate font-medium">{lead.nome}</span>
                    <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setLeadId(null)}>
                      trocar
                    </button>
                  </div>
                ) : (
                  <Input value={buscaLead} onChange={(x) => setBuscaLead(x.target.value)} placeholder="Buscar lead pelo nome ou telefone…" className="h-9" />
                )}
              </label>
              {!lead && sugestoes.length > 0 && (
                <ul className="absolute z-20 mt-1 w-full rounded-lg border bg-popover shadow-lg overflow-hidden">
                  {sugestoes.map((l) => (
                    <li key={l.id}>
                      <button
                        type="button"
                        className="w-full text-left px-3 py-2 text-sm hover:bg-muted"
                        onClick={() => {
                          setLeadId(l.id);
                          setBuscaLead("");
                        }}
                      >
                        {l.nome} <span className="text-xs text-muted-foreground">{l.status}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Bloco>

          <section className="rounded-xl border bg-card/60 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Parcelas</h3>
              <div className="flex rounded-full bg-muted p-0.5 text-[11px]">
                {(["anual", "semestral"] as const).map((p) => (
                  <button key={p} type="button" onClick={() => set("intermPeriodo", p)} className={`rounded-full px-2.5 py-0.5 font-medium ${e.intermPeriodo === p ? "bg-background shadow-sm" : "text-muted-foreground"}`}>
                    {p === "anual" ? "Anuais" : "Semestrais"}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 px-2.5 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
              <span>Cada parcela</span><span className="hidden sm:block">Total</span><span>% do imóvel</span>
            </div>
            <LinhaParcela cor={COR.ato} nome="Ato" sub={mesBonito(e.inicio)} qtd={1} qtdFixa parcela={r.ato.total} total={r.ato.total} pctV={e.atoPct} valor={e.valor} onPct={(v) => set("atoPct", v)} />
            <LinhaParcela cor={COR.sinal} nome="Sinais" sub={r.sinais.qtd ? `${mesBonito(r.sinais.primeira!)} a ${mesBonito(r.sinais.ultima!)}` : "mensais logo após o ato"} qtd={e.sinaisQtd} parcela={r.sinais.parcela} total={r.sinais.total} pctV={e.sinaisPct} valor={e.valor} onQtd={(q) => set("sinaisQtd", q)} onPct={(v) => setE((x) => ({ ...x, sinaisPct: v, sinaisQtd: v > 0 && !x.sinaisQtd ? 1 : x.sinaisQtd }))} />
            <LinhaParcela cor={COR.mensal} nome="Mensais" sub={r.mensal.qtd ? `${mesBonito(r.mensal.primeira!)} a ${mesBonito(r.mensal.ultima!)}` : ""} qtd={e.mensaisQtd || r.mensal.qtd} auto={!e.mensaisQtd} onAuto={() => set("mensaisQtd", 0)} parcela={r.mensal.parcela} total={r.mensal.total} pctV={e.mensaisPct} valor={e.valor} onQtd={(q) => set("mensaisQtd", q)} onPct={(v) => set("mensaisPct", v)} />
            <LinhaParcela cor={COR.interm} nome={e.intermPeriodo === "semestral" ? "Semestrais" : "Anuais"} sub={r.interm.meses.map(mesBonito).join(", ")} qtd={e.intermQtd} parcela={r.interm.parcela} total={r.interm.total} pctV={e.intermPct} valor={e.valor} qtdReal={r.interm.qtd} onQtd={(q) => set("intermQtd", q)} onPct={(v) => setE((x) => ({ ...x, intermPct: v, intermQtd: v > 0 && !x.intermQtd ? 1 : x.intermQtd }))} />
            <LinhaParcela cor={COR.chaves} nome="Chaves" sub={mesBonito(e.entrega)} qtd={1} qtdFixa parcela={r.chaves} total={r.chaves} pctV={e.chavesPct} valor={e.valor} onPct={(v) => set("chavesPct", v)} />
            <div className="flex items-center gap-2 rounded-lg bg-muted/50 px-2.5 py-2.5 text-sm">
              <span className={`w-2.5 h-2.5 rounded-full ${COR.fin}`} />
              <span className="flex-1 font-semibold">Financiamento <span className="text-xs font-normal text-muted-foreground">na entrega · o que sobra</span></span>
              <span className="font-bold tabular-nums">{brl(r.financiado)}</span>
              <span className="w-16 text-right tabular-nums">{pct(r.financiadoPct)}</span>
            </div>
            <div className="flex justify-between border-t pt-2 text-sm font-semibold tabular-nums">
              <span>Total na obra</span>
              <span>{brl(r.obraTotal)} · {pct(r.obraPct)}</span>
            </div>
          </section>

          <details className="rounded-xl border bg-card/60 p-3.5 group" open={maisOpcoes} onToggle={(x) => setMaisOpcoes((x.target as HTMLDetailsElement).open)}>
            <summary className="cursor-pointer text-sm font-semibold list-none flex items-center gap-2">
              <ChevronDown className="w-4 h-4 transition-transform group-open:rotate-180" /> Mais opções
              <span className="text-xs font-normal text-muted-foreground">datas · INCC · banco · investidor</span>
            </summary>
            <div className="mt-3 space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <CampoNumero label="1ª mensal após o ato" valor={e.mensaisInicio} onChange={(v) => set("mensaisInicio", Math.max(0, Math.round(v)))} sufixo="mês" casas={0} dica={e.sinaisQtd ? "Nunca antes do último sinal" : undefined} />
                <CampoMes label="Pagar obra até" valor={e.mensaisAte} onChange={(v) => set("mensaisAte", v)} dica={e.mensaisAte ? "" : "Vazio = até o mês antes das chaves"} />
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-muted-foreground">Mês da 1ª {e.intermPeriodo === "semestral" ? "semestral" : "anual"}</span>
                  <select value={e.intermMes} onChange={(x) => set("intermMes", Number(x.target.value))} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
                    {["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"].map((m, i) => (
                      <option key={m} value={i + 1}>{m}</option>
                    ))}
                  </select>
                </label>
                <div className="space-y-1">
                  <span className="text-xs font-medium text-muted-foreground flex items-center justify-between">INCC na obra <Switch checked={e.incc > 0} onCheckedChange={(v) => set("incc", v ? 6 : 0)} aria-label="Usar correção INCC" /></span>
                  {e.incc > 0 ? <CampoNumero label="" valor={e.incc} onChange={(v) => set("incc", Math.max(0, v))} sufixo="% a.a." /> : <p className="text-[11px] text-muted-foreground pt-1">Desligado: valores de tabela.</p>}
                </div>
              </div>
              <div>
                <h4 className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground mb-1.5">Financiamento</h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <CampoNumero label="Juros" valor={e.taxaAno} onChange={(v) => set("taxaAno", v)} sufixo="% a.a." passo={0.25} />
                  <CampoNumero label="Prazo" valor={e.prazoMeses} onChange={(v) => set("prazoMeses", Math.max(1, Math.round(v)))} sufixo="meses" casas={0} passo={12} min={1} />
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-muted-foreground">Sistema</span>
                    <select value={e.sistema} onChange={(x) => set("sistema", x.target.value as any)} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
                      <option value="SAC">SAC</option>
                      <option value="PRICE">Price</option>
                    </select>
                  </label>
                  <CampoNumero label="Usa até" valor={e.comprometimento} onChange={(v) => set("comprometimento", v)} sufixo="% renda" passo={1} />
                </div>
              </div>
              <div>
                <h4 className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground mb-1.5">Investidor</h4>
                <div className="grid grid-cols-2 gap-2">
                  <CampoNumero label="Valorização até a entrega" valor={e.valorizacaoAno} onChange={(v) => set("valorizacaoAno", v)} sufixo="% a.a." />
                  <CampoNumero label="Aluguel estimado" valor={e.aluguelPct} onChange={(v) => set("aluguelPct", v)} sufixo="%/mês" passo={0.05} />
                  <CampoNumero label="Referência de rentabilidade" valor={e.refMensal ?? 1} onChange={(v) => set("refMensal", v)} sufixo="% a.m." passo={0.1} />
                </div>
              </div>
            </div>
          </details>
            </>
          )}
        </div>

        {/* ---------- resultado ---------- */}
        <div className="space-y-3 min-w-0 lg:sticky lg:top-24">
          <section className="rounded-2xl border bg-card p-4 space-y-4 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-semibold truncate">{[e.projeto, e.unidade].filter(Boolean).join(" · ") || "Fluxo de pagamento"}</h2>
                <p className="text-xs text-muted-foreground">
                  {brl0(e.valor)} · entrega {mesBonito(e.entrega)} · {r.mesesObra} meses de obra{lead ? ` · ${lead.nome}` : ""}
                </p>
              </div>
            </div>

            {/* barra da composição */}
            <div>
              <div className="flex h-4 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label="Composição do pagamento">
                {fatias.map((f) => (
                  <div key={f.k} className={f.cor} style={{ width: `${Math.min(100, f.v)}%` }} title={`${f.rot}: ${pct(f.v)}`} />
                ))}
              </div>
              <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                {fatias.map((f) => (
                  <span key={f.k} className="inline-flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full ${f.cor}`} />
                    {f.rot} <b className="tabular-nums">{pct(f.v)}</b>
                  </span>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-muted/60 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Na obra</div>
                <div className="text-lg font-extrabold tabular-nums">{brl0(r.obraTotal)}</div>
                <div className="text-xs text-muted-foreground tabular-nums">{pct(r.obraPct)}{e.incc > 0 ? ` · corrigido ≈ ${brl0(r.obraCorrigido)}` : ""}</div>
              </div>
              <div className="rounded-xl bg-muted/60 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Financiamento</div>
                <div className="text-lg font-extrabold tabular-nums">{brl0(e.incc > 0 ? r.financiadoCorrigido : r.financiado)}</div>
                <div className="text-xs text-muted-foreground tabular-nums">{pct(r.financiadoPct)} na entrega</div>
              </div>
              <div className="rounded-xl bg-muted/60 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Mensal na obra</div>
                <div className="text-lg font-extrabold tabular-nums">{r.mensal.qtd ? brl0(r.mensal.parcela) : "—"}</div>
                <div className="text-xs text-muted-foreground">{r.mensal.qtd ? `${r.mensal.qtd} parcelas` : "sem mensais"}</div>
              </div>
              <div className="rounded-xl bg-muted/60 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">1ª parcela do banco</div>
                <div className="text-lg font-extrabold tabular-nums">{r.financiamento.primeira ? brl0(r.financiamento.primeira) : "—"}</div>
                <div className="text-xs text-muted-foreground tabular-nums">{r.financiamento.primeira ? `renda mínima ≈ ${brl0(r.financiamento.rendaMinima)}` : "financia 0%"}</div>
              </div>
            </div>

            {r.his && (
              <div className={`rounded-lg border p-3 text-xs space-y-1.5 ${r.his.acimaTeto || (!r.his.investidor && (e.sistema === "PRICE" ? !r.his.rendaPrice : !r.his.rendaSac)) ? "border-red-400/50 bg-red-500/10" : "border-sky-400/40 bg-sky-500/10"}`}>
                <div className="flex items-center gap-1.5 font-semibold text-sm"><ShieldAlert className="w-4 h-4" /> Ressalva {r.his.tipo}{r.his.investidor ? " · investidor" : ""}</div>
                <p className="text-muted-foreground">{r.his.ressalva}</p>
                {r.his.investidor ? (
                  <ul className="grid gap-0.5">
                    <li>{r.his.acimaTeto ? "✗" : "✓"} Valor do imóvel {r.his.acimaTeto ? "acima" : "dentro"} do teto ({brl0(e.valor)} de {brl0(r.his.teto)})</li>
                    {r.his.regrasInvestidor.map((x) => <li key={x}>• {x}</li>)}
                    {r.his.aluguelLimitado && <li className="font-semibold">• O aluguel estimado foi limitado a {brl0(r.his.aluguelMax)}/mês.</li>}
                  </ul>
                ) : (
                <ul className="grid gap-0.5">
                  <li>{r.his.acimaTeto ? "✗" : "✓"} Valor do imóvel {r.his.acimaTeto ? "acima" : "dentro"} do teto ({brl0(e.valor)} de {brl0(r.his.teto)})</li>
                  {r.financiado > 0 && (
                    <>
                      <li>{r.his.rendaSac ? "✓" : "✗"} SAC: banco pede renda ≈ {brl0(r.tabelas.SAC.rendaMinima)} {r.his.rendaSac ? "(cabe na faixa)" : `(passa de ${brl0(r.his.rendaMax)})`}</li>
                      <li>{r.his.rendaPrice ? "✓" : "✗"} Price: banco pede renda ≈ {brl0(r.tabelas.PRICE.rendaMinima)} {r.his.rendaPrice ? "(cabe na faixa)" : `(passa de ${brl0(r.his.rendaMax)})`}</li>
                    </>
                  )}
                </ul>
                )}
                <p className="text-[10.5px] text-muted-foreground">Os tetos mudam todo janeiro (salário mínimo e INCC). A família precisa comprovar a renda da faixa.</p>
              </div>
            )}

            {r.avisos.length > 0 && (
              <div className="rounded-lg border border-amber-400/50 bg-amber-500/10 p-3 text-xs space-y-1">
                {r.avisos.map((a) => (
                  <p key={a} className="flex gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" /> {a}
                  </p>
                ))}
              </div>
            )}

            {/* desembolso mês a mês */}
            {r.porMes.length > 0 && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-semibold text-muted-foreground">Quanto sai por mês</span>
                  <span className="text-[11px] text-muted-foreground">{mesBonito(r.porMes[0].mes)} → {mesBonito(r.porMes[r.porMes.length - 1].mes)}</span>
                </div>
                <div className="flex h-20 items-end gap-px" role="img" aria-label="Desembolso por mês">
                  {r.porMes.map((m) => {
                    const cor = m.tipos.includes("Ato") ? COR.ato : m.tipos.includes("Sinal") ? COR.sinal : m.tipos.includes("Chaves") ? COR.chaves : m.tipos.includes("Intermediária") ? COR.interm : COR.mensal;
                    return <div key={m.mes} className={`flex-1 min-w-[2px] rounded-t-sm ${cor}`} style={{ height: `${Math.max(3, (m.corrigido / maxMes) * 100)}%` }} title={`${mesBonito(m.mes)}: ${brl(m.corrigido)} (${m.tipos.join(" + ")})`} />;
                  })}
                </div>
              </div>
            )}

            {r.financiado > 0 && <TabelasBanco e={e} r={r} escolher={(sis) => set("sistema", sis)} />}

            <VisaoInvestidor e={e} r={r} />

            <div className="flex flex-wrap gap-2">
              <Button className="gap-1.5 rounded-full" onClick={copiar}>
                <Copy className="w-4 h-4" /> Copiar para WhatsApp
              </Button>
              <Button variant="outline" className="gap-1.5 rounded-full" onClick={imprimir}>
                <Printer className="w-4 h-4" /> Imprimir / PDF
              </Button>
              <Button variant="outline" className="gap-1.5 rounded-full" disabled={salvando} onClick={() => salvar(false)}>
                <Save className="w-4 h-4" /> {salvaId ? "Salvar alterações" : "Salvar"}
              </Button>
              {lead && (
                <Button variant="outline" className="gap-1.5 rounded-full" disabled={salvando} onClick={() => salvar(true)}>
                  <UserRound className="w-4 h-4" /> Salvar no lead
                </Button>
              )}
            </div>

            <details className="rounded-lg bg-muted/40 p-3 text-sm">
              <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">Prévia do texto para o cliente</summary>
              <label className="mt-2 flex items-center gap-2 text-xs">
                <Switch checked={comTabelas} onCheckedChange={setComTabelas} aria-label="Incluir SAC e Price no texto" /> Incluir a simulação SAC e Price no texto
              </label>
              <pre className="mt-2 whitespace-pre-wrap font-sans text-[13px] leading-relaxed">{textoWhatsApp(e, r, { tabelas: comTabelas })}</pre>
            </details>
          </section>

          <section className="rounded-xl border bg-card/60">
            <button type="button" className="w-full flex items-center justify-between px-3.5 py-2.5 text-sm font-semibold" onClick={() => setVerTabela((v) => !v)} aria-expanded={verTabela}>
              Parcela por parcela ({r.parcelas.length})
              <span className="text-xs text-muted-foreground font-normal">{verTabela ? "esconder" : "ver"}</span>
            </button>
            {verTabela && (
              <div className="max-h-96 overflow-auto border-t">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">Mês</th>
                      <th className="text-left font-medium px-3 py-2">Parcela</th>
                      <th className="text-right font-medium px-3 py-2">Valor</th>
                      {e.incc > 0 && <th className="text-right font-medium px-3 py-2">Corrigido</th>}
                      <th className="text-right font-medium px-3 py-2">Acumulado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.parcelas.map((p, i) => (
                      <tr key={i} className="border-t">
                        <td className="px-3 py-1.5 whitespace-nowrap">{mesBonito(p.mes)}</td>
                        <td className="px-3 py-1.5">{p.tipo}{p.tipo === "Mensal" || p.tipo === "Intermediária" ? ` ${p.n}` : ""}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{brl(p.valor)}</td>
                        {e.incc > 0 && <td className="px-3 py-1.5 text-right tabular-nums">{brl(p.corrigido)}</td>}
                        <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">{brl(p.acumulado)}</td>
                      </tr>
                    ))}
                    <tr className="border-t bg-muted/40 font-semibold">
                      <td className="px-3 py-2" colSpan={2}>Financiamento ({mesBonito(e.entrega)})</td>
                      <td className="px-3 py-2 text-right tabular-nums">{brl(r.financiado)}</td>
                      {e.incc > 0 && <td className="px-3 py-2 text-right tabular-nums">{brl(r.financiadoCorrigido)}</td>}
                      <td />
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {salvas.length > 0 && (
            <section className="rounded-xl border bg-card/60 p-3.5 space-y-2">
              <h3 className="text-sm font-semibold flex items-center gap-1.5">
                <FolderOpen className="w-4 h-4" /> Simulações salvas
              </h3>
              <ul className="space-y-1 max-h-60 overflow-y-auto">
                {salvas.map((s) => (
                  <li key={s.id} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${salvaId === s.id ? "bg-primary/10" : "hover:bg-muted"}`}>
                    <button type="button" className="flex-1 min-w-0 text-left" onClick={() => abrir(s)}>
                      <span className="block text-sm font-medium truncate">{s.nome}</span>
                      <span className="block text-[11px] text-muted-foreground">
                        {brl0(Number(s.dados?.valor) || 0)} · {new Date(s.updated_at).toLocaleDateString("pt-BR")}
                      </span>
                    </button>
                    <button type="button" className="p-1.5 text-muted-foreground hover:text-red-600" onClick={() => apagar(s)} aria-label={`Apagar ${s.nome}`}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <p className="text-[11px] text-muted-foreground px-1">Simulação sem valor de proposta. Correção, valorização, aluguel e parcela do banco são estimativas.</p>
        </div>
      </div>
      <Dialog open={editarTetos} onOpenChange={setEditarTetos}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Tetos de HIS e HMP</DialogTitle>
            <DialogDescription>A Prefeitura de São Paulo atualiza todo janeiro. Coloque aqui os valores do decreto novo: ficam salvos na sua conta.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-muted-foreground">Ano</span>
                <Input type="number" min={2020} max={2100} value={rascTetos.ano} onChange={(x) => setRascTetos((t) => ({ ...t, ano: Math.round(Number(x.target.value) || t.ano) }))} className="h-9 tabular-nums" />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-muted-foreground">Decreto / fonte</span>
                <Input value={rascTetos.decreto} onChange={(x) => setRascTetos((t) => ({ ...t, decreto: x.target.value }))} className="h-9" />
              </label>
            </div>
            {(["HIS-1", "HIS-2", "HMP"] as const).map((k) => (
              <div key={k} className="rounded-lg border p-2.5 space-y-1.5">
                <div className="text-sm font-semibold">{k}</div>
                <div className="grid grid-cols-3 gap-1.5">
                  <CampoNumero label="Valor máx. do imóvel" valor={rascTetos.faixas[k].teto} onChange={(v) => setRascTetos((t) => ({ ...t, faixas: { ...t.faixas, [k]: { ...t.faixas[k], teto: v } } }))} sufixo="R$" />
                  <CampoNumero label="Renda familiar máx." valor={rascTetos.faixas[k].renda} onChange={(v) => setRascTetos((t) => ({ ...t, faixas: { ...t.faixas, [k]: { ...t.faixas[k], renda: v } } }))} sufixo="R$" passo={100} />
                  <CampoNumero label="Por pessoa máx." valor={rascTetos.faixas[k].perCapita} onChange={(v) => setRascTetos((t) => ({ ...t, faixas: { ...t.faixas, [k]: { ...t.faixas[k], perCapita: v } } }))} sufixo="R$" passo={10} />
                </div>
              </div>
            ))}
            <div className="flex flex-wrap justify-between gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={() => salvarTetos(null)}>Voltar aos de {TETOS_PADRAO.ano}</Button>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => setEditarTetos(false)}>Cancelar</Button>
                <Button size="sm" onClick={() => salvarTetos(rascTetos)}>Salvar tetos</Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default FluxoObraModule;
