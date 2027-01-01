// Apresentação de imóvel: cola o link do anúncio (QuintoAndar ou outro portal), o Inmovya lê os dados,
// você ajusta e escolhe as fotos, e sai um PDF personalizado para o cliente (sem link do anúncio e sem rua).
import { editarAgendado, type EnvioAgendado } from "@/lib/agendamentos";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useLeads } from "@/context/LeadsContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { Check, Eye, FileDown, SendHorizonal, Link2, Loader2, Maximize2, Minimize2, RotateCcw, Search, Star, Trash2, X, Plus, ImagePlus, Newspaper, RefreshCw, CalendarClock, BookOpen } from "lucide-react";
import { brl0 } from "@/lib/fluxoObra";
import { TEMAS, abrirPdf, calcular, htmlApresentacao, prepararFotos, type FotoPronta, fotoManual, fotosVariadas, lerFotoDoArquivo, pedirMinhaFoto, salvarFotoManual, ultimaFotoWhatsApp, lerAnuncio, completarLink, tituloLimpo, urlsParaPreparar, juntarComparaveis, aluguelDeMercado, pesquisarRegiao, lerExtra, lerImagemExtra, type PaginaNova, guardarEdicao, contextoExtra, contextoPadraoExtra, imovelDoContexto, type Extra, opcoesPadrao, salvarCorretor, textoAbertura, type Anuncio, type Opcoes, formatarEntrega, completarEntrega } from "@/lib/apresentacaoImovel";
import { confirmar } from "@/lib/confirmar";
import { enviarApresentacaoWhatsApp, fichaDoImovel, gerarPdfApresentacao, nomeArquivo } from "@/lib/enviarApresentacao";
import { AgendarEnvioDialog } from "@/components/AgendarEnvio";
import { juntarBook, lerBook, type ProgressoBook } from "@/lib/bookProjeto";

const db = supabase as any;
const MAX_FOTOS = 30;
type Salva = { id: string; link: string; titulo: string | null; lead_id: string | null; dados: Anuncio; opcoes: Opcoes; updated_at: string };

const numOuNulo = (s: string) => {
  const t = s.replace(/\./g, "").replace(",", ".").replace(/[^\d.]/g, "");
  return t === "" ? null : Number(t);
};
const fmt = (v: number | null | undefined) => (v == null ? "" : Number(v).toLocaleString("pt-BR"));

function CampoNum({ rotulo, valor, onChange, sufixo }: { rotulo: string; valor: number | null; onChange: (v: number | null) => void; sufixo?: string }) {
  const [txt, setTxt] = useState(fmt(valor));
  useEffect(() => setTxt(fmt(valor)), [valor]);
  return (
    <label className="block text-xs">
      <span className="text-muted-foreground">{rotulo}</span>
      <div className="relative">
        <Input
          inputMode="decimal"
          value={txt}
          onChange={(e) => {
            setTxt(e.target.value);
            onChange(numOuNulo(e.target.value));
          }}
          onBlur={() => setTxt(fmt(valor))}
          className="h-9 pr-10"
        />
        {sufixo && <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{sufixo}</span>}
      </div>
    </label>
  );
}

