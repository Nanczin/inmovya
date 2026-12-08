// Playbook Comercial do Estevão (meta: 2 vendas/mês, R$ 1 milhão de VGV) + rotina que o Piloto do dia segue.

export type Metrica = "interacoes" | "negociacoes" | "visitas" | "ligacoes" | "esteira" | "propostas";
export type Acao =
  | { rotulo: string; ir: string; params?: any }
  | { rotulo: string; especial: "planoDoDia" | "registrar" };

export interface Bloco {
  id: string;
  inicio: string; // "09:30"
  fim: string;
  titulo: string;
  etapa?: string;
  entrega: string;
  passos: string[]; // o que fazer, em ordem (vira checklist)
  acoes: Acao[];
  meta?: { metrica: Metrica; alvo: number; rotulo: string; acumulado?: boolean }[];
  pausa?: boolean;
}

export const ROTINA_SEMANA: Bloco[] = [
  {
    id: "ninebox",
    inicio: "09:30",
    fim: "09:45",
    titulo: "Nine box e plano do dia",
    etapa: "Placar",
    entrega: "Prioridades do dia definidas pelo orquestrador",
    passos: ["Registrar os números de ontem no nine box", "Gerar o Plano do Dia", "Ler as prioridades e aprovar as mensagens"],
    acoes: [
      { rotulo: "Registrar números", especial: "registrar" },
      { rotulo: "Gerar Plano do Dia", especial: "planoDoDia" },
      { rotulo: "Abrir O Plano", ir: "o-plano" },
    ],
  },
  {
    id: "propostas",
    inicio: "09:45",
    fim: "10:10",
    titulo: "Propostas e 70%",
    etapa: "5. Venda",
    entrega: "Toda proposta aberta com próximo passo",
    passos: ["Abrir cada proposta e cada lead em 70%", "Definir o próximo passo de cada um (mensagem, ligação ou visita)", "Agendar o retorno na Agenda"],
    acoes: [
      { rotulo: "Ver 70% no Negócios", ir: "negocios", params: { coluna: "70" } },
      { rotulo: "Ver propostas", ir: "negocios", params: { coluna: "proposta" } },
      { rotulo: "Agenda", ir: "agenda" },
    ],
    meta: [{ metrica: "propostas", alvo: 0, rotulo: "propostas e 70% abertos" }],
  },
  { id: "daily", inicio: "10:10", fim: "10:30", titulo: "Daily", entrega: "Participar da daily do time", passos: ["Levar os números do nine box e as prioridades do dia"], acoes: [] },
  {
    id: "esteiras",
    inicio: "10:30",
    fim: "11:30",
    titulo: "Leads novos e esteiras 20% e 50%",
    etapa: "2. Oferta",
    entrega: "7 interações",
    passos: ["Fazer o 1º contato dos leads novos (em até 5 minutos)", "Rodar a esteira dos 50%", "Rodar a esteira dos 20%", "Responder quem já respondeu"],
    acoes: [
      { rotulo: "Abrir Esteiras", ir: "esteiras" },
      { rotulo: "Leads novos", ir: "negocios", params: { coluna: "validacao" } },
    ],
    meta: [
      { metrica: "interacoes", alvo: 7, rotulo: "interações" },
      { metrica: "esteira", alvo: 0, rotulo: "na esteira de hoje" },
    ],
  },
  {
    id: "ligacoes",
    inicio: "11:30",
    fim: "13:00",
    titulo: "Ligações para quem interagiu",
    etapa: "3. Negociação e 4. Visita",
    entrega: "7 negociações e 1 visita marcada",
    passos: ["Ligar para quem respondeu hoje e ontem", "Qualificar: objetivo, ticket e entrada", "Enviar o Plano de Investimento", "Convidar para a visita com 2 horários"],
    acoes: [
      { rotulo: "Quem respondeu", ir: "negocios", params: { coluna: "respondeu" } },
      { rotulo: "Agenda", ir: "agenda" },
    ],
    meta: [
      { metrica: "negociacoes", alvo: 7, rotulo: "negociações" },
      { metrica: "visitas", alvo: 1, rotulo: "visita marcada" },
    ],
  },
  { id: "almoco", inicio: "13:00", fim: "14:00", titulo: "Almoço", entrega: "Descansar", passos: [], acoes: [], pausa: true },
  {
    id: "visita",
    inicio: "14:00",
    fim: "16:00",
    titulo: "Visita ou reunião",
    etapa: "4. Visita",
    entrega: "1 visita feita (sem visita: segunda esteira)",
    passos: ["Confirmar a visita e levar 2 opções com simulação", "Seguir os 6 passos da visita", "Sair com proposta encaminhada ou nova data", "Sem visita hoje: rodar a segunda esteira"],
    acoes: [
      { rotulo: "Agenda", ir: "agenda" },
      { rotulo: "Segunda esteira", ir: "esteiras" },
    ],
    meta: [{ metrica: "visitas", alvo: 1, rotulo: "visita" }],
  },
  {
    id: "oferta",
    inicio: "16:00",
    fim: "17:30",
    titulo: "Oferta Ativa",
    etapa: "1. Aquisição",
    entrega: "40 tentativas",
    passos: ["Abrir a lista de mailing do dia", "Ligar e classificar cada ligação antes da próxima", "Quem tiver interesse: mandar o 1º contato e agendar retorno"],
    acoes: [{ rotulo: "Abrir Oferta Ativa", ir: "ligacoes" }],
    meta: [{ metrica: "ligacoes", alvo: 40, rotulo: "tentativas" }],
  },
  {
    id: "retornos",
    inicio: "17:30",
    fim: "18:15",
    titulo: "Retornos e esteira da tarde",
    etapa: "2. Oferta",
    entrega: "Mais 7 interações (total de 14)",
    passos: ["Responder todos os retornos do dia", "Rodar a esteira da tarde", "Agendar os retornos de amanhã"],
    acoes: [
      { rotulo: "Abrir Esteiras", ir: "esteiras" },
      { rotulo: "Agenda", ir: "agenda" },
    ],
    meta: [{ metrica: "interacoes", alvo: 14, rotulo: "interações no dia", acumulado: true }],
  },
  {
    id: "fechamento",
    inicio: "18:15",
    fim: "18:30",
    titulo: "Fechamento do dia",
    etapa: "Placar",
    entrega: "Nine box preenchido e mensagens de amanhã aprovadas",
    passos: ["Preencher o nine box de hoje", "Gerar e aprovar as mensagens de amanhã dos 70%"],
    acoes: [
      { rotulo: "Registrar números", especial: "registrar" },
      { rotulo: "Abrir O Plano", ir: "o-plano" },
    ],
  },
];

