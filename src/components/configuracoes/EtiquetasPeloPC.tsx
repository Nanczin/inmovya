// Etiquetas do WhatsApp pelo OpenWA do PC: funciona sem o WhatsApp Web aberto, inclusive pelo celular.
// Mostra quando o PC leu as etiquetas por último, quantos pedidos esperam e o botão "Sincronizar agora".
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Clock, Download, Loader2, RefreshCw, Tags, X } from "lucide-react";
import { toast } from "sonner";
import { cancelarPedido, etiquetasLidasPeloPC, pcLigado, pedidosGuardados, type PedidoGuardado } from "@/lib/etiquetasOpenWA";

const haQuanto = (iso: string) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return "agora há pouco";
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `há ${h} h` : new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
};

export function EtiquetasPeloPC({ compacto = false }: { compacto?: boolean }) {
  const [info, setInfo] = useState<{ lidasEm: string | null; nomes: number; fila: number } | null>(null);
  const [guardados, setGuardados] = useState<PedidoGuardado[]>([]);
  const [rodando, setRodando] = useState(false);
  const ler = useCallback(async () => {
    const [e, lista] = await Promise.all([etiquetasLidasPeloPC(), pedidosGuardados()]);
    setInfo({ lidasEm: e.lidasEm, nomes: e.nomes.length, fila: lista.length });
    setGuardados(lista);
  }, []);
  const cancelar = async (p: PedidoGuardado) => {
    await cancelarPedido(p.id);
    toast.success("Comando cancelado", { description: p.nome || p.telefone });
    ler();
  };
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

  const ativo = pcLigado(info?.lidasEm ?? null);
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
                ? ativo
                  ? <>PC ligado · etiquetas lidas {haQuanto(info.lidasEm)}{info.fila ? ` · ${info.fila} comando(s) sendo aplicados` : ""}</>
                  : <>PC desligado (última leitura {haQuanto(info.lidasEm)}){info.fila ? ` · ${info.fila} comando(s) guardado(s): vão para o WhatsApp quando o PC ligar` : " · o que você mudar fica guardado até ele ligar"}</>
                : "O PC ainda não mandou as etiquetas. Atualize o OpenWA do PC (botão abaixo)."}
          </p>
        </div>
        <Button size="sm" className="gap-1.5" onClick={sincronizar} disabled={rodando}>
          {rodando ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Sincronizar agora
        </Button>
      </div>
      {guardados.length > 0 && (
        <div className="rounded-xl border divide-y">
          <div className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-muted-foreground"><Clock className="w-3.5 h-3.5" /> {ativo ? "Sendo aplicados no WhatsApp" : "Guardados para quando o PC ligar"}</div>
          {guardados.map((p) => (
            <div key={p.id} className="flex items-center gap-2 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <div className="font-medium truncate">{p.nome || p.telefone}</div>
                <div className="text-xs text-muted-foreground truncate">
                  {p.adicionar.length ? `põe ${p.adicionar.join(", ")}` : "tira todas as etiquetas"}
                  {" · "}{new Date(p.criado_em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                </div>
              </div>
              <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0" onClick={() => cancelar(p)} aria-label={`Cancelar o comando de ${p.nome || p.telefone}`}><X className="w-4 h-4" /></Button>
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Funciona pelo celular: o OpenWA do seu PC lê as etiquetas a cada 2 minutos, e o que você muda no Inmovya vai para o WhatsApp pelo PC. Com o PC desligado, os comandos ficam guardados e são aplicados assim que ele ligar.
      </p>
      {!compacto && (
        <a href="/downloads/openwa-atualizar.zip" download className="inline-flex">
          <Button variant="outline" size="sm" className="gap-1.5"><Download className="w-4 h-4" /> Atualizar o OpenWA do PC</Button>
        </a>
      )}
    </section>
  );
}
