// Aba "O Plano": pedidos aguardando o Claude + planos gerados pelo time de agentes (ao vivo).
// Visual enxuto: o que importa é o próximo passo e as mensagens; diagnóstico e "por quê" ficam recolhidos.
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { CalendarDays, Loader2, Check, Pencil, X, Send, Clock, Square, Trash2, ChevronDown, MessageCircle, Sparkles, RotateCcw, ArrowRight, AlertTriangle } from "lucide-react";
import { FotoLead } from "@/components/FotoLead";
import { TextoPlano } from "@/components/TextoPlano";
import { AnalisarLeadsDialog } from "@/components/AnalisarLeadsDialog";
import {
  abrirNoClaude,
  ehCelular,
  enviarEmSegundoPlano,
  prepararWhatsApp,
  assinarEnvio,
  filaDeEnvio,
  gerarPlanoDoDia,
  CANCELADO,
  INTERVALO_MIN_ENVIO_MS,
  linkDoClaude,
  linkWhatsApp,
  pararEnvio,
  registrarEnvio,
  salvarMensagens,
  salvarPrioridades,
  ultimoEnvio,
  type EstadoEnvio,
  type Plano,
  type PlanoPrioridade,
  type ProgressoLeitura,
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

// ---------- Plano do Dia em 3 grupos (planos novos; os antigos abrem como antes) ----------
type ItemGrupo = PlanoPrioridade & { etapa: string; situacaoFinal: "agir_hoje" | "esperar" | "nutricao" };
type Situacao = "agir_hoje" | "esperar" | "nutricao" | "todos";
const SITUACOES: { v: Situacao; rot: string }[] = [
  { v: "agir_hoje", rot: "Agir hoje" },
  { v: "esperar", rot: "Esperar" },
  { v: "nutricao", rot: "Nutrição" },
  { v: "todos", rot: "Todos" },
];
const COR_ETAPA: Record<string, string> = {
  "70%": "bg-emerald-500",
  "50%": "bg-amber-500",
  "20%": "bg-sky-500",
};
const GRUPOS: { etapa: string; titulo: string; chave: "70" | "50" | "20" }[] = [
  { etapa: "70%", titulo: "70% → venda", chave: "70" },
  { etapa: "50%", titulo: "50% → 70%", chave: "50" },
  { etapa: "20%", titulo: "20% → 50%", chave: "20" },
];
const PROXIMA: Record<string, string> = { "20%": "50%", "50%": "70%", "70%": "Fechado" };
const normEtapa = (e?: string | null) => {
  const t = String(e || "").replace(/\s/g, "");
  if (/^7[05]%?$/.test(t)) return "70%";
  if (/^50%?$/.test(t)) return "50%";
  if (/^20%?$/.test(t)) return "20%";
  return null;
};
/** Leads do pedido (por lead_id e por final do telefone) com a etapa da etiqueta do WhatsApp. */
function leadsDoPedido(ctx: any) {
  const porId = new Map<string, any>();
  const porTel = new Map<string, any>();
  const todos = [
    ...(ctx?.leads_70 || []),
    ...(ctx?.leads_50 || []),
    ...(ctx?.leads_20 || ctx?.leads_20_ativos || []),
    // análise de leads escolhidos: { lead: {...}, etapa_whatsapp }
    ...((ctx?.leads as any[]) || []).map((x) => ({ lead_id: x?.lead?.id, nome: x?.lead?.nome, telefone: x?.lead?.telefone, etapa_whatsapp: x?.etapa_whatsapp || x?.lead?.etapa })),
  ];
  todos.forEach((l: any) => {
    if (l?.lead_id) porId.set(l.lead_id, l);
    const k = String(l?.telefone || "").replace(/\D/g, "").slice(-8);
    if (k.length === 8) porTel.set(k, l);
  });
  return { porId, porTel };
}
/** null = plano antigo (mostra como antes). */
function montarGrupos(p: Plano, ctx: any) {
  const prios = p.prioridades || [];
  const novo = !!ctx?.totais || prios.some((x) => x.etapa_atual || x.situacao);
  if (!novo) return null;
  const { porId, porTel } = leadsDoPedido(ctx);
  const itens: ItemGrupo[] = [];
  const rotina: PlanoPrioridade[] = [];
  [...prios].sort((a, b) => a.ordem - b.ordem).forEach((x) => {
    const info = (x.lead_id && porId.get(x.lead_id)) || (x.telefone && porTel.get(String(x.telefone).replace(/\D/g, "").slice(-8))) || null;
    const etapa = normEtapa(x.etapa_atual) || normEtapa(info?.etapa_whatsapp);
    if (!etapa) return rotina.push(x);
    const sit = x.situacao === "esperar" || x.situacao === "nutricao" ? x.situacao : "agir_hoje";
    itens.push({ ...x, nome: x.nome || info?.nome || null, etapa, situacaoFinal: sit, proxima_etapa: x.proxima_etapa || PROXIMA[etapa] });
  });
  return { itens, rotina };
}
/** "43 de 43 leads lidos" + quem faltou e conversas incompletas. */
function leituraDoPedido(ctx: any) {
  if (!ctx?.totais) return null;
  const soma = (o: any) => Number(o?.["20"] || 0) + Number(o?.["50"] || 0) + Number(o?.["70"] || 0);
  const total = Number(ctx.total_no_whatsapp) || soma(ctx.totais);
  const lidos = soma(ctx.enviados || ctx.totais);
  return { total, lidos, naoLidos: (ctx.leads_nao_lidos || []) as any[], incompletas: (ctx.conversas_incompletas || []) as any[], totais: ctx.totais };
}

export function OPlanoModule({ onIr }: { onIr?: (modulo: string, params?: any) => void }) {
  const [pedidos, setPedidos] = useState<PlanoPedido[]>([]);
  const [planos, setPlanos] = useState<Plano[]>([]);
  const [leads, setLeads] = useState<Record<string, LeadMini>>({});
  const [filtro, setFiltro] = useState<Filtro>("hoje");
  const [carregando, setCarregando] = useState(true);
  const [gerando, setGerando] = useState(false);
  const [leitura, setLeitura] = useState<ProgressoLeitura | null>(null);
  const [preparando, setPreparando] = useState<string | null>(null);
  const [analisar, setAnalisar] = useState(false);
  const [editando, setEditando] = useState<{ planoId: string; ordem: number; texto: string } | null>(null);
  const [porques, setPorques] = useState<Set<string>>(new Set());
  const [envio, setEnvio] = useState<EstadoEnvio | null>(null);
  // Visual dos cards do Plano do Dia: aba de etapa e filtro de situação por plano, e quais leads estão abertos.
  const [abaPlano, setAbaPlano] = useState<Record<string, { etapa?: string; sit?: Situacao }>>({});
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const alternarAberto = (k: string) =>
    setAbertos((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  useEffect(() => assinarEnvio(setEnvio), []);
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
  const pedidoPorId = useMemo(() => new Map(pedidos.map((x) => [x.id, x])), [pedidos]);
  const esperaCelular = Math.max(0, ultimoEnvio() + INTERVALO_MIN_ENVIO_MS - agora);

  const planoDoDia = async () => {
    setGerando(true);
    try {
      const pronto = await prepararWhatsApp((txt) => setPreparando(txt || null));
      setPreparando(null);
      if (pronto === "cancelar") return;
      await gerarPlanoDoDia(setLeitura, { semWhatsApp: pronto === "sem_whatsapp" });
      if (pronto === "sem_whatsapp") toast.info("Pedido criado sem o WhatsApp", { description: "Assim que o WhatsApp Web carregar, o Inmovya aberto no computador completa o pedido com as conversas." });
      if (!celular) toast.success("Pedido criado. Abrindo o Claude…");
    } catch (e: any) {
      if (e?.message !== CANCELADO) toast.error("Não consegui criar o pedido", { description: e?.message });
    } finally {
      setGerando(false);
      setLeitura(null);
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

  // envio em segundo plano: continua mesmo se você for para outra aba do Inmovya
  const enviarTodas = () => {
    if (!fila.length) return;
    enviarEmSegundoPlano(fila);
  };

  // computador: envia só esta mensagem (entra na fila se já tiver envio rodando; 2 minutos entre envios)
  const enviarUma = (plano: Plano, ordem: number) => {
    const item = filaDeEnvio([plano]).find((x) => x.ordem === ordem);
    if (!item) return toast.error("Esta mensagem não tem lead com telefone");
    enviarEmSegundoPlano([item]);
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

  // check: marca a ação como feita (some da lista; fica em "Feitos" para desfazer)
  const marcarFeito = async (plano: Plano, ordem: number, feito: boolean) => {
    const novas = (plano.prioridades || []).map((x) => (x.ordem === ordem ? { ...x, feito, feito_em: feito ? new Date().toISOString() : null } : x));
    setPlanos((ps) => ps.map((x) => (x.id === plano.id ? { ...x, prioridades: novas } : x)));
    try {
      await salvarPrioridades(plano.id, novas);
    } catch (e: any) {
      toast.error("Não salvou", { description: e?.message });
      carregar();
      return;
    }
    if (feito)
      toast.success("Feito ✓", {
        duration: 5000,
        action: { label: "Desfazer", onClick: () => marcarFeito({ ...plano, prioridades: novas }, ordem, false) },
      });
  };

  const botaoFeito = (p: Plano, x: PlanoPrioridade) => (
    <button
      type="button"
      role="checkbox"
      aria-checked={!!x.feito}
      aria-label={x.feito ? "Desmarcar como feito" : "Marcar como feito"}
      title={x.feito ? "Desmarcar" : "Marcar como feito"}
      onClick={() => marcarFeito(p, x.ordem, !x.feito)}
      className={`inline-flex items-center justify-center w-5 h-5 rounded-md border-2 shrink-0 transition-colors ${
        x.feito ? "bg-primary border-primary text-primary-foreground" : "border-muted-foreground/50 hover:border-primary"
      }`}
    >
      {x.feito && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
    </button>
  );

  const abrirLead = (id?: string | null) => id && onIr?.("leads", { id });
  const nomeLead = (id?: string | null) => (id && leads[id]?.nome) || "Lead";
  const chave = (p: Plano, m: PlanoMensagem) => `${p.id}:${m.ordem}`;

  // um balão de mensagem com aprovar / editar / descartar / WhatsApp (chamado como função, não como componente)
  const mensagemCard = (p: Plano, m: PlanoMensagem, mostrarPara = true) => {
                const st = STATUS[m.status] || STATUS.pendente;
                const emEdicao = editando?.planoId === p.id && editando.ordem === m.ordem;
                const leadMsg = m.lead_id || p.lead_id;
                const zap = celular && (m.status === "aprovada" || m.status === "editada") ? linkWhatsApp(leadMsg ? leads[leadMsg]?.telefone : null, m.texto) : null;
                const k = chave(p, m);
                return (
                  <div key={m.ordem} className={`rounded-xl bg-muted/40 p-3 ${m.status === "descartada" ? "opacity-60" : ""}`}>
                    {mostrarPara && m.lead_id && m.lead_id !== p.lead_id && (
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
                            variant={celular ? "default" : "outline"}
                            disabled={!editando.texto.trim()}
                            onClick={() => {
                              const texto = editando.texto.trim();
                              setEditando(null);
                              mudarMensagem(p, m.ordem, (x) => ({ ...x, texto, status: "editada" }));
                            }}
                          >
                            Salvar e aprovar
                          </Button>
                          {!celular && (
                            <Button
                              size="sm"
                              className="gap-1"
                              disabled={!editando.texto.trim()}
                              onClick={async () => {
                                const texto = editando.texto.trim();
                                setEditando(null);
                                const novas = (p.mensagens || []).map((x) => (x.ordem === m.ordem ? { ...x, texto, status: "editada" as const } : x));
                                setPlanos((ps) => ps.map((x) => (x.id === p.id ? { ...x, mensagens: novas } : x)));
                                try {
                                  await salvarMensagens(p.id, novas);
                                } catch (e: any) {
                                  return toast.error("Não salvou", { description: e?.message });
                                }
                                enviarUma({ ...p, mensagens: novas }, m.ordem);
                              }}
                            >
                              <Send className="w-3.5 h-3.5" /> Salvar e enviar
                            </Button>
                          )}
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
                                    <>
                                      <Button size="sm" variant="ghost" className="h-8 rounded-full gap-1 text-muted-foreground" onClick={() => mudarMensagem(p, m.ordem, (x) => ({ ...x, status: "pendente" }))}>
                                        <RotateCcw className="w-3.5 h-3.5" /> Desaprovar
                                      </Button>
                                      {!celular && (
                                        <Button size="sm" className="h-8 rounded-full gap-1" onClick={() => enviarUma(p, m.ordem)} title="Envia só esta mensagem agora pelo WhatsApp Web (2 minutos entre envios)">
                                          <Send className="w-3.5 h-3.5" /> Enviar
                                        </Button>
                                      )}
                                    </>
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
  };

  const linhaPrioridade = (p: Plano, x: PlanoPrioridade) => (
    <li key={x.ordem} className={`flex gap-2 items-start ${x.feito ? "opacity-60" : ""}`}>
      <span className="pt-0.5">{botaoFeito(p, x)}</span>
      <span className="tabular-nums text-muted-foreground w-12 shrink-0">{x.bloco || `${x.ordem}.`}</span>
      <span className={`flex-1 min-w-0 ${x.feito ? "line-through" : ""}`}>
        <TextoPlano texto={x.acao} className="inline-block align-top" />
        {x.lead_id && (
          <button className="ml-1 font-semibold text-primary hover:underline" onClick={() => abrirLead(x.lead_id)}>
            {nomeLead(x.lead_id)}
          </button>
        )}
      </span>
    </li>
  );

  // um lead dentro do grupo: o que falta para subir, a ação e as mensagens dele para aprovar
  const leadDoGrupo = (p: Plano, x: ItemGrupo, msgsDoLead: PlanoMensagem[]) => {
    const k = `${p.id}:${x.ordem}`;
    const aberto = abertos.has(k);
    const pendentes = msgsDoLead.filter((m) => m.status === "pendente" || m.status === "editada" || m.status === "aprovada").length;
    const nome = x.nome || (x.lead_id ? nomeLead(x.lead_id) : "Lead fora do Inmovya");
    return (
      <li key={x.ordem} className={`rounded-xl border bg-background/60 transition-shadow ${aberto ? "shadow-sm ring-1 ring-primary/20" : "hover:shadow-sm"}`}>
        <div className="flex items-center gap-2.5 p-2.5 min-w-0">
          {botaoFeito(p, x)}
          <button
            type="button"
            onClick={() => alternarAberto(k)}
            aria-expanded={aberto}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="relative shrink-0">
              <FotoLead leadId={x.lead_id} nome={nome} tamanho={40} />
              <span className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full ring-2 ring-background ${COR_ETAPA[x.etapa] || "bg-muted-foreground"}`} aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 min-w-0">
                <span className="font-semibold truncate">{nome}</span>
                {pendentes > 0 && (
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-primary/10 text-primary px-1.5 py-0.5 text-[11px] font-semibold shrink-0">
                    <MessageCircle className="w-3 h-3" /> {pendentes}
                  </span>
                )}
              </span>
              <span className="block text-xs text-muted-foreground truncate">{x.o_que_falta ? `Falta: ${x.o_que_falta}` : x.acao}</span>
            </span>
            <span className="flex flex-col items-end gap-0.5 shrink-0">
              {x.bloco && <span className="text-xs tabular-nums font-medium">{x.bloco}</span>}
              <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground">
                {x.etapa} <ArrowRight className="w-3 h-3" /> {x.proxima_etapa}
              </span>
            </span>
            <ChevronDown className={`w-4 h-4 text-muted-foreground shrink-0 transition-transform ${aberto ? "rotate-180" : ""}`} />
          </button>
        </div>
        {aberto && (
          <div className="px-3 pb-3 space-y-3 border-t pt-3">
            {x.o_que_falta && (
              <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-sm">
                <span className="block text-[11px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300 mb-0.5">Falta para subir</span>
                <span className="font-medium">{x.o_que_falta}</span>
              </div>
            )}
            <div className="text-sm">
              <span className="block text-[11px] font-bold uppercase tracking-wide text-muted-foreground mb-1">O que fazer</span>
              <TextoPlano texto={x.acao} />
            </div>
            {msgsDoLead.map((m) => mensagemCard(p, m, false))}
            {x.lead_id && (
              <Button size="sm" variant="ghost" className="h-8 rounded-full gap-1 text-muted-foreground" onClick={() => abrirLead(x.lead_id)}>
                Abrir lead <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            )}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-4 max-w-3xl">
      <header className="troca-bloco flex items-center justify-between gap-3 px-1">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">O Plano</h1>
          <p className="text-sm text-muted-foreground">Você aprova antes de qualquer envio.</p>
        </div>
        <div className="flex gap-2 shrink-0">
          <Button variant="outline" onClick={() => setAnalisar(true)} className="rounded-full gap-2" title="Escolher um ou mais leads para o time analisar">
            <Sparkles className="w-4 h-4" />
            <span className="hidden sm:inline">Analisar leads</span>
            <span className="sm:hidden">Analisar</span>
          </Button>
          <Button onClick={planoDoDia} disabled={gerando} className="rounded-full gap-2">
            {gerando ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarDays className="w-4 h-4" />}
            Plano do Dia
          </Button>
        </div>
        <AnalisarLeadsDialog open={analisar} onOpenChange={setAnalisar} />
      </header>

      {preparando && !leitura && (
        <div className="troca-bloco flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2 text-sm" aria-live="polite">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          {preparando}
        </div>
      )}
      {leitura && (
        <div className="troca-bloco flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2 text-sm" aria-live="polite">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          {leitura.aviso || (leitura.fase === "lista" ? "Lendo as etiquetas do WhatsApp…" : leitura.fase === "pronto" ? "Montando o pedido…" : `Lendo ${leitura.lidos} de ${leitura.total} conversas…`)}
        </div>
      )}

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
                <div className="text-sm font-semibold truncate">{p.tipo === "dia" ? "Plano do Dia" : p.tipo === "leads" ? `Análise de ${(p.contexto?.leads || []).length} leads` : nomeLead(p.lead_id)}</div>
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
          const ctx = p.pedido_id ? pedidoPorId.get(p.pedido_id)?.contexto : null;
          const grupos = !p.lead_id ? montarGrupos(p, ctx) : null;
          const leit = grupos ? leituraDoPedido(ctx) : null;
          const idsNosGrupos = new Set((grupos?.itens || []).map((x) => x.lead_id).filter(Boolean) as string[]);
          return (
            <article key={p.id} className="troca-bloco rounded-2xl border bg-card p-4 space-y-3">
              {/* cabeçalho: quem, etapa, prazo */}
              <div className="flex items-baseline gap-2 min-w-0">
                {p.lead_id ? (
                  <button onClick={() => abrirLead(p.lead_id)} className="font-bold truncate hover:underline text-left">
                    {lead?.nome || "Lead"}
                  </button>
                ) : (
                  <span className="font-bold">{ctx?.leads && !ctx?.totais ? `Análise de ${ctx.leads.length} lead${ctx.leads.length === 1 ? "" : "s"}` : "Plano do Dia"}</span>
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

              {p.proximo_passo && <TextoPlano texto={p.proximo_passo} className="text-[15px] font-medium" />}

              {p.diagnostico && (
                <details className="group">
                  <summary className="cursor-pointer list-none text-xs font-semibold text-muted-foreground hover:text-foreground inline-flex items-center gap-1 select-none">
                    <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" /> Diagnóstico
                  </summary>
                  <div className="text-sm text-muted-foreground mt-1.5 space-y-2">
                    {p.diagnostico.split(/\n+/).map((par, i) => (
                      <TextoPlano key={i} texto={par} />
                    ))}
                  </div>
                </details>
              )}

              {grupos ? (
                <>
                  {leit && (
                    <div className="rounded-xl bg-muted/40 px-3 py-2 text-sm space-y-1">
                      <div className="flex items-center gap-1.5">
                        {leit.lidos < leit.total || leit.incompletas.length > 0 ? <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" /> : <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
                        <span className="font-semibold tabular-nums">
                          {leit.lidos} de {leit.total} leads lidos
                        </span>
                        <span className="text-muted-foreground tabular-nums truncate">
                          · 70%: {leit.totais["70"] ?? 0} · 50%: {leit.totais["50"] ?? 0} · 20%: {leit.totais["20"] ?? 0}
                        </span>
                      </div>
                      {leit.naoLidos.length > 0 && (
                        <p className="text-xs text-muted-foreground">Não li: {leit.naoLidos.map((n: any) => `${n.nome || n.telefone} (${n.motivo})`).join("; ")}</p>
                      )}
                      {leit.incompletas.length > 0 && (
                        <details className="group">
                          <summary className="cursor-pointer list-none text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1 select-none">
                            <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" /> {leit.incompletas.length} conversa(s) incompleta(s)
                          </summary>
                          <ul className="text-xs text-muted-foreground mt-1 space-y-0.5">
                            {leit.incompletas.map((n: any, i: number) => (
                              <li key={i}>
                                {n.nome || n.telefone}: {n.motivo || "conversa incompleta"}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                  )}
                  {msgs.filter((m) => !m.lead_id || !idsNosGrupos.has(m.lead_id)).map((m) => mensagemCard(p, m))}
                  {(() => {
                    const doLead = (x: ItemGrupo) => (x.lead_id ? msgs.filter((m) => m.lead_id === x.lead_id) : []);
                    const etapas = GRUPOS.map((g) => {
                      const todos = grupos.itens.filter((x) => x.etapa === g.etapa);
                      const abertosG = todos.filter((x) => !x.feito);
                      return { ...g, todos, abertosG, agir: abertosG.filter((x) => x.situacaoFinal === "agir_hoje").length };
                    }).filter((g) => g.todos.length > 0);
                    if (!etapas.length) return null;
                    const escolha = abaPlano[p.id] || {};
                    const atual = etapas.find((g) => g.etapa === escolha.etapa) || etapas.find((g) => g.abertosG.length > 0) || etapas[0];
                    const conta = (v: Situacao) => (v === "todos" ? atual.abertosG.length : atual.abertosG.filter((x) => x.situacaoFinal === v).length);
                    const sit: Situacao = escolha.sit && (escolha.etapa === atual.etapa || !escolha.etapa) ? escolha.sit : conta("agir_hoje") > 0 ? "agir_hoje" : "todos";
                    const lista = sit === "todos" ? atual.abertosG : atual.abertosG.filter((x) => x.situacaoFinal === sit);
                    const feitosPlano = prios.filter((x) => x.feito).length;
                    return (
                      <section aria-label="Leads do dia por etapa" className="space-y-3">
                        {prios.length > 0 && (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
                              <span>Progresso do dia</span>
                              <span className="font-semibold text-foreground">
                                {feitosPlano} de {prios.length} feitos
                              </span>
                            </div>
                            <div className="h-2 rounded-full bg-muted overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={prios.length} aria-valuenow={feitosPlano}>
                              <div className="h-full rounded-full bg-emerald-500 transition-all duration-500" style={{ width: `${Math.round((feitosPlano / prios.length) * 100)}%` }} />
                            </div>
                          </div>
                        )}
                        <div className="grid gap-1.5 rounded-xl bg-muted/50 p-1" style={{ gridTemplateColumns: `repeat(${etapas.length}, minmax(0, 1fr))` }} role="tablist">
                          {etapas.map((g) => {
                            const ativo = g.etapa === atual.etapa;
                            return (
                              <button
                                key={g.etapa}
                                type="button"
                                role="tab"
                                aria-selected={ativo}
                                onClick={() => setAbaPlano((s) => ({ ...s, [p.id]: { etapa: g.etapa } }))}
                                className={`rounded-lg px-2 py-2 text-left transition-all min-w-0 ${ativo ? "bg-background shadow-sm" : "hover:bg-background/50 text-muted-foreground"}`}
                              >
                                <span className="flex items-center gap-1.5 text-xs font-bold truncate">
                                  <span className={`w-2 h-2 rounded-full shrink-0 ${COR_ETAPA[g.etapa]}`} aria-hidden />
                                  {g.titulo}
                                </span>
                                <span className="block text-[11px] tabular-nums truncate mt-0.5">
                                  <span className={`text-base font-extrabold ${ativo ? "text-foreground" : ""}`}>{g.abertosG.length}</span>
                                  {g.agir > 0 ? ` · ${g.agir} hoje` : g.abertosG.length === 0 ? " · tudo feito" : ""}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        <div className="flex gap-1.5 overflow-x-auto pb-0.5 -mx-1 px-1">
                          {SITUACOES.map((o) => {
                            const n = conta(o.v);
                            if (!n && o.v !== "todos" && o.v !== sit) return null;
                            const ativo = o.v === sit;
                            return (
                              <button
                                key={o.v}
                                type="button"
                                onClick={() => setAbaPlano((s) => ({ ...s, [p.id]: { etapa: atual.etapa, sit: o.v } }))}
                                className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold tabular-nums transition-colors ${ativo ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-muted text-muted-foreground"}`}
                              >
                                {o.rot} {n}
                              </button>
                            );
                          })}
                        </div>
                        {lista.length > 0 ? (
                          <ul className="space-y-2">{lista.map((x) => leadDoGrupo(p, x, doLead(x)))}</ul>
                        ) : (
                          <div className="rounded-xl border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                            {atual.abertosG.length === 0 ? (
                              <span className="inline-flex items-center gap-1.5">
                                <Check className="w-4 h-4 text-emerald-600" /> Tudo feito nesta etapa.
                              </span>
                            ) : (
                              "Nada aqui. Veja os outros filtros."
                            )}
                          </div>
                        )}
                      </section>
                    );
                  })()}
                  {grupos.rotina.some((x) => !x.feito) && (
                    <details className="group" open>
                      <summary className="cursor-pointer list-none text-xs font-semibold text-muted-foreground hover:text-foreground inline-flex items-center gap-1 select-none">
                        <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" /> Rotina do dia
                      </summary>
                      <ol className="space-y-1.5 text-sm mt-2">{grupos.rotina.filter((x) => !x.feito).map((x) => linhaPrioridade(p, x))}</ol>
                    </details>
                  )}
                </>
              ) : (
                <>
                  {msgs.map((m) => mensagemCard(p, m))}
                  {prios.some((x) => !x.feito) && <ol className="space-y-1.5 text-sm">{prios.filter((x) => !x.feito).map((x) => linhaPrioridade(p, x))}</ol>}
                </>
              )}
              {prios.some((x) => x.feito) && (
                <details className="group">
                  <summary className="cursor-pointer list-none text-xs font-semibold text-muted-foreground hover:text-foreground inline-flex items-center gap-1 select-none">
                    <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" /> Feitos ({prios.filter((x) => x.feito).length} de {prios.length})
                  </summary>
                  <ol className="space-y-1.5 text-sm mt-2">{prios.filter((x) => x.feito).map((x) => linhaPrioridade(p, x))}</ol>
                </details>
              )}
            </article>
          );
        })
      )}
    </div>
  );
}
