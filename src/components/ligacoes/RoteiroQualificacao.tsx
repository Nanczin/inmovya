// Oferta Ativa: roteiro de qualificação em "slides". Aparece quando o lead atende (o ajudante do Windows
// vê o cronômetro da ligação no Vincular ao Celular) ou quando você abre na mão. No fim da ligação mostra o
// resumo para pôr (ou não) nas notas e marcar se o lead é interessante.
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight, X } from "lucide-react";

export const PERGUNTAS_QUALIFICACAO: { pergunta: string; curta: string; opcoes?: string[] }[] = [
  { pergunta: "Você investe em imóveis atualmente?", curta: "Investe hoje", opcoes: ["Sim", "Não", "Já investiu", "Primeiro investimento"] },
  { pergunta: "Você busca imóveis para Airbnb ou locação tradicional?", curta: "Objetivo", opcoes: ["Airbnb", "Locação tradicional", "Os dois", "Moradia"] },
  { pergunta: "Tem preferência por alguma região de São Paulo?", curta: "Região", opcoes: ["Zona Sul", "Centro", "Zona Oeste", "Sem preferência"] },
  { pergunta: "Quanto pretende investir?", curta: "Investimento", opcoes: ["Até R$ 500 mil", "R$ 500 mil a 1 mi", "Acima de R$ 1 mi"] },
  { pergunta: "Você costuma pagar à vista ou financiar?", curta: "Pagamento", opcoes: ["À vista", "Financiar", "Parte e parte"] },
  { pergunta: "Quanto de entrada você tem disponível?", curta: "Entrada" },
  { pergunta: "Em quanto tempo pretende realizar esse investimento?", curta: "Prazo", opcoes: ["Imediato", "Até 3 meses", "Até 6 meses", "Mais de 1 ano"] },
];

export type EstadoChamada = "chamando" | "em_chamada" | "encerrada" | "nao_atendeu" | "desconhecido" | null;

