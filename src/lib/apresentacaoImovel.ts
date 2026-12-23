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

export const CORRETOR_PADRAO = { corretorNome: "Estevão Venancio", corretorFone: "(11) 96177-8929", corretorEmpresa: "Midrah Investimentos", corretorCreci: "" };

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
export function fotosVariadas(a: Anuncio, max = 9) {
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
    return JSON.parse(localStorage.getItem(CHAVE_CORRETOR) || "{}");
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
const AMBAR = "#f59e0b";
const esc = (t: unknown) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const p2 = (v: number) => `${(Number.isFinite(v) ? v : 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const anos = (v: number) => (Number.isFinite(v) && v > 0 ? `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} anos` : "—");
const plural = (n: number | null, um: string, varios: string) => (n == null ? "" : `${n} ${n === 1 ? um : varios}`);

function chips(a: Anuncio) {
  const itens = [
    a.area ? `${a.area} m²` : "",
    a.quartos != null ? `${plural(a.quartos, "quarto", "quartos")}${a.suites ? ` (${plural(a.suites, "suíte", "suítes")})` : ""}` : "",
    a.banheiros != null ? plural(a.banheiros, "banheiro", "banheiros") : "",
    a.vagas != null ? plural(a.vagas, "vaga", "vagas") : "",
  ].filter(Boolean);
  return itens.map((t) => `<span class="chip">${esc(t)}</span>`).join("");
}

function barrasRentabilidade(c: Contas, o: Opcoes) {
  const linhas = [
    { r: "Bruta (aluguel ÷ preço)", v: c.investimento.brutoPct, cor: "#0ea5e9" },
    { r: `Líquida (−${o.taxaAdm}% administração)`, v: c.investimento.liquidoPct, cor: AZUL },
    { r: "Líquida sobre tudo o que você investe", v: c.investimento.liquidoSobreTotalPct, cor: "#10b981" },
    { r: "Sua referência", v: o.refMensal, cor: AMBAR },
  ];
  const max = Math.max(...linhas.map((l) => l.v), 0.1) * 1.15;
  const W = 640, L = 250, H = linhas.length * 34 + 10;
  const barras = linhas
    .map((l, i) => {
      const y = 8 + i * 34;
      const w = Math.max(2, ((W - L - 70) * l.v) / max);
      return `<text x="${L - 10}" y="${y + 17}" text-anchor="end" font-size="12" fill="#334155">${esc(l.r)}</text>
        <rect x="${L}" y="${y + 4}" width="${w}" height="20" rx="4" fill="${l.cor}"/>
        <text x="${L + w + 8}" y="${y + 19}" font-size="12.5" font-weight="700" fill="#0f172a">${p2(l.v)} a.m.</text>`;
    })
    .join("");
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Rentabilidade ao mês">${barras}</svg>`;
}

const PERTO_ORDEM = ["Metrô/trem", "Shopping", "Mercado", "Parque", "Hospital", "Escola", "Faculdade", "Academia", ""];

