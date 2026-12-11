// Piloto do dia: mostra o bloco da rotina de agora, o que fazer, o progresso e os botões que levam direto à ação.
// Aba "Playbook" com o Playbook Comercial completo.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Check, ChevronDown, Clock, Coffee, Plus, Sparkles, ArrowRight, BookOpen, Compass } from "lucide-react";
import { PLAYBOOK, ROTINA_SEMANA, minutos, agoraMin, situacao, type Acao, type Bloco, type Metrica } from "@/lib/playbook";
import { lerChecks, numerosDeHoje, registrarMais1, salvarChecks, type NumerosHoje } from "@/lib/piloto";
import { CANCELADO, ehCelular, gerarPlanoDoDia, prepararWhatsApp } from "@/lib/oPlano";

type Ir = (modulo: string, params?: any) => void;

export async function executarAcao(a: Acao, onIr?: Ir) {
  if ("especial" in a) {
    if (a.especial === "registrar") return onIr?.("relatorios", { registrar: true });
    const t = toast.loading("Criando o Plano do Dia…");
    try {
      const pronto = await prepararWhatsApp((txt) => txt && toast.loading(txt, { id: t }));
      if (pronto === "cancelar") return void toast.dismiss(t);
      await gerarPlanoDoDia((p) => (p.aviso || p.fase === "conversas") && toast.loading(p.aviso || `Lendo ${p.lidos} de ${p.total} conversas…`, { id: t }), { semWhatsApp: pronto === "sem_whatsapp" });
      toast.dismiss(t);
    } catch (e: any) {
      if (e?.message === CANCELADO) toast.dismiss(t);
      else toast.error("Não consegui criar o pedido", { id: t, description: e?.message });
    }
    return;
  }
  // no celular, esteira e 1º contato saem pela Fila do WhatsApp
  if (a.ir === "esteiras" && ehCelular()) return onIr?.("whatsapp");
  onIr?.(a.ir, a.params);
}

