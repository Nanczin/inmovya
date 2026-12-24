import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as EventoMouse } from "react";
import { reais, vendasNaMeta, vgvDoMes, vgvPorDiaDe } from "@/lib/vgv";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { DefinirMetasDialog } from "@/components/arena/DefinirMetasDialog";
import { useLeads } from "@/context/LeadsContext";
import { Check, Flame, Lock, MessageCircle, Phone, Plus, Settings2, Swords, Target, Trophy, Zap } from "lucide-react";
import { toast as toastSonner } from "sonner";

// ARENA SPARTANA — transforma as métricas do dia a dia em jogo: XP, nível, missões do dia, sequência,
// metas do mês com o ritmo necessário e conquistas. Dados: ligações (Oferta Ativa) e os registros do dia
// (interações, negociações, visitas, documentações, vendas — tabela powerbi_funnel_metrics, linha "dia:AAAA-MM-DD").

type Metrica = "ligacoes" | "interessados" | "interacoes" | "negociacoes" | "visitas" | "documentacoes" | "vendas";
type Dia = Record<Metrica, number>;
const vazio = (): Dia => ({ ligacoes: 0, interessados: 0, interacoes: 0, negociacoes: 0, visitas: 0, documentacoes: 0, vendas: 0 });

const NOMES: Record<Metrica, string> = {
  ligacoes: "Ligações",
  interessados: "Leads",
  interacoes: "Interações",
  negociacoes: "Negociações",
  visitas: "Visitas",
  documentacoes: "Documentos",
  vendas: "Vendas",
};
// quanto vale cada coisa (o que está mais perto da venda vale mais)
const SINGULAR: Partial<Record<Metrica, string>> = { negociacoes: "Negociação", visitas: "Visita", documentacoes: "Documento", vendas: "Venda" };
const XP: Record<Metrica, number> = { ligacoes: 1, interessados: 10, interacoes: 3, negociacoes: 25, visitas: 60, documentacoes: 120, vendas: 600 };
// registros manuais (+1 direto daqui) → coluna da powerbi_funnel_metrics
const COLUNA: Partial<Record<Metrica, string>> = {
  interacoes: "interacao_ajuste",
  negociacoes: "negociacao",
  visitas: "visitas",
  documentacoes: "documentacao",
  vendas: "venda",
};

export interface Metas {
  diaLigacoes: number;
  diaInteressados: number;
  diaInteracoes: number;
  diaNegociacoes: number;
  mesLigacoes: number;
  mesInteressados: number;
  mesInteracoes: number;
  mesVisitas: number;
  mesNegociacoes: number;
  mesDocumentacoes: number;
  mesVendas: number;
  /** meta de VGV do mês (R$). 0 = meta de vendas por quantidade */
  mesVgv: number;
  /** VGV vendido por dia ("AAAA-MM-DD" → R$) */
  vgvPorDia?: Record<string, number>;
}
/** campos numéricos das metas (tudo menos o VGV por dia) */
export type MetaNumerica = Exclude<keyof Metas, "vgvPorDia">;
export const METAS_PADRAO: Metas = {
  diaLigacoes: 200,
  diaInteressados: 5,
  diaInteracoes: 15,
  diaNegociacoes: 2,
  mesLigacoes: 4800,
  mesInteressados: 120,
  mesInteracoes: 360,
  mesVisitas: 12,
  mesNegociacoes: 8,
  mesDocumentacoes: 3,
  mesVendas: 2,
  mesVgv: 0,
};

const NIVEIS = [
  { nome: "Corretor", xp: 0 },
  { nome: "Negociador", xp: 600 },
  { nome: "Closer", xp: 1800 },
  { nome: "Investidor", xp: 3600 },
  { nome: "Tycoon", xp: 6000 },
  { nome: "Magnata", xp: 9000 },
  { nome: "Lenda", xp: 14000 },
];

