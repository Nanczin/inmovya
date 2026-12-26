// Onde buscar imóveis: QuintoAndar, Órulo ou os dois (fica salvo neste computador)
import { useEffect, useState } from "react";
import { getFontes, setFontes, type FonteBusca } from "@/lib/inmovyaIA";

const NOMES: Record<FonteBusca, string> = { quintoandar: "QuintoAndar", orulo: "Órulo" };
const DICA: Record<FonteBusca, string> = { quintoandar: "Prontos e usados", orulo: "Lançamentos, na planta e prontos novos" };

export function FontesBusca({ className = "" }: { className?: string }) {
  const [f, setF] = useState<FonteBusca[]>(getFontes());
  useEffect(() => {
    const att = () => setF(getFontes());
    window.addEventListener("inmovya:fontes", att);
    return () => window.removeEventListener("inmovya:fontes", att);
  }, []);
  const alternar = (k: FonteBusca) => {
    const n = f.includes(k) ? f.filter((x) => x !== k) : [...f, k];
    if (!n.length) return; // pelo menos uma
    setF(n);
    setFontes(n);
  };
  return (
    <div className={`flex flex-wrap items-center gap-1.5 text-[11px] ${className}`}>
      <span className="text-muted-foreground">Buscar em:</span>
      {(["quintoandar", "orulo"] as FonteBusca[]).map((k) => (
        <button key={k} type="button" title={DICA[k]} onClick={() => alternar(k)}
          className={`rounded-full border px-2.5 py-0.5 font-medium transition ${f.includes(k) ? "bg-[#013459] text-white border-[#013459]" : "text-muted-foreground hover:bg-muted"}`}>
          {f.includes(k) ? "✓ " : ""}{NOMES[k]}
        </button>
      ))}
      {f.length === 2 && <span className="text-muted-foreground">(os dois)</span>}
    </div>
  );
}
