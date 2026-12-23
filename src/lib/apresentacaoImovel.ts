// Apresentação de imóvel: lê o anúncio pelo link (função ler-anuncio no servidor), faz as contas
// (custo do mês, investimento, financiamento) e monta o PDF A4 para o cliente.
// Regras do Estevão: o PDF NUNCA mostra o link do anúncio, o portal nem a rua (endereço só na visita).
import { supabase } from "@/integrations/supabase/client";
import { brl0 } from "@/lib/fluxoObra";

export type Anuncio = {
  fonte: string;
  titulo: string;
  tipo: string;
  bairro: string;
  cidade: string;
  uf: string;
  area: number | null;
  quartos: number | null;
  suites: number | null;
  banheiros: number | null;
  vagas: number | null;
  andar: string;
  preco: number | null;
  condominio: number | null;
  iptu: number | null;
  aluguel: number | null;
  descricao: string;
  fotos: { url: string; legenda: string }[];
  comodidades: string[];
  lazer: string[];
  perto: { nome: string; tipo: string }[];
  pertoMetro: boolean;
  mobiliado: boolean | null;
  avisos: string[];
};

export type Opcoes = {
  cliente: string; // "Preparado para…"
  objetivo: "investimento" | "moradia";
  abertura: string; // texto de abertura (editável)
  fotosEscolhidas: string[]; // urls, a 1ª é a capa
  // investimento
  aluguel: number; // aluguel mensal estimado
  aluguelEstimado: boolean; // true = estimativa (não veio do anúncio)
  taxaAdm: number; // % do aluguel (administração)
  refMensal: number; // referência de rentabilidade % a.m. (padrão 1%)
  reforma: number; // deixar pronto / reforma (R$)
  itbiPct: number; // ITBI %
  cartorioPct: number; // escritura + registro %
  // financiamento
  entradaPct: number;
  jurosAno: number; // % a.a.
  prazoMeses: number;
  // corretor
  corretorNome: string;
  corretorFone: string;
  corretorEmpresa: string;
  corretorCreci: string;
};

export const CORRETOR_PADRAO = { corretorNome: "Estevão Venancio", corretorFone: "(11) 96177-8929", corretorEmpresa: "", corretorCreci: "" };

export function opcoesPadrao(a: Anuncio, cliente = "", objetivo: Opcoes["objetivo"] = "investimento"): Opcoes {
  const salvo = lerCorretor();
  const aluguel = a.aluguel || (a.preco ? Math.round((a.preco * 0.0045) / 50) * 50 : 0);
  return {
    cliente,
    objetivo,
    abertura: textoAbertura(a, cliente, objetivo),
    fotosEscolhidas: fotosVariadas(a),
    aluguel,
    aluguelEstimado: !a.aluguel,
    taxaAdm: 10,
    refMensal: 1,
    reforma: 0,
    itbiPct: 3,
    cartorioPct: 1,
    entradaPct: 20,
    jurosAno: 11.5,
    prazoMeses: 420,
    ...CORRETOR_PADRAO,
    ...salvo,
  };
}

/** Escolhe até 9 fotos variadas: a capa (1ª do anúncio) e depois uma de cada cômodo, completando com as demais. */
export function fotosVariadas(a: Anuncio, max = 12) {
  const escolhidas: string[] = [];
  const vistos = new Set<string>();
  for (const f of a.fotos) {
    const k = (f.legenda || "").trim().toLowerCase() || f.url;
    if (vistos.has(k)) continue;
    vistos.add(k);
    escolhidas.push(f.url);
    if (escolhidas.length >= max) return escolhidas;
  }
  for (const f of a.fotos) if (escolhidas.length < max && !escolhidas.includes(f.url)) escolhidas.push(f.url);
  return escolhidas;
}

const CHAVE_CORRETOR = "inmovya.apresentacao.corretor";
export function lerCorretor(): Partial<Opcoes> {
  try {
    const c = JSON.parse(localStorage.getItem(CHAVE_CORRETOR) || "{}");
    if (/midrah/i.test(String(c.corretorEmpresa || ""))) c.corretorEmpresa = ""; // tirado a pedido do Estevão
    return c;
  } catch {
    return {};
  }
}
export function salvarCorretor(o: Opcoes) {
  try {
    localStorage.setItem(CHAVE_CORRETOR, JSON.stringify({ corretorNome: o.corretorNome, corretorFone: o.corretorFone, corretorEmpresa: o.corretorEmpresa, corretorCreci: o.corretorCreci }));
  } catch {
    /* sem armazenamento: tudo bem */
  }
}

const primeiroNome = (n: string) => String(n || "").trim().split(/\s+/)[0] || "";

export function textoAbertura(a: Anuncio, cliente: string, objetivo: Opcoes["objetivo"]) {
  const nome = primeiroNome(cliente);
  const oi = nome ? `${nome}, s` : "S";
  const onde = a.bairro ? ` em ${a.bairro}` : "";
  const metro = a.pertoMetro ? ", perto do metrô" : "";
  return objetivo === "moradia"
    ? `${oi}eparei este ${(a.tipo || "imóvel").toLowerCase()}${onde}${metro} pensando no que você me contou para a sua moradia. Aqui estão as fotos, os custos do mês e como fica a compra com financiamento.`
    : `${oi}eparei este ${(a.tipo || "imóvel").toLowerCase()}${onde}${metro} como opção de investimento. Além das fotos e dos custos, montei a conta do aluguel, da rentabilidade e de como fica a compra financiada.`;
}

export async function lerAnuncio(link: string): Promise<Anuncio> {
  const { data, error } = await supabase.functions.invoke("ler-anuncio", { body: { url: link } });
  if (error) throw new Error("O servidor não respondeu. Tente de novo em alguns segundos.");
  if (!data?.ok) throw new Error(data?.erro || "Não consegui ler o anúncio.");
  return data.dados as Anuncio;
}

