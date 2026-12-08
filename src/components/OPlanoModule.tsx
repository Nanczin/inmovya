// Aba "O Plano": pedidos aguardando o Claude + planos gerados pelo time de agentes (ao vivo).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import {
  Sparkles,
  CalendarDays,
  Loader2,
  ExternalLink,
  Check,
  Pencil,
  X,
  Send,
  AlertTriangle,
  Clock,
  Target,
  ListOrdered,
  Square,
  Trash2,
} from "lucide-react";
import {
  abrirNoClaude,
  enviarAprovadas,
  filaDeEnvio,
  gerarPlanoDoDia,
  pararEnvio,
  salvarMensagens,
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
const quando = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const temPendente = (p: Plano) => (p.mensagens || []).some((m) => m.status === "pendente");

const STATUS_MSG: Record<string, { rotulo: string; cls: string }> = {
  pendente: { rotulo: "Pendente", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30" },
  aprovada: { rotulo: "Aprovada", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30" },
  editada: { rotulo: "Editada", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30" },
  descartada: { rotulo: "Descartada", cls: "bg-muted text-muted-foreground border-border line-through" },
  enviada: { rotulo: "Enviada", cls: "bg-primary/15 text-primary border-primary/30" },
};

export function OPlanoModule({ onIr }: { onIr?: (modulo: string, params?: any) => void }) {
  const [pedidos, setPedidos] = useState<PlanoPedido[]>([]);
  const [planos, setPlanos] = useState<Plano[]>([]);
  const [leads, setLeads] = useState<Record<string, LeadMini>>({});
  const [filtro, setFiltro] = useState<Filtro>("hoje");
  const [carregando, setCarregando] = useState(true);
  const [gerando, setGerando] = useState(false);
  const [editando, setEditando] = useState<{ planoId: string; ordem: number; texto: string } | null>(null);
  const [envio, setEnvio] = useState<EstadoEnvio | null>(null);
  const [agora, setAgora] = useState(Date.now());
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
    if (pe.error || pl.error) {
      toast.error("Não consegui carregar O Plano", { description: (pe.error || pl.error)?.message });
    }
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

  useEffect(() => {
    if (!envio?.proximoEm) return;
    const t = window.setInterval(() => setAgora(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [envio?.proximoEm]);

  const aguardando = pedidos.filter((p) => p.status !== "pronto");
  const visiveis = useMemo(() => {
    if (filtro === "hoje") return planos.filter((p) => ehHoje(p.created_at) || (p.prazo && p.prazo <= hojeISO() && temPendente(p)));
    if (filtro === "pendentes") return planos.filter(temPendente);
    return planos;
  }, [planos, filtro]);
  const fila = useMemo(() => filaDeEnvio(planos), [planos]);

  const planoDoDia = async () => {
    setGerando(true);
    try {
      await gerarPlanoDoDia();
      toast.success("Pedido criado. Abrindo o Claude…");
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

  const apagarPedido = async (id: string) => {
    const { error } = await db.from("plano_pedidos").delete().eq("id", id);
    if (error) toast.error("Não consegui apagar", { description: error.message });
    else setPedidos((ps) => ps.filter((p) => p.id !== id));
  };

  const enviar = async () => {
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

  const abrirLead = (id?: string | null) => id && onIr?.("leads", { id });
  const nomeLead = (id?: string | null) => (id && leads[id]?.nome) || "Lead";

  return (
    <div className="space-y-5 max-w-5xl">
      {/* topo */}
      <header className="troca-bloco flex flex-wrap items-end justify-between gap-3 px-1">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.16em] text-muted-foreground">Time de agentes comerciais</p>
          <h1 className="text-3xl font-extrabold tracking-tight mt-1">O Plano</h1>
          <p className="text-sm text-muted-foreground mt-1">O Claude diagnostica, escreve as mensagens e você aprova antes de qualquer envio.</p>
        </div>
        <Button onClick={planoDoDia} disabled={gerando} className="rounded-full gap-2 bg-gradient-to-r from-[#f5a142] to-[#ff7b54] text-[#2a1503] font-bold hover:opacity-90">
          {gerando ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarDays className="w-4 h-4" />}
          Plano do Dia
        </Button>
      </header>

      <div className="troca-bloco flex flex-wrap items-center gap-2 px-1" role="tablist" aria-label="Filtro dos planos">
        {(
          [
            ["hoje", "Hoje"],
            ["pendentes", "Pendentes de aprovação"],
            ["todos", "Todos"],
          ] as [Filtro, string][]
        ).map(([v, r]) => (
          <button
            key={v}
            role="tab"
            aria-selected={filtro === v}
            onClick={() => setFiltro(v)}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold border transition-colors ${
              filtro === v ? "bg-primary text-primary-foreground border-primary" : "bg-card/70 hover:bg-card border-border"
            }`}
          >
            {r}
            {v === "pendentes" && planos.filter(temPendente).length > 0 && (
              <span className="ml-1.5 rounded-full bg-amber-500 text-[#2a1503] px-1.5 text-[11px] tabular-nums">{planos.filter(temPendente).length}</span>
            )}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2">
          {envio?.rodando ? (
            <>
              <span className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
                {envio.proximoEm > agora
                  ? `Próximo envio em ${Math.ceil((envio.proximoEm - agora) / 1000)} s`
                  : envio.atual
                    ? "Enviando…"
                    : "Preparando…"}{" "}
                · {envio.feitos}/{envio.total}
              </span>
              <Button variant="outline" size="sm" className="rounded-full gap-1.5" onClick={pararEnvio}>
                <Square className="w-3.5 h-3.5" /> Parar
              </Button>
            </>
          ) : (
            <Button size="sm" className="rounded-full gap-1.5" disabled={!fila.length} onClick={enviar} title="Envia só as aprovadas ou editadas, com no mínimo 2 minutos entre uma e outra">
              <Send className="w-3.5 h-3.5" /> Enviar aprovadas{fila.length ? ` (${fila.length})` : ""}
            </Button>
          )}
        </div>
      </div>

      {/* aguardando o Claude */}
      {aguardando.length > 0 && (
        <section aria-label="Aguardando o Claude" className="troca-bloco rounded-2xl border bg-card p-4 space-y-2">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-500" /> Aguardando o Claude
          </h2>
          {aguardando.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-3 rounded-xl border bg-background/50 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold truncate">
                  {p.tipo === "dia" ? "Plano do Dia" : nomeLead(p.lead_id)}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {quando(p.created_at)} · {p.origem === "scale" ? "pelo WhatsApp" : "pelo Inmovya"}
                  </span>
                </div>
                {p.status === "erro" ? (
                  <div className="text-xs text-destructive flex items-start gap-1 mt-0.5">
                    <AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" /> {p.erro_msg || "O Claude avisou um erro."}
                  </div>
                ) : (
                  <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-1">
                    {p.status === "processando" ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" /> O time de agentes está trabalhando…
                      </>
                    ) : (
                      "Ainda não foi aberto no Claude."
                    )}
                  </div>
                )}
              </div>
              <Button variant="outline" size="sm" className="rounded-full gap-1.5" onClick={() => abrirNoClaude(p.id)}>
                <ExternalLink className="w-3.5 h-3.5" /> Abrir no Claude de novo
              </Button>
              <Button variant="ghost" size="icon" className="rounded-full h-8 w-8" onClick={() => apagarPedido(p.id)} aria-label="Apagar pedido" title="Apagar pedido">
                <Trash2 className="w-4 h-4" />
              </Button>
            </div>
          ))}
        </section>
      )}

      {/* planos */}
      {carregando ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground px-1">
          <Loader2 className="w-4 h-4 animate-spin" /> Carregando…
        </div>
      ) : visiveis.length === 0 ? (
        <div className="troca-bloco rounded-2xl border border-dashed bg-card/60 p-8 text-center">
          <Sparkles className="w-8 h-8 mx-auto text-amber-500" />
          <p className="font-semibold mt-2">Nenhum plano {filtro === "hoje" ? "para hoje" : filtro === "pendentes" ? "esperando aprovação" : "ainda"}.</p>
          <p className="text-sm text-muted-foreground mt-1">Clique em "Plano do Dia" ou em "Gerar Plano" num lead.</p>
        </div>
      ) : (
        visiveis.map((p) => {
          const lead = p.lead_id ? leads[p.lead_id] : null;
          const msgs = [...(p.mensagens || [])].sort((a, b) => a.ordem - b.ordem);
          const prios = [...(p.prioridades || [])].sort((a, b) => a.ordem - b.ordem);
          const atrasado = p.prazo && p.prazo < hojeISO() && temPendente(p);
          return (
            <article key={p.id} className="troca-bloco relative overflow-hidden rounded-2xl border bg-card p-4 sm:p-5 space-y-4">
              <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#5db2ea] via-[#013459] to-[#f5a142]" />
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  {p.lead_id ? (
                    <button onClick={() => abrirLead(p.lead_id)} className="text-lg font-bold hover:underline text-left">
                      {lead?.nome || "Lead"}
                    </button>
                  ) : (
                    <div className="text-lg font-bold">Plano do Dia</div>
                  )}
                  <div className="text-xs text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 mt-0.5">
                    {lead?.status && <span className="rounded-full border px-2 py-px font-semibold">{lead.status}</span>}
                    <span>{quando(p.created_at)}</span>
                  </div>
                </div>
                {p.prazo && (
                  <span className={`text-xs font-semibold rounded-full px-2.5 py-1 border ${atrasado ? "bg-destructive/10 text-destructive border-destructive/30" : "bg-muted"}`}>
                    Prazo {new Date(p.prazo + "T12:00:00").toLocaleDateString("pt-BR")}
                  </span>
                )}
              </div>

              {(p.diagnostico || p.proximo_passo) && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {p.diagnostico && (
                    <div className="rounded-xl bg-muted/50 p-3">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Diagnóstico</div>
                      <p className="text-sm mt-1 whitespace-pre-wrap">{p.diagnostico}</p>
                    </div>
                  )}
                  {p.proximo_passo && (
                    <div className="rounded-xl bg-amber-500/10 border border-amber-500/20 p-3">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300 flex items-center gap-1">
                        <Target className="w-3.5 h-3.5" /> Próximo passo
                      </div>
                      <p className="text-sm mt-1 whitespace-pre-wrap">{p.proximo_passo}</p>
                    </div>
                  )}
                </div>
              )}

              {msgs.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Mensagens</div>
                  {msgs.map((m) => {
                    const st = STATUS_MSG[m.status] || STATUS_MSG.pendente;
                    const emEdicao = editando?.planoId === p.id && editando.ordem === m.ordem;
                    const travada = m.status === "enviada";
                    return (
                      <div key={m.ordem} className="rounded-xl border bg-background/60 p-3">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="grid place-items-center w-6 h-6 rounded-full bg-primary text-primary-foreground font-bold">{m.ordem}</span>
                          {m.lead_id && m.lead_id !== p.lead_id && (
                            <button className="font-semibold hover:underline" onClick={() => abrirLead(m.lead_id)}>
                              {nomeLead(m.lead_id)}
                            </button>
                          )}
                          {m.agente && <span className="text-muted-foreground">{m.agente}</span>}
                          <span className={`ml-auto rounded-full border px-2 py-px font-semibold ${st.cls}`}>
                            {st.rotulo}
                            {m.enviada_em && ` · ${quando(m.enviada_em)}`}
                          </span>
                        </div>
                        {emEdicao ? (
                          <div className="mt-2 space-y-2">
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
                                Salvar (fica aprovada)
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <p className={`text-sm mt-2 whitespace-pre-wrap ${m.status === "descartada" ? "text-muted-foreground line-through" : ""}`}>{m.texto}</p>
                        )}
                        {m.porque && !emEdicao && <p className="text-xs text-muted-foreground mt-1.5 italic">Por quê: {m.porque}</p>}
                        {m.erro && <p className="text-xs text-destructive mt-1.5">Não enviou: {m.erro}</p>}
                        {!emEdicao && !travada && (
                          <div className="flex flex-wrap gap-2 mt-2.5">
                            <Button
                              size="sm"
                              variant={m.status === "aprovada" ? "default" : "outline"}
                              className="rounded-full gap-1 h-8"
                              onClick={() => mudarMensagem(p, m.ordem, (x) => ({ ...x, status: x.status === "aprovada" ? "pendente" : "aprovada" }))}
                            >
                              <Check className="w-3.5 h-3.5" /> {m.status === "aprovada" ? "Aprovada" : "Aprovar"}
                            </Button>
                            <Button size="sm" variant="outline" className="rounded-full gap-1 h-8" onClick={() => setEditando({ planoId: p.id, ordem: m.ordem, texto: m.texto })}>
                              <Pencil className="w-3.5 h-3.5" /> Editar
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="rounded-full gap-1 h-8"
                              onClick={() => mudarMensagem(p, m.ordem, (x) => ({ ...x, status: x.status === "descartada" ? "pendente" : "descartada" }))}
                            >
                              <X className="w-3.5 h-3.5" /> {m.status === "descartada" ? "Desfazer" : "Descartar"}
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {prios.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                    <ListOrdered className="w-3.5 h-3.5" /> Prioridades
                  </div>
                  <ol className="space-y-1.5">
                    {prios.map((x) => (
                      <li key={x.ordem} className="flex items-start gap-3 rounded-xl border bg-background/60 px-3 py-2 text-sm">
                        <span className="font-bold tabular-nums text-muted-foreground w-5">{x.ordem}.</span>
                        {x.bloco && <span className="shrink-0 rounded-full bg-sky-500/15 text-sky-700 dark:text-sky-300 px-2 py-px text-xs font-semibold">{x.bloco}</span>}
                        <span className="flex-1">{x.acao}</span>
                        {x.lead_id && (
                          <button className="shrink-0 text-xs font-semibold text-primary hover:underline" onClick={() => abrirLead(x.lead_id)}>
                            {nomeLead(x.lead_id)}
                          </button>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </article>
          );
        })
      )}
    </div>
  );
}
