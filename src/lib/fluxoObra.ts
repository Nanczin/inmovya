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
      const resto = alvo - ato - (base.chavesPct || 0);
      if (resto < 2) continue; // sempre sobra algo para as mensais
      for (const f of fatiasAnual) {
        const entrada: FluxoEntrada = {
          ...base,
          atoPct: Number(ato.toFixed(4)),
          atoParcelas: base.atoParcelas || 1,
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
