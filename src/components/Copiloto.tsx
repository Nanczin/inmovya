// Copiloto Inmovya: a Inmovya IA numa conversa que abre em qualquer tela (botão no topo, aba no canto
// direito ou Alt+C). Ela consulta (só leitura) leads, etapas, agenda, ligações, metas, relatórios,
// esteiras, histórico e as análises das conversas, procura imóveis e EXECUTA o que você pedir (etapa,
// tarefa, nota, tags, observações). Mensagens ele só deixa prontas: quem envia é você.
import { FotoLead } from "@/components/FotoLead";
import { CopilotoTreino } from "@/components/CopilotoTreino";
import React, { Fragment, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { MovyAvatar } from "@/components/MovyAvatar";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CheckCircle2, ExternalLink, History, Loader2, Maximize2, MessageSquarePlus, Minimize2, Send, SendHorizonal, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConversaWhatsApp } from "@/components/ConversaWhatsApp";
import { InmovyaIAModule } from "@/components/InmovyaIAModule";
import { lerConfig } from "@/lib/inmovyaIA";
import { toast } from "sonner";
import { EnviarImovelDialog } from "@/components/EnviarImovelDialog";
import { FontesBusca } from "@/components/FontesBusca";
import { getFontes } from "@/lib/inmovyaIA";
import { brl0 } from "@/lib/fluxoObra";

type AcaoUI = { tipo: "mensagem" | "tela" | "acao" | "executar" | "imoveis" | "opcoes"; opcoes?: { rotulo: string; texto: string }[]; imoveis?: any[]; esteiras?: string[]; lead_id?: string | null; nome?: string; telefone?: string | null; texto?: string; tela?: string; acao?: string; rotulo?: string | null };
const ACOES: Record<string, string> = { analisar_leads: "🧠 Analisar os leads agora", conferir_etiquetas: "🏷️ Conferir etiquetas agora", abrir_esteiras: "🛤️ Abrir Esteiras para enviar" };

/** Lê no computador (OpenWA, com áudios e fotos) as conversas que o Copiloto pediu. */
async function lerConversasPedidas(pedidos: { lead_id: string; telefone?: string | null; nome?: string }[], aoLer: (nome: string) => void) {
  const { conversaParaIA } = await import("@/lib/midiaIA");
  const { conversaGuardada } = await import("@/lib/openwa");
  const conversas: Record<string, any[]> = {};
  for (const p of pedidos.slice(0, 4)) {
    aoLer(p.nome || "lead");
    let c = p.telefone ? await conversaParaIA(p.telefone, p.lead_id, 50, 10, 4).catch(() => null) : null;
    if (!c?.length) c = (await conversaGuardada(p.lead_id, 60).catch(() => [])).map((m) => ({ quem: m.deMim ? "corretor" : "lead", texto: m.texto, hora: m.quando })) as any;
    if (!c?.length && p.telefone) {
      const { lerConversas } = await import("@/lib/oPlano");
      const r = await lerConversas({ telefones: [p.telefone], limite: 40 }, 25000).catch(() => null);
      if (r && "conversas" in r) c = (r.conversas[0]?.mensagens || []) as any;
    }
    if (c?.length) conversas[p.lead_id] = c;
  }
  return conversas;
}
type Msg = { role: "user" | "assistant"; content: string; erro?: boolean; feitas?: string[]; ui?: AcaoUI[] };
const TELAS: Record<string, [string, string]> = { hoje: ["arena", "Hoje"], agenda: ["agenda", "Agenda"], conversas: ["conversas", "Conversas"], leads: ["leads", "Leads"], negocios: ["negocios", "Negócios"], esteiras: ["esteiras", "Esteiras"], oferta_ativa: ["ligacoes", "Oferta Ativa"], relatorios: ["relatorios", "Relatórios"], fluxo: ["fluxo", "Calculadora de fluxo"], apresentacao: ["apresentacao", "Apresentação de imóvel"], historico: ["historico", "Histórico de ações"], configuracoes: ["settings", "Configurações"] };
const CHAVE = "inmovya.copiloto.conversa";
export const abrirCopiloto = (pergunta?: string) => window.dispatchEvent(new CustomEvent("inmovya:copiloto", { detail: { pergunta } }));

const SUGESTOES = [
  "O que eu devo fazer agora, pela minha rotina?",
  "Como está o meu mês em relação às metas?",
  "Quem eu devo chamar hoje e por quê?",
  "Quais leads estão mais quentes agora?",
  "O que tenho na agenda nos próximos dias?",
  "Como foram as ligações da Oferta Ativa hoje?",
  "Quantos leads tenho em cada etapa e em cada esteira?",
  "Crie uma tarefa para amanhã às 10h: retornar os leads quentes",
  "Prepare uma mensagem para o lead mais quente de hoje",
];

const lerConversa = (): Msg[] => {
  try {
    return JSON.parse(localStorage.getItem(CHAVE) || "[]");
  } catch {
    return [];
  }
};

