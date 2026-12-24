// Aviso flutuante do envio das mensagens do Plano: aparece em qualquer aba do Inmovya enquanto o envio
// roda em segundo plano (com o próximo envio, o andamento e o botão Parar).
import { useEffect, useState } from "react";
import { Loader2, Send, Square } from "lucide-react";
import { assinarEnvio, pararEnvio, type EstadoEnvio } from "@/lib/oPlano";

export function EnvioPlanoFlutuante({ onAbrir }: { onAbrir?: () => void }) {
  const [envio, setEnvio] = useState<EstadoEnvio | null>(null);
  const [agora, setAgora] = useState(Date.now());
  useEffect(() => assinarEnvio(setEnvio), []);
  useEffect(() => {
    if (!envio?.rodando) return;
    const t = window.setInterval(() => setAgora(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [envio?.rodando]);
  // fechar ou recarregar a página interrompe o envio: pede confirmação
  useEffect(() => {
    if (!envio?.rodando) return;
    const aviso = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", aviso);
    return () => window.removeEventListener("beforeunload", aviso);
  }, [envio?.rodando]);
  if (!envio?.rodando) return null;
  const falta = Math.max(0, Math.ceil((envio.proximoEm - agora) / 1000));
  const relogio = `${Math.floor(falta / 60)}:${String(falta % 60).padStart(2, "0")}`;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed z-50 left-3 bottom-[calc(var(--barra-mobile,0px)+0.75rem)] sm:left-auto sm:right-4 sm:bottom-24 max-w-[calc(100vw-1.5rem)] flex items-center gap-2 rounded-2xl border bg-card/95 backdrop-blur px-3 py-2 shadow-lg"
    >
      {falta > 0 ? <Send className="w-4 h-4 text-primary shrink-0" /> : <Loader2 className="w-4 h-4 animate-spin text-primary shrink-0" />}
      <button type="button" onClick={onAbrir} className="text-left min-w-0" title="Abrir O Plano">
        <span className="block text-sm font-semibold leading-tight">
          Enviando mensagens do Plano · {envio.feitos}/{envio.total}
        </span>
        <span className="block text-xs text-muted-foreground truncate">{falta > 0 ? `Próximo envio em ${relogio} (2 min entre envios)` : envio.atual ? `Enviando: ${envio.atual}…` : "Enviando…"}</span>
      </button>
      <button type="button" onClick={pararEnvio} className="ml-1 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold hover:bg-muted" title="Parar o envio (o que já saiu não volta)">
        <Square className="w-3 h-3" /> Parar
      </button>
    </div>
  );
}
