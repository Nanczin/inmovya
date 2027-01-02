// Tela "Inmovya IA": configuração (chave do Groq), rodada automática a cada 2h, insights do dia e
// um cartão por lead (etapa, resumo, próximo passo, mensagem sugerida, perfil e imóveis do QuintoAndar).
// Também exporta IAAutomatica: roda sozinha enquanto o Inmovya e o WhatsApp Web estão abertos.
import { RegistrarLigacaoDialog } from "@/components/leads/RegistrarLigacaoDialog";
import { DefinirEtiquetaDialog, type LeadMini } from "@/components/DefinirEtiquetaDialog";
import { FotoLead } from "@/components/FotoLead";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Check, ChevronLeft, ChevronRight, MessageSquareText, SendHorizonal, Undo2, CalendarClock, Waypoints , Tag, Phone } from "lucide-react";
import { ConversaWhatsApp } from "@/components/ConversaWhatsApp";
import { toast } from "sonner";
import { Brain, Copy, ExternalLink, Home, KeyRound, Loader2, MessageCircle, Presentation, RefreshCw, Search, Sparkles, TrendingUp } from "lucide-react";
import { brl0 } from "@/lib/fluxoObra";
import { abrirWhatsAppComAviso } from "@/lib/agendaIrPara";
import { aplicarEtiquetasPendentes, buscarImoveisDetalhado, buscarIdealPelaConversa, iaRodando, lerConfig, rodadaIA, salvarConfig, testarChave, type IAConfig, type Imovel, type LeadIA, type Progresso } from "@/lib/inmovyaIA";
import { confirmar } from "@/lib/confirmar";
import { EnviarImovelDialog } from "@/components/EnviarImovelDialog";
import { AgendarEnvioDialog, EnviosAgendados } from "@/components/AgendarEnvio";
import { FontesBusca } from "@/components/FontesBusca";
import { ColocarNaEsteiraDialog } from "@/components/esteiras/ColocarNaEsteiraDialog";
import { desdeDaEsteira } from "@/lib/varrerRespostas";

