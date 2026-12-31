// Tela Hoje: o roteiro do dia, passo a passo, pela rotina comercial do Estevão.
// Mostra o que fazer AGORA, o que vem depois e por que cada bloco importa, com o botão para ir direto.
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ArrowRight, Check, Clock, Coffee, Lightbulb } from "lucide-react";

type Ir = (modulo: string, params?: any) => void;
type Bloco = {
  id: string;
  ini: string; // HH:MM
  fim: string;
  titulo: string;
  porque: string; // por que este bloco vem agora
  como: string; // como fazer bem
  numero?: string; // o que tem para fazer (ex.: "4 leads no 70%")
  ir?: { rotulo: string; fazer: () => void };
  pausa?: boolean;
};

const min = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

export function RoteiroDoDia({
  onIr,
  leads70,
  responderam,
  quentes,
  esteiraHoje,
  disparo,
  ligacoes,
  metaLigacoes,
  nineBoxFeito,
}: {
  onIr?: Ir;
  leads70: number;
  responderam: number;
  quentes: number;
  esteiraHoje: number;
  disparo: number;
  ligacoes: number;
  metaLigacoes: number;
  nineBoxFeito: boolean;
}) {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setAgora(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const dia = agora.getDay(); // 0 domingo, 6 sábado
  const copiloto = () => window.dispatchEvent(new CustomEvent("inmovya:copiloto", { detail: { aba: "leads" } }));
  const faltamLig = Math.max(0, metaLigacoes - ligacoes);

  const blocos: Bloco[] = useMemo(() => {
    const todos: Bloco[] = [
      {
        id: "70", ini: "09:10", fim: "09:30", titulo: "Falar com os leads no 70%",
        porque: "São os mais perto de fechar. Começar por eles garante que nenhuma visita, proposta ou documentação esfrie.",
        como: "Um passo por vez: confirme a visita, mande a proposta da unidade ou peça o documento que falta.",
        numero: leads70 ? `${leads70} lead${leads70 > 1 ? "s" : ""} no 70%` : "nenhum lead no 70% agora",
        ir: { rotulo: "Ver os leads quentes", fazer: copiloto },
      },
      {
        id: "nine", ini: "09:30", fim: "09:50", titulo: "Nine box e definição do dia",
        porque: "Registrar os números de ontem mostra onde o funil está travando e define a meta de hoje.",
        como: "Lance leads, interações, negociações e visitas de ontem. Fim de semana não conta, mas lead que chegou no sábado ou domingo conta no dia.",
        numero: nineBoxFeito ? "números de ontem registrados ✓" : "números de ontem ainda não registrados",
        ir: { rotulo: "Registrar", fazer: () => onIr?.("relatorios", { registrar: 1 }) },
      },
      {
        id: "est1", ini: "09:50", fim: "10:10", titulo: "Esteira de cada projeto (50% e 20%)",
        porque: "O follow-up no horário certo é o que faz o lead responder. Quem não recebe mensagem esquece de você.",
        como: "Toda mensagem com uma pergunta que leve ao próximo passo. Nos projetos na planta, cite a entrega.",
        numero: esteiraHoje ? `${esteiraHoje} lead${esteiraHoje > 1 ? "s" : ""} para receber hoje` : "esteira em dia",
        ir: { rotulo: "Abrir Esteiras", fazer: () => onIr?.("esteiras") },
      },
      {
        id: "daily", ini: "10:10", fim: "10:30", titulo: "Daily com o time",
        porque: "Alinha o dia e destrava os casos difíceis com quem já passou por eles.",
        como: "Leve os 2 ou 3 leads mais quentes e a objeção que está travando cada um.",
      },
      {
        id: "disp1", ini: "10:30", fim: "11:30", titulo: "Disparo durante a preleção",
        porque: "Reaquece a base que terminou a esteira. Cada resposta vira um lead novo para trabalhar no fim da manhã.",
        como: "Espace os envios (pelo menos 2 minutos) para não arriscar o WhatsApp.",
        numero: disparo ? `${disparo} lead${disparo > 1 ? "s" : ""} com a tag disparo` : undefined,
        ir: { rotulo: "Abrir Esteiras", fazer: () => onIr?.("esteiras") },
      },
      {
        id: "lig1", ini: "11:30", fim: "13:00", titulo: "Ligar para quem interagiu de manhã",
        porque: "Lead que acabou de responder atende o telefone. A ligação qualifica em minutos o que levaria dias no WhatsApp.",
        como: "Na ligação, feche objetivo, região, ticket e entrada, e já proponha o próximo passo.",
        numero: responderam || quentes ? `${responderam} respondeu · ${quentes} quentes` : "ninguém esperando resposta",
        ir: { rotulo: "Ver os leads quentes", fazer: copiloto },
      },
      { id: "almoco", ini: "13:00", fim: "14:10", titulo: "Almoço", porque: "Pausa de verdade: a tarde rende mais.", como: "", pausa: true },
      {
        id: "est2", ini: "14:10", fim: "16:00", titulo: "Segunda esteira (70%, 50% e 20%)",
        porque: "Quem respondeu de manhã precisa do próximo passo no mesmo dia, enquanto o interesse está alto.",
        como: "Responda primeiro quem respondeu; depois siga a esteira do dia.",
        numero: esteiraHoje ? `${esteiraHoje} na esteira de hoje` : undefined,
        ir: { rotulo: "Abrir Esteiras", fazer: () => onIr?.("esteiras") },
      },
      {
        id: "lig2", ini: "16:00", fim: "18:00", titulo: "Segunda rodada de ligações e disparo",
        porque: "A Oferta Ativa é o que enche o funil da semana que vem.",
        como: "Classifique cada ligação antes da próxima. Quem tem interesse vira lead no 20% na hora.",
        numero: faltamLig ? `${ligacoes} de ${metaLigacoes} ligações · faltam ${faltamLig}` : `meta de ${metaLigacoes} ligações batida ✓`,
        ir: { rotulo: "Abrir Oferta Ativa", fazer: () => onIr?.("ligacoes") },
      },
    ];
    // sábado: meio período (até o almoço)
    return dia === 6 ? todos.filter((b) => min(b.ini) < min("13:00")) : todos;
  }, [leads70, responderam, quentes, esteiraHoje, disparo, ligacoes, metaLigacoes, nineBoxFeito, faltamLig, dia]);

  const m = agora.getHours() * 60 + agora.getMinutes();
  const idxAgora = blocos.findIndex((b) => m >= min(b.ini) && m < min(b.fim));
  const idxProx = blocos.findIndex((b) => m < min(b.ini));
  const atual = idxAgora >= 0 ? blocos[idxAgora] : null;
  const proximo = idxProx >= 0 ? blocos[idxProx] : null;
  const terminou = !atual && !proximo;

  if (dia === 0) {
    return (
      <section className="rounded-2xl border bg-card p-5">
        <h2 className="font-bold flex items-center gap-2"><Coffee className="w-4 h-4" /> Domingo é descanso</h2>
        <p className="text-sm text-muted-foreground mt-1">Amanhã o roteiro começa às 09:10, pelos leads no 70%.</p>
      </section>
    );
  }

  const destaque = atual || proximo;
  return (
    <section className="rounded-2xl border bg-card p-4 sm:p-5 space-y-4" aria-labelledby="t-roteiro">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="t-roteiro" className="font-bold">Por onde seguir</h2>
        <span className="text-xs text-muted-foreground">sua rotina de {dia === 6 ? "sábado (meio período)" : "hoje"}</span>
      </div>

      {/* o passo da vez */}
      {terminou ? (
        <div className="rounded-2xl bg-primary/5 border border-primary/20 p-4">
          <div className="text-xs font-bold uppercase tracking-wide text-primary">Expediente encerrado</div>
          <p className="text-sm mt-1">
            {faltamLig ? `Ficaram ${faltamLig} ligações para a meta. ` : "Meta de ligações batida. "}
            Amanhã: comece às 09:10 pelos leads no 70% e registre o nine box às 09:30.
          </p>
        </div>
      ) : destaque ? (
        <div className="rounded-2xl p-4 text-white" style={{ background: "linear-gradient(135deg, #013459, #0a4f80)" }}>
          <div className="text-xs font-bold uppercase tracking-wide text-sky-200">
            {atual ? `Agora · até ${destaque.fim}` : `Próximo · às ${destaque.ini}`}
          </div>
          <div className="text-xl sm:text-2xl font-extrabold mt-0.5">{destaque.titulo}</div>
          {destaque.numero && <div className="text-sm font-semibold text-amber-200 mt-1">{destaque.numero}</div>}
          <p className="text-sm text-white/85 mt-2">{destaque.porque}</p>
          {destaque.como && (
            <p className="text-sm text-white/85 mt-1.5 flex gap-1.5"><Lightbulb className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" /> {destaque.como}</p>
          )}
          {destaque.ir && (
            <Button className="mt-3 bg-white text-[#013459] hover:bg-white/90" onClick={destaque.ir.fazer}>
              {destaque.ir.rotulo} <ArrowRight className="w-4 h-4 ml-1.5" />
            </Button>
          )}
        </div>
      ) : null}

      {/* o dia inteiro, em ordem */}
      <ol className="relative space-y-1">
        {blocos.map((b, i) => {
          const passou = m >= min(b.fim);
          const ehAgora = i === idxAgora;
          return (
            <li key={b.id} className={`flex items-center gap-3 rounded-xl px-2.5 py-2 ${ehAgora ? "bg-primary/10" : ""}`}>
              <span
                className={`w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-[11px] font-bold ${
                  passou ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : ehAgora ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                }`}
                aria-hidden
              >
                {passou ? <Check className="w-3.5 h-3.5" /> : b.pausa ? <Coffee className="w-3.5 h-3.5" /> : i + 1}
              </span>
              <span className="w-12 shrink-0 text-xs tabular-nums text-muted-foreground">{b.ini}</span>
              <span className="min-w-0 flex-1">
                <span className={`block text-sm truncate ${ehAgora ? "font-bold" : passou ? "text-muted-foreground" : "font-medium"}`}>{b.titulo}</span>
                {b.numero && !passou && <span className="block text-xs text-muted-foreground truncate">{b.numero}</span>}
              </span>
              {b.ir && !passou && (
                <Button size="sm" variant="ghost" className="h-8 shrink-0" onClick={b.ir.fazer} aria-label={`${b.ir.rotulo}: ${b.titulo}`}>
                  <ArrowRight className="w-4 h-4" />
                </Button>
              )}
            </li>
          );
        })}
      </ol>
      <p className="text-[11px] text-muted-foreground flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" /> O passo da vez muda sozinho conforme o horário.</p>
    </section>
  );
}