// ---------- contas ----------
export type Contas = {
  custoMes: number; // condomínio + IPTU
  investimento: {
    aluguelLiquido: number;
    brutoPct: number; // % a.m.
    liquidoPct: number; // % a.m.
    liquidoSobreTotalPct: number; // % a.m. sobre o total investido (preço + custos + reforma)
    custosCompra: number;
    totalInvestido: number;
    rendaAno: number;
    paybackAnos: number;
    aluguelParaRef: number; // aluguel que daria a referência
  };
  financiamento: {
    entrada: number;
    financiado: number;
    jurosMes: number;
    sac1: number;
    sacUltima: number;
    price: number;
    rendaSac: number;
    rendaPrice: number;
    totalSac: number;
    totalPrice: number;
    aluguelCobrePct: number; // aluguel / parcela Price
    entradaMaisCustos: number;
  };
};

export function calcular(a: Anuncio, o: Opcoes): Contas {
  const preco = a.preco || 0;
  const custoMes = (a.condominio || 0) + (a.iptu || 0);
  const aluguelLiquido = o.aluguel * (1 - (o.taxaAdm || 0) / 100);
  const custosCompra = (preco * ((o.itbiPct || 0) + (o.cartorioPct || 0))) / 100;
  const totalInvestido = preco + custosCompra + (o.reforma || 0);
  const brutoPct = preco ? (o.aluguel / preco) * 100 : 0;
  const liquidoPct = preco ? (aluguelLiquido / preco) * 100 : 0;
  const liquidoSobreTotalPct = totalInvestido ? (aluguelLiquido / totalInvestido) * 100 : 0;
  const rendaAno = aluguelLiquido * 12;
  const paybackAnos = rendaAno ? totalInvestido / rendaAno : 0;

  const entrada = (preco * (o.entradaPct || 0)) / 100;
  const financiado = Math.max(0, preco - entrada);
  const n = Math.max(1, Math.round(o.prazoMeses || 1));
  const i = Math.pow(1 + (o.jurosAno || 0) / 100, 1 / 12) - 1;
  const amort = financiado / n;
  const sac1 = amort + financiado * i;
  const sacUltima = amort + amort * i;
  const price = i ? (financiado * i) / (1 - Math.pow(1 + i, -n)) : financiado / n;
  const totalSac = amort * n + i * amort * ((n * (n + 1)) / 2);
  return {
    custoMes,
    investimento: {
      aluguelLiquido,
      brutoPct,
      liquidoPct,
      liquidoSobreTotalPct,
      custosCompra,
      totalInvestido,
      rendaAno,
      paybackAnos,
      aluguelParaRef: (totalInvestido * (o.refMensal || 0)) / 100 / (1 - (o.taxaAdm || 0) / 100),
    },
    financiamento: {
      entrada,
      financiado,
      jurosMes: i * 100,
      sac1,
      sacUltima,
      price,
      rendaSac: sac1 / 0.3,
      rendaPrice: price / 0.3,
      totalSac,
      totalPrice: price * n,
      aluguelCobrePct: price ? (o.aluguel / price) * 100 : 0,
      entradaMaisCustos: entrada + custosCompra,
    },
  };
}

// ---------- PDF ----------
const AZUL = "#013459";
const AZUL2 = "#0b4a7a";
const AMBAR = "#f5a524";
const esc = (t: unknown) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const p2 = (v: number) => `${(Number.isFinite(v) ? v : 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const anos = (v: number) => (Number.isFinite(v) && v > 0 ? `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} anos` : "—");
const plural = (n: number | null, um: string, varios: string) => (n == null ? "" : `${n} ${n === 1 ? um : varios}`);
const k = (v: number) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} mi` : Math.abs(v) >= 1e3 ? `${Math.round(v / 1e3).toLocaleString("pt-BR")} mil` : `${Math.round(v)}`);
const urlCss = (u: string) => `url(&quot;${esc(String(u).replace(/"/g, "%22"))}&quot;)`;

// ícones simples (traço) para a ficha
const ICONE: Record<string, string> = {
  area: '<path d="M4 4h16v16H4z"/><path d="M4 9h3M4 14h3M9 4v3M14 4v3"/>',
  quarto: '<path d="M3 18v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6"/><path d="M3 18h18M3 21v-3M21 21v-3"/><path d="M7 10V7a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v3"/>',
  suite: '<path d="M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z"/>',
  banho: '<path d="M4 12h16v3a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M6 12V6a2 2 0 0 1 4 0"/><path d="M7 20l-1 2M17 20l1 2"/>',
  vaga: '<path d="M5 16l1.5-5a2 2 0 0 1 2-1.4h7a2 2 0 0 1 2 1.4L19 16"/><path d="M4 16h16v3H4z"/><circle cx="7.5" cy="17.5" r=".6"/><circle cx="16.5" cy="17.5" r=".6"/>',
  andar: '<path d="M5 21V4h9v17M14 9h5v12M8 8h3M8 12h3M8 16h3"/>',
  metro: '<rect x="6" y="3" width="12" height="14" rx="3"/><path d="M6 11h12M9 17l-2 4M15 17l2 4"/><circle cx="9" cy="14" r=".7"/><circle cx="15" cy="14" r=".7"/>',
  pin: '<path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
};
const ic = (n: string, cor = AZUL, t = 22) => `<svg class="ic" width="${t}" height="${t}" viewBox="0 0 24 24" fill="none" stroke="${cor}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONE[n] || ""}</svg>`;