const db = supabase as any;
const TEMP: Record<string, { e: string; cls: string }> = {
  quente: { e: "🔥", cls: "bg-red-500/15 text-red-700 dark:text-red-300" },
  morno: { e: "🌤️", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  frio: { e: "❄️", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
};
const quando = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
const textoProgresso = (p: Progresso | null) =>
  !p ? "" : p.fase === "lista" ? "Lendo a lista de conversas do WhatsApp…" : p.fase === "lendo" ? `Lendo conversas (${p.feitos}/${p.total})…` : p.fase === "midias" ? `Ouvindo os áudios e vendo as fotos de ${p.atual || ""} (${p.feitos + 1}/${p.total})…` : p.fase === "analisando" ? `Analisando ${p.atual || ""} (${p.feitos + 1}/${p.total})…` : p.fase === "imoveis" ? `Buscando imóveis para ${p.atual}…` : p.fase === "resumo" ? "Montando os insights do dia…" : "Pronto";

/** Roda a Inmovya IA sozinha no intervalo escolhido (enquanto o Inmovya estiver aberto). */
export function IAAutomatica() {
  useEffect(() => {
    let vivo = true;
    const checar = async () => {
      if (!vivo || iaRodando()) return;
      await aplicarEtiquetasPendentes().catch(() => 0);
      const cfg = await lerConfig().catch(() => null);
      if (!cfg?.ligada || !cfg.groq_key) return;
      const passou = cfg.ultima_rodada ? Date.now() - new Date(cfg.ultima_rodada).getTime() : Infinity;
      if (passou < (cfg.intervalo_min || 120) * 60000) return;
      try {
        const r = await rodadaIA();
        if (r.analisados || r.mudancas.length)
          toast.success(`🧠 Inmovya IA: ${r.analisados} conversa(s) lida(s)`, { description: r.mudancas.length ? r.mudancas.map((m) => `${m.nome}: ${m.de} → ${m.para}`).join(" · ") : "Nenhuma etapa mudou." });
      } catch {
        /* WhatsApp fechado etc.: tenta na próxima checagem */
      }
    };
    const t = window.setInterval(checar, 5 * 60000);
    const primeira = window.setTimeout(checar, 90000); // espera o WhatsApp/Scale acordarem
    return () => {
      vivo = false;
      window.clearInterval(t);
      window.clearTimeout(primeira);
    };
  }, []);
  return null;
}

type Filtro = "todos" | "quentes" | "mudaram" | "imoveis" | "feitos";
// "Feito": some da fila até chegar mensagem nova do lead (ou a IA analisar de novo uma conversa mais nova)
// e volta também quando responde na esteira ou quando a esteira dele termina (voltou_em)
const ms = (iso?: string | null) => (iso ? new Date(iso).getTime() : 0);
const ehFeito = (x: any) => !!x.feito_em && Math.max(ms(x.ultima_msg), ms(x.voltou_em)) <= ms(x.feito_em);

const ETAPAS_FUNIL = ["20%", "50%", "70%", "75%"];
/**
 * Quem aparece na fila: leads do funil e quem saiu da esteira (respondeu ou terminou).
 * Quem está em esteira fica escondido até responder ou receber a última mensagem dela.
 */
async function separarPorEsteira(linhas: any[]) {
  const naEsteira = linhas.filter((x) => x.leads?.esteira_id);
  const respostas = new Map<string, number>();
  const total = new Map<string, number>();
  if (naEsteira.length) {
    const desde = Math.min(...naEsteira.map((x) => desdeDaEsteira(x.leads)));
    const [{ data: passos }, { data: msgs }] = await Promise.all([
      db.from("esteira_passos").select("esteira_id"),
      db.from("mensagens_whatsapp").select("lead_id, enviada_em").eq("from_me", false).in("lead_id", naEsteira.map((x) => x.lead_id)).gt("enviada_em", new Date(desde).toISOString()).order("enviada_em", { ascending: false }).limit(1000),
    ]);
    for (const p of passos || []) total.set(p.esteira_id, (total.get(p.esteira_id) || 0) + 1);
    for (const m of msgs || []) if (!respostas.has(m.lead_id)) respostas.set(m.lead_id, ms(m.enviada_em));
  }
  const fila: any[] = [];
  let escondidos = 0;
  for (const x of linhas) {
    const l = x.leads;
    if (!l) continue;
    if (l.esteira_id) {
      const resposta = respostas.get(x.lead_id) || 0;
      const respondeu = resposta > desdeDaEsteira(l);
      const passos = total.get(l.esteira_id) || 0;
      const terminou = passos > 0 && (l.esteira_passo || 0) >= passos;
      if (!respondeu && !terminou) { escondidos++; continue; }
      fila.push({ ...x, voltou_em: respondeu ? new Date(resposta).toISOString() : l.esteira_ultimo_envio });
    } else if (ETAPAS_FUNIL.includes(l.status) || l.status === "Respondeu" || (l.status === "Lista fria" && l.esteira_parou_em)) {
      fila.push({ ...x, voltou_em: l.esteira_parou_em });
    }
  }
  return { fila, escondidos };
}

export function InmovyaIAModule({ onIr, compacto }: { onIr?: (m: string, p?: any) => void; compacto?: boolean }) {
  const [cfg, setCfg] = useState<IAConfig | null>(null);
  const [carregado, setCarregado] = useState(false);
  const [chave, setChave] = useState("");
  const [testando, setTestando] = useState(false);
  const [prog, setProg] = useState<Progresso | null>(null);
  const [itens, setItens] = useState<(LeadIA & { nome: string; status: string | null })[]>([]);
  const [emEsteira, setEmEsteira] = useState(0);
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [buscando, setBuscando] = useState<string | null>(null);
  const [infoBusca, setInfoBusca] = useState<Record<string, { avisos: string[]; resumo: string; entendi_pedido?: string; entendi?: string; evidencias?: string[]; falta_saber?: string[]; lido?: { mensagens: number; audios: number; fotos: number; fonte: string } }>>({});
  const [idx, setIdx] = useState(0);
  const [conversa, setConversa] = useState<{ id: string; telefone?: string | null; nome: string; texto?: string } | null>(null);

  const carregar = useCallback(async () => {
    const c = await lerConfig().catch(() => null);
    setCfg(c);
    setCarregado(true);
    const { data } = await db.from("lead_ia").select("*, leads(nome, status, created_at, esteira_id, esteira_passo, esteira_entrada, esteira_ultimo_envio, esteira_parou_em, esteira_parou_id, esteira_parou_passo)").order("prioridade", { ascending: false }).order("analisado_em", { ascending: false }).limit(200);
    const { fila, escondidos } = await separarPorEsteira((data || []) as any[]);
    setEmEsteira(escondidos);
    // sempre do mais quente para o mais frio; empate: maior prioridade, depois a conversa mais recente
    const calor = (t?: string) => (t === "quente" ? 0 : t === "morno" ? 1 : t === "frio" ? 2 : 3);
    const quando = (x: any) => new Date(x.ultima_msg || x.analisado_em || 0).getTime();
    setItens(
      fila
        .map((x) => ({ ...x, nome: x.leads.nome, status: x.leads.status }))
        .sort((a: any, b: any) => calor(a.temperatura) - calor(b.temperatura) || (b.prioridade || 0) - (a.prioridade || 0) || quando(b) - quando(a)),
    );
  }, []);
  useEffect(() => {
    carregar();
    window.addEventListener("refreshLeads", carregar); // colocou/tirou da esteira: atualiza a fila
    return () => window.removeEventListener("refreshLeads", carregar);
  }, [carregar]);

  // várias chaves do Groq (uma por conta): ficam juntas, separadas por vírgula; o servidor usa uma por vez
  const chavesSalvas = String(cfg?.groq_key || "").split(/[,;\s]+/).filter(Boolean);
  const mascara = (k: string) => `gsk_…${k.slice(-4)}`;
  const tirarChave = async (k: string) => {
    const resto = chavesSalvas.filter((x) => x !== k);
    if (!resto.length) { toast.error("Precisa ficar pelo menos uma chave. Para trocar todas, use “trocar chave”."); return; }
    await salvarConfig({ groq_key: resto.join(",") });
    toast.success("Chave tirada da rotação.");
    carregar();
  };
  const salvarChave = async () => {
    const k = chave.trim();
    if (!/^gsk_/.test(k)) return toast.error("A chave do Groq começa com gsk_. Copie a chave inteira.");
    if (chavesSalvas.includes(k)) return toast.info("Essa chave já está na rotação.");
    setTestando(true);
    try {
      const r = await testarChave(k);
      if (!r?.ok) throw new Error(r?.erro || "A chave não funcionou.");
      const todas = [...chavesSalvas, k];
      await salvarConfig({ groq_key: todas.join(","), ...(chavesSalvas.length ? {} : { ligada: true }) });
      setChave("");
      toast.success(chavesSalvas.length ? `Chave adicionada: agora são ${todas.length} chaves na rotação.` : "Inmovya IA ligada!", { description: r.frase });
      carregar();
    } catch (e: any) {
      toast.error(e?.message || "Não consegui testar a chave.");
    } finally {
      setTestando(false);
    }
  };

  const analisarAgora = async (todas = false) => {
    try {
      const r = await rodadaIA({ todas, aoProgresso: setProg });
      toast.success(`Li ${r.analisados} conversa(s)`, {
        description: [r.mudancas.length ? `Etapas: ${r.mudancas.map((m) => `${m.nome} ${m.de}→${m.para}`).join(", ")}` : "Nenhuma etapa mudou", r.semNovidade ? `${r.semNovidade} sem mensagem nova` : ""].filter(Boolean).join(" · "),
      });
      if (r.erros.length) toast.error(`${r.erros.length} não deram certo`, { description: r.erros.slice(0, 4).join(" · ") });
    } catch (e: any) {
      toast.error(e?.message || "Não consegui analisar.");
    } finally {
      setProg(null);
      carregar();
    }
  };

  const buscarPara = async (it: LeadIA, pedido = "", pelaConversa = false) => {
    setBuscando(it.lead_id);
    try {
      const r = pelaConversa ? await buscarIdealPelaConversa(it.lead_id, it.telefone, it.perfil || {}, pedido, it.imoveis || []) : await buscarImoveisDetalhado(it.perfil || {}, pedido, it.imoveis || []);
      const imoveis = r.imoveis;
      setInfoBusca((a) => ({ ...a, [it.lead_id]: { avisos: r.avisos, resumo: r.resumo, entendi_pedido: (r as any).entendi_pedido, entendi: (r as any).entendi, evidencias: (r as any).evidencias, falta_saber: (r as any).falta_saber, lido: (r as any).lido } }));
      await db.from("lead_ia").update(pelaConversa && r.perfil ? { imoveis, perfil: r.perfil } : { imoveis }).eq("lead_id", it.lead_id);
      toast.success(imoveis.length ? `${imoveis.length} imóveis encontrados` : "Nada encontrado com esses filtros", { description: r.resumo || undefined });
      carregar();
    } catch (e: any) {
      toast.error(e?.message || "Não consegui buscar.");
    } finally {
      setBuscando(null);
    }
  };

  const marcarFeito = async (leadId: string, feito: boolean) => {
    const quando = feito ? new Date().toISOString() : null;
    setItens((l) => l.map((x) => (x.lead_id === leadId ? ({ ...x, feito_em: quando } as any) : x)));
    const { error } = await db.from("lead_ia").update({ feito_em: quando }).eq("lead_id", leadId);
    if (error) { toast.error("Não consegui marcar: " + error.message); return carregar(); }
    if (feito) toast.success("Feito ✓ — o lead saiu da fila", { description: "Ele volta sozinho quando mandar mensagem nova (ou veja em ✓ Feitos).", action: { label: "Desfazer", onClick: () => marcarFeito(leadId, false) } });
  };
  const visiveis = useMemo(
    () =>
      itens.filter((x) =>
        filtro === "feitos" ? ehFeito(x) : ehFeito(x) ? false : filtro === "quentes" ? x.temperatura === "quente" || (x.prioridade || 0) >= 4 : filtro === "mudaram" ? x.mudou_etapa || !!x.negocio_antes : filtro === "imoveis" ? (x.imoveis || []).length > 0 : true,
      ),
    [itens, filtro],
  );
  const insights = cfg?.ultima_rodada_resumo?.insights;
  useEffect(() => setIdx(0), [filtro]);
  const atual = visiveis.length ? visiveis[Math.min(idx, visiveis.length - 1)] : null;
  const ir = (n: number) => visiveis.length && setIdx((i) => (Math.min(i, visiveis.length - 1) + n + visiveis.length) % visiveis.length);
  const irPara = (leadId: string) => {
    let i = visiveis.findIndex((x) => x.lead_id === leadId);
    if (i < 0 && filtro !== "todos") { setFiltro("todos"); i = itens.findIndex((x) => x.lead_id === leadId); setTimeout(() => setIdx(Math.max(0, i)), 0); }
    else if (i >= 0) setIdx(i);
    document.getElementById("carrossel-ia")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  // acha o lead citado por nome nos insights (a IA escreve o nome, não o id)
  const acharPorNome = useCallback((nome: string) => {
    const n = normal(nome);
    if (!n) return null;
    return itens.find((x) => normal(x.nome) === n) || itens.find((x) => normal(x.nome).includes(n) || n.includes(normal(x.nome))) || itens.find((x) => { const a = normal(x.nome).split(" "); const b = n.split(" "); return a[0] === b[0] && (!b[1] || a.includes(b[1])); }) || null;
  }, [itens]);
  const citados = useCallback((texto: string) => {
    const t = normal(texto);
    return itens.filter((x) => { const nm = normal(x.nome).split(" ").filter((w) => w.length > 2).slice(0, 2).join(" "); return nm.length > 3 && t.includes(nm); }).slice(0, 3);
  }, [itens]);
  // setas do teclado passam os cards (fora de campos de texto)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const alvo = e.target as HTMLElement;
      if (conversa || /INPUT|TEXTAREA|SELECT/.test(alvo?.tagName) || alvo?.isContentEditable) return;
      if (e.key === "ArrowRight") ir(1);
      if (e.key === "ArrowLeft") ir(-1);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });
  const fila = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const f = fila.current, el = f?.querySelector(`[data-ia-i="${idx}"]`) as HTMLElement | null;
    if (f && el) f.scrollTo({ left: el.offsetLeft - f.clientWidth / 2 + el.clientWidth / 2, behavior: "smooth" });
  }, [idx, visiveis.length]);

  if (!carregado) return <div className="p-6 flex items-center gap-2 text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> Carregando…</div>;

  return (
    <div className={compacto ? "p-4 space-y-4" : "p-4 md:p-6 max-w-6xl mx-auto space-y-5"}>
      <OpenWAStatus />
      <EnviosAgendados />
      <div className="flex flex-wrap items-center gap-3">
        {!compacto && <Brain className="w-7 h-7 text-amber-500" />}
        <div className={compacto ? "hidden" : "flex-1 min-w-[220px]"}>
          <h1 className="text-xl font-bold">Inmovya IA</h1>
          <p className="text-sm text-muted-foreground">Lê as conversas, atualiza as etapas dos leads, mostra os insights do dia e procura imóveis para cada perfil.</p>
        </div>
        {cfg?.groq_key && (
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={!!cfg.ligada} onCheckedChange={async (v) => { await salvarConfig({ ligada: v }); carregar(); }} />
              Ler sozinha a cada {Math.round((cfg.intervalo_min || 120) / 60)}h
            </label>
            <Button onClick={() => analisarAgora(false)} disabled={!!prog} className="gap-2">
              {prog ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Analisar agora
            </Button>
          </div>
        )}
      </div>

      {!cfg?.groq_key ? (
        <div className="rounded-xl border p-5 space-y-4 max-w-2xl">
          <h2 className="font-semibold flex items-center gap-2"><KeyRound className="w-4 h-4" /> Ligar a Inmovya IA (grátis, 2 minutos)</h2>
          <ol className="list-decimal pl-5 space-y-1.5 text-sm">
            <li>Abra <a className="text-sky-600 dark:text-sky-300 underline" href="https://console.groq.com/keys" target="_blank" rel="noreferrer">console.groq.com/keys</a> e entre com a sua conta Google.</li>
            <li>Clique em <b>Create API Key</b>, dê o nome <b>Inmovya</b> e clique em <b>Submit</b>.</li>
            <li>Clique em <b>Copy</b> para copiar a chave (ela começa com <code>gsk_</code>).</li>
            <li>Cole aqui embaixo e clique em <b>Salvar e testar</b>.</li>
          </ol>
          <div className="flex gap-2">
            <Input type="password" value={chave} onChange={(e) => setChave(e.target.value)} placeholder="gsk_…" autoComplete="off" />
            <Button onClick={salvarChave} disabled={testando || !chave.trim()} className="gap-2">
              {testando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} Salvar e testar
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">A chave fica guardada só na sua conta. O plano grátis do Groq não pede cartão.</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span>Última leitura: <b>{quando(cfg.ultima_rodada)}</b></span>
            {cfg.ligada && <span>Próxima: <b>{cfg.ultima_rodada ? quando(new Date(new Date(cfg.ultima_rodada).getTime() + (cfg.intervalo_min || 120) * 60000).toISOString()) : "em instantes"}</b> (com o WhatsApp Web aberto)</span>}
            <button type="button" className="underline" onClick={() => analisarAgora(true)} disabled={!!prog}>reler todas</button>
            <span>Chaves do Groq: <b>{chavesSalvas.length}</b> em rotação (adicione ou tire em Configurações)</span>
          </div>
          {prog && (
            <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
              <Loader2 className="w-4 h-4 animate-spin" /> {textoProgresso(prog)}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {([["todos", `A fazer (${itens.filter((x) => !ehFeito(x)).length})`], ["quentes", "🔥 Para trabalhar hoje"], ["mudaram", "↗ Mudaram de etapa"], ["imoveis", "🏠 Com imóveis sugeridos"], ["feitos", `✓ Feitos (${itens.filter(ehFeito).length})`]] as [Filtro, string][]).map(([k, r]) => (
              <button key={k} type="button" onClick={() => setFiltro(k)} className={`px-3 py-1 rounded-full text-xs border ${filtro === k ? "bg-[#013459] text-white border-[#013459]" : ""}`}>{r}</button>
            ))}
          </div>

          {emEsteira > 0 && (
            <p className="text-xs text-muted-foreground">
              {emEsteira} {emEsteira === 1 ? "lead está em esteira e volta" : "leads estão em esteira e voltam"} para cá quando responder{emEsteira === 1 ? "" : "em"} ou quando a esteira terminar.
            </p>
          )}

          {!visiveis.length ? (
            <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
              {itens.length ? "Nenhum lead com esse filtro." : "Ainda não analisei nenhuma conversa. Com o WhatsApp Web aberto, clique em “Analisar agora”."}
            </div>
          ) : (
            <div id="carrossel-ia" className="space-y-3 scroll-mt-4">
              {/* fila de fotos: toque numa para pular direto para o lead */}
              <div className="rounded-2xl border bg-gradient-to-b from-muted/60 to-muted/20 p-2 shadow-sm">
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => ir(-1)} aria-label="Lead anterior" className="h-10 w-10 shrink-0 grid place-items-center rounded-full bg-background/80 border shadow-sm hover:bg-amber-500 hover:text-white hover:border-amber-500 transition"><ChevronLeft className="w-5 h-5" /></button>
                  <div ref={fila} className="relative flex-1 min-w-0 flex gap-1 overflow-x-auto px-1 pt-1.5 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,transparent,black_18px,black_calc(100%-18px),transparent)]">
                    {visiveis.map((it, i) => {
                      const ativo = it === atual;
                      const quente = it.temperatura === "quente" || (it.prioridade || 0) >= 4;
                      return (
                        <button key={it.lead_id} type="button" title={it.nome} onClick={() => setIdx(i)} data-ia-i={i}
                          className={`shrink-0 w-[58px] flex flex-col items-center gap-1 rounded-xl py-1 transition ${ativo ? "bg-background shadow-sm" : "opacity-70 hover:opacity-100 hover:bg-background/50"}`}>
                          <span className={`relative rounded-full transition ${ativo ? "ring-2 ring-amber-500 ring-offset-2 ring-offset-background" : ""}`}>
                            <FotoLead leadId={it.lead_id} nome={it.nome} tamanho={ativo ? 40 : 36} />
                            {quente && <span className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-orange-500 border-2 border-background" />}
                            {it.mudou_etapa && <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-background" />}
                          </span>
                          <span className={`text-[10px] leading-tight max-w-full truncate px-0.5 ${ativo ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{String(it.nome || "").split(" ")[0]}</span>
                        </button>
                      );
                    })}
                  </div>
                  <button type="button" onClick={() => ir(1)} aria-label="Próximo lead" className="h-10 w-10 shrink-0 grid place-items-center rounded-full bg-background/80 border shadow-sm hover:bg-amber-500 hover:text-white hover:border-amber-500 transition"><ChevronRight className="w-5 h-5" /></button>
                </div>
                <div className="flex items-center gap-2 px-2 pt-1.5">
                  <span className="text-xs font-semibold tabular-nums">{Math.min(idx, visiveis.length - 1) + 1}<span className="text-muted-foreground font-normal"> / {visiveis.length}</span></span>
                  <div className="flex-1 h-1 rounded-full bg-muted overflow-hidden">
                    <div className="h-full rounded-full bg-gradient-to-r from-amber-400 to-amber-600 transition-all duration-300" style={{ width: `${((Math.min(idx, visiveis.length - 1) + 1) / visiveis.length) * 100}%` }} />
                  </div>
                  <span className="hidden sm:flex items-center gap-2 text-[10px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-orange-500" />quente</span>
                    <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" />IA mudou</span>
                    <span>· ← →</span>
                  </span>
                </div>
              </div>
              {atual && (
                <div className="rounded-2xl border bg-card shadow-sm max-w-[680px] mx-auto">
                  <div key={atual.lead_id} className="animate-in fade-in slide-in-from-right-4 duration-300">
                    <CartaoLead it={atual} onFeito={(f: boolean) => marcarFeito(atual.lead_id, f)} buscando={buscando === atual.lead_id} onBuscar={(pedido?: string, conversa?: boolean) => buscarPara(atual, pedido, conversa)} infoBusca={infoBusca[atual.lead_id]} onIr={onIr} onDesfeito={carregar} onConversa={(texto?: string) => setConversa({ id: atual.lead_id, telefone: atual.telefone, nome: atual.nome, texto })} />
                  </div>
                </div>
              )}
            </div>
          )}
          {insights && (
            <div className="pt-2"><h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">Resumo do dia</h3>
            <div className="rounded-xl border p-4 space-y-3 bg-gradient-to-br from-amber-400/10 to-transparent">
              <div className="flex items-center gap-2"><TrendingUp className="w-5 h-5 text-amber-500" /><h2 className="font-semibold">{insights.manchete || "Insights do dia"}</h2></div>
              {Array.isArray(insights.foco_hoje) && insights.foco_hoje.length > 0 && (
                <div className="flex gap-2 overflow-x-auto snap-x snap-mandatory pb-1 [scrollbar-width:thin]">
                  {insights.foco_hoje.map((f: any, i: number) => {
                    const l = acharPorNome(String(f.lead || ""));
                    return (
                      <div key={i} className="snap-start shrink-0 w-[85%] sm:w-[320px] rounded-lg border bg-background/60 p-3 text-sm space-y-1">
                        <div className="flex items-center gap-2">
                          {l ? <FotoLead leadId={l.lead_id} nome={l.nome} tamanho={40} /> : <span className="w-[40px] h-[40px] rounded-full bg-muted grid place-items-center text-xs font-bold shrink-0">{i + 1}</span>}
                          <button type="button" className="font-semibold text-left hover:underline flex-1 min-w-0 truncate" onClick={() => l && irPara(l.lead_id)} disabled={!l}>{f.lead}</button>
                          {l && <Button size="sm" variant="ghost" className="h-7 px-2 gap-1 text-xs" onClick={() => setConversa({ id: l.lead_id, telefone: l.telefone, nome: l.nome })}><MessageSquareText className="w-3.5 h-3.5" /> Conversa</Button>}
                        </div>
                        <p className="text-muted-foreground">{f.porque}</p>
                        <p>👉 {f.acao}</p>
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="grid md:grid-cols-2 gap-3 text-sm">
                {Array.isArray(insights.alertas) && insights.alertas.length > 0 && <div><b className="text-red-600 dark:text-red-300">Alertas</b><ul className="list-disc pl-5">{insights.alertas.map((x: string, i: number) => <li key={i}><Citados leads={citados(x)} onAbrir={irPara} />{x}</li>)}</ul></div>}
                {Array.isArray(insights.oportunidades) && insights.oportunidades.length > 0 && <div><b className="text-emerald-600 dark:text-emerald-300">Oportunidades</b><ul className="list-disc pl-5">{insights.oportunidades.map((x: string, i: number) => <li key={i}><Citados leads={citados(x)} onAbrir={irPara} />{x}</li>)}</ul></div>}
              </div>
              {insights.dica && <p className="text-sm">💡 <b>Dica de hoje:</b> {insights.dica}</p>}
            </div>
            </div>
          )}

        </>
      )}
      <Dialog open={!!conversa} onOpenChange={(v) => !v && setConversa(null)}>
        <DialogContent className="w-[96vw] max-w-[620px] max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {conversa && <FotoLead leadId={conversa.id} nome={conversa.nome} tamanho={32} />} Conversa com {conversa?.nome}
            </DialogTitle>
          </DialogHeader>
          {conversa && <ConversaWhatsApp leadId={conversa.id} telefone={conversa.telefone} nome={conversa.nome} autoLer alto textoInicial={conversa.texto || ""} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

const normal = (t: string) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Fotos dos leads citados num texto (alertas/oportunidades). */
function Citados({ leads, onAbrir }: { leads: { lead_id: string; nome: string }[]; onAbrir: (id: string) => void }) {
  if (!leads.length) return null;
  return (
    <span className="inline-flex -space-x-1.5 align-middle mr-1.5">
      {leads.map((l) => (
        <button key={l.lead_id} type="button" title={l.nome} onClick={() => onAbrir(l.lead_id)} className="rounded-full ring-2 ring-background">
          <FotoLead leadId={l.lead_id} nome={l.nome} tamanho={22} />
        </button>
      ))}
    </span>
  );
}

function CartaoLead({ it, buscando, onBuscar, onIr, onDesfeito, onConversa, infoBusca, onFeito }: { onFeito?: (feito: boolean) => void; it: LeadIA & { nome: string; status: string | null }; buscando: boolean; onBuscar: (pedido?: string, conversa?: boolean) => void; infoBusca?: { avisos: string[]; resumo: string; entendi_pedido?: string; entendi?: string; evidencias?: string[]; falta_saber?: string[]; lido?: { mensagens: number; audios: number; fotos: number; fonte: string } }; onIr?: (m: string, p?: any) => void; onDesfeito?: () => void; onConversa?: (texto?: string) => void }) {
  const [direcionar, setDirecionar] = useState<LeadMini | null>(null);
  // o que já está marcado para este lead: envios agendados e tarefas pendentes
  const [marcados, setMarcados] = useState<{ envios: any[]; tarefas: any[] }>({ envios: [], tarefas: [] });
  useEffect(() => {
    let vivo = true;
    const ler = async () => {
      const [e, t] = await Promise.all([
        (supabase as any).from("envios_agendados").select("id, quando, texto, pdf_nome, titulo, status").eq("lead_id", it.lead_id).in("status", ["agendado", "enviando"]).order("quando").limit(5),
        (supabase as any).from("tasks").select("id, title, due_date").eq("lead_id", it.lead_id).eq("status", "pending").order("due_date").limit(5),
      ]);
      if (vivo) setMarcados({ envios: e.data || [], tarefas: t.data || [] });
    };
    ler();
    const recarregar = () => ler();
    window.addEventListener("inmovya:dados-mudaram", recarregar);
    return () => { vivo = false; window.removeEventListener("inmovya:dados-mudaram", recarregar); };
  }, [it.lead_id]);
  const quandoTxt = (d: string) => new Date(d).toLocaleString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", "");
  const [verTodos, setVerTodos] = useState(false);
  const [desfazendo, setDesfazendo] = useState(false);
  const [enviarLink, setEnviarLink] = useState<string | null>(null);
  const [agendar, setAgendar] = useState(false);
  const [ligacao, setLigacao] = useState(false);
  const [naEsteira, setNaEsteira] = useState(false);
  const desfazer = async () => {
    // mudança de etapa do Negócios: volta o lead para a etapa em que estava (a etiqueta só volta se ela também mudou)
    if (it.negocio_antes && it.etapa_negocio) {
      const antesN = it.negocio_antes;
      if (!(await confirmar(`Voltar ${it.nome} para ${antesN} no Negócios?`))) return;
      setDesfazendo(true);
      const db = supabase as any;
      await db.from("leads").update({ status: antesN }).eq("id", it.lead_id);
      await db.from("lead_ia").update({ etapa_negocio: antesN, negocio_antes: null, motivo: `Você desfez a mudança da IA (${it.etapa_negocio} → ${antesN}).` }).eq("lead_id", it.lead_id);
      await db.from("lead_timeline").insert({ lead_id: it.lead_id, type: "note", title: `Mudança da IA desfeita: ${it.etapa_negocio} → ${antesN}`, description: "", author: "Você" });
      setDesfazendo(false);
      toast.success(`${it.nome} voltou para ${antesN}.`);
      onDesfeito?.();
      return;
    }
    const antes = it.etapa_antes || "20%";
    if (!(await confirmar(`Voltar ${it.nome} para ${antes}? A etiqueta do WhatsApp também volta (quando o WhatsApp Web estiver aberto).`))) return;
    setDesfazendo(true);
    const db = supabase as any;
    await db.from("leads").update({ status: antes }).eq("id", it.lead_id);
    await db.from("lead_ia").update({ etapa: antes, mudou_etapa: false, etiqueta_pendente: antes, motivo: `Você desfez a mudança da IA (${it.etapa} → ${antes}).` }).eq("lead_id", it.lead_id);
    await db.from("lead_timeline").insert({ lead_id: it.lead_id, type: "note", title: `Mudança da IA desfeita: ${it.etapa} → ${antes}`, description: "", author: "Você" });
    setDesfazendo(false);
    toast.success(`${it.nome} voltou para ${antes}.`);
    aplicarEtiquetasPendentes().catch(() => 0);
    onDesfeito?.();
  };
  const [msg, setMsg] = useState(it.mensagem_sugerida || "");
  const [pedido, setPedido] = useState("");
  useEffect(() => setMsg(it.mensagem_sugerida || ""), [it.mensagem_sugerida]);
  const t = TEMP[String(it.temperatura || "")] || null;
  const p = it.perfil || {};
  const chips = [
    p.objetivo && (p.objetivo.startsWith("invest") ? "Investimento" : p.objetivo === "moradia" ? "Moradia" : p.objetivo),
    p.dorms ? `${p.dorms} dorm.` : "",
    p.vagas ? `${p.vagas} vaga(s)` : "",
    ...(p.regioes || []),
    p.ticket_max ? `até ${brl0(p.ticket_max)}` : "",
    p.entrada ? `entrada ${brl0(p.entrada)}` : "",
    p.planta_ou_pronto && p.planta_ou_pronto !== "tanto faz" ? p.planta_ou_pronto : "",
    p.prazo || "",
  ].filter(Boolean) as string[];
  const telefone = it.telefone || "";
  return (
    <div className="p-5 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <FotoLead leadId={it.lead_id} nome={it.nome} tamanho={56} />
        <div className="min-w-0 flex-1">
          <button type="button" className="font-bold text-lg leading-tight hover:underline text-left block truncate max-w-full" onClick={() => onIr?.("leads", { id: it.lead_id })}>{it.nome}</button>
          {it.telefone && <span className="text-xs text-muted-foreground">{it.telefone}</span>}
        </div>
        {onConversa && <Button size="sm" className="gap-1.5 shrink-0 bg-[#013459] hover:bg-[#013459]/90 text-white" onClick={() => onConversa()}><MessageSquareText className="w-4 h-4" /> Ler a conversa</Button>}
        <Button size="sm" variant="outline" className="gap-1.5 shrink-0" onClick={() => setNaEsteira(true)}><Waypoints className="w-4 h-4" /> Colocar na esteira</Button>
        <Button size="sm" variant="outline" className="gap-1.5 shrink-0" title="Trocar a etiqueta no WhatsApp e no Inmovya (igual ao fim da esteira)" onClick={async () => {
          const { data } = await (supabase as any).from("leads").select("id, nome, telefone, tags, esteira_id").eq("id", it.lead_id).maybeSingle();
          setDirecionar(data ? { id: data.id, nome: data.nome, telefone: data.telefone, tags: data.tags, naEsteira: !!data.esteira_id } : { id: it.lead_id, nome: it.nome, telefone: it.telefone });
        }}><Tag className="w-4 h-4" /> Direcionar etiqueta</Button>
        {onFeito && (ehFeito(it)
          ? <Button size="sm" variant="outline" className="shrink-0" onClick={() => onFeito(false)}>Desfazer feito</Button>
          : <Button size="sm" className="gap-1 shrink-0 bg-emerald-600 hover:bg-emerald-700 text-white" title="Já trabalhei este lead: tirar da fila" onClick={() => onFeito(true)}><Check className="w-4 h-4" /> Feito</Button>)}
      </div>
      {(marcados.envios.length > 0 || marcados.tarefas.length > 0) && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 space-y-1 text-xs">
          {marcados.envios.map((e) => (
            <div key={e.id} className="flex items-start gap-1.5">
              <CalendarClock className="w-3.5 h-3.5 mt-0.5 text-amber-600 shrink-0" />
              <span><b>Envio agendado · {quandoTxt(e.quando)}</b>{e.pdf_nome || e.titulo ? ` · 📎 ${e.titulo || e.pdf_nome}` : ""}{e.texto ? <span className="block text-muted-foreground line-clamp-2">{e.texto}</span> : null}</span>
            </div>
          ))}
          {marcados.tarefas.map((t) => (
            <div key={t.id} className="flex items-start gap-1.5">
              <Check className="w-3.5 h-3.5 mt-0.5 text-sky-600 shrink-0" />
              <span><b>Tarefa · {t.due_date ? quandoTxt(t.due_date) : "sem data"}</b> · {t.title}</span>
            </div>
          ))}
        </div>
      )}
      {/* leitura do lead: uma etapa só (a do Negócios) + a etiqueta do WhatsApp que combina com ela */}
      <div className="rounded-xl border bg-muted/30 p-3 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-muted-foreground">Etapa</span>
          <span className="text-sm font-bold">{it.etapa_negocio || it.status || "sem etapa"}</span>
          {it.negocio_antes && it.etapa_negocio && <span className="text-xs text-emerald-700 dark:text-emerald-300">↗ era {it.negocio_antes}</span>}
          {t && <span className={`text-xs rounded-full px-2 py-0.5 ${t.cls}`}>{t.e} {it.temperatura}</span>}
          {it.prioridade ? <span className="ml-auto text-xs text-muted-foreground">prioridade {it.prioridade}/5</span> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">Etiqueta no WhatsApp</span>
          <b>{it.etapa || it.etapa_antes || "—"}</b>
          {it.mudou_etapa && it.etapa_antes && <span className="text-emerald-700 dark:text-emerald-300">↗ era {it.etapa_antes}</span>}
        </div>
        {it.motivo && <p className="text-xs text-muted-foreground">Por quê: {it.motivo}</p>}
        {it.negocio_sugestao && <p className="text-xs text-violet-700 dark:text-violet-300">A IA acha que ele já é <b>{it.negocio_sugestao}</b>: confira e mude no Negócios se for o caso.</p>}
        {((it.negocio_antes && it.etapa_negocio) || it.mudou_etapa) && (
          <div className="flex items-center gap-2 pt-1">
            <span className="flex-1 text-xs">A IA mudou a etapa. Está errado?</span>
            <Button size="sm" variant="outline" className="h-7 gap-1" onClick={desfazer} disabled={desfazendo}>
              {desfazendo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5" />} Desfazer
            </Button>
          </div>
        )}
      </div>
      {it.resumo && <p className="text-sm">{it.resumo}</p>}
      {it.proximo_passo && <p className="text-sm"><b>👉 Próximo passo:</b> {it.proximo_passo}</p>}
      {chips.length > 0 && <div className="flex flex-wrap gap-1.5">{chips.map((c, i) => <span key={i} className="text-[11px] rounded-full border px-2 py-0.5">{c}</span>)}</div>}
      {it.objecoes && it.objecoes.length > 0 && <p className="text-xs"><b>Objeções:</b> {it.objecoes.join(" · ")}</p>}
      {(it.mensagem_sugerida || telefone) && (
        <div className="space-y-1.5">
          <Textarea value={msg} onChange={(e) => setMsg(e.target.value)} rows={3} className="text-sm" placeholder="Escreva a mensagem para o lead" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className="gap-1" disabled={!msg.trim()} onClick={() => { navigator.clipboard.writeText(msg); toast.success("Mensagem copiada"); }}><Copy className="w-3.5 h-3.5" /> Copiar</Button>
            {telefone && <Button size="sm" variant="outline" className="gap-1" onClick={() => abrirWhatsAppComAviso((x) => (x.variant ? toast.error(x.title, { description: x.description }) : toast(x.title, { description: x.description })), telefone, msg)}><MessageCircle className="w-3.5 h-3.5" /> Abrir no WhatsApp Web</Button>}
            {telefone && onConversa && <Button size="sm" className="gap-1 bg-emerald-600 hover:bg-emerald-700 text-white" onClick={() => onConversa(msg)}><SendHorizonal className="w-3.5 h-3.5" /> Revisar e enviar pelo Inmovya</Button>}
            {telefone && <Button size="sm" variant="outline" className="gap-1" title="Escolher dia e hora (pode ir com a apresentação em PDF)" onClick={() => setAgendar(true)}><CalendarClock className="w-3.5 h-3.5" /> Agendar envio</Button>}
            <Button size="sm" variant="outline" className="gap-1" title="O que você tratou por telefone entra na leitura da IA" onClick={() => setLigacao(true)}><Phone className="w-3.5 h-3.5" /> Registrar ligação</Button>
          </div>
        </div>
      )}
      <div className="border-t pt-3 space-y-2">
        <span className="text-xs font-semibold flex items-center gap-1"><Home className="w-3.5 h-3.5" /> Imóveis para este perfil</span>
        <button type="button" onClick={() => onBuscar(pedido, true)} disabled={buscando}
          className="w-full flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-white bg-gradient-to-r from-amber-500 to-orange-600 hover:brightness-110 shadow-sm disabled:opacity-70 transition">
          {buscando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {buscando ? "Lendo a conversa e procurando…" : "Ler a conversa e achar o imóvel ideal"}
        </button>
        {infoBusca?.entendi && (
          <div className="rounded-xl border border-amber-500/40 bg-gradient-to-b from-amber-500/10 to-transparent p-3 space-y-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold">🧠 O que eu entendi do que {String(it.nome || "o lead").split(" ")[0]} pediu</span>
              <button type="button" className="ml-auto inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground" onClick={() => { navigator.clipboard.writeText(infoBusca.entendi || ""); toast.success("Texto copiado"); }}><Copy className="w-3 h-3" /> copiar</button>
            </div>
            <p className="text-sm leading-relaxed">{infoBusca.entendi}</p>
            {!!infoBusca.evidencias?.length && (
              <div className="space-y-1">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">O que o lead disse</span>
                {infoBusca.evidencias.map((e, i) => (
                  <p key={i} className="text-xs italic border-l-2 border-amber-500/60 pl-2 text-muted-foreground">“{e}”</p>
                ))}
              </div>
            )}
            {!!infoBusca.falta_saber?.length && <p className="text-xs"><b>❓ Falta perguntar:</b> {infoBusca.falta_saber.join(" · ")}</p>}
            {infoBusca.lido && (
              <p className="text-[10px] text-muted-foreground">
                Li {infoBusca.lido.mensagens} mensagens{infoBusca.lido.audios ? ` · ${infoBusca.lido.audios} áudio(s) transcrito(s)` : ""}{infoBusca.lido.fotos ? ` · ${infoBusca.lido.fotos} foto(s)` : ""} · fonte: {infoBusca.lido.fonte || "—"}
              </p>
            )}
          </div>
        )}
        <FontesBusca className="mb-1.5" />
        <div className="flex gap-2">
          <Input value={pedido} onChange={(e) => setPedido(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onBuscar(pedido)} placeholder="Ou diga o que buscar: ex. studio até 450 mil com vaga em Pinheiros" className="h-8 text-xs" />
          <Button size="sm" variant="outline" className="gap-1 h-8 shrink-0" onClick={() => onBuscar(pedido)} disabled={buscando || (!pedido.trim() && !p.regioes?.length && !p.ticket_max && !p.entrada)} title="Buscar nas fontes marcadas">
            {buscando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />} Buscar
          </Button>
        </div>
        {infoBusca?.entendi_pedido && <p className="text-xs rounded-lg bg-sky-500/10 px-2.5 py-1.5"><b>🔎 Entendi o seu pedido:</b> {infoBusca.entendi_pedido}</p>}
        {infoBusca?.resumo && <p className="text-[11px] text-muted-foreground">Filtros usados: <b>{infoBusca.resumo}</b></p>}
        {infoBusca?.avisos?.map((a, i) => <p key={i} className="text-[11px] text-amber-700 dark:text-amber-300">⚠ {a}</p>)}
        {(it.imoveis || []).length > 0 ? (
          <div className="grid grid-cols-2 gap-2">
            {(it.imoveis || []).slice(0, verTodos ? undefined : 6).map((im: Imovel) => (
              <div key={im.id} className={`rounded-lg border overflow-hidden text-xs ${im.ideal ? "ring-2 ring-amber-500 border-amber-500" : ""}`}>
                {im.foto && <img src={im.foto} alt="" loading="lazy" className="w-full h-20 object-cover" />}
                <div className="p-2 space-y-0.5">
                  {im.ideal && <span className="inline-block text-[10px] font-bold rounded-full px-1.5 bg-amber-500 text-white">⭐ Ideal para o lead</span>}
                  <b className="block truncate">{im.titulo}</b>
                  {im.porque_ia && <span className="block text-amber-800 dark:text-amber-200 leading-snug">{im.porque_ia}</span>}
                  {im.vizinho && <span className="inline-block text-[10px] rounded-full px-1.5 bg-violet-500/15 text-violet-700 dark:text-violet-300">bairro vizinho</span>}
                  <span className="block">{brl0(im.preco)}{im.area ? ` · ${im.area} m²` : ""}{im.vagas ? ` · ${im.vagas} vaga${im.vagas > 1 ? "s" : ""}` : ""}</span>
                  {im.porque ? <span className="block text-muted-foreground">{im.porque}</span> : null}
                  {im.rentabilidade ? <span className="block text-emerald-700 dark:text-emerald-300">≈ {(im.rentabilidade * 100).toFixed(2).replace(".", ",")}% a.m. de aluguel</span> : null}
                  <div className="flex gap-2 pt-1">
                    <a href={im.link} target="_blank" rel="noreferrer" title="Só para você (não mande ao cliente)" className="inline-flex items-center gap-0.5 underline"><ExternalLink className="w-3 h-3" /> ver no {im.fonte || "anúncio"}</a>
                    <button type="button" className="inline-flex items-center gap-0.5 underline font-semibold text-emerald-700 dark:text-emerald-300" onClick={() => setEnviarLink(im.link)}><Presentation className="w-3 h-3" /> criar e enviar apresentação</button>
                  </div>
                </div>
              </div>
            ))}
            {(it.imoveis || []).length > 6 && (
              <button type="button" onClick={() => setVerTodos((v) => !v)} className="col-span-2 rounded-lg border border-dashed py-2 text-xs font-semibold text-primary hover:bg-primary/5">
                {verTodos ? "Mostrar só os 6 primeiros" : `Ver todos os ${(it.imoveis || []).length} resultados`}
              </button>
            )}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{p.regioes?.length || p.ticket_max || p.entrada ? (infoBusca ? "Nenhum imóvel achado com esses filtros (veja o aviso acima)." : "Clique em Buscar para procurar nas fontes marcadas.") : "A IA ainda não sabe região ou valor deste lead: escreva o que buscar no campo acima."}</p>
        )}
      </div>
      <ColocarNaEsteiraDialog open={naEsteira} onOpenChange={setNaEsteira} leadIds={[it.lead_id]} />
      {direcionar && <DefinirEtiquetaDialog direcionar lead={direcionar} onOpenChange={(v) => !v && setDirecionar(null)} aoConcluir={() => { setDirecionar(null); window.dispatchEvent(new CustomEvent("inmovya:dados-mudaram")); }} />}
      {agendar && <AgendarEnvioDialog aberto onFechar={() => setAgendar(false)} lead={{ id: it.lead_id, nome: it.nome, telefone: it.telefone }} textoInicial={msg} />}
      <RegistrarLigacaoDialog lead={ligacao ? { id: it.lead_id, nome: it.nome } : null} onFechar={() => setLigacao(false)} />
      {enviarLink && <EnviarImovelDialog aberto onFechar={() => setEnviarLink(null)} link={enviarLink} lead={{ id: it.lead_id, nome: it.nome, telefone: it.telefone }} onAbrirEditor={(link, leadId) => { setEnviarLink(null); onIr?.("apresentacao", { link, leadId }); }} />}
      <p className="text-[11px] text-muted-foreground">Analisado em {quando(it.analisado_em)} · conversa até {quando(it.ultima_msg)}</p>
    </div>
  );
}

/** Cartão do OpenWA: mostra se o WhatsApp do PC está mandando as mensagens para o Inmovya. */
function OpenWAStatus() {
  const [c, setC] = useState<any>(null);
  const [agora, setAgora] = useState(Date.now());
  useEffect(() => {
    let vivo = true;
    const ler = () => (supabase as any).from("openwa_config").select("status, ultimo_evento, ultima_msg, msgs_hoje").maybeSingle().then(({ data }: any) => vivo && setC(data || null));
    ler();
    const t = setInterval(() => {
      ler();
      setAgora(Date.now());
    }, 60000);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, []);
  if (!c) return null;
  const min = c.ultimo_evento ? Math.round((agora - new Date(c.ultimo_evento).getTime()) / 60000) : null;
  const instalado = c.status && c.status !== "nao_instalado";
  const ligado = instalado && c.status !== "desconectado" && c.status !== "esperando_qr" && min != null && min < 24 * 60;
  const cor = !instalado ? "bg-slate-400" : c.status === "esperando_qr" ? "bg-amber-400" : ligado ? "bg-emerald-500" : "bg-red-500";
  const texto = !instalado
    ? "WhatsApp ainda não conectado"
    : c.status === "esperando_qr"
      ? "Esperando você escanear o QR Code"
      : c.status === "desconectado"
        ? "WhatsApp desconectado"
        : `WhatsApp conectado · ${c.msgs_hoje || 0} mensagem(ns) hoje${c.ultima_msg ? ` · última há ${Math.max(0, Math.round((agora - new Date(c.ultima_msg).getTime()) / 60000))} min` : ""}`;
  return (
    <div className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm" title="Conecte seu WhatsApp para ver as conversas em cada lead e deixar a IA atualizar etapas e tarefas.">
      <span className={`w-2.5 h-2.5 rounded-full ${cor}`} />
      <span>{texto}</span>
    </div>
  );
}