const pl = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function ApresentacaoImovelModule({ linkInicial, leadIdInicial, envioIdInicial }: { linkInicial?: string; leadIdInicial?: string; envioIdInicial?: string } = {}) {
  // corrigindo a apresentação de um envio agendado: ao salvar, o envio passa a levar o PDF novo
  const [envioEditando, setEnvioEditando] = useState<EnvioAgendado | null>(null);
  const agendarDe = useRef<string | null>(null);
  const { leads } = useLeads();
  const [link, setLink] = useState(linkInicial || "");
  const [lendo, setLendo] = useState(false);
  const [a, setA] = useState<Anuncio | null>(null);
  const [o, setO] = useState<Opcoes | null>(null);
  const [leadId, setLeadId] = useState<string | null>(leadIdInicial || null);
  const [buscaLead, setBuscaLead] = useState("");
  const [salvaId, setSalvaId] = useState<string | null>(null);
  const [salvas, setSalvas] = useState<Salva[]>([]);
  const fotosProntas = useRef(new Map<string, FotoPronta>());
  const [buscandoComp, setBuscandoComp] = useState(false);
  const [textoExtra, setTextoExtra] = useState("");
  const [lendoExtra, setLendoExtra] = useState(false);
  // quando o corretor corrige os dados do imóvel, o material e as buscas acompanham
  const chaveBusca = (x: Anuncio | null | undefined) => (x ? [x.bairro, x.cidade, x.preco, x.area, x.quartos, x.tipo].map((v) => String(v ?? "").trim().toLowerCase()).join("|") : "");
  const ultimaBusca = useRef("");
  const anteriorA = useRef<Anuncio | null>(null);
  const buscarComparaveis = async (base?: Anuncio | null, silencioso = false) => {
    const alvo = base ?? a;
    if (!alvo?.bairro || !alvo.preco) return toast.error("Preencha o bairro e o valor para buscar imóveis parecidos.");
    setBuscandoComp(true);
    try {
      const d = await juntarComparaveis({ ...alvo });
      setA((x) => (x ? { ...x, comparaveis: d.comparaveis || [], alugueis: d.alugueis || [], mercado: d.mercado || null } : x));
      setO((x) => {
        if (!x) return x;
        const m = aluguelDeMercado({ ...alvo, mercado: d.mercado || null } as Anuncio);
        const usarMercado = m && x.aluguelFonte !== "manual" && x.aluguelFonte !== "anuncio";
        return { ...x, perfis: undefined, ...(usarMercado ? { aluguel: m!.valor, aluguelEstimado: true, aluguelFonte: "mercado" as const } : {}) };
      }); // os cenários e a conta de rentabilidade passam a usar o aluguel dos parecidos
      const nV = d.comparaveis?.length || 0, nA = d.alugueis?.length || 0;
      if (silencioso) return;
      if (nV || nA) toast.success(`Comparativo pronto: ${pl(nV, "imóvel à venda", "imóveis à venda")} e ${pl(nA, "para alugar", "para alugar")}.`);
      else toast.info("Não achei imóveis parecidos nessa faixa.");
    } finally {
      setBuscandoComp(false);
    }
  };
  const adicionarExtra = async () => {
    const t = textoExtra.trim();
    if (!t) return;
    setLendoExtra(true);
    try {
      const x = await lerExtra(t, imovelDoContexto(a, o));
      setO((v) => (v ? { ...v, extras: [...(v.extras || []), x] } : v));
      setTextoExtra("");
      toast.success(`${x.tipo === "noticia" ? "Notícia adicionada" : "Texto adicionado"} na página ${x.secao === "mercado" ? '"Mercado"' : '"A região"'}, com o "por que isso importa".`);
    } catch (e: any) {
      toast.error(e?.message || "Não consegui adicionar.");
    } finally {
      setLendoExtra(false);
    }
  };
  const adicionarImagemExtra = async (arq?: File | null) => {
    if (!arq) return;
    try {
      const img = await lerImagemExtra(arq);
      setO((v) => (v ? { ...v, extras: [...(v.extras || []), { tipo: "imagem", titulo: "", resumo: "", fonte: "", data: "", imagem: img, link: "" }] } : v));
      toast.success("Imagem adicionada ao material.");
    } catch (e: any) {
      toast.error(e?.message || "Não consegui abrir a imagem.");
    }
  };
  const mudarExtra = (i: number, p: Partial<Extra>) => setO((v) => (v ? { ...v, extras: (v.extras || []).map((x, k) => (k === i ? { ...x, ...p } : x)) } : v));
  const [refazendo, setRefazendo] = useState<number | null>(null);
  const refazerContexto = async (i: number) => {
    const x = o?.extras?.[i];
    if (!x) return;
    setRefazendo(i);
    try {
      const r = await contextoExtra(x, imovelDoContexto(a, o));
      mudarExtra(i, r);
    } finally {
      setRefazendo(null);
    }
  };
  const tirarExtra = (i: number) => setO((v) => (v ? { ...v, extras: (v.extras || []).filter((_, k) => k !== i) } : v));

  const carregarSalvas = async () => {
    const { data } = await db.from("apresentacoes_imovel").select("*").order("updated_at", { ascending: false }).limit(20);
    setSalvas((data as Salva[]) || []);
  };
  useEffect(() => {
    carregarSalvas();
  }, []);
  useEffect(() => {
    if (!envioIdInicial) return;
    (async () => {
      const { data: e } = await db.from("envios_agendados").select("*").eq("id", envioIdInicial).maybeSingle();
      if (!e) return toast.error("Não achei esse envio agendado.");
      if (!["agendado", "erro"].includes(e.status)) return toast.error("Esse envio já saiu: não dá mais para trocar o PDF.");
      let s: Salva | null = null;
      if (e.apresentacao_id) ({ data: s } = await db.from("apresentacoes_imovel").select("*").eq("id", e.apresentacao_id).maybeSingle());
      if (!s && e.lead_id) {
        const { data: lista } = await db.from("apresentacoes_imovel").select("*").eq("lead_id", e.lead_id).order("updated_at", { ascending: false }).limit(10);
        const l = (lista as Salva[]) || [];
        s = l.find((x) => e.titulo && (x.titulo === e.titulo || x.dados?.titulo === e.titulo)) || l[0] || null;
      }
      if (!s) return toast.error("Não achei a apresentação salva desse envio. Monte de novo e use “Trocar por” no envio agendado.");
      setEnvioEditando(e as EnvioAgendado);
      abrirSalva(s);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [envioIdInicial]);
  const salvarNoEnvio = async () => {
    if (!envioEditando || !a || !o) return;
    if (!o.fotosEscolhidas.length) return toast.error("Escolha pelo menos uma foto (a capa).");
    try {
      const id = await salvar();
      if (!id) return;
      setEnviando("Gerando o PDF corrigido…");
      const nomeCliente = envioEditando.nome || lead?.nome || o.cliente || "";
      const b = await gerarPdfApresentacao(a, { ...o, cliente: nomeCliente }, setEnviando);
      setEnviando("Trocando o PDF do envio agendado…");
      await editarAgendado(envioEditando, { texto: envioEditando.texto || "", quando: new Date(envioEditando.quando), pdf: b, pdfNome: nomeArquivo(a, nomeCliente), titulo: a.titulo || null, apresentacaoId: id });
      toast.success(`Pronto: o envio de ${new Date(envioEditando.quando).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} vai com a apresentação corrigida.`);
      setEnvioEditando(null);
    } catch (e: any) {
      toast.error(e?.message || "Não consegui atualizar o envio.");
    } finally {
      setEnviando("");
    }
  };

  const lead = useMemo(() => leads.find((l) => l.id === leadId) || null, [leads, leadId]);
  const jaLeuInicial = useRef(false);
  useEffect(() => {
    if (linkInicial && !jaLeuInicial.current && (!leadIdInicial || leads.length)) {
      jaLeuInicial.current = true;
      ler();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkInicial, leads.length]);
  const sugestoesLead = useMemo(() => {
    const b = buscaLead.trim().toLowerCase();
    if (b.length < 2) return [];
    const dig = b.replace(/\D/g, "");
    return leads.filter((l) => l.nome?.toLowerCase().includes(b) || (dig.length >= 4 && String(l.telefone || "").replace(/\D/g, "").includes(dig))).slice(0, 6);
  }, [leads, buscaLead]);

  const ler = async (bruto?: string) => {
    const url = completarLink(bruto ?? link);
    if (url !== link) setLink(url);
    if (!/^https?:\/\/\S+\.\S+/i.test(url)) return toast.error("Cole o link do anúncio (QuintoAndar, Órulo ou outro portal).");
    setLendo(true);
    try {
      const dados = await lerAnuncio(url);
      setA(dados);
      setO(opcoesPadrao(dados, lead?.nome || "", "investimento"));
      setSalvaId(null);
      toast.success(`Li o anúncio: ${dados.titulo || "imóvel"} · ${dados.fotos.length} fotos`);
      ultimaBusca.current = chaveBusca(dados);
      anteriorA.current = dados;
    } catch (e: any) {
      toast.error(e?.message || "Não consegui ler o anúncio.");
    } finally {
      setLendo(false);
    }
  };

  useEffect(() => {
    if (!a) return;
    const chave = chaveBusca(a);
    if (!ultimaBusca.current || chave === ultimaBusca.current) return;
    const t = setTimeout(async () => {
      const antes = anteriorA.current;
      ultimaBusca.current = chave;
      anteriorA.current = a;
      const mudouLugar = !antes || antes.bairro !== a.bairro || antes.cidade !== a.cidade;
      // título e abertura gerados pelo sistema acompanham a correção (os escritos à mão ficam)
      if (antes && mudouLugar && antes.bairro && a.bairro && a.titulo?.includes(antes.bairro)) setA((x) => (x ? { ...x, titulo: tituloLimpo(x.titulo.split(antes.bairro).join(a.bairro)) } : x));
      if (antes && o) {
        const autoAntes = textoAbertura(antes, o.cliente, o.objetivo);
        if (o.abertura === autoAntes) setO((x) => (x ? { ...x, abertura: textoAbertura(a, x.cliente, x.objetivo) } : x));
      }
      // buscas refeitas com os dados novos
      if (mudouLugar) {
        const base = { ...a, centro: null, perto: [], pertoMetro: false };
        setA((x) => (x ? { ...x, centro: null, perto: [], pertoMetro: false } : x));
        pesquisarRegiao(base).then((d) => setA((x) => (x ? { ...x, centro: d.centro || null, perto: d.perto || [], pertoMetro: !!d.pertoMetro } : x)));
      }
      if (a.bairro && a.preco) buscarComparaveis(a, true);
    }, 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a?.bairro, a?.cidade, a?.preco, a?.area, a?.quartos, a?.tipo]);

  // book do projeto (PDF): a IA lê as páginas e tira fotos, plantas, implantação e dados
  const [progBook, setProgBook] = useState<ProgressoBook | null>(null);
  const [resumoBook, setResumoBook] = useState("");
  const lerBookArquivo = async (arq?: File | null) => {
    if (!arq) return;
    if (!a || !o) return toast.info("Leia o link da Órulo ou do QuintoAndar primeiro: o book só completa as imagens.");
    if (arq.size > 150 * 1024 * 1024) return toast.error("Esse PDF é grande demais (máximo 150 MB).");
    setProgBook({ fase: "abrindo", feitas: 0, total: 0 });
    setResumoBook("");
    try {
      const r = await lerBook(arq, setProgBook);
      const nFotos = r.fotos.length, nPl = r.plantas.filter((x) => x.tipo !== "implantacao").length, nImp = r.plantas.length - nPl;
      if (!a || !o) throw new Error("Leia o link da Órulo ou do QuintoAndar primeiro: o book só completa as imagens.");
      const junto = juntarBook(a, r);
      setA(junto);
      anteriorA.current = junto;
      // as fotos do book entram primeiro (a capa continua a mesma)
      const novas = r.fotos.map((f) => f.url).filter((u) => !o.fotosEscolhidas.includes(u));
      mudarO({ fotosEscolhidas: [...o.fotosEscolhidas.slice(0, 1), ...novas, ...o.fotosEscolhidas.slice(1)].slice(0, MAX_FOTOS) });
      if (!nFotos && !nPl && !nImp) throw new Error(`Não achei fotos nem plantas nesse book${r.erroIA ? ` (a IA respondeu: ${r.erroIA})` : ""}.`);
      const resumo = [`${r.paginas.length} páginas lidas`, pl(nFotos, "foto nova", "fotos novas"), pl(nPl, "planta", "plantas"), nImp ? pl(nImp, "implantação", "implantações") : ""].filter(Boolean).join(" · ");
      setResumoBook(resumo);
      toast.success(`Book lido: ${resumo}`, { description: r.erroIA ? "A IA não respondeu agora: separei as páginas pelo próprio PDF. Confira as fotos abaixo." : "As fotos entraram na apresentação; confira abaixo." });
    } catch (e: any) {
      toast.error(e?.message || "Não consegui ler o book.");
    } finally {
      setProgBook(null);
    }
  };
  const textoProgBook = (p: ProgressoBook) => p.fase === "abrindo" ? "Abrindo o PDF…" : p.fase === "paginas" ? `Preparando as páginas (${p.feitas} de ${p.total})…` : p.fase === "lendo" ? `A IA está olhando as páginas (${p.feitas} de ${p.total})…` : p.fase === "guardando" ? `Guardando fotos e plantas (${p.feitas} de ${p.total})…` : "Organizando os dados do projeto…";

  const mudarA = (p: Partial<Anuncio>) => setA((x) => (x ? { ...x, ...p } : x));
  const mudarO = (p: Partial<Opcoes>) => setO((x) => (x ? { ...x, ...p } : x));

  const escolherLead = (id: string | null) => {
    setLeadId(id);
    setBuscaLead("");
    const nome = leads.find((l) => l.id === id)?.nome || "";
    if (a && o) mudarO({ cliente: nome, abertura: textoAbertura(a, nome, o.objetivo) });
  };

  const alternarFoto = (url: string) => {
    if (!o) return;
    const tem = o.fotosEscolhidas.includes(url);
    if (!tem && o.fotosEscolhidas.length >= MAX_FOTOS) return toast.info(`Até ${MAX_FOTOS} fotos.`);
    mudarO({ fotosEscolhidas: tem ? o.fotosEscolhidas.filter((u) => u !== url) : [...o.fotosEscolhidas, url] });
  };
  const virarCapa = (url: string) => o && mudarO({ fotosEscolhidas: [url, ...o.fotosEscolhidas.filter((u) => u !== url)] });

  const salvar = async () => {
    if (!a || !o) return null;
    salvarCorretor(o);
    const linha = { link: link.trim(), lead_id: leadId, titulo: a.titulo, dados: a, opcoes: o, updated_at: new Date().toISOString() };
    const r = salvaId ? await db.from("apresentacoes_imovel").update(linha).eq("id", salvaId).select("id").single() : await db.from("apresentacoes_imovel").insert(linha).select("id").single();
    if (r.error) {
      toast.error("Não consegui salvar: " + r.error.message);
      return null;
    }
    setSalvaId(r.data.id);
    carregarSalvas();
    if (leadId)
      await db.from("lead_timeline").insert({ lead_id: leadId, type: "note", title: "Apresentação de imóvel gerada", description: `${a.titulo || "Imóvel"}${a.preco ? ` · ${brl0(a.preco)}` : ""}`, author: "Inmovya" });
    return r.data.id;
  };

  const gerarPdf = async () => {
    if (!a || !o) return;
    if (!o.fotosEscolhidas.length) return toast.error("Escolha pelo menos uma foto (a capa).");
    // abre a janela já no clique (o navegador bloqueia se demorar) e salva em seguida
    const aberto = abrirPdf(a, o, fotosProntas.current);
    salvar();
    if (!(await aberto)) return toast.error("O navegador bloqueou a janela. Libere pop-ups para o Inmovya.");
    toast.success("Na janela que abriu, escolha “Salvar como PDF” e salve.");
  };

  const [textoEnvio, setTextoEnvio] = useState<string | null>(null);
  const [enviando, setEnviando] = useState("");
  const abrirEnvio = () => {
    if (!a || !o) return;
    if (!lead?.telefone) return toast.error("Escolha o lead (com telefone) em “Para quem” antes de enviar.");
    if (!o.fotosEscolhidas.length) return toast.error("Escolha pelo menos uma foto (a capa).");
    setTextoEnvio(fichaDoImovel(a, o, lead.nome || ""));
  };
  const enviarAgora = async () => {
    if (!a || !o || !lead?.telefone || textoEnvio == null) return;
    if (!(await confirmar(`Enviar para ${lead.nome || "o lead"} pelo WhatsApp a apresentação em PDF com este texto junto?`, { ok: "Enviar", titulo: "Enviar apresentação", perigo: false }))) return;
    try {
      await salvar();
      const r = await enviarApresentacaoWhatsApp(a, { ...o, cliente: lead.nome || o.cliente }, lead, textoEnvio, setEnviando);
      if (leadId) await db.from("lead_timeline").insert({ lead_id: leadId, type: "note", title: r === "enviado" ? "Apresentação de imóvel enviada pelo WhatsApp" : "Apresentação de imóvel baixada", description: `${a.titulo || "Imóvel"}${a.preco ? ` · ${brl0(a.preco)}` : ""}`, author: "Inmovya" }).then(() => {}, () => {});
      if (r === "enviado") { toast.success(`Apresentação enviada para ${lead.nome || "o lead"}.`); setTextoEnvio(null); }
      else toast.info("O WhatsApp não está conectado: baixei o PDF e copiei o texto. É só anexar no WhatsApp e colar.");
    } catch (e: any) {
      toast.error(e?.message || "Não consegui enviar.");
    } finally {
      setEnviando("");
    }
  };

  // agendar: gera o PDF agora (pronto, igual à prévia) e escolhe o dia e a hora do envio
  const [agendarPdf, setAgendarPdf] = useState<Blob | null>(null);
  const [textoAgendar, setTextoAgendar] = useState("");
  const abrirAgendamento = async () => {
    if (!a || !o) return;
    if (!lead?.telefone) return toast.error("Escolha o lead (com telefone) em “Para quem” antes de agendar.");
    if (!o.fotosEscolhidas.length) return toast.error("Escolha pelo menos uma foto (a capa).");
    try {
      agendarDe.current = await salvar();
      setEnviando("Gerando o PDF…");
      const b = await gerarPdfApresentacao(a, { ...o, cliente: lead.nome || o.cliente }, setEnviando);
      setTextoAgendar(textoEnvio ?? fichaDoImovel(a, o, lead.nome || ""));
      setAgendarPdf(b);
    } catch (e: any) {
      toast.error(e?.message || "Não consegui gerar o PDF.");
    } finally {
      setEnviando("");
    }
  };

  const abrirSalva = (s: Salva) => {
    setLink(s.link);
    const dadosOk = completarEntrega({ ...s.dados });
    setA(dadosOk);
    const op = { ...opcoesPadrao(s.dados), ...s.opcoes };
    // a abertura automática antiga não citava a entrega: refaz (a escrita à mão fica)
    if (dadosOk.entrega && !s.dados.entrega && op.abertura === textoAbertura(s.dados, op.cliente, op.objetivo)) op.abertura = textoAbertura(dadosOk, op.cliente, op.objetivo);
    // salvas antes do aluguel de mercado: se o aluguel era a estimativa automática de 1%, passa a usar o comparativo
    if (!s.opcoes?.aluguelFonte && op.aluguelEstimado && s.dados?.preco) {
      const ref1 = Math.round((s.dados.preco * 0.01) / 50) * 50;
      const m = aluguelDeMercado(s.dados);
      if (m && Math.abs(op.aluguel - ref1) < 60) Object.assign(op, { aluguel: m.valor, aluguelFonte: "mercado", perfis: undefined });
      else op.aluguelFonte = Math.abs(op.aluguel - ref1) < 60 ? "referencia" : "manual";
    }
    ultimaBusca.current = chaveBusca(s.dados);
    anteriorA.current = s.dados;
    // texto de abertura gerado pela versão antiga (concordância errada): refaz
    if (/eparei este .*(para a sua moradia|como opção de investimento)/.test(op.abertura || "") && / em [A-ZÀ-Ú]|perto do metrô como/.test(op.abertura || "")) op.abertura = textoAbertura(s.dados, op.cliente, op.objetivo);
    setO(op);
    setLeadId(s.lead_id);
    setSalvaId(s.id);
    window.scrollTo({ top: 0, behavior: "smooth" });
    // apresentações feitas antes do comparativo: busca os imóveis parecidos agora
    if (!s.dados?.alugueis && s.dados?.bairro && s.dados?.preco) buscarComparaveis(s.dados);
    // apresentações antigas: pesquisa a região (mapa do bairro e lugares próximos que faltaram)
    if (!s.dados?.centro && s.dados?.bairro) pesquisarRegiao({ ...s.dados }).then((d) => setA((x) => (x ? { ...x, centro: d.centro || null, perto: x.perto?.length ? x.perto : d.perto, pertoMetro: x.pertoMetro || d.pertoMetro } : x)));
  };
  const apagarSalva = async (id: string) => {
    if (!(await confirmar("Excluir esta apresentação? Ela some de vez."))) return;
    setSalvas((l) => l.filter((x) => x.id !== id)); // some na hora
    const { error, count } = await db.from("apresentacoes_imovel").delete({ count: "exact" }).eq("id", id);
    if (error || count === 0) {
      toast.error("Não consegui excluir" + (error ? `: ${error.message}` : "."));
      return carregarSalvas();
    }
    // se ela estava aberta na tela, fecha — senão "Gerar PDF"/"Salvar" criaria uma cópia nova e ela "voltaria"
    if (salvaId === id) {
      setSalvaId(null);
      setA(null);
      setO(null);
      setLink("");
    }
    toast.success("Apresentação excluída.");
    carregarSalvas();
  };

  // seleção para excluir várias de uma vez
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const alternarMarca = (id: string) => setMarcadas((m) => { const n = new Set(m); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const todasMarcadas = salvas.length > 0 && salvas.every((x) => marcadas.has(x.id));
  const apagarMarcadas = async () => {
    const ids = salvas.filter((x) => marcadas.has(x.id)).map((x) => x.id);
    if (!ids.length) return;
    if (!(await confirmar(`Excluir ${ids.length === 1 ? "1 apresentação" : `${ids.length} apresentações`}? Elas somem de vez.`))) return;
    setSalvas((l) => l.filter((x) => !ids.includes(x.id)));
    setMarcadas(new Set());
    const { error, count } = await db.from("apresentacoes_imovel").delete({ count: "exact" }).in("id", ids);
    if (error || !count) {
      toast.error("Não consegui excluir" + (error ? `: ${error.message}` : "."));
      return carregarSalvas();
    }
    if (salvaId && ids.includes(salvaId)) { setSalvaId(null); setA(null); setO(null); setLink(""); }
    toast.success(`${count === 1 ? "1 apresentação excluída" : `${count} apresentações excluídas`}.`);
    carregarSalvas();
  };

  const c = a && o ? calcular(a, o) : null;

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto space-y-5">
      {envioEditando && (
        <div className="rounded-xl border border-amber-400/60 bg-amber-500/10 p-3 text-sm flex flex-wrap items-center gap-2">
          <span className="flex-1 min-w-[14rem]">
            ✏️ Corrigindo a apresentação do envio agendado para <b>{envioEditando.nome || envioEditando.telefone}</b> ({new Date(envioEditando.quando).toLocaleString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}). Arrume o que precisar e toque em <b>Salvar no envio agendado</b>.
          </span>
          <Button size="sm" className="gap-1.5 bg-[#013459] hover:bg-[#013459]/90 text-white" onClick={salvarNoEnvio} disabled={!!enviando || !a}>
            {enviando ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarClock className="w-4 h-4" />} Salvar no envio agendado
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setEnvioEditando(null)}>Cancelar</Button>
        </div>
      )}
      <div>
        <h1 className="text-xl font-bold">Apresentação de imóvel</h1>
        <p className="text-sm text-muted-foreground">Cole o link do anúncio (QuintoAndar, Órulo ou outro portal) O Inmovya monta um PDF personalizado para o cliente — sem o link do anúncio e sem a rua.</p>
      </div>

      <div className="rounded-xl border p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Link2 className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input value={link} onChange={(e) => setLink(e.target.value)} onBlur={() => link.trim() && setLink(completarLink(link))} onPaste={(e) => { const colado = e.clipboardData.getData("text"); if (!colado.trim()) return; e.preventDefault(); const url = completarLink(colado); setLink(url); if (/^https?:\/\/\S+\.\S+/i.test(url)) ler(url); }} onKeyDown={(e) => e.key === "Enter" && ler()} placeholder="Cole o link do QuintoAndar, da Órulo ou de outro portal" className="pl-9" />
          </div>
          <Button onClick={() => ler()} disabled={lendo || !link.trim()} className="gap-2">
            {lendo ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />} Ler anúncio
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Para o cliente:</span>
          {lead ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-3 py-1">
              {lead.nome}
              <button type="button" aria-label="Tirar cliente" onClick={() => escolherLead(null)}>
                <X className="w-3.5 h-3.5" />
              </button>
            </span>
          ) : (
            <div className="relative">
              <Input value={buscaLead} onChange={(e) => setBuscaLead(e.target.value)} placeholder="Buscar lead (nome ou telefone)…" className="h-8 w-64" />
              {sugestoesLead.length > 0 && (
                <div className="absolute z-20 mt-1 w-72 rounded-lg border bg-popover shadow-lg">
                  {sugestoesLead.map((l) => (
                    <button key={l.id} type="button" className="block w-full text-left px-3 py-2 text-sm hover:bg-muted" onClick={() => escolherLead(l.id)}>
                      {l.nome} <span className="text-xs text-muted-foreground">· {l.status || "sem etapa"}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <span className="text-xs text-muted-foreground">(opcional — o nome vai na capa e a apresentação fica no histórico do lead)</span>
        </div>
      </div>

      {a && o && c && (
        <>
          <div className="grid lg:grid-cols-2 gap-5">
            <div className="rounded-xl border p-4 space-y-3">
              <h2 className="font-semibold">Dados do imóvel <span className="text-xs font-normal text-muted-foreground">(lidos do anúncio — corrija se precisar)</span></h2>
              <label className="block text-xs">
                <span className="text-muted-foreground">Título</span>
                <Input value={a.titulo} onChange={(e) => mudarA({ titulo: e.target.value })} className="h-9" />
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <label className="block text-xs">
                  <span className="text-muted-foreground">Bairro</span>
                  <Input value={a.bairro} onChange={(e) => mudarA({ bairro: e.target.value })} className="h-9" />
                </label>
                <label className="block text-xs">
                  <span className="text-muted-foreground">Cidade</span>
                  <Input value={a.cidade} onChange={(e) => mudarA({ cidade: e.target.value })} className="h-9" />
                </label>
                <label className="block text-xs">
                  <span className="text-muted-foreground">Andar</span>
                  <Input value={a.andar} onChange={(e) => mudarA({ andar: e.target.value })} className="h-9" />
                </label>
                <label className="block text-xs">
                  <span className="text-muted-foreground">Entrega prevista (se não estiver pronto)</span>
                  <Input value={a.entrega || ""} onChange={(e) => mudarA({ entrega: e.target.value })} onBlur={(e) => e.target.value.trim() && mudarA({ entrega: formatarEntrega(e.target.value) })} placeholder="ex.: 12/2028" className="h-9" />
                </label>
                <CampoNum rotulo="Área" sufixo="m²" valor={a.area} onChange={(v) => mudarA({ area: v })} />
                <CampoNum rotulo="Quartos" valor={a.quartos} onChange={(v) => mudarA({ quartos: v })} />
                <CampoNum rotulo="Suítes" valor={a.suites} onChange={(v) => mudarA({ suites: v })} />
                <CampoNum rotulo="Banheiros" valor={a.banheiros} onChange={(v) => mudarA({ banheiros: v })} />
                <CampoNum rotulo="Vagas" valor={a.vagas} onChange={(v) => mudarA({ vagas: v })} />
                <CampoNum rotulo="Preço" sufixo="R$" valor={a.preco} onChange={(v) => mudarA({ preco: v })} />
                <CampoNum rotulo="Condomínio/mês" sufixo="R$" valor={a.condominio} onChange={(v) => mudarA({ condominio: v })} />
                <CampoNum rotulo="IPTU/mês" sufixo="R$" valor={a.iptu} onChange={(v) => mudarA({ iptu: v })} />
              </div>
              <label className="block text-xs">
                <span className="text-muted-foreground">Descrição (a rua já foi tirada)</span>
                <Textarea value={a.descricao} onChange={(e) => mudarA({ descricao: e.target.value })} rows={3} />
              </label>
              <p className="text-xs text-muted-foreground">
                {pl(a.comodidades.length, "item do imóvel", "itens do imóvel")} · {pl(a.lazer.length, "do condomínio", "do condomínio")} · {pl(a.perto.length, "lugar por perto", "lugares por perto")}{a.pertoMetro ? " · perto do metrô" : ""}
              </p>
            </div>

            <div className="rounded-xl border p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">Comparativo de mercado</h2>
                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={buscandoComp} onClick={() => buscarComparaveis()}>
                  {buscandoComp ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 mr-1" />} Buscar parecidos
                </Button>
              </div>
              {buscandoComp ? (
                <p className="text-xs text-muted-foreground">Procurando imóveis no mesmo perfil, à venda e para alugar, no QuintoAndar e na Órulo…</p>
              ) : a.comparaveis?.length ? (
                <>
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-sm font-medium">Comparativo de compra no material</span>
                    <Switch checked={o.mostrarComparaveis !== false} onCheckedChange={(v) => mudarO({ mostrarComparaveis: v })} />
                  </label>
                  <p className="text-xs text-muted-foreground">
                    {o.mostrarComparaveis === false ? "Desligado: a página de imóveis à venda não entra no material" : a.comparaveis.length === 1 ? "1 imóvel à venda entra na página \"Comparativo de mercado\" do material" : `${a.comparaveis.length} imóveis à venda entram na página "Comparativo de mercado" do material`}
                    {a.mercado?.rendaP50 ? ` · aluguel na região: ${(a.mercado.rendaP25! * 100).toFixed(2).replace(".", ",")}% a ${(a.mercado.rendaP75! * 100).toFixed(2).replace(".", ",")}% a.m. (${a.mercado.comRenda} anúncios)` : ""}.
                  </p>
                  <div className={`grid grid-cols-3 gap-2 ${o.mostrarComparaveis === false ? "opacity-40" : ""}`}>
                    {a.comparaveis.map((x, i) => (
                      <div key={i} className="relative rounded-lg border overflow-hidden text-[11px]">
                        <div className="h-16 bg-muted bg-cover bg-center" style={x.foto ? { backgroundImage: `url("${x.foto}")` } : undefined} />
                        <div className="p-1.5 leading-tight">
                          <div className="font-medium truncate">{x.titulo}</div>
                          <div className="text-muted-foreground">{brl0(x.preco)}{x.area ? ` · ${Math.round(x.area)} m²` : ""}</div>
                          <div className="text-muted-foreground">{x.situacao || "Pronto"}{x.mobiliado === true ? " · mobiliado" : x.mobiliado === false ? " · sem mobília" : ""} · {x.fonte}</div>
                        </div>
                        <button type="button" title="Tirar do material" className="absolute top-1 right-1 rounded-full bg-black/60 text-white p-0.5" onClick={() => mudarA({ comparaveis: a.comparaveis!.filter((_, k) => k !== i) })}>
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">Nenhum imóvel parecido ainda. Clique em "Buscar parecidos" (é preciso ter o bairro e o valor).</p>
              )}
              {!buscandoComp && (
                <div className="border-t pt-3 space-y-2">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-sm font-medium">Comparativo de aluguel no material</span>
                    <Switch checked={o.mostrarAlugueis !== false} onCheckedChange={(v) => mudarO({ mostrarAlugueis: v })} />
                  </label>
                  {a.alugueis?.length ? (
                    <>
                      <p className="text-xs text-muted-foreground">
                        {o.mostrarAlugueis === false
                          ? "Desligado: a página de aluguel não entra no material."
                          : `${a.alugueis.length === 1 ? "1 imóvel para alugar entra" : `${a.alugueis.length} imóveis para alugar entram`} na página "Comparativo de aluguel"`}
                        {a.mercado?.aluguelP50 ? ` · aluguel típico na região: ${brl0(a.mercado.aluguelP50)}/mês (${pl(a.mercado.paraAlugar || 0, "anúncio", "anúncios")})` : ""}.
                      </p>
                      <div className={`grid grid-cols-3 gap-2 ${o.mostrarAlugueis === false ? "opacity-40" : ""}`}>
                        {a.alugueis.map((x, i) => (
                          <div key={i} className="relative rounded-lg border overflow-hidden text-[11px]">
                            <div className="h-16 bg-muted bg-cover bg-center" style={x.foto ? { backgroundImage: `url("${x.foto}")` } : undefined} />
                            <div className="p-1.5 leading-tight">
                              <div className="font-medium truncate">{x.titulo}</div>
                              <div className="text-muted-foreground">{brl0(Number(x.aluguel) || 0)}/mês{x.area ? ` · ${Math.round(x.area)} m²` : ""}</div>
                              <div className="text-muted-foreground">{x.fonte} · para alugar</div>
                            </div>
                            <button type="button" title="Tirar do material" className="absolute top-1 right-1 rounded-full bg-black/60 text-white p-0.5" onClick={() => mudarA({ alugueis: a.alugueis!.filter((_, k) => k !== i) })}>
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-muted-foreground">Nenhum imóvel para alugar no mesmo perfil ainda. Clique em "Buscar parecidos".</p>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-xl border p-4 space-y-3">
              <h2 className="font-semibold flex items-center gap-1.5"><Newspaper className="w-4 h-4" /> Adicionar ao material</h2>
              <p className="text-xs text-muted-foreground">Notícias, manchetes ou imagens sobre a região entram no material com o contexto para o cliente.</p>
              <Textarea value={textoExtra} onChange={(e) => setTextoExtra(e.target.value)} rows={2} placeholder="Ex.: https://g1.globo.com/… ou “Linha 17-Ouro do metrô começa a operar em 2027”" onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) adicionarExtra(); }} />
              <div className="flex gap-2">
                <Button size="sm" onClick={adicionarExtra} disabled={lendoExtra || !textoExtra.trim()}>
                  {lendoExtra ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Plus className="w-4 h-4 mr-1" />} Adicionar
                </Button>
                <label className="inline-flex items-center gap-1 text-sm border rounded-md px-3 h-9 cursor-pointer hover:bg-muted">
                  <ImagePlus className="w-4 h-4" /> Enviar imagem
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => { adicionarImagemExtra(e.target.files?.[0]); e.target.value = ""; }} />
                </label>
              </div>
              {(o.extras || []).map((x, i) => (
                <div key={i} className="flex gap-2 rounded-lg border p-2">
                  {x.imagem ? <div className="w-16 h-12 flex-none rounded bg-muted bg-cover bg-center" style={{ backgroundImage: `url("${x.imagem}")` }} /> : null}
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{x.tipo === "noticia" ? `${x.fonte || "Notícia"}${x.data ? ` · ${x.data}` : ""}` : x.tipo === "imagem" ? "Imagem" : "Texto"}</div>
                    <Input value={x.titulo} onChange={(e) => mudarExtra(i, { titulo: e.target.value })} placeholder={x.tipo === "imagem" ? "Legenda (opcional)" : "Título"} className="h-8 text-sm" />
                    {x.tipo !== "imagem" ? <Textarea value={x.resumo} onChange={(e) => mudarExtra(i, { resumo: e.target.value })} rows={2} placeholder="Resumo (opcional)" className="text-xs" /> : null}
                    {(() => {
                      const p = contextoPadraoExtra(x, o.objetivo);
                      const secaoAtual = x.secao || p.secao;
                      return (
                        <>
                          <div className="flex items-center gap-1.5 text-[11px]">
                            <span className="text-muted-foreground">Entra em:</span>
                            {(["regiao", "mercado"] as const).map((sx) => (
                              <button key={sx} type="button" onClick={() => mudarExtra(i, { secao: sx })} className={`rounded-full border px-2 py-0.5 ${secaoAtual === sx ? "bg-[#013459] text-white border-[#013459]" : "hover:bg-muted"}`}>{sx === "regiao" ? "A região" : "Mercado"}</button>
                            ))}
                            <button type="button" className="ml-auto inline-flex items-center gap-1 text-muted-foreground hover:text-foreground disabled:opacity-50" disabled={refazendo === i} onClick={() => refazerContexto(i)} title="Escrever de novo o 'por que isso importa'">
                              {refazendo === i ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} Refazer texto
                            </button>
                          </div>
                          <Textarea value={x.contexto ?? p.contexto} onChange={(e) => mudarExtra(i, { contexto: e.target.value })} rows={2} placeholder="Por que isso importa para o cliente (aparece no material)" className="text-xs" />
                        </>
                      );
                    })()}
                  </div>
                  <button type="button" title="Tirar" className="self-start text-muted-foreground hover:text-destructive" onClick={() => tirarExtra(i)}><Trash2 className="w-4 h-4" /></button>
                </div>
              ))}
            </div>

            <div className="rounded-xl border p-4 space-y-3">
              <h2 className="font-semibold">Personalização</h2>
              <div className="flex gap-2">
                {(["investimento", "moradia"] as const).map((x) => (
                  <Button key={x} size="sm" variant={o.objetivo === x ? "default" : "outline"} onClick={() => mudarO({ objetivo: x, abertura: textoAbertura(a, o.cliente, x) })}>
                    {x === "investimento" ? "Investidor" : "Moradia"}
                  </Button>
                ))}
              </div>
              <SuaFoto fone={o.corretorFone} />
              <label className="block text-xs">
                <span className="text-muted-foreground">Nome na capa (“Preparado para…”)</span>
                <Input value={o.cliente} onChange={(e) => mudarO({ cliente: e.target.value })} className="h-9" />
              </label>
              <label className="block text-xs">
                <span className="text-muted-foreground flex items-center justify-between">
                  Texto de abertura
                  <button type="button" className="inline-flex items-center gap-1 hover:underline" onClick={() => mudarO({ abertura: textoAbertura(a, o.cliente, o.objetivo) })}>
                    <RotateCcw className="w-3 h-3" /> refazer
                  </button>
                </span>
                <Textarea value={o.abertura} onChange={(e) => mudarO({ abertura: e.target.value })} rows={4} />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-xs">
                  <span className="text-muted-foreground">Seu nome</span>
                  <Input value={o.corretorNome} onChange={(e) => mudarO({ corretorNome: e.target.value })} className="h-9" />
                </label>
                <label className="block text-xs">
                  <span className="text-muted-foreground">Telefone</span>
                  <Input value={o.corretorFone} onChange={(e) => mudarO({ corretorFone: e.target.value })} className="h-9" />
                </label>
                <label className="block text-xs">
                  <span className="text-muted-foreground">Imobiliária (opcional)</span>
                  <Input value={o.corretorEmpresa} onChange={(e) => mudarO({ corretorEmpresa: e.target.value })} className="h-9" />
                </label>
                <label className="block text-xs">
                  <span className="text-muted-foreground">CRECI (opcional)</span>
                  <Input value={o.corretorCreci} onChange={(e) => mudarO({ corretorCreci: e.target.value })} className="h-9" />
                </label>
              </div>
            </div>
          </div>

          <Previa a={a} o={o} cache={fotosProntas} onTema={(t) => mudarO({ tema: t })} onMudar={mudarO} />

          <div className="rounded-xl border p-4 space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold">Fotos <span className="text-xs font-normal text-muted-foreground">({o.fotosEscolhidas.length} escolhidas · até {MAX_FOTOS} · clique para pôr ou tirar · ⭐ vira a capa)</span></h2>
              <div className="flex gap-2 text-xs">
                <button type="button" className="hover:underline" onClick={() => mudarO({ fotosEscolhidas: fotosVariadas(a) })}>
                  escolher variadas
                </button>
                <button type="button" className="hover:underline" onClick={() => mudarO({ fotosEscolhidas: a.fotos.slice(0, MAX_FOTOS).map((f) => f.url) })}>
                  todas
                </button>
                <button type="button" className="hover:underline" onClick={() => mudarO({ fotosEscolhidas: [] })}>
                  nenhuma
                </button>
              </div>
            </div>
            <div className="rounded-lg border border-dashed p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm"><b>Imagens do book do projeto</b> <span className="text-xs text-muted-foreground">— envie o PDF da incorporadora para puxar fotos, plantas e implantação</span></p>
                <label className={`inline-flex items-center gap-1.5 rounded-md border px-3 h-8 text-xs font-medium cursor-pointer hover:bg-muted ${progBook ? "pointer-events-none opacity-60" : ""}`}>
                  <input type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => { lerBookArquivo(e.target.files?.[0]); e.target.value = ""; }} />
                  {progBook ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BookOpen className="w-3.5 h-3.5" />} Escolher PDF
                </label>
              </div>
              {progBook && (
                <div className="space-y-1">
                  <p className="text-xs text-muted-foreground">{textoProgBook(progBook)}</p>
                  {progBook.total > 0 && <div className="h-1.5 rounded-full bg-muted overflow-hidden"><div className="h-full bg-primary transition-all" style={{ width: `${Math.round((progBook.feitas / progBook.total) * 100)}%` }} /></div>}
                </div>
              )}
              {!progBook && resumoBook && <p className="text-xs text-emerald-700 dark:text-emerald-300">📘 Book lido: {resumoBook}.</p>}
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-8 gap-2">
              {a.fotos.map((f) => {
                const i = o.fotosEscolhidas.indexOf(f.url);
                return (
                  <div key={f.url} className={`relative rounded-lg overflow-hidden border-2 ${i >= 0 ? (i === 0 ? "border-amber-400" : "border-sky-500") : "border-transparent opacity-60"}`}>
                    <button type="button" className="block w-full" onClick={() => alternarFoto(f.url)} aria-label={i >= 0 ? "Tirar foto" : "Escolher foto"}>
                      <img src={f.url} alt={f.legenda || "Foto"} loading="lazy" className="w-full h-20 object-cover" />
                    </button>
                    {i >= 0 && <span className="absolute top-1 left-1 text-[10px] rounded bg-black/70 text-white px-1.5">{i === 0 ? "capa" : i}</span>}
                    {i > 0 && (
                      <button type="button" className="absolute top-1 right-1 rounded bg-black/70 p-0.5 text-amber-300" title="Usar como capa" onClick={() => virarCapa(f.url)}>
                        <Star className="w-3 h-3" />
                      </button>
                    )}
                    {f.legenda && <span className="absolute bottom-0 inset-x-0 text-[10px] bg-black/55 text-white px-1 truncate">{f.legenda}</span>}
                  </div>
                );
              })}
              {!a.fotos.length && <p className="col-span-full text-sm text-muted-foreground">O anúncio não trouxe fotos.</p>}
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-5">
            <div className="rounded-xl border p-4 space-y-3">
              <h2 className="font-semibold">Investimento</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <CampoNum rotulo={o.aluguelFonte === "mercado" ? "Aluguel de mercado/mês" : o.aluguelFonte === "manual" ? "Aluguel (você)/mês" : o.aluguelEstimado ? "Aluguel estimado/mês" : "Aluguel do anúncio/mês"} sufixo="R$" valor={o.aluguel} onChange={(v) => mudarO({ aluguel: v || 0, aluguelEstimado: a.aluguel ? v !== a.aluguel : true, aluguelFonte: a.aluguel && v === a.aluguel ? "anuncio" : "manual" })} />
                <CampoNum rotulo="Administração" sufixo="%" valor={o.taxaAdm} onChange={(v) => mudarO({ taxaAdm: v || 0 })} />
                <CampoNum rotulo="Sua referência" sufixo="% a.m." valor={o.refMensal} onChange={(v) => mudarO({ refMensal: v || 0 })} />
                <CampoNum rotulo="ITBI" sufixo="%" valor={o.itbiPct} onChange={(v) => mudarO({ itbiPct: v || 0 })} />
                <CampoNum rotulo="Escritura + registro" sufixo="%" valor={o.cartorioPct} onChange={(v) => mudarO({ cartorioPct: v || 0 })} />
                <CampoNum rotulo="Deixar pronto / reforma" sufixo="R$" valor={o.reforma} onChange={(v) => mudarO({ reforma: v || 0 })} />
              </div>
              <div className="grid grid-cols-3 gap-2 text-center text-sm">
                <div className="rounded-lg bg-muted/50 p-2"><div className="text-xs text-muted-foreground">Bruta</div><b>{c.investimento.brutoPct.toFixed(2).replace(".", ",")}% a.m.</b></div>
                <div className="rounded-lg bg-muted/50 p-2"><div className="text-xs text-muted-foreground">Líquida</div><b>{c.investimento.liquidoPct.toFixed(2).replace(".", ",")}% a.m.</b></div>
                <div className="rounded-lg bg-muted/50 p-2"><div className="text-xs text-muted-foreground">Total investido</div><b>{brl0(c.investimento.totalInvestido)}</b></div>
              </div>
              {(() => {
                const m = aluguelDeMercado(a);
                if (o.aluguelFonte === "mercado" && m) return <p className="text-xs text-emerald-700 dark:text-emerald-300">Aluguel tirado do comparativo de mercado: {m.fonte}{m.faixa ? ` (faixa ${brl0(m.faixa[0])} a ${brl0(m.faixa[1])})` : ""}.</p>;
                if (m && o.aluguel !== m.valor) return <p className="text-xs text-muted-foreground">Comparativo de mercado: {brl0(m.valor)}/mês ({m.fonte}). <button type="button" className="underline font-medium" onClick={() => mudarO({ aluguel: m.valor, aluguelEstimado: true, aluguelFonte: "mercado", perfis: undefined })}>Usar na conta</button></p>;
                if (o.aluguelFonte === "referencia") return <p className="text-xs text-amber-600 dark:text-amber-400">Ainda sem comparativo de aluguel: usei a referência de 1% ao mês. Clique em "Buscar parecidos" para usar o mercado.</p>;
                return null;
              })()}
            </div>
            <div className="rounded-xl border p-4 space-y-3">
              <h2 className="font-semibold">Financiamento</h2>
              <div className="grid grid-cols-3 gap-2">
                <CampoNum rotulo="Entrada" sufixo="%" valor={o.entradaPct} onChange={(v) => mudarO({ entradaPct: v || 0 })} />
                <CampoNum rotulo="Juros" sufixo="% a.a." valor={o.jurosAno} onChange={(v) => mudarO({ jurosAno: v || 0 })} />
                <CampoNum rotulo="Prazo" sufixo="meses" valor={o.prazoMeses} onChange={(v) => mudarO({ prazoMeses: v || 1 })} />
              </div>
              <div className="grid grid-cols-3 gap-2 text-center text-sm">
                <div className="rounded-lg bg-muted/50 p-2"><div className="text-xs text-muted-foreground">Entrada</div><b>{brl0(c.financiamento.entrada)}</b></div>
                <div className="rounded-lg bg-muted/50 p-2"><div className="text-xs text-muted-foreground">1ª SAC</div><b>{brl0(c.financiamento.sac1)}</b></div>
                <div className="rounded-lg bg-muted/50 p-2"><div className="text-xs text-muted-foreground">Price (fixa)</div><b>{brl0(c.financiamento.price)}</b></div>
              </div>
              <p className="text-xs text-muted-foreground">Renda mínima: {brl0(c.financiamento.rendaSac)} (SAC) · {brl0(c.financiamento.rendaPrice)} (Price)</p>
            </div>
          </div>

          <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-xl border bg-background/95 backdrop-blur p-3 shadow-lg">
            <Button onClick={gerarPdf} className="gap-2">
              <FileDown className="w-4 h-4" /> Gerar PDF
            </Button>
            <Button onClick={abrirEnvio} className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white" disabled={!!enviando}>
              {enviando ? <Loader2 className="w-4 h-4 animate-spin" /> : <SendHorizonal className="w-4 h-4" />} Enviar pelo WhatsApp
            </Button>
            <Button variant="outline" onClick={abrirAgendamento} className="gap-2" disabled={!!enviando} title="Gera o PDF agora e envia pelo WhatsApp no dia e hora que você escolher">
              <CalendarClock className="w-4 h-4" /> Agendar envio
            </Button>
            <Button variant="outline" onClick={async () => (await salvar()) && toast.success("Apresentação salva.")} className="gap-2">
              <Check className="w-4 h-4" /> Salvar
            </Button>
            <span className="text-xs text-muted-foreground">O PDF não mostra o link do anúncio, o portal nem a rua. O endereço vai só no agendamento da visita.</span>
            {enviando && textoEnvio == null && <span className="w-full flex items-center gap-2 text-xs"><Loader2 className="w-3.5 h-3.5 animate-spin" /> {enviando}</span>}
            {agendarPdf && a && lead && <AgendarEnvioDialog aberto onFechar={() => setAgendarPdf(null)} lead={{ id: leadId, nome: lead.nome, telefone: lead.telefone }} textoInicial={textoAgendar} pdfPronto={{ blob: agendarPdf, nome: nomeArquivo(a, lead.nome || ""), titulo: a.titulo, apresentacaoId: agendarDe.current }} onAgendado={() => setTextoEnvio(null)} />}
            {textoEnvio != null && (
              <div className="w-full space-y-2 border-t pt-3">
                <p className="text-xs font-semibold">Vai o PDF da apresentação com este texto junto (para {lead?.nome || "o lead"}) · {textoEnvio.length}/1000</p>
                <Textarea value={textoEnvio} onChange={(e) => setTextoEnvio(e.target.value.slice(0, 1024))} rows={9} className="text-xs" />
                {enviando && <p className="flex items-center gap-2 text-xs"><Loader2 className="w-3.5 h-3.5 animate-spin" /> {enviando}</p>}
                <div className="flex gap-2 justify-end">
                  <Button variant="ghost" size="sm" disabled={!!enviando} onClick={() => setTextoEnvio(null)}>Cancelar</Button>
                  <Button size="sm" variant="outline" className="gap-1" disabled={!!enviando} onClick={abrirAgendamento}><CalendarClock className="w-3.5 h-3.5" /> Agendar</Button>
                  <Button size="sm" className="gap-1 bg-emerald-600 hover:bg-emerald-700 text-white" disabled={!!enviando} onClick={enviarAgora}><SendHorizonal className="w-3.5 h-3.5" /> Enviar PDF + texto</Button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {salvas.length > 0 && (
        <div className="rounded-xl border p-4">
          <div className="flex flex-wrap items-center gap-3 mb-2">
            <h2 className="font-semibold">Apresentações salvas ({salvas.length})</h2>
            <label className="ml-auto flex items-center gap-1.5 text-xs cursor-pointer select-none">
              <input type="checkbox" className="h-4 w-4 accent-[#013459]" checked={todasMarcadas} onChange={() => setMarcadas(todasMarcadas ? new Set() : new Set(salvas.map((x) => x.id)))} />
              Selecionar todas
            </label>
            {marcadas.size > 0 && (
              <Button size="sm" variant="outline" className="h-7 gap-1 text-red-600 border-red-300 hover:bg-red-50 dark:hover:bg-red-950/30" onClick={apagarMarcadas}>
                <Trash2 className="w-3.5 h-3.5" /> Excluir {marcadas.size === 1 ? "1 selecionada" : `${marcadas.size} selecionadas`}
              </Button>
            )}
          </div>
          <ul className="divide-y">
            {salvas.map((s) => (
              <li key={s.id} className={`flex items-center gap-3 py-2 text-sm ${marcadas.has(s.id) ? "bg-red-500/5" : ""}`}>
                <input type="checkbox" aria-label="Selecionar apresentação" className="h-4 w-4 shrink-0 accent-[#013459]" checked={marcadas.has(s.id)} onChange={() => alternarMarca(s.id)} />
                {s.dados?.fotos?.[0] && <img src={s.opcoes?.fotosEscolhidas?.[0] || s.dados.fotos[0].url} alt="" className="w-14 h-10 object-cover rounded" />}
                <button type="button" className="flex-1 text-left hover:underline min-w-0" onClick={() => abrirSalva(s)}>
                  <span className="font-medium">{tituloLimpo(s.titulo) || "Imóvel"}</span>
                  <span className="text-muted-foreground">
                    {s.opcoes?.cliente ? ` · ${s.opcoes.cliente}` : ""} · {new Date(s.updated_at).toLocaleDateString("pt-BR")}
                  </span>
                </button>
                <button type="button" className="text-muted-foreground hover:text-red-600" aria-label="Apagar apresentação" onClick={() => apagarSalva(s.id)}>
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Sua foto no PDF: puxa do WhatsApp na hora de gerar; dá para conferir aqui ou escolher uma do computador. */
function SuaFoto({ fone }: { fone: string }) {
  const [foto, setFoto] = useState<string | null>(() => fotoManual() || ultimaFotoWhatsApp());
  const [origem, setOrigem] = useState<string>(() => (fotoManual() ? "do computador" : ultimaFotoWhatsApp() ? "do WhatsApp" : ""));
  const [puxando, setPuxando] = useState(false);
  const puxar = async () => {
    setPuxando(true);
    const f = await pedirMinhaFoto(fone).catch(() => null);
    setPuxando(false);
    if (f) {
      salvarFotoManual(null);
      setFoto(f);
      setOrigem("do WhatsApp");
      toast.success("Peguei a sua foto do WhatsApp.");
    } else toast.error("Não consegui pegar a foto do WhatsApp.", { description: "Confira se o WhatsApp Web está aberto e o Inmovya Scale na versão 1.49.3. Ou escolha uma foto do computador." });
  };
  return (
    <div className="flex items-center gap-3 rounded-lg border p-2.5">
      {foto ? <img src={foto} alt="Sua foto" className="w-12 h-12 rounded-full object-cover" /> : <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center text-xs text-muted-foreground">sem foto</div>}
      <div className="flex-1 text-xs">
        <b className="block text-sm">Sua foto no PDF</b>
        <span className="text-muted-foreground">{foto ? `Foto ${origem}. Ao gerar o PDF eu puxo a mais nova do WhatsApp.` : "Ao gerar o PDF eu puxo a sua foto do WhatsApp."}</span>
        <div className="flex gap-3 mt-1">
          <button type="button" className="underline" onClick={puxar} disabled={puxando}>{puxando ? "puxando…" : "puxar do WhatsApp agora"}</button>
          <label className="underline cursor-pointer">
            escolher do computador
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const arq = e.target.files?.[0];
                if (!arq) return;
                try {
                  const f = await lerFotoDoArquivo(arq);
                  salvarFotoManual(f);
                  setFoto(f);
                  setOrigem("do computador");
                } catch (err: any) {
                  toast.error(err?.message || "Não consegui usar essa foto.");
                }
              }}
            />
          </label>
        </div>
      </div>
    </div>
  );
}

const rgbaHex = (hex: string, al: number) => {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((x) => x + x).join("") : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${al})`;
};

/** Miniatura de capa em cada tema + prévia ao vivo da apresentação inteira. */
function Previa({ a, o, cache, onTema, onMudar }: { a: Anuncio; o: Opcoes; cache: React.MutableRefObject<Map<string, FotoPronta>>; onTema: (t: string) => void; onMudar: (p: Partial<Opcoes>) => void }) {
  // edição página por página: ocultar, escrever um texto, pôr uma página nova depois
  const [escrevendo, setEscrevendo] = useState<{ id: string; texto: string } | null>(null);
  const [novaEd, setNovaEd] = useState<PaginaNova | null>(null);
  const nomes = useRef(new Map<string, string>());
  // modo edição: o corretor clica e escreve direto em qualquer página da prévia
  const [editandoTudo, setEditandoTudo] = useState(false);
  const quadro = useRef<HTMLIFrameElement>(null);
  const htmlOriginal = useRef("");
  const ligarEdicao = (ligar: boolean) => {
    const doc = quadro.current?.contentDocument;
    if (!doc) return;
    doc.designMode = ligar ? "on" : "off";
    if (ligar) {
      const st = doc.createElement("style");
      st.id = "estilo-edicao";
      st.textContent = ".pagina{outline:2px dashed rgba(245,165,36,.6);outline-offset:-2px}.pagina:focus-within{outline-color:#f5a524}";
      doc.head.appendChild(st);
    } else doc.getElementById("estilo-edicao")?.remove();
  };
  const mioloDe = (sec: Element) => {
    const c = sec.cloneNode(true) as HTMLElement;
    c.querySelectorAll(":scope > header.topo, :scope > footer.rodape").forEach((x) => x.remove());
    return c.innerHTML.trim();
  };
  const concluirEdicao = (salvar: boolean) => {
    const doc = quadro.current?.contentDocument;
    if (salvar && doc) {
      const antes = new Map<string, string>();
      new DOMParser().parseFromString(htmlOriginal.current, "text/html").querySelectorAll("section.pagina[data-id]").forEach((sec) => antes.set(sec.getAttribute("data-id")!, mioloDe(sec)));
      const edicoes = { ...(o.edicoes || {}) };
      let mudou = 0;
      doc.querySelectorAll("section.pagina[data-id]").forEach((sec) => {
        const id = sec.getAttribute("data-id")!;
        if (id.startsWith("nova-")) return;
        const agora = mioloDe(sec);
        if (agora !== antes.get(id)) { edicoes[id] = guardarEdicao(agora, cache.current); mudou++; }
      });
      if (mudou) { onMudar({ edicoes }); toast.success(mudou === 1 ? "Página editada e salva no material." : `${mudou} páginas editadas e salvas no material.`); }
      else toast.info("Nenhuma mudança nas páginas.");
    }
    ligarEdicao(false);
    setEditandoTudo(false);
    if (!salvar) setVersao((x) => x + 1); // volta ao que era
  };
  const desfazerEdicao = (id: string) => { const e = { ...(o.edicoes || {}) }; delete e[id]; onMudar({ edicoes: e }); };
  const [versao, setVersao] = useState(0);
  const [html, setHtml] = useState("");
  const [preparando, setPreparando] = useState(false);
  const [grande, setGrande] = useState(false);
  const [aberta, setAberta] = useState(false); // a prévia só aparece (e só é montada) quando o corretor pede
  const mostrar = aberta || grande;
  const caixa = useRef<HTMLDivElement>(null);
  const [largura, setLargura] = useState(600);
  const capa = o.fotosEscolhidas[0] || a.fotos[0]?.url || "";
  const temaAtual = o.tema || "azul";

  // ajusta as fotos escolhidas (tira as faixas) só uma vez e guarda
  useEffect(() => {
    const faltam = urlsParaPreparar(a, o).filter((u) => u && !cache.current.has(u));
    if (!faltam.length) return;
    let vivo = true;
    setPreparando(true);
    prepararFotos(faltam)
      .then((m) => {
        m.forEach((v, k) => cache.current.set(k, v));
        if (vivo) setVersao((x) => x + 1);
      })
      .catch(() => {})
      .finally(() => vivo && setPreparando(false));
    return () => {
      vivo = false;
    };
  }, [o.fotosEscolhidas, a.plantas, cache]);

  // monta a prévia com um pequeno atraso para não pesar enquanto digita
  useEffect(() => {
    if (!mostrar || editandoTudo) return;
    const t = setTimeout(() => {
      try {
        setHtml(htmlApresentacao(a, { ...o, corretorFoto: fotoManual() || ultimaFotoWhatsApp() || o.corretorFoto || null }, cache.current, { previa: true }));
      } catch {
        /* dados incompletos */
      }
    }, 450);
    return () => clearTimeout(t);
  }, [a, o, versao, cache, mostrar, editandoTudo]);

  useEffect(() => {
    const el = caixa.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setLargura(el.clientWidth));
    ro.observe(el);
    setLargura(el.clientWidth);
    return () => ro.disconnect();
  }, [grande, mostrar]);

  const LARG_PAG = 860; // 210 mm + margens, em px
  const escala = Math.min(grande ? 1 : 0.56, largura / LARG_PAG);
  // cada página A4 = 297 mm (1123 px) + 8 mm de espaço entre elas
  const alturaDoc = Math.ceil(((html.match(/<section class="pagina/g) || []).length || 1) * (1122.5 + 30.3) + 24);
  const alturaVisivel = grande ? window.innerHeight - 150 : 640;
  const paginas = useMemo(() => [...html.matchAll(/<section class="pagina[^"]*" data-id="([^"]+)" data-nome="([^"]*)"/g)].map((m) => ({ id: m[1], nome: m[2].replace(/&amp;/g, "&").replace(/&quot;/g, '"') })), [html]);
  paginas.forEach((p) => nomes.current.set(p.id, p.nome));
  const PASSO = 1122.52 + 30.24; // página A4 + espaço entre páginas, em px
  const ocultar = (id: string) => onMudar({ ocultas: [...new Set([...(o.ocultas || []), id])] });
  const mostrarDeNovo = (id: string) => onMudar({ ocultas: (o.ocultas || []).filter((x) => x !== id) });
  const salvarNota = () => {
    if (!escrevendo) return;
    const notas = { ...(o.notas || {}) };
    if (escrevendo.texto.trim()) notas[escrevendo.id] = escrevendo.texto; else delete notas[escrevendo.id];
    onMudar({ notas });
    setEscrevendo(null);
  };
  const salvarNova = () => {
    if (!novaEd) return;
    if (!novaEd.titulo.trim() && !novaEd.texto.trim() && !novaEd.imagem) return setNovaEd(null);
    const lista = o.novas || [];
    onMudar({ novas: lista.some((n) => n.id === novaEd.id) ? lista.map((n) => (n.id === novaEd.id ? novaEd : n)) : [...lista, novaEd] });
    setNovaEd(null);
  };
  const tirarNova = (id: string) => onMudar({ novas: (o.novas || []).filter((n) => n.id !== id && n.depois !== id).map((n) => n) });

  return (
    <div className={grande ? "fixed inset-0 z-50 bg-background/95 backdrop-blur p-4 md:p-6 flex flex-col gap-3" : "rounded-xl border p-4 space-y-3"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold flex items-center gap-2">
          <Eye className="w-4 h-4" /> Prévia da apresentação
          {preparando && (
            <span className="text-xs font-normal text-muted-foreground inline-flex items-center gap-1">
              <Loader2 className="w-3 h-3 animate-spin" /> ajustando as fotos…
            </span>
          )}
        </h2>
        <div className="flex gap-2">
          {mostrar && html && (editandoTudo ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => concluirEdicao(false)}>Cancelar</Button>
              <Button size="sm" className="gap-1.5" onClick={() => concluirEdicao(true)}><Check className="w-3.5 h-3.5" /> Concluir edição</Button>
            </>
          ) : (
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => { setEditandoTudo(true); ligarEdicao(true); }}>Editar páginas</Button>
          ))}
          {!grande && !editandoTudo && (
            <Button size="sm" variant={aberta ? "outline" : "default"} className="gap-1.5" onClick={() => setAberta((v) => !v)}>
              <Eye className="w-3.5 h-3.5" /> {aberta ? "Fechar prévia" : "Abrir prévia"}
            </Button>
          )}
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setGrande((g) => !g)}>
            {grande ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />} {grande ? "Fechar tela cheia" : "Tela cheia"}
          </Button>
        </div>
      </div>

      <div className="flex gap-3 overflow-x-auto pb-1">
        {TEMAS.map((t) => {
          const ativo = temaAtual === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onTema(t.id)}
              title={`Tema ${t.nome}`}
              className={`group shrink-0 text-left rounded-xl p-1 transition ${ativo ? "ring-2 ring-amber-400 bg-amber-400/10" : "hover:bg-muted"}`}
            >
              <div
                className="relative w-[92px] h-[130px] rounded-lg overflow-hidden shadow-md bg-slate-700 bg-cover bg-center"
                style={{ backgroundImage: capa ? `url("${cache.current.get(capa)?.src || capa}")` : undefined }}
              >
                <div className="absolute inset-0" style={{ background: `linear-gradient(180deg, ${rgbaHex(t.p, 0.45)} 0%, ${rgbaHex(t.p, 0)} 25%, ${rgbaHex(t.p, 0.9)} 72%, ${t.p} 100%)` }} />
                <div className="absolute inset-[4px] rounded border border-white/30" />
                <div className="absolute left-2 right-2 bottom-2 text-white">
                  <div className="h-[2px] w-5 mb-1 rounded" style={{ background: t.d }} />
                  <div className="text-[9px] leading-tight font-bold line-clamp-2" style={{ fontFamily: t.titulo }}>
                    {a.titulo || "Seu imóvel"}
                  </div>
                  {a.preco ? <div className="text-[8px] mt-0.5 opacity-90">{brl0(a.preco)}</div> : null}
                </div>
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-xs px-0.5">
                <span className="w-2.5 h-2.5 rounded-full" style={{ background: t.p }} />
                <span className="w-2.5 h-2.5 rounded-full -ml-1" style={{ background: t.d }} />
                <span className={ativo ? "font-semibold" : ""}>{t.nome}</span>
              </div>
            </button>
          );
        })}
      </div>

      {mostrar && editandoTudo && (
        <div className="rounded-lg border border-amber-400/60 bg-amber-400/10 p-2 text-xs leading-relaxed">
          <b>Modo edição.</b> Clique em qualquer texto de qualquer página e escreva. Para tirar algo, selecione e apague; para acrescentar, clique onde quer e digite (Enter abre uma linha nova). Ctrl+Z desfaz. No fim, clique em <b>Concluir edição</b>.
        </div>
      )}
      {mostrar ? (<>
      <div ref={caixa} className={`rounded-lg bg-slate-200 dark:bg-slate-800 overflow-y-auto overflow-x-hidden ${grande ? "flex-1" : ""}`} style={grande ? undefined : { height: alturaVisivel }}>
        {html ? (
          <div className="relative" style={{ width: LARG_PAG * escala, marginLeft: Math.max(0, (largura - LARG_PAG * escala) / 2) }}>
          <iframe
            ref={quadro}
            title="Prévia da apresentação"
            srcDoc={html}
            onLoad={() => { htmlOriginal.current = html; if (editandoTudo) ligarEdicao(true); }}
            sandbox="allow-same-origin"
            style={{ width: LARG_PAG, height: alturaDoc, border: 0, transform: `scale(${escala})`, transformOrigin: "top left", display: "block", marginBottom: -alturaDoc * (1 - escala) }}
          />
          {!editandoTudo && paginas.map((pg, i) => {
            const nova = (o.novas || []).find((n) => n.id === pg.id);
            const escuro = pg.id === "capa" || pg.id === "fim";
            return (
              <div key={pg.id} className="absolute flex flex-col items-end gap-1" style={{ top: i * PASSO * escala + 6, right: 33 * escala + 6 }}>
                <div className="flex gap-1 rounded-md bg-black/70 backdrop-blur px-1 py-0.5 shadow">
                  {o.edicoes?.[pg.id] && <button type="button" title="Voltar esta página ao texto automático" className="text-[11px] text-amber-300 px-1.5 py-0.5 rounded hover:bg-white/20" onClick={() => desfazerEdicao(pg.id)}>Editada · desfazer</button>}
                  {nova ? (
                    <>
                      <button type="button" className="text-[11px] text-white px-1.5 py-0.5 rounded hover:bg-white/20" onClick={() => setNovaEd({ ...nova })}>Editar</button>
                      <button type="button" className="text-[11px] text-white px-1.5 py-0.5 rounded hover:bg-white/20" onClick={() => tirarNova(nova.id)}>Excluir</button>
                    </>
                  ) : (
                    <>
                      {!escuro && <button type="button" title="Escrever um texto nesta página" className="text-[11px] text-white px-1.5 py-0.5 rounded hover:bg-white/20" onClick={() => setEscrevendo({ id: pg.id, texto: o.notas?.[pg.id] || "" })}>{o.notas?.[pg.id] ? "Editar texto" : "Escrever"}</button>}
                      <button type="button" title="Tirar esta página do material" className="text-[11px] text-white px-1.5 py-0.5 rounded hover:bg-white/20" onClick={() => ocultar(pg.id)}>Ocultar</button>
                    </>
                  )}
                  <button type="button" title="Adicionar uma página depois desta" className="text-[11px] text-white px-1.5 py-0.5 rounded hover:bg-white/20" onClick={() => setNovaEd({ id: `nova-${Date.now()}`, depois: pg.id, titulo: "", texto: "", imagem: null })}>+ Página</button>
                </div>
                {escrevendo?.id === pg.id && (
                  <div className="w-72 rounded-lg border bg-background p-2 shadow-xl space-y-2">
                    <div className="text-xs font-medium">Texto nesta página: {pg.nome}</div>
                    <Textarea autoFocus value={escrevendo.texto} onChange={(e) => setEscrevendo({ ...escrevendo, texto: e.target.value })} rows={4} placeholder="Escreva o que quiser que o cliente leia nesta página" className="text-xs" />
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEscrevendo(null)}>Cancelar</Button>
                      <Button size="sm" className="h-7 text-xs" onClick={salvarNota}>Salvar</Button>
                    </div>
                  </div>
                )}
                {novaEd && (novaEd.depois === pg.id && !(o.novas || []).some((n) => n.id === novaEd.id) || novaEd.id === pg.id) && (
                  <div className="w-80 rounded-lg border bg-background p-2 shadow-xl space-y-2">
                    <div className="text-xs font-medium">{novaEd.id === pg.id ? "Editar página" : `Nova página depois de: ${pg.nome}`}</div>
                    <Input value={novaEd.titulo} onChange={(e) => setNovaEd({ ...novaEd, titulo: e.target.value })} placeholder="Título da página" className="h-8 text-sm" />
                    <Textarea value={novaEd.texto} onChange={(e) => setNovaEd({ ...novaEd, texto: e.target.value })} rows={4} placeholder="Texto (opcional)" className="text-xs" />
                    <div className="flex items-center gap-2">
                      <label className="inline-flex items-center gap-1 text-xs border rounded-md px-2 h-7 cursor-pointer hover:bg-muted">
                        <ImagePlus className="w-3.5 h-3.5" /> {novaEd.imagem ? "Trocar imagem" : "Imagem (opcional)"}
                        <input type="file" accept="image/*" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { try { const img = await lerImagemExtra(f); setNovaEd((x) => (x ? { ...x, imagem: img } : x)); } catch { toast.error("Não consegui abrir essa imagem."); } } }} />
                      </label>
                      {novaEd.imagem && <button type="button" className="text-xs text-muted-foreground hover:text-destructive" onClick={() => setNovaEd({ ...novaEd, imagem: null })}>tirar imagem</button>}
                    </div>
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setNovaEd(null)}>Cancelar</Button>
                      <Button size="sm" className="h-7 text-xs" onClick={salvarNova}>Salvar página</Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          </div>
        ) : (
          <div className="h-full flex items-center justify-center text-sm text-muted-foreground gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Montando a prévia…
          </div>
        )}
      </div>
      {(o.ocultas || []).length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">Páginas ocultas:</span>
          {(o.ocultas || []).map((id) => (
            <button key={id} type="button" className="rounded-full border px-2 py-0.5 hover:bg-muted" title="Mostrar de novo" onClick={() => mostrarDeNovo(id)}>
              {nomes.current.get(id) || id} · mostrar
            </button>
          ))}
        </div>
      )}
      </>) : (
        <button type="button" onClick={() => setAberta(true)} className="w-full rounded-lg border border-dashed py-6 text-sm text-muted-foreground hover:bg-muted flex items-center justify-center gap-2">
          <Eye className="w-4 h-4" /> Clique para abrir a prévia da apresentação
        </button>
      )}
    </div>
  );
}
