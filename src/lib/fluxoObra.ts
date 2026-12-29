// Calculadora de fluxo de obra (imóvel na planta): ato, mensais, intermediárias (anuais/semestrais),
// chaves e financiamento do saldo, com correção estimada (INCC) e simulação do financiamento e do investimento.

export type Periodicidade = "anual" | "semestral";
export type Sistema = "SAC" | "PRICE";

// Tetos de HIS e HMP na cidade de São Paulo — Decreto Municipal nº 64.895, de 05/01/2026 (salário mínimo R$ 1.621).
// A Prefeitura atualiza todo janeiro: trocar aqui quando sair o decreto novo.
export type TipoUnidade = "mercado" | "HIS-1" | "HIS-2" | "HMP";
export type FaixaHIS = { teto: number; renda: number; perCapita: number; sm: number };
export type TetosHIS = { ano: number; decreto: string; faixas: Record<Exclude<TipoUnidade, "mercado">, FaixaHIS> };
// valores de fábrica (2026); o Estevão pode trocar na calculadora e eles ficam salvos na conta dele
export const TETOS_PADRAO: TetosHIS = {
  ano: 2026,
  decreto: "Decreto Municipal nº 64.895/2026 (São Paulo)",
  faixas: {
    "HIS-1": { teto: 276102.2, renda: 4863, perCapita: 810.5, sm: 3 },
    "HIS-2": { teto: 383636.74, renda: 9726, perCapita: 1621, sm: 6 },
    HMP: { teto: 537672.71, renda: 16210, perCapita: 2431.5, sm: 10 },
  },
};
// tetos em uso (os salvos pelo Estevão, se houver)
export let TETOS_HIS: TetosHIS = TETOS_PADRAO;
export function definirTetos(t: Partial<TetosHIS> | null | undefined) {
  if (!t) { TETOS_HIS = TETOS_PADRAO; return; }
  const fx = { ...TETOS_PADRAO.faixas } as TetosHIS["faixas"];
  for (const k of Object.keys(fx) as (keyof TetosHIS["faixas"])[]) fx[k] = { ...TETOS_PADRAO.faixas[k], ...(t.faixas?.[k] || {}) };
  TETOS_HIS = { ano: t.ano || TETOS_PADRAO.ano, decreto: t.decreto || TETOS_PADRAO.decreto, faixas: fx };
}
export const faixaHIS = (t?: TipoUnidade | null) => (t && t !== "mercado" ? TETOS_HIS.faixas[t] : null);

export type FluxoEntrada = {
  projeto: string;
  tipoUnidade?: TipoUnidade; // HIS-1 / HIS-2 / HMP: valor e renda têm teto
  compraComo?: "morador" | "investidor"; // investidor não precisa se enquadrar na renda (mas não mora e só aluga/revende para família enquadrada)
  unidade: string;
  valor: number; // valor do imóvel (tabela)
  inicio: string; // "AAAA-MM": mês do ato
  entrega: string; // "AAAA-MM": mês das chaves
  atoPct: number; // % do valor no ato
  atoParcelas: number; // (antigo) 1 = à vista; hoje o ato dividido vira "sinais"
  sinaisPct: number; // % total dos sinais (parcelas mensais logo depois do ato)
  sinaisQtd: number; // quantos sinais
  mensaisPct: number; // % total das mensais
  mensaisQtd: number; // 0 = automático (até "pagar obra até" / mês antes das chaves); >0 = quantidade fixa
  mensaisInicio: number; // meses depois do ato em que começa a 1ª mensal (padrão 1; nunca antes do fim do ato dividido)
  mensaisAte: string; // "AAAA-MM": último mês de pagamento de obra (padrão: mês antes das chaves)
  intermPct: number; // % total das intermediárias
  intermQtd: number; // quantas intermediárias
  intermPeriodo: Periodicidade;
  intermMes: number; // 1-12: mês da 1ª intermediária (ex.: 12 = dezembro)
  intermPrimeira?: string; // "AAAA-MM": data exata da 1ª intermediária (vence intermMes)
  chavesPct: number; // % pago na entrega das chaves (sem financiar)
  incc: number; // % ao ano estimado de correção durante a obra (0 = sem correção)
  // financiamento do saldo
  taxaAno: number; // % ao ano (efetiva)
  prazoMeses: number;
  sistema: Sistema;
  comprometimento: number; // % da renda que a parcela pode ocupar (bancos: 30%)
  // investidor
  refMensal?: number; // referência de rentabilidade em % ao mês (padrão 1%)
  valorizacaoAno: number; // % ao ano até a entrega
  aluguelPct: number; // % do valor do imóvel por mês (aluguel estimado)
};

export const FLUXO_PADRAO: FluxoEntrada = {
  projeto: "",
  unidade: "",
  valor: 500000,
  inicio: mesAtual(),
  entrega: somarMeses(mesAtual(), 36),
  atoPct: 5,
  atoParcelas: 1,
  sinaisPct: 0,
  sinaisQtd: 0,
  mensaisPct: 20,
  mensaisQtd: 0,
  mensaisInicio: 1,
  mensaisAte: "",
  intermPct: 10,
  intermQtd: 2,
  intermPeriodo: "anual",
  intermMes: 12,
  chavesPct: 0,
  incc: 0,
  taxaAno: 11.5,
  prazoMeses: 420,
  sistema: "SAC",
  comprometimento: 30,
  valorizacaoAno: 8,
  aluguelPct: 0.5,
};

export type TipoParcela = "Ato" | "Sinal" | "Mensal" | "Intermediária" | "Chaves";
export type Parcela = { mes: string; n: number; tipo: TipoParcela; valor: number; corrigido: number; acumulado: number };

