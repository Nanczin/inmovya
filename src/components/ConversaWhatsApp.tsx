// Conversa do WhatsApp dentro do lead: lê direto do WhatsApp pelo OpenWA (no PC) ou, fora do PC,
// mostra as mensagens que o OpenWA já guardou no Inmovya. Também atualiza a foto de perfil.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Loader2, MessageSquareText, RefreshCw, ImageDown } from "lucide-react";
import { conversaDoWhatsApp, conversaGuardada, statusOpenWA, type MsgConversa } from "@/lib/openwa";
import { fotoPeloOpenWA } from "@/lib/fotosLeads";
import { MidiaMensagem, temMidia } from "@/components/MidiaMensagem";
import { CaixaEnvio } from "@/components/CaixaEnvio";
import { comTextos, transcreverAudiosDoLead } from "@/lib/midiaIA";
import { abrirWhatsAppComAviso } from "@/lib/agendaIrPara";
import { toast } from "sonner";

const dia = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

export function ConversaWhatsApp({ leadId, telefone, nome, autoLer = false, alto = false, textoInicial = "" }: { leadId: string; telefone?: string | null; nome?: string | null; autoLer?: boolean; alto?: boolean; textoInicial?: string }) {
  const [msgs, setMsgs] = useState<MsgConversa[] | null>(null);
  const [lendo, setLendo] = useState(false);
  const [fonte, setFonte] = useState<"whatsapp" | "guardada" | null>(null);
  const [aviso, setAviso] = useState("");
  const [foto, setFoto] = useState<"" | "buscando" | "ok" | "sem">("");
  const fim = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMsgs(null);
    setFonte(null);
    setAviso("");
    setFoto("");
    if (autoLer) ler(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadId]);
  useEffect(() => {
    if (fim.current) fim.current.scrollTop = fim.current.scrollHeight;
  }, [msgs]);

  const ler = async (mais = false) => {
    setLendo(true);
    setAviso("");
    try {
      const st = await statusOpenWA();
      if (st.ligado && st.status === "ready" && telefone) {
        const m = await comTextos(await conversaDoWhatsApp(telefone, mais ? 300 : 80));
        setMsgs(m);
        // transcreve sozinho os últimos áudios do lead (para ler sem ouvir)
        transcreverAudiosDoLead(m, leadId, (id, t) => setMsgs((a) => (a || []).map((x) => (x.id === id ? { ...x, transcricao: t } : x)))).catch(() => 0);
        setFonte("whatsapp");
        if (!m.length) setAviso("Não há conversa com esse número no WhatsApp.");
        // aproveita e atualiza a foto de perfil
        fotoPeloOpenWA(leadId, telefone).catch(() => false);
      } else {
        const m = await conversaGuardada(leadId);
        setMsgs(m);
        setFonte("guardada");
        setAviso(
          st.ligado ? "O WhatsApp do OpenWA não está conectado. Mostrando o que já foi guardado." : "O OpenWA não está ligado neste computador. Mostrando as mensagens já guardadas no Inmovya.",
        );
      }
    } catch (e: any) {
      const m = await conversaGuardada(leadId).catch(() => []);
      setMsgs(m);
      setFonte("guardada");
      setAviso(`Não consegui ler do WhatsApp agora (${e?.message || "erro"}). Mostrando o que já foi guardado.`);
    } finally {
      setLendo(false);
    }
  };

  const buscarFoto = async () => {
    if (!telefone) return;
    setFoto("buscando");
    const st = await statusOpenWA();
    if (!st.ligado || st.status !== "ready") {
      setFoto("");
      setAviso("Para buscar a foto, ligue o OpenWA neste PC (Conectar WhatsApp).");
      return;
    }
    setFoto((await fotoPeloOpenWA(leadId, telefone)) ? "ok" : "sem");
  };

  let ultimoDia = "";
  return (
    <section>
      <div className="flex items-center justify-between mb-2 gap-2">
        <h3 className="text-sm font-bold flex items-center gap-1.5">
          <MessageSquareText className="w-4 h-4" /> Conversa no WhatsApp
        </h3>
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={buscarFoto} disabled={!telefone || foto === "buscando"} title="Buscar a foto de perfil atual">
            {foto === "buscando" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageDown className="w-3.5 h-3.5" />}
            <span className="ml-1">{foto === "ok" ? "Foto ok" : foto === "sem" ? "Sem foto" : "Foto"}</span>
          </Button>
          <Button size="sm" variant={msgs ? "ghost" : "default"} className="h-7 px-2" onClick={() => ler(false)} disabled={lendo}>
            {lendo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span className="ml-1">{msgs ? "Atualizar" : "Ler conversa"}</span>
          </Button>
        </div>
      </div>

      {aviso && <p className="text-xs text-amber-700 dark:text-amber-300 mb-2">{aviso}</p>}

      {msgs && (
        <div ref={fim} className={`rounded-xl border bg-muted/30 ${alto ? "h-[60vh]" : "max-h-96"} overflow-y-auto p-3 space-y-1.5 text-sm`}>
          {fonte === "whatsapp" && msgs.length >= 80 && (
            <button type="button" className="block mx-auto text-xs text-primary hover:underline mb-1" onClick={() => ler(true)} disabled={lendo}>
              carregar mensagens mais antigas
            </button>
          )}
          {!msgs.length && <p className="text-xs text-muted-foreground text-center py-4">Nenhuma mensagem.</p>}
          {msgs.map((m, idx, todas) => {
            const d = dia(m.quando);
            const sep = d !== ultimoDia;
            ultimoDia = d;
            return (
              <div key={m.id}>
                {sep && <div className="text-center text-[10px] text-muted-foreground my-2">{d}</div>}
                <div className={`flex ${m.deMim ? "justify-end" : "justify-start"}`}>
                  <div className={`max-w-[85%] rounded-2xl px-3 py-1.5 shadow-sm whitespace-pre-wrap break-words ${m.deMim ? "bg-emerald-600 text-white rounded-br-sm" : "bg-background border rounded-bl-sm"}`}>
                    {temMidia(m) ? (
                      <div className="space-y-1 min-w-[200px]">
                        <MidiaMensagem m={m} posicaoDoFim={todas.length - 1 - idx} deMim={m.deMim} leadId={leadId} />
                        {m.legenda ? <div>{m.legenda}</div> : null}
                      </div>
                    ) : (
                      m.texto
                    )}
                    <div className={`text-[10px] mt-0.5 text-right ${m.deMim ? "text-white/70" : "text-muted-foreground"}`}>{hora(m.quando)}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {msgs && fonte === "whatsapp" && telefone && (
        <div className="mt-2">
          <CaixaEnvio destino={telefone} nome={nome} leadId={leadId} inicial={textoInicial} onEnviado={(m) => setMsgs((a) => [...(a || []), m])} />
        </div>
      )}
      {msgs && fonte !== "whatsapp" && textoInicial && (
        <div className="mt-2 rounded-xl border p-2 space-y-1.5">
          <p className="text-xs font-semibold">Mensagem preparada (o OpenWA está desligado: copie ou abra no WhatsApp Web)</p>
          <p className="text-sm whitespace-pre-wrap">{textoInicial}</p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" className="h-7" onClick={() => navigator.clipboard.writeText(textoInicial)}>Copiar</Button>
            {telefone && <Button size="sm" variant="outline" className="h-7" onClick={() => abrirWhatsAppComAviso((x) => (x.variant ? toast.error(x.title, { description: x.description }) : toast(x.title, { description: x.description })), telefone, textoInicial)}>Pôr no WhatsApp Web (não envia)</Button>}
          </div>
        </div>
      )}
      {!msgs && <p className="text-xs text-muted-foreground">Clique em “Ler conversa” para ver as mensagens com {nome?.split(" ")[0] || "o lead"} aqui, sem abrir o WhatsApp.</p>}
    </section>
  );
}
