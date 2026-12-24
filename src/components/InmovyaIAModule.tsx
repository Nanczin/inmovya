// Tela "Inmovya IA": configuração (chave do Groq), rodada automática a cada 2h, insights do dia e
// um cartão por lead (etapa, resumo, próximo passo, mensagem sugerida, perfil e imóveis do QuintoAndar).
// Também exporta IAAutomatica: roda sozinha enquanto o Inmovya e o WhatsApp Web estão abertos.
import { FotoLead } from "@/components/FotoLead";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Brain, Copy, ExternalLink, Home, KeyRound, Loader2, MessageCircle, Presentation, RefreshCw, Search, Sparkles, TrendingUp } from "lucide-react";
import { brl0 } from "@/lib/fluxoObra";
import { abrirWhatsAppComAviso } from "@/lib/agendaIrPara";
import { aplicarEtiquetasPendentes, buscarImoveis, iaRodando, lerConfig, rodadaIA, salvarConfig, testarChave, type IAConfig, type Imovel, type LeadIA, type Progresso } from "@/lib/inmovyaIA";

const db = supabase as any;
const TEMP: Record<string, { e: string; cls: string }> = {
  quente: { e: "🔥", cls: "bg-red-500/15 text-red-700 dark:text-red-300" },
  morno: { e: "🌤️", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  frio: { e: "❄️", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
};
const quando = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
const textoProgresso = (p: Progresso | null) =>
  !p ? "" : p.fase === "lista" ? "Lendo a lista de conversas do WhatsApp…" : p.fase === "lendo" ? `Lendo conversas (${p.feitos}/${p.total})…` : p.fase === "analisando" ? `Analisando ${p.atual || ""} (${p.feitos + 1}/${p.total})…` : p.fase === "imoveis" ? `Buscando imóveis para ${p.atual}…` : p.fase === "resumo" ? "Montando os insights do dia…" : "Pronto";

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

type Filtro = "todos" | "quentes" | "mudaram" | "imoveis";

export function InmovyaIAModule({ onIr, compacto }: { onIr?: (m: string, p?: any) => void; compacto?: boolean }) {
  const [cfg, setCfg] = useState<IAConfig | null>(null);
  const [carregado, setCarregado] = useState(false);
  const [chave, setChave] = useState("");
  const [testando, setTestando] = useState(false);
  const [prog, setProg] = useState<Progresso | null>(null);
  const [itens, setItens] = useState<(LeadIA & { nome: string; status: string | null })[]>([]);
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [buscando, setBuscando] = useState<string | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    const c = await lerConfig().catch(() => null);
    setCfg(c);
    setCarregado(true);
    const { data } = await db.from("lead_ia").select("*, leads(nome, status)").order("prioridade", { ascending: false }).order("analisado_em", { ascending: false }).limit(200);
    setItens(((data || []) as any[]).filter((x) => x.leads).map((x) => ({ ...x, nome: x.leads.nome, status: x.leads.status })));
  }, []);
  useEffect(() => {
    carregar();
  }, [carregar]);

  const salvarChave = async () => {
    const k = chave.trim();
    if (!/^gsk_/.test(k)) return toast.error("A chave do Groq começa com gsk_. Copie a chave inteira.");
    setTestando(true);
    try {
      const r = await testarChave(k);
      if (!r?.ok) throw new Error(r?.erro || "A chave não funcionou.");
      await salvarConfig({ groq_key: k, ligada: true });
      setChave("");
      toast.success("Inmovya IA ligada!", { description: r.frase });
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

  const buscarPara = async (it: LeadIA) => {
    setBuscando(it.lead_id);
    try {
      const imoveis = await buscarImoveis(it.perfil || {});
      await db.from("lead_ia").update({ imoveis }).eq("lead_id", it.lead_id);
      toast.success(imoveis.length ? `${imoveis.length} imóveis encontrados` : "Nada encontrado com esse perfil", { description: imoveis.length ? undefined : "Tente ajustar região ou valor no perfil." });
      carregar();
    } catch (e: any) {
      toast.error(e?.message || "Não consegui buscar.");
    } finally {
      setBuscando(null);
    }
  };

  const abertoIt = useMemo(() => itens.find((x) => x.lead_id === aberto) || null, [itens, aberto]);
  const visiveis = useMemo(
    () =>
      itens.filter((x) =>
        filtro === "quentes" ? x.temperatura === "quente" || (x.prioridade || 0) >= 4 : filtro === "mudaram" ? x.mudou_etapa : filtro === "imoveis" ? (x.imoveis || []).length > 0 : true,
      ),
    [itens, filtro],
  );
  const insights = cfg?.ultima_rodada_resumo?.insights;

  if (!carregado) return <div className="p-6 flex items-center gap-2 text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> Carregando…</div>;

  return (
    <div className={compacto ? "p-4 space-y-4" : "p-4 md:p-6 max-w-6xl mx-auto space-y-5"}>
      <OpenWAStatus />
      <div className="flex flex-wrap items-center gap-3">
        {!compacto && <Brain className="w-7 h-7 text-amber-500" />}
        <div className={compacto ? "hidden" : "flex-1 min-w-[220px]"}>
          <h1 className="text-xl font-bold">Inmovya IA</h1>
          <p className="text-sm text-muted-foreground">Lê suas conversas do WhatsApp, atualiza a etapa dos leads em Negócios, dá os insights do dia e procura imóveis para cada perfil.</p>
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
          <p className="text-xs text-muted-foreground">A chave fica guardada só na sua conta do Inmovya. O plano grátis do Groq não pede cartão: tem um limite por dia e só cobraria se você mesmo mudasse para um plano pago.</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span>Última leitura: <b>{quando(cfg.ultima_rodada)}</b></span>
            {cfg.ligada && <span>Próxima: <b>{cfg.ultima_rodada ? quando(new Date(new Date(cfg.ultima_rodada).getTime() + (cfg.intervalo_min || 120) * 60000).toISOString()) : "em instantes"}</b> (com o WhatsApp Web aberto)</span>}
            <button type="button" className="underline" onClick={() => analisarAgora(true)} disabled={!!prog}>reler todas</button>
            <button type="button" className="underline" onClick={async () => { await salvarConfig({ groq_key: null, ligada: false } as any); carregar(); }}>trocar chave</button>
          </div>
          {prog && (
            <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
              <Loader2 className="w-4 h-4 animate-spin" /> {textoProgresso(prog)}
            </div>
          )}

          {insights && (
            <div className="rounded-xl border p-4 space-y-3 bg-gradient-to-br from-amber-400/10 to-transparent">
              <div className="flex items-center gap-2"><TrendingUp className="w-5 h-5 text-amber-500" /><h2 className="font-semibold">{insights.manchete || "Insights do dia"}</h2></div>
              {Array.isArray(insights.foco_hoje) && insights.foco_hoje.length > 0 && (
                <div className={compacto ? "grid gap-2" : "grid md:grid-cols-2 gap-2"}>
                  {insights.foco_hoje.map((f: any, i: number) => (
                    <div key={i} className="rounded-lg border bg-background/60 p-3 text-sm">
                      <b>{i + 1}. {f.lead}</b>
                      <p className="text-muted-foreground">{f.porque}</p>
                      <p className="mt-1">👉 {f.acao}</p>
                    </div>
                  ))}
                </div>
              )}
              <div className="grid md:grid-cols-2 gap-3 text-sm">
                {Array.isArray(insights.alertas) && insights.alertas.length > 0 && <div><b className="text-red-600 dark:text-red-300">Alertas</b><ul className="list-disc pl-5">{insights.alertas.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></div>}
                {Array.isArray(insights.oportunidades) && insights.oportunidades.length > 0 && <div><b className="text-emerald-600 dark:text-emerald-300">Oportunidades</b><ul className="list-disc pl-5">{insights.oportunidades.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></div>}
              </div>
              {insights.dica && <p className="text-sm">💡 <b>Dica de hoje:</b> {insights.dica}</p>}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {([["todos", `Todos (${itens.length})`], ["quentes", "🔥 Para trabalhar hoje"], ["mudaram", "↗ Mudaram de etapa"], ["imoveis", "🏠 Com imóveis sugeridos"]] as [Filtro, string][]).map(([k, r]) => (
              <button key={k} type="button" onClick={() => setFiltro(k)} className={`px-3 py-1 rounded-full text-xs border ${filtro === k ? "bg-[#013459] text-white border-[#013459]" : ""}`}>{r}</button>
            ))}
          </div>

          {!visiveis.length ? (
            <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
              {itens.length ? "Nenhum lead com esse filtro." : "Ainda não analisei nenhuma conversa. Com o WhatsApp Web aberto, clique em “Analisar agora”."}
            </div>
          ) : (
            <>
              <div className={compacto ? "grid sm:grid-cols-2 gap-2.5" : "grid sm:grid-cols-2 xl:grid-cols-3 gap-3"}>
                {visiveis.map((it) => (
                  <CartaoResumo key={it.lead_id} it={it} onAbrir={() => setAberto(it.lead_id)} />
                ))}
              </div>
              <Dialog open={!!abertoIt} onOpenChange={(v) => !v && setAberto(null)}>
                <DialogContent className="w-[96vw] max-w-[620px] max-h-[90vh] overflow-y-auto p-0">
                  {abertoIt && <CartaoLead it={abertoIt} buscando={buscando === abertoIt.lead_id} onBuscar={() => buscarPara(abertoIt)} onIr={(m, p) => { setAberto(null); onIr?.(m, p); }} onDesfeito={() => { setAberto(null); carregar(); }} />}
                </DialogContent>
              </Dialog>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Card compacto da lista: o essencial; o resto abre no detalhe. */
function CartaoResumo({ it, onAbrir }: { it: LeadIA & { nome: string; status: string | null }; onAbrir: () => void }) {
  const t = TEMP[String(it.temperatura || "")] || null;
  const pr = Number(it.prioridade) || 0;
  return (
    <button type="button" onClick={onAbrir} className="text-left rounded-xl border bg-card hover:border-primary/50 hover:shadow-md transition p-3 flex flex-col gap-2 min-w-0">
      <div className="flex items-center gap-2.5 min-w-0">
        <FotoLead leadId={it.lead_id} nome={it.nome} tamanho={40} />
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-sm truncate">{it.nome}</div>
          <div className="flex items-center gap-1 flex-wrap mt-0.5">
            <span className="text-[10px] rounded-full px-1.5 py-0.5 bg-[#013459]/10 dark:bg-sky-400/15">{it.status || it.etapa || "sem etapa"}</span>
            {it.mudou_etapa ? (
              <span className="text-[10px] rounded-full px-1.5 py-0.5 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">IA mudou {it.etapa_antes || "?"}→{it.etapa}</span>
            ) : it.etapa && it.etapa_antes && it.etapa !== it.etapa_antes ? (
              <span className="text-[10px] rounded-full px-1.5 py-0.5 bg-violet-500/15 text-violet-700 dark:text-violet-300">sugere {it.etapa}</span>
            ) : null}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          {t && <span className="text-base leading-none" title={String(it.temperatura)}>{t.e}</span>}
          {pr > 0 && (
            <span className="flex gap-0.5" title={`prioridade ${pr}/5`}>
              {[1, 2, 3, 4, 5].map((n) => (
                <span key={n} className={`w-1.5 h-1.5 rounded-full ${n <= pr ? (pr >= 4 ? "bg-orange-500" : "bg-sky-500") : "bg-muted"}`} />
              ))}
            </span>
          )}
        </div>
      </div>
      {it.proximo_passo && <p className="text-xs line-clamp-2"><b>👉</b> {it.proximo_passo}</p>}
      <span className="text-[10px] text-muted-foreground mt-auto">toque para ver tudo · {quando(it.analisado_em)}</span>
    </button>
  );
}

function CartaoLead({ it, buscando, onBuscar, onIr, onDesfeito }: { it: LeadIA & { nome: string; status: string | null }; buscando: boolean; onBuscar: () => void; onIr?: (m: string, p?: any) => void; onDesfeito?: () => void }) {
  const [desfazendo, setDesfazendo] = useState(false);
  const desfazer = async () => {
    const antes = it.etapa_antes || "20%";
    if (!window.confirm(`Voltar ${it.nome} para ${antes}? A etiqueta do WhatsApp também volta (quando o WhatsApp Web estiver aberto).`)) return;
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
      <div className="flex flex-wrap items-center gap-2 pr-6">
        <button type="button" className="flex items-center gap-2 font-semibold hover:underline text-left" onClick={() => onIr?.("leads", { id: it.lead_id })}>
          <FotoLead leadId={it.lead_id} nome={it.nome} tamanho={32} />
          {it.nome}
        </button>
        <span className="text-xs rounded-full px-2 py-0.5 bg-[#013459]/10 dark:bg-sky-400/15">{it.status || it.etapa || "sem etapa"}</span>
        {it.mudou_etapa && <span className="text-xs rounded-full px-2 py-0.5 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">↗ {it.etapa_antes || "?"} → {it.etapa}</span>}
        {!it.mudou_etapa && it.etapa && it.etapa_antes && it.etapa !== it.etapa_antes && <span className="text-xs rounded-full px-2 py-0.5 bg-violet-500/15 text-violet-700 dark:text-violet-300" title={it.motivo || ""}>IA sugere {it.etapa}</span>}
        {t && <span className={`text-xs rounded-full px-2 py-0.5 ${t.cls}`}>{t.e} {it.temperatura}</span>}
        {it.prioridade ? <span className="ml-auto text-xs text-muted-foreground">prioridade {it.prioridade}/5</span> : null}
      </div>
      {it.mudou_etapa && (
        <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs">
          <span className="flex-1">A IA mudou a etapa de {it.etapa_antes || "?"} para {it.etapa}. Está errado?</span>
          <Button size="sm" variant="outline" className="h-7 gap-1" onClick={desfazer} disabled={desfazendo}>
            {desfazendo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5" />} Desfazer
          </Button>
        </div>
      )}
      {it.resumo && <p className="text-sm">{it.resumo}</p>}
      {it.proximo_passo && <p className="text-sm"><b>👉 Próximo passo:</b> {it.proximo_passo}</p>}
      {it.motivo && <p className="text-xs text-muted-foreground">Etapa: {it.motivo}</p>}
      {chips.length > 0 && <div className="flex flex-wrap gap-1.5">{chips.map((c, i) => <span key={i} className="text-[11px] rounded-full border px-2 py-0.5">{c}</span>)}</div>}
      {it.objecoes && it.objecoes.length > 0 && <p className="text-xs"><b>Objeções:</b> {it.objecoes.join(" · ")}</p>}
      {msg && (
        <div className="space-y-1.5">
          <Textarea value={msg} onChange={(e) => setMsg(e.target.value)} rows={3} className="text-sm" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className="gap-1" onClick={() => { navigator.clipboard.writeText(msg); toast.success("Mensagem copiada"); }}><Copy className="w-3.5 h-3.5" /> Copiar</Button>
            {telefone && <Button size="sm" variant="outline" className="gap-1" onClick={() => abrirWhatsAppComAviso((x) => (x.variant ? toast.error(x.title, { description: x.description }) : toast(x.title, { description: x.description })), telefone, msg)}><MessageCircle className="w-3.5 h-3.5" /> Pôr no WhatsApp (não envia)</Button>}
          </div>
        </div>
      )}
      <div className="border-t pt-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold flex items-center gap-1"><Home className="w-3.5 h-3.5" /> Imóveis para este perfil</span>
          <Button size="sm" variant="ghost" className="gap-1 h-7" onClick={onBuscar} disabled={buscando || (!p.regioes?.length && !p.ticket_max)} title={!p.regioes?.length && !p.ticket_max ? "Falta região ou valor no perfil" : "Buscar no QuintoAndar"}>
            {buscando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />} Buscar
          </Button>
        </div>
        {(it.imoveis || []).length > 0 ? (
          <div className="grid grid-cols-2 gap-2">
            {(it.imoveis || []).slice(0, 4).map((im: Imovel) => (
              <div key={im.id} className="rounded-lg border overflow-hidden text-xs">
                {im.foto && <img src={im.foto} alt="" loading="lazy" className="w-full h-20 object-cover" />}
                <div className="p-2 space-y-0.5">
                  <b className="block truncate">{im.titulo}</b>
                  <span className="block">{brl0(im.preco)}{im.area ? ` · ${im.area} m²` : ""}</span>
                  {im.rentabilidade ? <span className="block text-emerald-700 dark:text-emerald-300">≈ {(im.rentabilidade * 100).toFixed(2).replace(".", ",")}% a.m. de aluguel</span> : null}
                  <div className="flex gap-2 pt-1">
                    <a href={im.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline"><ExternalLink className="w-3 h-3" /> anúncio</a>
                    <button type="button" className="inline-flex items-center gap-0.5 underline" onClick={() => onIr?.("apresentacao", { link: im.link, leadId: it.lead_id })}><Presentation className="w-3 h-3" /> apresentação</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{p.regioes?.length || p.ticket_max ? "Clique em Buscar para procurar no QuintoAndar." : "A IA ainda não sabe região ou valor deste lead."}</p>
        )}
      </div>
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
    ? "OpenWA ainda não instalado no PC"
    : c.status === "esperando_qr"
      ? "OpenWA esperando você escanear o QR Code"
      : c.status === "desconectado"
        ? "OpenWA desconectado — rode “Ligar OpenWA” no PC"
        : `OpenWA ligado · ${c.msgs_hoje || 0} mensagem(ns) hoje${c.ultima_msg ? ` · última há ${Math.max(0, Math.round((agora - new Date(c.ultima_msg).getTime()) / 60000))} min` : ""}`;
  return (
    <div className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm" title="O OpenWA roda no seu PC e manda cada mensagem do WhatsApp para o Inmovya: histórico no lead, IA atualizando a etapa e criando tarefas.">
      <span className={`w-2.5 h-2.5 rounded-full ${cor}`} />
      <span>{texto}</span>
    </div>
  );
}
