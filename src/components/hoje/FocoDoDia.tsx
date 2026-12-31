// Tela Hoje: os leads mais quentes e as tarefas do dia, cada um com "como abordar"
// (o próximo passo e a mensagem que a Inmovya IA sugeriu a partir da conversa).
// Nada é enviado daqui: o botão do WhatsApp só abre a conversa com o texto pronto para você revisar.
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useLeads } from "@/context/LeadsContext";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { toast as toastSonner } from "sonner";
import { abrirWhatsAppComAviso } from "@/lib/agendaIrPara";
import { Check, ChevronDown, Copy, Flame, CalendarClock, MessageCircle, ArrowRight } from "lucide-react";

const db = supabase as any;
const ms = (iso?: string | null) => (iso ? new Date(iso).getTime() : 0);
const feito = (x: any) => !!x?.feito_em && ms(x.ultima_msg) <= ms(x.feito_em);
const haQuanto = (iso?: string | null) => {
  if (!iso) return "";
  const min = Math.round((Date.now() - ms(iso)) / 60000);
  if (min < 60) return `há ${Math.max(1, min)} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "ontem" : `há ${d} dias`;
};
const TEMP = {
  quente: { rot: "quente", cls: "bg-orange-500/15 text-orange-700 dark:text-orange-300" },
  morno: { rot: "morno", cls: "bg-amber-400/15 text-amber-700 dark:text-amber-300" },
  frio: { rot: "frio", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
} as Record<string, { rot: string; cls: string }>;

type Ia = { lead_id: string; etapa?: string; temperatura?: string; prioridade?: number; resumo?: string; proximo_passo?: string; mensagem_sugerida?: string; objecoes?: string[]; ultima_msg?: string; feito_em?: string };

function ComoAbordar({ ia, telefone, nome }: { ia?: Ia; telefone?: string | null; nome: string }) {
  const { toast } = useToast();
  const [aberto, setAberto] = useState(false);
  if (!ia?.proximo_passo && !ia?.mensagem_sugerida) return <p className="text-xs text-muted-foreground mt-1">A Inmovya IA ainda não leu a conversa deste lead.</p>;
  const msg = (ia.mensagem_sugerida || "").trim();
  return (
    <div className="mt-2 rounded-xl bg-muted/50 p-2.5 text-sm space-y-1.5">
      {ia.proximo_passo && (
        <p>
          <span className="font-semibold">Como abordar: </span>
          {ia.proximo_passo}
        </p>
      )}
      {!!ia.objecoes?.length && <p className="text-xs text-muted-foreground">Cuidado com: {ia.objecoes.slice(0, 3).join(" · ")}</p>}
      {msg && (
        <>
          <button type="button" className="flex items-center gap-1 text-xs font-semibold text-primary" onClick={() => setAberto((v) => !v)} aria-expanded={aberto}>
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${aberto ? "rotate-180" : ""}`} /> {aberto ? "Esconder a mensagem sugerida" : "Ver a mensagem sugerida"}
          </button>
          {aberto && (
            <div className="space-y-2">
              <p className="whitespace-pre-wrap rounded-lg border bg-card p-2.5 text-[13px] leading-relaxed">{msg}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => navigator.clipboard.writeText(msg).then(() => toastSonner.success("Mensagem copiada"))}>
                  <Copy className="w-3.5 h-3.5" /> Copiar
                </Button>
                {telefone && (
                  <Button size="sm" className="h-8 gap-1.5 bg-success text-success-foreground hover:bg-success/90" onClick={() => abrirWhatsAppComAviso(toast, telefone, msg)} title={`Abre a conversa com ${nome} com o texto pronto (você revisa e envia)`}>
                    <MessageCircle className="w-3.5 h-3.5" /> Abrir no WhatsApp
                  </Button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function FocoDoDia({ onIr, soTarefas = false }: { onIr?: (modulo: string, params?: any) => void; soTarefas?: boolean }) {
  const { leads } = useLeads();
  const porId = useMemo(() => new Map((leads as any[]).map((l) => [l.id, l])), [leads]);
  const [ias, setIas] = useState<Map<string, Ia>>(new Map());
  const [tarefas, setTarefas] = useState<any[]>([]);
  const [verTodos, setVerTodos] = useState(false);

  const ler = useCallback(async () => {
    const fimHoje = new Date();
    fimHoje.setHours(23, 59, 59, 999);
    const [a, t] = await Promise.all([
      db.from("lead_ia").select("lead_id, etapa, temperatura, prioridade, resumo, proximo_passo, mensagem_sugerida, objecoes, ultima_msg, feito_em").limit(2000),
      db.from("tasks").select("id, title, description, due_date, lead_id").eq("status", "pending").lte("due_date", fimHoje.toISOString()).order("due_date").limit(40),
    ]);
    setIas(new Map(((a.data as Ia[]) || []).map((x) => [x.lead_id, x])));
    setTarefas(t.data || []);
  }, []);
  useEffect(() => {
    ler();
    const t = window.setInterval(ler, 60_000);
    const mudou = () => ler();
    window.addEventListener("inmovya:dados-mudaram", mudou);
    return () => {
      window.clearInterval(t);
      window.removeEventListener("inmovya:dados-mudaram", mudou);
    };
  }, [ler]);

  // mais quentes: quem respondeu primeiro, depois temperatura e prioridade da IA, depois a conversa mais recente
  const quentes = useMemo(() => {
    const lista: { lead: any; ia?: Ia; nota: number }[] = [];
    for (const l of leads as any[]) {
      if (["Fechado", "Perdido"].includes(l.status)) continue;
      const ia = ias.get(l.id);
      const respondeu = /^respondeu$/i.test(String(l.status || "").trim());
      const temp = ia?.temperatura || "";
      if (!respondeu && temp !== "quente" && (ia?.prioridade || 0) < 4) continue;
      if (feito(ia) && !respondeu) continue;
      const nota = (respondeu ? 100 : 0) + (temp === "quente" ? 40 : temp === "morno" ? 15 : 0) + (ia?.prioridade || 0) * 8 + Math.max(0, 10 - (Date.now() - ms(ia?.ultima_msg || l.updated_at)) / 86400e3);
      lista.push({ lead: l, ia, nota });
    }
    return lista.sort((a, b) => b.nota - a.nota);
  }, [leads, ias]);
  const mostrar = verTodos ? quentes : quentes.slice(0, 6);

  const marcarFeito = async (leadId: string, nome: string) => {
    const quando = new Date().toISOString();
    setIas((m) => new Map(m).set(leadId, { ...(m.get(leadId) || { lead_id: leadId }), feito_em: quando }));
    const { error } = await db.from("lead_ia").update({ feito_em: quando }).eq("lead_id", leadId);
    if (error) toastSonner.error("Não consegui marcar: " + error.message);
    else toastSonner.success(`${nome}: feito`, { description: "Volta para cá quando ele mandar mensagem nova." });
  };
  const concluirTarefa = async (t: any) => {
    setTarefas((l) => l.filter((x) => x.id !== t.id));
    const { error } = await supabase.from("tasks").update({ status: "completed" }).eq("id", t.id);
    if (error) {
      setTarefas((l) => [...l, t].sort((a, b) => String(a.due_date).localeCompare(String(b.due_date))));
      return toastSonner.error("Não consegui concluir: " + error.message);
    }
    window.dispatchEvent(new CustomEvent("inmovya:dados-mudaram"));
    toastSonner.success(`Feito: ${t.title}`, {
      action: { label: "Desfazer", onClick: async () => { await supabase.from("tasks").update({ status: "pending" }).eq("id", t.id); ler(); } },
    });
  };
  const inicioDoDia = new Date();
  inicioDoDia.setHours(0, 0, 0, 0);

  const secaoTarefas = (
      <section className="rounded-2xl border bg-card p-4 sm:p-5 lg:col-span-2 self-start" aria-labelledby="t-tarefas">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 id="t-tarefas" className="font-bold flex items-center gap-2"><CalendarClock className="w-4 h-4 text-primary" /> Tarefas de hoje</h2>
          <Button variant="ghost" size="sm" className="h-8 gap-1" onClick={() => onIr?.("agenda")}>Agenda <ArrowRight className="w-3.5 h-3.5" /></Button>
        </div>
        {!tarefas.length ? (
          <p className="text-sm text-muted-foreground">Nada pendente para hoje.</p>
        ) : (
          <ul className="space-y-3">
            {tarefas.map((t) => {
              const d = new Date(t.due_date);
              const atrasado = d < inicioDoDia;
              const lead = t.lead_id ? porId.get(t.lead_id) : null;
              return (
                <li key={t.id} className="rounded-xl border p-3">
                  <div className="flex items-start gap-2">
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onIr?.("agenda", { id: t.id })}>
                      <span className={`block text-xs font-semibold ${atrasado ? "text-destructive" : "text-muted-foreground"}`}>
                        {atrasado ? `Atrasada · ${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}` : `Hoje · ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`}
                      </span>
                      <span className="block text-sm font-semibold">{t.title}</span>
                      {lead && <span className="block text-xs text-muted-foreground truncate">{lead.nome}{lead.status ? ` · ${lead.status}` : ""}</span>}
                    </button>
                    <Button size="sm" variant="outline" className="h-8 gap-1 shrink-0 border-emerald-500/40 text-emerald-700 dark:text-emerald-300" onClick={() => concluirTarefa(t)}>
                      <Check className="w-3.5 h-3.5" /> Feito
                    </Button>
                  </div>
                  {lead ? <ComoAbordar ia={ias.get(lead.id)} telefone={lead.telefone} nome={lead.nome} /> : t.description ? <p className="text-xs text-muted-foreground mt-1 line-clamp-3">{t.description}</p> : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
  );
  // lista curta do que fazer: primeiro o de hoje (pela hora), depois as atrasadas mais recentes
  const [verTodasTarefas, setVerTodasTarefas] = useState(false);
  const deHoje = tarefas.filter((t) => new Date(t.due_date) >= inicioDoDia);
  const atrasadas = tarefas.filter((t) => new Date(t.due_date) < inicioDoDia).sort((a, b) => String(b.due_date).localeCompare(String(a.due_date)));
  const fazer = [...deHoje, ...atrasadas];
  const LIMITE = 6;
  const listaFazer = verTodasTarefas ? fazer : fazer.slice(0, LIMITE);
  const oQueFazer = (
    <section className="rounded-2xl border bg-card p-4 sm:p-5" aria-labelledby="t-fazer">
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <h2 id="t-fazer" className="font-bold flex items-center gap-2"><CalendarClock className="w-4 h-4 text-primary" /> O que fazer hoje</h2>
        <span className="text-xs text-muted-foreground">
          {deHoje.length} hoje{atrasadas.length ? ` · ${atrasadas.length} atrasada${atrasadas.length > 1 ? "s" : ""}` : ""}
        </span>
      </div>
      {!fazer.length ? (
        <p className="text-sm text-muted-foreground">Nada pendente. 👍</p>
      ) : (
        <ul className="divide-y">
          {listaFazer.map((t) => {
            const d = new Date(t.due_date);
            const atrasado = d < inicioDoDia;
            const lead = t.lead_id ? porId.get(t.lead_id) : null;
            return (
              <li key={t.id} className="flex items-center gap-3 py-2">
                <button
                  type="button"
                  onClick={() => concluirTarefa(t)}
                  className="w-6 h-6 shrink-0 rounded-full border-2 border-muted-foreground/40 hover:border-emerald-500 hover:bg-emerald-500/10 flex items-center justify-center group"
                  aria-label={`Marcar como feito: ${t.title}`}
                  title="Marcar como feito"
                >
                  <Check className="w-3.5 h-3.5 text-emerald-600 opacity-0 group-hover:opacity-100" />
                </button>
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onIr?.("agenda", { id: t.id })}>
                  <span className="block text-sm font-medium truncate">{t.title}</span>
                  <span className={`block text-xs truncate ${atrasado ? "text-destructive" : "text-muted-foreground"}`}>
                    {atrasado ? `atrasada desde ${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}` : d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                    {lead && !String(t.title || "").toLowerCase().startsWith(String(lead.nome || "").split(" ")[0].toLowerCase()) ? ` · ${lead.nome}` : ""}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {fazer.length > LIMITE && (
        <Button variant="ghost" size="sm" className="mt-1" onClick={() => setVerTodasTarefas((v) => !v)}>
          {verTodasTarefas ? "Mostrar menos" : `Mais ${fazer.length - LIMITE}`}
        </Button>
      )}
    </section>
  );
  const abrirQuentes = () => window.dispatchEvent(new CustomEvent("inmovya:copiloto", { detail: { aba: "leads" } }));
  if (soTarefas) {
    return (
      <div className="space-y-3">
        {oQueFazer}
        <button type="button" onClick={abrirQuentes} className="w-full flex items-center gap-3 rounded-2xl border bg-card p-3.5 text-left hover:bg-muted/60 transition">
          <Flame className="w-5 h-5 text-orange-500 shrink-0" />
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-semibold">{quentes.length ? `${quentes.length} leads quentes para trabalhar` : "Leads quentes"}</span>
            <span className="block text-xs text-muted-foreground">Abrir no Copiloto, do mais quente para o mais frio, com como abordar cada um</span>
          </span>
          <ArrowRight className="w-4 h-4 text-muted-foreground shrink-0" />
        </button>
      </div>
    );
  }
  return (
    <div className="grid gap-4 lg:grid-cols-5">
      {/* leads mais quentes */}
      <section className="rounded-2xl border bg-card p-4 sm:p-5 lg:col-span-3" aria-labelledby="t-quentes">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
          <h2 id="t-quentes" className="font-bold flex items-center gap-2"><Flame className="w-4 h-4 text-orange-500" /> Leads mais quentes</h2>
          <span className="text-xs text-muted-foreground">{quentes.length ? `${quentes.length} para trabalhar` : ""}</span>
        </div>
        {!quentes.length ? (
          <p className="text-sm text-muted-foreground">Nenhum lead quente agora. Quando alguém responder ou a Inmovya IA marcar um lead como quente, ele aparece aqui.</p>
        ) : (
          <ul className="space-y-3">
            {mostrar.map(({ lead: l, ia }) => {
              const respondeu = /^respondeu$/i.test(String(l.status || "").trim());
              const t = TEMP[ia?.temperatura || ""];
              return (
                <li key={l.id} className="rounded-xl border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onIr?.("leads", { id: l.id })}>
                      <span className="block font-semibold truncate">{l.nome}</span>
                      <span className="block text-xs text-muted-foreground truncate">
                        {[ia?.etapa || l.status, ia?.ultima_msg ? `última conversa ${haQuanto(ia.ultima_msg)}` : null].filter(Boolean).join(" · ")}
                      </span>
                    </button>
                    {respondeu && <span className="text-[11px] font-semibold rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-2 py-0.5">respondeu</span>}
                    {t && <span className={`text-[11px] font-semibold rounded-full px-2 py-0.5 ${t.cls}`}>{t.rot}</span>}
                    <Button size="sm" variant="ghost" className="h-8 gap-1 text-emerald-700 dark:text-emerald-300" onClick={() => marcarFeito(l.id, l.nome)} title="Já abordei: tira da lista até ele responder de novo">
                      <Check className="w-3.5 h-3.5" /> Feito
                    </Button>
                  </div>
                  {ia?.resumo && <p className="text-sm text-muted-foreground mt-1.5 line-clamp-2">{ia.resumo}</p>}
                  <ComoAbordar ia={ia} telefone={l.telefone} nome={l.nome} />
                </li>
              );
            })}
          </ul>
        )}
        {quentes.length > 6 && (
          <Button variant="ghost" size="sm" className="mt-2" onClick={() => setVerTodos((v) => !v)}>
            {verTodos ? "Mostrar menos" : `Ver todos os ${quentes.length}`}
          </Button>
        )}
      </section>

      {secaoTarefas}
    </div>
  );
}