export const ROTINA_SABADO: Bloco[] = [
  {
    id: "sab-plano",
    inicio: "09:30",
    fim: "10:00",
    titulo: "Plano do sábado",
    etapa: "Placar",
    entrega: "Visitas confirmadas e prioridades",
    passos: ["Confirmar as visitas do dia", "Gerar o Plano do Dia"],
    acoes: [
      { rotulo: "Gerar Plano do Dia", especial: "planoDoDia" },
      { rotulo: "Agenda", ir: "agenda" },
    ],
  },
  {
    id: "sab-visitas",
    inicio: "10:00",
    fim: "12:00",
    titulo: "Visitas",
    etapa: "4. Visita",
    entrega: "2 visitas",
    passos: ["Fazer as visitas com os 6 passos", "Sair de cada uma com proposta ou nova data"],
    acoes: [{ rotulo: "Agenda", ir: "agenda" }],
    meta: [{ metrica: "visitas", alvo: 2, rotulo: "visitas" }],
  },
  {
    id: "sab-interacoes",
    inicio: "12:00",
    fim: "13:30",
    titulo: "Interações e negociações",
    etapa: "2. Oferta e 3. Negociação",
    entrega: "7 interações e 3 negociações",
    passos: ["Responder os retornos", "Rodar a esteira", "Qualificar quem respondeu"],
    acoes: [
      { rotulo: "Abrir Esteiras", ir: "esteiras" },
      { rotulo: "Quem respondeu", ir: "negocios", params: { coluna: "respondeu" } },
    ],
    meta: [
      { metrica: "interacoes", alvo: 7, rotulo: "interações" },
      { metrica: "negociacoes", alvo: 3, rotulo: "negociações" },
    ],
  },
];