export const chave = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const xpDoDia = (d: Dia) => (Object.keys(XP) as Metrica[]).reduce((s, k) => s + d[k] * XP[k], 0);
export const ehDiaUtil = (d: Date) => d.getDay() !== 0; // segunda a sábado
/** Dias úteis (segunda a sábado) do mês da data. */
export function diasUteisDoMes(base = new Date()) {
  let n = 0;
  const fim = new Date(base.getFullYear(), base.getMonth() + 1, 0);
  for (let d = new Date(base.getFullYear(), base.getMonth(), 1); d <= fim; d.setDate(d.getDate() + 1)) if (ehDiaUtil(d)) n++;
  return Math.max(1, n);
}
/** Meta do mês quebrada por dia: "0,3 por dia (1 a cada 4 dias)" ou "2,1 por dia". */
export function metaPorDia(alvoMes: number, dias = diasUteisDoMes()) {
  if (!alvoMes) return "sem meta";
  const n = alvoMes / dias;
  const num = n.toFixed(n < 1 ? 2 : n < 10 ? 1 : 0).replace(".", ",");
  return n < 1 ? `${num} por dia (1 a cada ${Math.round(1 / n)} dias)` : `${num} por dia`;
}
export const interessado = (r?: string | null) => {
  const n = String(r || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  return n.includes("interessado") && !n.includes("nao") && !n.includes("sem interesse");
};

/** As metas são definidas por MÊS. Ligações, leads e interações aparecem por dia (mês ÷ dias úteis);
 *  negociações, visitas, documentos e vendas aparecem no mês. Metas antigas (só do dia) viram do mês. */
export function normalizarMetas(m: Partial<Metas> | null | undefined, base = new Date()): Metas {
  const o: any = m || {};
  const r = { ...METAS_PADRAO, ...o } as Metas;
  const dias = diasUteisDoMes(base);
  const pares: [MetaNumerica, MetaNumerica][] = [
    ["mesLigacoes", "diaLigacoes"],
    ["mesInteressados", "diaInteressados"],
    ["mesInteracoes", "diaInteracoes"],
  ];
  for (const [mes, dia] of pares) {
    if (o[mes] == null && o[dia] != null) r[mes] = Math.round(Number(o[dia]) * dias);
    r[dia] = r[mes] ? Math.max(1, Math.ceil(Number(r[mes]) / dias)) : 0;
  }
  if (o.mesNegociacoes == null && o.diaNegociacoes != null) r.mesNegociacoes = Math.round(Number(o.diaNegociacoes) * dias);
  r.diaNegociacoes = r.mesNegociacoes ? Math.max(1, Math.ceil(r.mesNegociacoes / dias)) : 0;
  return r;
}

export function lerMetasLocal(): Metas {
  try {
    const m = JSON.parse(localStorage.getItem("inmovya_arena_metas") || "null");
    const dia = Number(localStorage.getItem("meta_ligacoes_diarias")) || METAS_PADRAO.diaLigacoes;
    return normalizarMetas({ diaLigacoes: dia, ...(m || {}) });
  } catch {
    return METAS_PADRAO;
  }
}

// ---------- animações leves ----------
const CSS_ARENA = `
@keyframes arena-sobe { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes arena-xp { 0% { opacity: 0; transform: translate(-50%, 0); } 15% { opacity: 1; } 100% { opacity: 0; transform: translate(-50%, -48px); } }
.arena-sobe { animation: arena-sobe .4s ease-out both; }
.arena-barra { transition: width .9s ease-out; }
.arena-xp { position: fixed; z-index: 60; pointer-events: none; font-weight: 800; font-size: 1rem; color: hsl(var(--primary)); animation: arena-xp 1s ease-out forwards; }
.arena-card { transition: box-shadow .2s ease, border-color .2s ease; }
.arena-card:hover { box-shadow: var(--shadow-card); border-color: hsl(var(--primary) / .35); }
.arena-card { transition: box-shadow .2s ease, border-color .2s ease, transform .2s ease; }
.arena-card:hover { transform: translateY(-2px); }
@keyframes arena-brilho { 0% { transform: translateX(-120%); } 60%, 100% { transform: translateX(220%); } }
.arena-xp-barra { position: relative; overflow: hidden; }
.arena-xp-barra::after { content: ""; position: absolute; inset: 0; width: 40%; background: linear-gradient(90deg, transparent, rgba(255,255,255,.55), transparent); animation: arena-brilho 2.8s ease-in-out infinite; }
@keyframes arena-pulso { 0%,100% { box-shadow: 0 0 0 0 rgba(245,161,66,.55), 0 10px 30px -8px rgba(245,161,66,.6); } 50% { box-shadow: 0 0 0 8px rgba(245,161,66,0), 0 10px 30px -8px rgba(245,161,66,.6); } }
.arena-selo-brilha { animation: arena-pulso 2.4s ease-in-out infinite; }
.arena-xp-num { background: linear-gradient(135deg, #ffd38a, #f5a142 55%, #ff7b54); -webkit-background-clip: text; background-clip: text; color: transparent; }
@media (prefers-reduced-motion: reduce) { .arena-sobe, .arena-xp, .arena-selo-brilha, .arena-xp-barra::after { animation: none !important; } .arena-barra { transition: none !important; } }
`;

/** Número que sobe contando até o valor. */
function Contador({ valor }: { valor: number }) {
  const [mostra, setMostra] = useState(0);
  const atual = useRef(0);
  useEffect(() => {
    const de = atual.current;
    const ate = valor;
    if (de === ate) return;
    const inicio = performance.now();
    const dur = Math.min(900, 300 + Math.abs(ate - de) * 3);
    let raf = 0;
    const passo = (t: number) => {
      const p = Math.min(1, (t - inicio) / dur);
      const v = Math.round(de + (ate - de) * (1 - Math.pow(1 - p, 3)));
      atual.current = v;
      setMostra(v);
      if (p < 1) raf = requestAnimationFrame(passo);
    };
    raf = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(raf);
  }, [valor]);
  return <>{mostra.toLocaleString("pt-BR")}</>;
}

/** Barra que enche de 0 até a %. */
function Barra({ pct, className }: { pct: number; className: string }) {
  const [w, setW] = useState(0);
  useEffect(() => {
    const t = window.setTimeout(() => setW(pct), 60);
    return () => window.clearTimeout(t);
  }, [pct]);
  return <div className={`arena-barra h-full rounded-full ${className}`} style={{ width: `${w}%` }} />;
}

/** Selo do nível (nas cores do Inmovya). */
function SeloNivel({ nivel, tamanho = 64 }: { nivel: number; tamanho?: number }) {
  return (
    <div
      className="rounded-2xl bg-gradient-primary text-primary-foreground flex flex-col items-center justify-center shadow-lg ring-2 ring-white/20 shrink-0"
      style={{ width: tamanho, height: tamanho }}
    >
      <span className="text-[9px] font-bold uppercase tracking-widest opacity-80">nível</span>
      <span className="font-black leading-none" style={{ fontSize: tamanho * 0.42 }}>
        {nivel + 1}
      </span>
    </div>
  );
}

export function ArenaModule({ onIr }: { onIr?: (modulo: string, params?: any) => void } = {}) {
  const { toast } = useToast();
  const [dias, setDias] = useState<Record<string, Dia>>({});
  const [linhas, setLinhas] = useState<Record<string, any>>({});
  const [metas, setMetas] = useState<Metas>(lerMetasLocal);
  const [editando, setEditando] = useState<Metas | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [festa, setFesta] = useState<{ titulo: string; tipo: string; icone: string } | null>(null);
  const [pops, setPops] = useState<{ id: number; x: number; y: number; txt: string }[]>([]);
  const [pulsando, setPulsando] = useState<string | null>(null);
  useEffect(() => {
  }, [festa]);

  const hoje = new Date();
  const kHoje = chave(hoje);
  const inicioMes = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const inicioHist = new Date(hoje.getFullYear(), hoje.getMonth() - 2, 1); // 3 meses: sequência e recordes

  const carregar = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;
    const m: Record<string, Dia> = {};
    const pegar = (k: string) => (m[k] = m[k] || vazio());
    // ligações (Oferta Ativa)
    for (let de = 0; ; de += 1000) {
      const { data, error } = await supabase
        .from("ligacoes")
        .select("data_ligacao, resultado")
        .eq("user_id", user.id)
        .gte("data_ligacao", inicioHist.toISOString())
        .range(de, de + 999);
      if (error) break;
      (data || []).forEach((l: any) => {
        const d = pegar(chave(new Date(l.data_ligacao)));
        d.ligacoes++;
        if (interessado(l.resultado)) d.interessados++;
      });
      if (!data || data.length < 1000) break;
    }
    // registros do dia
    const reg: Record<string, any> = {};
    const { data: rows } = await supabase.from("powerbi_funnel_metrics").select("*").eq("user_id", user.id);
    (rows || []).forEach((r: any) => {
      const p = String(r.period || "");
      if (!p.startsWith("dia:")) return;
      const k = p.slice(4);
      reg[k] = r;
      const d = pegar(k);
      d.interacoes += Number(r.interacao_ajuste) || 0;
      d.negociacoes += Number(r.negociacao) || 0;
      d.visitas += Number(r.visitas) || 0;
      d.documentacoes += Number(r.documentacao) || 0;
      d.vendas += Number(r.venda) || 0;
    });
    // metas guardadas no banco (vale em qualquer computador); se não houver, fica a deste navegador
    const { data: g } = await supabase.from("arena_metas" as any).select("metas").eq("user_id", user.id).maybeSingle();
    if ((g as any)?.metas) setMetas(normalizarMetas((g as any).metas));
    setDias(m);
    setLinhas(reg);
    setCarregando(false);
  }, []);

  useEffect(() => {
    carregar();
    const t = window.setInterval(carregar, 60_000);
    return () => window.clearInterval(t);
  }, [carregar]);

  const dHoje = dias[kHoje] || vazio();

  // ---- mês / temporada ----
  const mes = useMemo(() => {
    const t = vazio();
    Object.entries(dias).forEach(([k, d]) => {
      if (k >= chave(inicioMes) && k <= kHoje) (Object.keys(t) as Metrica[]).forEach((c) => (t[c] += d[c]));
    });
    return t;
  }, [dias, kHoje]);
  const xpMes = xpDoDia(mes);
  const nivelIdx = NIVEIS.reduce((acc, n, i) => (xpMes >= n.xp ? i : acc), 0);
  const nivel = NIVEIS[nivelIdx];
  const prox = NIVEIS[nivelIdx + 1];
  // subiu de nível? (guarda o último nível visto do mês neste navegador)
  useEffect(() => {
    if (carregando) return;
    const k = `inmovya_arena_nivel_${kHoje.slice(0, 7)}`;
    let visto: number | null = null;
    try {
      const v = localStorage.getItem(k);
      visto = v === null ? null : Number(v);
      localStorage.setItem(k, String(nivelIdx));
    } catch {
      /* ignora */
    }
    if (visto !== null && nivelIdx > visto) setFesta({ titulo: NIVEIS[nivelIdx].nome, tipo: "Subiu de nível!", icone: "🛡️" });
  }, [carregando, nivelIdx]);
  const pctNivel = prox ? Math.min(100, ((xpMes - nivel.xp) / (prox.xp - nivel.xp)) * 100) : 100;

  // dias úteis que faltam no mês (contando hoje)
  const diasRestantes = useMemo(() => {
    let n = 0;
    const fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0);
    for (let d = new Date(hoje); d <= fim; d.setDate(d.getDate() + 1)) if (ehDiaUtil(d)) n++;
    return Math.max(1, n);
  }, [kHoje]);
  const diasUteisPassados = useMemo(() => {
    let n = 0;
    for (let d = new Date(inicioMes); chave(d) < kHoje; d.setDate(d.getDate() + 1)) if (ehDiaUtil(d)) n++;
    return n;
  }, [kHoje]);

  // ---- missões de hoje ----
  const missoes = [
    { id: "lig", m: "ligacoes" as Metrica, alvo: metas.diaLigacoes, titulo: "Bater a meta de ligações", dica: "Oferta Ativa — rodadas 11:30 e 16:00" },
    { id: "int", m: "interessados" as Metrica, alvo: metas.diaInteressados, titulo: "Gerar leads", dica: "Ligações classificadas como Cliente Interessado" },
    { id: "itr", m: "interacoes" as Metrica, alvo: metas.diaInteracoes, titulo: "Gerar interações", dica: "Leads que responderam/conversaram" },
  ];
  const missoesFeitas = missoes.filter((x) => dHoje[x.m] >= x.alvo).length;

  // ---- sequência: dias úteis seguidos batendo a meta de ligações (hoje conta se já bateu) ----
  const sequencia = useMemo(() => {
    let n = 0;
    const d = new Date(hoje);
    if ((dias[chave(d)]?.ligacoes || 0) < metas.diaLigacoes) d.setDate(d.getDate() - 1);
    for (let i = 0; i < 90; i++) {
      if (ehDiaUtil(d)) {
        if ((dias[chave(d)]?.ligacoes || 0) >= metas.diaLigacoes) n++;
        else break;
      }
      d.setDate(d.getDate() - 1);
    }
    return n;
  }, [dias, metas.diaLigacoes, kHoje]);

  // ---- recordes ----
  const recordeLig = Math.max(0, ...Object.entries(dias).filter(([k]) => k !== kHoje).map(([, d]) => d.ligacoes));
  const recordeXp = Math.max(0, ...Object.entries(dias).filter(([k]) => k !== kHoje).map(([, d]) => xpDoDia(d)));

  // ---- semana (seg→sáb) ----
  const semana = useMemo(() => {
    const seg = new Date(hoje);
    seg.setDate(seg.getDate() - ((seg.getDay() + 6) % 7));
    return Array.from({ length: 6 }, (_, i) => {
      const d = new Date(seg);
      d.setDate(seg.getDate() + i);
      const k = chave(d);
      return { k, rot: d.toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", ""), xp: xpDoDia(dias[k] || vazio()), futuro: k > kHoje, bateu: (dias[k]?.ligacoes || 0) >= metas.diaLigacoes };
    });
  }, [dias, kHoje, metas.diaLigacoes]);
  const maxSemana = Math.max(1, ...semana.map((s) => s.xp));

  // ---- conquistas ----
  const todos = Object.values(dias);
  const conquistas = [
    { id: "c1", nome: "Primeiro sangue", desc: "Primeira venda do mês", ok: mes.vendas >= 1, icone: "🏆" },
    { id: "c2", nome: "Maratonista", desc: "300 ligações num dia", ok: todos.some((d) => d.ligacoes >= 300), icone: "🏃" },
    { id: "c3", nome: "Muralha", desc: "5 dias seguidos batendo a meta de ligações", ok: sequencia >= 5, icone: "🛡️" },
    { id: "c4", nome: "Faro de ouro", desc: "10 leads num dia", ok: todos.some((d) => d.interessados >= 10), icone: "🎯" },
    { id: "c5", nome: "Pé na rua", desc: "2 visitas no mesmo dia", ok: todos.some((d) => d.visitas >= 2), icone: "🚶" },
    { id: "c6", nome: "Mesa cheia", desc: "Bater a meta de negociações do mês", ok: metas.mesNegociacoes > 0 && mes.negociacoes >= metas.mesNegociacoes, icone: "🤝" },
    { id: "c7", nome: "Missão cumprida", desc: "As 3 missões de hoje", ok: missoesFeitas === missoes.length, icone: "⚔️" },
    { id: "c8", nome: "Quebra-recorde", desc: "Superar seu recorde de ligações", ok: recordeLig > 0 && dHoje.ligacoes > recordeLig, icone: "🔥" },
    { id: "c9", nome: "Magnata", desc: "Chegar ao nível Magnata no mês", ok: xpMes >= 9000, icone: "💎" },
  ];

  // comemora quando uma missão do dia ou uma conquista nova acaba de ser cumprida (cada uma uma vez só)
  useEffect(() => {
    if (carregando) return;
    const ler = (k: string): string[] => {
      try {
        return JSON.parse(localStorage.getItem(k) || "null");
      } catch {
        return null as any;
      }
    };
    const kMis = `inmovya_arena_missoes_${kHoje}`;
    const kCon = "inmovya_arena_conquistas";
    const misFeitas = missoes.filter((x) => dHoje[x.m] >= x.alvo).map((x) => x.id);
    const conFeitas = conquistas.filter((c) => c.ok).map((c) => `${c.id}:${c.id === "c1" || c.id === "c6" || c.id === "c9" ? kHoje.slice(0, 7) : c.id === "c7" || c.id === "c8" ? kHoje : ""}`);
    const misVistas = ler(kMis);
    const conVistas = ler(kCon);
    // 1ª vez que abre (sem histórico): só guarda, sem festa pelo que já existia
    const novasMis = misVistas ? misFeitas.filter((f) => !misVistas.includes(f)) : [];
    const novasCon = conVistas ? conFeitas.filter((f) => !conVistas.includes(f)) : [];
    const con = novasCon[0] ? conquistas.find((c) => novasCon[0].startsWith(c.id + ":")) : null;
    const mis = !con && novasMis[0] ? missoes.find((x) => x.id === novasMis[0]) : null;
    if (con) setFesta({ titulo: con.nome, tipo: "Conquista desbloqueada", icone: con.icone });
    else if (mis) setFesta({ titulo: mis.titulo, tipo: "Missão cumprida", icone: "⚔️" });
    try {
      localStorage.setItem(kMis, JSON.stringify(misFeitas));
      localStorage.setItem(kCon, JSON.stringify([...new Set([...(conVistas || []), ...conFeitas])]));
    } catch {
      /* ignora */
    }
  }, [carregando, dias, metas]);

  // +1 rápido (interação, negociação, visita, documentação, venda) → mesma linha do dia usada em Relatórios
  const somarUm = async (m: Metrica, ev?: EventoMouse) => {
    const col = COLUNA[m];
    if (!col) return;
    // "+XP" subindo de onde clicou
    if (ev) {
      const id = Date.now() + Math.random();
      setPops((p) => [...p, { id, x: ev.clientX, y: ev.clientY - 10, txt: `+${XP[m]} XP` }]);
      window.setTimeout(() => setPops((p) => p.filter((q) => q.id !== id)), 1400);
    }
    setPulsando(m);
    window.setTimeout(() => setPulsando(null), 600);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;
    const r = linhas[kHoje] || {};
    const novo = {
      user_id: user.id,
      period: `dia:${kHoje}`,
      ligacoes: Number(r.ligacoes) || 0,
      interacao_ajuste: Number(r.interacao_ajuste) || 0,
      negociacao: Number(r.negociacao) || 0,
      visitas: Number(r.visitas) || 0,
      documentacao: Number(r.documentacao) || 0,
      venda: Number(r.venda) || 0,
      updated_at: new Date().toISOString(),
    } as any;
    novo[col] = (Number(r[col]) || 0) + 1;
    const { error } = await supabase.from("powerbi_funnel_metrics").upsert(novo, { onConflict: "user_id, period" });
    if (error) return toast({ title: "Não consegui registrar", description: error.message, variant: "destructive" });
    if (!ev) toast({ title: `+${XP[m]} XP`, description: `${NOMES[m]} registrada hoje.` });
    carregar();
  };


  const metasMes = [
    { m: "negociacoes" as Metrica, alvo: metas.mesNegociacoes },
    { m: "visitas" as Metrica, alvo: metas.mesVisitas },
    { m: "documentacoes" as Metrica, alvo: metas.mesDocumentacoes },
    { m: "vendas" as Metrica, alvo: metas.mesVendas },
  ];

  const frase =
    missoesFeitas === missoes.length
      ? "Dia vencido. Tudo o que vier agora é bônus de XP."
      : dHoje.ligacoes === 0
        ? "A batalha começa na primeira ligação. Bora!"
        : `Faltam ${Math.max(0, metas.diaLigacoes - dHoje.ligacoes)} ligações para fechar a missão principal.`;

  const mesNome = hoje.toLocaleDateString("pt-BR", { month: "long" });

  // ---- extras da tela Hoje: quem respondeu, esteira de hoje e agenda ----
  const { leads } = useLeads();
  const responderam = useMemo(
    () =>
      (leads as any[])
        .filter((l) => /^respondeu$/i.test(String(l.status || "").trim()))
        .sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")))
        .slice(0, 5),
    [leads]
  );
  const naEsteiraHoje = useMemo(
    () => {
      // mesma regra da tela Esteiras: vence até o fim de hoje (ou ainda não tem data)
      const fim = new Date();
      fim.setHours(23, 59, 59, 999);
      return (leads as any[]).filter((l) => l.esteira_id && (!l.esteira_proximo || new Date(l.esteira_proximo).getTime() <= fim.getTime())).length;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [leads]
  );
  const [agenda, setAgenda] = useState<any[]>([]);
  useEffect(() => {
    let vivo = true;
    const ler = async () => {
      const fimHoje = new Date();
      fimHoje.setHours(23, 59, 59, 999);
      const { data } = await supabase
        .from("tasks")
        .select("id, title, due_date, status")
        .neq("status", "completed")
        .lte("due_date", fimHoje.toISOString())
        .order("due_date", { ascending: true })
        .limit(6);
      if (vivo) setAgenda(data || []);
    };
    ler();
    const t = window.setInterval(ler, 60_000);
    return () => {
      vivo = false;
      window.clearInterval(t);
    };
  }, []);
  // "Feito": conclui a tarefa e ela sai da lista de hoje (dá para desfazer pelo aviso)
  const concluirTarefa = async (t: any) => {
    setAgenda((l) => l.filter((x) => x.id !== t.id));
    const { error } = await supabase.from("tasks").update({ status: "completed" }).eq("id", t.id);
    if (error) {
      setAgenda((l) => [...l, t].sort((a, b) => String(a.due_date).localeCompare(String(b.due_date))));
      return toastSonner.error("Não consegui concluir: " + error.message);
    }
    window.dispatchEvent(new CustomEvent("inmovya:dados-mudaram"));
    toastSonner.success(`Feito: ${t.title}`, {
      action: { label: "Desfazer", onClick: async () => { await supabase.from("tasks").update({ status: "pending" }).eq("id", t.id); setAgenda((l) => [...l, t].sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))); } },
    });
  };
  const inicioDoDia = new Date();
  inicioDoDia.setHours(0, 0, 0, 0);

  const h = hoje.getHours();
  const saudacao = h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
  const dataLonga = hoje.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  const kpi = [
    { ...missoes[0], nome: "Ligações", Icone: Phone, rgb: "56,152,224" },
    { ...missoes[1], nome: "Leads", Icone: Target, rgb: "245,161,66" },
    { ...missoes[2], nome: "Interações", Icone: MessageCircle, rgb: "34,184,160" },
  ];

  return (
    <div className="space-y-4 max-w-6xl">
      <style>{CSS_ARENA}</style>

      {/* cabeçalho: saudação + selo discreto de nível/XP/sequência */}
      <header className="arena-sobe flex flex-wrap items-end justify-between gap-3 px-1">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.16em] text-muted-foreground">{dataLonga}</p>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight mt-1">{saudacao}</h1>
          <p className="text-sm text-muted-foreground mt-1">{frase}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" className="rounded-full" onClick={() => setEditando(metas)} title="Definir metas" aria-label="Definir metas">
            <Settings2 className="w-4 h-4" />
          </Button>
        </div>
      </header>

      {/* gamificação: nível, XP e sequência em destaque */}
      <section
        className="arena-sobe relative overflow-hidden rounded-3xl p-5 sm:p-6 text-white"
        style={{
          animationDelay: "20ms",
          background:
            "radial-gradient(40rem 22rem at 0% 0%, rgba(10,90,143,.95), transparent 60%), radial-gradient(30rem 20rem at 100% 100%, rgba(245,161,66,.38), transparent 60%), linear-gradient(135deg, #013459, #011f36)",
          boxShadow: "inset 0 1px 0 rgba(255,255,255,.12), 0 18px 40px -20px rgba(1,52,89,.8)",
        }}
      >
        <div className="flex flex-wrap items-center gap-5">
          <div
            className="arena-selo-brilha shrink-0 rounded-2xl flex flex-col items-center justify-center text-[#2a1503]"
            style={{ width: 84, height: 84, background: "linear-gradient(145deg, #ffd38a, #f5a142 60%, #e9792c)" }}
          >
            <span className="text-[10px] font-extrabold uppercase tracking-widest opacity-80">nível</span>
            <span className="text-4xl font-black leading-none">{nivelIdx + 1}</span>
          </div>
          <div className="min-w-[220px] flex-1">
            <div className="text-[11px] font-bold uppercase tracking-[.2em] text-sky-200/90">Temporada de {mesNome}</div>
            <div className="text-2xl sm:text-3xl font-black leading-tight">{nivel.nome}</div>
            <div className="mt-3 h-3 rounded-full bg-white/15 overflow-hidden">
              <div className="arena-xp-barra h-full">
                <Barra pct={pctNivel} className="bg-gradient-to-r from-[#ffd38a] via-[#f5a142] to-[#ff7b54] shadow-[0_0_14px_rgba(245,161,66,.8)]" />
              </div>
            </div>
            <div className="mt-1.5 flex justify-between text-xs font-semibold text-white/75">
              <span>{nivel.nome}</span>
              <span>{prox ? `faltam ${(prox.xp - xpMes).toLocaleString("pt-BR")} XP para ${prox.nome}` : "nível máximo!"}</span>
            </div>
          </div>
          <div className="text-right">
            <div className="arena-xp-num text-5xl sm:text-6xl font-black tabular-nums leading-none">
              <Contador valor={xpMes} />
            </div>
            <div className="text-[11px] font-bold uppercase tracking-[.2em] text-white/70 mt-1">XP no mês</div>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-white/15 px-3 py-1.5 text-sm font-bold">
            <Zap className="w-4 h-4 text-amber-300" /> +<Contador valor={xpDoDia(dHoje)} /> XP hoje
          </span>
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-bold ${sequencia ? "bg-orange-500/20 border-orange-300/40 text-orange-100" : "bg-white/10 border-white/15"}`}>
            <Flame className={`w-4 h-4 ${sequencia ? "text-orange-300" : "text-white/60"}`} /> {sequencia} {sequencia === 1 ? "dia" : "dias"} seguidos
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-white/15 px-3 py-1.5 text-sm font-bold">
            <Swords className="w-4 h-4 text-sky-300" /> Missões {missoesFeitas}/{missoes.length}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-white/15 px-3 py-1.5 text-sm font-bold" title={conquistas.filter((c) => c.ok).map((c) => c.nome).join(", ") || "nenhuma ainda"}>
            <Trophy className="w-4 h-4 text-amber-300" /> {conquistas.filter((c) => c.ok).length}/{conquistas.length} conquistas
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-white/15 px-3 py-1.5 text-sm font-bold">
            Recorde {Math.max(recordeLig, dHoje.ligacoes)} ligações
          </span>
        </div>
      </section>

      {/* trilha de níveis: onde estou e o que vem depois */}
      <section aria-label="Níveis" className="arena-sobe rounded-2xl border bg-card p-4 sm:p-5" style={{ animationDelay: "40ms" }}>
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
          <h2 className="text-sm font-bold">Trilha de níveis · {mesNome}</h2>
          <span className="text-xs text-muted-foreground">O XP zera todo mês (nova temporada)</span>
        </div>
        <ol className="grid gap-2 sm:grid-cols-7">
          {NIVEIS.map((n, i) => {
            const feito = i < nivelIdx;
            const atual = i === nivelIdx;
            const falta = Math.max(0, n.xp - xpMes);
            return (
              <li
                key={n.nome}
                aria-current={atual ? "step" : undefined}
                className={`relative flex sm:flex-col items-center sm:items-stretch gap-3 sm:gap-1 rounded-xl border p-3 sm:text-center ${
                  atual ? "border-amber-400 bg-amber-400/10 ring-2 ring-amber-400/40" : feito ? "bg-primary/5 border-primary/20" : "opacity-70"
                }`}
              >
                <span
                  className={`mx-0 sm:mx-auto flex items-center justify-center w-9 h-9 rounded-xl font-black shrink-0 ${
                    atual ? "text-[#2a1503]" : feito ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                  }`}
                  style={atual ? { background: "linear-gradient(145deg, #ffd38a, #f5a142 60%, #e9792c)" } : undefined}
                >
                  {feito ? "✓" : i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold text-sm leading-tight">{n.nome}</span>
                  <span className="block text-[11px] text-muted-foreground tabular-nums">{n.xp.toLocaleString("pt-BR")} XP</span>
                  <span className={`block text-[11px] font-semibold mt-0.5 ${atual ? "text-amber-600 dark:text-amber-300" : feito ? "text-primary" : "text-muted-foreground"}`}>
                    {atual ? "você está aqui" : feito ? "conquistado" : `faltam ${falta.toLocaleString("pt-BR")} XP`}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
        <details className="group mt-3">
          <summary className="cursor-pointer list-none text-xs font-semibold text-muted-foreground hover:text-foreground select-none">Como ganhar XP ▾</summary>
          <ul className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-xs">
            {(
              [
                ["Ligação", XP.ligacoes],
                ["Interessado", XP.interessados],
                ["Interação", XP.interacoes],
                ["Negociação", XP.negociacoes],
                ["Visita", XP.visitas],
                ["Documentação", XP.documentacoes],
                ["Venda", XP.vendas],
              ] as [string, number][]
            ).map(([rot, v]) => (
              <li key={rot} className="flex justify-between rounded-lg bg-muted/50 px-2.5 py-1.5">
                <span>{rot}</span>
                <span className="font-bold tabular-nums">+{v} XP</span>
              </li>
            ))}
          </ul>
        </details>
      </section>

      {/* meta do dia */}
      <section aria-label="Meta do dia" className="grid gap-3 sm:grid-cols-3">
        {kpi.map((x, i) => {
          const v = dHoje[x.m];
          const pct = Math.min(100, (v / Math.max(1, x.alvo)) * 100);
          const ok = v >= x.alvo;
          return (
            <div
              key={x.id}
              className="arena-sobe arena-card relative overflow-hidden rounded-2xl border bg-card p-4 sm:p-5"
              style={{ animationDelay: `${60 + i * 40}ms`, backgroundImage: `radial-gradient(18rem 9rem at 100% 0%, rgba(${x.rgb},.16), transparent 70%)` }}
            >
              <div className="absolute inset-x-0 top-0 h-1" style={{ background: `linear-gradient(90deg, rgba(${x.rgb},1), rgba(${x.rgb},.25))` }} />
              <div className="flex h-8 items-center justify-between">
                <span className="flex items-center gap-2 text-sm font-bold">
                  <span className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: `rgba(${x.rgb},.16)`, color: `rgb(${x.rgb})` }}>
                    <x.Icone className="w-4 h-4" />
                  </span>
                  {x.nome}
                </span>
                {COLUNA[x.m] ? (
                  <Button size="sm" variant="ghost" className="h-7 px-2" onClick={(e) => somarUm(x.m, e)} title={`Registrar +1 ${NOMES[x.m]}`} aria-label={`Registrar +1 ${NOMES[x.m]}`}>
                    <Plus className="w-4 h-4" />
                  </Button>
                ) : ok ? (
                  <span className="text-xs font-bold text-success">meta batida</span>
                ) : null}
              </div>
              <div className="mt-1 text-4xl font-light tracking-tight tabular-nums">
                <Contador valor={v} />
                <span className="text-lg text-muted-foreground">/{x.alvo}</span>
              </div>
              <div className="h-2 mt-3 rounded-full bg-muted overflow-hidden">
                <div className="h-full rounded-full arena-barra" style={{ width: `${pct}%`, background: `linear-gradient(90deg, rgba(${x.rgb},.7), rgb(${x.rgb}))`, boxShadow: `0 0 10px rgba(${x.rgb},.6)` }} />
              </div>
              <div className="text-xs text-muted-foreground mt-2">{x.dica}</div>
            </div>
          );
        })}
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* atividades do mês: registrar +1 e ver o ritmo */}
        <section className="arena-sobe rounded-2xl border bg-card p-4 sm:p-5 lg:col-span-2" style={{ animationDelay: "160ms" }}>
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
            <h2 className="font-bold flex items-center gap-2">
              <Target className="w-4 h-4 text-primary" /> Metas de {mesNome}
            </h2>
            <span className="text-xs text-muted-foreground">{diasRestantes} dias úteis restantes · toque em + para registrar</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {metasMes.map(({ m, alvo }) => {
              const vgvMesAtual = m === "vendas" ? vgvDoMes(vgvPorDiaDe(metas), kHoje.slice(0, 7)) : 0;
              const vm = m === "vendas" ? vendasNaMeta(mes[m], vgvMesAtual, metas) : null;
              const porVgv = vm && vm.prop !== null ? vm.valor : null;
              const v = porVgv !== null ? porVgv : mes[m];
              const pct = Math.min(100, (v / Math.max(1, alvo)) * 100);
              const falta = Math.max(0, alvo - v);
              const projecaoBruta = diasUteisPassados > 0 ? (v / diasUteisPassados) * (diasUteisPassados + diasRestantes) : v;
              const projecao = porVgv !== null ? Math.round(projecaoBruta * 10) / 10 : Math.round(projecaoBruta);
              const noRitmo = projecao >= alvo || v >= alvo;
              return (
                <div key={m} className={`arena-card rounded-xl border p-3 bg-card ${pulsando === m ? "ring-2 ring-primary/40" : ""}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm">{NOMES[m]}</span>
                    <div className="flex items-center gap-2">
                      <span className="tabular-nums">
                        <b className="text-lg">{porVgv !== null ? v.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) : <Contador valor={v} />}</b>
                        <span className="text-muted-foreground">/{alvo}</span>
                      </span>
                      <Button size="sm" variant="outline" className="h-8 w-8 p-0" onClick={(e) => somarUm(m, e)} title={`Registrar +1 ${SINGULAR[m]}`} aria-label={`Registrar +1 ${SINGULAR[m]}`}>
                        <Plus className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                  <div className="h-1.5 mt-2 rounded-full bg-muted overflow-hidden">
                    <Barra pct={pct} className={v >= alvo ? "bg-success" : noRitmo ? "bg-primary" : "bg-warning"} />
                  </div>
                  <div className={`text-xs mt-1.5 ${v >= alvo ? "text-success font-semibold" : noRitmo ? "text-muted-foreground" : "text-warning font-semibold"}`}>
                    {v >= alvo
                      ? "Meta batida!"
                      : noRitmo
                        ? `No ritmo · projeção ${projecao} · hoje ${dHoje[m]}`
                        : `Fora do ritmo (projeção ${projecao}) · precisa de ${(falta / diasRestantes).toFixed(1).replace(".", ",")}/dia`}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* esteira de hoje + quem respondeu */}
        <div className="space-y-4">
          <section className="arena-sobe rounded-2xl border bg-card p-4 sm:p-5" style={{ animationDelay: "200ms" }}>
            <h2 className="font-bold">Esteira de hoje</h2>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-4xl font-light tabular-nums">{naEsteiraHoje}</span>
              <span className="text-sm text-muted-foreground">{naEsteiraHoje === 1 ? "lead para receber hoje" : "leads para receber hoje"}</span>
            </div>
            <Button className="w-full mt-3 bg-success text-success-foreground hover:bg-success/90" onClick={() => onIr?.("esteiras")}>
              Abrir Esteiras
            </Button>
          </section>
          <section className="arena-sobe rounded-2xl border bg-card p-4 sm:p-5" style={{ animationDelay: "240ms" }}>
            <div className="flex items-center justify-between">
              <h2 className="font-bold">Responderam</h2>
              <span className="text-xs text-muted-foreground">{responderam.length ? "responder primeiro" : ""}</span>
            </div>
            {responderam.length ? (
              <ul className="mt-2 space-y-1">
                {responderam.map((l: any) => (
                  <li key={l.id}>
                    <button type="button" className="w-full flex items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-muted" onClick={() => onIr?.("leads", { id: l.id })}>
                      <span className="w-8 h-8 shrink-0 rounded-full bg-primary/15 text-primary flex items-center justify-center text-sm font-bold">{String(l.nome || "?").trim().charAt(0).toUpperCase()}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold truncate">{l.nome}</span>
                        <span className="block text-xs text-muted-foreground truncate">{(l.observacoes || l.origem || "").toString().split("\n")[0]}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground mt-2">Ninguém esperando resposta agora.</p>
            )}
          </section>
        </div>
      </div>

      {/* agenda: atrasados e de hoje */}
      <section className="arena-sobe rounded-2xl border bg-card p-4 sm:p-5" style={{ animationDelay: "280ms" }}>
        <div className="flex items-center justify-between mb-2">
          <h2 className="font-bold">Agenda</h2>
          <Button variant="ghost" size="sm" onClick={() => onIr?.("agenda")}>
            Abrir agenda
          </Button>
        </div>
        {agenda.length ? (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {agenda.map((t: any) => {
              const d = new Date(t.due_date);
              const atrasado = d < inicioDoDia;
              return (
                <li key={t.id} className="flex items-stretch rounded-xl border hover:bg-muted/60 transition">
                  <button type="button" className="flex-1 min-w-0 text-left px-3 py-2" onClick={() => onIr?.("agenda", { id: t.id })}>
                    <span className={`block text-xs font-semibold ${atrasado ? "text-destructive" : "text-muted-foreground"}`}>
                      {atrasado ? `Atrasado · ${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}` : `Hoje · ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`}
                    </span>
                    <span className="block text-sm font-medium truncate">{t.title}</span>
                  </button>
                  <button type="button" title="Marcar como feito" aria-label="Marcar como feito" onClick={() => concluirTarefa(t)}
                    className="shrink-0 m-1.5 flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300">
                    <Check className="w-3.5 h-3.5" /> Feito
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nada pendente para hoje.</p>
        )}
      </section>

      {pops.map((p) => (
        <span key={p.id} className="arena-xp" style={{ left: p.x, top: p.y }}>
          {p.txt}
        </span>
      ))}

      {/* comemoração (leve) */}
      {festa && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 animate-in fade-in" onClick={() => setFesta(null)}>
          <div className="rounded-2xl bg-card border p-7 text-center shadow-2xl animate-in zoom-in-95 max-w-sm mx-4 w-full">
            <div className="text-5xl mb-2">{festa.icone}</div>
            <div className="text-xs uppercase tracking-widest text-primary font-semibold">{festa.tipo}</div>
            <div className="text-2xl font-black mt-1">{festa.titulo}</div>
            <div className="text-sm text-muted-foreground mt-2">É assim que se fecha negócio. Continue!</div>
            <Button className="mt-5 px-8" onClick={() => setFesta(null)}>
              Bora!
            </Button>
          </div>
        </div>
      )}

      <DefinirMetasDialog open={!!editando} onOpenChange={(v) => !v && setEditando(null)} onSalvo={setMetas} />
    </div>
  );
}
