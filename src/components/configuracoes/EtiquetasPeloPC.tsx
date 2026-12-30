// Etiquetas do WhatsApp pelo OpenWA do PC: funciona sem o WhatsApp Web aberto, inclusive pelo celular.
// Mostra quando o PC leu as etiquetas por último, quantos pedidos esperam e o botão "Sincronizar agora".
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Download, Loader2, RefreshCw, Tags } from "lucide-react";
import { toast } from "sonner";
import { etiquetasLidasPeloPC, pedidosNaFila } from "@/lib/etiquetasOpenWA";

const haQuanto = (iso: string) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return "agora há pouco";
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `há ${h} h` : new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
};

export function EtiquetasPeloPC({ compacto = false }: { compacto?: boolean }) {
  const [info, setInfo] = useState<{ lidasEm: string | null; nomes: number; fila: number } | null>(null);
  const [rodando, setRodando] = useState(false);
  const ler = useCallback(async () => {
    const [e, fila] = await Promise.all([etiquetasLidasPeloPC(), pedidosNaFila()]);
    setInfo({ lidasEm: e.lidasEm, nomes: e.nomes.length, fila });
  }, []);
  useEffect(() => {
    ler();
    const t = window.setInterval(ler, 30000);
    return () => window.clearInterval(t);
  }, [ler]);

  const sincronizar = async () => {
    setRodando(true);
    window.dispatchEvent(new Event("inmovya:sincronizar-etiquetas"));
    await new Promise((r) => setTimeout(r, 4000));
    await ler();
    setRodando(false);
    window.dispatchEvent(new Event("refreshLeads"));
    toast.success("Etiquetas conferidas", { description: "O que mudou no WhatsApp já foi aplicado nos leads." });
  };

  const ativo = !!info?.lidasEm && Date.now() - new Date(info.lidasEm).getTime() < 10 * 60000;
  return (
    <section className={`rounded-2xl border bg-card shadow-card space-y-3 ${compacto ? "p-4" : "p-5 sm:p-6"}`}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0"><Tags className="w-5 h-5" /></div>
        <div className="flex-1 min-w-[180px]">
          <h2 className="font-bold text-lg leading-tight">Etiquetas do WhatsApp</h2>
          <p className="text-sm text-muted-foreground">
            {info === null
              ? "Conferindo…"
              : info.lidasEm
                ? <>Lidas pelo seu PC {haQuanto(info.lidasEm)}{info.fila ? ` · ${info.fila} mudança(s) esperando o PC` : ""}{!ativo && " · o PC parece desligado"}</>
                : "O PC ainda não mandou as etiquetas. Atualize o OpenWA do PC (botão abaixo)."}
          </p>
        </div>
        <Button size="sm" className="gap-1.5" onClick={sincronizar} disabled={rodando}>
          {rodando ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Sincronizar agora
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Funciona pelo celular: o OpenWA do seu PC lê as etiquetas a cada 2 minutos, e o que você muda no Inmovya vai para o WhatsApp pelo PC. O PC precisa estar ligado.
      </p>
      {!compacto && (
        <a href="/downloads/openwa-atualizar.zip" download className="inline-flex">
          <Button variant="outline" size="sm" className="gap-1.5"><Download className="w-4 h-4" /> Atualizar o OpenWA do PC</Button>
        </a>
      )}
    </section>
  );
}