export function htmlApresentacao(a: Anuncio, o: Opcoes) {
  const c = calcular(a, o);
  const fotos = o.fotosEscolhidas.filter(Boolean);
  const capa = fotos[0] || "";
  const galeria = fotos.slice(1, 9);
  const legenda = (u: string) => a.fotos.find((f) => f.url === u)?.legenda || "";
  const local = [a.bairro, a.cidade && a.uf ? `${a.cidade} – ${a.uf}` : a.cidade].filter(Boolean).join(" · ");
  const titulo = a.titulo || [a.tipo, a.bairro].filter(Boolean).join(" em ") || "Imóvel selecionado";
  const hoje = new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });
  const inv = c.investimento, fin = c.financiamento;
  const grupos = PERTO_ORDEM.map((t) => ({ t: t || "Outros", itens: a.perto.filter((p) => (p.tipo || "") === t) })).filter((g) => g.itens.length);
  const rodape = (n: number) => `<div class="rodape"><span>${esc(o.corretorNome)} · ${esc(o.corretorEmpresa)}${o.corretorCreci ? ` · CRECI ${esc(o.corretorCreci)}` : ""}</span><span>${n}</span></div>`;
  let pag = 0;
  const pagina = (conteudo: string, classe = "") => `<section class="pagina ${classe}">${conteudo}${rodape(++pag)}</section>`;

  const capaHtml = pagina(
    `<div class="capa-foto" style="background-image:url(&quot;${esc(capa.replace(/"/g, "%22"))}&quot;)"><div class="capa-veu"></div>
      <div class="capa-texto">
        ${o.cliente ? `<div class="para">Preparado para <b>${esc(o.cliente)}</b></div>` : ""}
        <h1>${esc(titulo)}</h1>
        <div class="local">${esc(local)}${a.andar ? ` · ${esc(a.andar)}` : ""}</div>
        <div class="chips">${chips(a)}</div>
        ${a.preco ? `<div class="preco">${brl0(a.preco)}</div>` : ""}
      </div></div>
      <div class="abertura">${esc(o.abertura)}</div>
      <div class="assina"><div><b>${esc(o.corretorNome)}</b><br>${esc(o.corretorEmpresa)}</div><div>${esc(o.corretorFone)}<br><span class="cinza">${esc(hoje)}</span></div></div>`,
    "capa",
  );

  const galeriaHtml = galeria.length
    ? pagina(
        `<h2>Fotos</h2><div class="galeria g${Math.min(galeria.length, 8)}">${galeria
          .map((u) => `<figure><img src="${esc(u)}" alt="${esc(legenda(u) || "Foto do imóvel")}">${legenda(u) ? `<figcaption>${esc(legenda(u))}</figcaption>` : ""}</figure>`)
          .join("")}</div>`,
      )
    : "";

  const lista = (itens: string[]) => (itens.length ? `<ul class="lista">${itens.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : `<p class="cinza">—</p>`);
  const imovelHtml = pagina(
    `<h2>O imóvel</h2>
     <div class="ficha">
       ${[
         ["Tipo", a.tipo],
         ["Área", a.area ? `${a.area} m²` : ""],
         ["Quartos", a.quartos != null ? `${a.quartos}${a.suites ? ` (${plural(a.suites, "suíte", "suítes")})` : ""}` : ""],
         ["Banheiros", a.banheiros != null ? String(a.banheiros) : ""],
         ["Vagas", a.vagas != null ? String(a.vagas) : ""],
         ["Andar", a.andar],
         ["Mobiliado", a.mobiliado == null ? "" : a.mobiliado ? "Sim" : "Não"],
         ["Bairro", a.bairro],
       ]
         .filter(([, v]) => v)
         .map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`)
         .join("")}
     </div>
     ${a.descricao ? `<p class="descricao">${esc(a.descricao)}</p>` : ""}
     <div class="duas">
       <div><h3>No apartamento</h3>${lista(a.comodidades.slice(0, 14))}</div>
       <div><h3>No condomínio</h3>${lista(a.lazer.slice(0, 14))}</div>
     </div>
`,
  );

  const regiaoHtml = pagina(
    `<h2>Valores</h2>
     <table class="valores">
       <tr><td>Preço de venda</td><td>${a.preco ? brl0(a.preco) : "—"}</td></tr>
       <tr><td>Condomínio (mês)</td><td>${a.condominio ? brl0(a.condominio) : "—"}</td></tr>
       <tr><td>IPTU (mês)</td><td>${a.iptu ? brl0(a.iptu) : "—"}</td></tr>
       <tr class="total"><td>Custo fixo do mês</td><td>${brl0(c.custoMes)}</td></tr>
       ${a.preco && a.area ? `<tr><td>Preço por m²</td><td>${brl0(a.preco / a.area)}</td></tr>` : ""}
     </table>
     <h2 class="mt">A região${a.bairro ? `: ${esc(a.bairro)}` : ""}</h2><br>
     ${a.pertoMetro ? `<div class="selo">🚇 Perto do metrô</div>` : ""}
     ${grupos.length ? `<div class="perto">${grupos.map((g) => `<div class="grupo"><h3>${esc(g.t)}</h3>${lista(g.itens.map((p) => p.nome))}</div>`).join("")}</div>` : `<p class="cinza">O anúncio não trouxe os lugares próximos.</p>`}
     <p class="nota">O endereço completo é passado no agendamento da visita.</p>`,
  );

  const invHtml = pagina(
    `<h2>${o.objetivo === "moradia" ? "Se um dia quiser alugar" : "Investimento"}</h2>
     <div class="cards">
       <div class="card"><span>Aluguel ${o.aluguelEstimado ? "estimado" : "de mercado"}</span><b>${brl0(o.aluguel)}</b><small>por mês</small></div>
       <div class="card"><span>Aluguel líquido</span><b>${brl0(inv.aluguelLiquido)}</b><small>após ${o.taxaAdm}% de administração</small></div>
       <div class="card"><span>Renda no ano</span><b>${brl0(inv.rendaAno)}</b><small>líquida</small></div>
       <div class="card"><span>Retorno do valor</span><b>${anos(inv.paybackAnos)}</b><small>só com aluguel</small></div>
     </div>
     <h3>Rentabilidade ao mês</h3>
     ${barrasRentabilidade(c, o)}
     <table class="valores">
       <tr><td>Preço</td><td>${brl0(a.preco || 0)}</td></tr>
       <tr><td>ITBI (${o.itbiPct}%) + escritura e registro (${o.cartorioPct}%)</td><td>${brl0(inv.custosCompra)}</td></tr>
       ${o.reforma ? `<tr><td>Deixar pronto (piso, decoração, eletros)</td><td>${brl0(o.reforma)}</td></tr>` : ""}
       <tr class="total"><td>Total investido</td><td>${brl0(inv.totalInvestido)}</td></tr>
       <tr><td>Aluguel que daria ${p2(o.refMensal)} a.m. líquido</td><td>${brl0(inv.aluguelParaRef)}</td></tr>
     </table>
     <p class="nota">Valores de referência${o.aluguelEstimado ? "; o aluguel é uma estimativa para a região e o padrão do imóvel" : ""}. O condomínio e o IPTU costumam ser pagos pelo inquilino enquanto o imóvel estiver alugado. Rentabilidade passada ou estimada não garante resultado futuro.</p>`,
  );

  const finHtml = pagina(
    `<h2>Simulação de financiamento</h2>
     <div class="cards">
       <div class="card"><span>Entrada (${o.entradaPct}%)</span><b>${brl0(fin.entrada)}</b><small>+ ${brl0(inv.custosCompra)} de ITBI e cartório</small></div>
       <div class="card"><span>Valor financiado</span><b>${brl0(fin.financiado)}</b><small>${o.prazoMeses} meses · ${String(o.jurosAno).replace(".", ",")}% a.a.</small></div>
     </div>
     <table class="valores tab3">
       <tr><th></th><th>SAC (parcela cai)</th><th>Price (parcela fixa)</th></tr>
       <tr><td>1ª parcela</td><td>${brl0(fin.sac1)}</td><td>${brl0(fin.price)}</td></tr>
       <tr><td>Última parcela</td><td>${brl0(fin.sacUltima)}</td><td>${brl0(fin.price)}</td></tr>
       <tr><td>Renda mínima (parcela até 30%)</td><td>${brl0(fin.rendaSac)}</td><td>${brl0(fin.rendaPrice)}</td></tr>
       <tr><td>Total pago ao banco</td><td>${brl0(fin.totalSac)}</td><td>${brl0(fin.totalPrice)}</td></tr>
     </table>
     ${o.aluguel ? `<div class="destaque">O aluguel ${o.aluguelEstimado ? "estimado " : ""}de <b>${brl0(o.aluguel)}</b> cobre <b>${Math.round(fin.aluguelCobrePct)}%</b> da parcela fixa (Price).</div>` : ""}
     <p class="nota">Simulação sem seguros e taxas do banco (MIP, DFI e tarifa). As condições finais dependem da aprovação de crédito.</p>
     <div class="proximo">
       <h2>Próximo passo</h2>
       <p>Quer conhecer pessoalmente? Me diga dois horários que funcionam para você nesta semana e eu já reservo a visita.</p>
       <div class="assina"><div><b>${esc(o.corretorNome)}</b><br>${esc(o.corretorEmpresa)}${o.corretorCreci ? `<br>CRECI ${esc(o.corretorCreci)}` : ""}</div><div class="fone">${esc(o.corretorFone)}</div></div>
     </div>`,
  );

  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}${o.cliente ? ` – ${esc(o.cliente)}` : ""}</title>