export type Tabela = { primeira: number; ultima: number; totalPago: number; juros: number; rendaMinima: number; parcelaNoAno: (ano: number) => number };
export type FluxoResultado = {
  mesesObra: number;
  parcelas: Parcela[];
  porMes: { mes: string; total: number; corrigido: number; tipos: TipoParcela[] }[];
  ato: { total: number; parcela: number; qtd: number };
  sinais: { total: number; parcela: number; qtd: number; primeira: string | null; ultima: string | null };
  mensal: { total: number; parcela: number; qtd: number; primeira: string | null; ultima: string | null };
  interm: { total: number; parcela: number; qtd: number; meses: string[] };
  chaves: number;
  obraPct: number;
  obraTotal: number;
  obraCorrigido: number;
  financiadoPct: number;
  financiado: number;
  financiadoCorrigido: number; // o saldo também é corrigido até as chaves
  financiamento: { primeira: number; ultima: number; rendaMinima: number; totalPago: number; jurosMes: number };
  // as duas tabelas lado a lado
  tabelas: { SAC: Tabela; PRICE: Tabela };
  investidor: {
    valorHoje: number; // valor de tabela
    valorEntrega: number; // valor estimado de mercado nas chaves
    limitadoTeto: boolean; // HIS/HMP: revenda limitada ao teto da faixa
    valorizacao: number; // R$
    valorizacaoPct: number; // % no período da obra
    valorizacaoMes: number; // % ao mês equivalente
    capital: number; // quanto sai do bolso até as chaves (obra, corrigido)
    saldoBanco: number; // saldo que vai para o banco nas chaves
    recebeRevenda: number; // vendendo nas chaves: valor de mercado − saldo do banco
    ganho: number; // lucro na revenda = recebe − capital
    roiCapital: number; // % sobre o capital, no período
    tirMes: number; // rentabilidade ao mês (TIR) considerando quando cada parcela foi paga
    ref: number; // referência de rentabilidade (% a.m.)
    aluguel: number; // aluguel estimado nas chaves
    aluguelPctValor: number; // % do valor de mercado por mês
    rendaCapital: number; // aluguel ÷ capital, % a.m.
    parcelaBanco: number; // 1ª parcela do banco (tabela em uso)
    sobraAluguel: number; // aluguel − parcela do banco
  };
  avisos: string[];
  // ressalva de HIS/HMP: teto do imóvel, renda máxima da faixa e se o fluxo cabe nela
  his: null | { tipo: TipoUnidade; investidor: boolean; teto: number; rendaMax: number; perCapita: number; sm: number; acimaTeto: boolean; rendaSac: boolean; rendaPrice: boolean; aluguelMax: number; aluguelLimitado: boolean; ressalva: string; regrasInvestidor: string[] };
};

