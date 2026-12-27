// Agendar envio (mensagem e/ou apresentação em PDF pronta) + lista dos envios agendados + o "motor" que envia na hora.
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { CalendarClock, Eye, FileText, Loader2, Pencil, RotateCcw, SendHorizonal, X } from "lucide-react";
import { FotoLead } from "@/components/FotoLead";
import { confirmar } from "@/lib/confirmar";
import { agendarEnvio, cancelarAgendado, editarAgendado, horariosRapidos, linkDoPdf, listarAgendados, MUDOU_AGENDA, paraCampo, processarAgendados, remarcarAgendado, type EnvioAgendado } from "@/lib/agendamentos";

const db = supabase as any;
type LeadMin = { id?: string | null; nome?: string | null; telefone?: string | null };
type PdfPronto = { blob: Blob; nome: string; titulo?: string };
const dataHora = (d: Date | string) => new Date(d).toLocaleString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Janela para agendar: texto, dia e hora, e a apresentação em PDF (já pronta ou escolhida entre as salvas do lead). */
export function AgendarEnvioDialog({ aberto, onFechar, lead, textoInicial = "", pdfPronto = null, onAgendado, envio }: { aberto: boolean; onFechar: () => void; lead: LeadMin; textoInicial?: string; pdfPronto?: PdfPronto | null; onAgendado?: () => void; envio?: EnvioAgendado | null }) {
  const editando = !!envio;
  const [texto, setTexto] = useState(textoInicial);
  const [quando, setQuando] = useState(() => paraCampo(horariosRapidos()[0]?.quando || new Date(Date.now() + 3600000)));
  const [salvas, setSalvas] = useState<{ id: string; titulo: string | null; dados: any; opcoes: any; updated_at: string }[]>([]);
  const [escolhida, setEscolhida] = useState<string>("");
  const [etapa, setEtapa] = useState("");
  useEffect(() => {
    if (!aberto) return;
    setTexto(envio ? envio.texto : textoInicial);
    setEscolhida(envio?.pdf_caminho ? "__manter" : "");
    setQuando(envio ? paraCampo(new Date(Math.max(new Date(envio.quando).getTime(), Date.now() + 120000))) : paraCampo(horariosRapidos()[0]?.quando || new Date(Date.now() + 3600000)));
    if (!pdfPronto && lead.id) {
      db.from("apresentacoes_imovel").select("id, titulo, dados, opcoes, updated_at").eq("lead_id", lead.id).order("updated_at", { ascending: false }).limit(10).then(({ data }: any) => setSalvas(data || []));
    } else setSalvas([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);
  const agendar = async () => {
    const d = new Date(quando);
    if (!quando || isNaN(d.getTime())) return toast.error("Escolha o dia e a hora.");
    if (d.getTime() < Date.now() + 60000) return toast.error("Escolha um horário daqui a pelo menos 1 minuto.");
    if (!lead.telefone) return toast.error("Esse lead não tem telefone.");
    const ap = salvas.find((x) => x.id === escolhida);
    const manter = editando && escolhida === "__manter";
    const vaiPdf = pdfPronto || ap || manter;
    if (!texto.trim() && !vaiPdf) return toast.error("Escreva a mensagem ou escolha a apresentação.");
    if (editando && !(await confirmar(`Salvar as mudanças do envio para ${lead.nome || lead.telefone}?\nVai sair ${dataHora(d)}${vaiPdf ? ", com a apresentação em PDF" : ", só com a mensagem"}.`, { ok: "Salvar", titulo: "Editar envio agendado", perigo: false }))) return;
    if (!editando && !(await confirmar(`Agendar para ${dataHora(d)}, para ${lead.nome || lead.telefone}:\n${vaiPdf ? "• a apresentação em PDF\n" : ""}${texto.trim() ? "• a mensagem que você escreveu\n" : ""}\nO Inmovya precisa estar aberto no PC com o OpenWA ligado nessa hora (se estiver fechado, sai assim que você abrir).`, { ok: "Agendar", titulo: "Agendar envio", perigo: false }))) return;
    try {
      let pdf: PdfPronto | null = pdfPronto;
      if (!pdf && ap) {
        setEtapa("Gerando o PDF da apresentação…");
        const { gerarPdfApresentacao, nomeArquivo } = await import("@/lib/enviarApresentacao");
        const blob = await gerarPdfApresentacao(ap.dados, { ...ap.opcoes, cliente: lead.nome || ap.opcoes?.cliente || "" }, setEtapa);
        pdf = { blob, nome: nomeArquivo(ap.dados, lead.nome || ""), titulo: ap.titulo || ap.dados?.titulo };
      }
      if (editando && envio) {
        setEtapa("Salvando…");
        await editarAgendado(envio, { texto, quando: d, pdf: manter ? undefined : pdf ? pdf.blob : null, pdfNome: pdf?.nome, titulo: pdf?.titulo || null });
        toast.success(`Envio atualizado: sai ${dataHora(d)}.`);
        onAgendado?.();
        onFechar();
        return;
      }
      setEtapa("Agendando…");
      await agendarEnvio({ lead_id: lead.id || null, nome: lead.nome, telefone: lead.telefone, quando: d, texto, pdf: pdf?.blob || null, pdfNome: pdf?.nome, titulo: pdf?.titulo });
      toast.success(`Envio agendado para ${dataHora(d)}.`);
      onAgendado?.();
      onFechar();
    } catch (e: any) {
      toast.error(e?.message || "Não consegui agendar.");
    } finally {
      setEtapa("");
    }
  };
  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && !etapa && onFechar()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><CalendarClock className="w-5 h-5 text-amber-500" /> {editando ? "Editar envio agendado" : "Agendar envio"}</DialogTitle>
          <DialogDescription>Escolha o dia e a hora. Na hora marcada o Inmovya envia sozinho pelo WhatsApp (respeitando o tempo entre envios).</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="flex items-center gap-2">{lead.id && <FotoLead leadId={lead.id} nome={lead.nome} tamanho={28} />}<b>{lead.nome || "Número avulso"}</b><span className="text-xs text-muted-foreground">{lead.telefone}</span></div>
          <div className="space-y-1.5">
            <span className="text-xs font-semibold">Quando</span>
            <div className="flex flex-wrap gap-1.5">
              {horariosRapidos().map((h) => (
                <button key={h.rotulo} type="button" onClick={() => setQuando(paraCampo(h.quando))} className={`rounded-full border px-2.5 py-1 text-xs ${quando === paraCampo(h.quando) ? "bg-[#013459] text-white border-[#013459]" : "hover:bg-muted"}`}>{h.rotulo}</button>
              ))}
            </div>
            <Input type="datetime-local" value={quando} min={paraCampo(new Date())} onChange={(e) => setQuando(e.target.value)} className="h-9 w-56" />
          </div>
          <div className="space-y-1.5">
            <span className="text-xs font-semibold">Material</span>
            {pdfPronto ? (
              <div className="flex items-center gap-2 rounded-lg border bg-emerald-500/5 px-3 py-2 text-xs"><FileText className="w-4 h-4 text-emerald-600" /> <span className="flex-1 truncate">{pdfPronto.nome}</span><span className="text-emerald-700 dark:text-emerald-300">PDF pronto</span></div>
            ) : salvas.length || envio?.pdf_caminho ? (
              <div className="space-y-1.5">
              <select value={escolhida} onChange={(e) => setEscolhida(e.target.value)} className="w-full h-9 rounded-md border bg-background px-2 text-xs">
                {envio?.pdf_caminho && <option value="__manter">📄 Manter o PDF atual: {envio.titulo || envio.pdf_nome || "Apresentação"}</option>}
                <option value="">{envio?.pdf_caminho ? "Tirar o PDF (só a mensagem)" : "Só a mensagem (sem PDF)"}</option>
                {salvas.map((s) => <option key={s.id} value={s.id}>📄 {envio?.pdf_caminho ? "Trocar por: " : ""}{s.titulo || s.dados?.titulo || "Apresentação"} · salva em {new Date(s.updated_at).toLocaleDateString("pt-BR")}</option>)}
              </select>
              {envio?.pdf_caminho && escolhida === "__manter" && (
                <button type="button" className="inline-flex items-center gap-1 text-xs underline text-muted-foreground hover:text-foreground" onClick={async () => { const u = await linkDoPdf(envio.pdf_caminho!); if (u) window.open(u, "_blank", "noopener"); else toast.error("Não consegui abrir o PDF."); }}><Eye className="w-3 h-3" /> Ver o PDF atual</button>
              )}
              {!!salvas.length && <p className="text-[11px] text-muted-foreground">Mudou a apresentação no editor (Apresentação de imóvel)? Salve lá e escolha ela aqui: o PDF é gerado de novo com as mudanças.</p>}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Só a mensagem. Para mandar uma apresentação em PDF, crie a apresentação deste lead (ela aparece aqui) ou agende pela janela "Enviar apresentação".</p>
            )}
          </div>
          <div className="space-y-1.5">
            <span className="text-xs font-semibold">{pdfPronto || escolhida ? "Texto que vai junto com o PDF" : "Mensagem"}</span>
            <Textarea value={texto} onChange={(e) => setTexto(e.target.value.slice(0, 4000))} rows={6} className="text-sm" placeholder="Escreva a mensagem" />
          </div>
          {etapa && <p className="flex items-center gap-2 text-xs text-[#013459] dark:text-sky-300"><Loader2 className="w-3.5 h-3.5 animate-spin" /> {etapa}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" disabled={!!etapa} onClick={onFechar}>Cancelar</Button>
            <Button size="sm" className="gap-1.5 bg-[#013459] hover:bg-[#013459]/90 text-white" disabled={!!etapa} onClick={agendar}><CalendarClock className="w-4 h-4" /> {editando ? "Salvar mudanças" : "Agendar"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Lista dos envios agendados (e os enviados nos últimos 3 dias). */
export function EnviosAgendados() {
  const [lista, setLista] = useState<EnvioAgendado[]>([]);
  const [editando, setEditando] = useState<{ id: string; quando: string } | null>(null);
  const [editarEnvio, setEditarEnvio] = useState<EnvioAgendado | null>(null);
  const carregar = () => listarAgendados().then(setLista).catch(() => {});
  useEffect(() => {
    carregar();
    const f = () => carregar();
    window.addEventListener(MUDOU_AGENDA, f);
    const t = setInterval(carregar, 60000);
    return () => { window.removeEventListener(MUDOU_AGENDA, f); clearInterval(t); };
  }, []);
  if (!lista.length) return null;
  const pendentes = lista.filter((e) => e.status !== "enviado");
  const enviados = lista.filter((e) => e.status === "enviado");
  const cor: Record<string, string> = { agendado: "bg-sky-500/15 text-sky-700 dark:text-sky-300", enviando: "bg-amber-500/15 text-amber-700 dark:text-amber-300", erro: "bg-red-500/15 text-red-700 dark:text-red-300", enviado: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" };
  const rot: Record<string, string> = { agendado: "agendado", enviando: "enviando…", erro: "não foi", enviado: "enviado" };
  const linha = (e: EnvioAgendado) => (
    <div key={e.id} className="flex items-start gap-2 rounded-lg border bg-background/60 p-2 text-xs">
      {e.lead_id ? <FotoLead leadId={e.lead_id} nome={e.nome} tamanho={30} /> : <span className="w-[30px] h-[30px] rounded-full bg-muted grid place-items-center text-[10px]">#</span>}
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <b className="truncate">{e.nome || e.telefone}</b>
          <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${cor[e.status] || ""}`}>{rot[e.status] || e.status}</span>
          <span className="text-muted-foreground">{e.status === "enviado" && e.enviado_em ? `enviado ${dataHora(e.enviado_em)}` : dataHora(e.quando)}</span>
        </div>
        {e.pdf_caminho && <button type="button" title="Ver o PDF que vai ser enviado" className="flex items-center gap-1 text-emerald-700 dark:text-emerald-300 hover:underline" onClick={async () => { const u = await linkDoPdf(e.pdf_caminho!); if (u) window.open(u, "_blank", "noopener"); }}><FileText className="w-3 h-3" /> {e.titulo || e.pdf_nome || "Apresentação em PDF"}</button>}
        {e.texto && <p className="text-muted-foreground line-clamp-2 whitespace-pre-wrap">{e.texto}</p>}
        {e.status === "erro" && e.erro && <p className="text-red-600 dark:text-red-300">{e.erro}</p>}
        {editando?.id === e.id && (
          <div className="flex items-center gap-1.5 pt-1">
            <Input type="datetime-local" value={editando.quando} min={paraCampo(new Date())} onChange={(x) => setEditando({ ...editando, quando: x.target.value })} className="h-7 w-48 text-xs" />
            <Button size="sm" className="h-7 text-xs" onClick={async () => { await remarcarAgendado(e.id, new Date(editando.quando)); setEditando(null); toast.success("Horário trocado."); }}>Salvar</Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditando(null)}>Cancelar</Button>
          </div>
        )}
      </div>
      {(e.status === "agendado" || e.status === "erro") && editando?.id !== e.id && (
        <div className="flex flex-col gap-1 shrink-0">
          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" title="Enviar assim que der" onClick={async () => { if (await confirmar(`Enviar agora para ${e.nome || e.telefone}?`, { ok: "Enviar agora", titulo: "Enviar agora", perigo: false })) { await remarcarAgendado(e.id, new Date()); toast.info("Vai sair em instantes (respeitando o tempo entre envios)."); } }}><SendHorizonal className="w-3 h-3" /> {e.status === "erro" ? "Tentar de novo" : "Enviar agora"}</Button>
          <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px] gap-1" title="Editar a mensagem, o material (PDF) e o horário" onClick={() => setEditarEnvio(e)}><Pencil className="w-3 h-3" /> Editar</Button>
          <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px] gap-1" onClick={() => setEditando({ id: e.id, quando: paraCampo(new Date(e.quando)) })}><RotateCcw className="w-3 h-3" /> Mudar hora</Button>
          <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px] gap-1 text-red-600" onClick={async () => { if (await confirmar(`Cancelar o envio agendado para ${e.nome || e.telefone}?`, { ok: "Cancelar envio", titulo: "Cancelar envio" })) { await cancelarAgendado(e); toast.success("Envio cancelado."); } }}><X className="w-3 h-3" /> Cancelar</Button>
        </div>
      )}
    </div>
  );
  return (
    <div className="rounded-xl border p-3 space-y-2">
      <div className="flex items-center gap-2"><CalendarClock className="w-4 h-4 text-amber-500" /><b className="text-sm">Envios agendados</b><span className="text-xs text-muted-foreground">{pendentes.filter((e) => e.status === "agendado").length} na fila</span></div>
      {pendentes.map(linha)}
      {enviados.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">Enviados nos últimos 3 dias ({enviados.length})</summary>
          <div className="space-y-1.5 pt-1.5">{enviados.slice().reverse().map(linha)}</div>
        </details>
      )}
      {editarEnvio && <AgendarEnvioDialog aberto envio={editarEnvio} onFechar={() => setEditarEnvio(null)} lead={{ id: editarEnvio.lead_id, nome: editarEnvio.nome, telefone: editarEnvio.telefone }} />}
      <p className="text-[11px] text-muted-foreground">Os envios saem do Inmovya aberto no seu PC, com o OpenWA ligado. Se o Inmovya estiver fechado na hora, sai assim que você abrir.</p>
    </div>
  );
}

/** Roda em segundo plano enquanto o Inmovya está aberto: a cada 30 s envia o que já venceu (um por vez). */
export function AgendadorEnvios() {
  const rodando = useRef(false);
  useEffect(() => {
    let vivo = true;
    const passo = async () => {
      if (rodando.current || !vivo) return;
      rodando.current = true;
      try {
        const executar = async () => {
          const r = await processarAgendados();
          if (r?.ok) toast.success(`Envio agendado saiu para ${r.envio.nome || r.envio.telefone}${r.envio.pdf_caminho ? " (com o PDF)" : ""}.`);
          else if (r && !r.ok) toast.error(`O envio agendado para ${r.envio.nome || r.envio.telefone} não foi: ${r.erro}`);
        };
        const locks = (navigator as any).locks;
        if (locks?.request) await locks.request("inmovya-envios-agendados", { ifAvailable: true }, async (l: any) => { if (l) await executar(); });
        else await executar();
      } catch { /* tenta no próximo ciclo */ } finally {
        rodando.current = false;
      }
    };
    const t = setInterval(passo, 30000);
    const primeiro = setTimeout(passo, 8000);
    return () => { vivo = false; clearInterval(t); clearTimeout(primeiro); };
  }, []);
  return null;
}
