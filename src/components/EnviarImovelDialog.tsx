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
import { CalendarClock, Check, Download, ExternalLink, Eye, Loader2, Maximize2, SendHorizonal, Star } from "lucide-react";
import { AgendarEnvioDialog } from "@/components/AgendarEnvio";
import { FotoLead } from "@/components/FotoLead";
import { brl0 } from "@/lib/fluxoObra";
import { abrirPdf, lerAnuncio, opcoesPadrao, textoAbertura, type Anuncio, type Opcoes } from "@/lib/apresentacaoImovel";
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

            {/* páginas do comparativo de mercado no material (liga/desliga sem abrir o editor completo) */}
            <div className="rounded-xl border p-3 space-y-2">
              <p className="text-xs font-semibold">Comparativo de mercado no material</p>
              <label className="flex items-center justify-between gap-2 text-xs">
                <span>Compra <span className="text-muted-foreground">· {(a.comparaveis || []).length ? `${(a.comparaveis || []).length} ${(a.comparaveis || []).length === 1 ? "imóvel" : "imóveis"} à venda` : "nenhum parecido à venda"}</span></span>
                <Switch checked={o.mostrarComparaveis !== false && !!(a.comparaveis || []).length} disabled={!(a.comparaveis || []).length} onCheckedChange={(v) => mudarO({ mostrarComparaveis: v })} />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs">
                <span>Aluguel <span className="text-muted-foreground">· {(a.alugueis || []).length ? `${(a.alugueis || []).length} ${(a.alugueis || []).length === 1 ? "imóvel" : "imóveis"} para alugar` : "nenhum parecido para alugar"}</span></span>
                <Switch checked={o.mostrarAlugueis !== false && !!(a.alugueis || []).length} disabled={!(a.alugueis || []).length} onCheckedChange={(v) => mudarO({ mostrarAlugueis: v })} />
              </label>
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
