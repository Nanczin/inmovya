// Tela "Conversas": todas as conversas do WhatsApp dentro do Inmovya, como no WhatsApp.
// Só lê (não envia nada). Lê direto do WhatsApp pelo OpenWA no PC; fora do PC mostra o que já foi guardado.
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useLeads } from "@/context/LeadsContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { ArrowLeft, ExternalLink, Loader2, MessageCircle, RefreshCw, Search, UserRound } from "lucide-react";
import { FotoLead } from "@/components/FotoLead";
import { MidiaMensagem, temMidia } from "@/components/MidiaMensagem";
import { abrirWhatsAppComAviso } from "@/lib/agendaIrPara";
import { CaixaEnvio } from "@/components/CaixaEnvio";
import { comTextos, transcreverAudiosDoLead } from "@/lib/midiaIA";
import { conversaDoChat, conversaGuardada, listarChats, statusOpenWA, telefonesDosChats, type ChatWA, type MsgConversa } from "@/lib/openwa";

const db = supabase as any;
const ult8 = (t?: string | null) => String(t || "").replace(/\D/g, "").slice(-8);
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const dia = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
const quandoCurto = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const hoje = new Date();
  if (d.toDateString() === hoje.toDateString()) return hora(iso);
  const ontem = new Date(Date.now() - 86400e3);
  if (d.toDateString() === ontem.toDateString()) return "ontem";
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
};
const ROT: Record<string, string> = { image: "📷 Foto", voice: "🎤 Áudio", ptt: "🎤 Áudio", audio: "🎤 Áudio", video: "🎬 Vídeo", document: "📄 Documento", sticker: "Figurinha", location: "📍 Localização" };

type Item = { chat: string; nome: string; telefone: string; lead: any | null; ultima: string; quando: string | null; naoLidas: number };

