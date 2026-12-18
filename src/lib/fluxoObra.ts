// Calculadora de fluxo de obra (imóvel na planta): ato, mensais, intermediárias (anuais/semestrais),
// chaves e financiamento do saldo, com correção estimada (INCC) e simulação do financiamento e do investimento.

export type Periodicidade = "anual" | "semestral";
export type Sistema = "SAC" | "PRICE";

export type FluxoEntrada = {
  projeto: string;
  unidade: string;
  valor: number; // valor do imóvel (tabela)
  inicio: string; // "AAAA-MM": mês do ato
  entrega: string; // "AAAA-MM": mês das chaves
  atoPct: number; // % do valor no ato
  atoParcelas: number; // 1 = à vista; 2+ = ato dividido (ato + complementos mensais)
  mensaisPct: number; // % total das mensais
  mensaisInicio: number; // meses depois do ato em que começa a 1ª mensal (padrão 1; nunca antes do fim do ato dividido)
  mensaisAte: string; // "AAAA-MM": último mês de pagamento de obra (padrão: mês antes das chaves)
  intermPct: number; // % total das intermediárias
  intermQtd: number; // quantas intermediárias
  intermPeriodo: Periodicidade;
  intermMes: number; // 1-12: mês da 1ª intermediária (ex.: 12 = dezembro)
  chavesPct: number; // % pago na entrega das chaves (sem financiar)
  incc: number; // % ao ano estimado de correção durante a obra (0 = sem correção)
  // financiamento do saldo
  taxaAno: number; // % ao ano (efetiva)
  prazoMeses: number;
  sistema: Sistema;
  comprometimento: number; // % da renda que a parcela pode ocupar (bancos: 30%)
  // investidor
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
  mensaisPct: 20,
  mensaisInicio: 1,
  mensaisAte: "",
  intermPct: 10,
  intermQtd: 3,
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

export type TipoParcela = "Ato" | "Complemento do ato" | "Mensal" | "Intermediária" | "Chaves";
export type Parcela = { mes: string; n: number; tipo: TipoParcela; valor: number; corrigido: number; acumulado: number };

export type FluxoResultado = {
  mesesObra: number;
  parcelas: Parcela[];
  porMes: { mes: string; total: number; corrigido: number; tipos: TipoParcela[] }[];
  ato: { total: number; parcela: number; qtd: number };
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
  investidor: { valorEntrega: number; ganho: number; roiCapital: number; aluguel: number; rendaCapital: number };
  avisos: string[];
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

export function calcularFluxo(e: FluxoEntrada): FluxoResultado {
  const avisos: string[] = [];
  const valor = Math.max(0, Number(e.valor) || 0);
  const inicio = valido(e.inicio) ? e.inicio : mesAtual();
  const entrega = valido(e.entrega) ? e.entrega : somarMeses(inicio, 36);
  const mesesObra = Math.max(0, difMeses(inicio, entrega));
  if (mesesObra <= 0) avisos.push("A entrega precisa ser depois do mês do ato.");

  const atoQtd = Math.max(1, Math.round(e.atoParcelas || 1));
  const atoTotal = r2((valor * (e.atoPct || 0)) / 100);
  const mensTotal = r2((valor * (e.mensaisPct || 0)) / 100);
  const intTotal = r2((valor * (e.intermPct || 0)) / 100);
  const chaves = r2((valor * (e.chavesPct || 0)) / 100);
  const obraPct = (e.atoPct || 0) + (e.mensaisPct || 0) + (e.intermPct || 0) + (e.chavesPct || 0);
  if (obraPct > 100.0001) avisos.push(`A soma das parcelas passa de 100% (${pct(obraPct)}).`);

  // ato (e complementos nos meses seguintes)
  const brutas: { mes: string; tipo: TipoParcela; valor: number }[] = [];
  dividir(atoTotal, atoQtd).forEach((v, i) => brutas.push({ mes: somarMeses(inicio, i), tipo: i === 0 ? "Ato" : "Complemento do ato", valor: v }));

  // mensais: do mês de início até o último mês de obra
  const ultimoObra = valido(e.mensaisAte) ? e.mensaisAte : somarMeses(entrega, -1);
  if (valido(e.mensaisAte) && difMeses(e.mensaisAte, entrega) < 0) avisos.push("O último pagamento de obra está depois da entrega.");
  // as mensais começam depois da última parcela do ato (ou mais tarde, se escolher)
  const primeiraMensal = somarMeses(inicio, Math.max(atoQtd, Math.round(e.mensaisInicio ?? 1)));
  const qtdMensais = mensTotal > 0 ? Math.max(0, difMeses(primeiraMensal, ultimoObra) + 1) : 0;
  if (mensTotal > 0 && qtdMensais === 0) avisos.push("Não sobra nenhum mês para as mensais: confira as datas.");
  dividir(mensTotal, qtdMensais).forEach((v, i) => brutas.push({ mes: somarMeses(primeiraMensal, i), tipo: "Mensal", valor: v }));

  // intermediárias: 1ª no mês escolhido (depois do ato), depois a cada 12 ou 6 meses, sem passar do último mês de obra
  const passo = e.intermPeriodo === "semestral" ? 6 : 12;
  const intMeses: string[] = [];
  if (intTotal > 0 && (e.intermQtd || 0) > 0) {
    const [ai] = inicio.split("-").map(Number);
    let m = `${ai}-${String(Math.min(12, Math.max(1, e.intermMes || 12))).padStart(2, "0")}`;
    while (difMeses(inicio, m) < 1) m = somarMeses(m, passo);
    for (let i = 0; i < Math.round(e.intermQtd); i++) {
      if (difMeses(m, ultimoObra) < 0) break;
      intMeses.push(m);
      m = somarMeses(m, passo);
    }
    if (intMeses.length < Math.round(e.intermQtd))
      avisos.push(`Só cabem ${intMeses.length} intermediária(s) ${e.intermPeriodo === "semestral" ? "semestrais" : "anuais"} até ${mesBonito(ultimoObra)} (pediu ${Math.round(e.intermQtd)}). O valor foi dividido entre as que cabem.`);
    if (!intMeses.length) avisos.push("Nenhuma intermediária cabe no período de obra.");
  }
  dividir(intTotal, intMeses.length).forEach((v, i) => brutas.push({ mes: intMeses[i], tipo: "Intermediária", valor: v }));
  if (chaves > 0) brutas.push({ mes: entrega, tipo: "Chaves", valor: chaves });

  // correção mensal composta a partir do mês do ato (INCC estimado)
  const iMes = Math.pow(1 + (e.incc || 0) / 100, 1 / 12) - 1;
  const fator = (m: string) => Math.pow(1 + iMes, Math.max(0, difMeses(inicio, m)));
  const ordemTipo: Record<TipoParcela, number> = { Ato: 0, "Complemento do ato": 1, Mensal: 2, Intermediária: 3, Chaves: 4 };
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

  const obraTotal = r2(atoTotal + mensTotal + intTotal + chaves);
  const obraCorrigido = r2(parcelas.reduce((s, p) => s + p.corrigido, 0));
  const financiadoPct = Math.max(0, 100 - obraPct);
  const financiado = r2(Math.max(0, valor - obraTotal));
  const financiadoCorrigido = r2(financiado * fator(entrega));

  // financiamento do saldo (corrigido até as chaves)
  const jurosMes = Math.pow(1 + (e.taxaAno || 0) / 100, 1 / 12) - 1;
  const n = Math.max(1, Math.round(e.prazoMeses || 1));
  const P = financiadoCorrigido;
  let primeira = 0, ultima = 0, totalPago = 0;
  if (P > 0) {
    if (e.sistema === "PRICE") {
      const pmt = jurosMes > 0 ? (P * jurosMes) / (1 - Math.pow(1 + jurosMes, -n)) : P / n;
      primeira = ultima = pmt;
      totalPago = pmt * n;
    } else {
      const amort = P / n;
      primeira = amort + P * jurosMes;
      ultima = amort + amort * jurosMes;
      totalPago = P + jurosMes * amort * (n * (n + 1)) / 2;
    }
  }
  const rendaMinima = primeira > 0 ? primeira / Math.max(0.01, (e.comprometimento || 30) / 100) : 0;

  // investidor: valorização até a entrega e aluguel estimado
  const anosObra = mesesObra / 12;
  const valorEntrega = valor * Math.pow(1 + (e.valorizacaoAno || 0) / 100, anosObra);
  const ganho = valorEntrega - valor - (obraCorrigido - obraTotal) - (financiadoCorrigido - financiado);
  const roiCapital = obraCorrigido > 0 ? (ganho / obraCorrigido) * 100 : 0;
  const aluguel = (valorEntrega * (e.aluguelPct || 0)) / 100;
  const rendaCapital = obraCorrigido > 0 ? (aluguel / obraCorrigido) * 100 : 0;

  const qtdInt = intMeses.length;
  return {
    mesesObra,
    parcelas,
    porMes: [...porMesMap.values()],
    ato: { total: atoTotal, parcela: atoQtd ? r2(atoTotal / atoQtd) : 0, qtd: atoQtd },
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
    investidor: { valorEntrega: r2(valorEntrega), ganho: r2(ganho), roiCapital, aluguel: r2(aluguel), rendaCapital },
    avisos,
  };
}

// Texto pronto para mandar no WhatsApp (valor cheio de tabela; sem descontos)
export function textoWhatsApp(e: FluxoEntrada, r: FluxoResultado) {
  const L: string[] = [];
  const titulo = [e.projeto, e.unidade].filter(Boolean).join(" · ");
  L.push(`*Fluxo de pagamento${titulo ? ` — ${titulo}` : ""}*`);
  L.push(`Valor: *${brl0(e.valor)}*`);
  L.push(`Entrega: ${mesBonito(e.entrega)} (${r.mesesObra} meses de obra)`);
  L.push("");
  if (r.ato.total > 0) L.push(r.ato.qtd > 1 ? `• Ato: ${pct(e.atoPct)} = ${brl(r.ato.total)} em ${r.ato.qtd}x de ${brl(r.ato.parcela)}` : `• Ato: ${pct(e.atoPct)} = ${brl(r.ato.total)}`);
  if (r.mensal.qtd > 0) L.push(`• Mensais: ${r.mensal.qtd}x de ${brl(r.mensal.parcela)} (${mesBonito(r.mensal.primeira!)} a ${mesBonito(r.mensal.ultima!)}) = ${pct(e.mensaisPct)}`);
  if (r.interm.qtd > 0) L.push(`• ${r.interm.qtd} ${e.intermPeriodo === "semestral" ? "semestrais" : "anuais"} de ${brl(r.interm.parcela)} (${r.interm.meses.map(mesBonito).join(", ")}) = ${pct(e.intermPct)}`);
  if (r.chaves > 0) L.push(`• Chaves: ${brl(r.chaves)} em ${mesBonito(e.entrega)} = ${pct(e.chavesPct)}`);
  L.push(`• Financiamento na entrega: ${brl0(r.financiado)} = ${pct(r.financiadoPct)}`);
  L.push("");
  L.push(`Total durante a obra: *${brl0(r.obraTotal)}* (${pct(r.obraPct)})`);
  if (e.incc > 0) L.push(`_Parcelas corrigidas pelo INCC (estimativa ${pct(e.incc)} a.a.): total na obra ≈ ${brl0(r.obraCorrigido)}_`);
  if (r.financiamento.primeira > 0) L.push(`Parcela estimada do financiamento (${e.sistema}, ${pct(e.taxaAno)} a.a., ${e.prazoMeses}x): ≈ ${brl0(r.financiamento.primeira)}`);
  return L.join("\n");
}
