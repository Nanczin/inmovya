// Mídia de uma mensagem do WhatsApp (foto, áudio, vídeo, documento, figurinha): baixa pelo OpenWA ao tocar.
import { useState } from "react";
import { Download, FileText, Image as ImageIcon, Loader2, Mic, Play, Sparkles, X } from "lucide-react";
import { midiaDaMensagem, TIPOS_MIDIA, type Midia, type MsgConversa } from "@/lib/openwa";
import { textoDaMidia, temTextoPossivel } from "@/lib/midiaIA";

const ROTULO: Record<string, string> = { image: "Ver foto", sticker: "Ver figurinha", video: "Ver vídeo", ptt: "Ouvir áudio", voice: "Ouvir áudio", audio: "Ouvir áudio", document: "Abrir documento" };

export const temMidia = (m: MsgConversa) => TIPOS_MIDIA.has(m.tipo) && !!m.chat;

/** Mídia + o texto dela (áudio transcrito / foto descrita pela IA). */
export function MidiaMensagem({ m, posicaoDoFim, deMim, leadId }: { m: MsgConversa; posicaoDoFim: number; deMim: boolean; leadId?: string | null }) {
  const [texto, setTexto] = useState(m.transcricao || "");
  const [lendo, setLendo] = useState(false);
  const [erro, setErro] = useState("");
  const atual = m.transcricao || texto;
  const pode = temTextoPossivel(m.tipo) && !!m.chat;
  const ler = async () => {
    setLendo(true);
    setErro("");
    try {
      setTexto(await textoDaMidia(m, posicaoDoFim, leadId));
    } catch (e: any) {
      setErro(e?.message || "Não consegui.");
    } finally {
      setLendo(false);
    }
  };
  const audio = m.tipo === "ptt" || m.tipo === "voice" || m.tipo === "audio" || m.tipo === "video";
  const caixa = deMim ? "bg-white/15 text-white" : "bg-sky-500/10 text-foreground";
  return (
    <div className="space-y-1">
      <MidiaArquivo m={m} posicaoDoFim={posicaoDoFim} deMim={deMim} />
      {atual ? (
        <div className={`rounded-lg px-2 py-1.5 text-[13px] leading-snug ${caixa}`}>
          <span className={`block text-[10px] font-semibold uppercase tracking-wide mb-0.5 ${deMim ? "text-white/70" : "text-sky-700 dark:text-sky-300"}`}>{audio ? "🎤 Transcrição" : "🖼️ O que a foto mostra"}</span>
          {atual}
        </div>
      ) : pode ? (
        <button type="button" onClick={ler} disabled={lendo} className={`inline-flex items-center gap-1 text-[11px] font-semibold rounded-full px-2 py-0.5 ${deMim ? "bg-white/15 hover:bg-white/25" : "bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300"}`}>
          {lendo ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
          {lendo ? (audio ? "Transcrevendo…" : "Lendo a foto…") : audio ? "Transcrever" : "Descrever com IA"}
        </button>
      ) : null}
      {erro && <span className="block text-[10px] text-red-600 dark:text-red-300">{erro}</span>}
    </div>
  );
}

function MidiaArquivo({ m, posicaoDoFim, deMim }: { m: MsgConversa; posicaoDoFim: number; deMim: boolean }) {
  const [md, setMd] = useState<Midia | null>(null);
  const [estado, setEstado] = useState<"" | "baixando" | "erro">("");
  const [grande, setGrande] = useState(false);

  const baixar = async () => {
    if (!m.chat) return;
    setEstado("baixando");
    try {
      const r = await midiaDaMensagem(m.chat, m.id, posicaoDoFim);
      if (r) {
        setMd(r);
        setEstado("");
      } else setEstado("erro");
    } catch {
      setEstado("erro");
    }
  };

  const Icone = m.tipo === "ptt" || m.tipo === "voice" || m.tipo === "audio" ? Mic : m.tipo === "document" ? FileText : m.tipo === "video" ? Play : ImageIcon;
  const cor = deMim ? "bg-white/15 hover:bg-white/25" : "bg-muted hover:bg-muted/70";

  if (!md)
    return (
      <button type="button" onClick={baixar} disabled={estado === "baixando"} className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold w-full ${cor}`}>
        {estado === "baixando" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Icone className="w-4 h-4" />}
        {estado === "baixando" ? "Baixando…" : estado === "erro" ? "Não consegui baixar — tocar para tentar de novo" : ROTULO[m.tipo] || "Ver mídia"}
      </button>
    );

  const tipo = md.tipo || "";
  if (tipo.startsWith("image/") || m.tipo === "image" || m.tipo === "sticker")
    return (
      <>
        <button type="button" onClick={() => setGrande(true)} className="block" aria-label="Ampliar foto">
          <img src={md.url} alt="Foto da conversa" className={`rounded-xl object-cover ${m.tipo === "sticker" ? "w-28 h-28 object-contain" : "max-h-64 w-full"}`} />
        </button>
        {grande && (
          <div className="fixed inset-0 z-[100] bg-black/90 flex items-center justify-center p-4" onClick={() => setGrande(false)}>
            <img src={md.url} alt="Foto ampliada" className="max-w-full max-h-full object-contain" />
            <div className="absolute top-3 right-3 flex gap-2">
              <a href={md.url} download={md.nome || `foto-${m.id.slice(-6)}.jpg`} onClick={(e) => e.stopPropagation()} className="rounded-full bg-white/15 p-2 text-white" aria-label="Baixar foto">
                <Download className="w-5 h-5" />
              </a>
              <button type="button" className="rounded-full bg-white/15 p-2 text-white" aria-label="Fechar">
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        )}
      </>
    );
  if (tipo.startsWith("audio/") || m.tipo === "ptt" || m.tipo === "voice" || m.tipo === "audio") return <audio controls src={md.url} className="w-60 max-w-full h-10" />;
  if (tipo.startsWith("video/") || m.tipo === "video") return <video controls src={md.url} className="rounded-xl max-h-72 w-full" />;
  return (
    <a href={md.url} download={md.nome || `documento-${m.id.slice(-6)}`} target="_blank" rel="noreferrer" className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold ${cor}`}>
      <FileText className="w-4 h-4" /> {md.nome || "Documento"} <Download className="w-3.5 h-3.5 ml-auto" />
    </a>
  );
}
