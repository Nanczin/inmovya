// Aba "O Plano": pedidos aguardando o Claude + planos gerados pelo time de agentes (ao vivo).
// Visual enxuto: o que importa é o próximo passo e as mensagens; diagnóstico e "por quê" ficam recolhidos.
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { CalendarDays, Loader2, Check, Pencil, X, Send, Clock, Square, Trash2, ChevronDown, MessageCircle, Sparkles, RotateCcw } from "lucide-react";
import {
  abrirNoClaude,
  ehCelular,
  enviarAprovadas,
  filaDeEnvio,
  gerarPlanoDoDia,
  INTERVALO_MIN_ENVIO_MS,
  linkDoClaude,
  linkWhatsApp,
  pararEnvio,
  registrarEnvio,
  salvarMensagens,
  ultimoEnvio,
  type EstadoEnvio,
  type Plano,
  type PlanoMensagem,
  type PlanoPedido,
} from "@/lib/oPlano";

const db = supabase as any;
type Filtro = "hoje" | "pendentes" | "todos";
type LeadMini = { id: string; nome: string; status: string | null; telefone: string | null };

const hojeISO = () => new Date().toLocaleDateString("sv-SE");
const ehHoje = (iso: string) => new Date(iso).toLocaleDateString("sv-SE") === hojeISO();
const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const dataCurta = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
const temPendente = (p: Plano) => (p.mensagens || []).some((m) => m.status === "pendente");

const STATUS: Record<string, { rotulo: string; cor: string }> = {
  pendente: { rotulo: "Pendente", cor: "bg-amber-500" },
  aprovada: { rotulo: "Aprovada", cor: "bg-emerald-500" },
  editada: { rotulo: "Editada", cor: "bg-sky-500" },
  descartada: { rotulo: "Descartada", cor: "bg-muted-foreground/40" },
  enviada: { rotulo: "Enviada", cor: "bg-primary" },
};