const PERTO_ORDEM = ["Metrô/trem", "Shopping", "Mercado", "Parque", "Hospital", "Escola", "Faculdade", "Academia", ""];
const PERTO_ICONE: Record<string, string> = { "Metrô/trem": "🚇", Shopping: "🛍️", Mercado: "🛒", Parque: "🌳", Hospital: "🏥", Escola: "🎒", Faculdade: "🎓", Academia: "🏋️", Outros: "📍" };

// gráfico: parcela SAC x Price ao longo dos anos (+ aluguel)
function graficoParcelas(c: Contas, o: Opcoes) {
  const W = 680, H = 230, L = 58, R = 20, T = 18, B = 30;
  const n = Math.max(1, Math.round(o.prazoMeses || 1));
  const anosT = Math.ceil(n / 12);
  const i = c.financiamento.jurosMes / 100;
  const amort = c.financiamento.financiado / n;
  const pontosSac: [number, number][] = [];
  for (let m = 1; m <= n; m += Math.max(1, Math.round(n / 60))) pontosSac.push([m, amort + (c.financiamento.financiado - amort * (m - 1)) * i]);
  pontosSac.push([n, c.financiamento.sacUltima]);
  const maxY = Math.max(c.financiamento.sac1, c.financiamento.price, o.aluguel || 0) * 1.12 || 1;
  const x = (m: number) => L + ((W - L - R) * (m - 1)) / Math.max(1, n - 1);
  const y = (v: number) => T + (H - T - B) * (1 - v / maxY);
  const grade = [0, 0.25, 0.5, 0.75, 1].map((f) => `<line x1="${L}" x2="${W - R}" y1="${y(maxY * f)}" y2="${y(maxY * f)}" stroke="#e8edf3"/><text x="${L - 8}" y="${y(maxY * f) + 4}" text-anchor="end" font-size="10.5" fill="#64748b">${k(maxY * f)}</text>`).join("");
  const eixoX = [0, 0.25, 0.5, 0.75, 1].map((f) => { const m = 1 + Math.round((n - 1) * f); return `<text x="${x(m)}" y="${H - 10}" text-anchor="middle" font-size="10.5" fill="#64748b">ano ${Math.max(1, Math.ceil(m / 12))}</text>`; }).join("");
  const sac = pontosSac.map(([m, v], j) => `${j ? "L" : "M"}${x(m).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const areaSac = `${sac} L${x(n)},${y(0)} L${x(1)},${y(0)} Z`;
  const aluguel = o.aluguel ? `<line x1="${L}" x2="${W - R}" y1="${y(o.aluguel)}" y2="${y(o.aluguel)}" stroke="#10b981" stroke-width="2" stroke-dasharray="6 5"/><text x="${W - R}" y="${y(o.aluguel) - 6}" text-anchor="end" font-size="11" font-weight="700" fill="#059669">aluguel ${brl0(o.aluguel)}</text>` : "";
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Parcelas ao longo de ${anosT} anos">
    <defs><linearGradient id="gs" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${AZUL}" stop-opacity=".28"/><stop offset="1" stop-color="${AZUL}" stop-opacity="0"/></linearGradient></defs>
    ${grade}${eixoX}
    <path d="${areaSac}" fill="url(#gs)"/>
    <path d="${sac}" fill="none" stroke="${AZUL}" stroke-width="2.6"/>
    <line x1="${L}" x2="${W - R}" y1="${y(c.financiamento.price)}" y2="${y(c.financiamento.price)}" stroke="${AMBAR}" stroke-width="2.6"/>
    ${aluguel}
    <g font-size="11" font-weight="700"><rect x="${L + 6}" y="${T}" width="10" height="10" rx="2" fill="${AZUL}"/><text x="${L + 21}" y="${T + 9}" fill="#0f172a">SAC (cai todo mês)</text>
    <rect x="${L + 150}" y="${T}" width="10" height="10" rx="2" fill="${AMBAR}"/><text x="${L + 165}" y="${T + 9}" fill="#0f172a">Price (fixa)</text></g>
  </svg>`;
}

// anel: rentabilidade líquida x referência
function anel(valor: number, ref: number) {
  const r = 52, C = 2 * Math.PI * r;
  const f = Math.max(0, Math.min(1, ref ? valor / ref : 0));
  return `<svg viewBox="0 0 140 140" width="150" height="150" role="img" aria-label="Rentabilidade em relação à referência">
    <circle cx="70" cy="70" r="${r}" fill="none" stroke="#e8edf3" stroke-width="14"/>
    <circle cx="70" cy="70" r="${r}" fill="none" stroke="${AMBAR}" stroke-width="14" stroke-linecap="round" stroke-dasharray="${(C * f).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 70 70)"/>
    <text x="70" y="68" text-anchor="middle" font-size="22" font-weight="800" fill="${AZUL}">${p2(valor)}</text>
    <text x="70" y="88" text-anchor="middle" font-size="10.5" fill="#64748b">ao mês, líquido</text>
  </svg>`;
}

// barra empilhada: composição do investimento
function composicao(a: Anuncio, c: Contas, o: Opcoes) {
  const partes = [
    { r: "Imóvel", v: a.preco || 0, cor: AZUL },
    { r: "ITBI + cartório", v: c.investimento.custosCompra, cor: "#60a5fa" },
    { r: "Deixar pronto", v: o.reforma || 0, cor: AMBAR },
  ].filter((p) => p.v > 0);
  const tot = partes.reduce((s, p) => s + p.v, 0) || 1;
  return `<div class="pilha">${partes.map((p) => `<span style="width:${((100 * p.v) / tot).toFixed(2)}%;background:${p.cor}"></span>`).join("")}</div>
    <div class="legenda">${partes.map((p) => `<span><i style="background:${p.cor}"></i>${esc(p.r)} <b>${brl0(p.v)}</b></span>`).join("")}</div>`;
}

export function htmlApresentacao(a: Anuncio, o: Opcoes) {
  const c = calcular(a, o);
  const fotos = o.fotosEscolhidas.filter(Boolean);
  const capa = fotos[0] || "";
  // fotos de abertura das seções (se houver fotos suficientes) e o resto vai para a galeria
  const resto = fotos.slice(1);
  const heroImovel = resto.length >= 4 ? resto.shift()! : "";
  const heroFinal = resto.length >= 4 ? resto.pop()! : capa;
  const legenda = (u: string) => a.fotos.find((f) => f.url === u)?.legenda || "";
  const local = [a.bairro, a.cidade && a.uf ? `${a.cidade} – ${a.uf}` : a.cidade].filter(Boolean).join(" · ");
  const titulo = a.titulo || [a.tipo, a.bairro].filter(Boolean).join(" em ") || "Imóvel selecionado";
  const hoje = new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });
  const inv = c.investimento, fin = c.financiamento;
  const grupos = PERTO_ORDEM.map((t) => ({ t: t || "Outros", itens: a.perto.filter((p) => (p.tipo || "") === t) })).filter((g) => g.itens.length);
  const assinatura = [o.corretorNome, o.corretorEmpresa, o.corretorCreci ? `CRECI ${o.corretorCreci}` : ""].filter(Boolean).join(" · ");
  let pag = 0;
  // faixa de foto que ocupa o espaço que sobra no fim da página (vai girando pelas fotos escolhidas)
  const paraFaixa = fotos.slice(1).length ? fotos.slice(1) : fotos;
  let nFaixa = 0;
  const faixa = () => (paraFaixa.length ? `<div class="banda" style="background-image:${urlCss(paraFaixa[(nFaixa++ * 3 + 1) % paraFaixa.length])}"></div>` : "");
  const pagina = (conteudo: string, classe = "", cabecalho = true, comFaixa = false) => {
    pag++;
    return `<section class="pagina ${classe}">${cabecalho ? `<header class="topo"><span>${esc(titulo)}</span><span>${String(pag).padStart(2, "0")}</span></header>` : ""}${conteudo}${comFaixa ? faixa() : ""}<footer class="rodape"><span>${esc(assinatura)}</span><span>${esc(o.corretorFone)}</span></footer></section>`;
  };
  const fig = (u: string, cls = "") => `<figure class="${cls}" style="background-image:${urlCss(u)}">${legenda(u) ? `<figcaption>${esc(legenda(u))}</figcaption>` : ""}</figure>`;

  // ---- capa
  const destaques = [
    a.area ? [ic("area", "#fff"), `${a.area}`, "m²"] : null,
    a.quartos != null ? [ic("quarto", "#fff"), `${a.quartos}`, a.quartos === 1 ? "quarto" : "quartos"] : null,
    a.suites ? [ic("suite", "#fff"), `${a.suites}`, a.suites === 1 ? "suíte" : "suítes"] : null,
    a.vagas != null ? [ic("vaga", "#fff"), `${a.vagas}`, a.vagas === 1 ? "vaga" : "vagas"] : null,
  ].filter(Boolean) as string[][];
  const capaHtml = pagina(
    `<div class="capa-bg" style="background-image:${urlCss(capa)}"></div><div class="capa-veu"></div>
     <div class="capa-top">${o.cliente ? `<span class="para">Preparado para ${esc(o.cliente)}</span>` : "<span></span>"}<span class="data">${esc(hoje)}</span></div>
     <div class="capa-txt">
       <div class="kicker">${ic("pin", AMBAR, 18)} ${esc(local)}</div>
       <h1>${esc(titulo)}</h1>
       ${a.preco ? `<div class="preco"><small>Valor de venda</small>${brl0(a.preco)}</div>` : ""}
       <div class="faixa">${destaques.map(([i, n, r]) => `<div>${i}<b>${esc(n)}</b><span>${esc(r)}</span></div>`).join("")}</div>
     </div>`,
    "capa",
    false,
  );

  // ---- carta de abertura
  const cartaHtml = pagina(
    `<div class="carta">
       <div class="carta-foto" style="background-image:${urlCss(heroImovel || capa)}"></div>
       <div class="carta-txt">
         <div class="selo-t">Uma seleção para você</div>
         <h2 class="grande">${o.cliente ? `Olá, ${esc(primeiroNome(o.cliente))}.` : "Olá!"}</h2>
         <p class="lead">${esc(o.abertura)}</p>
         <div class="resumo">
           ${a.preco ? `<div><span>Valor</span><b>${brl0(a.preco)}</b></div>` : ""}
           ${c.custoMes ? `<div><span>Custo fixo/mês</span><b>${brl0(c.custoMes)}</b></div>` : ""}
           ${o.objetivo === "investimento" && o.aluguel ? `<div><span>Aluguel ${o.aluguelEstimado ? "estimado" : "de mercado"}</span><b>${brl0(o.aluguel)}</b></div>` : ""}
           ${a.preco && a.area ? `<div><span>Preço por m²</span><b>${brl0(a.preco / a.area)}</b></div>` : ""}
         </div>
         <div class="corretor"><div class="avatar">${esc((o.corretorNome || "?").trim().charAt(0))}</div><div><b>${esc(o.corretorNome)}</b>${o.corretorEmpresa ? `<br><span>${esc(o.corretorEmpresa)}</span>` : ""}<br><span>${esc(o.corretorFone)}</span></div></div>
       </div>
     </div>`,
  );

  // ---- galeria: páginas em mosaico (1 grande + 2 / 2x2 / 1 grande + 3), quantas forem precisas
  const modelos = [3, 4, 4];
  const paginasGaleria: string[] = [];
  let g = 0, mod = 0;
  while (g < resto.length) {
    const qt = Math.min(modelos[mod % modelos.length], resto.length - g);
    const grupo = resto.slice(g, g + qt);
    const cls = grupo.length === 1 ? "m1" : grupo.length === 2 ? "m2" : grupo.length === 3 ? "m3" : mod % 2 ? "m4b" : "m4";
    paginasGaleria.push(pagina(`${g === 0 ? `<h2 class="secao"><em>Galeria</em>Cada detalhe</h2>` : ""}<div class="mosaico ${cls}${g === 0 ? "" : " cheio"}">${grupo.map((u, j) => fig(u, `f${j}`)).join("")}</div>`));
    g += qt;
    mod++;
  }

  // ---- o imóvel
  const ficha = [
    ["area", "Área útil", a.area ? `${a.area} m²` : ""],
    ["quarto", "Quartos", a.quartos != null ? String(a.quartos) : ""],
    ["suite", "Suítes", a.suites ? String(a.suites) : ""],
    ["banho", "Banheiros", a.banheiros != null ? String(a.banheiros) : ""],
    ["vaga", "Vagas", a.vagas != null ? String(a.vagas) : ""],
    ["andar", "Andar", a.andar ? a.andar.replace(/^entre o /, "") : ""],
  ].filter(([, , v]) => v);
  const lista = (itens: string[]) => (itens.length ? `<ul class="checks">${itens.map((t) => `<li>${ic("check", AMBAR, 15)}<span>${esc(t)}</span></li>`).join("")}</ul>` : `<p class="cinza">—</p>`);
  const imovelHtml = pagina(
    `<h2 class="secao"><em>O imóvel</em>${esc(a.tipo || "Imóvel")}${a.bairro ? ` em ${esc(a.bairro)}` : ""}</h2>
     <div class="ficha">${ficha.map(([i, r, v]) => `<div>${ic(i, AZUL, 26)}<b>${esc(v)}</b><span>${esc(r)}</span></div>`).join("")}</div>
     ${a.descricao ? `<blockquote>${esc(a.descricao)}</blockquote>` : ""}
     <div class="duas">
       <div class="bloco"><h3>No apartamento</h3>${lista(a.comodidades.slice(0, 12))}</div>
       <div class="bloco"><h3>No condomínio</h3>${lista(a.lazer.slice(0, 12))}</div>
     </div>`,
    "",
    true,
    true,
  );

  // ---- valores + região
  const regiaoHtml = pagina(
    `<h2 class="secao"><em>Valores</em>Quanto custa</h2>
     <div class="numeros">
       <div class="n-grande"><span>Valor de venda</span><b>${a.preco ? brl0(a.preco) : "—"}</b>${a.preco && a.area ? `<small>${brl0(a.preco / a.area)} por m²</small>` : ""}</div>
       <div><span>Condomínio</span><b>${a.condominio ? brl0(a.condominio) : "—"}</b><small>por mês</small></div>
       <div><span>IPTU</span><b>${a.iptu ? brl0(a.iptu) : "—"}</b><small>por mês</small></div>
       <div class="n-escuro"><span>Custo fixo</span><b>${brl0(c.custoMes)}</b><small>por mês</small></div>
     </div>
     <h2 class="secao mt"><em>Localização</em>${a.bairro ? esc(a.bairro) : "A região"}</h2>
     ${a.pertoMetro ? `<div class="pilula">${ic("metro", "#0e7490", 18)} Perto do metrô</div>` : ""}
     ${grupos.length ? `<div class="perto">${grupos.map((gr) => `<div class="card-perto"><div class="cp-t"><span class="emoji">${PERTO_ICONE[gr.t] || "📍"}</span>${esc(gr.t)}</div>${gr.itens.slice(0, 4).map((p) => `<div class="cp-i">${esc(p.nome)}</div>`).join("")}</div>`).join("")}</div>` : `<p class="cinza">O anúncio não trouxe os lugares próximos.</p>`}
     <p class="nota">${ic("pin", "#94a3b8", 14)} O endereço completo é passado no agendamento da visita.</p>`,
    "",
    true,
    true,
  );

  // ---- investimento
  const invHtml = pagina(
    `<h2 class="secao"><em>${o.objetivo === "moradia" ? "Se um dia quiser alugar" : "Investimento"}</em>O que o imóvel rende</h2>
     <div class="inv-topo">
       <div class="anel">${anel(inv.liquidoPct, o.refMensal)}<div class="anel-ref">Sua referência: <b>${p2(o.refMensal)}</b> a.m.</div></div>
       <div class="kpis">
         <div><span>Aluguel ${o.aluguelEstimado ? "estimado" : "de mercado"}</span><b>${brl0(o.aluguel)}</b><small>por mês</small></div>
         <div><span>Aluguel líquido</span><b>${brl0(inv.aluguelLiquido)}</b><small>após ${o.taxaAdm}% de administração</small></div>
         <div><span>Renda no ano</span><b>${brl0(inv.rendaAno)}</b><small>líquida</small></div>
         <div><span>Retorno do valor</span><b>${anos(inv.paybackAnos)}</b><small>só com o aluguel</small></div>
       </div>
     </div>
     <div class="tres">
       <div><span>Bruta</span><b>${p2(inv.brutoPct)}</b><small>aluguel ÷ preço</small></div>
       <div><span>Líquida</span><b>${p2(inv.liquidoPct)}</b><small>sem a administração</small></div>
       <div><span>Sobre tudo o que investe</span><b>${p2(inv.liquidoSobreTotalPct)}</b><small>com ITBI, cartório${o.reforma ? " e deixar pronto" : ""}</small></div>
     </div>
     <h3>Para onde vai o dinheiro · total ${brl0(inv.totalInvestido)}</h3>
     ${composicao(a, c, o)}
     <div class="faixa-info">Para render <b>${p2(o.refMensal)} ao mês</b> líquido, o aluguel precisaria ser de <b>${brl0(inv.aluguelParaRef)}</b>.</div>
     <p class="nota">Valores de referência${o.aluguelEstimado ? "; o aluguel é uma estimativa para a região e o padrão do imóvel" : ""}. Com o imóvel alugado, condomínio e IPTU costumam ficar com o inquilino. Rentabilidade estimada não garante resultado futuro.</p>`,
    "",
    true,
    true,
  );

  // ---- financiamento
  const finHtml = pagina(
    `<h2 class="secao"><em>Financiamento</em>Como fica a compra</h2>
     <div class="fin-cards">
       <div class="fc-claro"><span>Entrada · ${o.entradaPct}%</span><b>${brl0(fin.entrada)}</b><small>+ ${brl0(inv.custosCompra)} de ITBI e cartório</small></div>
       <div class="fc-escuro"><span>Financiado</span><b>${brl0(fin.financiado)}</b><small>${o.prazoMeses} meses · ${String(o.jurosAno).replace(".", ",")}% ao ano</small></div>
     </div>
     <div class="grafico">${graficoParcelas(c, o)}</div>
     <table class="comp">
       <tr><th></th><th><i style="background:${AZUL}"></i>SAC</th><th><i style="background:${AMBAR}"></i>Price</th></tr>
       <tr><td>1ª parcela</td><td>${brl0(fin.sac1)}</td><td>${brl0(fin.price)}</td></tr>
       <tr><td>Última parcela</td><td>${brl0(fin.sacUltima)}</td><td>${brl0(fin.price)}</td></tr>
       <tr><td>Renda mínima (parcela até 30%)</td><td>${brl0(fin.rendaSac)}</td><td>${brl0(fin.rendaPrice)}</td></tr>
       <tr><td>Total pago ao banco</td><td>${brl0(fin.totalSac)}</td><td>${brl0(fin.totalPrice)}</td></tr>
     </table>
     ${o.aluguel ? `<div class="faixa-info verde">O aluguel ${o.aluguelEstimado ? "estimado " : ""}de <b>${brl0(o.aluguel)}</b> cobre <b>${Math.round(fin.aluguelCobrePct)}%</b> da parcela fixa.</div>` : ""}
     <p class="nota">Simulação sem seguros e tarifas do banco (MIP, DFI e administração). As condições finais dependem da aprovação de crédito.</p>`,
    "",
    true,
    true,
  );

  // ---- fechamento
  const fimHtml = pagina(
    `<div class="fim-bg" style="background-image:${urlCss(heroFinal)}"></div><div class="fim-veu"></div>
     <div class="fim-txt">
       <div class="kicker">Próximo passo</div>
       <h2>Vamos conhecer pessoalmente?</h2>
       <p>Me diga dois horários que funcionam para você nesta semana e eu já reservo a visita${o.cliente ? `, ${esc(primeiroNome(o.cliente))}` : ""}.</p>
       <div class="contato"><div class="avatar grande">${esc((o.corretorNome || "?").trim().charAt(0))}</div><div><b>${esc(o.corretorNome)}</b>${o.corretorEmpresa ? `<span>${esc(o.corretorEmpresa)}</span>` : ""}${o.corretorCreci ? `<span>CRECI ${esc(o.corretorCreci)}</span>` : ""}<strong>${esc(o.corretorFone)}</strong></div></div>
     </div>`,
    "fim",
    false,
  );

  const miolo = o.objetivo === "investimento" ? invHtml + finHtml : finHtml + invHtml;

  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}${o.cliente ? ` – ${esc(o.cliente)}` : ""}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@600;700;800&family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<style>
