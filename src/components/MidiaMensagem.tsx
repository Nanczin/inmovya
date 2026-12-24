// Mídia de uma mensagem do WhatsApp (foto, áudio, vídeo, documento, figurinha): baixa pelo OpenWA ao tocar.
import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileText, Image as ImageIcon, Loader2, Mic, Pause, Play, Sparkles, X } from "lucide-react";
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
  const voz = m.tipo === "ptt" || m.tipo === "voice" || m.tipo === "audio";
  const audio = voz || m.tipo === "video";
  return (
    <div className="space-y-1.5 min-w-[230px]">
      {voz ? <AudioZap m={m} posicaoDoFim={posicaoDoFim} deMim={deMim} /> : <MidiaArquivo m={m} posicaoDoFim={posicaoDoFim} deMim={deMim} />}
      {atual ? (
        <TextoDaMidia texto={atual} deMim={deMim} rotulo={audio ? "Transcrição" : "O que a foto mostra"} icone={audio ? "mic" : "foto"} />
      ) : pode ? (
        <button type="button" onClick={ler} disabled={lendo} className={`inline-flex items-center gap-1.5 text-[11px] font-medium rounded-full px-2.5 py-1 transition ${deMim ? "bg-white/10 hover:bg-white/20 text-white/90" : "bg-primary/10 hover:bg-primary/15 text-primary"}`}>
          {lendo ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
          {lendo ? (audio ? "Transcrevendo…" : "Lendo a foto…") : audio ? "Transcrever" : "Descrever com IA"}
        </button>
      ) : null}
      {erro && <span className={`block text-[10px] ${deMim ? "text-red-100" : "text-red-600 dark:text-red-300"}`}>{erro}</span>}
    </div>
  );
}

/** Texto do áudio/foto: discreto, com barra lateral; textos longos abrem em "ver mais". */
function TextoDaMidia({ texto, deMim, rotulo, icone }: { texto: string; deMim: boolean; rotulo: string; icone: "mic" | "foto" }) {
  const [tudo, setTudo] = useState(false);
  const longo = texto.length > 220;
  return (
    <div className={`relative pl-2.5 border-l-2 ${deMim ? "border-white/40" : "border-primary/50"}`}>
      <div className={`flex items-center gap-1 text-[10px] font-medium mb-0.5 ${deMim ? "text-white/65" : "text-muted-foreground"}`}>
        {icone === "mic" ? <Mic className="w-3 h-3" /> : <ImageIcon className="w-3 h-3" />} {rotulo}
      </div>
      <p className={`text-[13px] leading-snug whitespace-pre-wrap ${deMim ? "text-white" : "text-foreground"} ${!tudo && longo ? "line-clamp-4" : ""}`}>{texto}</p>
      {longo && (
        <button type="button" onClick={() => setTudo((v) => !v)} className={`text-[11px] font-medium mt-0.5 ${deMim ? "text-white/80" : "text-primary"}`}>
          {tudo ? "ver menos" : "ver mais"}
        </button>
      )}
    </div>
  );
}

const mmss = (s: number) => (isFinite(s) && s > 0 ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00");
/** Player de áudio no jeito do WhatsApp: play, ondinha com progresso, tempo e velocidade. */
function AudioZap({ m, posicaoDoFim, deMim }: { m: MsgConversa; posicaoDoFim: number; deMim: boolean }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [estado, setEstado] = useState<"" | "baixando" | "erro">("");
  const [tocando, setTocando] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [vel, setVel] = useState(1);
  // ondinha fixa por mensagem (parece a do WhatsApp)
  const barras = useMemo(() => {
    let h = 0;
    for (const c of m.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return Array.from({ length: 34 }, (_, i) => {
      h = (h * 1103515245 + 12345) >>> 0;
      return 0.25 + (((h >>> 8) % 1000) / 1000) * 0.75 * (0.6 + 0.4 * Math.sin(i / 3));
    });
  }, [m.id]);
  useEffect(() => {
    if (ref.current) ref.current.playbackRate = vel;
  }, [vel, url]);

  const alternar = async () => {
    if (!url) {
      if (!m.chat) return;
      setEstado("baixando");
      try {
        const r = await midiaDaMensagem(m.chat, m.id, posicaoDoFim);
        if (!r) return setEstado("erro");
        setUrl(r.url);
        setEstado("");
        setTimeout(() => ref.current?.play().catch(() => 0), 50);
      } catch {
        setEstado("erro");
      }
      return;
    }
    const a = ref.current;
    if (!a) return;
    if (a.paused) a.play().catch(() => 0);
    else a.pause();
  };
  const pular = (e: React.MouseEvent<HTMLDivElement>) => {
    const a = ref.current;
    if (!a || !dur) return;
    const r = e.currentTarget.getBoundingClientRect();
    a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur;
  };
  const prog = dur ? t / dur : 0;
  const corOn = deMim ? "bg-white" : "bg-primary";
  const corOff = deMim ? "bg-white/35" : "bg-foreground/20";
  return (
    <div className="flex items-center gap-2.5 py-0.5">
      <button type="button" onClick={alternar} disabled={estado === "baixando"} aria-label={tocando ? "Pausar áudio" : "Tocar áudio"}
        className={`w-9 h-9 shrink-0 rounded-full grid place-items-center transition ${deMim ? "bg-white text-emerald-700 hover:bg-white/90" : "bg-primary text-primary-foreground hover:bg-primary/90"}`}>
        {estado === "baixando" ? <Loader2 className="w-4 h-4 animate-spin" /> : tocando ? <Pause className="w-4 h-4" fill="currentColor" /> : <Play className="w-4 h-4 ml-0.5" fill="currentColor" />}
      </button>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-[2px] h-7 cursor-pointer" onClick={pular}>
          {barras.map((b, i) => (
            <span key={i} className={`flex-1 rounded-full transition-colors ${i / barras.length <= prog && (tocando || t > 0) ? corOn : corOff}`} style={{ height: `${Math.round(b * 100)}%` }} />
          ))}
        </div>
        <div className={`flex items-center justify-between text-[10px] mt-0.5 ${deMim ? "text-white/70" : "text-muted-foreground"}`}>
          <span className="tabular-nums">{estado === "erro" ? "não consegui baixar — toque de novo" : tocando || t > 0 ? mmss(t) : dur ? mmss(dur) : "áudio"}</span>
          {url && (
            <button type="button" onClick={() => setVel((v) => (v === 1 ? 1.5 : v === 1.5 ? 2 : 1))} className={`rounded-full px-1.5 font-semibold ${deMim ? "bg-white/15" : "bg-foreground/10"}`}>{vel}×</button>
          )}
        </div>
      </div>
      <span className={`w-7 h-7 shrink-0 rounded-full grid place-items-center ${deMim ? "bg-white/15 text-white" : "bg-primary/10 text-primary"}`}><Mic className="w-3.5 h-3.5" /></span>
      {url && (
        <audio ref={ref} src={url} preload="metadata" className="hidden"
          onPlay={() => setTocando(true)} onPause={() => setTocando(false)}
          onEnded={() => { setTocando(false); setT(0); }}
          onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setDur(e.currentTarget.duration)} />
      )}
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