export function OPlanoModule({ onIr }: { onIr?: (modulo: string, params?: any) => void }) {
  const [pedidos, setPedidos] = useState<PlanoPedido[]>([]);
  const [planos, setPlanos] = useState<Plano[]>([]);
  const [leads, setLeads] = useState<Record<string, LeadMini>>({});
  const [filtro, setFiltro] = useState<Filtro>("hoje");
  const [carregando, setCarregando] = useState(true);
  const [gerando, setGerando] = useState(false);
  const [editando, setEditando] = useState<{ planoId: string; ordem: number; texto: string } | null>(null);
  const [porques, setPorques] = useState<Set<string>>(new Set());
  const [envio, setEnvio] = useState<EstadoEnvio | null>(null);
  const [agora, setAgora] = useState(Date.now());
  const celular = useMemo(() => ehCelular(), []);
  const leadsRef = useRef(leads);
  leadsRef.current = leads;

  const buscarLeads = useCallback(async (ids: (string | null | undefined)[]) => {
    const faltam = Array.from(new Set(ids.filter((x): x is string => !!x && !leadsRef.current[x])));
    if (!faltam.length) return;
    const { data } = await supabase.from("leads").select("id, nome, status, telefone").in("id", faltam);
    if (data?.length) setLeads((m) => ({ ...m, ...Object.fromEntries((data as LeadMini[]).map((l) => [l.id, l])) }));
  }, []);

  const carregar = useCallback(async () => {
    const [pe, pl] = await Promise.all([
      db.from("plano_pedidos").select("*").order("created_at", { ascending: false }).limit(200),
      db.from("planos").select("*").order("created_at", { ascending: false }).limit(200),
    ]);
    if (pe.error || pl.error) toast.error("Não consegui carregar O Plano", { description: (pe.error || pl.error)?.message });
    const ps: Plano[] = pl.data || [];
    setPedidos(pe.data || []);
    setPlanos(ps);
    setCarregando(false);
    buscarLeads([
      ...(pe.data || []).map((x: PlanoPedido) => x.lead_id),
      ...ps.flatMap((p) => [p.lead_id, ...(p.mensagens || []).map((m) => m.lead_id), ...(p.prioridades || []).map((x) => x.lead_id)]),
    ]);
  }, [buscarLeads]);

  // ao vivo: plano novo ou pedido mudando de status aparece sem recarregar
  useEffect(() => {
    carregar();
    const canal = supabase
      .channel("o-plano")
      .on("postgres_changes", { event: "*", schema: "public", table: "planos" }, () => carregar())
      .on("postgres_changes", { event: "*", schema: "public", table: "plano_pedidos" }, () => carregar())
      .subscribe();
    const atualizar = () => carregar();
    window.addEventListener("oplano:atualizar", atualizar);
    const t = window.setInterval(carregar, 45_000); // reserva, caso o ao vivo caia
    return () => {
      supabase.removeChannel(canal);
      window.removeEventListener("oplano:atualizar", atualizar);
      window.clearInterval(t);
    };
  }, [carregar]);

  // relógio para as esperas de 2 minutos
  useEffect(() => {
    const t = window.setInterval(() => setAgora(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const aguardando = pedidos.filter((p) => p.status !== "pronto");
  const pendentes = planos.filter(temPendente).length;
  const visiveis = useMemo(() => {
    if (filtro === "hoje") return planos.filter((p) => ehHoje(p.created_at) || (p.prazo && p.prazo <= hojeISO() && temPendente(p)));
    if (filtro === "pendentes") return planos.filter(temPendente);
    return planos;
  }, [planos, filtro]);
  const fila = useMemo(() => filaDeEnvio(planos), [planos]);
  const esperaCelular = Math.max(0, ultimoEnvio() + INTERVALO_MIN_ENVIO_MS - agora);

  const planoDoDia = async () => {
    setGerando(true);
    try {
      await gerarPlanoDoDia();
      if (!celular) toast.success("Pedido criado. Abrindo o Claude…");
    } catch (e: any) {
      toast.error("Não consegui criar o pedido", { description: e?.message });
    } finally {
      setGerando(false);
    }
  };

  const mudarMensagem = async (plano: Plano, ordem: number, mudar: (m: PlanoMensagem) => PlanoMensagem) => {
    const novas = (plano.mensagens || []).map((m) => (m.ordem === ordem ? mudar({ ...m }) : m));
    setPlanos((ps) => ps.map((p) => (p.id === plano.id ? { ...p, mensagens: novas } : p)));
    try {
      await salvarMensagens(plano.id, novas);
    } catch (e: any) {
      toast.error("Não salvou", { description: e?.message });
      carregar();
    }
  };

  // tirar o card: some na hora; dá para desfazer por alguns segundos
  const tirarPlano = async (plano: Plano) => {
    setPlanos((ps) => ps.filter((x) => x.id !== plano.id));
    const { error } = await db.from("planos").delete().eq("id", plano.id);
    if (error) {
      toast.error("Não consegui tirar o card", { description: error.message });
      carregar();
      return;
    }
    toast.success("Card tirado", {
      duration: 8000,
      action: {
        label: "Desfazer",
        onClick: async () => {
          const { error: e2 } = await db.from("planos").insert(plano);
          if (e2) toast.error("Não consegui desfazer", { description: e2.message });
          carregar();
        },
      },
    });
  };

  const apagarPedido = async (id: string) => {
    const { error } = await db.from("plano_pedidos").delete().eq("id", id);
    if (error) toast.error("Não consegui apagar", { description: error.message });
    else setPedidos((ps) => ps.filter((p) => p.id !== id));
  };

  const enviarTodas = async () => {
    if (!fila.length) return;
    try {
      const r = await enviarAprovadas(fila, setEnvio);
      toast.success(`${r.feitos} de ${r.total} mensagens enviadas`);
    } catch (e: any) {
      toast.error("Envio parado", { description: e?.message });
      setEnvio(null);
    }
    carregar();
  };

  // celular: abre o WhatsApp com o texto pronto e marca como enviada (com "Desfazer")
  const enviouPeloCelular = (ev: MouseEvent, plano: Plano, m: PlanoMensagem) => {
    const falta = ultimoEnvio() + INTERVALO_MIN_ENVIO_MS - Date.now();
    if (falta > 0) {
      ev.preventDefault();
      toast.info(`Espere ${Math.ceil(falta / 1000)} s`, { description: "No mínimo 2 minutos entre um envio e outro." });
      return;
    }
    registrarEnvio();
    const antes = m.status;
    mudarMensagem(plano, m.ordem, (x) => ({ ...x, status: "enviada", enviada_em: new Date().toISOString(), erro: null }));
    toast.success("Marcada como enviada", {
      description: "Se não enviou no WhatsApp, toque em Desfazer.",
      duration: 10000,
      action: { label: "Desfazer", onClick: () => mudarMensagem(plano, m.ordem, (x) => ({ ...x, status: antes, enviada_em: null })) },
    });
  };

  const abrirLead = (id?: string | null) => id && onIr?.("leads", { id });
  const nomeLead = (id?: string | null) => (id && leads[id]?.nome) || "Lead";
  const chave = (p: Plano, m: PlanoMensagem) => `${p.id}:${m.ordem}`;

  return (
    <div className="space-y-4 max-w-3xl">
      <header className="troca-bloco flex items-center justify-between gap-3 px-1">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">O Plano</h1>
          <p className="text-sm text-muted-foreground">Você aprova antes de qualquer envio.</p>
        </div>
        <Button onClick={planoDoDia} disabled={gerando} className="rounded-full gap-2 shrink-0">
          {gerando ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarDays className="w-4 h-4" />}
          Plano do Dia
        </Button>
      </header>

      <div className="troca-bloco flex flex-wrap items-center gap-2 px-1">
        <div className="inline-flex rounded-full bg-muted/70 p-1" role="tablist" aria-label="Filtro dos planos">
          {(
            [
              ["hoje", "Hoje"],
              ["pendentes", "Pendentes"],
              ["todos", "Todos"],
            ] as [Filtro, string][]
          ).map(([v, r]) => (
            <button
              key={v}
              role="tab"
              aria-selected={filtro === v}
              onClick={() => setFiltro(v)}
              className={`rounded-full px-3.5 py-1 text-sm font-semibold transition-colors ${filtro === v ? "bg-card shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              {r}
              {v === "pendentes" && pendentes > 0 && <span className="ml-1 tabular-nums text-amber-600 dark:text-amber-400">{pendentes}</span>}
            </button>
          ))}
        </div>
        {!celular && (
          <div className="ml-auto flex items-center gap-2">
            {envio?.rodando ? (
              <>
                <span className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
                  {envio.proximoEm > agora ? `Próximo em ${Math.ceil((envio.proximoEm - agora) / 1000)} s` : "Enviando…"} · {envio.feitos}/{envio.total}
                </span>
                <Button variant="ghost" size="sm" className="rounded-full gap-1.5" onClick={pararEnvio}>
                  <Square className="w-3.5 h-3.5" /> Parar
                </Button>
              </>
            ) : (
              fila.length > 0 && (
                <Button size="sm" className="rounded-full gap-1.5" onClick={enviarTodas} title="Envia só as aprovadas ou editadas, com no mínimo 2 minutos entre uma e outra">
                  <Send className="w-3.5 h-3.5" /> Enviar aprovadas ({fila.length})
                </Button>
              )
            )}
          </div>
        )}
      </div>

      {aguardando.length > 0 && (
        <section aria-label="Aguardando o Claude" className="troca-bloco rounded-2xl border bg-card divide-y">
          {aguardando.map((p) => (
            <div key={p.id} className="flex items-center gap-2 px-3 py-2.5">
              {p.status === "processando" ? (
                <Loader2 className="w-4 h-4 animate-spin text-sky-500 shrink-0" />
              ) : (
                <Clock className={`w-4 h-4 shrink-0 ${p.status === "erro" ? "text-destructive" : "text-amber-500"}`} />
              )}
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold truncate">{p.tipo === "dia" ? "Plano do Dia" : nomeLead(p.lead_id)}</div>
                <div className={`text-xs truncate ${p.status === "erro" ? "text-destructive" : "text-muted-foreground"}`}>
                  {p.status === "erro" ? p.erro_msg || "O Claude avisou um erro." : p.status === "processando" ? "O time está trabalhando…" : "Aguardando o Claude"}
                </div>
              </div>
              {celular ? (
                <Button asChild variant="outline" size="sm" className="rounded-full h-8">
                  <a href={linkDoClaude(p.id)} target="_blank" rel="noopener noreferrer">
                    Abrir no Claude
                  </a>
                </Button>
              ) : (
                <Button variant="outline" size="sm" className="rounded-full h-8" onClick={() => abrirNoClaude(p.id)}>
                  Abrir no Claude
                </Button>
              )}
              <Button variant="ghost" size="icon" className="rounded-full h-8 w-8 shrink-0" onClick={() => apagarPedido(p.id)} aria-label="Apagar pedido" title="Apagar pedido">
                <Trash2 className="w-4 h-4" />
              </Button>
            </div>
          ))}
        </section>
      )}

      {carregando ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground px-1">
          <Loader2 className="w-4 h-4 animate-spin" /> Carregando…
        </div>
      ) : visiveis.length === 0 ? (
        <div className="troca-bloco rounded-2xl border border-dashed p-8 text-center">
          <Sparkles className="w-7 h-7 mx-auto text-amber-500" />
          <p className="font-semibold mt-2">Nada {filtro === "pendentes" ? "esperando aprovação" : filtro === "hoje" ? "para hoje" : "por aqui"}.</p>
          <p className="text-sm text-muted-foreground mt-1">Use "Plano do Dia" ou "Gerar Plano" num lead.</p>
        </div>
      ) : (
        visiveis.map((p) => {
          const lead = p.lead_id ? leads[p.lead_id] : null;
          const msgs = [...(p.mensagens || [])].sort((a, b) => a.ordem - b.ordem);
          const prios = [...(p.prioridades || [])].sort((a, b) => a.ordem - b.ordem);
          const atrasado = !!p.prazo && p.prazo < hojeISO() && temPendente(p);
          return (
            <article key={p.id} className="troca-bloco rounded-2xl border bg-card p-4 space-y-3">
              {/* cabeçalho: quem, etapa, prazo */}
              <div className="flex items-baseline gap-2 min-w-0">
                {p.lead_id ? (
                  <button onClick={() => abrirLead(p.lead_id)} className="font-bold truncate hover:underline text-left">
                    {lead?.nome || "Lead"}
                  </button>
                ) : (
                  <span className="font-bold">Plano do Dia</span>
                )}
                {lead?.status && <span className="text-xs text-muted-foreground shrink-0">{lead.status}</span>}
                <span className={`ml-auto text-xs shrink-0 tabular-nums ${atrasado ? "text-destructive font-semibold" : "text-muted-foreground"}`}>
                  {p.prazo ? `até ${dataCurta(p.prazo)}` : quando(p.created_at)}
                </span>
                <button
                  onClick={() => tirarPlano(p)}
                  className="shrink-0 -my-1 -mr-1 grid place-items-center w-7 h-7 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted self-center"
                  aria-label="Tirar este card"
                  title="Tirar este card"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {(p.mensagens || []).length > 0 && (p.mensagens || []).every((m) => m.status === "descartada" || m.status === "enviada") && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/50 px-3 py-2 text-sm">
                  <span className="text-muted-foreground">Tudo resolvido neste plano.</span>
                  <Button size="sm" variant="outline" className="h-8 rounded-full" onClick={() => tirarPlano(p)}>
                    Tirar card
                  </Button>
                </div>
              )}

              {p.proximo_passo && <p className="text-[15px] leading-relaxed whitespace-pre-wrap">{p.proximo_passo}</p>}

              {p.diagnostico && (
                <details className="group">
                  <summary className="cursor-pointer list-none text-xs font-semibold text-muted-foreground hover:text-foreground inline-flex items-center gap-1 select-none">
                    <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" /> Diagnóstico
                  </summary>
                  <p className="text-sm text-muted-foreground mt-1.5 whitespace-pre-wrap">{p.diagnostico}</p>
                </details>
              )}

              {msgs.map((m) => {
                const st = STATUS[m.status] || STATUS.pendente;
                const emEdicao = editando?.planoId === p.id && editando.ordem === m.ordem;
                const leadMsg = m.lead_id || p.lead_id;
                const zap = celular && (m.status === "aprovada" || m.status === "editada") ? linkWhatsApp(leadMsg ? leads[leadMsg]?.telefone : null, m.texto) : null;
                const k = chave(p, m);
                return (
                  <div key={m.ordem} className={`rounded-xl bg-muted/40 p-3 ${m.status === "descartada" ? "opacity-60" : ""}`}>
                    {m.lead_id && m.lead_id !== p.lead_id && (
                      <button className="text-xs font-semibold mb-1 hover:underline" onClick={() => abrirLead(m.lead_id)}>
                        Para {nomeLead(m.lead_id)}
                      </button>
                    )}
                    {emEdicao ? (
                      <div className="space-y-2">
                        <Textarea
                          value={editando.texto}
                          onChange={(e) => setEditando({ ...editando, texto: e.target.value })}
                          rows={Math.min(10, Math.max(3, editando.texto.split("\n").length + 1))}
                          aria-label="Texto da mensagem"
                          autoFocus
                        />
                        <div className="flex gap-2 justify-end">
                          <Button variant="ghost" size="sm" onClick={() => setEditando(null)}>
                            Cancelar
                          </Button>
                          <Button
                            size="sm"
                            disabled={!editando.texto.trim()}
                            onClick={() => {
                              const texto = editando.texto.trim();
                              setEditando(null);
                              mudarMensagem(p, m.ordem, (x) => ({ ...x, texto, status: "editada" }));
                            }}
                          >
                            Salvar e aprovar
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <p className={`text-sm whitespace-pre-wrap ${m.status === "descartada" ? "line-through" : ""}`}>{m.texto}</p>
                    )}
                    {porques.has(k) && m.porque && <p className="text-xs text-muted-foreground mt-2">{m.porque}</p>}
                    {m.erro && <p className="text-xs text-destructive mt-2">Não enviou: {m.erro}</p>}

                    {!emEdicao && (
                      <div className="flex items-center gap-1 mt-2 -mb-1">
                        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground mr-auto min-w-0">
                          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${st.cor}`} />
                          <span className="truncate">
                            {st.rotulo}
                            {m.enviada_em && ` · ${quando(m.enviada_em)}`}
                          </span>
                          {m.porque && (
                            <button
                              className="underline-offset-2 hover:underline shrink-0"
                              onClick={() => setPorques((s) => {
                                const n = new Set(s);
                                n.has(k) ? n.delete(k) : n.add(k);
                                return n;
                              })}
                            >
                              · por quê?
                            </button>
                          )}
                        </span>
                        {m.status === "enviada" ? null : (
                          <>
                            {zap && (
                              <Button asChild size="sm" className="h-8 rounded-full gap-1 bg-[#0a8f4e] hover:bg-[#0a8f4e]/90 text-white" disabled={esperaCelular > 0}>
                                <a href={zap} target="_blank" rel="noopener noreferrer" onClick={(ev) => enviouPeloCelular(ev, p, m)}>
                                  <MessageCircle className="w-3.5 h-3.5" />
                                  {esperaCelular > 0 ? `${Math.ceil(esperaCelular / 1000)} s` : "WhatsApp"}
                                </a>
                              </Button>
                            )}
                            {m.status === "descartada" ? (
                              <Button size="sm" variant="ghost" className="h-8 rounded-full gap-1" onClick={() => mudarMensagem(p, m.ordem, (x) => ({ ...x, status: "pendente" }))}>
                                <RotateCcw className="w-3.5 h-3.5" /> Desfazer
                              </Button>
                            ) : (
                              <>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-8 w-8 rounded-full"
                                  onClick={() => mudarMensagem(p, m.ordem, (x) => ({ ...x, status: "descartada" }))}
                                  aria-label="Descartar"
                                  title="Descartar"
                                >
                                  <X className="w-4 h-4" />
                                </Button>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-8 w-8 rounded-full"
                                  onClick={() => setEditando({ planoId: p.id, ordem: m.ordem, texto: m.texto })}
                                  aria-label="Editar"
                                  title="Editar"
                                >
                                  <Pencil className="w-4 h-4" />
                                </Button>
                                {m.status === "pendente" ? (
                                  <Button size="sm" className="h-8 rounded-full gap-1" onClick={() => mudarMensagem(p, m.ordem, (x) => ({ ...x, status: "aprovada" }))}>
                                    <Check className="w-3.5 h-3.5" /> Aprovar
                                  </Button>
                                ) : (
                                  !zap && (
                                    <Button size="sm" variant="ghost" className="h-8 rounded-full gap-1 text-muted-foreground" onClick={() => mudarMensagem(p, m.ordem, (x) => ({ ...x, status: "pendente" }))}>
                                      <RotateCcw className="w-3.5 h-3.5" /> Desaprovar
                                    </Button>
                                  )
                                )}
                              </>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {prios.length > 0 && (
                <ol className="space-y-1.5 text-sm">
                  {prios.map((x) => (
                    <li key={x.ordem} className="flex gap-2">
                      <span className="tabular-nums text-muted-foreground w-12 shrink-0">{x.bloco || `${x.ordem}.`}</span>
                      <span className="flex-1 min-w-0">
                        {x.acao}
                        {x.lead_id && (
                          <button className="ml-1 font-semibold text-primary hover:underline" onClick={() => abrirLead(x.lead_id)}>
                            {nomeLead(x.lead_id)}
                          </button>
                        )}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </article>
          );
        })
      )}
    </div>
  );
}
