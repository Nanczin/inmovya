// Tempo entre envios: das mensagens avulsas (Copiloto, apresentação, conversas) e das esteiras.
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { getIntervaloEnvioMin, INTERVALO_MINIMO_MIN, setIntervaloEnvioMin } from "@/lib/openwa";
import { getTempoEnvio, setTempoEnvio, TEMPO_MINIMO_MIN, type TempoEnvio } from "@/lib/variacao";

export function ConfigTempoEnvio() {
  const [avulso, setAvulso] = useState(getIntervaloEnvioMin());
  const [est, setEst] = useState<TempoEnvio>(getTempoEnvio());
  const mudarEst = (t: Partial<TempoEnvio>) => { const n = { ...est, ...t }; setEst(n); setTempoEnvio(n); };
  return (
    <div className="rounded-xl border p-4 space-y-3">
      <div>
        <p className="text-sm font-semibold">⏱ Tempo entre envios</p>
        <p className="text-xs text-muted-foreground">Quanto o Inmovya espera entre uma mensagem e outra no WhatsApp. Mínimo de {INTERVALO_MINIMO_MIN} min, para não correr risco de bloqueio.</p>
      </div>
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="min-w-[230px]">Mensagens avulsas <span className="text-xs text-muted-foreground">(Copiloto, apresentações, conversas)</span></span>
        <Input type="number" min={INTERVALO_MINIMO_MIN} step={0.5} className="h-8 w-20" value={avulso}
          onChange={(e) => { const v = Number(e.target.value); setAvulso(v); if (v >= INTERVALO_MINIMO_MIN) setIntervaloEnvioMin(v); }}
          onBlur={() => { const v = Math.max(INTERVALO_MINIMO_MIN, Number(avulso) || INTERVALO_MINIMO_MIN); setAvulso(v); setIntervaloEnvioMin(v); }} />
        <span className="text-xs text-muted-foreground">min</span>
      </label>
      <div className="space-y-1.5 text-sm">
        <span>Esteiras <span className="text-xs text-muted-foreground">(entre um lead e outro)</span></span>
        <label className="flex items-start gap-2 text-xs cursor-pointer">
          <input type="radio" name="tempo-est-cfg" className="mt-0.5" checked={est.modo === "auto"} onChange={() => mudarEst({ modo: "auto" })} />
          <span><b>Automático (recomendado)</b> — sorteia de 2 a 4 min e faz uma pausa de 10 a 25 min a cada 12 a 22 envios.</span>
        </label>
        <label className="flex flex-wrap items-center gap-1.5 text-xs cursor-pointer">
          <input type="radio" name="tempo-est-cfg" checked={est.modo === "fixo"} onChange={() => mudarEst({ modo: "fixo" })} />
          <b>Definir:</b> entre
          <Input type="number" min={TEMPO_MINIMO_MIN} className="h-7 w-16 text-xs" value={est.minMin}
            onChange={(e) => { const v = Math.max(TEMPO_MINIMO_MIN, Number(e.target.value) || TEMPO_MINIMO_MIN); mudarEst({ modo: "fixo", minMin: v, maxMin: Math.max(v, est.maxMin) }); }} />
          e
          <Input type="number" min={TEMPO_MINIMO_MIN} className="h-7 w-16 text-xs" value={est.maxMin}
            onChange={(e) => mudarEst({ modo: "fixo", maxMin: Math.max(est.minMin, Number(e.target.value) || est.minMin) })} />
          min
        </label>
      </div>
      <p className="text-[11px] text-muted-foreground">Fica salvo neste computador. O tempo das esteiras é o mesmo que aparece no ⏱ da tela Esteiras.</p>
    </div>
  );
}