export const rotinaDoDia = (d = new Date()) => (d.getDay() === 0 ? [] : d.getDay() === 6 ? ROTINA_SABADO : ROTINA_SEMANA);
export const minutos = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
export const agoraMin = (d = new Date()) => d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
/** Bloco atual, próximo e o estado do dia ("antes", "durante", "depois", "folga"). */
export function situacao(d = new Date()) {
  const r = rotinaDoDia(d);
  if (!r.length) return { rotina: r, atual: null as Bloco | null, proximo: null as Bloco | null, estado: "folga" as const };
  const m = agoraMin(d);
  const atual = r.find((b) => m >= minutos(b.inicio) && m < minutos(b.fim)) || null;
  const proximo = r.find((b) => minutos(b.inicio) > m) || null;
  const estado = m < minutos(r[0].inicio) ? ("antes" as const) : m >= minutos(r[r.length - 1].fim) ? ("depois" as const) : ("durante" as const);
  return { rotina: r, atual, proximo, estado };
}

// ---------- texto do playbook ----------
export const PLAYBOOK = {
  meta: "2 vendas por mês (R$ 1 milhão de VGV, R$ 20 mil de comissão).",
  notaMetas: "Um mês tem cerca de 22 dias úteis e 4 sábados de meio período. Leads contam todos os dias, inclusive domingo, porque a roleta não para.",
  metas: [
    ["Leads", "400", "93", "13", "13"],
    ["Interações", "334", "77", "14", "7"],
    ["Negociações", "150", "38", "7", "3"],
    ["Visitas", "30 (piso: 20)", "7", "1", "2"],
    ["Documentos", "6", "1 a 2", "—", "—"],
    ["Vendas", "2", "1 a cada 2 semanas", "—", "—"],
    ["Oferta Ativa (tentativas)", "~860", "200", "40", "—"],
  ],
  taxas: "Taxas que precisam acontecer: 20% das visitas viram documento e 33% dos documentos viram venda.",
  sabado: "Sábado, das 9h30 às 13h30: 2 visitas, 7 interações e 3 negociações. Domingo é folga.",
  fontes: [
    ["Roleta Midrah / Bitrix", "120", "R$ 0", "1º contato em até 5 minutos"],
    ["Anúncios Meta (projeto carro-chefe)", "150", "R$ 2.000 a R$ 6.000", "Vídeo 9:16 para investidor, que leva para o WhatsApp"],
    ["Reativação da base (Nutrição, Lead, leads antigos)", "80 respostas", "R$ 0", "1 campanha por semana, só para quem já conversou"],
    ["Oferta Ativa", "40 interessados", "R$ 0", "40 tentativas por dia útil"],
    ["Indicação", "10", "R$ 0", "Pedir no pós-venda e aos leads quentes"],
  ],
  aquisicaoIntro: "Cinco fontes somam 400 leads por mês. Só os anúncios custam dinheiro. Comece com R$ 2.000 por mês (10% da comissão-alvo) e aumente só quando o anúncio gerar visita.",
  contaAnuncio:
    "No Brasil, o custo por lead no Meta fica entre R$ 5 e R$ 40, conforme o segmento e a oferta (Trafius, 2026). Para imóvel, considere R$ 15 a R$ 40. Com isso, 150 leads custam de R$ 2.250 a R$ 6.000.",
  regraInvestimento:
    "Medir o custo por visita, não o custo por lead. Meta inicial: 1 visita a cada R$ 400 investidos (5 visitas no mês com R$ 2.000). Bateu por 2 meses seguidos, sobe 50%.",
  ofertaIntro: "O investidor responde a um resultado concreto e a uma pergunta fácil, não a uma planta. A fórmula tem três partes:",
  ofertaFormula: ["Gancho de resultado: o que ele ganha (renda, valorização, entrada que cabe)", "Fato que prova: algo verificável (região, obra, demanda de locação)", "Pergunta de um toque: fácil de responder com uma palavra"],
  ofertaExemplos: [
    "Separei 3 opções para investidor com entrada facilitada e simulação de aluguel. Quer que eu te mande a de menor entrada primeiro?",
    "O [empreendimento] fica no eixo de empresas da região, onde a procura por aluguel é alta. Você pensa em alugar ou em revender na entrega?",
  ],
  ofertaNaoEntra: 'Desconto ou "novo valor" (só o preço de tabela), link de anúncio e endereço exato. O endereço vai só no agendamento da visita.',
  ofertaDepois:
    "Depois que responde, o lead recebe o Plano de Investimento, com 2 ou 3 opções, simulação de renda (1% ao mês como referência, nunca como garantia), fluxo e acompanhamento até a locação.",
  negociacaoIntro: "Negociação é o lead que tem objetivo, ticket e entrada conhecidos e já recebeu uma opção concreta. Até lá, o trabalho é qualificar, uma pergunta por mensagem.",
  negociacaoPerguntas: ["Investimento ou moradia?", "Região e planta ou pronto", "Dormitórios e vaga", "Até quanto quer investir?", "Quanto tem de entrada hoje?", "Quem decide junto e para quando?"],
  negociacaoDepois: [
    'Resumir: "Então você busca [objetivo], até [ticket], com [entrada]. É isso?"',
    "Enviar o Plano de Investimento só com opções que cabem nesse perfil",
    'Fechar com: "Qual dessas conversa mais com o que você procura?"',
  ],
  negociacaoSinal: "Sinal de que virou negociação: ele escolheu uma opção ou fez pergunta sobre fluxo, unidade ou visita. Registrar no nine box e mover para 50%.",
  visitaIntro: 'O convite tem um motivo concreto e dois horários fechados. Pergunta aberta ("quando você pode?") adia a decisão.',
  visitaExemplo: "Separei a unidade [X] e a simulação de aluguel dela para a gente ver junto no decorado. Fica melhor sábado às 10h ou terça às 18h?",
  visitaLonge: "Se ele mora longe ou não tem tempo: reunião por vídeo de 20 minutos, com a mesma pauta.",
  visitaChecklist: ["Quem decide vai estar junto? Se não, remarcar para quando os dois puderem", "Entrada e fluxo confirmados", "2 opções separadas e simulação pronta", "Confirmação no dia anterior, com o endereço"],
  visitaNaoAceita: 'Se ele não aceitar: perguntar o que falta ("O que precisaria ficar claro para valer a visita?"). Sem resposta até o D14 da esteira, vai para Nutrição.',
  vendaIntro: "A venda nasce na visita: toda visita termina com documento/proposta ou com uma nova data marcada. Depois, a proposta é conduzida até a assinatura.",
  vendaPassos: [
    'Combinar o objetivo: "Se fizer sentido, já saímos daqui com a proposta encaminhada. Combinado?"',
    'Entender: "O que precisa ter para valer o investimento?"',
    "Resumir o que ele disse e confirmar",
    "Mostrar só o que responde ao que ele disse",
    'Testar a confiança: "De 0 a 10, quanto você confia no projeto, em mim e na incorporadora?"',
    'Pedir o avanço: "Faz sentido formalizarmos uma proposta para essa unidade, ou tem algum ponto que ainda te impede?"',
  ],
  proposta: [
    ["Antes de enviar", "Ficha de 5 minutos: o que ele valoriza, seu limite de desconto, o que dá para ceder (fluxo, data, unidade)"],
    ['"Tá caro"', '"Parece que o fluxo da entrada está pesando mais que o preço. É isso?"'],
    ["Pede desconto", '"Como a gente faz esse número caber sem perder a unidade que vocês gostaram?"'],
    ['"Vou pensar"', '"Claro. O que ainda está em aberto para você decidir?"'],
    ["Sumiu", 'D1 dúvida específica, D3 informação nova, D7 "Você desistiu do projeto?"'],
  ],
  posVenda: "Depois da assinatura: parabéns no mesmo dia, pedido de indicação no D30 e próxima oportunidade no D90.",
  agentes: [
    ["Orquestrador comercial", "Opus, esforço alto", "Diagnostica o lead ou o dia, decide o próximo passo, escreve os briefings e revisa as entregas"],
    ["Aquisição", "Haiku", "Roteiro de Oferta Ativa, reativação da base, anúncios e verba"],
    ["Oferta", "Haiku", "1º contato, gancho e Plano de Investimento"],
    ["Negociação", "Haiku", "Próxima pergunta de qualificação até virar negociação"],
    ["Visita", "Haiku", "Convite com 2 horários, pré-visita e confirmação"],
    ["Fechamento", "Haiku", "Roteiro da visita, proposta, negociação, pós-proposta e pós-venda"],
  ],
  agentesNota: "O orquestrador pensa e decide no Opus, em esforço alto. Os 5 executores produzem no Haiku, um por etapa. Nenhuma mensagem sai sem a sua aprovação.",
  comoUsar:
    'Peça "Plano do Dia" no bloco das 9h30, ou "Gerar Plano" num lead. No fechamento do dia, gere e aprove as mensagens de amanhã dos 70%.',
};
