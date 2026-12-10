// Deixa os textos d'O Plano fáceis de ler: uma frase por linha, falas entre aspas num balão,
// roteiros "1) 2) 3)" em lista e destaque em valores, porcentagens, horários e dias.
import { Fragment, type ReactNode } from "react";
import { ArrowRight, MessageSquareQuote } from "lucide-react";

const DESTAQUE =
  /(R\$\s?[\d.,]+(?:\s?(?:mil|milhões|milhão|mi|k))?|\d{1,3}(?:[.,]\d+)?\s?%|\b\d{1,2}(?::\d{2}|h\d{0,2})(?![\d/])|\b(?:hoje|amanhã|segunda|terça|quarta|quinta|sexta|sábado|domingo)(?:-feira)?\b|\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b)/gi;

/** Negrito nos pontos importantes (dinheiro, %, horários, dias). */
function destacar(texto: string, chave = ""): ReactNode[] {
  const partes = texto.split(DESTAQUE);
  return partes.map((p, i) =>
    i % 2 === 1 ? (
      <strong key={`${chave}${i}`} className="font-semibold text-foreground">
        {p}
      </strong>
    ) : (
      <Fragment key={`${chave}${i}`}>{p}</Fragment>
    )
  );
}

type Bloco = { tipo: "frase"; texto: string } | { tipo: "fala"; texto: string } | { tipo: "passos"; itens: string[] };

/** Quebra em frases (sem quebrar dentro de aspas), falas e listas numeradas. */
function blocos(texto: string): Bloco[] {
  // roteiro numerado: "... 1) ... 2) ... 3) ..." vira lista (cada item pode ser uma fala entre aspas)
  const ini = texto.search(/(^|\s)1\)\s/);
  if (ini >= 0 && /\s2\)\s/.test(texto.slice(ini))) {
    const antes = texto.slice(0, ini);
    const itens = texto
      .slice(ini)
      .trim()
      .split(/\s(?=\d{1,2}\)\s)/)
      .map((x) => x.replace(/^\d{1,2}\)\s*/, "").trim().replace(/^["“](.*)["”]$/, "$1"))
      .filter(Boolean);
    return [...blocos(antes), { tipo: "passos", itens }];
  }
  const out: Bloco[] = [];
  const reFala = /["“]([^"”]{3,})["”]/g;
  let ultimo = 0;
  let m: RegExpExecArray | null;
  const frases = (trecho: string) =>
    trecho
      .trim()
      .split(/(?<=[.!?;])\s+(?=[A-ZÀÁÉÍÓÚÂÊÔÃÕÇ0-9])/)
      .map((x) => x.trim())
      .filter((x) => x && !/^[.,;:]+$/.test(x))
      .forEach((x) => out.push({ tipo: "frase", texto: x }));
  while ((m = reFala.exec(texto))) {
    frases(texto.slice(ultimo, m.index));
    out.push({ tipo: "fala", texto: m[1].trim() });
    ultimo = m.index + m[0].length;
  }
  frases(texto.slice(ultimo));
  return out;
}

/** "Já pode passar para 50%" vira uma etiqueta à parte. */
function separarSugestaoDeEtapa(texto: string) {
  const re = /\s*(?:já\s+)?(?:pode|dá para|da para)\s+passar\s+(?:para|pra)\s+(\d{2}%|fechado)\.?/i;
  const m = texto.match(re);
  return m ? { resto: texto.replace(re, " ").trim(), etapa: m[1] } : { resto: texto, etapa: null as string | null };
}

export function TextoPlano({ texto, className = "" }: { texto?: string | null; className?: string }) {
  if (!texto) return null;
  const { resto, etapa } = separarSugestaoDeEtapa(texto);
  const bs = blocos(resto);
  return (
    <div className={`space-y-1.5 leading-relaxed ${className}`}>
      {bs.map((b, i) =>
        b.tipo === "fala" ? (
          <div key={i} className="flex gap-2 rounded-lg border-l-4 border-primary/60 bg-primary/[0.07] px-3 py-2 text-[0.95em]">
            <MessageSquareQuote className="w-4 h-4 mt-0.5 shrink-0 text-primary/70" aria-hidden />
            <span className="italic">“{destacar(b.texto, `f${i}`)}”</span>
          </div>
        ) : b.tipo === "passos" ? (
          <ol key={i} className="space-y-1 pl-1">
            {b.itens.map((it, j) => (
              <li key={j} className="flex gap-2">
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-primary/15 text-primary text-[11px] font-bold shrink-0 mt-0.5">{j + 1}</span>
                <span className="italic">“{destacar(it.replace(/^["“]|["”]$/g, ""), `p${i}${j}`)}”</span>
              </li>
            ))}
          </ol>
        ) : (
          <p key={i} className={/^se\b/i.test(b.texto) ? "pl-3 border-l-2 border-muted-foreground/30" : ""}>
            {destacar(b.texto, `t${i}`)}
          </p>
        )
      )}
      {etapa && (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-2.5 py-0.5 text-xs font-semibold">
          <ArrowRight className="w-3 h-3" /> Pode passar para {etapa}
        </span>
      )}
    </div>
  );
}
