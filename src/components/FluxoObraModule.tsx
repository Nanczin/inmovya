// Calculadora de fluxo de obra: monta o fluxo de pagamento de um imóvel na planta (ato, mensais,
// intermediárias, chaves, financiamento), com INCC estimado, parcela do financiamento e visão do investidor.
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { AlertTriangle, Calculator, ChevronDown, ChevronUp, Copy, Sparkles, FolderOpen, Printer, RotateCcw, Save, Trash2, UserRound } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useLeads } from "@/context/LeadsContext";
import {
  FLUXO_PADRAO,
  brl,
  brl0,
  calcularFluxo,
  mesAtual,
  mesBonito,
  pct,
  somarMeses,
  sugerirFluxos,
  textoWhatsApp,
  type FluxoEntrada,
  type Restricoes,
  type Sugestao,
} from "@/lib/fluxoObra";

const RASCUNHO = "inmovya:fluxo-rascunho";
const COR = {
  ato: "bg-sky-500",
  mensal: "bg-amber-500",
  interm: "bg-violet-500",
  chaves: "bg-emerald-500",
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

// % do valor do imóvel, com o mesmo campo em R$ ao lado (digitar em qualquer um atualiza o outro)
function CampoPct({ label, pctV, valorImovel, onChange, dica }: { label: string; pctV: number; valorImovel: number; onChange: (p: number) => void; dica?: string }) {
  return (
    <div className="space-y-1">
      <div className="grid grid-cols-[1fr_1.4fr] gap-2">
        <CampoNumero label={label} valor={pctV} onChange={onChange} sufixo="%" casas={4} />
        <CampoNumero label="em R$" valor={(valorImovel * pctV) / 100} onChange={(v) => onChange(valorImovel > 0 ? (v / valorImovel) * 100 : 0)} sufixo="R$" />
      </div>
      {dica && <span className="block text-[11px] text-muted-foreground leading-snug">{dica}</span>}
    </div>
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
      if (r) return { ...FLUXO_PADRAO, ...JSON.parse(r) };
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
  const [verSugerir, setVerSugerir] = useState(true);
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

  const r = useMemo(() => calcularFluxo(e), [e]);
  const lead = leadId ? leads.find((l) => l.id === leadId) : null;
  const sugestoes = useMemo(() => {
    const q = buscaLead.trim().toLowerCase();
    if (q.length < 2) return [];
    return leads.filter((l) => l.nome?.toLowerCase().includes(q) || String(l.telefone || "").includes(q)).slice(0, 6);
  }, [buscaLead, leads]);

  const nomeSimulacao = () => [e.projeto, e.unidade, lead?.nome].filter(Boolean).join(" · ") || `Fluxo ${brl0(e.valor)}`;

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(textoWhatsApp(e, r));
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
    setE({ ...FLUXO_PADRAO, ...s.dados });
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
    const esc = (t: string) => t.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
    const linhas = r.parcelas
      .map((p) => `<tr><td>${mesBonito(p.mes)}</td><td>${p.tipo}${p.tipo === "Mensal" || p.tipo === "Intermediária" ? ` ${p.n}` : ""}</td><td>${brl(p.valor)}</td>${e.incc > 0 ? `<td>${brl(p.corrigido)}</td>` : ""}<td>${brl(p.acumulado)}</td></tr>`)
      .join("");
    w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Fluxo de pagamento</title><style>
      body{font:13px/1.45 system-ui,sans-serif;color:#111;margin:28px} h1{font-size:20px;margin:0 0 4px} .sub{color:#555;margin-bottom:16px}
      pre{white-space:pre-wrap;font:inherit;background:#f5f7fa;border-radius:8px;padding:12px} table{border-collapse:collapse;width:100%;margin-top:14px}
      th,td{border-bottom:1px solid #e5e7eb;padding:5px 8px;text-align:left} th{background:#f5f7fa} td:nth-child(n+3){text-align:right;font-variant-numeric:tabular-nums}
      .nota{color:#666;font-size:11px;margin-top:14px}</style></head><body>
      <h1>${esc([e.projeto, e.unidade].filter(Boolean).join(" · ") || "Fluxo de pagamento")}</h1>
      <div class="sub">${lead ? `Cliente: ${esc(lead.nome)} · ` : ""}Simulação de ${new Date().toLocaleDateString("pt-BR")}</div>
      <pre>${esc(textoWhatsApp(e, r).replace(/[*_]/g, ""))}</pre>
      <table><thead><tr><th>Mês</th><th>Parcela</th><th>Valor</th>${e.incc > 0 ? "<th>Corrigido (INCC est.)</th>" : ""}<th>Acumulado</th></tr></thead><tbody>${linhas}</tbody></table>
      <p class="nota">Simulação sem valor de proposta. Valores de financiamento e correção são estimativas e dependem do banco e da incorporadora.</p>
      </body></html>`);
    w.document.close();
    setTimeout(() => w.print(), 300);
  };

  const fatias = [
    { k: "ato", rot: "Ato", v: e.atoPct, cor: COR.ato },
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
          <section className="rounded-xl border-2 border-primary/30 bg-primary/5 p-3.5 space-y-3">
            <button type="button" className="flex w-full items-center gap-2 text-left" onClick={() => setVerSugerir((v) => !v)} aria-expanded={verSugerir}>
              <Sparkles className="w-4 h-4 text-primary" />
              <span className="flex-1">
                <span className="block text-sm font-semibold">Sugerir fluxos</span>
                <span className="block text-[11px] text-muted-foreground">Preencha só o que souber do cliente. Usa o valor e as datas do imóvel abaixo.</span>
              </span>
              <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform ${verSugerir ? "rotate-180" : ""}`} />
            </button>
            {verSugerir && (
              <>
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
                        <Button size="sm" variant="outline" className="mt-auto rounded-full" onClick={() => usar(s)}>
                          Usar este fluxo
                        </Button>
                      </article>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>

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
            <CampoNumero label="Valor do imóvel (tabela)" valor={e.valor} onChange={(v) => set("valor", v)} sufixo="R$" passo={10000} />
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

          <Bloco titulo="Ato / sinal" cor={COR.ato}>
            <CampoPct label="Ato" pctV={e.atoPct} valorImovel={e.valor} onChange={(v) => set("atoPct", v)} />
            <CampoNumero label="Dividir o ato em" valor={e.atoParcelas} onChange={(v) => set("atoParcelas", Math.max(1, Math.round(v)))} sufixo="x" casas={0} min={1} dica={e.atoParcelas > 1 ? `Ato + ${e.atoParcelas - 1} complemento(s) nos meses seguintes. As mensais começam depois.` : "1 = tudo no ato."} />
          </Bloco>

          <Bloco titulo="Mensais (durante a obra)" cor={COR.mensal}>
            <CampoPct label="Total das mensais" pctV={e.mensaisPct} valorImovel={e.valor} onChange={(v) => set("mensaisPct", v)} />
            <div className="grid grid-cols-2 gap-2">
              <CampoNumero label="1ª mensal após o ato" valor={e.mensaisInicio} onChange={(v) => set("mensaisInicio", Math.max(0, Math.round(v)))} sufixo="mês" casas={0} />
              <CampoMes label="Pagar obra até" valor={e.mensaisAte} onChange={(v) => set("mensaisAte", v)} dica={e.mensaisAte ? "" : "Vazio = até o mês antes das chaves"} />
            </div>
            {r.mensal.qtd > 0 && (
              <p className="text-sm">
                <b className="tabular-nums">{r.mensal.qtd}x de {brl(r.mensal.parcela)}</b>{" "}
                <span className="text-muted-foreground">
                  ({mesBonito(r.mensal.primeira!)} a {mesBonito(r.mensal.ultima!)})
                </span>
              </p>
            )}
          </Bloco>

          <Bloco
            titulo="Intermediárias (balões)"
            cor={COR.interm}
            direita={
              <div className="flex rounded-full bg-muted p-0.5 text-xs">
                {(["anual", "semestral"] as const).map((p) => (
                  <button key={p} type="button" onClick={() => set("intermPeriodo", p)} className={`rounded-full px-2.5 py-1 font-medium ${e.intermPeriodo === p ? "bg-background shadow-sm" : "text-muted-foreground"}`}>
                    {p === "anual" ? "Anuais" : "Semestrais"}
                  </button>
                ))}
              </div>
            }
          >
            <CampoPct label="Total das intermediárias" pctV={e.intermPct} valorImovel={e.valor} onChange={(v) => set("intermPct", v)} />
            <div className="grid grid-cols-2 gap-2">
              <CampoNumero label="Quantas" valor={e.intermQtd} onChange={(v) => set("intermQtd", Math.max(0, Math.round(v)))} casas={0} />
              <label className="block space-y-1">
                <span className="text-xs font-medium text-muted-foreground">Mês da 1ª</span>
                <select value={e.intermMes} onChange={(x) => set("intermMes", Number(x.target.value))} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
                  {["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"].map((m, i) => (
                    <option key={m} value={i + 1}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {r.interm.qtd > 0 && (
              <p className="text-sm">
                <b className="tabular-nums">{r.interm.qtd}x de {brl(r.interm.parcela)}</b> <span className="text-muted-foreground">({r.interm.meses.map(mesBonito).join(", ")})</span>
              </p>
            )}
          </Bloco>

          <Bloco titulo="Chaves" cor={COR.chaves}>
            <CampoPct label="Pago na entrega (sem financiar)" pctV={e.chavesPct} valorImovel={e.valor} onChange={(v) => set("chavesPct", v)} dica="O restante até 100% vai para o financiamento." />
          </Bloco>

          <Bloco
            titulo="Correção durante a obra (INCC)"
            direita={<Switch checked={e.incc > 0} onCheckedChange={(v) => set("incc", v ? 6 : 0)} aria-label="Usar correção" />}
          >
            {e.incc > 0 ? (
              <CampoNumero label="INCC estimado" valor={e.incc} onChange={(v) => set("incc", Math.max(0, v))} sufixo="% a.a." dica="Estimativa: o índice real muda mês a mês. O saldo financiado também é corrigido até as chaves." />
            ) : (
              <p className="text-xs text-muted-foreground">Desligado: mostra os valores de tabela, sem correção.</p>
            )}
          </Bloco>

          <Bloco titulo="Financiamento do saldo">
            <div className="grid grid-cols-3 gap-2">
              <CampoNumero label="Juros" valor={e.taxaAno} onChange={(v) => set("taxaAno", v)} sufixo="% a.a." passo={0.25} />
              <CampoNumero label="Prazo" valor={e.prazoMeses} onChange={(v) => set("prazoMeses", Math.max(1, Math.round(v)))} sufixo="meses" casas={0} passo={12} min={1} />
              <label className="block space-y-1">
                <span className="text-xs font-medium text-muted-foreground">Sistema</span>
                <select value={e.sistema} onChange={(x) => set("sistema", x.target.value as any)} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
                  <option value="SAC">SAC</option>
                  <option value="PRICE">Price</option>
                </select>
              </label>
            </div>
            <CampoNumero label="Parcela pode usar até" valor={e.comprometimento} onChange={(v) => set("comprometimento", v)} sufixo="% renda" passo={1} dica="Os bancos costumam aceitar até 30% da renda." />
          </Bloco>

          <Bloco titulo="Visão do investidor">
            <div className="grid grid-cols-2 gap-2">
              <CampoNumero label="Valorização até a entrega" valor={e.valorizacaoAno} onChange={(v) => set("valorizacaoAno", v)} sufixo="% a.a." />
              <CampoNumero label="Aluguel estimado" valor={e.aluguelPct} onChange={(v) => set("aluguelPct", v)} sufixo="%/mês" passo={0.05} dica="% do valor do imóvel por mês" />
            </div>
          </Bloco>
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
                    const cor = m.tipos.includes("Ato") || m.tipos.includes("Complemento do ato") ? COR.ato : m.tipos.includes("Chaves") ? COR.chaves : m.tipos.includes("Intermediária") ? COR.interm : COR.mensal;
                    return <div key={m.mes} className={`flex-1 min-w-[2px] rounded-t-sm ${cor}`} style={{ height: `${Math.max(3, (m.corrigido / maxMes) * 100)}%` }} title={`${mesBonito(m.mes)}: ${brl(m.corrigido)} (${m.tipos.join(" + ")})`} />;
                  })}
                </div>
              </div>
            )}

            <div className="rounded-xl border p-3 space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Para o investidor</div>
              <p className="text-sm">
                Valor estimado na entrega: <b className="tabular-nums">{brl0(r.investidor.valorEntrega)}</b>{" "}
                <span className="text-muted-foreground">({pct(e.valorizacaoAno)} a.a.)</span>
              </p>
              <p className="text-sm">
                Ganho sobre o que pagou na obra: <b className="tabular-nums">{brl0(r.investidor.ganho)}</b>{" "}
                <span className="text-muted-foreground tabular-nums">({pct(r.investidor.roiCapital)} sobre {brl0(r.obraCorrigido)})</span>
              </p>
              {r.investidor.aluguel > 0 && (
                <p className="text-sm">
                  Aluguel estimado: <b className="tabular-nums">{brl0(r.investidor.aluguel)}/mês</b> <span className="text-muted-foreground tabular-nums">({pct(r.investidor.rendaCapital)} a.m. sobre o capital da obra)</span>
                </p>
              )}
            </div>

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
              <pre className="mt-2 whitespace-pre-wrap font-sans text-[13px] leading-relaxed">{textoWhatsApp(e, r)}</pre>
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
    </div>
  );
}

export default FluxoObraModule;