// texto da IA → React: **negrito**, listas "- ", quebras de linha e [[lead:ID|Nome]] como botão
function Texto({ t, onLead }: { t: string; onLead: (id: string) => void }) {
  // a IA às vezes põe o lead em negrito ou em `código`: tira isso para virar botão
  const limpo = t.replace(/\*\*\s*(\[\[lead:[^\]]+\]\])\s*\*\*/g, "$1").replace(/`(\[\[lead:[^\]]+\]\])`/g, "$1");
  // o modelo às vezes solta linhas só com "..." — some com elas
  const linhas = limpo.split("\n").filter((l, i, arr) => !/^[\s.…]+$/.test(l) || (!l.trim() && i > 0 && !/^[\s.…]*$/.test(arr[i - 1])));
  const inline = (s: string, k: string): React.ReactNode[] => {
    const partes = s.split(/(\[\[lead:[^\]|]+\|[^\]]+\]\]|\*\*[^*]+\*\*)/g);
    return partes.map((p, i) => {
      const m = p.match(/^\[\[lead:([^\]|]+)\|([^\]]+)\]\]$/);
      if (m)
        return (
          <button key={`${k}${i}`} type="button" className="inline-flex items-center gap-1 align-middle rounded-full bg-sky-500/10 hover:bg-sky-500/20 pl-0.5 pr-2 py-0.5 font-semibold text-sky-700 dark:text-sky-300" onClick={() => onLead(m[1])}>
            <FotoLead leadId={m[1]} nome={m[2]} tamanho={20} />
            {m[2]}
          </button>
        );
      const b = p.match(/^\*\*([^*]+)\*\*$/);
      if (b) return <b key={`${k}${i}`}>{inline(b[1], `${k}${i}b`)}</b>;
      return <Fragment key={`${k}${i}`}>{p}</Fragment>;
    });
  };
  // tabelas em markdown (| a | b |) viram uma tabelinha
  const blocos: (string | string[][])[] = [];
  for (const l of linhas) {
    if (/^\s*\|.*\|\s*$/.test(l)) {
      if (/^\s*\|[\s:|-]+\|\s*$/.test(l)) continue; // linha |---|---|
      const cel = l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const ult = blocos[blocos.length - 1];
      if (Array.isArray(ult)) ult.push(cel);
      else blocos.push([cel]);
    } else blocos.push(l);
  }
  return (
    <div className="space-y-1">
      {blocos.map((l, i) => {
        if (Array.isArray(l))
          return (
            <div key={`t${i}`} className="overflow-x-auto rounded-lg border my-1">
              <table className="w-full text-xs">
                <thead className="bg-background/60"><tr>{l[0].map((c, ci) => <th key={ci} className="px-2 py-1 text-left font-semibold">{inline(c, `h${i}${ci}`)}</th>)}</tr></thead>
                <tbody>{l.slice(1).map((r, ri) => <tr key={ri} className="border-t">{r.map((c, ci) => <td key={ci} className="px-2 py-1">{inline(c, `c${i}${ri}${ci}`)}</td>)}</tr>)}</tbody>
              </table>
            </div>
          );
        const lista = l.match(/^\s*(?:[-•*]|\d+[.)])\s+(.*)$/);
        if (lista) return <div key={i} className="flex gap-1.5"><span className="text-amber-500">•</span><span>{inline(lista[1], `l${i}`)}</span></div>;
        const tit = l.match(/^#{1,4}\s+(.*)$/);
        if (tit) return <div key={i} className="font-semibold pt-1">{inline(tit[1], `t${i}`)}</div>;
        return l.trim() ? <p key={i}>{inline(l, `p${i}`)}</p> : <div key={i} className="h-1" />;
      })}
    </div>
  );
}