// ---------- datas "AAAA-MM" ----------
export function mesAtual(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
export function somarMeses(m: string, n: number) {
  const [a, mm] = m.split("-").map(Number);
  const t = a * 12 + (mm - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}
export function difMeses(de: string, ate: string) {
  const [a1, m1] = de.split("-").map(Number);
  const [a2, m2] = ate.split("-").map(Number);
  return a2 * 12 + m2 - (a1 * 12 + m1);
}
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
export const mesBonito = (m: string) => {
  const [a, mm] = m.split("-").map(Number);
  return `${MESES[mm - 1]}/${a}`;
};
export const valido = (m: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m || "");

export const brl = (v: number) => (Number.isFinite(v) ? v : 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 2, minimumFractionDigits: 2 });
export const brl0 = (v: number) => (Number.isFinite(v) ? v : 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
export const pct = (v: number) => `${(Number.isFinite(v) ? v : 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;

const r2 = (v: number) => Math.round(v * 100) / 100;
// divide um total em n parcelas iguais em centavos; a diferença do arredondamento vai na última
function dividir(total: number, n: number) {
  if (n <= 0) return [];
  const base = Math.floor((total / n) * 100) / 100;
  const arr = Array(n).fill(base);
  arr[n - 1] = r2(total - base * (n - 1));
  return arr;
}

// simulações antigas: "ato dividido em N" vira ato + (N-1) sinais; campos novos ganham padrão
export function normalizarEntrada(x: Partial<FluxoEntrada>): FluxoEntrada {
  const e = { ...FLUXO_PADRAO, ...x } as FluxoEntrada;
  if ((e.atoParcelas || 1) > 1 && !(x.sinaisQtd || 0)) {
    const n = Math.round(e.atoParcelas);
    e.sinaisQtd = n - 1;
    e.sinaisPct = (e.atoPct * (n - 1)) / n;
    e.atoPct = e.atoPct / n;
  }
  e.atoParcelas = 1;
  e.sinaisQtd = Math.max(0, Math.round(e.sinaisQtd || 0));
  e.mensaisQtd = Math.max(0, Math.round(e.mensaisQtd || 0));
  return e;
}

export function calcularFluxo(entrada: FluxoEntrada): FluxoResultado {
  const e = normalizarEntrada(entrada);
  const avisos: string[] = [];
  const valor = Math.max(0, Number(e.valor) || 0);
  const inicio = valido(e.inicio) ? e.inicio : mesAtual();
  const entrega = valido(e.entrega) ? e.entrega : somarMeses(inicio, 36);
  const mesesObra = Math.max(0, difMeses(inicio, entrega));
  if (mesesObra <= 0) avisos.push("A entrega precisa ser depois do mês do ato.");

  const atoQtd = 1;
  const atoTotal = r2((valor * (e.atoPct || 0)) / 100);
  const sinQtd = e.sinaisPct > 0 ? Math.max(1, e.sinaisQtd || 1) : 0;
  const sinTotal = r2((valor * (e.sinaisPct || 0)) / 100);
  const mensTotal = r2((valor * (e.mensaisPct || 0)) / 100);
  const intTotal = r2((valor * (e.intermPct || 0)) / 100);
  const chaves = r2((valor * (e.chavesPct || 0)) / 100);
  const obraPct = (e.atoPct || 0) + (e.sinaisPct || 0) + (e.mensaisPct || 0) + (e.intermPct || 0) + (e.chavesPct || 0);
  if (obraPct > 100.0001) avisos.push(`A soma das parcelas passa de 100% (${pct(obraPct)}).`);

  // ato (e complementos nos meses seguintes)
  const brutas: { mes: string; tipo: TipoParcela; valor: number }[] = [];
  if (atoTotal > 0) brutas.push({ mes: inicio, tipo: "Ato", valor: atoTotal });
  // sinais: um por mês, a partir do mês seguinte ao ato
  dividir(sinTotal, sinQtd).forEach((v, i) => brutas.push({ mes: somarMeses(inicio, i + 1), tipo: "Sinal", valor: v }));

  // mensais: do mês de início até o último mês de obra
  const ultimoObra = valido(e.mensaisAte) ? e.mensaisAte : somarMeses(entrega, -1);
  if (valido(e.mensaisAte) && difMeses(e.mensaisAte, entrega) < 0) avisos.push("O último pagamento de obra está depois da entrega.");
  // as mensais começam depois do último sinal (ou mais tarde, se escolher)
  const primeiraMensal = somarMeses(inicio, Math.max(atoQtd + sinQtd, Math.round(e.mensaisInicio ?? 1)));
  const qtdMensais = mensTotal > 0 ? (e.mensaisQtd > 0 ? e.mensaisQtd : Math.max(0, difMeses(primeiraMensal, ultimoObra) + 1)) : 0;
  if (e.mensaisQtd > 0 && mensTotal > 0 && difMeses(somarMeses(primeiraMensal, qtdMensais - 1), entrega) < 0)
    avisos.push(`As ${qtdMensais} mensais terminam em ${mesBonito(somarMeses(primeiraMensal, qtdMensais - 1))}, depois da entrega (${mesBonito(entrega)}).`);
  if (mensTotal > 0 && qtdMensais === 0) avisos.push("Não sobra nenhum mês para as mensais: confira as datas.");
  dividir(mensTotal, qtdMensais).forEach((v, i) => brutas.push({ mes: somarMeses(primeiraMensal, i), tipo: "Mensal", valor: v }));

  // intermediárias: 1ª no mês escolhido (depois do ato), depois a cada 12 ou 6 meses, sem passar do último mês de obra
  const passo = e.intermPeriodo === "semestral" ? 6 : 12;
  const intMeses: string[] = [];
  if (intTotal > 0 && (e.intermQtd || 0) > 0) {
    const [ai] = inicio.split("-").map(Number);
    let m = valido(e.intermPrimeira || "") && difMeses(inicio, e.intermPrimeira!) >= 1 ? e.intermPrimeira! : `${ai}-${String(Math.min(12, Math.max(1, e.intermMes || 12))).padStart(2, "0")}`;
    while (difMeses(inicio, m) < 1) m = somarMeses(m, passo);
    for (let i = 0; i < Math.round(e.intermQtd); i++) {
      if (difMeses(m, ultimoObra) < 0 && m !== entrega) break; // pode cair junto com as chaves
      intMeses.push(m);
      m = somarMeses(m, passo);
    }
    if (intMeses.length < Math.round(e.intermQtd))
      avisos.push(`Só cabem ${intMeses.length} intermediária(s) ${e.intermPeriodo === "semestral" ? "semestrais" : "anuais"} até ${mesBonito(entrega)} (pediu ${Math.round(e.intermQtd)}). O valor foi dividido entre as que cabem.`);
    if (!intMeses.length) avisos.push("Nenhuma intermediária cabe no período de obra.");
  }
  dividir(intTotal, intMeses.length).forEach((v, i) => brutas.push({ mes: intMeses[i], tipo: "Intermediária", valor: v }));
  if (chaves > 0) brutas.push({ mes: entrega, tipo: "Chaves", valor: chaves });

  // correção mensal composta a partir do mês do ato (INCC estimado)
  const iMes = Math.pow(1 + (e.incc || 0) / 100, 1 / 12) - 1;
  const fator = (m: string) => Math.pow(1 + iMes, Math.max(0, difMeses(inicio, m)));
  const ordemTipo: Record<TipoParcela, number> = { Ato: 0, Sinal: 1, Mensal: 2, Intermediária: 3, Chaves: 4 };
  brutas.sort((a, b) => a.mes.localeCompare(b.mes) || ordemTipo[a.tipo] - ordemTipo[b.tipo]);
  let acum = 0;
  const cont: Record<string, number> = {};
  const parcelas: Parcela[] = brutas.map((b) => {
    const corrigido = r2(b.valor * fator(b.mes));
    acum = r2(acum + corrigido);
    cont[b.tipo] = (cont[b.tipo] || 0) + 1;
    return { ...b, n: cont[b.tipo], corrigido, acumulado: acum };
  });
  const porMesMap = new Map<string, { mes: string; total: number; corrigido: number; tipos: TipoParcela[] }>();
  for (const p of parcelas) {
    const x = porMesMap.get(p.mes) || { mes: p.mes, total: 0, corrigido: 0, tipos: [] };
    x.total = r2(x.total + p.valor);
    x.corrigido = r2(x.corrigido + p.corrigido);
    if (!x.tipos.includes(p.tipo)) x.tipos.push(p.tipo);
    porMesMap.set(p.mes, x);
  }

  const obraTotal = r2(atoTotal + sinTotal + mensTotal + intTotal + chaves);
  const obraCorrigido = r2(parcelas.reduce((s, p) => s + p.corrigido, 0));
  const financiadoPct = Math.max(0, 100 - obraPct);
  const financiado = r2(Math.max(0, valor - obraTotal));
  const financiadoCorrigido = r2(financiado * fator(entrega));

  // financiamento do saldo (corrigido até as chaves), nas duas tabelas: SAC e Price
  const jurosMes = Math.pow(1 + (e.taxaAno || 0) / 100, 1 / 12) - 1;
  const n = Math.max(1, Math.round(e.prazoMeses || 1));
  const P = financiadoCorrigido;
  const comp = Math.max(0.01, (e.comprometimento || 30) / 100);
  const amort = P / n;
  const pmt = P > 0 ? (jurosMes > 0 ? (P * jurosMes) / (1 - Math.pow(1 + jurosMes, -n)) : P / n) : 0;
  const sacTotal = P > 0 ? P + (jurosMes * amort * (n * (n + 1))) / 2 : 0;
  const tabelas = {
    SAC: {
      primeira: r2(P > 0 ? amort + P * jurosMes : 0),
      ultima: r2(P > 0 ? amort + amort * jurosMes : 0),
      totalPago: r2(sacTotal),
      juros: r2(Math.max(0, sacTotal - P)),
      rendaMinima: r2(P > 0 ? (amort + P * jurosMes) / comp : 0),
      // parcela no começo de cada ano do financiamento (ano 1 = 1ª parcela)
      parcelaNoAno: (ano: number) => (P > 0 ? amort + (P - amort * Math.min(n - 1, (ano - 1) * 12)) * jurosMes : 0),
    },
    PRICE: {
      primeira: r2(pmt),
      ultima: r2(pmt),
      totalPago: r2(pmt * n),
      juros: r2(Math.max(0, pmt * n - P)),
      rendaMinima: r2(pmt / comp),
      parcelaNoAno: () => pmt,
    },
  };
  const t = e.sistema === "PRICE" ? tabelas.PRICE : tabelas.SAC;
  const primeira = t.primeira, ultima = t.ultima, totalPago = t.totalPago;
  const rendaMinima = t.rendaMinima;

  // investidor: valorização até a entrega, revenda nas chaves e aluguel
  const anosObra = mesesObra / 12;
  const fxAl = faixaHIS(e.tipoUnidade);
  const valorMercado = valor * Math.pow(1 + (e.valorizacaoAno || 0) / 100, anosObra);
  // HIS/HMP: a revenda também respeita o teto da faixa (corrigido pelo INCC estimado até as chaves)
  // (sem INCC ligado, considera que o teto acompanha a valorização)
  const reajTeto = (e.incc || 0) > 0 ? e.incc : e.valorizacaoAno || 0;
  const tetoNaEntrega = fxAl ? fxAl.teto * Math.pow(1 + reajTeto / 100, anosObra) : Infinity;
  const valorEntrega = Math.min(valorMercado, tetoNaEntrega);
  const capital = obraCorrigido;
  const saldoBanco = financiadoCorrigido;
  const recebeRevenda = valorEntrega - saldoBanco;
  const ganho = recebeRevenda - capital;
  const roiCapital = capital > 0 ? (ganho / capital) * 100 : 0;
  // TIR mensal: cada parcela sai no mês em que é paga; na entrega entra o que sobra da revenda
  const fluxoCaixa: number[] = Array(mesesObra + 1).fill(0);
  for (const p of brutas) {
    const i = Math.min(mesesObra, Math.max(0, difMeses(inicio, p.mes)));
    fluxoCaixa[i] -= p.valor * fator(p.mes);
  }
  fluxoCaixa[mesesObra] += recebeRevenda;
  const vpl = (taxa: number) => fluxoCaixa.reduce((s, v, i) => s + v / Math.pow(1 + taxa, i), 0);
  let tirMes = NaN;
  if (capital > 0 && mesesObra > 0 && fluxoCaixa.some((v) => v > 0)) {
    let lo = -0.5, hi = 1;
    if (vpl(lo) * vpl(hi) < 0) {
      for (let k = 0; k < 200; k++) {
        const mid = (lo + hi) / 2;
        if (vpl(lo) * vpl(mid) <= 0) hi = mid;
        else lo = mid;
      }
      tirMes = ((lo + hi) / 2) * 100;
    }
  }
  const aluguelLivre = (valorEntrega * (e.aluguelPct || 0)) / 100;
  // HIS/HMP: aluguel no máximo 30% da renda familiar máxima da faixa
  const aluguelMaxHIS = fxAl ? fxAl.renda * 0.3 : Infinity;
  const aluguel = Math.min(aluguelLivre, aluguelMaxHIS);
  const rendaCapital = capital > 0 ? (aluguel / capital) * 100 : 0;

  const fx = faixaHIS(e.tipoUnidade);
  if (fx) {
    if (valor > fx.teto + 0.005) avisos.push(`O valor (${brl(valor)}) passa do teto de ${e.tipoUnidade} (${brl(fx.teto)}).`);
    const rSac = financiadoCorrigido > 0 ? (amort + financiadoCorrigido * jurosMes) / comp : 0;
    const rPrice = financiadoCorrigido > 0 ? pmt / comp : 0;
    const usada = e.sistema === "PRICE" ? rPrice : rSac;
    if (e.compraComo !== "investidor" && usada > fx.renda + 0.5)
      avisos.push(`Para aprovar no banco (${e.sistema === "PRICE" ? "Price" : "SAC"}) a renda precisa ser ≈ ${brl0(usada)}, acima do máximo de ${e.tipoUnidade} (${brl0(fx.renda)}).${e.sistema !== "PRICE" && rPrice <= fx.renda + 0.5 ? " Na Price cabe." : " Aumente o que paga na obra para financiar menos."}`);
  }
  if (fxAl && e.compraComo === "investidor" && aluguelLivre > aluguelMaxHIS + 0.5)
    avisos.push(`Aluguel estimado limitado a ${brl0(aluguelMaxHIS)}/mês: em ${e.tipoUnidade} o aluguel não pode passar de 30% da renda máxima da faixa.`);
  const qtdInt = intMeses.length;
  return {
    mesesObra,
    parcelas,
    porMes: [...porMesMap.values()],
    ato: { total: atoTotal, parcela: atoTotal, qtd: atoTotal > 0 ? 1 : 0 },
    sinais: { total: sinTotal, parcela: sinQtd ? r2(sinTotal / sinQtd) : 0, qtd: sinQtd, primeira: sinQtd ? somarMeses(inicio, 1) : null, ultima: sinQtd ? somarMeses(inicio, sinQtd) : null },
    mensal: { total: mensTotal, parcela: qtdMensais ? r2(mensTotal / qtdMensais) : 0, qtd: qtdMensais, primeira: qtdMensais ? primeiraMensal : null, ultima: qtdMensais ? somarMeses(primeiraMensal, qtdMensais - 1) : null },
    interm: { total: intTotal, parcela: qtdInt ? r2(intTotal / qtdInt) : 0, qtd: qtdInt, meses: intMeses },
    chaves,
    obraPct,
    obraTotal,
    obraCorrigido,
    financiadoPct,
    financiado,
    financiadoCorrigido,
    financiamento: { primeira: r2(primeira), ultima: r2(ultima), rendaMinima: r2(rendaMinima), totalPago: r2(totalPago), jurosMes },
    tabelas,
    his: (() => {
      const f = faixaHIS(e.tipoUnidade);
      if (!f) return null;
      const t = e.tipoUnidade as TipoUnidade;
      const inv = e.compraComo === "investidor";
      return {
        tipo: t,
        investidor: inv,
        aluguelMax: r2(f.renda * 0.3),
        aluguelLimitado: aluguelLivre > aluguelMaxHIS + 0.5,
        regrasInvestidor: [
          "Não precisa se enquadrar na renda da faixa, mas não pode morar no imóvel.",
          `Por 10 anos, só pode alugar ou revender para família enquadrada em ${t} (renda até ${brl0(f.renda)}/mês).`,
          `Aluguel máximo: 30% da renda máxima da faixa = ${brl0(f.renda * 0.3)}/mês.`,
          "Proibido aluguel por temporada (Airbnb e similares) e comodato.",
        ],
        teto: f.teto,
        rendaMax: f.renda,
        perCapita: f.perCapita,
        sm: f.sm,
        acimaTeto: valor > f.teto + 0.005,
        rendaSac: tabelas.SAC.rendaMinima <= f.renda + 0.5,
        rendaPrice: tabelas.PRICE.rendaMinima <= f.renda + 0.5,
        ressalva: inv
          ? `Unidade ${t} comprada como investidor: valor máximo de ${brl(f.teto)}; o comprador não precisa comprovar a renda da faixa, mas a unidade só pode ser alugada ou revendida para família com renda de até ${brl(f.renda)}/mês — ${TETOS_HIS.decreto}.`
          : `Unidade ${t}: valor máximo de ${brl(f.teto)} e renda familiar de até ${brl(f.renda)} por mês (${f.sm} salários mínimos) ou ${brl(f.perCapita)} por pessoa — ${TETOS_HIS.decreto}.`,
      };
    })(),
    investidor: {
      valorHoje: valor,
      valorEntrega: r2(valorEntrega),
      limitadoTeto: valorMercado > tetoNaEntrega + 0.5,
      valorizacao: r2(valorEntrega - valor),
      valorizacaoPct: valor > 0 ? (valorEntrega / valor - 1) * 100 : 0,
      valorizacaoMes: valor > 0 && mesesObra > 0 ? (Math.pow(valorEntrega / valor, 1 / mesesObra) - 1) * 100 : 0,
      capital: r2(capital),
      saldoBanco: r2(saldoBanco),
      recebeRevenda: r2(recebeRevenda),
      ganho: r2(ganho),
      roiCapital,
      tirMes,
      ref: e.refMensal ?? 1,
      aluguel: r2(aluguel),
      aluguelPctValor: valorEntrega > 0 ? (aluguel / valorEntrega) * 100 : 0,
      rendaCapital,
      parcelaBanco: r2(primeira),
      sobraAluguel: r2(aluguel - primeira),
    },
    avisos,
  };
}

// Texto pronto para mandar no WhatsApp (valor cheio de tabela; sem descontos), no mesmo formato que o Estevão usa
const pc2 = (v: number) => `${(Number.isFinite(v) ? v : 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
export function textoWhatsApp(entrada: FluxoEntrada, r: FluxoResultado, opcoes?: { tabelas?: boolean }) {
  const e = normalizarEntrada(entrada);
  const V = Math.max(1, e.valor);
  const p = (v: number) => pc2((v / V) * 100);
  const L: string[] = [];
  const titulo = [e.projeto, e.unidade].filter(Boolean).join(" · ");
  if (titulo) L.push(`*${titulo}*`, "");
  const serie = (qtd: number, nome: string, parcela: number, total: number, quando?: string) =>
    `${qtd} ${nome} de ${brl(parcela)} (${p(parcela)} cada), total de ${brl(total)} (${p(total)})${quando ? ` · ${quando}` : ""}`;
  if (r.ato.total > 0) L.push(`Ato de ${brl(r.ato.total)} (${p(r.ato.total)})`);
  if (r.sinais.qtd > 0) L.push(serie(r.sinais.qtd, r.sinais.qtd > 1 ? "sinais" : "sinal", r.sinais.parcela, r.sinais.total));
  if (r.mensal.qtd > 0) L.push(serie(r.mensal.qtd, r.mensal.qtd > 1 ? "mensais" : "mensal", r.mensal.parcela, r.mensal.total, `${mesBonito(r.mensal.primeira!)} a ${mesBonito(r.mensal.ultima!)}`));
  if (r.interm.qtd > 0) L.push(serie(r.interm.qtd, e.intermPeriodo === "semestral" ? (r.interm.qtd > 1 ? "semestrais" : "semestral") : r.interm.qtd > 1 ? "anuais" : "anual", r.interm.parcela, r.interm.total, r.interm.meses.map(mesBonito).join(", ")));
  if (r.chaves > 0) L.push(`Chaves de ${brl(r.chaves)} (${p(r.chaves)}) · ${mesBonito(e.entrega)}`);
  L.push("");
  L.push(`*Total pago na obra: ${brl(r.obraTotal)} (${p(r.obraTotal)})*`);
  L.push(`Financiamento bancário: ${brl(r.financiado)} (${p(r.financiado)})`);
  L.push(`Valor total do imóvel: ${brl(e.valor)} (100%)`);
  L.push(`Entrega: ${mesBonito(e.entrega)}`);
  // investidor: rentabilidade sempre pela referência de 1% ao mês (ou a que o corretor escolher)
  if (!(r.his && !r.his.investidor) && e.valor > 0) L.push(`Referência de rentabilidade: ${pct(e.refMensal ?? 1)} ao mês ≈ ${brl0((e.valor * (e.refMensal ?? 1)) / 100)}/mês`);
  if (r.his && !r.his.investidor) {
    L.push("");
    L.push(`_Unidade ${r.his.tipo}: para famílias com renda de até ${brl0(r.his.rendaMax)}/mês (${r.his.sm} salários mínimos). Valor máximo da unidade ${brl(r.his.teto)} (${TETOS_HIS.ano}). Sujeito à comprovação de renda e às regras da Prefeitura de São Paulo._`);
  } else if (r.his) {
    L.push("");
    L.push(`_Compra como investidor (${r.his.tipo}): não precisa comprovar a renda da faixa. A unidade é para locação ou revenda a famílias com renda de até ${brl0(r.his.rendaMax)}/mês, com aluguel de até ${brl0(r.his.aluguelMax)}/mês (sem Airbnb)._`);
  }
  if (e.incc > 0) L.push(`_Parcelas corrigidas pelo INCC até as chaves (estimativa ${pct(e.incc)} a.a.)_`);
  if (r.financiado > 0 && opcoes?.tabelas) {
    L.push("");
    L.push(`_Simulação do financiamento (${pct(e.taxaAno)} a.a., ${e.prazoMeses}x):_`);
    L.push(`• SAC: 1ª ≈ ${brl0(r.tabelas.SAC.primeira)}, caindo até ≈ ${brl0(r.tabelas.SAC.ultima)}`);
    L.push(`• Price: fixa ≈ ${brl0(r.tabelas.PRICE.primeira)}`);
  }
  return L.join("\n");
}

// ---------- Colar um fluxo em texto ----------
// Entende linhas como "Ato de R$ 23.016,00 (6,00%)", "5 sinais de R$ 5.800,00 …", "28 mensais de R$ 1.400,00 …",
// "2 anuais de R$ 16.192,00 …", "Chaves de R$ …", "Financiamento bancário: R$ …", "Valor total do imóvel: R$ …",
// e datas como "entrega dez/2029" ou "(jan/2027 a abr/2029)".
const MES_TXT: Record<string, number> = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
const lerMesTexto = (t: string) => {
  const m = t.toLowerCase().match(/\b(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-zç]*\.?\s*(?:\/|de\s+)?\s*(\d{2,4})\b/);
  if (m) { const a = Number(m[2].length === 2 ? `20${m[2]}` : m[2]); return `${a}-${String(MES_TXT[m[1]]).padStart(2, "0")}`; }
  const n = t.match(/\b(0?[1-9]|1[0-2])\/(\d{4})\b/);
  return n ? `${n[2]}-${n[1].padStart(2, "0")}` : null;
};
// valores em reais: "R$ 15.000,00", "15.000", "20 mil", "1,5 mil", "20k" (não pega quantidade "30x", "%" nem datas)
const lerReais = (t: string) => {
  const comRS = t.match(/R\$\s*[\d.]+(?:,\d{1,2})?(?:\s*(?:mil\b|k\b))?/gi) || [];
  const num = (x: string) => {
    const mil = /mil\b|k\b/i.test(x);
    const n = Number(x.replace(/R\$\s*/i, "").replace(/\s*(mil|k)\b/i, "").trim().replace(/\./g, "").replace(",", "."));
    return mil ? n * 1000 : n;
  };
  if (comRS.length) return comRS.map(num);
  const achados: number[] = [];
  const re = /(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)(\s*(?:mil\b|k\b))?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const antes = t[m.index - 1] || "", depois = t.slice(m.index + m[0].length).trimStart();
    if (antes === "/" || /^[\/%x×]|^(meses|parcelas|mensa|anua|sina|semestra|bal[õo]|dorm|vaga|m²|m2)/i.test(depois)) continue;
    const v = num(m[0]);
    if (m[2] || /\./.test(m[1]) || v >= 100) achados.push(v);
  }
  return achados;
};
export type LeituraTexto = { entrada: FluxoEntrada; achou: string[]; naoEntendi: string[]; conferencia: string | null };
export function lerFluxoTexto(texto: string, base: FluxoEntrada): LeituraTexto {
  const linhas = String(texto || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const achou: string[] = [], naoEntendi: string[] = [];
  let ato = 0, sin = { q: 0, t: 0 }, men = { q: 0, t: 0 }, int = { q: 0, t: 0, sem: false }, chaves = 0, fin = 0, valor = 0, obra = 0;
  let entrega: string | null = null, primeiraMensal: string | null = null, ultimaMensal: string | null = null, primeiraInt: string | null = null;
  const serie = (l: string) => {
    const q = Number((l.match(/^\D*?(\d{1,3})\s*(?:x\s*)?(?:de\s+)?(?:sina|mensa|parcela|anua|semestra|intermedi|bal[õo]|balo|semest)/i) || l.match(/(\d{1,3})\s*x/i) || [])[1] || 0);
    const vs = lerReais(l);
    const totalExplicito = /total/i.test(l) && vs.length >= 2 ? vs[vs.length - 1] : 0;
    const parcela = vs[0] || 0;
    return { q: q || (totalExplicito && parcela ? Math.round(totalExplicito / parcela) : 1), t: totalExplicito || parcela * (q || 1) };
  };
  for (const l of linhas) {
    const low = l.toLowerCase();
    const datas = [...low.matchAll(/(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-zç]*\.?\s*(?:\/|de\s+)?\s*\d{2,4}|\b(?:\d{1,2}\/)?(?:0?[1-9]|1[0-2])\/\d{4}\b/g)].map((m) => lerMesTexto(m[0].replace(/^\d{1,2}\/(?=\d{1,2}\/\d{4})/, ""))!).filter(Boolean);
    if (/valor\s+(total|do im[óo]vel|de tabela)|^valor\b|pre[çc]o/.test(low)) { valor = lerReais(l)[0] || valor; achou.push("valor do imóvel"); }
    else if (/financ/.test(low)) { fin = lerReais(l)[0] || 0; achou.push("financiamento"); }
    else if (/total\s+(pago\s+)?(na|da|durante a)\s+obra|total obra/.test(low)) { obra = lerReais(l)[0] || 0; }
    else if (/sina/.test(low) && !/^ato\b/.test(low)) { sin = serie(l); achou.push(`${sin.q} sinais`); }
    else if (/^ato\b|entrada/.test(low)) { ato = lerReais(l)[0] || 0; achou.push("ato"); }
    else if (/mensa/.test(low)) { men = serie(l); achou.push(`${men.q} mensais`); if (datas[0]) primeiraMensal = datas[0]; if (datas[1]) ultimaMensal = datas[1]; }
    else if (/anua|semestra|intermedi|bal[õo]|balo/.test(low)) { const s2 = serie(l); int = { ...s2, sem: /semestra/.test(low) }; achou.push(`${int.q} ${int.sem ? "semestrais" : "anuais"}`); if (datas[0]) primeiraInt = datas[0]; }
    else if (/chave/.test(low)) { chaves = lerReais(l)[0] || 0; achou.push("chaves"); if (datas[0]) entrega = datas[0]; }
    else if (/entrega|previs[ãa]o/.test(low) && datas[0]) { entrega = datas[0]; achou.push("entrega"); }
    // "30x de 1.500" sem dizer o tipo: são as mensais
    else if (/^\D{0,3}\d{1,3}\s*x\s*(de\s+)?(r\$\s*)?\d/.test(low) && !men.t) { men = serie(l); achou.push(`${men.q} mensais`); if (datas[0]) primeiraMensal = datas[0]; if (datas[1]) ultimaMensal = datas[1]; }
    else if (!/^\*?(fluxo|condi[çc][ãa]o|proposta|simula)/i.test(low)) naoEntendi.push(l);
  }
  const somaObra = ato + sin.t + men.t + int.t + chaves;
  if (!valor) valor = somaObra + fin;
  const V = Math.max(1, valor);
  const e: FluxoEntrada = normalizarEntrada({
    ...base,
    valor,
    atoPct: (ato / V) * 100,
    sinaisPct: (sin.t / V) * 100,
    sinaisQtd: sin.t ? sin.q : 0,
    mensaisPct: (men.t / V) * 100,
    mensaisQtd: men.t ? men.q : 0,
    intermPct: (int.t / V) * 100,
    intermQtd: int.t ? int.q : 0,
    intermPeriodo: int.sem ? "semestral" : "anual",
    chavesPct: (chaves / V) * 100,
  });
  if (entrega) e.entrega = entrega;
  const tipoTxt = String(texto || "").toUpperCase().replace(/\s+/g, " ");
  if (/\bHMP\b/.test(tipoTxt)) e.tipoUnidade = "HMP";
  else if (/\bHIS[\s-]*2\b/.test(tipoTxt)) e.tipoUnidade = "HIS-2";
  else if (/\bHIS[\s-]*1\b/.test(tipoTxt)) e.tipoUnidade = "HIS-1";
  if (e.tipoUnidade && e.tipoUnidade !== base.tipoUnidade) achou.push(e.tipoUnidade);
  if (primeiraMensal) {
    // posiciona o ato para que as mensais comecem no mês informado
    const offs = 1 + (e.sinaisQtd || 0);
    e.inicio = somarMeses(primeiraMensal, -offs);
    e.mensaisInicio = 1;
  }
  if (primeiraInt) { e.intermMes = Number(primeiraInt.slice(5)); e.intermPrimeira = primeiraInt; }
  if (ultimaMensal && !e.mensaisQtd) e.mensaisAte = ultimaMensal;
  let conferencia: string | null = null;
  if (obra && Math.abs(obra - somaObra) > 1) conferencia = `O texto diz ${brl(obra)} na obra, mas as parcelas somam ${brl(somaObra)}.`;
  else if (fin && Math.abs(valor - somaObra - fin) > 1) conferencia = `Obra (${brl(somaObra)}) + financiamento (${brl(fin)}) dá ${brl(somaObra + fin)}, diferente do valor total (${brl(valor)}).`;
  return { entrada: e, achou, naoEntendi, conferencia };
}

// ---------- Sugestões de fluxo a partir de poucos dados ----------
// O corretor informa só o que sabe (ato disponível, mensal que cabe, renda, anual máxima, mínimo de obra da
// incorporadora) e a calculadora testa várias combinações e devolve até 4 opções diferentes que respeitam tudo.
export type Restricoes = {
  atoValor?: number | null; // R$ que o cliente tem para o ato
  atoPct?: number | null; // ou % do ato (se a incorporadora fixa)
  mensalMax?: number | null; // R$ por mês que o cliente aguenta na obra
  anualMax?: number | null; // R$ máximo por intermediária (13º, PLR, FGTS…)
  renda?: number | null; // renda mensal do cliente (para aprovar o financiamento)
  obraMin?: number | null; // % mínimo pago até as chaves (exigência da incorporadora)
  obraMax?: number | null; // % máximo (ex.: quer financiar pelo menos X)
};
export type Sugestao = { id: string; nome: string; porque: string; entrada: FluxoEntrada; res: FluxoResultado; alertas: string[] };

const positivo = (v?: number | null) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

export function sugerirFluxos(base: FluxoEntrada, rest: Restricoes): Sugestao[] {
  const r = sugerirInterno(base, rest);
  if (r.length || !positivo(rest.obraMin)) return r;
  // nada cabe com o mínimo de obra pedido: mostra o mais perto, avisando
  const soltas = sugerirInterno(base, { ...rest, obraMin: null }, 10);
  return soltas.map((s) => ({ ...s, alertas: [`Não chega aos ${pct(rest.obraMin!)} de obra com esses limites (fica em ${pct(s.res.obraPct)})`, ...s.alertas] }));
}

function sugerirInterno(base: FluxoEntrada, rest: Restricoes, piso = 20): Sugestao[] {
  const V = Math.max(1, base.valor || 0);
  const atoFixoPct = positivo(rest.atoValor) ? (rest.atoValor! / V) * 100 : positivo(rest.atoPct);
  const atos = atoFixoPct ? [atoFixoPct] : [2, 3, 5, 8, 10];
  const obraMin = positivo(rest.obraMin) ?? piso; // sem informar: pelo menos 20% na obra
  const obraMax = Math.min(100, positivo(rest.obraMax) ?? Math.max(50, obraMin));
  const alvos: number[] = [];
  for (let t = 10; t <= 100; t += 2.5) if (t >= obraMin - 1e-9 && t <= obraMax + 1e-9) alvos.push(t);
  if (obraMin && !alvos.includes(obraMin)) alvos.unshift(obraMin);
  const fatiasAnual = [0, 0.25, 0.4, 0.55];
  const qtdAnuais = Math.max(1, base.intermQtd || 2);

  const candidatos: Sugestao[] = [];
  for (const ato of atos) {
    for (const alvo of alvos) {
      if (ato > alvo) continue;
      const resto = alvo - ato - (base.sinaisPct || 0) - (base.chavesPct || 0);
      if (resto < 2) continue; // sempre sobra algo para as mensais
      for (const f of fatiasAnual) {
        const entrada: FluxoEntrada = {
          ...base,
          atoPct: Number(ato.toFixed(4)),
          intermPct: Number((resto * f).toFixed(4)),
          intermQtd: f > 0 ? qtdAnuais : 0,
          mensaisPct: Number((resto * (1 - f)).toFixed(4)),
        };
        const res = calcularFluxo(entrada);
        if (f > 0 && res.interm.qtd === 0) continue; // anual não cabe no prazo
        const alertas: string[] = [];
        const mensal = res.mensal.parcela;
        if (positivo(rest.mensalMax) && mensal > rest.mensalMax! + 0.5) continue;
        if (positivo(rest.anualMax) && res.interm.parcela > rest.anualMax! + 0.5) continue;
        if (positivo(rest.renda) && res.financiamento.rendaMinima > rest.renda! + 0.5) alertas.push(`Renda abaixo da exigida pelo banco (precisa ≈ ${brl0(res.financiamento.rendaMinima)})`);
        const fx = faixaHIS(base.tipoUnidade);
        if (fx && base.compraComo !== "investidor" && res.financiamento.rendaMinima > fx.renda + 0.5) alertas.push(`Banco pede renda ≈ ${brl0(res.financiamento.rendaMinima)}, acima do teto de ${base.tipoUnidade} (${brl0(fx.renda)})`);
        if (positivo(rest.atoValor) && res.ato.total > rest.atoValor! + 0.5) continue;
        candidatos.push({ id: `${ato}-${alvo}-${f}`, nome: "", porque: "", entrada, res, alertas });
      }
    }
  }
  if (!candidatos.length) return [];
  const aprovaveis = candidatos.filter((c) => !c.alertas.length);
  const pool = aprovaveis.length ? aprovaveis : candidatos;

  const escolhidas: Sugestao[] = [];
  const pegar = (c: Sugestao | undefined, nome: string, porque: string) => {
    if (!c || escolhidas.some((x) => x.id === c.id)) return;
    escolhidas.push({ ...c, nome, porque });
  };
  const por = (fn: (c: Sugestao) => number) => [...pool].sort((a, b) => fn(a) - fn(b));

  // 1) menor mensal possível (cliente com caixa mensal apertado)
  pegar(por((c) => c.res.mensal.parcela + c.res.interm.parcela / 1000)[0], "Mensal mais leve", "A menor parcela mensal dentro dos limites; o resto vai para anuais e financiamento.");
  // 2) equilibrado: perto do mínimo de obra (ou 30%), com parte em anuais
  const alvoMeio = obraMin ? obraMin : Math.min(obraMax, 30);
  pegar(por((c) => Math.abs(c.res.obraPct - alvoMeio) * 10 + Math.abs(c.entrada.intermPct / Math.max(1, c.res.obraPct) - 0.3) * 5 + (atoFixoPct ? 0 : Math.abs(c.entrada.atoPct - 5)))[0], "Equilibrado", `Cerca de ${pct(alvoMeio)} na obra, mensais e anuais divididos.`);
  // 3) sem intermediárias (só mensais)
  pegar(por((c) => (c.entrada.intermPct > 0 ? 1e9 : 0) + Math.abs(c.res.obraPct - alvoMeio) * 10 + c.res.mensal.parcela / 1e6)[0], "Sem anuais", "Tudo em mensais: o cliente não precisa juntar dinheiro para balões.");
  // 4) investidor: o máximo pago na obra (financia menos)
  pegar(por((c) => -c.res.obraPct + c.res.mensal.parcela / 1e7)[0], "Financia menos", "Paga o máximo durante a obra: menos juros do banco depois e maior ganho de valorização no que já pagou.");
  // 5) entrada menor (se o ato não foi fixado)
  if (!atoFixoPct) pegar(por((c) => c.entrada.atoPct * 100 + Math.abs(c.res.obraPct - alvoMeio))[0], "Ato menor", "Entrada mais baixa para facilitar o fechamento.");

  return escolhidas.slice(0, 4).map((s) => ({ ...s, alertas: s.alertas.length ? s.alertas : aprovaveis.length ? [] : s.alertas }));
}
