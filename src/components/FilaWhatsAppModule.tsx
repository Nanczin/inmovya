// Fila do WhatsApp — o Inmovya Scale no celular.
// Esteira de hoje e 1º contato: um toque abre o WhatsApp com o texto pronto e o Inmovya registra e avança o lead.
// Buscar lead: o cartão do lead (etapa, esteira, lembretes) para sincronizar com o que você vê no WhatsApp.
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MessageCircle, Loader2, RefreshCw, Paperclip, Search, Pencil, RotateCcw, Sparkles, Workflow, ExternalLink, Clock, Check, UserPlus } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { NEGOCIO_STAGES } from "@/lib/negociosStages";
import { gerarPlanoComAviso } from "@/lib/oPlano";
import { ColocarNaEsteiraDialog } from "@/components/esteiras/ColocarNaEsteiraDialog";
import { WhatsAppServidorCard } from "@/components/WhatsAppServidorCard";
import { FotoLead } from "@/components/FotoLead";
import {
  abrirConversa,
  anexosNaNuvem,
  buscarLeads,
  compartilharAnexos,
  desfazerEsteira,
  desfazerPrimeiro,
  esperaEnvio,
  esquecerBusca,
  filaDaEsteira,
  filaDoPrimeiroContato,
  registrarEsteira,
  registrarPrimeiro,
  type ItemEsteira,
  type ItemPrimeiro,
  type LeadFila,
} from "@/lib/filaCelular";

type Aba = "esteira" | "primeiro" | "buscar" | "servidor";
type Enviado = { chave: string; nome: string; quando: number; desfazer: () => Promise<void>; anexos?: ItemEsteira["passo"]["anexos"] };

const fmtData = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");

