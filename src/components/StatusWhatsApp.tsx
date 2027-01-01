// Indicador sempre visível: o WhatsApp Web (via Inmovya Scale) está conectado e com as conversas carregadas?
import { useEffect, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ehCelular, verificarWhatsApp, type ProntidaoWA } from "@/lib/oPlano";

export function StatusWhatsApp({ cartao = false }: { cartao?: boolean } = {}) {
  const [estado, setEstado] = useState<ProntidaoWA | null>(null);
  const celular = ehCelular();

  useEffect(() => {
    if (celular) return;
    let vivo = true;
    const checar = () => verificarWhatsApp().then((e) => vivo && setEstado(e)).catch(() => undefined);
    checar();
    const t = window.setInterval(checar, 30000);
    const aoVoltar = () => document.visibilityState === "visible" && checar();
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      vivo = false;
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [celular]);

  const ok = !!estado?.pronto;
  const cor = celular ? "bg-muted-foreground/50" : !estado ? "bg-muted-foreground/40 animate-pulse" : ok ? "bg-emerald-500" : "bg-red-500";
  const rotulo = celular ? "WhatsApp pelo computador" : !estado ? "Verificando WhatsApp…" : ok ? "WhatsApp conectado" : "WhatsApp não conectado";

  const detalhe = celular
    ? "Os pedidos feitos aqui são completados com as conversas pelo Inmovya aberto no computador, com o WhatsApp Web e o Inmovya Scale."
    : estado
      ? ok
        ? `Conversas e etiquetas carregadas (${estado.dica}). O Plano lê as conversas normalmente.`
        : estado.dica
      : "Conferindo a extensão e o WhatsApp Web…";

  if (cartao)
    return (
      <section className="rounded-2xl border bg-card p-5 sm:p-6 shadow-card space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`w-2.5 h-2.5 rounded-full ${cor}`} aria-hidden />
          <h2 className="font-semibold flex-1 min-w-0">WhatsApp Web (Inmovya Scale)</h2>
          {!celular && (
            <button type="button" className="text-xs font-semibold text-primary hover:underline" onClick={() => { setEstado(null); verificarWhatsApp().then(setEstado).catch(() => undefined); }}>
              Verificar agora
            </button>
          )}
        </div>
        <p className="text-sm font-medium">{celular ? "No celular o WhatsApp é lido pelo computador" : rotulo}{!celular && estado?.texto && estado.texto !== rotulo ? ` — ${estado.texto}` : ""}</p>
        <p className="text-xs text-muted-foreground">{detalhe}</p>
      </section>
    );

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold hover:bg-muted/60 shrink-0" aria-label={rotulo} title={rotulo}>
          <span className={`w-2 h-2 rounded-full ${cor}`} aria-hidden />
          <span className="hidden md:inline">{rotulo}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 text-sm space-y-1.5">
        <p className="font-semibold">{celular ? "No celular o WhatsApp é lido pelo computador" : estado?.texto || "Verificando…"}</p>
        <p className="text-muted-foreground">
          {celular
            ? "Os pedidos feitos aqui são completados com as conversas pelo Inmovya aberto no computador, com o WhatsApp Web e o Inmovya Scale."
            : estado
              ? ok
                ? `Conversas e etiquetas carregadas (${estado.dica}). O Plano lê as conversas normalmente.`
                : estado.dica
              : "Conferindo a extensão e o WhatsApp Web…"}
        </p>
        {!celular && (
          <button type="button" className="text-xs font-semibold text-primary hover:underline" onClick={() => verificarWhatsApp().then(setEstado)}>
            Verificar agora
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}