const REGISTRAVEL: Metrica[] = ["interacoes", "negociacoes", "visitas"];
const fmtFalta = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${Math.round(min % 60)} min` : `${Math.max(1, Math.round(min))} min`);

export function usePiloto() {
  const [agora, setAgora] = useState(new Date());
  const [nums, setNums] = useState<NumerosHoje | null>(null);
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const carregar = useCallback(async () => {
    const [n, c] = await Promise.all([numerosDeHoje().catch(() => null), lerChecks().catch(() => ({}))]);
    if (n) setNums(n);
    setChecks(c);
  }, []);
  useEffect(() => {
    carregar();
    const t1 = window.setInterval(() => setAgora(new Date()), 20_000);
    const t2 = window.setInterval(carregar, 90_000);
    const atualizar = () => carregar();
    window.addEventListener("piloto:atualizar", atualizar);
    window.addEventListener("focus", atualizar);
    return () => {
      window.clearInterval(t1);
      window.clearInterval(t2);
      window.removeEventListener("piloto:atualizar", atualizar);
      window.removeEventListener("focus", atualizar);
    };
  }, [carregar]);
  const sit = useMemo(() => situacao(agora), [agora]);
  return { agora, sit, nums, checks, setChecks, carregar };
}

function Barra({ valor, alvo }: { valor: number; alvo: number }) {
  const pct = alvo > 0 ? Math.min(100, (valor / alvo) * 100) : 0;
  return (
    <div className="h-2 rounded-full bg-white/15 overflow-hidden">
      <div className={`h-full rounded-full transition-all duration-700 ${valor >= alvo ? "bg-emerald-400" : "bg-gradient-to-r from-[#ffd38a] to-[#f5a142]"}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function PilotoModule({ onIr }: { onIr?: Ir }) {
  const [aba, setAba] = useState<"agora" | "playbook">("agora");
  return (
    <div className="space-y-4 max-w-4xl">
      <header className="troca-bloco flex flex-wrap items-center justify-between gap-3 px-1">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">Piloto do dia</h1>
          <p className="text-sm text-muted-foreground">O que fazer em cada horário, para bater 2 vendas por mês.</p>
        </div>
        <div className="inline-flex rounded-full bg-muted/70 p-1" role="tablist">
          {(
            [
              ["agora", "Agora", Compass],
              ["playbook", "Playbook", BookOpen],
            ] as const
          ).map(([v, r, I]) => (
            <button
              key={v}
              role="tab"
              aria-selected={aba === v}
              onClick={() => setAba(v)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-sm font-semibold transition-colors ${aba === v ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              <I className="w-4 h-4" /> {r}
            </button>
          ))}
        </div>
      </header>
      {aba === "agora" ? <Agora onIr={onIr} /> : <PlaybookVista />}
    </div>
  );
}

function Agora({ onIr }: { onIr?: Ir }) {
  const { agora, sit, nums, checks, setChecks, carregar } = usePiloto();
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const m = agoraMin(agora);
  const sabado = agora.getDay() === 6;
  const placar: { k: Metrica; r: string; alvo: number }[] = sabado
    ? [
        { k: "interacoes", r: "Interações", alvo: 7 },
        { k: "negociacoes", r: "Negociações", alvo: 3 },
        { k: "visitas", r: "Visitas", alvo: 2 },
      ]
    : [
        { k: "interacoes", r: "Interações", alvo: 14 },
        { k: "negociacoes", r: "Negociações", alvo: 7 },
        { k: "visitas", r: "Visitas", alvo: 1 },
        { k: "ligacoes", r: "Tentativas OA", alvo: 40 },
      ];

  const marcar = async (chave: string) => {
    const novo = { ...checks, [chave]: !checks[chave] };
    setChecks(novo);
    try {
      await salvarChecks(novo);
    } catch (e: any) {
      toast.error("Não salvou", { description: e?.message });
      carregar();
    }
  };
  const mais1 = async (k: Metrica) => {
    try {
      await registrarMais1(k);
      toast.success("+1 registrado no nine box de hoje");
    } catch (e: any) {
      toast.error("Não registrou", { description: e?.message });
    }
  };
  const feitoBloco = (b: Bloco) => b.passos.length > 0 && b.passos.every((_, i) => checks[`${b.id}:${i}`]);

  if (sit.estado === "folga")
    return (
      <div className="troca-bloco rounded-3xl border bg-card p-8 text-center">
        <Coffee className="w-8 h-8 mx-auto text-amber-500" />
        <p className="text-lg font-bold mt-2">Domingo é folga.</p>
        <p className="text-sm text-muted-foreground">Os leads da roleta continuam contando, mas a rotina volta amanhã às 9h30.</p>
      </div>
    );

  const b = sit.atual;
  const destaque = b || sit.proximo;
  const passado = destaque ? Math.max(0, m - minutos(destaque.inicio)) : 0;
  const duracao = destaque ? minutos(destaque.fim) - minutos(destaque.inicio) : 1;

  return (
    <>
      {/* bloco de agora */}
      <section className="troca-bloco relative overflow-hidden rounded-3xl p-5 sm:p-6 text-white" style={{ background: "linear-gradient(135deg,#013459 0%,#0a4f86 55%,#013459 100%)" }}>
        <div className="absolute -right-16 -top-16 w-56 h-56 rounded-full bg-[#5db2ea]/20 blur-3xl pointer-events-none" />
        {destaque ? (
          <div className="relative space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-[.18em]">
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 ${b ? "bg-emerald-400/20 text-emerald-200" : "bg-white/10 text-white/80"}`}>
                <span className={`w-2 h-2 rounded-full ${b ? "bg-emerald-400 animate-pulse" : "bg-white/60"}`} />
                {b ? "Agora" : sit.estado === "antes" ? "Seu dia começa" : "A seguir"}
              </span>
              <span className="text-sky-200/90 tabular-nums">
                {destaque.inicio}–{destaque.fim}
              </span>
              {destaque.etapa && <span className="text-white/60">{destaque.etapa}</span>}
            </div>
            <div>
              <h2 className="text-2xl sm:text-3xl font-black leading-tight">{destaque.titulo}</h2>
              <p className="text-white/80 mt-1">{destaque.entrega}</p>
            </div>
            {b && !b.pausa && (
              <div>
                <div className="h-1 rounded-full bg-white/10 overflow-hidden">
                  <div className="h-full bg-white/60" style={{ width: `${Math.min(100, (passado / duracao) * 100)}%` }} />
                </div>
                <div className="text-xs text-white/70 mt-1 tabular-nums">faltam {fmtFalta(minutos(b.fim) - m)}</div>
              </div>
            )}
            {!b && <div className="text-sm text-white/70 tabular-nums">começa em {fmtFalta(minutos(destaque.inicio) - m)}</div>}

            {/* metas do bloco */}
            {destaque.meta && nums && (
              <div className="grid gap-3 sm:grid-cols-2">
                {destaque.meta.map((mt) => {
                  const v = nums[mt.metrica];
                  return (
                    <div key={mt.metrica + mt.rotulo} className="rounded-2xl bg-white/10 border border-white/10 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm text-white/80">{mt.rotulo}</span>
                        <span className="flex items-center gap-2">
                          <b className="text-xl tabular-nums">
                            {v}
                            {mt.alvo > 0 && <span className="text-white/60 text-sm font-semibold">/{mt.alvo}</span>}
                          </b>
                          {REGISTRAVEL.includes(mt.metrica) && (
                            <button onClick={() => mais1(mt.metrica)} className="grid place-items-center w-7 h-7 rounded-full bg-white/15 hover:bg-white/25" aria-label={`Registrar +1 ${mt.rotulo}`} title="Registrar +1">
                              <Plus className="w-4 h-4" />
                            </button>
                          )}
                        </span>
                      </div>
                      {mt.alvo > 0 && (
                        <div className="mt-2">
                          <Barra valor={v} alvo={mt.alvo} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* o que fazer */}
            {destaque.passos.length > 0 && (
              <ol className="space-y-1.5">
                {destaque.passos.map((p, i) => {
                  const k = `${destaque.id}:${i}`;
                  return (
                    <li key={k}>
                      <button onClick={() => marcar(k)} className="w-full flex items-start gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-white/5">
                        <span
                          className={`mt-0.5 grid place-items-center w-5 h-5 shrink-0 rounded-md ${checks[k] ? "bg-emerald-400 text-[#013459]" : ""}`}
                          style={{ border: `2px solid ${checks[k] ? "#34d399" : "rgba(255,255,255,.55)"}` }}
                        >
                          {checks[k] && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                        </span>
                        <span className={checks[k] ? "line-through text-white/50" : ""}>{p}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}

            {destaque.acoes.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {destaque.acoes.map((a, i) => (
                  <button
                    key={a.rotulo}
                    onClick={() => executarAcao(a, onIr)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-bold transition-transform hover:-translate-y-0.5 ${
                      i === 0 ? "bg-gradient-to-r from-[#ffd38a] to-[#f5a142] text-[#2a1503]" : "bg-white/10 border border-white/15 hover:bg-white/15"
                    }`}
                  >
                    {"especial" in a && a.especial === "planoDoDia" && <Sparkles className="w-4 h-4" />}
                    {a.rotulo}
                    {i === 0 && <ArrowRight className="w-4 h-4" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="relative">
            <div className="text-xs font-bold uppercase tracking-[.18em] text-sky-200/90">Dia encerrado</div>
            <h2 className="text-2xl font-black mt-1">Bom trabalho hoje.</h2>
            <p className="text-white/80 mt-1">Confira se o nine box está preenchido e as mensagens de amanhã aprovadas.</p>
          </div>
        )}
      </section>

      {/* placar do dia */}
      {nums && (
        <section className="troca-bloco grid grid-cols-2 sm:grid-cols-4 gap-3" aria-label="Placar do dia">
          {placar.map((p) => {
            const v = nums[p.k];
            const pct = Math.min(100, (v / p.alvo) * 100);
            return (
              <div key={p.k} className="rounded-2xl border bg-card p-3">
                <div className="text-xs text-muted-foreground">{p.r}</div>
                <div className="text-2xl font-extrabold tabular-nums">
                  {v}
                  <span className="text-sm text-muted-foreground font-semibold">/{p.alvo}</span>
                </div>
                <div className="h-1.5 rounded-full bg-muted mt-2 overflow-hidden">
                  <div className={`h-full rounded-full ${v >= p.alvo ? "bg-emerald-500" : "bg-primary"}`} style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* linha do dia */}
      <section className="troca-bloco rounded-2xl border bg-card p-2 sm:p-3" aria-label="Rotina do dia">
        <ol>
          {sit.rotina.map((x) => {
            const atual = sit.atual?.id === x.id;
            const passou = m >= minutos(x.fim);
            const feito = feitoBloco(x);
            const aberto = abertos.has(x.id) || atual;
            return (
              <li key={x.id} className={`rounded-xl ${atual ? "bg-primary/5 ring-1 ring-primary/20" : ""}`}>
                <button
                  className="w-full flex items-center gap-2 sm:gap-3 px-2 sm:px-3 py-2.5 text-left"
                  onClick={() =>
                    setAbertos((s) => {
                      const n = new Set(s);
                      n.has(x.id) ? n.delete(x.id) : n.add(x.id);
                      return n;
                    })
                  }
                  aria-expanded={aberto}
                >
                  <span className={`grid place-items-center w-7 h-7 shrink-0 rounded-full text-xs ${feito ? "bg-emerald-500 text-white" : atual ? "bg-primary text-primary-foreground" : passou ? "bg-muted text-muted-foreground" : "border"}`}>
                    {feito ? <Check className="w-4 h-4" /> : x.pausa ? <Coffee className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
                  </span>
                  <span className="w-11 sm:w-[86px] shrink-0 text-xs tabular-nums text-muted-foreground">
                    <span className="sm:hidden">{x.inicio}</span>
                    <span className="hidden sm:inline">
                      {x.inicio}–{x.fim}
                    </span>
                  </span>
                  <span className={`flex-1 min-w-0 ${passou && !atual ? "text-muted-foreground" : ""}`}>
                    <span className="font-semibold block truncate">{x.titulo}</span>
                    <span className="text-xs text-muted-foreground block truncate">{x.entrega}</span>
                  </span>
                  {(x.passos.length > 0 || x.acoes.length > 0) && <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform ${aberto ? "rotate-180" : ""}`} />}
                </button>
                {aberto && !atual && (x.passos.length > 0 || x.acoes.length > 0) && (
                  <div className="pl-3 sm:pl-[136px] pr-3 pb-3 space-y-2">
                    {x.passos.map((p, i) => {
                      const k = `${x.id}:${i}`;
                      return (
                        <button key={k} onClick={() => marcar(k)} className="flex items-start gap-2 text-sm text-left">
                          <span
                            className={`mt-0.5 grid place-items-center w-4 h-4 shrink-0 rounded ${checks[k] ? "bg-emerald-500 text-white" : ""}`}
                            style={{ border: `2px solid ${checks[k] ? "#10b981" : "hsl(var(--muted-foreground) / .45)"}` }}
                          >
                            {checks[k] && <Check className="w-3 h-3" strokeWidth={3} />}
                          </span>
                          <span className={checks[k] ? "line-through text-muted-foreground" : ""}>{p}</span>
                        </button>
                      );
                    })}
                    {x.acoes.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {x.acoes.map((a) => (
                          <Button key={a.rotulo} size="sm" variant="outline" className="rounded-full h-8" onClick={() => executarAcao(a, onIr)}>
                            {a.rotulo}
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    </>
  );
}

// ---------- Playbook ----------
function Secao({ n, titulo, children, abrir = false }: { n?: string; titulo: string; children: ReactNode; abrir?: boolean }) {
  return (
    <details open={abrir} className="troca-bloco group rounded-2xl border bg-card">
      <summary className="cursor-pointer list-none flex items-center gap-3 px-4 py-3.5 select-none">
        {n && <span className="grid place-items-center w-7 h-7 rounded-full bg-primary text-primary-foreground text-sm font-bold shrink-0">{n}</span>}
        <span className="font-bold flex-1">{titulo}</span>
        <ChevronDown className="w-4 h-4 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="px-4 pb-4 space-y-3 text-sm leading-relaxed">{children}</div>
    </details>
  );
}
function Tabela({ cab, linhas }: { cab: string[]; linhas: string[][] }) {
  return (
    <div className="overflow-x-auto -mx-4 px-4">
      <table className="w-full text-sm min-w-[460px]">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            {cab.map((c) => (
              <th key={c} className="py-1.5 pr-3 font-semibold">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l[0]} className="border-t">
              {l.map((c, i) => (
                <td key={i} className={`py-2 pr-3 align-top ${i === 0 ? "font-semibold" : ""}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
const Citacao = ({ children }: { children: ReactNode }) => <p className="rounded-xl bg-muted/60 px-3 py-2 italic">{children}</p>;

function PlaybookVista() {
  const P = PLAYBOOK;
  return (
    <div className="space-y-3">
      <div className="troca-bloco rounded-2xl border bg-card p-4">
        <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Meta</div>
        <div className="text-lg font-extrabold mt-0.5">{P.meta}</div>
      </div>
      <Secao titulo="Metas" abrir>
        <p className="text-muted-foreground">{P.notaMetas}</p>
        <Tabela cab={["Indicador", "Mês", "Semana", "Seg a sex (dia)", "Sábado"]} linhas={P.metas} />
        <p>{P.taxas}</p>
      </Secao>
      <Secao titulo="Rotina das 9h30 às 18h30">
        <p className="text-muted-foreground">O dia começa pelo que está mais perto de virar dinheiro (propostas) e termina com o dia seguinte preparado.</p>
        <Tabela cab={["Horário", "Bloco", "Etapa", "Entrega"]} linhas={ROTINA_SEMANA.map((b) => [`${b.inicio}–${b.fim}`, b.titulo, b.etapa || "—", b.entrega])} />
        <p>{P.sabado}</p>
      </Secao>
      <Secao n="1" titulo="Meios de aquisição e quanto investir">
        <p>{P.aquisicaoIntro}</p>
        <Tabela cab={["Fonte", "Leads/mês", "Custo", "Como"]} linhas={P.fontes} />
        <p>
          <b>A conta do anúncio:</b> {P.contaAnuncio}
        </p>
        <p>
          <b>Regra para aumentar o investimento:</b> {P.regraInvestimento}
        </p>
      </Secao>
      <Secao n="2" titulo="Oferta que chama atenção e gera interação">
        <p>{P.ofertaIntro}</p>
        <ol className="list-decimal pl-5 space-y-1">
          {P.ofertaFormula.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ol>
        <p className="font-semibold">Exemplos prontos (adaptar ao jeito de escrever do lead):</p>
        {P.ofertaExemplos.map((x) => (
          <Citacao key={x}>{x}</Citacao>
        ))}
        <p>
          <b>O que não entra:</b> {P.ofertaNaoEntra}
        </p>
        <p>{P.ofertaDepois}</p>
      </Secao>
      <Secao n="3" titulo="Como avançar para uma negociação">
        <p>{P.negociacaoIntro}</p>
        <ol className="list-decimal pl-5 space-y-1">
          {P.negociacaoPerguntas.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ol>
        <p className="font-semibold">Depois das respostas:</p>
        <ul className="list-disc pl-5 space-y-1">
          {P.negociacaoDepois.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
        <p>{P.negociacaoSinal}</p>
      </Secao>
      <Secao n="4" titulo="Como conduzir para visita presencial ou reunião">
        <p>{P.visitaIntro}</p>
        <Citacao>{P.visitaExemplo}</Citacao>
        <p>{P.visitaLonge}</p>
        <p className="font-semibold">Antes de confirmar:</p>
        <ul className="space-y-1">
          {P.visitaChecklist.map((x) => (
            <li key={x} className="flex gap-2">
              <span className="mt-1 w-3.5 h-3.5 rounded border shrink-0" /> {x}
            </li>
          ))}
        </ul>
        <p>{P.visitaNaoAceita}</p>
      </Secao>
      <Secao n="5" titulo="Como gerar a venda">
        <p>{P.vendaIntro}</p>
        <p className="font-semibold">Na visita, em 6 passos:</p>
        <ol className="list-decimal pl-5 space-y-1">
          {P.vendaPassos.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ol>
        <p className="font-semibold">Na proposta:</p>
        <Tabela cab={["Situação", "O que fazer ou dizer"]} linhas={P.proposta} />
        <p>{P.posVenda}</p>
      </Secao>
      <Secao titulo="Os agentes">
        <p>{P.agentesNota}</p>
        <Tabela cab={["Agente", "Modelo", "O que faz"]} linhas={P.agentes} />
        <p>
          <b>Como usar:</b> {P.comoUsar}
        </p>
      </Secao>
    </div>
  );
}
