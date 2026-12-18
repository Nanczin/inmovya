// Relatório de impressão do fluxo de obra (A4): resumo, gráficos em SVG (gasto por mês + curva acumulada,
// curva das parcelas do banco, valorização), resumo por ano e o fluxo de obra completo mês a mês.
import { brl, brl0, difMeses, mesBonito, pct, somarMeses, type FluxoEntrada, type FluxoResultado } from "@/lib/fluxoObra";

const AZUL = "#013459";
const C = { ato: "#0ea5e9", sinal: "#22d3ee", mensal: "#f59e0b", interm: "#8b5cf6", chaves: "#10b981", fin: "#94a3b8", linha: "#013459", grade: "#e5e7eb", texto: "#334155" };
const esc = (t: string) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const k = (v: number) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi` : Math.abs(v) >= 1e3 ? `${(v / 1e3).toLocaleString("pt-BR", { maximumFractionDigits: Math.abs(v) >= 1e4 ? 0 : 1 })} mil` : `${Math.round(v)}`);
const corTipo = (t: string) => (t === "Ato" ? C.ato : t === "Sinal" ? C.sinal : t === "Mensal" ? C.mensal : t === "Intermediária" ? C.interm : C.chaves);

// arredonda o topo do eixo para um número "bonito"
function topoBonito(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

// 1) gasto em cada mês (barras empilhadas por tipo) + curva do acumulado (% do valor do imóvel)
function graficoMensal(e: FluxoEntrada, r: FluxoResultado) {
  const W = 720, H = 260, L = 54, R = 48, T = 16, B = 34;
  const meses: string[] = [];
  if (!r.parcelas.length) return "";
  const ini = r.parcelas[0].mes, fim = e.entrega;
  for (let m = ini; difMeses(m, fim) >= 0; m = somarMeses(m, 1)) meses.push(m);
  const porMes = meses.map((m) => {
    const ps = r.parcelas.filter((p) => p.mes === m);
    return { m, ps, total: ps.reduce((s, p) => s + p.corrigido, 0) };
  });
  const maxV = topoBonito(Math.max(...porMes.map((x) => x.total)));
  const n = meses.length, bw = (W - L - R) / n, h = H - T - B;
  const y = (v: number) => T + h - (v / maxV) * h;
  let acum = 0;
  const pts: string[] = [];
  let barras = "";
  porMes.forEach((x, i) => {
    let base = 0;
    const tipos = ["Ato", "Sinal", "Mensal", "Intermediária", "Chaves"];
    for (const t of tipos) {
      const v = x.ps.filter((p) => p.tipo === t).reduce((s, p) => s + p.corrigido, 0);
      if (!v) continue;
      const y1 = y(base + v), y0 = y(base);
      barras += `<rect x="${(L + i * bw + bw * 0.12).toFixed(1)}" y="${y1.toFixed(1)}" width="${Math.max(1, bw * 0.76).toFixed(1)}" height="${Math.max(0.6, y0 - y1).toFixed(1)}" fill="${corTipo(t)}" rx="1.2"><title>${mesBonito(x.m)} · ${t}: ${brl(v)}</title></rect>`;
      base += v;
    }
    acum += x.total;
    pts.push(`${(L + i * bw + bw / 2).toFixed(1)},${(T + h - (acum / Math.max(1, e.valor)) * h).toFixed(1)}`);
  });
  // eixo esquerdo (R$/mês) e direito (% acumulado)
  let grade = "";
  for (let i = 0; i <= 4; i++) {
    const v = (maxV * i) / 4, yy = y(v);
    grade += `<line x1="${L}" x2="${W - R}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}" stroke="${C.grade}" stroke-width="1"/>`;
    grade += `<text x="${L - 6}" y="${(yy + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="${C.texto}">${k(v)}</text>`;
    grade += `<text x="${W - R + 6}" y="${(yy + 3.5).toFixed(1)}" font-size="10" fill="${C.linha}">${25 * i}%</text>`;
  }
  // rótulos do eixo x: janeiro de cada ano (e o 1º mês)
  let xs = "";
  meses.forEach((m, i) => {
    // 1º mês, cada janeiro e o último — sem encavalar rótulos vizinhos
    const perto = (j: number) => Math.abs(i - j) * bw < 46;
    if (i === 0 || i === n - 1 || (m.endsWith("-01") && !perto(0) && !perto(n - 1)))
      xs += `<text x="${(L + i * bw + bw / 2).toFixed(1)}" y="${H - B + 16}" text-anchor="middle" font-size="10" fill="${C.texto}">${mesBonito(m)}</text>`;
  });
  const ultimo = pts[pts.length - 1]?.split(",") || ["0", "0"];
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Gasto por mês e curva acumulada">
    ${grade}${barras}
    <polyline points="${pts.join(" ")}" fill="none" stroke="${C.linha}" stroke-width="2.4" stroke-linejoin="round"/>
    <circle cx="${ultimo[0]}" cy="${ultimo[1]}" r="3.5" fill="${C.linha}"/>
    <text x="${Number(ultimo[0]) - 6}" y="${Number(ultimo[1]) - 8}" text-anchor="end" font-size="11" font-weight="700" fill="${C.linha}">${pct((acum / Math.max(1, e.valor)) * 100)} pago até as chaves</text>
    <line x1="${L}" x2="${W - R}" y1="${T + h}" y2="${T + h}" stroke="#94a3b8"/>
    ${xs}
    <text x="${L}" y="10" font-size="10" fill="${C.texto}">R$ por mês</text>
    <text x="${W - R}" y="10" font-size="10" fill="${C.linha}" text-anchor="end">acumulado (% do imóvel)</text>
  </svg>`;
}

// 2) SAC x Price: curva das duas parcelas ao longo dos anos
function graficoFinanciamento(e: FluxoEntrada, r: FluxoResultado) {
  const P = r.financiadoCorrigido;
  if (P <= 0) return "";
  const W = 340, H = 170, L = 46, R = 10, T = 14, B = 26, h = H - T - B;
  const anos = Math.max(1, Math.round(e.prazoMeses / 12));
  const max = topoBonito(Math.max(r.tabelas.SAC.primeira, r.tabelas.PRICE.primeira));
  const linha = (fn: (a: number) => number) => Array.from({ length: anos }, (_, i) => `${(L + ((W - L - R) * i) / Math.max(1, anos - 1)).toFixed(1)},${(T + h - (fn(i + 1) / max) * h).toFixed(1)}`).join(" ");
  let grade = "";
  for (let g = 0; g <= 4; g++) {
    const v = (max * g) / 4, yy = T + h - (v / max) * h;
    grade += `<line x1="${L}" x2="${W - R}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}" stroke="${C.grade}"/><text x="${L - 5}" y="${(yy + 3.5).toFixed(1)}" text-anchor="end" font-size="9.5" fill="${C.texto}">${k(v)}</text>`;
  }
  const xs = `<text x="${L}" y="${H - 8}" font-size="9.5" fill="${C.texto}">${mesBonito(somarMeses(e.entrega, 1))}</text><text x="${W - R}" y="${H - 8}" text-anchor="end" font-size="9.5" fill="${C.texto}">ano ${anos}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="SAC e Price">${grade}
    <polyline points="${linha(r.tabelas.SAC.parcelaNoAno)}" fill="none" stroke="${C.ato}" stroke-width="2.4"/>
    <polyline points="${linha(r.tabelas.PRICE.parcelaNoAno)}" fill="none" stroke="${C.mensal}" stroke-width="2.4"/>${xs}</svg>`;
}

function tabelaSacPrice(e: FluxoEntrada, r: FluxoResultado) {
  const S = r.tabelas.SAC, Pr = r.tabelas.PRICE;
  const lin = (rot: string, a: number, b: number, bold = false) => `<tr><td>${rot}</td><td class="n">${bold ? "<b>" : ""}${brl0(a)}${bold ? "</b>" : ""}</td><td class="n">${bold ? "<b>" : ""}${brl0(b)}${bold ? "</b>" : ""}</td></tr>`;
  return `<table class="sp"><thead><tr><th></th><th class="n" style="color:${C.ato}">SAC${e.sistema === "SAC" ? " ✓" : ""}</th><th class="n" style="color:${C.mensal}">Price${e.sistema === "PRICE" ? " ✓" : ""}</th></tr></thead><tbody>
    ${lin("1ª parcela", S.primeira, Pr.primeira, true)}${lin("Última parcela", S.ultima, Pr.ultima)}${lin("Juros no total", S.juros, Pr.juros)}${lin("Total pago ao banco", S.totalPago, Pr.totalPago)}${lin("Renda mínima", S.rendaMinima, Pr.rendaMinima, true)}</tbody></table>`;
}

// 3) valorização estimada do imóvel x o que o cliente já pagou
function graficoInvestidor(e: FluxoEntrada, r: FluxoResultado) {
  if (r.mesesObra <= 0) return "";
  const W = 340, H = 170, L = 50, R = 10, T = 14, B = 26, h = H - T - B;
  const ini = e.inicio, n = r.mesesObra;
  const valorEm = (m: number) => e.valor * Math.pow(1 + (e.valorizacaoAno || 0) / 100, m / 12);
  const pagoAte = (m: number) => r.parcelas.filter((p) => difMeses(ini, p.mes) <= m).reduce((s, p) => s + p.corrigido, 0);
  const max = topoBonito(valorEm(n));
  const min = 0;
  const yy = (v: number) => T + h - ((v - min) / (max - min)) * h;
  const xx = (m: number) => L + ((W - L - R) * m) / n;
  const lv: string[] = [], lp: string[] = [];
  for (let m = 0; m <= n; m++) {
    lv.push(`${xx(m).toFixed(1)},${yy(valorEm(m)).toFixed(1)}`);
    lp.push(`${xx(m).toFixed(1)},${yy(pagoAte(m)).toFixed(1)}`);
  }
  let grade = "";
  for (let g = 0; g <= 3; g++) {
    const v = (max * g) / 3;
    grade += `<line x1="${L}" x2="${W - R}" y1="${yy(v).toFixed(1)}" y2="${yy(v).toFixed(1)}" stroke="${C.grade}"/><text x="${L - 5}" y="${(yy(v) + 3.5).toFixed(1)}" text-anchor="end" font-size="9.5" fill="${C.texto}">${k(v)}</text>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Valorização x pago">${grade}
    <polygon points="${L},${T + h} ${lp.join(" ")} ${xx(n)},${T + h}" fill="${C.mensal}" opacity="0.28"/>
    <polyline points="${lp.join(" ")}" fill="none" stroke="${C.mensal}" stroke-width="2"/>
    <polyline points="${lv.join(" ")}" fill="none" stroke="${C.chaves}" stroke-width="2.4"/>
    <text x="${L}" y="${H - 8}" font-size="9.5" fill="${C.texto}">${mesBonito(ini)}</text>
    <text x="${W - R}" y="${H - 8}" text-anchor="end" font-size="9.5" fill="${C.texto}">${mesBonito(e.entrega)}</text></svg>`;
}

function barraComposicao(e: FluxoEntrada, r: FluxoResultado) {
  const f = [
    ["Ato", e.atoPct, C.ato, r.ato.total],
    ["Sinais", e.sinaisPct || 0, C.sinal, r.sinais.total],
    ["Mensais", e.mensaisPct, C.mensal, r.mensal.total],
    [e.intermPeriodo === "semestral" ? "Semestrais" : "Anuais", e.intermPct, C.interm, r.interm.total],
    ["Chaves", e.chavesPct, C.chaves, r.chaves],
    ["Financiamento", r.financiadoPct, C.fin, r.financiado],
  ].filter((x) => (x[1] as number) > 0) as [string, number, string, number][];
  return `<div class="barra">${f.map(([rot, v, cor]) => `<span style="width:${v}%;background:${cor}">${v >= 7 ? pct(v) : ""}</span>`).join("")}</div>
  <div class="legenda">${f.map(([rot, v, cor, val]) => `<span><i style="background:${cor}"></i>${rot} <b>${pct(v)}</b> · ${brl0(val)}</span>`).join("")}</div>`;
}

function resumoPorAno(e: FluxoEntrada, r: FluxoResultado) {
  const anos = [...new Set(r.parcelas.map((p) => p.mes.slice(0, 4)))];
  const soma = (a: string, f: (t: string) => boolean) => r.parcelas.filter((p) => p.mes.startsWith(a) && f(p.tipo)).reduce((s, p) => s + p.corrigido, 0);
  const linhas = anos.map((a) => {
    const ato = soma(a, (t) => t === "Ato" || t === "Sinal");
    const men = soma(a, (t) => t === "Mensal");
    const int = soma(a, (t) => t === "Intermediária");
    const ch = soma(a, (t) => t === "Chaves");
    const tot = ato + men + int + ch;
    // meses daquele ano dentro do período (do ato até as chaves)
    let meses = 0;
    for (let m = 1; m <= 12; m++) {
      const mm = `${a}-${String(m).padStart(2, "0")}`;
      if (difMeses(e.inicio, mm) >= 0 && difMeses(mm, e.entrega) >= 0) meses++;
    }
    return `<tr><td><b>${a}</b> <span class="s">(${meses} meses)</span></td><td>${ato ? brl0(ato) : "—"}</td><td>${men ? brl0(men) : "—"}</td><td>${int ? brl0(int) : "—"}</td><td>${ch ? brl0(ch) : "—"}</td><td><b>${brl0(tot)}</b></td><td>${meses ? brl0(tot / meses) : "—"}</td></tr>`;
  });
  return `<table class="ano"><thead><tr><th>Ano</th><th>Ato + sinais</th><th>Mensais</th><th>${e.intermPeriodo === "semestral" ? "Semestrais" : "Anuais"}</th><th>Chaves</th><th>Total no ano</th><th>Média/mês</th></tr></thead><tbody>${linhas.join("")}
    <tr class="tot"><td>Obra</td><td>${brl0(r.ato.total + r.sinais.total)}</td><td>${brl0(r.mensal.total)}</td><td>${brl0(r.interm.total)}</td><td>${brl0(r.chaves)}</td><td>${brl0(r.obraCorrigido)}</td><td></td></tr></tbody></table>`;
}

// fluxo de obra completo, mês a mês, em duas colunas por página
function fluxoMesAMes(e: FluxoEntrada, r: FluxoResultado) {
  const meses = [...new Set(r.parcelas.map((p) => p.mes))];
  let acum = 0;
  const linhas = meses.map((m) => {
    const ps = r.parcelas.filter((p) => p.mes === m);
    const tot = ps.reduce((s, p) => s + p.corrigido, 0);
    acum += tot;
    const tipos = ps.map((p) => `<span class="tag" style="background:${corTipo(p.tipo)}">${p.tipo === "Intermediária" ? (e.intermPeriodo === "semestral" ? "Semestral" : "Anual") : p.tipo}${p.tipo === "Mensal" || p.tipo === "Sinal" ? ` ${p.n}` : ""}</span>`).join(" ");
    return `<tr><td>${mesBonito(m)}</td><td>${tipos}</td><td class="n">${brl(tot)}</td><td class="n s">${pct((acum / Math.max(1, e.valor)) * 100)}</td></tr>`;
  });
  const metade = Math.ceil(linhas.length / 2);
  const tab = (ls: string[]) => `<table class="mes"><thead><tr><th>Mês</th><th>Parcela</th><th class="n">Valor${e.incc > 0 ? " (corrigido)" : ""}</th><th class="n">Acum.</th></tr></thead><tbody>${ls.join("")}</tbody></table>`;
  return `<div class="duas">${tab(linhas.slice(0, metade))}${tab(linhas.slice(metade))}</div>
    <p class="fin">➜ <b>Financiamento na entrega (${mesBonito(e.entrega)}):</b> ${brl(e.incc > 0 ? r.financiadoCorrigido : r.financiado)} (${pct(r.financiadoPct)})</p>`;
}

export function htmlRelatorioFluxo(e: FluxoEntrada, r: FluxoResultado, cliente?: string | null) {
  const titulo = [e.projeto, e.unidade].filter(Boolean).join(" · ") || "Fluxo de pagamento";
  const card = (rot: string, val: string, sub = "") => `<div class="card"><div class="rot">${rot}</div><div class="val">${val}</div>${sub ? `<div class="sub">${sub}</div>` : ""}</div>`;
  const maiorMes = [...r.porMes].sort((a, b) => b.corrigido - a.corrigido)[0];
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)} — fluxo de pagamento</title>
<style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font: 11.5px/1.45 "Segoe UI", system-ui, sans-serif; color: #0f172a; margin: 0; }
  .topo { background: linear-gradient(120deg, ${AZUL}, #0b5a8f); color: #fff; border-radius: 14px; padding: 18px 20px; display: flex; justify-content: space-between; gap: 16px; }
  .topo h1 { margin: 0; font-size: 22px; letter-spacing: -.3px; } .topo .d { opacity: .85; margin-top: 3px; }
  .topo .valor { text-align: right; } .topo .valor b { display: block; font-size: 24px; color: #fbbf24; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .6px; color: ${AZUL}; margin: 18px 0 8px; border-bottom: 2px solid #fbbf24; padding-bottom: 4px; }
  .cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 12px; }
  .card { border: 1px solid #e2e8f0; border-radius: 10px; padding: 9px 11px; background: #f8fafc; }
  .card .rot { font-size: 9.5px; text-transform: uppercase; letter-spacing: .5px; color: #64748b; font-weight: 700; }
  .card .val { font-size: 16px; font-weight: 800; margin-top: 2px; } .card .sub { font-size: 10px; color: #64748b; }
  .barra { display: flex; height: 22px; border-radius: 999px; overflow: hidden; background: #e2e8f0; }
  .barra span { display: flex; align-items: center; justify-content: center; color: #fff; font-weight: 700; font-size: 10px; }
  .legenda { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 7px; font-size: 10.5px; }
  .legenda i { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 4px; vertical-align: -1px; }
  .graf { border: 1px solid #e2e8f0; border-radius: 12px; padding: 10px 12px 4px; }
  .dois { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .dois .graf h3 { margin: 0 0 2px; font-size: 12px; } .dois .graf p { margin: 0 0 4px; color: #64748b; font-size: 10.5px; }
  .chave { display: flex; gap: 12px; flex-wrap: wrap; font-size: 10.5px; margin: 4px 0 6px; color: #475569; }
  .chave i { display: inline-block; width: 14px; height: 3px; vertical-align: 3px; margin-right: 4px; border-radius: 2px; }
  table { width: 100%; border-collapse: collapse; } th { text-align: left; font-size: 9.5px; text-transform: uppercase; letter-spacing: .4px; color: #64748b; background: #f1f5f9; padding: 5px 7px; }
  td { padding: 4px 7px; border-bottom: 1px solid #eef2f7; } .n { text-align: right; font-variant-numeric: tabular-nums; } .s { color: #64748b; }
  table.ano td:not(:first-child), table.ano th:not(:first-child) { text-align: right; font-variant-numeric: tabular-nums; }
  table.ano tr.tot td { background: #fff7e6; font-weight: 800; border-top: 2px solid #fbbf24; }
  .duas { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; } table.mes td { font-size: 10.5px; padding: 3px 6px; }
  .tag { color: #fff; border-radius: 999px; padding: 1px 7px; font-size: 9.5px; font-weight: 700; white-space: nowrap; }
  .fin { background: #f1f5f9; border-radius: 10px; padding: 8px 12px; margin-top: 8px; }
  table.sp { margin-top: 4px; } table.sp td, table.sp th { padding: 3px 6px; font-size: 10.5px; }
  .his { margin-top: 10px; border: 1px solid #7dd3fc; background: #f0f9ff; border-radius: 10px; padding: 8px 12px; font-size: 10.5px; line-height: 1.5; }
  .his.ruim { border-color: #fca5a5; background: #fef2f2; }
  .destaques { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  .destaques div { border-left: 3px solid #fbbf24; background: #fffbeb; border-radius: 6px; padding: 7px 10px; }
  .nota { color: #64748b; font-size: 9.5px; margin-top: 14px; border-top: 1px solid #e2e8f0; padding-top: 6px; }
  .quebra { break-before: page; } tr, .graf, .card { break-inside: avoid; }
  @media screen { body { max-width: 820px; margin: 24px auto; padding: 0 16px; } }
</style></head><body>
  <div class="topo">
    <div><h1>${esc(titulo)}</h1><div class="d">${cliente ? `Cliente: ${esc(cliente)} · ` : ""}Entrega ${mesBonito(e.entrega)} · ${r.mesesObra} meses de obra · simulação de ${new Date().toLocaleDateString("pt-BR")}</div></div>
    <div class="valor">Valor do imóvel<b>${brl0(e.valor)}</b></div>
  </div>

  <div class="cards">
    ${card("Ato" + (r.sinais.qtd ? " + sinais" : ""), brl0(r.ato.total + r.sinais.total), r.sinais.qtd ? `ato ${brl0(r.ato.total)} + ${r.sinais.qtd}x ${brl0(r.sinais.parcela)}` : pct(e.atoPct))}
    ${card("Mensal na obra", r.mensal.qtd ? brl0(r.mensal.parcela) : "—", r.mensal.qtd ? `${r.mensal.qtd}x · ${mesBonito(r.mensal.primeira!)} a ${mesBonito(r.mensal.ultima!)}` : "")}
    ${card(e.intermPeriodo === "semestral" ? "Semestrais" : "Anuais", r.interm.qtd ? brl0(r.interm.parcela) : "—", r.interm.qtd ? `${r.interm.qtd}x · ${r.interm.meses.map(mesBonito).join(", ")}` : "")}
    ${card("Financiamento", brl0(e.incc > 0 ? r.financiadoCorrigido : r.financiado), `${pct(r.financiadoPct)} na entrega`)}
  </div>

  ${r.his && r.his.investidor ? `<div class="his ${r.his.acimaTeto ? "ruim" : ""}"><b>Ressalva ${r.his.tipo} · compra como investidor</b> — ${esc(r.his.ressalva)}<br>${r.his.acimaTeto ? "✗ Valor acima do teto" : "✓ Valor dentro do teto"} · ${r.his.regrasInvestidor.map(esc).join(" · ")}</div>` : ""}
  ${r.his && !r.his.investidor ? `<div class="his ${r.his.acimaTeto || !(e.sistema === "PRICE" ? r.his.rendaPrice : r.his.rendaSac) ? "ruim" : ""}"><b>Ressalva ${r.his.tipo}</b> — ${esc(r.his.ressalva)}<br>
    ${r.his.acimaTeto ? "✗" : "✓"} Valor ${r.his.acimaTeto ? "acima" : "dentro"} do teto${r.financiado > 0 ? ` · ${r.his.rendaSac ? "✓" : "✗"} SAC pede renda ≈ ${brl0(r.tabelas.SAC.rendaMinima)} · ${r.his.rendaPrice ? "✓" : "✗"} Price pede ≈ ${brl0(r.tabelas.PRICE.rendaMinima)} (máx. da faixa ${brl0(r.his.rendaMax)})` : ""}</div>` : ""}

  <h2>Como o valor é pago</h2>
  ${barraComposicao(e, r)}

  <h2>Quanto sai em cada mês</h2>
  <div class="graf">
    <div class="chave"><span><i style="background:${C.ato}"></i>Ato</span>${r.sinais.qtd ? `<span><i style="background:${C.sinal}"></i>Sinais</span>` : ""}<span><i style="background:${C.mensal}"></i>Mensais</span><span><i style="background:${C.interm}"></i>${e.intermPeriodo === "semestral" ? "Semestrais" : "Anuais"}</span><span><i style="background:${C.chaves}"></i>Chaves</span><span><i style="background:${C.linha}"></i>Curva do acumulado</span></div>
    ${graficoMensal(e, r)}
  </div>
  <div class="destaques" style="margin-top:8px">
    <div><b>Total na obra</b><br>${brl0(r.obraCorrigido)} (${pct(r.obraPct)})</div>
    <div><b>Mês de maior gasto</b><br>${maiorMes ? `${mesBonito(maiorMes.mes)}: ${brl0(maiorMes.corrigido)}` : "—"}</div>
    <div><b>Média por mês na obra</b><br>${brl0(r.obraCorrigido / Math.max(1, r.mesesObra))}</div>
  </div>

  <div class="dois" style="margin-top:12px">
    ${r.financiamento.primeira > 0 ? `<div class="graf"><h3>Financiamento: SAC x Price</h3><p>${brl0(r.financiadoCorrigido)} · ${pct(e.taxaAno)} a.a. · ${e.prazoMeses}x · <span style="color:${C.ato}">━</span> SAC cai todo mês · <span style="color:${C.mensal}">━</span> Price fixa</p>${graficoFinanciamento(e, r)}${tabelaSacPrice(e, r)}${r.tabelas.PRICE.juros > r.tabelas.SAC.juros ? `<p style="margin-top:4px">No SAC paga <b>${brl0(r.tabelas.PRICE.juros - r.tabelas.SAC.juros)}</b> a menos de juros.</p>` : ""}</div>` : ""}
    <div class="graf"><h3>Visão do investidor</h3><p><span style="color:${C.chaves}">━</span> valor estimado (${pct(e.valorizacaoAno)} a.a.) · <span style="color:${C.mensal}">━</span> capital colocado</p>
      <table class="sp inv"><tbody>
        <tr><td>Hoje → na entrega</td><td class="n">${brl0(r.investidor.valorHoje)} → <b>${brl0(r.investidor.valorEntrega)}</b></td></tr>
        <tr><td>Valorização</td><td class="n"><b>+${brl0(r.investidor.valorizacao)}</b> (+${pct(r.investidor.valorizacaoPct)} · ≈ ${pct(r.investidor.valorizacaoMes)} a.m.)</td></tr>
        <tr><td>Capital até as chaves</td><td class="n">${brl0(r.investidor.capital)}</td></tr>
        <tr><td>Recebe revendendo (− saldo do banco)</td><td class="n">${brl0(r.investidor.recebeRevenda)}</td></tr>
        <tr><td>Lucro na revenda</td><td class="n"><b>${brl0(r.investidor.ganho)}</b> (${pct(r.investidor.roiCapital)})</td></tr>
        ${Number.isFinite(r.investidor.tirMes) ? `<tr><td>Rentabilidade (TIR)</td><td class="n"><b>${pct(r.investidor.tirMes)} a.m.</b> · ref. ${pct(r.investidor.ref)} a.m.</td></tr>` : ""}
        ${r.investidor.aluguel > 0 ? `<tr><td>Aluguel x parcela do banco</td><td class="n">${brl0(r.investidor.aluguel)} − ${brl0(r.investidor.parcelaBanco)} = <b>${r.investidor.sobraAluguel >= 0 ? "+" : "−"}${brl0(Math.abs(r.investidor.sobraAluguel))}</b>/mês</td></tr>` : ""}
      </tbody></table>${graficoInvestidor(e, r)}</div>
  </div>

  <h2>Resumo por ano</h2>
  ${resumoPorAno(e, r)}

  <h2 class="quebra">Fluxo de obra mês a mês</h2>
  ${fluxoMesAMes(e, r)}

  <p class="nota">Simulação sem valor de proposta.${e.incc > 0 ? ` Valores corrigidos por INCC estimado de ${pct(e.incc)} a.a. (o índice real varia).` : " Valores de tabela, sem correção."} Parcela do banco, valorização e aluguel são estimativas e dependem da aprovação de crédito e do mercado.</p>
  <script>setTimeout(function(){window.print()},400)</script>
</body></html>`;
}