@page{size:A4;margin:0}
*{box-sizing:border-box}
body{margin:0;font-family:Inter,"Segoe UI",Roboto,Arial,sans-serif;color:#0f172a;background:#cbd5e1;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.pagina{width:210mm;height:297mm;margin:10mm auto;background:#fff;position:relative;padding:20mm 15mm 18mm;overflow:hidden;page-break-after:always;break-after:page;box-shadow:0 10px 30px rgba(0,0,0,.15);display:flex;flex-direction:column}
.pagina>*{flex:none}
.pagina>.banda{flex:1 1 0;min-height:0;max-height:95mm;margin-top:7mm;border-radius:3mm;background:#e2e8f0 center/cover no-repeat}
@media print{body{background:#fff}.pagina{margin:0;box-shadow:none}}
.serif,h1,h2.grande,.secao,.fim h2{font-family:"Playfair Display",Georgia,serif}
.topo{position:absolute;top:8mm;left:15mm;right:15mm;display:flex;justify-content:space-between;font-size:9.5px;letter-spacing:.14em;text-transform:uppercase;color:#94a3b8}
.topo span:last-child{color:${AMBAR};font-weight:800}
.rodape{position:absolute;left:15mm;right:15mm;bottom:7mm;display:flex;justify-content:space-between;font-size:9.5px;color:#94a3b8;border-top:1px solid #eef2f6;padding-top:2.5mm}
.ic{display:inline-block;vertical-align:middle;flex:none}
.cinza{color:#64748b}
.secao{font-size:30px;font-weight:700;color:${AZUL};margin:0 0 7mm;line-height:1.1}
.secao em{display:block;font-family:Inter,sans-serif;font-style:normal;font-size:10.5px;letter-spacing:.2em;text-transform:uppercase;color:${AMBAR};font-weight:800;margin-bottom:5px}
.secao.mt{margin-top:9mm}
h3{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#64748b;margin:7mm 0 3mm;font-weight:700}
.nota{font-size:10.5px;color:#64748b;line-height:1.55;margin-top:5mm;display:flex;gap:6px;align-items:flex-start}

/* capa */
.capa{padding:0;color:#fff}
.capa-bg,.fim-bg{position:absolute;inset:0;background:#1e293b center/cover no-repeat}
.capa-veu{position:absolute;inset:0;background:linear-gradient(180deg,rgba(1,24,44,.55) 0%,rgba(1,24,44,0) 22%,rgba(1,24,44,0) 42%,rgba(1,30,54,.94) 78%,${AZUL} 100%)}
.capa-top{position:absolute;top:12mm;left:15mm;right:15mm;display:flex;justify-content:space-between;align-items:center;font-size:12px}
.para{background:${AMBAR};color:#1e293b;font-weight:700;padding:6px 14px;border-radius:999px;font-size:12px}
.data{opacity:.85}
.capa-txt{position:absolute;left:15mm;right:15mm;bottom:22mm}
.kicker{font-size:12px;letter-spacing:.16em;text-transform:uppercase;font-weight:700;color:${AMBAR};display:flex;align-items:center;gap:6px}
.capa h1{font-size:44px;font-weight:800;line-height:1.05;margin:4mm 0 5mm;text-shadow:0 2px 18px rgba(0,0,0,.25)}
.preco{font-size:34px;font-weight:800;letter-spacing:-.01em}
.preco small{display:block;font-size:11px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;opacity:.75}
.faixa{display:flex;gap:0;margin-top:8mm;border-top:1px solid rgba(255,255,255,.25);padding-top:6mm}
.faixa div{flex:1;display:flex;align-items:center;gap:8px;border-right:1px solid rgba(255,255,255,.2);padding-right:8px}
.faixa div:last-child{border-right:0}
.faixa b{font-size:22px}.faixa span{font-size:11.5px;opacity:.8}
.capa .rodape{color:rgba(255,255,255,.6);border-top-color:rgba(255,255,255,.15)}

/* carta */
.carta{display:grid;grid-template-columns:72mm 1fr;gap:9mm;flex:1 1 auto!important}
.carta-foto{border-radius:4mm;background:#e2e8f0 center/cover no-repeat;height:235mm}
.selo-t{font-size:10.5px;letter-spacing:.2em;text-transform:uppercase;color:${AMBAR};font-weight:800;margin-top:6mm}
.grande{font-size:38px;color:${AZUL};margin:3mm 0 5mm}
.lead{font-size:15px;line-height:1.7;color:#334155;margin:0}
.resumo{display:grid;grid-template-columns:1fr 1fr;gap:3mm;margin:9mm 0}
.resumo div{background:#f6f8fb;border-radius:3mm;padding:4mm}
.resumo span{display:block;font-size:10.5px;color:#64748b;text-transform:uppercase;letter-spacing:.08em}
.resumo b{font-size:19px;color:${AZUL}}
.corretor{display:flex;gap:4mm;align-items:center;font-size:13px;line-height:1.5;border-top:1px solid #eef2f6;padding-top:6mm}
.corretor span{color:#64748b}
.avatar{width:13mm;height:13mm;border-radius:50%;background:${AZUL};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:20px;font-family:"Playfair Display",serif;flex:none}
.avatar.grande{width:18mm;height:18mm;font-size:28px;background:${AMBAR};color:#1e293b}

/* galeria */
.mosaico{display:grid;gap:3.5mm;height:225mm}
.mosaico.cheio{height:250mm}
.mosaico figure{margin:0;border-radius:3mm;background:#e2e8f0 center/cover no-repeat;position:relative;overflow:hidden}
.mosaico figcaption{position:absolute;left:4mm;bottom:4mm;background:rgba(255,255,255,.92);color:#0f172a;font-size:10.5px;font-weight:700;padding:3px 10px;border-radius:999px;letter-spacing:.02em}
.m1{grid-template:1fr/1fr}
.m2{grid-template:1fr 1fr/1fr}
.m3{grid-template:1.35fr 1fr/1fr 1fr}.m3 .f0{grid-column:1/3}
.m4{grid-template:1.2fr 1fr 1fr/1fr 1fr}.m4 .f0{grid-column:1/3}.m4 .f3{grid-column:1/3}
.m4b{grid-template:1fr 1fr 1fr/1.3fr 1fr}.m4b .f0{grid-row:1/4}

/* imóvel */
.ficha{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm;margin-bottom:7mm}
.ficha div{border:1px solid #e6ebf1;border-radius:3mm;padding:4mm;display:grid;grid-template-columns:auto 1fr;grid-template-rows:auto auto;column-gap:3mm;align-items:center}
.ficha .ic{grid-row:1/3}
.ficha b{font-size:17px;color:${AZUL};line-height:1.1}.ficha span{font-size:10.5px;color:#64748b;text-transform:uppercase;letter-spacing:.08em}
blockquote{margin:0 0 7mm;padding:5mm 6mm;border-left:4px solid ${AMBAR};background:#fffaf0;font-size:14px;line-height:1.6;color:#334155;border-radius:0 3mm 3mm 0;font-style:italic}
.duas{display:grid;grid-template-columns:1fr 1fr;gap:6mm}
.bloco{background:#f6f8fb;border-radius:3mm;padding:2mm 5mm 5mm}
.checks{list-style:none;margin:0;padding:0;font-size:12.5px;line-height:1.3}
.checks li{display:flex;gap:6px;align-items:center;padding:1.6mm 0;border-bottom:1px dashed #e2e8f0}
.checks li:last-child{border-bottom:0}

/* valores + região */
.numeros{display:grid;grid-template-columns:1.4fr 1fr 1fr 1fr;gap:3mm}
.numeros div{border:1px solid #e6ebf1;border-radius:3mm;padding:4mm}
.numeros span{display:block;font-size:10px;color:#64748b;text-transform:uppercase;letter-spacing:.08em}
.numeros b{display:block;font-size:17px;color:${AZUL};margin:1mm 0}
.numeros small{font-size:10px;color:#94a3b8}
.n-grande{background:${AZUL};border-color:${AZUL}!important}.n-grande span,.n-grande small{color:rgba(255,255,255,.7)!important}.n-grande b{color:#fff!important;font-size:21px!important}
.n-escuro{background:#fff7e6;border-color:#fde3b0!important}.n-escuro b{color:#b45309!important}
.pilula{align-self:flex-start;display:inline-flex;align-items:center;gap:6px;background:#ecfeff;color:#0e7490;border:1px solid #a5f3fc;border-radius:999px;padding:5px 12px;font-size:12px;font-weight:700;margin-bottom:4mm}
.perto{display:grid;grid-template-columns:1fr 1fr;gap:3mm}
.card-perto{border:1px solid #e6ebf1;border-radius:3mm;padding:4mm}
.cp-t{font-size:11px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${AZUL};margin-bottom:2mm;display:flex;align-items:center;gap:6px}
.emoji{font-size:16px}
.cp-i{font-size:12.5px;color:#334155;padding:1mm 0}

/* investimento */
.inv-topo{display:grid;grid-template-columns:58mm 1fr;gap:6mm;align-items:center;background:linear-gradient(135deg,#f6f8fb,#fff);border:1px solid #e6ebf1;border-radius:4mm;padding:5mm}
.anel{text-align:center}.anel-ref{font-size:11px;color:#64748b;margin-top:1mm}
.kpis{display:grid;grid-template-columns:1fr 1fr;gap:3mm}
.kpis div{background:#fff;border-radius:3mm;padding:3.5mm;border-left:3px solid ${AMBAR};box-shadow:0 1px 0 #eef2f6}
.kpis span,.tres span,.fin-cards span{display:block;font-size:10px;color:#64748b;text-transform:uppercase;letter-spacing:.08em}
.kpis b{display:block;font-size:18px;color:${AZUL};margin:1mm 0}
.kpis small,.tres small,.fin-cards small{font-size:10px;color:#94a3b8}
.tres{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm;margin-top:5mm}
.tres div{border:1px solid #e6ebf1;border-radius:3mm;padding:4mm;text-align:center}
.tres b{display:block;font-size:20px;color:${AZUL};margin:1mm 0}
.pilha{display:flex;height:9mm;border-radius:99px;overflow:hidden;background:#e2e8f0}
.pilha span{display:block;height:100%}
.legenda{display:flex;flex-wrap:wrap;gap:3mm 7mm;margin-top:3mm;font-size:11.5px;color:#334155}
.legenda i,.comp i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px;vertical-align:middle}
.faixa-info{margin-top:6mm;background:${AZUL};color:#fff;border-radius:3mm;padding:4.5mm 6mm;font-size:13.5px}
.faixa-info b{color:${AMBAR}}
.faixa-info.verde{background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0}.faixa-info.verde b{color:#047857}

/* financiamento */
.fin-cards{display:grid;grid-template-columns:1fr 1fr;gap:3mm}
.fin-cards div{border-radius:3mm;padding:5mm}
.fin-cards b{display:block;font-size:24px;margin:1mm 0}
.fc-claro{background:#fff7e6;border:1px solid #fde3b0}.fc-claro b{color:#b45309}
.fc-escuro{background:${AZUL};color:#fff}.fc-escuro span,.fc-escuro small{color:rgba(255,255,255,.7)!important}
.grafico{margin:6mm 0 2mm;border:1px solid #e6ebf1;border-radius:3mm;padding:3mm 3mm 0}
.comp{width:100%;border-collapse:collapse;font-size:12.5px;margin-top:3mm}
.comp th{font-size:10.5px;text-transform:uppercase;letter-spacing:.08em;color:#64748b;text-align:right;padding:2.5mm 3mm}
.comp td{padding:2.6mm 3mm;border-top:1px solid #eef2f6;text-align:right;font-weight:600}
.comp td:first-child,.comp th:first-child{text-align:left;font-weight:500;color:#334155}

/* fechamento */
.fim{padding:0;color:#fff}
.fim-veu{position:absolute;inset:0;background:linear-gradient(180deg,rgba(1,30,54,.25),rgba(1,30,54,.92) 62%,${AZUL})}
.fim-txt{position:absolute;left:15mm;right:15mm;bottom:26mm}
.fim h2{font-size:40px;margin:4mm 0;line-height:1.1}
.fim p{font-size:15px;line-height:1.6;max-width:150mm;opacity:.92}
.contato{display:flex;gap:5mm;align-items:center;margin-top:9mm;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.2);border-radius:4mm;padding:5mm}
.contato b{font-size:16px;display:block}.contato span{display:block;font-size:12px;opacity:.8}
.contato strong{display:block;font-size:26px;color:${AMBAR};margin-top:1mm}
.fim .rodape{color:rgba(255,255,255,.55);border-top-color:rgba(255,255,255,.15)}
</style></head><body>
${capaHtml}${cartaHtml}${paginasGaleria.join("")}${imovelHtml}${regiaoHtml}${miolo}${fimHtml}
<script>
(function(){
  var urls=[].slice.call(document.querySelectorAll('[style*="background-image"]')).map(function(e){var m=/url\\(["']?([^"')]+)["']?\\)/.exec(e.style.backgroundImage);return m&&m[1]}).filter(Boolean);
  var faltam=urls.length,feito=false;
  function pronto(){if(feito)return;feito=true;(document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve()).then(function(){setTimeout(function(){window.print()},400)})}
  if(!faltam)pronto();
  urls.forEach(function(u){var i=new Image();i.onload=i.onerror=function(){if(--faltam<=0)pronto()};i.src=u});
  setTimeout(pronto,15000);
})();
</script></body></html>`;
}

export function abrirPdf(a: Anuncio, o: Opcoes) {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open();
  w.document.write(htmlApresentacao(a, o));
  w.document.close();
  return true;
}
