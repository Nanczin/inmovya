// "Criar e enviar a apresentação" direto do Copiloto: lê o anúncio, monta a apresentação (PDF) e o texto
// com cada especificação do imóvel, você revisa e envia pelo WhatsApp (OpenWA). Nada sai sem você apertar Enviar.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useLeads } from "@/context/LeadsContext";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { CalendarClock, Check, Download, ExternalLink, Eye, Loader2, Maximize2, RefreshCw, SendHorizonal, Star } from "lucide-react";
import { AgendarEnvioDialog } from "@/components/AgendarEnvio";
import { FotoLead } from "@/components/FotoLead";
import { brl0 } from "@/lib/fluxoObra";
import { abrirPdf, juntarComparaveis, lerAnuncio, opcoesPadrao, pesquisarRegiao, textoAbertura, tituloLimpo, type Anuncio, type Opcoes } from "@/lib/apresentacaoImovel";
import { baixarBlob, fichaDoImovel, gerarPdfApresentacao, guardarPdf, nomeArquivo } from "@/lib/enviarApresentacao";
import { confirmar } from "@/lib/confirmar";

const db = supabase as any;
const num = (v: string) => { const t = v.replace(/\./g, "").replace(",", ".").replace(/[^\d.]/g, ""); return t === "" ? null : Number(t); };
function Campo({ r, v, on, suf }: { r: string; v: number | null | undefined; on: (n: number | null) => void; suf?: string }) {
  return (
    <label className="block text-[11px]"><span className="text-muted-foreground">{r}</span>
      <div className="relative"><Input defaultValue={v ?? ""} onBlur={(e) => on(num(e.target.value))} className="h-8 text-xs pr-8" inputMode="decimal" />{suf && <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">{suf}</span>}</div>
    </label>
  );
}

type LeadMin = { id: string; nome?: string | null; telefone?: string | null };

export function EnviarImovelDialog({ aberto, onFechar, link, lead: leadInicial, onAbrirEditor }: { aberto: boolean; onFechar: () => void; link: string; lead?: LeadMin | null; onAbrirEditor?: (link: string, leadId?: string | null) => void }) {
  const { leads } = useLeads();
  const [a, setA] = useState<Anuncio | null>(null);
  const [o, setO] = useState<Opcoes | null>(null);
  const [erro, setErro] = useState("");
  const [lead, setLead] = useState<LeadMin | null>(leadInicial || null);
  const [busca, setBusca] = useState("");
  const [texto, setTexto] = useState("");
  const [mexeuTexto, setMexeuTexto] = useState(false);
  const [etapa, setEtapa] = useState(""); // andamento do envio
  const [pdf, setPdf] = useState<Blob | null>(null);
  const [agendarPdf, setAgendarPdf] = useState<Blob | null>(null);

  useEffect(() => {
    if (!aberto || !link) return;
    setA(null); setO(null); setErro(""); setPdf(null); setMexeuTexto(false); setLead(leadInicial || null);
    lerAnuncio(link)
      .then((d) => {
        setA(d);
        setO(opcoesPadrao(d, leadInicial?.nome || "", "investimento"));
      })
      .catch((e) => setErro(e?.message || "Não consegui ler o anúncio."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, link]);

  // o texto acompanha as especificações até você editar à mão
  useEffect(() => {
    if (a && o && !mexeuTexto) setTexto(fichaDoImovel(a, o, lead?.nome || ""));
  }, [a, o, lead?.nome, mexeuTexto]);

  const sugestoes = useMemo(() => {
    const b = busca.trim().toLowerCase();
    if (b.length < 2) return [];
    const dig = b.replace(/\D/g, "");
    return leads.filter((l) => l.nome?.toLowerCase().includes(b) || (dig.length >= 4 && String(l.telefone || "").replace(/\D/g, "").includes(dig))).slice(0, 5);
  }, [leads, busca]);

  const mudarA = (p: Partial<Anuncio>) => { setA((x) => (x ? { ...x, ...p } : x)); setPdf(null); };
  // o anúncio pode marcar o bairro errado (ex.: diz Itaim Bibi e é Brooklin): corrige e refaz título, abertura, região e comparativo
  const [refazendo, setRefazendo] = useState(false);
  const refazerBuscas = async (base: Anuncio) => {
    setRefazendo(true);
    try {
      const d: Anuncio = { ...base, centro: null, perto: [], pertoMetro: false, comparaveis: [], alugueis: [], mercado: null } as any;
      await Promise.all([juntarComparaveis(d), pesquisarRegiao(d)]);
      setA((x) => (x ? { ...x, centro: d.centro || null, perto: d.perto || [], pertoMetro: !!d.pertoMetro, comparaveis: d.comparaveis || [], alugueis: d.alugueis || [], mercado: d.mercado || null } : x));
      setPdf(null);
    } finally { setRefazendo(false); }
  };
  const trocarBairro = async (novo: string) => {
    const b = novo.trim();
    if (!a || !o || !b || b === a.bairro) return;
    const antes = a.bairro;
    const titulo = antes && a.titulo?.includes(antes) ? tituloLimpo(a.titulo.split(antes).join(b)) : a.titulo;
    const nova: Anuncio = { ...a, bairro: b, titulo };
    setA(nova);
    if (o.abertura === textoAbertura(a, o.cliente, o.objetivo)) mudarO({ abertura: textoAbertura(nova, o.cliente, o.objetivo) });
    await refazerBuscas(nova);
  };
  const mudarO = (p: Partial<Opcoes>) => { setO((x) => (x ? { ...x, ...p } : x)); setPdf(null); };
  const escolherLead = (l: LeadMin) => {
    setLead(l); setBusca(""); setPdf(null);
    if (a && o) mudarO({ cliente: l.nome || "", abertura: textoAbertura(a, l.nome || "", o.objetivo) });
  };
  const alternarFoto = (url: string) => {
    if (!o) return;
    const tem = o.fotosEscolhidas.includes(url);
    mudarO({ fotosEscolhidas: tem ? o.fotosEscolhidas.filter((u) => u !== url) : [...o.fotosEscolhidas, url].slice(0, 30) });
  };

  const garantirPdf = async () => {
    if (pdf) return pdf;
    const b = await gerarPdfApresentacao(a!, { ...o!, cliente: lead?.nome || o!.cliente }, setEtapa);
    setPdf(b);
    return b;
  };

  const registrar = async (como: string) => {
    if (!a || !o) return;
    await db.from("apresentacoes_imovel").insert({ link, lead_id: lead?.id || null, titulo: a.titulo, dados: a, opcoes: { ...o, corretorFoto: null }, updated_at: new Date().toISOString() }).then(() => {}, () => {});
    if (lead?.id) await db.from("lead_timeline").insert({ lead_id: lead.id, type: "note", title: `Apresentação de imóvel ${como}`, description: `${a.titulo || "Imóvel"}${a.preco ? ` · ${brl0(a.preco)}` : ""}`, author: "Copiloto" }).then(() => {}, () => {});
  };

  const enviar = async () => {
    if (!a || !o) return;
    if (!lead?.telefone) return toast.error("Escolha o lead (com telefone) que vai receber.");
    if (!o.fotosEscolhidas.length) return toast.error("Escolha pelo menos uma foto (a capa).");
    if (!(await confirmar(`Enviar para ${lead.nome || "o lead"} pelo WhatsApp:\n• a apresentação em PDF\n• o texto com as especificações (vai junto, como legenda)\n\nPosso enviar?`, { ok: "Enviar", titulo: "Enviar apresentação", perigo: false }))) return;
    const { enviarMidiaPorUrl, esperaParaEnviar, statusOpenWA } = await import("@/lib/openwa");
    try {
      const st = await statusOpenWA();
      if (!st.ligado || st.status !== "ready") {
        // sem OpenWA: baixa o PDF e copia o texto para enviar à mão
        const b = await garantirPdf();
        baixarBlob(b, nomeArquivo(a, lead.nome || ""));
        await navigator.clipboard.writeText(texto).catch(() => {});
        await registrar("baixada");
        setEtapa("");
        toast.info("O WhatsApp não está conectado: baixei o PDF e copiei o texto. É só anexar no WhatsApp e colar.");
        return;
      }
      const falta = esperaParaEnviar();
      if (falta > 0) {
        setEtapa(`Aguardando o tempo entre envios (${Math.ceil(falta / 1000)} s)…`);
        await new Promise((ok) => setTimeout(ok, falta + 500));
      }
      const b = await garantirPdf();
      setEtapa("Guardando o PDF…");
      const g = await guardarPdf(b, a, lead.nome || "");
      setEtapa("Enviando pelo WhatsApp…");
      const { enviarPdfOuLink } = await import("@/lib/enviarApresentacao");
      const como = await enviarPdfOuLink(lead.telefone, g, texto, b, setEtapa);
      if (como === "link") toast.info("O WhatsApp não aceitou o arquivo, então foi o texto com o link do PDF.");
      await registrar("enviada pelo WhatsApp");
      toast.success(`Apresentação enviada para ${lead.nome || "o lead"}.`);
      window.dispatchEvent(new CustomEvent("inmovya:dados-mudaram"));
      onFechar();
    } catch (e: any) {
      toast.error(e?.message || "Não consegui enviar.");
    } finally {
      setEtapa("");
    }
  };

  const baixar = async () => {
    try {
      const b = await garantirPdf();
      baixarBlob(b, nomeArquivo(a!, lead?.nome || ""));
      await registrar("baixada");
    } catch (e: any) {
      toast.error(e?.message || "Não consegui gerar o PDF.");
    } finally {
      setEtapa("");
    }
  };

  // agendar: gera o PDF agora (pronto) e marca o dia e a hora do envio
  const prepararAgendamento = async () => {
    if (!a || !o) return;
    if (!lead?.telefone) return toast.error("Escolha o lead (com telefone) que vai receber.");
    if (!o.fotosEscolhidas.length) return toast.error("Escolha pelo menos uma foto (a capa).");
    try {
      const b = await garantirPdf();
      setAgendarPdf(b);
    } catch (e: any) {
      toast.error(e?.message || "Não consegui gerar o PDF.");
    } finally {
      setEtapa("");
    }
  };
  const ocupado = !!etapa;
  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && !ocupado && onFechar()}>
      <DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Apresentação do imóvel</DialogTitle>
          <DialogDescription>Confira as especificações, escolha as fotos e envie o PDF com o texto pelo WhatsApp. Sem link do anúncio e sem rua.</DialogDescription>
        </DialogHeader>
        {erro ? <p className="text-sm text-red-600">{erro}</p> : !a || !o ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground py-8 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Lendo o anúncio…</div>
        ) : (
          <div className="space-y-4 text-sm">
            {/* para quem */}
            <div className="rounded-xl border p-3 space-y-2">
              <p className="text-xs font-semibold">Para quem</p>
              {lead ? (
                <div className="flex items-center gap-2">{lead.id && <FotoLead leadId={lead.id} nome={lead.nome} tamanho={28} />}<b>{lead.nome || "Número avulso"}</b><span className="text-xs text-muted-foreground">{lead.telefone || "sem telefone"}</span><button className="ml-auto text-xs underline" onClick={() => setLead(null)}>trocar</button></div>
              ) : (
                <div className="relative">
                  <Input placeholder="Digite o nome ou telefone do lead" value={busca} onChange={(e) => setBusca(e.target.value)} className="h-8 text-xs" />
                  {busca.replace(/\D/g, "").length >= 10 && (
                    <button className="mt-1 text-xs underline" onClick={() => { const d = busca.replace(/\D/g, ""); setLead({ id: "", nome: "", telefone: d }); setBusca(""); }}>Enviar para o número {busca} (sem lead)</button>
                  )}
                  {!!sugestoes.length && (
                    <div className="absolute z-10 mt-1 w-full rounded-lg border bg-background shadow">
                      {sugestoes.map((l) => <button key={l.id} className="flex w-full items-center gap-2 px-2 py-1.5 text-xs hover:bg-muted" onClick={() => escolherLead(l)}><FotoLead leadId={l.id} nome={l.nome} tamanho={20} />{l.nome} <span className="text-muted-foreground">{l.telefone}</span></button>)}
                    </div>
                  )}
                </div>
              )}
              <div className="flex gap-1.5">
                {(["investimento", "moradia"] as const).map((ob) => (
                  <button key={ob} onClick={() => mudarO({ objetivo: ob, abertura: textoAbertura(a, lead?.nome || "", ob) })} className={`rounded-full border px-3 py-1 text-xs ${o.objetivo === ob ? "bg-[#013459] text-white border-[#013459]" : "hover:bg-muted"}`}>{ob === "investimento" ? "Investimento" : "Moradia"}</button>
                ))}
              </div>
            </div>

            {/* especificações */}
            <div className="rounded-xl border p-3 space-y-2">
              <div className="flex items-center gap-2"><p className="text-xs font-semibold">Especificações do imóvel {a.bairro ? `· ${a.bairro}` : ""}</p>
                <a href={link} target="_blank" rel="noreferrer" title="Só para você (não mande ao cliente)" className="ml-auto inline-flex items-center gap-1 text-[11px] underline text-muted-foreground"><ExternalLink className="w-3 h-3" /> Ver no {a.fonte || "anúncio"}</a></div>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2" key={`${a.titulo}-${a.preco}`}>
                <label className="block text-[11px] col-span-2"><span className="text-muted-foreground">Bairro (região)</span><Input defaultValue={a.bairro} key={`b-${a.bairro}`} onBlur={(e) => trocarBairro(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} className="h-8 text-xs" /></label>
                <Campo r="Valor" v={a.preco} on={(n) => mudarA({ preco: n })} suf="R$" />
                <Campo r="Área" v={a.area} on={(n) => mudarA({ area: n })} suf="m²" />
                <Campo r="Dormitórios" v={a.quartos} on={(n) => mudarA({ quartos: n })} />
                <Campo r="Suítes" v={a.suites} on={(n) => mudarA({ suites: n })} />
                <Campo r="Banheiros" v={a.banheiros} on={(n) => mudarA({ banheiros: n })} />
                <Campo r="Vagas" v={a.vagas} on={(n) => mudarA({ vagas: n })} />
                <Campo r="Condomínio" v={a.condominio} on={(n) => mudarA({ condominio: n })} suf="R$" />
                <Campo r="IPTU (mês)" v={a.iptu} on={(n) => mudarA({ iptu: n })} suf="R$" />
                {o.objetivo === "investimento" && <Campo r="Aluguel estimado" v={o.aluguel} on={(n) => mudarO({ aluguel: n || 0 })} suf="R$" />}
                <Campo r="Entrada" v={o.entradaPct} on={(n) => mudarO({ entradaPct: n || 0 })} suf="%" />
                <label className="block text-[11px] col-span-2"><span className="text-muted-foreground">Andar</span><Input defaultValue={a.andar} onBlur={(e) => mudarA({ andar: e.target.value })} className="h-8 text-xs" /></label>
              </div>
              {(!!a.comodidades?.length || !!a.lazer?.length) && <p className="text-[11px] text-muted-foreground">✨ {[...(a.comodidades || []), ...(a.lazer || [])].slice(0, 12).join(" · ")}</p>}
            </div>

            {/* comparativo de mercado: resultado, liga/desliga e tirar imóvel, sem abrir o editor completo */}
            <div className="rounded-xl border p-3 space-y-2">
              <div className="flex items-center gap-2">
                <p className="text-xs font-semibold flex-1">Comparativo de mercado no material</p>
                <button type="button" disabled={refazendo} onClick={() => refazerBuscas(a)} className="inline-flex items-center gap-1 text-[11px] underline text-muted-foreground disabled:opacity-50">
                  {refazendo ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} buscar de novo
                </button>
              </div>
              {a.mercado?.rendaP50 ? <p className="text-[11px] text-muted-foreground">Aluguel na região: {(a.mercado.rendaP25! * 100).toFixed(2).replace(".", ",")}% a {(a.mercado.rendaP75! * 100).toFixed(2).replace(".", ",")}% ao mês{a.mercado.aluguelP50 ? ` · aluguel típico ${brl0(a.mercado.aluguelP50)}` : ""}</p> : null}
              {([["comparaveis", "Compra", "mostrarComparaveis", "à venda"], ["alugueis", "Aluguel", "mostrarAlugueis", "para alugar"]] as const).map(([campo, rotulo, chave, onde]) => {
                const lista = (a[campo] || []) as any[];
                const ligado = (o as any)[chave] !== false && !!lista.length;
                return (
                  <div key={campo} className="space-y-1.5">
                    <label className="flex items-center justify-between gap-2 text-xs">
                      <span><b>{rotulo}</b> <span className="text-muted-foreground">· {lista.length ? `${lista.length} ${lista.length === 1 ? "imóvel" : "imóveis"} ${onde}` : `nenhum parecido ${onde}`}</span></span>
                      <Switch checked={ligado} disabled={!lista.length} onCheckedChange={(v) => mudarO({ [chave]: v } as any)} />
                    </label>
                    {ligado && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                        {lista.map((x, k) => (
                          <div key={k} className="relative rounded-lg border overflow-hidden text-[11px]">
                            {x.foto && <img src={x.foto} alt="" loading="lazy" className="w-full h-14 object-cover" />}
                            <button type="button" title="Tirar do material" onClick={() => mudarA({ [campo]: lista.filter((_, n) => n !== k) } as any)} className="absolute top-1 right-1 rounded-full bg-black/60 text-white w-5 h-5 text-xs leading-none">×</button>
                            <div className="p-1.5">
                              <b className="block truncate">{x.titulo}</b>
                              <span className="block">{campo === "alugueis" ? `${brl0(x.aluguel || 0)}/mês` : brl0(x.preco)}{x.area ? ` · ${Math.round(x.area)} m²` : ""}</span>
                              <span className="block text-muted-foreground truncate">{x.situacao || ""}{x.mobiliado === true ? " · mobiliado" : ""}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* fotos */}
            <div className="rounded-xl border p-3 space-y-2">
              <p className="text-xs font-semibold">Fotos da apresentação ({o.fotosEscolhidas.length}) · a ⭐ é a capa</p>
              <div className="grid grid-cols-6 gap-1.5 max-h-44 overflow-y-auto">
                {a.fotos.slice(0, 36).map((f) => {
                  const i = o.fotosEscolhidas.indexOf(f.url);
                  return (
                    <button key={f.url} onClick={() => alternarFoto(f.url)} className={`relative aspect-square overflow-hidden rounded-md border-2 ${i >= 0 ? "border-[#013459]" : "border-transparent opacity-60"}`}>
                      <img src={f.url} alt="" loading="lazy" className="h-full w-full object-cover" />
                      {i === 0 ? <Star className="absolute top-0.5 left-0.5 w-3.5 h-3.5 fill-amber-400 text-amber-400" /> : i > 0 ? <Check className="absolute top-0.5 left-0.5 w-3.5 h-3.5 text-white drop-shadow" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* texto */}
            <div className="rounded-xl border p-3 space-y-2">
              <div className="flex items-center"><p className="text-xs font-semibold">Texto que vai junto ({texto.length}/1000)</p>{mexeuTexto && <button className="ml-auto text-xs underline" onClick={() => setMexeuTexto(false)}>refazer pelo imóvel</button>}</div>
              <Textarea value={texto} onChange={(e) => { setTexto(e.target.value.slice(0, 1024)); setMexeuTexto(true); }} rows={10} className="text-xs" />
            </div>

            {etapa && <p className="flex items-center gap-2 text-xs text-[#013459] dark:text-sky-300"><Loader2 className="w-3.5 h-3.5 animate-spin" /> {etapa}</p>}
            <div className="flex flex-wrap gap-2 justify-end">
              {onAbrirEditor && <Button variant="ghost" size="sm" className="gap-1" disabled={ocupado} onClick={() => onAbrirEditor(link, lead?.id)}><Maximize2 className="w-3.5 h-3.5" /> Editor completo</Button>}
              <Button variant="outline" size="sm" className="gap-1" disabled={ocupado} onClick={() => abrirPdf(a, { ...o, cliente: lead?.nome || o.cliente }).then((ok) => !ok && toast.error("Libere pop-ups para ver a prévia."))}><Eye className="w-3.5 h-3.5" /> Ver</Button>
              <Button variant="outline" size="sm" className="gap-1" disabled={ocupado} onClick={baixar}><Download className="w-3.5 h-3.5" /> Baixar PDF</Button>
              <Button variant="outline" size="sm" className="gap-1" disabled={ocupado || !lead?.telefone} title="Gera o PDF agora e envia no dia e hora que você escolher" onClick={prepararAgendamento}><CalendarClock className="w-3.5 h-3.5" /> Agendar envio</Button>
              <Button size="sm" className="gap-1 bg-emerald-600 hover:bg-emerald-700 text-white" disabled={ocupado || !lead?.telefone} onClick={enviar}><SendHorizonal className="w-3.5 h-3.5" /> Enviar pelo WhatsApp</Button>
            </div>
            {agendarPdf && lead && <AgendarEnvioDialog aberto onFechar={() => setAgendarPdf(null)} lead={lead} textoInicial={texto} pdfPronto={{ blob: agendarPdf, nome: nomeArquivo(a, lead.nome || ""), titulo: a.titulo }} onAgendado={() => { registrar("agendada"); onFechar(); }} />}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
