// Barrinha do Piloto em todas as telas: o bloco de agora, o progresso e o atalho para a ação.
// Avisa quando um bloco novo começa. Dá para recolher (volta no próximo bloco).
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowRight, Compass, X } from "lucide-react";
import { minutos, agoraMin } from "@/lib/playbook";
import { usePiloto, executarAcao } from "@/components/PilotoModule";

const K_RECOLHIDO = "inmovya_piloto_recolhido";

export function PilotoMini({ activeModule, onIr }: { activeModule: string; onIr: (m: string, p?: any) => void }) {
  const { agora, sit, nums } = usePiloto();
  const b = sit.atual;
  const chaveBloco = b ? `${agora.toDateString()}:${b.id}` : "";
  const [recolhido, setRecolhido] = useState(() => {
    try {
      return localStorage.getItem(K_RECOLHIDO) || "";
    } catch {
      return "";
    }
  });
  const ultimo = useRef<string | null>(null);

  // bloco novo começou: avisa
  useEffect(() => {
    if (ultimo.current === null) {
      ultimo.current = chaveBloco;
      return;
    }
    if (chaveBloco && chaveBloco !== ultimo.current && b && !b.pausa) {
      const primeira = b.acoes[0];
      toast(`Agora: ${b.titulo}`, {
        description: `${b.inicio}–${b.fim} · ${b.entrega}`,
        duration: 15000,
        action: primeira ? { label: primeira.rotulo, onClick: () => executarAcao(primeira, onIr) } : { label: "Ver piloto", onClick: () => onIr("piloto") },
      });
    }
    ultimo.current = chaveBloco;
  }, [chaveBloco]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!b || activeModule === "piloto" || recolhido === chaveBloco) return null;

  const meta = b.meta?.find((x) => x.alvo > 0);
  const v = meta && nums ? nums[meta.metrica] : null;
  const falta = Math.max(1, Math.round(minutos(b.fim) - agoraMin(agora)));
  const acao = b.acoes[0];
  const recolher = () => {
    setRecolhido(chaveBloco);
    try {
      localStorage.setItem(K_RECOLHIDO, chaveBloco);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="fixed z-40 bottom-[calc(var(--barra-mobile,0px)+0.75rem)] left-3 right-3 sm:left-auto sm:right-4 sm:bottom-4 sm:w-[360px] print:hidden">
      <div className="flex items-center gap-2 rounded-2xl border border-white/10 px-3 py-2.5 text-white shadow-2xl backdrop-blur-xl" style={{ background: "linear-gradient(135deg,rgba(1,52,89,.94),rgba(10,79,134,.94))" }}>
        <button onClick={() => onIr("piloto")} className="flex items-center gap-2.5 min-w-0 flex-1 text-left" aria-label="Abrir o Piloto do dia">
          <span className="relative grid place-items-center w-8 h-8 rounded-xl bg-white/10 shrink-0">
            <Compass className="w-4 h-4" />
            <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[#013459] animate-pulse" />
          </span>
          <span className="min-w-0">
            <span className="block text-[11px] text-sky-200/90 tabular-nums">
              {b.inicio}–{b.fim} · faltam {falta >= 60 ? `${Math.floor(falta / 60)}h${String(falta % 60).padStart(2, "0")}` : `${falta} min`}
            </span>
            <span className="block text-sm font-bold truncate">{b.titulo}</span>
            {meta && v !== null && (
              <span className="block text-[11px] text-white/75 tabular-nums">
                {v}/{meta.alvo} {meta.rotulo}
              </span>
            )}
          </span>
        </button>
        {acao && (
          <button
            onClick={() => executarAcao(acao, onIr)}
            className="shrink-0 inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#ffd38a] to-[#f5a142] text-[#2a1503] px-3 py-1.5 text-xs font-bold"
          >
            {acao.rotulo.length > 16 ? "Ir" : acao.rotulo} <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
        <button onClick={recolher} className="shrink-0 p-1 text-white/60 hover:text-white" aria-label="Recolher até o próximo bloco" title="Recolher até o próximo bloco">
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
