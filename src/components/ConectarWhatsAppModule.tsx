// Tela "Conectar WhatsApp": mostra o OpenWA do PC, o QR Code para conectar e o que ele já mandou.
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { CheckCircle2, Loader2, LogOut, MonitorSmartphone, Power, QrCode, RefreshCw, Smartphone } from "lucide-react";
import { desconectar, iniciarSessao, qrCode, statusOpenWA, type StatusOpenWA } from "@/lib/openwa";
import { confirmar } from "@/lib/confirmar";
import { ConfigTempoEnvio } from "@/components/ConfigTempoEnvio";

const db = supabase as any;

export function ConectarWhatsAppModule({ embutido = false }: { embutido?: boolean } = {}) {
  const [st, setSt] = useState<StatusOpenWA | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [cfg, setCfg] = useState<any>(null);
  const [agindo, setAgindo] = useState(false);
  const vivo = useRef(true);

  const atualizar = async () => {
    const s = await statusOpenWA();
    if (!vivo.current) return;
    setSt(s);
    if (s.ligado && !["ready", "authenticating"].includes(s.status)) setQr(await qrCode());
    else setQr(null);
    const { data } = await db.from("openwa_config").select("status, ultimo_evento, ultima_msg, msgs_hoje").maybeSingle();
    if (vivo.current) setCfg(data);
  };

  useEffect(() => {
    vivo.current = true;
    atualizar();
    const t = setInterval(atualizar, 4000);
    return () => {
      vivo.current = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const conectar = async () => {
    setAgindo(true);
    try {
      await iniciarSessao((t) => toast.info(t));
      toast.success("Gerando o QR Code…");
      setTimeout(atualizar, 2500);
    } catch (e: any) {
      toast.error(e?.message || "Não consegui iniciar.");
    } finally {
      setAgindo(false);
    }
  };
  const sair = async () => {
    if (!(await confirmar("Desconectar o OpenWA do seu WhatsApp? O Inmovya para de receber as mensagens até você escanear o QR Code de novo."))) return;
    setAgindo(true);
    try {
      await desconectar();
      toast.success("Desconectado.");
      atualizar();
    } catch (e: any) {
      toast.error(e?.message || "Não consegui desconectar.");
    } finally {
      setAgindo(false);
    }
  };

  const conectado = st?.ligado && st.status === "ready";
  const minDesde = (iso?: string | null) => (iso ? Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)) : null);

  return (
    <section className={embutido ? "rounded-2xl border bg-card p-5 sm:p-6 shadow-card space-y-4" : "p-4 md:p-6 max-w-3xl mx-auto space-y-5"}>
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center shrink-0">
          <MonitorSmartphone className="w-5 h-5" />
        </div>
        <div>
          <h2 className="font-bold text-lg leading-tight">Conectar WhatsApp</h2>
          <p className="text-sm text-muted-foreground">O OpenWA roda no seu PC e manda cada mensagem do WhatsApp para o Inmovya: conversa e foto em cada lead, IA mudando a etapa e criando tarefas.</p>
        </div>
      </div>

      <div className={embutido ? "rounded-xl border p-4 space-y-4" : "rounded-2xl border p-5 space-y-4"}>
        {!st && (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="w-4 h-4 animate-spin" /> Procurando o OpenWA neste computador…
          </div>
        )}

        {st && !st.ligado && (st as any).motivo === "sem_chave" && <p>O OpenWA ainda não foi instalado. Peça ao Claude para instalar.</p>}

        {st && !st.ligado && (st as any).motivo === "desligado" && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 font-semibold">
              <span className="w-2.5 h-2.5 rounded-full bg-red-500" /> O OpenWA está desligado (ou você não está no seu PC)
            </div>
            <ol className="list-decimal pl-5 text-sm space-y-1">
              <li>
                Na Área de Trabalho do PC, dê dois cliques em <b>Ligar OpenWA (Inmovya)</b>.
              </li>
              <li>Espere uns 30 segundos — esta tela atualiza sozinha.</li>
              <li>
                Se o Chrome perguntar se o site pode <b>acessar dispositivos/apps neste computador</b>, clique em <b>Permitir</b>.
              </li>
            </ol>
          </div>
        )}

        {st?.ligado && conectado && (
          <div className="flex flex-wrap items-center gap-3">
            <CheckCircle2 className="w-8 h-8 text-emerald-500" />
            <div className="flex-1 min-w-[200px]">
              <div className="font-semibold">WhatsApp conectado{st.nome ? ` · ${st.nome}` : ""}</div>
              <div className="text-sm text-muted-foreground">
                {st.numero ? `Número ${st.numero} · ` : ""}
                {cfg?.msgs_hoje || 0} mensagem(ns) hoje
                {cfg?.ultima_msg ? ` · última há ${minDesde(cfg.ultima_msg)} min` : ""}
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={sair} disabled={agindo} className="gap-1.5">
              <LogOut className="w-4 h-4" /> Desconectar
            </Button>
          </div>
        )}
        <ConfigTempoEnvio />

        {st?.ligado && !conectado && (
          <div className="grid sm:grid-cols-[240px_1fr] gap-5 items-center">
            <div className="rounded-xl border bg-white p-3 flex items-center justify-center aspect-square">
              {qr ? <img src={qr} alt="QR Code para conectar o WhatsApp" className="w-full h-full object-contain" /> : st.status === "authenticating" ? <Loader2 className="w-8 h-8 animate-spin text-slate-400" /> : <QrCode className="w-16 h-16 text-slate-300" />}
            </div>
            <div className="space-y-3 text-sm">
              {st.status === "authenticating" ? (
                <p className="font-semibold">Conectando… só um instante.</p>
              ) : qr ? (
                <>
                  <p className="font-semibold flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4" /> Escaneie com o celular do 8929
                  </p>
                  <ol className="list-decimal pl-5 space-y-1">
                    <li>Abra o <b>WhatsApp Business</b>.</li>
                    <li>
                      Toque em <b>⋮</b> → <b>Aparelhos conectados</b> → <b>Conectar um aparelho</b>.
                    </li>
                    <li>Aponte para o QR Code ao lado. Ele se renova sozinho.</li>
                  </ol>
                </>
              ) : (
                <>
                  <p>O OpenWA está ligado, mas o WhatsApp não está conectado.</p>
                  <p className="text-xs text-muted-foreground">Estado no OpenWA: <b>{({ created: "criada", initializing: "iniciando…", qr_ready: "esperando o QR", disconnected: "desconectado", action_required: "precisa de ação", failed: "falhou", sem_sessao: "sem sessão" } as Record<string, string>)[st.status] || st.status}</b>{st.detalhe ? ` · ${st.detalhe}` : ""}</p>
                  {st.status === "initializing" && <p className="text-xs flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Abrindo o WhatsApp no OpenWA… o QR Code aparece aqui em alguns segundos.</p>}
                  <Button onClick={conectar} disabled={agindo} className="gap-2">
                    {agindo ? <Loader2 className="w-4 h-4 animate-spin" /> : <Power className="w-4 h-4" />} Conectar (gerar QR Code)
                  </Button>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>O OpenWA só lê as mensagens: não envia nada. Funciona enquanto o PC estiver ligado.</span>
        <Button variant="ghost" size="sm" className="h-7 gap-1" onClick={atualizar}>
          <RefreshCw className="w-3.5 h-3.5" /> Atualizar
        </Button>
      </div>
    </section>
  );
}