<style>
@page{size:A4;margin:0}
*{box-sizing:border-box}
body{margin:0;font-family:"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#0f172a;background:#e2e8f0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.pagina{width:210mm;height:297mm;margin:10mm auto;background:#fff;position:relative;padding:16mm 15mm 18mm;overflow:hidden;page-break-after:always;break-after:page}
@media print{body{background:#fff}.pagina{margin:0;box-shadow:none}}
h1{font-size:30px;margin:6px 0 4px;line-height:1.15}
h2{font-size:21px;color:${AZUL};margin:0 0 12px;padding-bottom:6px;border-bottom:3px solid ${AMBAR};display:inline-block}
h2.mt{margin-top:18px}
h3{font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:#475569;margin:14px 0 6px}
.cinza{color:#64748b}
.capa{padding:0}
.capa-foto{height:190mm;background:#cbd5e1 center/cover no-repeat;position:relative}
.capa-veu{position:absolute;inset:0;background:linear-gradient(180deg,rgba(1,52,89,0) 35%,rgba(1,52,89,.92) 100%)}
.capa-texto{position:absolute;left:15mm;right:15mm;bottom:12mm;color:#fff}
.para{font-size:13px;background:${AMBAR};color:#1e293b;display:inline-block;padding:4px 10px;border-radius:999px}
.local{font-size:15px;opacity:.92}
.chips{margin-top:10px;display:flex;flex-wrap:wrap;gap:6px}
.chip{background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.35);padding:4px 10px;border-radius:999px;font-size:12.5px}
.preco{font-size:28px;font-weight:800;margin-top:10px}
.abertura{margin:9mm 15mm 0;font-size:15px;line-height:1.55;color:#1e293b}
.assina{display:flex;justify-content:space-between;align-items:flex-end;margin:7mm 15mm 0;padding-top:5mm;border-top:1px solid #e2e8f0;font-size:13px;line-height:1.5}
.proximo .assina{margin:6mm 0 0}
.fone{font-size:20px;font-weight:800;color:${AZUL}}
.galeria{display:grid;gap:4mm;grid-template-columns:1fr 1fr}
.galeria figure{margin:0;position:relative;border-radius:6px;overflow:hidden;background:#f1f5f9}
.galeria img{width:100%;height:58mm;object-fit:cover;display:block}
.galeria.g1 img,.galeria.g2 img{height:110mm}.galeria.g1{grid-template-columns:1fr}
.galeria.g3 img,.galeria.g4 img{height:110mm}
.galeria figcaption{position:absolute;left:6px;bottom:6px;background:rgba(15,23,42,.7);color:#fff;font-size:11px;padding:2px 8px;border-radius:999px}
.ficha{display:grid;grid-template-columns:repeat(4,1fr);gap:3mm;margin-bottom:4mm}
.ficha div{background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:8px 10px}
.ficha span{display:block;font-size:11px;color:#64748b}.ficha b{font-size:14px}
.descricao{font-size:13.5px;line-height:1.55;color:#334155}
.duas{display:grid;grid-template-columns:1fr 1fr;gap:8mm}
.lista{margin:0;padding-left:16px;font-size:13px;line-height:1.6;columns:1}
.valores{width:100%;border-collapse:collapse;font-size:13.5px;margin-top:6px}
.valores td,.valores th{padding:7px 8px;border-bottom:1px solid #e2e8f0;text-align:left}
.valores td:last-child,.valores th:last-child{text-align:right}
.tab3 td:nth-child(2),.tab3 th:nth-child(2){text-align:right}
.valores th{font-size:12px;color:#475569}
.valores .total td{font-weight:800;color:${AZUL};border-top:2px solid ${AZUL}}
.selo{display:inline-block;background:#ecfeff;border:1px solid #67e8f9;color:#0e7490;padding:5px 12px;border-radius:999px;font-size:13px;margin-bottom:8px}
.perto{display:grid;grid-template-columns:1fr 1fr;gap:2mm 8mm}
.grupo h3{margin-top:8px}
.nota{font-size:11.5px;color:#64748b;line-height:1.5;margin-top:8px}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:3mm;margin:4mm 0}
.cards:has(.card:nth-child(2):last-child){grid-template-columns:1fr 1fr}
.card{border:1px solid #e2e8f0;border-left:4px solid ${AMBAR};border-radius:6px;padding:9px 10px}
.card span{display:block;font-size:11.5px;color:#64748b}.card b{display:block;font-size:18px;color:${AZUL};margin:2px 0}.card small{font-size:11px;color:#64748b}
.destaque{margin-top:5mm;background:#fff7ed;border:1px solid #fdba74;border-radius:6px;padding:10px 12px;font-size:14px}
.proximo{margin-top:9mm;background:#f8fafc;border-radius:8px;padding:6mm}
.proximo p{font-size:14.5px;line-height:1.5;margin:0}
.rodape{position:absolute;left:15mm;right:15mm;bottom:7mm;display:flex;justify-content:space-between;font-size:10.5px;color:#94a3b8;border-top:1px solid #f1f5f9;padding-top:2mm}
.capa .rodape{left:15mm;right:15mm}
</style></head><body>
${capaHtml}${galeriaHtml}${imovelHtml}${regiaoHtml}${o.objetivo === "investimento" ? invHtml + finHtml : finHtml + invHtml}
<script>
(function(){
  var imgs=[].slice.call(document.images);var bg=new Image();bg.src=${JSON.stringify(capa)};imgs.push(bg);
  var faltam=imgs.length,feito=false;
  function pronto(){if(feito)return;feito=true;setTimeout(function(){window.print()},300)}
  if(!faltam)pronto();
  imgs.forEach(function(i){if(i.complete){if(--faltam<=0)pronto()}else{i.onload=i.onerror=function(){if(--faltam<=0)pronto()}}});
  setTimeout(pronto,12000);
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
