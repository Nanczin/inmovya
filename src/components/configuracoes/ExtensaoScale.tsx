// Inmovya Scale para download: o build empacota a versão do código em /downloads/inmovya-scale.zip
// (scripts/empacotar-scale.mjs). Aqui mostra a versão disponível, a instalada neste Chrome e o botão de baixar.
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Download, Puzzle, X } from "lucide-react";
import { checarExtensao, extensaoAtualizada, versaoExtensao } from "@/lib/esteiras";

export type InfoScale = { versao: string; gerado_em: string; tamanho: number };
export const LINK_SCALE = "/downloads/inmovya-scale.zip";

let cache: Promise<InfoScale | null> | null = null;
export function versaoDisponivelScale() {
  cache ||= fetch(`/downloads/inmovya-scale.json?t=${Date.now()}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return cache;
}

/** Versão instalada neste Chrome (null = não instalada) e a disponível para baixar. */
export function useVersoesScale() {
  const [estado, setEstado] = useState<{ instalada: string | null; temExtensao: boolean; disponivel: InfoScale | null; carregado: boolean }>({ instalada: null, temExtensao: false, disponivel: null, carregado: false });
  useEffect(() => {
    let vivo = true;
    Promise.all([checarExtensao(), versaoDisponivelScale()]).then(([ok, disp]) => {
      if (vivo) setEstado({ instalada: ok ? versaoExtensao : null, temExtensao: ok, disponivel: disp, carregado: true });
    });
    return () => { vivo = false; };
  }, []);
  const desatualizada = !!(estado.temExtensao && estado.disponivel && !extensaoAtualizada(estado.disponivel.versao));
  return { ...estado, desatualizada };
}

export function ExtensaoScale() {
  const v = useVersoesScale();
  const kb = v.disponivel ? `${Math.round(v.disponivel.tamanho / 1024)} KB` : "";
  return (
    <section className="rounded-2xl border bg-card p-5 sm:p-6 shadow-card space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center"><Puzzle className="w-5 h-5" /></div>
        <div className="flex-1 min-w-[180px]">
          <h2 className="font-bold text-lg leading-tight">Inmovya Scale</h2>
          <p className="text-sm text-muted-foreground">
            {!v.carregado ? "Conferindo…" : v.temExtensao ? `Instalada: ${v.instalada || "versão antiga"}${v.desatualizada ? ` · nova versão ${v.disponivel!.versao} disponível` : " · atualizada"}` : "Não instalada neste Chrome"}
          </p>
        </div>
        {v.disponivel && (
          <Button asChild className="gap-1.5">
            <a href={LINK_SCALE} download={`inmovya-scale-${v.disponivel.versao}.zip`}><Download className="w-4 h-4" /> Baixar {v.disponivel.versao}</a>
          </Button>
        )}
      </div>
      {v.disponivel && (
        <ol className="text-xs text-muted-foreground list-decimal pl-4 space-y-0.5">
          {v.temExtensao ? (
            <>
              <li>Baixe e extraia o arquivo por cima da pasta atual do Inmovya Scale.</li>
              <li>Em <code>chrome://extensions</code>, clique em <b>Recarregar</b> no Inmovya Scale.</li>
              <li>Recarregue o Inmovya e o WhatsApp Web.</li>
            </>
          ) : (
            <>
              <li>Baixe e extraia o arquivo numa pasta fixa ({kb}).</li>
              <li>Em <code>chrome://extensions</code>, ligue o <b>Modo do desenvolvedor</b> e clique em <b>Carregar sem compactação</b>.</li>
              <li>Escolha a pasta <b>inmovya-scale</b> e recarregue o Inmovya.</li>
            </>
          )}
        </ol>
      )}
    </section>
  );
}

/** Faixa no topo quando a extensão instalada está mais velha que a disponível. */
export function AvisoNovaVersaoScale() {
  const v = useVersoesScale();
  const chave = v.disponivel ? `inmovya.scale.aviso.${v.disponivel.versao}` : "";
  const [fechado, setFechado] = useState(false);
  useEffect(() => { if (chave) setFechado(localStorage.getItem(chave) === "1"); }, [chave]);
  if (!v.desatualizada || fechado) return null;
  return (
    <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm mb-3">
      <Puzzle className="w-4 h-4 text-amber-600 shrink-0" />
      <span className="flex-1">Nova versão do Inmovya Scale: <b>{v.disponivel!.versao}</b> (você tem {v.instalada || "uma versão antiga"}).</span>
      <a href={LINK_SCALE} download={`inmovya-scale-${v.disponivel!.versao}.zip`} className="inline-flex items-center gap-1 font-semibold underline"><Download className="w-3.5 h-3.5" /> Baixar</a>
      <button type="button" title="Fechar" onClick={() => { localStorage.setItem(chave, "1"); setFechado(true); }} className="text-muted-foreground hover:text-foreground"><X className="w-4 h-4" /></button>
    </div>
  );
}