export function RoteiroQualificacao({
  estado,
  tempo,
  abertoNaMao,
  onFechar,
  onPorNasNotas,
  onInteressante,
}: {
  estado: EstadoChamada;
  tempo: string;
  abertoNaMao: boolean;
  onFechar: () => void;
  onPorNasNotas: (texto: string) => void;
  onInteressante: (sim: boolean) => void;
}) {
  const [atual, setAtual] = useState(0);
  const [respostas, setRespostas] = useState<string[]>(() => PERGUNTAS_QUALIFICACAO.map(() => ""));
  const [jaPos, setJaPos] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  const atendeu = useRef(false);
  if (estado === "em_chamada") atendeu.current = true;

  const terminou = (estado === "encerrada" && atendeu.current) || (abertoNaMao && estado === "encerrada");
  const respondidas = respostas.filter((r) => r.trim()).length;
  const resumo = useMemo(
    () =>
      "Qualificação (ligação):\n" +
      PERGUNTAS_QUALIFICACAO.map((p, i) => (respostas[i].trim() ? `• ${p.curta}: ${respostas[i].trim()}` : null))
        .filter(Boolean)
        .join("\n"),
    [respostas]
  );

  useEffect(() => {
    if (!terminou) campo.current?.focus();
  }, [atual, terminou]);

  const responder = (v: string) => setRespostas((r) => r.map((x, i) => (i === atual ? v : x)));
  const ir = (d: number) => setAtual((a) => Math.min(PERGUNTAS_QUALIFICACAO.length - 1, Math.max(0, a + d)));
  const p = PERGUNTAS_QUALIFICACAO[atual];

  return (
    <div className="rounded-2xl border-2 border-emerald-400 bg-gradient-to-br from-emerald-50 to-background p-4 shadow-lg dark:from-emerald-950/60">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-bold">
          {estado === "em_chamada" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-2.5 py-0.5 text-white">
              <span className="h-2 w-2 animate-pulse rounded-full bg-white" /> Em ligação {tempo}
            </span>
          ) : terminou ? (
            <span className="rounded-full bg-slate-700 px-2.5 py-0.5 text-white">Ligação encerrada {tempo}</span>
          ) : (
            <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-slate-800 dark:bg-slate-800 dark:text-slate-100">Roteiro de qualificação</span>
          )}
          <span className="text-xs font-semibold text-muted-foreground">{respondidas}/{PERGUNTAS_QUALIFICACAO.length} respondidas</span>
        </div>
        <button type="button" onClick={onFechar} className="rounded-full p-1 hover:bg-black/10" aria-label="Fechar roteiro">
          <X className="h-4 w-4" />
        </button>
      </div>

      {!terminou ? (
        <>
          <div className="mb-1 text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
            Pergunta {atual + 1} de {PERGUNTAS_QUALIFICACAO.length}
          </div>
          <div key={atual} className="animate-in fade-in slide-in-from-right-4 duration-300">
            <p className="mb-3 text-xl font-bold leading-snug sm:text-2xl">{p.pergunta}</p>
            {p.opcoes && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {p.opcoes.map((o) => (
                  <button
                    key={o}
                    type="button"
                    onClick={() => {
                      responder(o);
                      campo.current?.focus();
                      if (atual < PERGUNTAS_QUALIFICACAO.length - 1) setTimeout(() => ir(1), 150);
                    }}
                    className={`rounded-full border px-3 py-1 text-sm font-semibold transition ${
                      respostas[atual] === o ? "border-emerald-600 bg-emerald-600 text-white" : "border-border bg-background hover:border-emerald-500"
                    }`}
                  >
                    {o}
                  </button>
                ))}
              </div>
            )}
            <input
              ref={campo}
              value={respostas[atual]}
              onChange={(e) => responder(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  ir(1);
                }
              }}
              placeholder="Resposta do lead (Enter = próxima)"
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            <Button type="button" variant="outline" size="sm" disabled={atual === 0} onClick={() => ir(-1)}>
              <ChevronLeft className="mr-1 h-4 w-4" /> Anterior
            </Button>
            <div className="flex gap-1.5">
              {PERGUNTAS_QUALIFICACAO.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setAtual(i)}
                  aria-label={`Pergunta ${i + 1}`}
                  className={`h-2.5 rounded-full transition-all ${i === atual ? "w-6 bg-emerald-600" : respostas[i].trim() ? "w-2.5 bg-emerald-400" : "w-2.5 bg-slate-300 dark:bg-slate-600"}`}
                />
              ))}
            </div>
            <Button type="button" size="sm" className="bg-emerald-600 text-white hover:bg-emerald-700" disabled={atual === PERGUNTAS_QUALIFICACAO.length - 1} onClick={() => ir(1)}>
              Próxima <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </>
      ) : (
        <div className="space-y-3">
          {respondidas ? (
            <ul className="space-y-1 rounded-lg bg-background/70 p-3 text-sm">
              {PERGUNTAS_QUALIFICACAO.map((q, i) =>
                respostas[i].trim() ? (
                  <li key={i}>
                    <b>{q.curta}:</b> {respostas[i]}
                  </li>
                ) : null
              )}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhuma resposta anotada nesta ligação.</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {respondidas > 0 && (
              <Button
                type="button"
                variant="outline"
                disabled={jaPos}
                onClick={() => {
                  onPorNasNotas(resumo);
                  setJaPos(true);
                }}
              >
                {jaPos ? "✓ Está nas notas" : "Pôr nas notas (descrição)"}
              </Button>
            )}
            <span className="ml-auto text-sm font-semibold">Lead interessante?</span>
            <Button type="button" className="bg-emerald-600 text-white hover:bg-emerald-700" onClick={() => onInteressante(true)}>
              Sim
            </Button>
            <Button type="button" variant="outline" onClick={() => onInteressante(false)}>
              Não
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
