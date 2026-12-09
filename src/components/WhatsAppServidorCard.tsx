// WhatsApp no servidor (OpenWA na Oracle): aprovar o servidor, ler o QR Code e ver se está conectado.
// O servidor só LÊ conversas e etiquetas para O Plano. Nunca envia mensagem.
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Loader2, Server, ShieldCheck, Smartphone, Unplug, CheckCircle2, AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

const db = supabase as any;
type Linha = {
  status: string;
  aprovado: boolean;
  ip: string | null;
  qr: string | null;
  telefone: string | null;
  ultimo_sinal: string | null;
  ultima_etiquetas: string | null;
  aviso: string | null;
  pedido_em: string | null;
};
const quando = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
const haQuanto = (iso?: string | null) => {
  if (!iso) return "nunca";
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return min < 1 ? "agora" : min < 60 ? `há ${min} min` : `há ${Math.round(min / 60)} h`;
};

export function WhatsAppServidorCard() {
  const [l, setL] = useState<Linha | null | undefined>(undefined);
  const [ocupado, setOcupado] = useState(false);
  const [, setTique] = useState(0);

  const carregar = useCallback(async () => {
    const { data } = await db.from("whatsapp_servidor").select("*").maybeSingle();
    setL(data || null);
  }, []);
  useEffect(() => {
    carregar();
    const canal = supabase.channel("whatsapp-servidor").on("postgres_changes", { event: "*", schema: "public", table: "whatsapp_servidor" }, () => carregar()).subscribe();
    const t = window.setInterval(() => {
      setTique((x) => x + 1);
      carregar();
    }, 15000);
    return () => {
      supabase.removeChannel(canal);
      window.clearInterval(t);
    };
  }, [carregar]);

  const aprovar = async () => {
    setOcupado(true);
    const { error } = await db.from("whatsapp_servidor").update({ aprovado: true, status: "iniciando", atualizado_em: new Date().toISOString() }).eq("aprovado", false);
    setOcupado(false);
    if (error) return toast.error("Não aprovei", { description: error.message });
    toast.success("Servidor aprovado", { description: "Em até 1 minuto aparece o QR Code aqui." });
    carregar();
  };
  const desconectar = async () => {
    setOcupado(true);
    const { error } = await db.from("whatsapp_servidor").delete().not("status", "is", null);
    setOcupado(false);
    if (error) return toast.error("Não desconectei", { description: error.message });
    toast.success("Servidor desconectado do Inmovya", { description: "Ele para de mandar dados. Para ligar de novo, aprove quando ele aparecer." });
    carregar();
  };

  if (l === undefined)
    return (
      <div className="rounded-2xl border bg-card p-4 flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="w-4 h-4 animate-spin" /> Carregando…
      </div>
    );

  const semSinal = !!l?.aprovado && (!l.ultimo_sinal || Date.now() - new Date(l.ultimo_sinal).getTime() > 3 * 60_000);

  return (
    <section className="rounded-2xl border bg-card p-4 space-y-4">
      <div className="flex items-center gap-3">
        <span className="grid place-items-center w-10 h-10 rounded-xl bg-primary/10 text-primary shrink-0">
          <Server className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <h2 className="font-bold">WhatsApp no servidor</h2>
          <p className="text-xs text-muted-foreground">Lê conversas e etiquetas para O Plano mesmo com o notebook desligado. Só leitura: não envia nada.</p>
        </div>
      </div>

      {!l && (
        <p className="text-sm rounded-xl bg-muted/50 p-3">
          Nenhum servidor ligado. Quando o celular (Termux) ou a máquina da Oracle terminar de instalar, ele aparece aqui para você aprovar.
        </p>
      )}

      {l && !l.aprovado && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-3">
          <p className="text-sm">
            <b>Um servidor quer se conectar.</b> Só aprove se foi você que acabou de ligar o leitor (no celular velho ou na Oracle). Se não foi, clique em Recusar.
          </p>
          <div className="text-sm grid grid-cols-2 gap-2">
            <span className="text-muted-foreground">Endereço (IP)</span>
            <b className="tabular-nums break-all">{l.ip || "—"}</b>
            <span className="text-muted-foreground">Pediu em</span>
            <b>{quando(l.pedido_em)}</b>
          </div>
          <div className="flex gap-2">
            <Button className="rounded-full gap-1.5" onClick={aprovar} disabled={ocupado}>
              {ocupado ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />} Aprovar este servidor
            </Button>
            <Button variant="ghost" className="rounded-full" onClick={desconectar} disabled={ocupado}>
              Recusar
            </Button>
          </div>
        </div>
      )}

      {l?.aprovado && l.status === "qr" && l.qr && !semSinal && (
        <div className="grid gap-4 sm:grid-cols-[220px_1fr] items-center">
          <img src={l.qr} alt="QR Code para conectar o WhatsApp do servidor" className="w-[220px] h-[220px] rounded-xl bg-white p-2 mx-auto" />
          <ol className="text-sm space-y-2 list-decimal pl-5">
            <li>
              No celular do <b>8929</b>, abra o <b>WhatsApp Business</b>.
            </li>
            <li>
              Toque em <b>⋮</b> (ou Configurações) → <b>Dispositivos conectados</b> → <b>Conectar dispositivo</b>.
            </li>
            <li>Aponte a câmera para este QR Code. Ele muda sozinho a cada poucos segundos; se expirar, espere o próximo.</li>
          </ol>
        </div>
      )}

      {l?.aprovado && (l.status === "iniciando" || l.status === "aprovado" || (l.status === "qr" && !l.qr)) && !semSinal && (
        <p className="text-sm flex items-center gap-2 text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" /> Ligando o WhatsApp no servidor… o QR Code aparece aqui em instantes.
        </p>
      )}

      {l?.aprovado && l.status === "conectado" && !semSinal && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-3 text-sm space-y-1">
          <p className="font-semibold flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4" /> Conectado{l.telefone ? ` · ${l.telefone}` : ""}
          </p>
          <p className="text-muted-foreground">
            Último sinal {haQuanto(l.ultimo_sinal)} · etiquetas lidas {haQuanto(l.ultima_etiquetas)} (a cada 30 min)
          </p>
        </div>
      )}

      {l?.aprovado && (semSinal || l.status === "desconectado" || l.status === "erro") && (
        <div className="rounded-xl bg-destructive/10 border border-destructive/25 p-3 text-sm space-y-1">
          <p className="font-semibold flex items-center gap-1.5 text-destructive">
            <AlertTriangle className="w-4 h-4" /> {semSinal ? "Servidor sem sinal" : "WhatsApp desconectado"}
          </p>
          <p className="text-muted-foreground">
            {semSinal ? `Último sinal ${haQuanto(l.ultimo_sinal)}. A máquina pode estar desligada ou reiniciando.` : l.aviso || "Leia o QR Code de novo quando ele aparecer aqui."}
          </p>
        </div>
      )}

      {l?.aprovado && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Smartphone className="w-3.5 h-3.5" /> O Plano usa o servidor quando o WhatsApp Web do computador não está aberto.
          <Button size="sm" variant="ghost" className="ml-auto h-8 rounded-full gap-1 text-muted-foreground" onClick={desconectar} disabled={ocupado}>
            <Unplug className="w-3.5 h-3.5" /> Desconectar servidor
          </Button>
        </div>
      )}
    </section>
  );
}