export function ConversasModule({ onIr }: { onIr?: (m: string, p?: any) => void }) {
  const { leads } = useLeads();
  const { toast } = useToast();
  const [fonte, setFonte] = useState<"whatsapp" | "guardada" | null>(null);
  const [chats, setChats] = useState<ChatWA[]>([]);
  const [tels, setTels] = useState<Record<string, string>>({});
  const [carregando, setCarregando] = useState(true);
  const [aviso, setAviso] = useState("");
  const [busca, setBusca] = useState("");
  const [soLeads, setSoLeads] = useState(true);
  const [aberto, setAberto] = useState<Item | null>(null);
  const [msgs, setMsgs] = useState<MsgConversa[] | null>(null);
  const [lendo, setLendo] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);
  const [guardadas, setGuardadas] = useState<Item[]>([]);

  const porTel = useMemo(() => {
    const m = new Map<string, any>();
    for (const l of leads) if (ult8(l.telefone).length === 8) m.set(ult8(l.telefone), l);
    return m;
  }, [leads]);

  const carregar = async () => {
    setCarregando(true);
    setAviso("");
    const st = await statusOpenWA();
    if (st.ligado && st.status === "ready") {
      try {
        const lista = await listarChats();
        setChats(lista);
        setFonte("whatsapp");
        setCarregando(false);
        const m = await telefonesDosChats(lista.slice(0, 400).map((c) => c.id), (parcial) => setTels(parcial));
        setTels({ ...m });
        return;
      } catch (e: any) {
        setAviso(`Não consegui ler o WhatsApp agora (${e?.message || "erro"}).`);
      }
    } else {
      setAviso(st.ligado ? "O WhatsApp do OpenWA não está conectado (Configurações → Conectar WhatsApp). Mostrando o que já foi guardado." : "O OpenWA não está ligado neste aparelho. Mostrando as mensagens já guardadas no Inmovya.");
    }
    // sem OpenWA: conversas guardadas
    const { data } = await db.from("mensagens_whatsapp").select("lead_id, telefone, nome, texto, enviada_em, from_me, chat_id").order("enviada_em", { ascending: false }).limit(3000);
    const vistos = new Map<string, Item>();
    for (const m of data || []) {
      const k = m.lead_id || m.chat_id || m.telefone;
      if (!k || vistos.has(k)) continue;
      const lead = m.lead_id ? leads.find((l) => l.id === m.lead_id) || null : porTel.get(ult8(m.telefone)) || null;
      vistos.set(k, { chat: m.chat_id || "", nome: lead?.nome || m.nome || m.telefone || "Contato", telefone: m.telefone || "", lead, ultima: m.texto, quando: m.enviada_em, naoLidas: 0 });
    }
    setGuardadas([...vistos.values()]);
    setFonte("guardada");
    setCarregando(false);
  };

  useEffect(() => {
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const itens: Item[] = useMemo(() => {
    const base: Item[] =
      fonte === "whatsapp"
        ? chats.map((c) => {
            const tel = tels[c.id] || "";
            const lead = tel ? porTel.get(ult8(tel)) || null : null;
            return { chat: c.id, nome: lead?.nome || c.nome || tel || "Contato", telefone: tel, lead, ultima: c.ultima || ROT[c.tipoUltima || ""] || "", quando: c.quando, naoLidas: c.naoLidas };
          })
        : guardadas;
    const b = busca.trim().toLowerCase();
    const dig = b.replace(/\D/g, "");
    return base.filter((i) => (!soLeads || i.lead) && (!b || i.nome.toLowerCase().includes(b) || (dig.length >= 4 && i.telefone.includes(dig)) || i.ultima.toLowerCase().includes(b)));
  }, [fonte, chats, tels, porTel, guardadas, busca, soLeads]);

  const mapeando = fonte === "whatsapp" && chats.length > 0 && Object.keys(tels).length === 0;

  const abrir = async (i: Item, antigas = false) => {
    setAberto(i);
    if (!antigas) setMsgs(null);
    setLendo(true);
    try {
      if (fonte === "whatsapp" && i.chat) {
        const m = await comTextos(await conversaDoChat(i.chat, antigas ? 300 : 80, antigas));
        setMsgs(m);
        transcreverAudiosDoLead(m, i.lead?.id, (id, t) => setMsgs((a) => (a || []).map((x) => (x.id === id ? { ...x, transcricao: t } : x)))).catch(() => 0);
      }
      else if (i.lead) setMsgs(await conversaGuardada(i.lead.id));
      else setMsgs([]);
    } catch (e: any) {
      toast({ title: "Não consegui ler a conversa", description: e?.message, variant: "destructive" });
      if (i.lead) setMsgs(await conversaGuardada(i.lead.id));
    } finally {
      setLendo(false);
    }
  };

  // atualiza a conversa aberta a cada 20 s (só lendo)
  useEffect(() => {
    if (!aberto || fonte !== "whatsapp") return;
    const t = setInterval(async () => {
      try {
        const m = await comTextos(await conversaDoChat(aberto.chat, Math.max(80, msgs?.length || 0)));
        setMsgs((antes) => (antes && antes.length && m.length && antes[antes.length - 1].id === m[m.length - 1].id ? antes : m));
      } catch {
        /* tenta de novo */
      }
    }, 20000);
    return () => clearInterval(t);
  }, [aberto, fonte, msgs?.length]);

  useEffect(() => {
    if (caixa.current) caixa.current.scrollTop = caixa.current.scrollHeight;
  }, [msgs, aberto?.chat]);

  let ultimoDia = "";
  return (
    <div className="h-[calc(100dvh-9.5rem-var(--barra-mobile,0px))] md:h-[calc(100dvh-7.5rem)] min-h-[420px] grid md:grid-cols-[340px_1fr] rounded-2xl border bg-card overflow-hidden">
      {/* lista */}
      <div className={`flex flex-col min-h-0 border-r ${aberto ? "hidden md:flex" : "flex"}`}>
        <div className="p-3 space-y-2 border-b">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar conversa…" className="pl-8 h-9" />
            </div>
            <Button variant="ghost" size="icon" className="h-9 w-9" onClick={carregar} disabled={carregando} aria-label="Atualizar conversas">
              <RefreshCw className={`w-4 h-4 ${carregando ? "animate-spin" : ""}`} />
            </Button>
          </div>
          <div className="flex gap-1 text-xs">
            {[
              [true, "Só leads"],
              [false, "Todas"],
            ].map(([v, t]) => (
              <button key={String(v)} type="button" onClick={() => setSoLeads(v as boolean)} className={`px-3 py-1 rounded-full border ${soLeads === v ? "bg-primary text-primary-foreground border-primary" : ""}`}>
                {t as string}
              </button>
            ))}
            <span className="ml-auto self-center text-muted-foreground">{itens.length}</span>
          </div>
          {aviso && <p className="text-[11px] text-amber-700 dark:text-amber-300">{aviso}</p>}
          {mapeando && (
            <p className="text-[11px] text-muted-foreground flex items-center gap-1">
              <Loader2 className="w-3 h-3 animate-spin" /> Ligando cada conversa ao lead (só na primeira vez)…
            </p>
          )}
        </div>
        <div className="flex-1 overflow-y-auto">
          {carregando && !itens.length ? (
            <div className="p-6 text-center text-sm text-muted-foreground flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Lendo as conversas…
            </div>
          ) : !itens.length ? (
            <p className="p-6 text-center text-sm text-muted-foreground">{soLeads && !mapeando ? "Nenhuma conversa de lead. Toque em “Todas”." : "Nenhuma conversa."}</p>
          ) : (
            itens.map((i) => (
              <button
                key={i.chat || i.lead?.id || i.telefone}
                type="button"
                onClick={() => abrir(i)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-left border-b border-border/50 hover:bg-muted/50 ${aberto && aberto.chat === i.chat ? "bg-primary/10" : ""}`}
              >
                {i.lead ? (
                  <FotoLead leadId={i.lead.id} nome={i.lead.nome} tamanho={42} />
                ) : (
                  <span className="w-[42px] h-[42px] rounded-full bg-muted flex items-center justify-center shrink-0">
                    <UserRound className="w-5 h-5 text-muted-foreground" />
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="font-semibold text-sm truncate">{i.nome}</span>
                    {i.lead?.status && <span className="text-[10px] rounded bg-primary/10 text-primary px-1.5 shrink-0">{i.lead.status}</span>}
                    <span className={`ml-auto text-[11px] shrink-0 ${i.naoLidas ? "text-emerald-600 font-semibold" : "text-muted-foreground"}`}>{quandoCurto(i.quando)}</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="text-xs text-muted-foreground truncate flex-1">{i.ultima || " "}</span>
                    {i.naoLidas > 0 && <span className="min-w-5 h-5 px-1.5 rounded-full bg-emerald-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">{i.naoLidas}</span>}
                  </span>
                </span>
              </button>
            ))
          )}
        </div>
      </div>

      {/* conversa */}
      <div className={`flex flex-col min-h-0 ${aberto ? "flex" : "hidden md:flex"}`}>
        {!aberto ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center text-muted-foreground p-6 gap-2">
            <MessageCircle className="w-10 h-10 opacity-40" />
            <p className="text-sm">Escolha uma conversa para ler aqui, sem abrir o WhatsApp.</p>
            <p className="text-xs">O Inmovya só lê: as mensagens continuam como não lidas no seu WhatsApp.</p>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2 px-3 py-2 border-b">
              <Button variant="ghost" size="icon" className="md:hidden h-9 w-9" onClick={() => setAberto(null)} aria-label="Voltar para a lista">
                <ArrowLeft className="w-5 h-5" />
              </Button>
              {aberto.lead ? <FotoLead leadId={aberto.lead.id} nome={aberto.lead.nome} tamanho={36} /> : <UserRound className="w-8 h-8 text-muted-foreground" />}
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-sm truncate">{aberto.nome}</div>
                <div className="text-[11px] text-muted-foreground truncate tabular-nums">
                  {aberto.telefone || "—"}
                  {aberto.lead?.status ? ` · ${aberto.lead.status}` : aberto.lead ? "" : " · não está no Inmovya"}
                </div>
              </div>
              {aberto.lead && (
                <Button variant="ghost" size="sm" className="h-8 px-2" onClick={() => onIr?.("leads", { id: aberto.lead.id })} title="Abrir o lead">
                  <ExternalLink className="w-4 h-4" /> <span className="hidden sm:inline ml-1">Lead</span>
                </Button>
              )}
              {aberto.telefone && (
                <Button variant="ghost" size="sm" className="h-8 px-2 text-emerald-600" onClick={() => abrirWhatsAppComAviso(toast, aberto.telefone)} title="Abrir no WhatsApp">
                  <MessageCircle className="w-4 h-4" /> <span className="hidden sm:inline ml-1">WhatsApp</span>
                </Button>
              )}
            </div>
            <div ref={caixa} className="flex-1 overflow-y-auto px-3 py-3 space-y-1.5 bg-muted/30 text-sm">
              {lendo && !msgs && (
                <div className="flex items-center justify-center gap-2 text-muted-foreground py-8">
                  <Loader2 className="w-4 h-4 animate-spin" /> Lendo a conversa…
                </div>
              )}
              {fonte === "whatsapp" && msgs && msgs.length >= 20 && (
                <button type="button" className="block mx-auto text-xs text-primary hover:underline mb-1" onClick={() => abrir(aberto, true)} disabled={lendo}>
                  {lendo ? "carregando…" : "carregar mensagens mais antigas"}
                </button>
              )}
              {msgs && !msgs.length && <p className="text-center text-xs text-muted-foreground py-6">Nenhuma mensagem.</p>}
              {(msgs || []).map((m, idx, todas) => {
                const d = dia(m.quando);
                const sep = d !== ultimoDia;
                ultimoDia = d;
                return (
                  <div key={m.id}>
                    {sep && (
                      <div className="text-center my-2">
                        <span className="text-[10px] rounded-full bg-background border px-2 py-0.5 text-muted-foreground">{d}</span>
                      </div>
                    )}
                    <div className={`flex ${m.deMim ? "justify-end" : "justify-start"}`}>
                      <div className={`max-w-[80%] rounded-2xl px-3 py-1.5 shadow-sm whitespace-pre-wrap break-words ${m.deMim ? "bg-emerald-600 text-white rounded-br-sm" : "bg-background border rounded-bl-sm"}`}>
                        {temMidia(m) ? (
                          <div className="space-y-1 min-w-[200px]">
                            <MidiaMensagem m={m} posicaoDoFim={todas.length - 1 - idx} deMim={m.deMim} leadId={aberto.lead?.id} />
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
            <div className="px-3 py-2 border-t">
              {fonte === "whatsapp" ? (
                <CaixaEnvio destino={aberto.chat || aberto.telefone} nome={aberto.nome} leadId={aberto.lead?.id} onEnviado={(m) => setMsgs((a) => [...(a || []), m])} />
              ) : (
                <p className="text-[11px] text-muted-foreground">O OpenWA não está ligado neste PC: para responder, toque em WhatsApp.</p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