export function FilaWhatsAppModule({ onIr }: { onIr?: (m: string, p?: any) => void }) {
  const [aba, setAba] = useState<Aba>("esteira");
  const [esteira, setEsteira] = useState<ItemEsteira[] | null>(null);
  const [primeiro, setPrimeiro] = useState<ItemPrimeiro[] | null>(null);
  const [agenteLigado, setAgenteLigado] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [espera, setEspera] = useState(esperaEnvio());
  const [editados, setEditados] = useState<Record<string, string>>({});
  const [editando, setEditando] = useState<string | null>(null);
  const [enviados, setEnviados] = useState<Enviado[]>([]);
  const [ocupado, setOcupado] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const [e, p] = await Promise.all([filaDaEsteira(), filaDoPrimeiroContato().catch(() => ({ itens: [], agenteLigado: false }))]);
      setEsteira(e);
      setPrimeiro(p.itens);
      setAgenteLigado(p.agenteLigado);
    } catch (err: any) {
      toast.error("Não consegui carregar a fila", { description: err?.message });
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => {
    carregar();
    const t = window.setInterval(() => setEspera(esperaEnvio()), 1000);
    const foco = () => carregar();
    window.addEventListener("focus", foco);
    return () => {
      window.clearInterval(t);
      window.removeEventListener("focus", foco);
    };
  }, [carregar]);

  const enviar = async (chave: string, nome: string, fone: string, texto: string, registrar: () => Promise<() => Promise<void>>, anexos?: Enviado["anexos"]) => {
    const falta = esperaEnvio();
    if (falta > 0) return toast.info(`Espere ${Math.ceil(falta / 1000)} s`, { description: "No mínimo 2 minutos entre um envio e outro." });
    if (fone.replace(/\D/g, "").length < 12) return toast.error("Lead sem telefone válido");
    setOcupado(chave);
    try {
      const desfazer = await registrar();
      abrirConversa(fone, texto); // abre o WhatsApp com o texto pronto: é só apertar enviar
      setEnviados((s) => [{ chave, nome, quando: Date.now(), desfazer, anexos }, ...s].slice(0, 20));
      setEsteira((s) => s && s.filter((x) => `e:${x.lead.id}` !== chave));
      setPrimeiro((s) => s && s.filter((x) => `p:${x.lead.id}` !== chave));
      setEspera(esperaEnvio());
    } catch (e: any) {
      toast.error("Não registrei", { description: e?.message });
      carregar();
    } finally {
      setOcupado(null);
    }
  };

  const enviarEsteira = (it: ItemEsteira) => {
    const chave = `e:${it.lead.id}`;
    const texto = editados[chave] ?? it.texto;
    enviar(chave, it.lead.nome, it.fone, texto, async () => {
      const antes = await registrarEsteira({ ...it, texto });
      return () => desfazerEsteira(it.lead.id, antes);
    }, it.passo.anexos);
  };
  const enviarPrimeiro = (it: ItemPrimeiro) => {
    const chave = `p:${it.lead.id}`;
    const texto = editados[chave] ?? it.texto;
    enviar(chave, it.lead.nome, it.fone, texto, async () => {
      await registrarPrimeiro({ ...it, texto });
      return () => desfazerPrimeiro(it.lead.id);
    });
  };

  const desfazer = async (e: Enviado) => {
    try {
      await e.desfazer();
      setEnviados((s) => s.filter((x) => x !== e));
      toast.success("Desfeito: o lead voltou para a fila");
      carregar();
    } catch (err: any) {
      toast.error("Não consegui desfazer", { description: err?.message });
    }
  };

  const botao = (chave: string, onClick: () => void) => (
    <Button onClick={onClick} disabled={!!ocupado} className="h-10 rounded-full gap-1.5 bg-[#0a8f4e] hover:bg-[#0a8f4e]/90 text-white font-bold flex-1 sm:flex-none">
      {ocupado === chave ? <Loader2 className="w-4 h-4 animate-spin" /> : espera > 0 ? <Clock className="w-4 h-4" /> : <MessageCircle className="w-4 h-4" />}
      {espera > 0 ? `${Math.ceil(espera / 1000)} s` : "Enviar no WhatsApp"}
    </Button>
  );

  const textoDe = (chave: string, texto: string) =>
    editando === chave ? (
      <div className="space-y-2">
        <Textarea value={editados[chave] ?? texto} onChange={(e) => setEditados((s) => ({ ...s, [chave]: e.target.value }))} rows={6} aria-label="Texto da mensagem" autoFocus />
        <div className="flex justify-end">
          <Button size="sm" variant="ghost" onClick={() => setEditando(null)}>
            Pronto
          </Button>
        </div>
      </div>
    ) : (
      <p className="text-sm whitespace-pre-wrap rounded-xl bg-muted/40 p-3">{editados[chave] ?? texto}</p>
    );

  const contagem = { esteira: esteira?.length ?? 0, primeiro: primeiro?.length ?? 0 };

  return (
    <div className="space-y-4 max-w-2xl">
      <header className="troca-bloco flex items-center justify-between gap-3 px-1">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">Fila do WhatsApp</h1>
          <p className="text-sm text-muted-foreground">Um toque abre o WhatsApp com o texto pronto. O Inmovya registra e avança o lead.</p>
        </div>
        <Button variant="outline" size="icon" className="rounded-full shrink-0" onClick={() => { esquecerBusca(); carregar(); }} aria-label="Atualizar" title="Atualizar">
          <RefreshCw className={`w-4 h-4 ${carregando ? "animate-spin" : ""}`} />
        </Button>
      </header>

      <div className="troca-bloco inline-flex rounded-full bg-muted/70 p-1 max-w-full overflow-x-auto" role="tablist">
        {(
          [
            ["esteira", `Esteira de hoje${esteira ? ` (${contagem.esteira})` : ""}`],
            ["primeiro", `1º contato${primeiro ? ` (${contagem.primeiro})` : ""}`],
            ["buscar", "Buscar lead"],
            ["servidor", "Servidor"],
          ] as [Aba, string][]
        ).map(([v, r]) => (
          <button key={v} role="tab" aria-selected={aba === v} onClick={() => setAba(v)} className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-semibold transition-colors ${aba === v ? "bg-card shadow-sm" : "text-muted-foreground"}`}>
            {r}
          </button>
        ))}
      </div>

      {(aba === "esteira" || aba === "primeiro") && espera > 0 && (
        <div className="troca-bloco rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-sm flex items-center gap-2" aria-live="polite">
          <Clock className="w-4 h-4 text-amber-600" /> Próximo envio liberado em <b className="tabular-nums">{Math.ceil(espera / 1000)} s</b> (regra dos 2 minutos).
        </div>
      )}

      {/* enviados agora (com desfazer e anexos) */}
      {(aba === "esteira" || aba === "primeiro") && enviados.length > 0 && (
        <section className="troca-bloco rounded-2xl border bg-card divide-y">
          {enviados.slice(0, 5).map((e) => {
            const anexos = anexosNaNuvem(e.anexos);
            return (
              <div key={e.chave + e.quando} className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-sm">
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="flex-1 min-w-0 truncate">
                  <b>{e.nome}</b> <span className="text-muted-foreground">registrado</span>
                </span>
                {anexos.length > 0 && (
                  <Button size="sm" variant="outline" className="h-8 rounded-full gap-1" onClick={() => compartilharAnexos(anexos).catch((err) => toast.error(err?.message || "Não compartilhou"))}>
                    <Paperclip className="w-3.5 h-3.5" /> Anexo{anexos.length > 1 ? `s (${anexos.length})` : ""}
                  </Button>
                )}
                <Button size="sm" variant="ghost" className="h-8 rounded-full gap-1" onClick={() => desfazer(e)}>
                  <RotateCcw className="w-3.5 h-3.5" /> Desfazer
                </Button>
              </div>
            );
          })}
        </section>
      )}

      {aba === "esteira" &&
        (esteira === null ? (
          <Carregando />
        ) : esteira.length === 0 ? (
          <Vazio texto="Ninguém na esteira para hoje." />
        ) : (
          esteira.map((it) => {
            const chave = `e:${it.lead.id}`;
            const anexos = it.passo.anexos || [];
            return (
              <article key={chave} className="troca-bloco rounded-2xl border bg-card p-4 space-y-3">
                <div className="flex items-center gap-2 min-w-0">
                  <FotoLead leadId={it.lead.id} nome={it.lead.nome} tamanho={32} />
                  <button className="font-bold truncate hover:underline text-left" onClick={() => onIr?.("leads", { id: it.lead.id })}>
                    {it.lead.nome}
                  </button>
                  <span className="ml-auto text-xs text-muted-foreground shrink-0">
                    {it.esteira.nome} · D{it.dia}/{it.total}
                  </span>
                </div>
                {textoDe(chave, it.texto)}
                {anexos.length > 0 && (
                  <p className="text-xs text-muted-foreground flex items-center gap-1">
                    <Paperclip className="w-3.5 h-3.5" /> {anexos.length} anexo{anexos.length > 1 ? "s" : ""}
                    {anexosNaNuvem(anexos).length < anexos.length ? " — alguns só no computador" : " — depois de enviar o texto, toque em Anexo"}
                  </p>
                )}
                <div className="flex items-center gap-2">
                  {botao(chave, () => enviarEsteira(it))}
                  <Button size="icon" variant="ghost" className="rounded-full h-10 w-10" onClick={() => setEditando(editando === chave ? null : chave)} aria-label="Editar texto" title="Editar texto">
                    <Pencil className="w-4 h-4" />
                  </Button>
                </div>
              </article>
            );
          })
        ))}

      {aba === "primeiro" &&
        (primeiro === null ? (
          <Carregando />
        ) : (
          <>
            {agenteLigado && primeiro.length > 0 && (
              <p className="text-xs text-muted-foreground px-1">O 1º contato automático está ligado no computador: se ele mandar antes, o lead some daqui sozinho.</p>
            )}
            {primeiro.length === 0 ? (
              <Vazio texto="Nenhum lead novo esperando o 1º contato." />
            ) : (
              primeiro.map((it) => {
                const chave = `p:${it.lead.id}`;
                return (
                  <article key={chave} className="troca-bloco rounded-2xl border bg-card p-4 space-y-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <FotoLead leadId={it.lead.id} nome={it.lead.nome} tamanho={32} />
                      <button className="font-bold truncate hover:underline text-left" onClick={() => onIr?.("leads", { id: it.lead.id })}>
                        {it.lead.nome}
                      </button>
                      <span className="ml-auto text-xs text-muted-foreground shrink-0">
                        {it.lead.origem || "lead novo"} · {fmtData(it.lead.created_at)}
                      </span>
                    </div>
                    {textoDe(chave, it.texto)}
                    <div className="flex items-center gap-2">
                      {botao(chave, () => enviarPrimeiro(it))}
                      <Button size="icon" variant="ghost" className="rounded-full h-10 w-10" onClick={() => setEditando(editando === chave ? null : chave)} aria-label="Editar texto" title="Editar texto">
                        <Pencil className="w-4 h-4" />
                      </Button>
                    </div>
                  </article>
                );
              })
            )}
          </>
        ))}

      {aba === "buscar" && <BuscarLead onIr={onIr} />}
      {aba === "servidor" && <WhatsAppServidorCard />}
    </div>
  );
}

const Carregando = () => (
  <div className="flex items-center gap-2 text-sm text-muted-foreground px-1">
    <Loader2 className="w-4 h-4 animate-spin" /> Carregando…
  </div>
);
const Vazio = ({ texto }: { texto: string }) => (
  <div className="troca-bloco rounded-2xl border border-dashed p-8 text-center">
    <Check className="w-7 h-7 mx-auto text-emerald-500" />
    <p className="font-semibold mt-2">{texto}</p>
  </div>
);

// ---------- cartão do lead ----------
function BuscarLead({ onIr }: { onIr?: (m: string, p?: any) => void }) {
  const [termo, setTermo] = useState("");
  const [achados, setAchados] = useState<LeadFila[]>([]);
  const [lead, setLead] = useState<LeadFila | null>(null);
  const [esteiraNome, setEsteiraNome] = useState<string | null>(null);
  const [lembretes, setLembretes] = useState<{ title: string; due_date: string | null }[]>([]);
  const [naEsteira, setNaEsteira] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(async () => setAchados(await buscarLeads(termo)), 200);
    return () => window.clearTimeout(t);
  }, [termo]);

  const abrir = async (l: LeadFila) => {
    setLead(l);
    setAchados([]);
    const [{ data: e }, { data: t }] = await Promise.all([
      l.esteira_id ? supabase.from("esteiras").select("nome").eq("id", l.esteira_id).maybeSingle() : Promise.resolve({ data: null } as any),
      supabase.from("tasks").select("title, due_date").eq("lead_id", l.id).neq("status", "completed").order("due_date").limit(5),
    ]);
    setEsteiraNome((e as any)?.nome || null);
    setLembretes((t as any[]) || []);
  };
  const recarregarLead = async () => {
    if (!lead) return;
    const { data } = await supabase.from("leads").select("id, nome, telefone, status, tags, observacoes, esteira_id, esteira_passo, esteira_proximo, esteira_ultimo_envio, ultimo_contato").eq("id", lead.id).maybeSingle();
    if (data) abrir(data as LeadFila);
    esquecerBusca();
  };

  const mudarEtapa = async (valor: string) => {
    if (!lead) return;
    const antes = lead.status;
    setLead({ ...lead, status: valor });
    const { error } = await supabase.from("leads").update({ status: valor }).eq("id", lead.id);
    if (error) {
      setLead({ ...lead, status: antes });
      return toast.error("Não mudei a etapa", { description: error.message });
    }
    await supabase.from("lead_timeline").insert({ lead_id: lead.id, type: "status_change", title: "Etapa alterada pelo celular", description: `${antes || "—"} → ${valor}`, author: "Fila do WhatsApp" });
    esquecerBusca();
    window.dispatchEvent(new Event("refreshLeads"));
    toast.success(`Etapa: ${valor}`);
  };

  const fone = String(lead?.telefone || "").replace(/\D/g, "");
  const foneZap = fone.length === 10 || fone.length === 11 ? `55${fone}` : fone;
  const etapas = useMemo(() => NEGOCIO_STAGES.map((s) => s.value), []);

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="absolute left-3 top-3 w-4 h-4 text-muted-foreground" />
        <Input value={termo} onChange={(e) => { setTermo(e.target.value); setLead(null); }} placeholder="Nome ou telefone do lead…" className="pl-9 h-10 rounded-full" inputMode="search" aria-label="Buscar lead" />
      </div>
      {achados.length > 0 && !lead && (
        <div className="rounded-2xl border bg-card divide-y">
          {achados.map((l) => (
            <button key={l.id} onClick={() => abrir(l)} className="w-full flex items-center gap-2 px-3 py-2.5 text-left hover:bg-muted/50">
              <span className="flex-1 min-w-0">
                <span className="block font-semibold truncate">{l.nome}</span>
                <span className="block text-xs text-muted-foreground">{l.telefone}</span>
              </span>
              {l.status && <span className="text-xs text-muted-foreground shrink-0">{l.status}</span>}
            </button>
          ))}
        </div>
      )}
      {termo.trim().length >= 2 && !achados.length && !lead && <p className="text-sm text-muted-foreground px-1">Nenhum lead com esse nome ou telefone. Quem não está no Inmovya precisa ser cadastrado.</p>}

      {lead && (
        <article className="rounded-2xl border bg-card p-4 space-y-4">
          <div className="flex items-center gap-3 min-w-0">
            <FotoLead leadId={lead.id} nome={lead.nome} tamanho={48} />
            <div className="min-w-0">
              <h2 className="text-lg font-bold truncate">{lead.nome}</h2>
              <p className="text-sm text-muted-foreground">{lead.telefone}</p>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm space-y-1">
              <span className="text-xs font-semibold text-muted-foreground">Etapa</span>
              <Select value={lead.status || ""} onValueChange={mudarEtapa}>
                <SelectTrigger aria-label="Etapa do lead">
                  <SelectValue placeholder="Sem etapa" />
                </SelectTrigger>
                <SelectContent>
                  {etapas.map((v) => (
                    <SelectItem key={v} value={v}>
                      {v}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <div className="text-sm space-y-1">
              <span className="text-xs font-semibold text-muted-foreground">Esteira</span>
              <p className="rounded-md border px-3 py-2">
                {lead.esteira_id ? `${esteiraNome || "Esteira"} · D${(lead.esteira_passo || 0) + 1} · próximo ${fmtData(lead.esteira_proximo)}` : "Fora da esteira"}
              </p>
            </div>
          </div>
          {lembretes.length > 0 && (
            <div className="space-y-1">
              <span className="text-xs font-semibold text-muted-foreground">Lembretes</span>
              {lembretes.map((t, i) => (
                <p key={i} className="text-sm flex gap-2">
                  <Clock className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" /> {t.title} <span className="text-muted-foreground">{fmtData(t.due_date)}</span>
                </p>
              ))}
            </div>
          )}
          {lead.observacoes && <p className="text-sm text-muted-foreground whitespace-pre-wrap line-clamp-4">{lead.observacoes}</p>}
          <div className="grid grid-cols-2 gap-2">
            <Button className="rounded-full gap-1.5 bg-[#0a8f4e] hover:bg-[#0a8f4e]/90 text-white" disabled={foneZap.length < 12} onClick={() => abrirConversa(foneZap)}>
              <MessageCircle className="w-4 h-4" /> Conversa
            </Button>
            <Button variant="outline" className="rounded-full gap-1.5" onClick={() => gerarPlanoComAviso(lead.id)}>
              <Sparkles className="w-4 h-4" /> Gerar Plano
            </Button>
            <Button variant="outline" className="rounded-full gap-1.5" onClick={() => setNaEsteira(true)}>
              <Workflow className="w-4 h-4" /> {lead.esteira_id ? "Mudar esteira" : "Pôr na esteira"}
            </Button>
            <Button variant="outline" className="rounded-full gap-1.5" onClick={() => onIr?.("leads", { id: lead.id })}>
              <ExternalLink className="w-4 h-4" /> Abrir lead
            </Button>
          </div>
          <ColocarNaEsteiraDialog open={naEsteira} onOpenChange={setNaEsteira} leadIds={[lead.id]} esteiraId={lead.esteira_id} aoConcluir={recarregarLead} />
        </article>
      )}
      {!lead && termo.trim().length < 2 && (
        <p className="text-sm text-muted-foreground px-1 flex items-center gap-2">
          <UserPlus className="w-4 h-4" /> Digite o nome ou o telefone de quem está falando com você no WhatsApp.
        </p>
      )}
    </div>
  );
}