export function Copiloto({ onIr }: { onIr?: (m: string, p?: any) => void }) {
  const [aberto, setAberto] = useState(false);
  const [aba, setAba] = useState<"conversa" | "treinar" | "leads">("conversa");
  const [cheia, setCheia] = useState(() => {
    try {
      return localStorage.getItem("inmovya.copiloto.cheia") === "1";
    } catch {
      return false;
    }
  });
  const alternarCheia = () =>
    setCheia((c) => {
      try {
        localStorage.setItem("inmovya.copiloto.cheia", c ? "0" : "1");
      } catch {
        /* ok */
      }
      return !c;
    });
  const [msgs, setMsgs] = useState<Msg[]>(lerConversa);
  const [texto, setTexto] = useState("");
  const [pensando, setPensando] = useState(false);
  const [temChave, setTemChave] = useState<boolean | null>(null);
  const [revisar, setRevisar] = useState<AcaoUI | null>(null);
  const [enviarImovel, setEnviarImovel] = useState<{ link: string; lead: { id: string; nome?: string | null; telefone?: string | null } | null } | null>(null);
  const [status, setStatus] = useState("");
  const [rodandoAcao, setRodandoAcao] = useState("");
  // ações que o Estevão autorizou na conversa: executa de verdade
  const executarPermitidas = async (lista: AcaoUI[]) => {
    const log = (content: string, erro = false, feitas: string[] = []) => setMsgs((m) => [...m, { role: "assistant", content, erro, feitas }]);
    const msgs = lista.filter((u) => u.acao === "enviar_mensagem");
    for (const u of lista) {
      if (u.acao === "analisar_leads" || u.acao === "conferir_etiquetas") await executarAcao(u.acao);
      if (u.acao === "rodar_esteiras") {
        try { localStorage.setItem("inmovya.copiloto.rodarEsteiras", JSON.stringify({ esteiras: u.esteiras || [], em: Date.now() })); } catch { /* ok */ }
        setAberto(false);
        onIr?.("esteiras");
        setTimeout(() => window.dispatchEvent(new CustomEvent("inmovya:copiloto-esteiras")), 1200);
        log("Abri a tela de Esteiras e mandei rodar o envio de hoje.", false, ["Esteiras: envio iniciado (acompanhe na tela Esteiras)"]);
      }
    }
    if (!msgs.length) return;
    const { enviarTexto, esperaParaEnviar } = await import("@/lib/openwa");
    for (let i = 0; i < msgs.length; i++) {
      const u = msgs[i];
      if (!u.telefone) { log(`Não enviei para ${u.nome}: o lead não tem telefone.`, true); continue; }
      const falta = esperaParaEnviar();
      if (falta > 0) {
        setRodandoAcao("enviar");
        log(`Aguardando ${Math.ceil(falta / 1000)} s para enviar para ${u.nome} (tempo entre envios)…`);
        await new Promise((ok) => setTimeout(ok, falta + 500));
      }
      try {
        setRodandoAcao("enviar");
        await enviarTexto(u.telefone, u.texto || "");
        if (u.lead_id) await (supabase as any).from("leads").update({ ultimo_contato: new Date().toISOString() }).eq("id", u.lead_id);
        log("", false, [`Mensagem enviada para ${u.nome}`]);
      } catch (e: any) {
        log(`Não consegui enviar para ${u.nome}: ${e?.message || "erro no envio"}. Deixei pronta para você enviar.`, true);
        setMsgs((m) => [...m, { role: "assistant", content: "", ui: [{ tipo: "mensagem", lead_id: u.lead_id, nome: u.nome, telefone: u.telefone, texto: u.texto }] }]);
      } finally {
        setRodandoAcao("");
      }
    }
  };
  const executarAcao = async (acao: string) => {
    if (acao === "abrir_esteiras") { setAberto(false); onIr?.("esteiras"); return; }
    setRodandoAcao(acao);
    try {
      if (acao === "analisar_leads") {
        const { rodadaIA } = await import("@/lib/inmovyaIA");
        const r = await rodadaIA({});
        setMsgs((m) => [...m, { role: "assistant", content: `Pronto: li ${r.analisados} conversa(s).`, feitas: r.mudancas.map((x) => `${x.nome}: ${x.de} → ${x.para}`) }]);
      } else if (acao === "conferir_etiquetas") {
        const { rodarConferencia } = await import("@/lib/conferenciaWhatsApp");
        await rodarConferencia("manual");
        setMsgs((m) => [...m, { role: "assistant", content: "Pronto: conferi as etiquetas do WhatsApp com o Inmovya." }]);
      }
    } catch (e: any) {
      setMsgs((m) => [...m, { role: "assistant", content: e?.message || "Não consegui rodar agora.", erro: true }]);
    } finally {
      setRodandoAcao("");
    }
  };
  const fim = useRef<HTMLDivElement>(null);

  // ---- histórico de conversas (guardado no Inmovya, aparece em qualquer aparelho) ----
  const [convId, setConvId] = useState<string | null>(() => { try { return localStorage.getItem(CHAVE + ".id"); } catch { return null; } });
  const [historico, setHistorico] = useState<{ id: string; titulo: string; updated_at: string; n: number }[]>([]);
  const [verHistorico, setVerHistorico] = useState(false);
  const dbc = supabase as any;
  const carregarHistorico = async () => {
    const { data } = await dbc.from("copiloto_conversas").select("id, titulo, updated_at, mensagens").order("updated_at", { ascending: false }).limit(60);
    setHistorico(((data as any[]) || []).map((c) => ({ id: c.id, titulo: c.titulo, updated_at: c.updated_at, n: Array.isArray(c.mensagens) ? c.mensagens.length : 0 })));
  };
  useEffect(() => { if (verHistorico) carregarHistorico(); }, [verHistorico]);
  const guardando = useRef<number | null>(null);
  const ultimaSalva = useRef<string | null>(null);
  const idConversa = useRef<string | null>(convId);
  useEffect(() => { idConversa.current = convId; }, [convId]);
  const [selecao, setSelecao] = useState<Set<string>>(new Set());
  const [selecionando, setSelecionando] = useState(false);
  const [confirmarExcluir, setConfirmarExcluir] = useState<string | null>(null); // id, ou "varias"
  const [excluindo, setExcluindo] = useState(false);
  useEffect(() => {
    try {
      localStorage.setItem(CHAVE, JSON.stringify(msgs.slice(-40)));
      if (convId) localStorage.setItem(CHAVE + ".id", convId); else localStorage.removeItem(CHAVE + ".id");
    } catch {
      /* cheio */
    }
    fim.current?.scrollIntoView({ behavior: "smooth" });
    // salva a conversa no histórico (1,5 s depois da última mudança) — só quando a conversa muda de verdade,
    // não quando a tela abre (senão uma conversa apagada em outro aparelho voltava sozinha)
    if (pensando || !msgs.length) return;
    const assinatura = `${msgs.length}:${String(msgs[msgs.length - 1]?.content || "").slice(0, 80)}`;
    if (ultimaSalva.current === null) { ultimaSalva.current = assinatura; return; }
    if (ultimaSalva.current === assinatura) return;
    ultimaSalva.current = assinatura;
    if (guardando.current) window.clearTimeout(guardando.current);
    guardando.current = window.setTimeout(async () => {
      const titulo = String(msgs.find((m) => m.role === "user")?.content || "Conversa").replace(/\s+/g, " ").slice(0, 70);
      // o id nasce aqui (e não no banco): duas gravações seguidas não criam mais a mesma conversa duas vezes
      const id = idConversa.current || crypto.randomUUID();
      if (!idConversa.current) { idConversa.current = id; setConvId(id); }
      const linha = { id, titulo, mensagens: msgs.slice(-80), updated_at: new Date().toISOString() };
      await dbc.from("copiloto_conversas").upsert(linha, { onConflict: "id" });
    }, 1500);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msgs, pensando]);
  const novaConversa = () => { if (guardando.current) window.clearTimeout(guardando.current); idConversa.current = null; ultimaSalva.current = ""; setMsgs([]); setConvId(null); setVerHistorico(false); };
  const abrirConversa = async (id: string) => {
    const { data } = await dbc.from("copiloto_conversas").select("mensagens").eq("id", id).maybeSingle();
    const abertas = Array.isArray(data?.mensagens) ? data.mensagens : [];
    ultimaSalva.current = abertas.length ? `${abertas.length}:${String(abertas[abertas.length - 1]?.content || "").slice(0, 80)}` : "";
    setMsgs(abertas);
    setConvId(id);
    setVerHistorico(false);
  };
  // exclui uma ou várias (confirmação na própria lista, sem janela por cima do painel)
  const excluirConversas = async (ids: string[]) => {
    if (!ids.length) return;
    setExcluindo(true);
    if (ids.includes(convId || "")) {
      if (guardando.current) window.clearTimeout(guardando.current);
      idConversa.current = null;
      setMsgs([]);
      setConvId(null);
    }
    const { error } = await dbc.from("copiloto_conversas").delete().in("id", ids);
    setExcluindo(false);
    setConfirmarExcluir(null);
    if (error) { toast.error(`Não consegui excluir: ${error.message}`); return; }
    setHistorico((h) => h.filter((x) => !ids.includes(x.id)));
    setSelecao(new Set());
    setSelecionando(false);
    toast.success(ids.length === 1 ? "Conversa excluída" : `${ids.length} conversas excluídas`);
    carregarHistorico();
  };

  // abrir: botão do topo, a aba do canto ou Alt+C
  useEffect(() => {
    const abrir = (ev: Event) => {
      setAberto(true);
      const a = (ev as CustomEvent).detail?.aba;
      if (a === "leads" || a === "treinar" || a === "conversa") setAba(a);
      const p = (ev as CustomEvent).detail?.pergunta;
      if (p) setTimeout(() => enviar(p), 50);
    };
    const tecla = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        setAberto((v) => !v);
      }
    };
    window.addEventListener("inmovya:copiloto", abrir);
    window.addEventListener("keydown", tecla);
    return () => {
      window.removeEventListener("inmovya:copiloto", abrir);
      window.removeEventListener("keydown", tecla);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (aberto) lerConfig().then((c) => setTemChave(!!c?.groq_key)).catch(() => setTemChave(false));
  }, [aberto, aba]);

  const enviar = async (pergunta?: string) => {
    const t = (pergunta ?? texto).trim();
    if (!t || pensando) return;
    setTexto("");
    const nova: Msg[] = [...lerConversaAtual(), { role: "user", content: t }];
    setMsgs(nova);
    setPensando(true);
    setStatus("Consultando o seu Inmovya…");
    try {
      const historico = nova.filter((m) => !m.erro).map(({ role, content }) => ({ role, content }));
      let r: any = null;
      let conversas: Record<string, any[]> = {};
      let tentadas: string[] = [];
      for (let tentativa = 0; tentativa < 4; tentativa++) {
        // o Copiloto precisa da hora de agora (rotina do dia): vai junto com a última pergunta
        const agoraSP = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
        const comHora = historico.map((m: any, i: number) => (i === historico.length - 1 && m.role === "user" ? { ...m, content: `${m.content}\n\n(agora: ${agoraSP})` } : m));
        const { data, error } = await supabase.functions.invoke("inmovya-ia", { body: { acao: "conversar", mensagens: comHora, conversas, conversas_tentadas: tentadas, fontes: getFontes() } });
        if (error) throw new Error("O servidor da Inmovya IA não respondeu. Tente de novo.");
        r = data;
        // o Copiloto pediu para ler conversas: lê aqui no computador (OpenWA, ouvindo áudios e vendo fotos) e manda de volta
        if (r?.precisa?.length) {
          const novas = await lerConversasPedidas(r.precisa, (nome) => setStatus(`Lendo a conversa de ${nome} no WhatsApp (ouvindo áudios e vendo fotos)…`));
          conversas = { ...conversas, ...novas };
          tentadas = [...new Set([...tentadas, ...r.precisa.map((p: any) => p.lead_id)])];
          setStatus("Pensando…");
          continue;
        }
        if (r?.limite && tentativa === 0) {
          await new Promise((ok) => setTimeout(ok, Math.min(30, Number(r.espera) || 15) * 1000));
          continue;
        }
        break;
      }
      if (r?.ok) {
        // às vezes o modelo escreve o botão como texto ("[botao_acao {...}]"): vira botão de verdade
        let texto = String(r.resposta || "");
        const ui: AcaoUI[] = [...(r.ui || [])];
        texto = texto.replace(/\[?\s*(botao_acao|abrir_tela)\s*(\{[\s\S]*?\})\s*\]?/g, (_m: string, f: string, js: string) => {
          try {
            const a = JSON.parse(js);
            if (f === "botao_acao" && ACOES[a.acao]) ui.push({ tipo: "acao", acao: a.acao, rotulo: a.rotulo || null });
            if (f === "abrir_tela" && TELAS[a.tela]) ui.push({ tipo: "tela", tela: a.tela, lead_id: a.lead_id || null, rotulo: a.rotulo || null });
            return "";
          } catch {
            return _m;
          }
        }).trim();
        const executar = ui.filter((u) => u.tipo === "executar");
        setMsgs((m) => [...m, { role: "assistant", content: texto || "Pronto.", feitas: r.feitas || [], ui: ui.filter((u) => u.tipo !== "executar") }]);
        if (executar.length) setTimeout(() => executarPermitidas(executar), 50);
        if (r.feitas?.length) window.dispatchEvent(new CustomEvent("inmovya:dados-mudaram"));
      }
      else throw new Error(r?.limite ? "O limite grátis do Groq encheu agora (em todas as chaves). Espere um minuto e pergunte de novo, ou adicione mais uma chave em Configurações." : r?.erro || "Não consegui responder.");
    } catch (e: any) {
      setMsgs((m) => [...m, { role: "assistant", content: e?.message || "Não consegui responder.", erro: true }]);
    } finally {
      setPensando(false);
    }
  };
  // sempre a conversa mais nova (a função pode ser chamada de um evento antigo)
  const lerConversaAtual = () => msgsRef.current;
  const msgsRef = useRef(msgs);
  msgsRef.current = msgs;

  const abrirLead = (id: string) => {
    setAberto(false);
    onIr?.("leads", { id });
  };

  return (
    <>
      {/* aba fixa no canto direito (computador) */}
      {!aberto && (
        <button
          type="button"
          onClick={() => setAberto(true)}
          className="hidden md:flex fixed z-40 right-0 top-1/2 -translate-y-1/2 w-11 flex-col items-center gap-1.5 rounded-l-2xl bg-gradient-to-b from-[#013459] to-[#0b4a7a] text-white py-2.5 shadow-lg ring-2 ring-amber-400/70 hover:w-12 transition-all print:hidden"
          title="Movy, o Copiloto Inmovya (Alt+C)"
          aria-label="Abrir o Movy, Copiloto Inmovya"
        >
          <MovyAvatar size={32} title="Movy" />
          <span className="text-[10px] font-semibold leading-none">Movy</span>
        </button>
      )}

      <Sheet open={aberto} onOpenChange={setAberto}>
        <SheetContent side="right" className={`w-full p-0 flex flex-col gap-0 ${cheia ? "sm:w-full sm:max-w-none" : "sm:max-w-[460px]"}`}>
          <SheetHeader className="px-4 pt-4 pb-2 border-b space-y-2 text-left">
            <SheetTitle className="flex items-center gap-2 pr-8"><MovyAvatar size={42} pensando={pensando} /> <span className="leading-tight">Movy<span className="block text-[11px] font-normal text-muted-foreground">Copiloto Inmovya</span></span>
              <button type="button" onClick={alternarCheia} className="ml-auto hidden sm:inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-normal hover:bg-muted" title={cheia ? "Voltar ao painel lateral" : "Abrir em tela cheia"} aria-label={cheia ? "Sair da tela cheia" : "Tela cheia"}>
                {cheia ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />} {cheia ? "Painel" : "Tela cheia"}
              </button>
            </SheetTitle>
            <SheetDescription className="text-xs text-left">Pergunte ou peça: ele consulta seus dados e faz tarefas no Inmovya. Mensagens e esteiras ele só envia depois que você disser que pode.</SheetDescription>
            <div className="flex gap-1">
              {(["conversa", "treinar", "leads"] as const).map((k) => (
                <button key={k} type="button" onClick={() => setAba(k)} className={`px-3 py-1 rounded-full text-xs border ${aba === k ? "bg-[#013459] text-white border-[#013459]" : ""}`}>
                  {k === "conversa" ? "Conversa" : k === "treinar" ? "Treinar" : "Leads analisados e ajustes"}
                </button>
              ))}
            </div>
          </SheetHeader>

          {aba === "treinar" ? (
            <div className={`flex-1 overflow-y-auto ${cheia ? "max-w-3xl w-full mx-auto" : ""}`}>
              <CopilotoTreino />
            </div>
          ) : aba === "leads" ? (
            <div className="flex-1 overflow-y-auto">
              <InmovyaIAModule onIr={(m, p) => { setAberto(false); onIr?.(m, p); }} compacto />
            </div>
          ) : verHistorico ? (
            <div className={`flex-1 overflow-y-auto py-3 space-y-2 text-sm ${cheia ? "px-[max(1rem,calc((100%-48rem)/2))]" : "px-4"}`}>
              <div className="flex flex-wrap items-center gap-2">
                <b className="flex-1 min-w-[9rem]">Conversas anteriores</b>
                {historico.length > 0 && (
                  <Button size="sm" variant={selecionando ? "secondary" : "ghost"} className="h-8" onClick={() => { setSelecionando((v) => !v); setSelecao(new Set()); setConfirmarExcluir(null); }}>
                    {selecionando ? "Cancelar" : "Selecionar"}
                  </Button>
                )}
                {!selecionando && <Button size="sm" variant="outline" className="h-8 gap-1" onClick={novaConversa}><MessageSquarePlus className="w-4 h-4" /> Nova</Button>}
                {!selecionando && <Button size="sm" variant="ghost" className="h-8" onClick={() => setVerHistorico(false)}>Voltar</Button>}
              </div>
              {selecionando && (
                <div className="sticky top-0 z-10 flex items-center gap-2 rounded-xl border bg-card px-3 py-2">
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" className="h-4 w-4" checked={selecao.size === historico.length && historico.length > 0} onChange={(e) => setSelecao(e.target.checked ? new Set(historico.map((c) => c.id)) : new Set())} />
                    Todas
                  </label>
                  <span className="flex-1 text-xs text-muted-foreground">{selecao.size} selecionada{selecao.size === 1 ? "" : "s"}</span>
                  {confirmarExcluir === "varias" ? (
                    <>
                      <span className="text-xs">Excluir {selecao.size}?</span>
                      <Button size="sm" variant="destructive" className="h-8" disabled={excluindo} onClick={() => excluirConversas([...selecao])}>{excluindo ? <Loader2 className="w-4 h-4 animate-spin" /> : "Sim"}</Button>
                      <Button size="sm" variant="ghost" className="h-8" onClick={() => setConfirmarExcluir(null)}>Não</Button>
                    </>
                  ) : (
                    <Button size="sm" variant="destructive" className="h-8 gap-1" disabled={!selecao.size} onClick={() => setConfirmarExcluir("varias")}><Trash2 className="w-4 h-4" /> Excluir</Button>
                  )}
                </div>
              )}
              {!historico.length && <p className="text-xs text-muted-foreground py-6 text-center">Nenhuma conversa guardada ainda.</p>}
              {historico.map((c) => (
                <div key={c.id} className={`group flex items-center gap-2 rounded-xl border px-3 py-2 hover:bg-muted/60 ${c.id === convId ? "border-primary/60 bg-primary/5" : ""} ${selecao.has(c.id) ? "border-red-400/60 bg-red-500/5" : ""}`}>
                  {selecionando && (
                    <input
                      type="checkbox"
                      className="h-5 w-5 shrink-0"
                      checked={selecao.has(c.id)}
                      onChange={(e) => setSelecao((x) => { const n = new Set(x); e.target.checked ? n.add(c.id) : n.delete(c.id); return n; })}
                      aria-label={`Selecionar ${c.titulo}`}
                    />
                  )}
                  <button
                    type="button"
                    className="flex-1 min-w-0 text-left"
                    onClick={() => (selecionando ? setSelecao((x) => { const n = new Set(x); n.has(c.id) ? n.delete(c.id) : n.add(c.id); return n; }) : abrirConversa(c.id))}
                  >
                    <span className="block font-medium truncate">{c.titulo}</span>
                    <span className="block text-[11px] text-muted-foreground">{new Date(c.updated_at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} · {c.n} mensagens{c.id === convId ? " · aberta" : ""}</span>
                  </button>
                  {!selecionando &&
                    (confirmarExcluir === c.id ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <Button size="sm" variant="destructive" className="h-8 px-2" disabled={excluindo} onClick={() => excluirConversas([c.id])}>{excluindo ? <Loader2 className="w-4 h-4 animate-spin" /> : "Excluir"}</Button>
                        <Button size="sm" variant="ghost" className="h-8 px-2" onClick={() => setConfirmarExcluir(null)}>Não</Button>
                      </div>
                    ) : (
                      <button type="button" onClick={() => setConfirmarExcluir(c.id)} className="p-2 rounded-md text-muted-foreground hover:text-red-600 hover:bg-red-500/10" aria-label="Excluir conversa" title="Excluir conversa">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    ))}
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className={`flex items-center gap-1 border-b py-1.5 ${cheia ? "px-[max(1rem,calc((100%-56rem)/2))]" : "px-4"}`}>
                <button type="button" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => setVerHistorico(true)}><History className="w-3.5 h-3.5" /> Histórico</button>
                <button type="button" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" onClick={novaConversa}><MessageSquarePlus className="w-3.5 h-3.5" /> Nova conversa</button>
              </div>
              <div className={`flex-1 overflow-y-auto py-3 space-y-3 text-sm ${cheia ? "px-[max(1rem,calc((100%-56rem)/2))]" : "px-4"}`}>
                {temChave === false && (
                  <div className="rounded-lg border border-amber-300 bg-amber-400/10 p-3 text-xs">
                    Para conversar, ligue a Inmovya IA com a sua chave grátis do Groq.{" "}
                    <button type="button" className="underline font-semibold" onClick={() => setAba("leads")}>Ligar agora</button>
                  </div>
                )}
                {!msgs.length && (
                  <div className="space-y-2">
                    <p className="text-muted-foreground">Oi! Sou o seu copiloto. Pergunte o que quiser sobre o seu negócio:</p>
                    <div className="flex flex-col gap-1.5">
                      {SUGESTOES.map((s) => (
                        <button key={s} type="button" disabled={!temChave} onClick={() => enviar(s)} className="text-left rounded-lg border px-3 py-2 text-xs hover:bg-muted disabled:opacity-50">{s}</button>
                      ))}
                    </div>
                  </div>
                )}
                {msgs.map((m, i) => (
                  <div key={i} className={m.role === "user" ? "flex justify-end" : "flex"}>
                    <div className={`max-w-[88%] rounded-2xl px-3 py-2 ${m.role === "user" ? "bg-[#013459] text-white rounded-br-sm" : m.erro ? "bg-red-500/10 text-red-700 dark:text-red-300 rounded-bl-sm" : "bg-muted rounded-bl-sm"}`}>
                      {m.role === "assistant" && !m.erro ? <Texto t={m.content} onLead={abrirLead} /> : <p className="whitespace-pre-wrap">{m.content}</p>}
                      {!!m.feitas?.length && (
                        <div className="mt-2 space-y-1">
                          {m.feitas.map((f, k) => (
                            <div key={k} className="flex items-start gap-1.5 rounded-lg bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 px-2 py-1 text-xs"><CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {f}</div>
                          ))}
                        </div>
                      )}
                      {!!m.ui?.length && (
                        <div className="mt-2 space-y-1.5">
                          {m.ui.map((u, k) =>
                            u.tipo === "mensagem" ? (
                              <div key={k} className="rounded-xl border bg-background p-2 space-y-1.5">
                                <div className="flex items-center gap-2 text-xs font-semibold">{u.lead_id && <FotoLead leadId={u.lead_id} nome={u.nome} tamanho={24} />} Mensagem para {u.nome}</div>
                                <p className="text-xs whitespace-pre-wrap text-muted-foreground line-clamp-4">{u.texto}</p>
                                <Button size="sm" className="h-7 gap-1 bg-emerald-600 hover:bg-emerald-700 text-white" onClick={() => setRevisar(u)} disabled={!u.telefone}><SendHorizonal className="w-3.5 h-3.5" /> Revisar e enviar</Button>
                              </div>
                            ) : u.tipo === "imoveis" && u.imoveis?.length ? (
                              <div key={k} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                {u.imoveis.slice(0, 8).map((im: any, n: number) => (
                                  <div key={im.id || n} className={`group flex flex-col rounded-2xl border bg-background overflow-hidden text-xs shadow-sm transition hover:shadow-md ${im.ideal ? "ring-2 ring-amber-500" : ""}`}>
                                    <div className="relative h-28 bg-muted">
                                      {im.foto && <img src={im.foto} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />}
                                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
                                      <span className="absolute top-2 left-2 grid place-items-center w-6 h-6 rounded-full bg-white/90 text-[#013459] text-[11px] font-bold shadow">{n + 1}</span>
                                      
                                      <div className="absolute bottom-2 left-2 right-2 flex items-end justify-between gap-2 text-white">
                                        <span className="text-[15px] font-bold leading-none drop-shadow">{brl0(im.preco)}</span>
                                        {im.rentabilidade ? <span className="shrink-0 rounded-full bg-emerald-500/90 px-2 py-0.5 text-[10px] font-semibold">{(im.rentabilidade * 100).toFixed(2).replace(".", ",")}% a.m.</span> : null}
                                      </div>
                                    </div>
                                    <div className="flex flex-1 flex-col gap-1.5 p-2.5">
                                      <b className="truncate text-[13px] leading-tight">{im.titulo}</b>
                                      <div className="flex flex-wrap gap-1">
                                        {im.area ? <span className="rounded-md bg-muted px-1.5 py-0.5">{im.area} m²</span> : null}
                                        {im.quartos ? <span className="rounded-md bg-muted px-1.5 py-0.5">{im.quartos} dorm.</span> : null}
                                        <span className="rounded-md bg-muted px-1.5 py-0.5">{im.vagas ? `${im.vagas} vaga${im.vagas > 1 ? "s" : ""}` : "sem vaga"}</span>
                                        {im.vizinho && <span className="rounded-md px-1.5 py-0.5 bg-violet-500/15 text-violet-700 dark:text-violet-300">vizinho</span>}
                                      </div>
                                      {im.condominio_iptu ? <span className="text-muted-foreground">Cond. + IPTU {brl0(im.condominio_iptu)}/mês</span> : null}
                                      <a href={im.link} target="_blank" rel="noreferrer" title="Abre o anúncio original (só para você — não mande ao cliente)" className="mt-auto flex h-7 items-center justify-center gap-1 rounded-lg border text-[11px] font-medium hover:bg-muted"><ExternalLink className="w-3 h-3" /> Ver no {im.fonte || "anúncio"}</a>
                                      <Button size="sm" title="Criar e enviar a apresentação (PDF + especificações) pelo WhatsApp" className="h-8 w-full gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs" onClick={() => setEnviarImovel({ link: im.link, lead: u.lead_id ? { id: u.lead_id, nome: u.nome, telefone: u.telefone } : null })}><SendHorizonal className="w-3.5 h-3.5 shrink-0" /> <span className="truncate">Enviar apresentação</span></Button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            ) : u.tipo === "opcoes" && u.opcoes?.length ? (
                              <div key={k} className="space-y-1.5">
                                {u.rotulo && <div className="text-xs font-semibold">{u.rotulo}</div>}
                                <div className="flex flex-wrap gap-1.5">
                                  {u.opcoes.map((o, n) => (
                                    <Button key={n} size="sm" variant={n === 0 ? "default" : "outline"} className="h-auto min-h-7 py-1 text-xs text-left whitespace-normal" disabled={pensando} onClick={() => enviar(o.texto)}>
                                      {o.rotulo}
                                    </Button>
                                  ))}
                                </div>
                              </div>
                            ) : u.tipo === "acao" && ACOES[u.acao || ""] ? (
                              <Button key={k} size="sm" className="h-8 gap-1 bg-[#013459] hover:bg-[#013459]/90 text-white" disabled={!!rodandoAcao} onClick={() => executarAcao(u.acao!)}>
                                {rodandoAcao === u.acao ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} {u.rotulo || ACOES[u.acao!]}
                              </Button>
                            ) : TELAS[u.tela || ""] ? (
                              <Button key={k} size="sm" variant="outline" className="h-7 gap-1" onClick={() => { setAberto(false); onIr?.(TELAS[u.tela!][0], u.lead_id ? { id: u.lead_id } : undefined); }}>
                                <ExternalLink className="w-3.5 h-3.5" /> {u.rotulo || `Abrir ${TELAS[u.tela!][1]}`}
                              </Button>
                            ) : null,
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                {pensando && (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground"><MovyAvatar size={30} pensando /> {status || "Movy está consultando o seu Inmovya…"}</div>
                )}
                <div ref={fim} />
              </div>
              <div className={`border-t py-3 space-y-2 ${cheia ? "px-[max(0.75rem,calc((100%-56rem)/2))]" : "px-3"}`}>
                <FontesBusca />
                <div className="flex gap-2 items-end">
                  <Textarea
                    value={texto}
                    onChange={(e) => setTexto(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        enviar();
                      }
                    }}
                    placeholder={temChave === false ? "Ligue a Inmovya IA para conversar" : "Pergunte ou peça uma tarefa… (Enter envia)"}
                    rows={2}
                    disabled={temChave === false}
                    className="resize-none text-sm"
                  />
                  <Button size="icon" onClick={() => enviar()} disabled={pensando || !texto.trim() || temChave === false} aria-label="Enviar pergunta">
                    {pensando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  </Button>
                </div>

              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
      {enviarImovel && (
        <EnviarImovelDialog aberto onFechar={() => setEnviarImovel(null)} link={enviarImovel.link} lead={enviarImovel.lead}
          onAbrirEditor={(link, leadId) => { setEnviarImovel(null); setAberto(false); onIr?.("apresentacao", { link, leadId }); }} />
      )}
      <Dialog open={!!revisar} onOpenChange={(v) => !v && setRevisar(null)}>
        <DialogContent className="w-[96vw] max-w-[620px] max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">{revisar?.lead_id && <FotoLead leadId={revisar.lead_id} nome={revisar.nome} tamanho={32} />} Conversa com {revisar?.nome}</DialogTitle>
          </DialogHeader>
          {revisar?.lead_id && <ConversaWhatsApp leadId={revisar.lead_id} telefone={revisar.telefone} nome={revisar.nome} autoLer alto textoInicial={revisar.texto || ""} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
