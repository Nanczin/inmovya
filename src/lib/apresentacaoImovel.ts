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
  entrega?: string; // previsão de entrega, ex.: "dezembro de 2028" (lançamento / em obra)
  etapa?: string; // situação da obra (Órulo): Lançamento, Em construção, Pronto novo...
  descricao: string;
  fotos: { url: string; legenda: string }[];
  comodidades: string[];
  lazer: string[];
  perto: { nome: string; tipo: string }[];
  pertoMetro: boolean;
  mobiliado: boolean | null;
  avisos: string[];
  // só empreendimentos (Órulo): tabela do mês e imagens das plantas
  tabela?: TabelaEmp | null;
  plantas?: { url: string; legenda: string; tipo?: "planta" | "implantacao" }[];
  // comparativo de mercado (anúncios parecidos) e a rentabilidade de aluguel do bairro
  comparaveis?: Comparavel[];
  centro?: { lat: number; lon: number } | null; // centro do BAIRRO (nunca o endereço): para o mapa da região
  alugueis?: Comparavel[]; // imóveis parecidos PARA ALUGAR (quanto se cobra de aluguel por perto)
  mercado?: Mercado | null;
};
export type Comparavel = { fonte: string; titulo: string; bairro: string; preco: number; area: number | null; quartos: number | null; vagas: number | null; m2: number | null; renda: number | null; foto: string | null; situacao: string; aluguel?: number | null; condominio?: number | null; mobiliado?: boolean | null };
export type Mercado = { bairro: string; mes: string; anuncios: number; comRenda: number; rendaP25: number | null; rendaP50: number | null; rendaP75: number | null; m2Medio: number | null; m2P25: number | null; m2P75: number | null; paraAlugar?: number; aluguelP25?: number | null; aluguelP50?: number | null; aluguelP75?: number | null; aluguelMedio?: number | null; aluguelM2?: number | null };
export type LinhaPlanta = { tipo: string; quartos: number | null; suites: number | null; banheiros: number | null; vagas: number | null; areaMin: number; areaMax: number; precoMin: number; precoMedio: number; precoMax: number; disponiveis: number; total: number | null };
export type TabelaEmp = { mes: string; disponiveis: number; precoMedio: number; m2Medio: number; precoMin: number; precoMax: number; plantas: LinhaPlanta[] };
/** fotos escolhidas + imagens das plantas (as duas precisam ser preparadas para o PDF) */
export const urlsParaPreparar = (a: Anuncio | null | undefined, o: Opcoes) => [...o.fotosEscolhidas.filter(Boolean), ...((a?.plantas || []).map((p) => p.url)), ...(o.mostrarComparaveis === false ? [] : ((a?.comparaveis || []).map((x) => x.foto).filter(Boolean) as string[])), ...(o.mostrarAlugueis === false ? [] : ((a?.alugueis || []).map((x) => x.foto).filter(Boolean) as string[])), ...((o.extras || []).map((x) => x.imagem).filter((u) => u && /^https?:/.test(u)) as string[])];

export type Opcoes = {
  cliente: string; // "Preparado para…"
  objetivo: "investimento" | "moradia";
  abertura: string; // texto de abertura (editável)
  fotosEscolhidas: string[]; // urls, a 1ª é a capa
  // investimento
  aluguel: number; // aluguel mensal estimado
  aluguelEstimado: boolean; // true = estimativa (não veio do anúncio)
  aluguelFonte?: "anuncio" | "mercado" | "referencia" | "manual"; // de onde veio o aluguel da conta de rentabilidade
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
  tema?: string; // id do tema do PDF
  perfis?: Perfil[]; // cenários de valorização + aluguel (conservador, moderado, arrojado)
  extras?: Extra[]; // o que o corretor quis acrescentar: notícia da região, manchete, texto, imagem
  // edição página por página (pela prévia)
  ocultas?: string[]; // páginas que o corretor tirou
  edicoes?: Record<string, string>; // miolo de página editado à mão na prévia (fica no lugar do conteúdo gerado)
  notas?: Record<string, string>; // texto escrito pelo corretor numa página
  novas?: PaginaNova[]; // páginas criadas pelo corretor (entram depois da página indicada)
  mostrarComparaveis?: boolean; // página "Comparativo de mercado" (imóveis à venda) no material (padrão: ligada)
  mostrarAlugueis?: boolean; // página "Comparativo de aluguel" no material (padrão: ligada quando há anúncios)
  corretorFoto?: string | null; // sua foto do WhatsApp (data URL), puxada na hora de gerar
};

// valorizacao e reajuste: % a.a.; vacancia: meses vazios por ano; aluguelPct: aluguel bruto em % do preço ao mês
/** Prepara o miolo de uma página editada para guardar: troca as fotos inteiras pelo endereço original e limpa scripts. */
export function guardarEdicao(miolo: string, prontas: Map<string, FotoPronta>): string {
  let t = String(miolo || "").replace(/<script[\s\S]*?<\/script>/gi, "").replace(/\son\w+="[^"]*"/gi, "");
  prontas.forEach((f, u) => {
    if (f.fundo) t = t.split(f.fundo).join(`__fundo__:${u}`);
    if (f.src !== u) t = t.split(f.src).join(`__foto__:${u}`);
  });
  return t;
}
export type PaginaNova = { id: string; depois: string; titulo: string; texto: string; imagem?: string | null };
export type Extra = { tipo: "noticia" | "texto" | "imagem"; titulo: string; resumo: string; fonte: string; data: string; imagem: string | null; link: string; secao?: "regiao" | "mercado"; contexto?: string };
type ImovelCtx = { tipo?: string; bairro?: string; cidade?: string; objetivo?: string };
export const imovelDoContexto = (a: Anuncio | null | undefined, o: Opcoes | null | undefined): ImovelCtx => ({ tipo: a?.tipo || "", bairro: a?.bairro || "", cidade: a?.cidade || "", objetivo: o?.objetivo || "investimento" });
/** Lê um link de notícia (ou texto/manchete colado) e devolve o bloco pronto para o material, já com o "por que isso importa". */
export async function lerExtra(texto: string, imovel?: ImovelCtx): Promise<Extra> {
  const { data, error } = await supabase.functions.invoke("ler-anuncio", { body: { extra: texto, imovel } });
  if (error) throw new Error("O servidor não respondeu. Tente de novo.");
  if (!data?.ok) throw new Error(data?.erro || "Não consegui ler isso.");
  return data.extra as Extra;
}
/** Refaz (com a IA, se houver chave) o texto "por que isso importa" e a seção do material. */
export async function contextoExtra(x: Extra, imovel: ImovelCtx): Promise<{ secao: "regiao" | "mercado"; contexto: string }> {
  const { data } = await supabase.functions.invoke("ler-anuncio", { body: { contexto: { extra: { titulo: x.titulo, resumo: x.resumo, fonte: x.fonte }, imovel } } });
  if (!data?.ok) return { secao: x.secao || "regiao", contexto: x.contexto || "" };
  return { secao: data.secao === "mercado" ? "mercado" : "regiao", contexto: String(data.contexto || "") };
}
/** Para extras antigos (sem contexto salvo): seção e texto padrão, pelo assunto. */
export function contextoPadraoExtra(x: Extra, objetivo: Opcoes["objetivo"]): { secao: "regiao" | "mercado"; contexto: string } {
  const t = `${x.titulo} ${x.resumo}`;
  const trilho = /metr[ôo]|linha \d|esta[çc][ãa]o|monotrilho|trem/i.test(t);
  const mercado = !trilho && /pre[çc]o|valoriz|m²|metro quadrado|aluguel|loca[çc][ãa]o|rentab|investi|juros|selic|financiamento|lan[çc]amento|vendas|demanda|procura|fipezap|mercado imobili|incorporador|infla[çc][ãa]o|ipca/i.test(t);
  const investe = objetivo !== "moradia";
  if (x.tipo === "imagem" && !x.titulo) return { secao: "regiao", contexto: "" };
  const contexto = trilho
    ? investe ? "Transporte sobre trilhos perto do imóvel costuma aumentar a procura por aluguel e sustentar a valorização da região." : "Mais transporte por perto significa deslocamentos mais rápidos no dia a dia e valoriza a região onde você vai morar."
    : mercado
      ? investe ? "Ajuda a entender o momento do mercado e reforça a conta de rentabilidade e valorização apresentada neste material." : "Mostra o momento do mercado e ajuda a entender por que este é um bom momento para comprar."
      : investe ? "Uma região bem servida e em transformação atrai inquilinos e tende a valorizar o imóvel ao longo do tempo." : "Mostra como é o dia a dia por perto: estrutura, serviços e qualidade de vida para quem vai morar ali.";
  return { secao: mercado ? "mercado" : "regiao", contexto };
}
/** Imagem enviada pelo corretor (print de notícia, mapa…): reduz para caber no material. */
export function lerImagemExtra(arq: File): Promise<string> {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(arq);
    const i = new Image();
    i.onload = () => {
      const esc = Math.min(1, 1400 / Math.max(i.width, i.height));
      const cv = document.createElement("canvas");
      cv.width = Math.round(i.width * esc); cv.height = Math.round(i.height * esc);
      const g = cv.getContext("2d")!;
      g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height);
      g.drawImage(i, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      res(cv.toDataURL("image/jpeg", 0.85));
    };
    i.onerror = () => rej(new Error("Não consegui abrir essa imagem."));
    i.src = url;
  });
}

export type Perfil = { nome: string; valorizacao: number; reajuste: number; vacancia: number; aluguelPct?: number; fonteAluguel?: string };
/** Dados de mercado usados nos cenários (atualizar quando sair um novo índice). */
export const DADOS_MERCADO = {
  quando: "novembro de 2026",
  vendaSP12m: 3.46, // FipeZAP venda residencial, São Paulo, 12 meses
  vendaSP2025: 4.56, // FipeZAP venda residencial, São Paulo, ano de 2025
  vendaBR2025: 6.52, // FipeZAP venda residencial, Brasil, ano de 2025
  ipca12m: 4.82, // IPCA 12 meses
  aluguelSP12m: 6.66, // FipeZAP locação residencial, São Paulo, 12 meses
  aluguelBR12m: 8.64, // FipeZAP locação residencial, Brasil, 12 meses
  referencia: 1, // referência de rendimento do Estevão: 1% ao mês
};
export const PERFIS_PADRAO: Perfil[] = [
  { nome: "Conservador", valorizacao: DADOS_MERCADO.vendaSP12m, reajuste: DADOS_MERCADO.ipca12m, vacancia: 2 },
  { nome: "Moderado", valorizacao: DADOS_MERCADO.vendaSP2025, reajuste: DADOS_MERCADO.aluguelSP12m, vacancia: 1 },
  { nome: "Arrojado", valorizacao: DADOS_MERCADO.vendaBR2025, reajuste: DADOS_MERCADO.aluguelBR12m, vacancia: 0.5 },
];
/** Os 3 cenários com o aluguel tirado dos anúncios parecidos do bairro (quartil de baixo, mediana e quartil de cima). */
export function perfisDoMercado(a: Anuncio): Perfil[] {
  const m = a.mercado;
  if (m?.aluguelP25 && m.aluguelP50 && m.aluguelP75 && a.preco && (m.paraAlugar || 0) >= 3) {
    const pct = [m.aluguelP25, m.aluguelP50, m.aluguelP75].map((v) => Math.round((v / a.preco!) * 10000) / 100);
    const fonte = `${m.paraAlugar} imóveis parecidos para alugar ${noLugar(m.bairro)} e na região`;
    return PERFIS_PADRAO.map((p, i) => ({ ...p, aluguelPct: pct[i], fonteAluguel: fonte }));
  }
  const tem = !!(m?.rendaP25 && m.rendaP50 && m.rendaP75);
  const rendas = tem ? [m!.rendaP25!, m!.rendaP50!, m!.rendaP75!].map((y) => Math.round(y * 10000) / 100) : [0.8, 1, 1.2];
  const fonte = tem ? `${m!.comRenda} imóveis parecidos ${noLugar(m!.bairro)} e na região` : "referências de mercado para imóveis desse perfil";
  return PERFIS_PADRAO.map((p, i) => ({ ...p, aluguelPct: rendas[i], fonteAluguel: fonte }));
}

/** Quanto o imóvel valoriza e rende em cada perfil, em 5 e 10 anos. */
export function projetarPerfis(a: Anuncio, o: Opcoes, c: Contas) {
  const preco = a.preco || 0;
  const base = c.investimento.totalInvestido || preco;
  return (o.perfis?.length ? o.perfis : perfisDoMercado(a)).map((p) => {
    const aluguelMes = p.aluguelPct ? (preco * p.aluguelPct) / 100 : o.aluguel;
    const liquidoMes = p.aluguelPct ? aluguelMes * (1 - (o.taxaAdm || 0) / 100) : c.investimento.aluguelLiquido;
    const em = (anos: number) => {
      const valor = preco * Math.pow(1 + p.valorizacao / 100, anos);
      let alugueis = 0;
      for (let k = 0; k < anos; k++) alugueis += liquidoMes * Math.pow(1 + p.reajuste / 100, k) * Math.max(0, 12 - p.vacancia);
      const ganho = valor - preco + alugueis;
      const totalPct = base ? (ganho / base) * 100 : 0;
      const mensalPct = base ? (Math.pow((base + ganho) / base, 1 / (anos * 12)) - 1) * 100 : 0;
      return { valor, valorizou: valor - preco, alugueis, ganho, totalPct, mensalPct };
    };
    const curva = Array.from({ length: 11 }, (_, n) => preco * Math.pow(1 + p.valorizacao / 100, n));
    return { ...p, aluguelMes, liquidoMes, cinco: em(5), dez: em(10), curva };
  });
}

/** Aluguel pelo comparativo de mercado: mediana dos imóveis parecidos PARA ALUGAR; sem eles, a rentabilidade
 *  mediana dos parecidos à venda aplicada ao preço deste imóvel. */
export function aluguelDeMercado(a: Anuncio): { valor: number; fonte: string; faixa?: [number, number] } | null {
  const m = a.mercado;
  if (!m) return null;
  if (m.aluguelP50 && (m.paraAlugar || 0) >= 3) return { valor: Math.round(m.aluguelP50 / 50) * 50, fonte: `mediana de ${m.paraAlugar} imóveis parecidos para alugar ${noLugar(m.bairro)} e na região`, faixa: m.aluguelP25 && m.aluguelP75 ? [m.aluguelP25, m.aluguelP75] : undefined };
  if (m.rendaP50 && a.preco && m.comRenda >= 3) return { valor: Math.round((a.preco * m.rendaP50) / 50) * 50, fonte: `rentabilidade mediana de ${m.comRenda} imóveis parecidos ${noLugar(m.bairro)}`, faixa: m.rendaP25 && m.rendaP75 ? [Math.round(a.preco * m.rendaP25), Math.round(a.preco * m.rendaP75)] : undefined };
  return null;
}

export const CORRETOR_PADRAO = { corretorNome: "Estevão Venancio", corretorFone: "(11) 96177-8929", corretorEmpresa: "", corretorCreci: "" };

export function opcoesPadrao(a: Anuncio, cliente = "", objetivo: Opcoes["objetivo"] = "investimento"): Opcoes {
  const salvo = lerCorretor();
  // aluguel: o do anúncio; sem ele, o do comparativo de mercado; sem comparativo, a referência de 1% ao mês
  const merc = aluguelDeMercado(a);
  const aluguel = a.aluguel || merc?.valor || (a.preco ? Math.round((a.preco * DADOS_MERCADO.referencia) / 100 / 50) * 50 : 0);
  const aluguelFonte: Opcoes["aluguelFonte"] = a.aluguel ? "anuncio" : merc ? "mercado" : "referencia";
  return {
    cliente,
    objetivo,
    abertura: textoAbertura(a, cliente, objetivo),
    fotosEscolhidas: fotosVariadas(a),
    aluguel,
    aluguelEstimado: !a.aluguel,
    aluguelFonte,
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
    localStorage.setItem(CHAVE_CORRETOR, JSON.stringify({ corretorNome: o.corretorNome, corretorFone: o.corretorFone, corretorEmpresa: o.corretorEmpresa, corretorCreci: o.corretorCreci, tema: o.tema }));
  } catch {
    /* sem armazenamento: tudo bem */
  }
}

const primeiroNome = (n: string) => String(n || "").trim().split(/\s+/)[0] || "";

// ---- concordância: "na Vila Nair", "no Brooklin", "em Moema"; "este studio", "esta casa"
const FEMININOS = /^(vila|chácara|chacara|saúde|saude|mooca|lapa|bela vista|liberdade|penha|aclimação|aclimacao|consolação|consolacao|república|republica|barra funda|pompeia|pompéia|freguesia|granja|cidade|água|agua|casa verde|praça|praca|serra|aldeia|ponte|estância|estancia|fazenda|lagoa|nova|vargem|chácaras|colônia|colonia|mata)\b/i;
const MASCULINOS = /^(jardim|jardins|alto|parque|campo|morro|bairro|itaim|brooklin|butantã|butanta|ipiranga|tatuapé|tatuape|morumbi|paraíso|paraiso|pacaembu|sumaré|sumare|sumarezinho|cambuci|belém|belem|brás|bras|bom retiro|jabaquara|centro|planalto|real|limão|limao|tucuruvi|mandaqui|ibirapuera|aeroporto|socorro|grajaú|grajau|jaguaré|jaguare|rio|sacomã|sacoma|capão|capao|cursino|pari|canindé|caninde|tremembé|tremembe|horto|pq|jd|largo|conjunto|residencial|recanto|sítio|sitio|portal|bosque|vale|retiro|paraisópolis|paraisopolis)\b/i;
/** "na Vila Nair", "no Brooklin", "nos Jardins", "em Moema" */
export function noLugar(b: string): string {
  const t = String(b || "").trim();
  if (!t) return "";
  if (/^jardins\b/i.test(t)) return `nos ${t}`;
  if (FEMININOS.test(t)) return `na ${t}`;
  if (MASCULINOS.test(t)) return `no ${t}`;
  return `em ${t}`;
}
const tipoFeminino = (t: string) => /^(casa|cobertura|kitnet|kitnete|kitchenette|sala|loja|unidade|garden house|chácara|chacara)\b/i.test(String(t || "").trim());
/** "este studio" / "esta casa" */
export const esteTipo = (t: string) => `${tipoFeminino(t) ? "esta" : "este"} ${(t || "imóvel").toLowerCase()}`;
/** "do Studio na Vila Nair" / "da Casa no Brooklin" */
const doTitulo = (t: string) => `${tipoFeminino(t) ? "da" : "do"} ${t}`;
const plTxt = (n: number, um: string, varios: string) => `${n.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} ${Math.abs(n) < 2 ? um : varios}`;

export function textoAbertura(a: Anuncio, cliente: string, objetivo: Opcoes["objetivo"]) {
  const nome = primeiroNome(cliente);
  const oi = nome ? `${nome}, s` : "S";
  const onde = a.bairro ? ` ${noLugar(a.bairro)}` : "";
  const metro = a.pertoMetro ? ", perto do metrô," : "";
  const ent = entregaFutura(a) ? ` A entrega está prevista para ${a.entrega}.` : "";
  return (objetivo === "moradia"
    ? `${oi}eparei ${esteTipo(a.tipo)}${onde}${metro} pensando no que você me contou sobre a sua moradia. Aqui estão as fotos, os custos mensais e como fica a compra com financiamento.`
    : `${oi}eparei ${esteTipo(a.tipo)}${onde}${metro} como opção de investimento. Além das fotos e dos custos, montei as contas do aluguel, da rentabilidade e da compra financiada.`) + ent;
}


// O portal às vezes "come" pedaços da descrição e deixa "[LINK_REMOVIDO]" (ele acha que "bairro.A" é um site).
// Aqui o texto é costurado de volta: completa a palavra cortada quando dá, tira a preposição solta e começa a frase nova.
const PALAVRAS = ["escritório", "frequência", "condomínio", "apartamento", "bairro", "região", "cozinha", "varanda", "academia", "piscina", "metrô", "shopping", "comércio", "comércios", "mobiliado", "mobília", "conforto", "praticidade", "tranquilidade", "segurança", "lazer", "ambiente", "ambientes", "estação", "dormitório", "banheiro", "lavanderia", "comodidade", "comodidades", "conveniência", "localização", "mercado", "mercados", "restaurante", "restaurantes", "entorno", "vizinhança", "rotina", "imóvel", "prédio", "edifício", "sala", "quarto", "suíte", "área", "vista", "iluminação", "ventilação"];
const SOLTAS = /\s+(do|da|dos|das|de|no|na|nos|nas|em|com|para|pra|por|pelo|pela|e|o|a|os|as|um|uma|ao|à|seu|sua)$/i;
export function limparDescricao(t: string): string {
  if (!t || !/\[?LINK[_ ]REMOVIDO\]?/i.test(t)) return t;
  const partes = t.split(/\s*\[?LINK[_ ]REMOVIDO\]?\s*/i);
  let out = "";
  partes.forEach((p, i) => {
    let s = p.trim();
    if (i < partes.length - 1) {
      // fim cortado: completa a palavra ou tira o pedaço que sobrou
      for (let k = 0; k < 3 && SOLTAS.test(s); k++) s = s.replace(SOLTAS, "");
      const m = s.match(/(\S+)$/);
      if (m && m[1].length >= 4) {
        const w = m[1].toLowerCase();
        const cheia = PALAVRAS.find((x) => x.startsWith(w) && x !== w);
        if (cheia) s = s.slice(0, -m[1].length) + cheia;
        else if (!PALAVRAS.includes(w) && /[áéíóúâêôãõ]$/i.test(w)) s = s.slice(0, -m[1].length).trim();
      }
      for (let k = 0; k < 3 && SOLTAS.test(s); k++) s = s.replace(SOLTAS, "");
      s = s.replace(/[,;:\s]+$/, "");
      if (s && !/[.!?]$/.test(s)) s += ".";
    }
    if (i > 0 && s) s = s.charAt(0).toUpperCase() + s.slice(1);
    if (s) out += (out ? " " : "") + s;
  });
  return out.replace(/\s{2,}/g, " ").trim();
}

/** Completa o link colado: tira espaços/texto em volta, põe https:// e limpa rastreio da Órulo (?rid=…&pos=…). */
export function completarLink(bruto: string): string {
  let t = String(bruto || "").trim();
  const achado = t.match(/https?:\/\/\S+/i) || t.match(/(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com\.br|com|net|br)(?:\/\S*)?/i);
  if (!achado) return t;
  t = achado[0].replace(/[),.;]+$/, "");
  if (!/^https?:\/\//i.test(t)) t = `https://${t}`;
  try {
    const u = new URL(t);
    if (/orulo\.com\.br$/i.test(u.hostname)) { u.search = ""; u.hash = ""; if (!/^www\./i.test(u.hostname)) u.hostname = `www.${u.hostname}`; }
    if (/quintoandar\.com\.br$/i.test(u.hostname) && !/^www\./i.test(u.hostname)) u.hostname = `www.${u.hostname}`;
    return u.toString();
  } catch {
    return t;
  }
}
const TIPOS_NOME: Record<string, string> = { StudioOuKitchenette: "Studio", CasaCondominio: "Casa em condomínio", Apartamento: "Apartamento", Casa: "Casa", Cobertura: "Cobertura" };
/** "StudioOuKitchenette 1 quarto em Vila Nair" → "Studio na Vila Nair" */
export function tituloLimpo(t: string): string {
  return String(t || "")
    .replace(/StudioOuKitchenette(\s+1\s+quartos?)?/g, "Studio")
    .replace(/CasaCondominio/g, "Casa em condomínio")
    .replace(/\s(?:em|no|na|nos|nas)\s+([A-ZÀ-Ú][^,·|]*)$/, (_, b) => ` ${noLugar(b.trim())}`);
}

/** Lançamento/obra sem a data de entrega (apresentação salva antes, ou leitura antiga): tira dos avisos da Órulo. */
export function completarEntrega(a: Anuncio): Anuncio {
  if (!a || a.entrega) return a;
  const avisos = (a.avisos || []).join(" ");
  const m = avisos.match(/entrega\s+(\d{1,2})\/(\d{4})/i);
  if (m) a.entrega = formatarEntrega(`${m[1]}/${m[2]}`);
  const e = avisos.match(/\((lan[çc]amento|em constru[çc][ãa]o|em obra|pronto novo|pronto|usado)\)/i);
  if (e && !a.etapa) a.etapa = e[1][0].toUpperCase() + e[1].slice(1);
  return a;
}

export async function lerAnuncio(link: string): Promise<Anuncio> {
  const { data, error } = await supabase.functions.invoke("ler-anuncio", { body: { url: link } });
  if (error) throw new Error("O servidor não respondeu. Tente de novo em alguns segundos.");
  if (!data?.ok) throw new Error(data?.erro || "Não consegui ler o anúncio.");
  const d = data.dados as Anuncio;
  // o QuintoAndar manda o tipo em código ("StudioOuKitchenette", "CasaCondominio"): vira nome normal
  const TIPOS: Record<string, string> = { StudioOuKitchenette: "Studio", CasaCondominio: "Casa em condomínio", Apartamento: "Apartamento", Casa: "Casa", Cobertura: "Cobertura" };
  if (d) d.descricao = limparDescricao(d.descricao || "");
  if (d) d.titulo = tituloLimpo(d.titulo);
  if (d?.tipo) d.tipo = TIPOS[d.tipo] || d.tipo.replace(/([a-z])([A-Z])/g, "$1 $2");
  if (d) completarEntrega(d);
  if (d) await Promise.all([juntarComparaveis(d), pesquisarRegiao(d)]);
  return d;
}

/** Pesquisa a região do bairro (no navegador, direto no OpenStreetMap): centro do bairro (para o mapa) e,
 *  se o anúncio não trouxe, os lugares próximos. Só aceita o bairro se o nome bater — nunca põe um lugar errado. */
const semAc = (t: string) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const CAIXA_SP = { s: -24.01, n: -23.35, w: -46.83, e: -46.36 };
async function centroDoBairro(bairro: string, cidade: string, uf: string) {
  const alvo = semAc(bairro);
  const bate = (nome: string) => { const n = semAc(nome); return n === alvo || n === `bairro ${alvo}` || n.replace(/^(vila|jardim|parque) /, "") === alvo.replace(/^(vila|jardim|parque) /, "") && n.split(" ")[0] === alvo.split(" ")[0]; };
  const sp = /^s[ãa]o paulo$/i.test(cidade);
  const cx = sp ? CAIXA_SP : null;
  try {
    const u = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&countrycodes=br&accept-language=pt-BR&q=${encodeURIComponent(`${bairro}, ${cidade}, ${uf}`)}${cx ? `&viewbox=${cx.w},${cx.n},${cx.e},${cx.s}&bounded=1` : ""}`;
    const r = await fetch(u, { headers: { Accept: "application/json" } });
    const lista: any[] = r.ok ? await r.json() : [];
    const ok = lista.find((x) => (x.category === "place" || x.category === "boundary" || x.class === "place" || x.class === "boundary") && bate(x.name || ""));
    if (ok) return { lat: Number(ok.lat), lon: Number(ok.lon) };
  } catch { /* tenta o outro */ }
  try {
    const bb = cx ? `&bbox=${cx.w},${cx.s},${cx.e},${cx.n}` : "";
    const r = await fetch(`https://photon.komoot.io/api/?limit=8&q=${encodeURIComponent(`${bairro} ${cidade}`)}${bb}`);
    const fs: any[] = r.ok ? (await r.json())?.features || [] : [];
    const ok = fs.find((f) => ["place", "boundary"].includes(f.properties?.osm_key) && bate(f.properties?.name || "") && (!cidade || semAc(f.properties?.city || cidade) === semAc(cidade)));
    if (ok) return { lat: Number(ok.geometry.coordinates[1]), lon: Number(ok.geometry.coordinates[0]) };
  } catch { /* sem centro */ }
  return null;
}
/** No mapa (e nos portais), clínica e escola de curso aparecem como "hospital" e "faculdade": só vale o que tem nome de verdade. */
export function lugarDeVerdade(x: { nome: string; tipo: string }) {
  if (x.tipo === "Hospital") return /hospital|maternidade|pronto.?socorro|santa casa|hcor|einstein|s[íi]rio|benefic[êe]ncia|sabar[áa]|hc\b/i.test(x.nome);
  if (x.tipo === "Faculdade") return /universi|faculdade|centro universit|escola superior|instituto|insper|fiap|mackenzie|puc|unip|anhembi|uninove|senac|fgv|usp|unifesp|fmu|esp[mp]|belas artes|fecap|ibmec|faap|cruzeiro do sul|unisa|uniban|s[ãa]o judas/i.test(x.nome);
  return true;
}
/** O primeiro pedido que der certo (os outros que falharem não importam). */
function primeiroQueResponde<T>(lista: Promise<T>[]): Promise<T> {
  return new Promise((ok, falha) => {
    let falhas = 0;
    lista.forEach((p) => p.then(ok, () => { if (++falhas === lista.length) falha(new Error("nenhum respondeu")); }));
  });
}
async function lugaresPerto(c: { lat: number; lon: number }) {
  const R = 1500, at = `(around:${R},${c.lat},${c.lon})`;
  const q = `[out:json][timeout:20];(node${at}["railway"="station"];node${at}["public_transport"="station"]["subway"="yes"];nwr${at}["shop"="mall"]["name"];nwr${at}["shop"="supermarket"]["name"];nwr${at}["leisure"="park"]["name"];nwr${at}["amenity"="hospital"]["name"];nwr${at}["amenity"="university"]["name"];nwr${at}["amenity"="college"]["name"];);out center tags 300;`;
  // vários servidores do OpenStreetMap ao mesmo tempo: fica com o primeiro que responder (um costuma estar fora ou lento)
  const HOSTS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];
  const ctl = new AbortController();
  const relogio = setTimeout(() => ctl.abort(), 25000);
  let els: any[] | null = null;
  try {
    els = await primeiroQueResponde(HOSTS.map(async (host) => {
      const r = await fetch(host, { method: "POST", body: `data=${encodeURIComponent(q)}`, headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: ctl.signal });
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      if (!Array.isArray(j?.elements)) throw new Error("sem dados");
      return j.elements as any[];
    }));
  } catch { els = null; } finally { clearTimeout(relogio); ctl.abort(); }
  if (els) {
    {
      const tipo = (t: any) => (t.railway === "station" || t.subway === "yes" ? "Metrô/trem" : t.shop === "mall" ? "Shopping" : t.shop === "supermarket" ? "Mercado" : t.leisure === "park" ? "Parque" : t.amenity === "hospital" ? "Hospital" : t.amenity === "university" || t.amenity === "college" ? "Faculdade" : "");
      const dist = (la: number, lo: number) => Math.hypot((la - c.lat) * 111000, (lo - c.lon) * 111000 * Math.cos((c.lat * Math.PI) / 180));
      const vistos = new Set<string>(), conta: Record<string, number> = {};
      const MAX: Record<string, number> = { "Metrô/trem": 3, Shopping: 2, Mercado: 2, Parque: 2, Hospital: 2, Faculdade: 2 };
      const todos = els
        .map((e) => ({ nome: String(e.tags?.name || "").trim(), tipo: tipo(e.tags || {}), m: dist(e.lat ?? e.center?.lat, e.lon ?? e.center?.lon) }))
        .filter((x) => x.nome && x.tipo && Number.isFinite(x.m))
        // no mapa, clínica e escola de curso aparecem como "hospital" e "faculdade": só fica o que tem nome de verdade
        .filter((x) => lugarDeVerdade(x))
        .sort((a, b) => a.m - b.m);
      const perto = todos
        .filter((x) => { const k = `${x.tipo}|${semAc(x.nome)}`; if (vistos.has(k)) return false; vistos.add(k); return (conta[x.tipo] = (conta[x.tipo] || 0) + 1) <= (MAX[x.tipo] || 2); })
        .map((x) => ({ nome: x.tipo === "Metrô/trem" && !/^(esta[çc][ãa]o|metr[ôo])/i.test(x.nome) ? `Estação ${x.nome}` : x.nome, tipo: x.tipo }));
      const metro = todos.find((x) => x.tipo === "Metrô/trem");
      return { perto, pertoMetro: !!metro && metro.m <= 1200 };
    }
  }
  return { perto: [], pertoMetro: false };
}
export async function pesquisarRegiao(d: Anuncio) {
  if (!d?.bairro) return d;
  try {
    const centro = await centroDoBairro(d.bairro, d.cidade || "São Paulo", d.uf || "SP");
    if (!centro) return d;
    d.centro = centro;
    // o anúncio às vezes só lista escola/mercado/parque: completa com metrô, faculdade, hospital e shopping da região
    const DEMANDA = ["Metrô/trem", "Faculdade", "Hospital", "Shopping"];
    const temDemanda = (d.perto || []).some((p) => DEMANDA.includes(p.tipo) && lugarDeVerdade(p));
    if (!d.perto?.length || !temDemanda) {
      const r = await lugaresPerto(centro);
      const ja = new Set((d.perto || []).map((p) => `${p.tipo}|${semAc(p.nome)}`));
      if (r.perto.length) d.perto = [...(d.perto || []), ...r.perto.filter((p) => !ja.has(`${p.tipo}|${semAc(p.nome)}`))];
      if (!d.pertoMetro && r.pertoMetro) d.pertoMetro = true;
    }
  } catch { /* segue sem */ }
  return d;
}

/** Busca imóveis parecidos (mesma região, tamanho e faixa de valor) e a rentabilidade de aluguel do bairro. */
export async function juntarComparaveis(d: Anuncio) {
  if (!d?.bairro || !d.preco) return d;
  try {
    const r: any = await Promise.race([
      supabase.functions.invoke("ler-anuncio", { body: { comparaveis: { bairro: d.bairro, preco: d.preco, area: d.area, quartos: d.quartos, tipo: d.tipo, titulo: d.titulo, empreendimento: d.fonte === "Órulo", mobiliado: d.mobiliado } } }),
      new Promise((ok) => setTimeout(() => ok(null), 25000)),
    ]);
    if (r?.data?.ok) {
      d.comparaveis = (r.data.comparaveis || []).map((x: Comparavel) => ({ ...x, titulo: tituloLimpo(x.titulo) }));
      // aluguel: os que têm foto primeiro
      d.alugueis = ((r.data.alugueis || []) as Comparavel[]).map((x) => ({ ...x, titulo: tituloLimpo(x.titulo) })).sort((x, y) => Number(!!y.foto) - Number(!!x.foto));
      d.mercado = r.data.mercado || null;
    }
  } catch { /* sem comparativo: segue sem ele */ }
  return d;
}

const MESES_N = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const primeiraMaiuscula = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);
/** "dezembro de 2028", "12/2028" → data (1º dia do mês) */
export function dataDaEntrega(t?: string): Date | null {
  const x = String(t || "").toLowerCase().trim();
  let m = x.match(/([a-zç]+)\s+de\s+(\d{4})/);
  if (m && MESES_N.indexOf(m[1]) >= 0) return new Date(Number(m[2]), MESES_N.indexOf(m[1]), 1);
  m = x.match(/(\d{1,2})\s*\/\s*(\d{4})/);
  if (m) return new Date(Number(m[2]), Number(m[1]) - 1, 1);
  m = x.match(/(\d{4})/);
  return m ? new Date(Number(m[1]), 11, 1) : null;
}
/** Imóvel que ainda não está pronto (lançamento, na planta, em obra) e tem data de entrega. */
export function entregaFutura(a: Anuncio): boolean {
  if (!a.entrega) return false;
  if (/pronto|usado/i.test(a.etapa || "")) return false;
  const d = dataDaEntrega(a.entrega);
  return !d || d.getTime() > Date.now() - 31 * 864e5 || /lan[cç]|constru|obra|planta/i.test(a.etapa || "");
}
/** Escreve a entrega do jeito do corretor: "12/2028" vira "dezembro de 2028". */
export function formatarEntrega(t: string): string {
  const d = dataDaEntrega(t);
  return d && /\d/.test(t) && !/[a-z]{4,}/i.test(t) ? `${MESES_N[d.getMonth()]} de ${d.getFullYear()}` : t.trim();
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
export type Tema = { id: string; nome: string; p: string; d: string; claro: string; suave: string; suaveBorda: string; suaveTexto: string; titulo: string; fonteUrl: string; textoSobreD: string };
export const TEMAS: Tema[] = [
  { id: "azul", nome: "Azul Inmovya", p: "#013459", d: "#c8963e", claro: "#f6f8fb", suave: "#fbf6ec", suaveBorda: "#ead9b8", suaveTexto: "#8a6420", titulo: '"Bodoni Moda","Playfair Display",Georgia,serif', fonteUrl: "family=Bodoni+Moda:opsz,wght@6..96,500;6..96,600", textoSobreD: "#1e293b" },
  { id: "noite", nome: "Preto e dourado", p: "#141414", d: "#c9a227", claro: "#f6f4ef", suave: "#faf6ea", suaveBorda: "#e9dcae", suaveTexto: "#8a6d12", titulo: '"Cormorant Garamond",Georgia,serif', fonteUrl: "family=Cormorant+Garamond:wght@600;700", textoSobreD: "#141414" },
  { id: "salvia", nome: "Verde sálvia", p: "#1f3d33", d: "#c08b5c", claro: "#f2f5f2", suave: "#f7efe6", suaveBorda: "#e6cdb2", suaveTexto: "#8a5a2f", titulo: '"DM Serif Display",Georgia,serif', fonteUrl: "family=DM+Serif+Display", textoSobreD: "#1f2a24" },
  { id: "terracota", nome: "Terracota", p: "#5b2a1d", d: "#e3894a", claro: "#fbf5f0", suave: "#fdf0e4", suaveBorda: "#f3c9a6", suaveTexto: "#9a4a17", titulo: '"Fraunces",Georgia,serif', fonteUrl: "family=Fraunces:opsz,wght@9..144,600;9..144,700", textoSobreD: "#2b130c" },
  { id: "minimal", nome: "Minimalista", p: "#1f2937", d: "#2563eb", claro: "#f4f5f7", suave: "#eef4ff", suaveBorda: "#c7d8fb", suaveTexto: "#1d4ed8", titulo: 'Inter,"Segoe UI",Arial,sans-serif', fonteUrl: "", textoSobreD: "#ffffff" },
];
export const temaPorId = (id?: string) => TEMAS.find((t) => t.id === id) || TEMAS[0];
// cores do tema em uso (trocadas a cada PDF)
let AZUL = TEMAS[0].p;
let AMBAR = TEMAS[0].d;
const rgba = (hex: string, a: number) => {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

// ---------- fotos: tira as faixas (pretas/brancas) e descobre a orientação ----------
export type FotoPronta = { src: string; w: number; h: number; orient: "retrato" | "paisagem" | "quadrada"; fundo?: string };
const fotoMaior = (u: string) => u.replace("/img/xlg/", "/img/1280x/").replace("/img/med/", "/img/1280x/");
function carregarImg(u: string, cors: boolean) {
  return new Promise<HTMLImageElement | null>((res) => {
    const i = new Image();
    if (cors) i.crossOrigin = "anonymous";
    const fim = setTimeout(() => res(null), 15000);
    i.onload = () => { clearTimeout(fim); res(i); };
    i.onerror = () => { clearTimeout(fim); res(null); };
    i.src = u;
  });
}
const orientDe = (w: number, h: number): FotoPronta["orient"] => (w / h < 0.9 ? "retrato" : w / h > 1.15 ? "paisagem" : "quadrada");
/** Recorta as faixas lisas das laterais/topo (comuns em foto tirada em pé e publicada deitada). */
function recortar(img: HTMLImageElement): FotoPronta | null {
  try {
    const W = img.naturalWidth, H = img.naturalHeight;
    const esc = Math.min(1, 1600 / Math.max(W, H));
    const cv = document.createElement("canvas");
    cv.width = Math.round(W * esc);
    cv.height = Math.round(H * esc);
    const cx = cv.getContext("2d", { willReadFrequently: true })!;
    cx.drawImage(img, 0, 0, cv.width, cv.height);
    const { data } = cx.getImageData(0, 0, cv.width, cv.height);
    const w = cv.width, h = cv.height;
    const lum = (x: number, y: number) => { const k = (y * w + x) * 4; return 0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2]; };
    // faixa = linha/coluna lisa E quase preta ou quase branca (parede, teto e piso lisos NÃO são faixa)
    const lisa = (vals: number[]) => { const m = vals.reduce((s, v) => s + v, 0) / vals.length; const dp = Math.sqrt(vals.reduce((s, v) => s + (v - m) * (v - m), 0) / vals.length); return dp < 4 && (m < 22 || m > 246); };
    const col = (x: number) => { const v: number[] = []; for (let y = 0; y < h; y += 6) v.push(lum(x, y)); return v; };
    const lin = (y: number) => { const v: number[] = []; for (let x = 0; x < w; x += 6) v.push(lum(x, y)); return v; };
    let x0 = 0, x1 = w - 1, y0 = 0, y1 = h - 1;
    while (x0 < w * 0.22 && lisa(col(x0))) x0 += 2;
    while (x1 > w * 0.78 && lisa(col(x1))) x1 -= 2;
    while (y0 < h * 0.22 && lisa(lin(y0))) y0 += 2;
    while (y1 > h * 0.78 && lisa(lin(y1))) y1 -= 2;
    // só recorta faixas de verdade (mais de 3% do lado)
    if (x0 < w * 0.03) x0 = 0;
    if (w - 1 - x1 < w * 0.03) x1 = w - 1;
    if (y0 < h * 0.03) y0 = 0;
    if (h - 1 - y1 < h * 0.03) y1 = h - 1;
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    const out = document.createElement("canvas");
    out.width = cw;
    out.height = ch;
    out.getContext("2d")!.drawImage(cv, x0, y0, cw, ch, 0, 0, cw, ch);
    // fundo desfocado da própria foto: preenche a moldura quando a foto não tem o mesmo formato (nada é cortado)
    let fundo: string | undefined;
    try {
      const fc = document.createElement("canvas");
      fc.width = 96; fc.height = Math.max(1, Math.round((96 * ch) / cw));
      const g = fc.getContext("2d")!;
      g.filter = "blur(5px) saturate(.9) brightness(.92)";
      g.drawImage(out, -8, -8, fc.width + 16, fc.height + 16);
      fundo = fc.toDataURL("image/jpeg", 0.7);
    } catch { /* sem fundo */ }
    return { src: out.toDataURL("image/jpeg", 0.86), w: cw, h: ch, orient: orientDe(cw, ch), fundo };
  } catch {
    return null; // a imagem não deixa ler os pixels: usa como está
  }
}
export async function prepararFotos(urls: string[], aoProgresso?: (feitas: number, total: number) => void) {
  const mapa = new Map<string, FotoPronta>();
  let feitas = 0;
  const fila = [...urls];
  const trabalhar = async () => {
    while (fila.length) {
      const u = fila.shift()!;
      const grande = fotoMaior(u);
      let pronta: FotoPronta | null = null;
      const comCors = (await carregarImg(grande, true)) || (grande !== u ? await carregarImg(u, true) : null);
      if (comCors) pronta = recortar(comCors);
      if (!pronta && !u.startsWith("data:")) {
        // portal sem CORS (ex.: fotos da Órulo): busca a foto pelo servidor do Inmovya
        try {
          const { data } = await supabase.functions.invoke("ler-anuncio", { body: { proxy: grande } });
          const viaProxy = data?.dataUrl ? await carregarImg(data.dataUrl, false) : null;
          if (viaProxy) pronta = recortar(viaProxy);
        } catch { /* segue */ }
      }
      if (!pronta) {
        const semCors = (await carregarImg(grande, false)) || (await carregarImg(u, false));
        if (semCors) pronta = { src: semCors.src, w: semCors.naturalWidth, h: semCors.naturalHeight, orient: orientDe(semCors.naturalWidth, semCors.naturalHeight) };
      }
      mapa.set(u, pronta || { src: u, w: 4, h: 3, orient: "paisagem" });
      aoProgresso?.(++feitas, urls.length);
    }
  };
  await Promise.all([trabalhar(), trabalhar(), trabalhar(), trabalhar()]);
  return mapa;
}

// ---------- sua foto do WhatsApp ----------
const CHAVE_FOTO = "inmovya.apresentacao.minhaFoto";
const CHAVE_FOTO_MANUAL = "inmovya.apresentacao.minhaFotoManual";
export const fotoManual = () => { try { return localStorage.getItem(CHAVE_FOTO_MANUAL); } catch { return null; } };
export const salvarFotoManual = (f: string | null) => { try { f ? localStorage.setItem(CHAVE_FOTO_MANUAL, f) : localStorage.removeItem(CHAVE_FOTO_MANUAL); } catch { /* cheio */ } };
export const ultimaFotoWhatsApp = () => { try { return localStorage.getItem(CHAVE_FOTO); } catch { return null; } };
/** Foto escolhida do computador, reduzida para 320 px (quadrada). */
export function lerFotoDoArquivo(arq: File): Promise<string> {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(arq);
    const i = new Image();
    i.onload = () => {
      const lado = 320, esc = Math.max(lado / i.width, lado / i.height);
      const cv = document.createElement("canvas");
      cv.width = lado; cv.height = lado;
      cv.getContext("2d")!.drawImage(i, (lado - i.width * esc) / 2, (lado - i.height * esc) / 2, i.width * esc, i.height * esc);
      URL.revokeObjectURL(url);
      res(cv.toDataURL("image/jpeg", 0.88));
    };
    i.onerror = () => rej(new Error("Não consegui abrir essa imagem."));
    i.src = url;
  });
}
const telefoneWA = (fone?: string) => { const d = String(fone || "").replace(/\D/g, ""); return d.length >= 10 && d.length <= 11 ? `55${d}` : d; };
/** Sua foto do WhatsApp agora (null = não achou; aí usa a escolhida do computador ou a última puxada). */
export function pedirMinhaFoto(telefone?: string): Promise<string | null> {
  return new Promise((resolve) => {
    const token = crypto.randomUUID();
    const fim = window.setTimeout(() => { window.removeEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener); resolve(null); }, 12000);
    const ouvir = (ev: CustomEvent) => {
      if (ev.detail?.token !== token) return;
      window.clearTimeout(fim);
      window.removeEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
      const foto = ev.detail?.ok ? (ev.detail.conversas || [])[0]?.foto : null;
      if (foto) try { localStorage.setItem(CHAVE_FOTO, foto); } catch { /* cheio */ }
      resolve(foto || null);
    };
    window.addEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
    window.dispatchEvent(new CustomEvent("INMOVYA_LER_CONVERSAS", { detail: { token, args: { modo: "minha_foto", telefone: telefoneWA(telefone) } } }));
  });
}
const esc = (t: unknown) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const p2 = (v: number) => `${(Number.isFinite(v) ? v : 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const p1 = (v: number) => `${(Number.isFinite(v) ? v : 0).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const anos = (v: number) => (Number.isFinite(v) && v > 0 ? plTxt(Math.round(v * 10) / 10, "ano", "anos") : "—");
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

const ICONE_WA = `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.5l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.4.8 3.2.7a2.8 2.8 0 0 0 1.8-1.3 2.3 2.3 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3Z"/></svg>`;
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
    { r: "ITBI + cartório", v: c.investimento.custosCompra, cor: AMBAR },
    { r: "Deixar pronto", v: o.reforma || 0, cor: "#9aa1a8" },
  ].filter((p) => p.v > 0);
  const tot = partes.reduce((s, p) => s + p.v, 0) || 1;
  return `<div class="pilha">${partes.map((p) => `<span style="width:${((100 * p.v) / tot).toFixed(2)}%;background:${p.cor}"></span>`).join("")}</div>
    <div class="legenda">${partes.map((p) => `<span><i style="background:${p.cor}"></i>${esc(p.r)} <b>${brl0(p.v)}</b></span>`).join("")}</div>`;
}

export function htmlApresentacao(a: Anuncio, o: Opcoes, prontas?: Map<string, FotoPronta>, extra: { previa?: boolean } = {}) {
  // numera páginas e seções na ordem em que aparecem (a ordem muda entre investimento e moradia)
  let np = 0, ns = 0;
  return montarHtml(a, o, prontas, extra)
    .replace(/<span class="num">\d+<\/span>/g, () => `<span class="num">${String(++np).padStart(2, "0")}</span>`)
    .replace(/<em><i>\d+<\/i>/g, () => `<em><i>${String(++ns).padStart(2, "0")}</i>`);
}
function montarHtml(a: Anuncio, o: Opcoes, prontas?: Map<string, FotoPronta>, extra: { previa?: boolean } = {}) {
  const T = temaPorId(o.tema);
  AZUL = T.p;
  AMBAR = T.d;
  const c = calcular(a, o);
  const fotos = o.fotosEscolhidas.filter(Boolean);
  const info = (u: string): FotoPronta => prontas?.get(u) || { src: u, w: 4, h: 3, orient: "paisagem" };
  const src = (u: string) => info(u).src;
  const ehRetrato = (u: string) => info(u).orient === "retrato";
  // foto inteira na moldura: se o formato da foto for bem diferente do da moldura, mostra a foto toda
  // (contain) sobre um fundo desfocado dela mesma, em vez de cortar; se for parecido, preenche normalmente
  const bg = (u: string, moldura?: number, limite = 0.12) => {
    const f = info(u);
    if (moldura && f.w > 4 && f.h > 4) {
      const r = f.w / f.h, corte = 1 - Math.min(r / moldura, moldura / r);
      if (corte < limite || !f.fundo) return `background-image:${urlCss(f.src)}`;
    }
    if (f.fundo) return `background-image:${urlCss(f.src)},${urlCss(f.fundo)};background-size:contain,cover;background-position:center,center;background-repeat:no-repeat,no-repeat`;
    return `background-image:${urlCss(f.src)}`;
  };
  const capa = fotos[0] || "";
  // fotos de abertura das seções e o resto vai para a galeria (cada uma onde o formato dela encaixa)
  const resto = fotos.slice(1);
  const tirar = (cond: (u: string) => boolean) => { const i = resto.findIndex(cond); return i >= 0 ? resto.splice(i, 1)[0] : ""; };
  const heroImovel = resto.length >= 4 ? tirar(ehRetrato) || tirar(() => true) : "";
  const cartaRetrato = !!heroImovel && ehRetrato(heroImovel);
  const heroFinal = resto.length >= 4 ? tirar((u) => !ehRetrato(u)) || tirar(() => true) : capa;
  const legenda = (u: string) => a.fotos.find((f) => f.url === u)?.legenda || "";
  const local = [a.bairro, a.cidade && a.uf ? `${a.cidade} – ${a.uf}` : a.cidade].filter(Boolean).join(" · ");
  const titulo = tituloLimpo(a.titulo) || (a.tipo ? `${a.tipo}${a.bairro ? ` ${noLugar(a.bairro)}` : ""}` : "") || "Imóvel selecionado";
  const hoje = new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });
  const inv = c.investimento, fin = c.financiamento;
  const grupos = PERTO_ORDEM.map((t) => ({ t: t || "Outros", itens: a.perto.filter((p) => (p.tipo || "") === t) })).filter((g) => g.itens.length);
  const assinatura = [o.corretorNome, o.corretorEmpresa, o.corretorCreci ? `CRECI ${o.corretorCreci}` : ""].filter(Boolean).join(" · ");
  let pag = 0;
  // faixa de foto que ocupa o espaço que sobra no fim da página (vai girando pelas fotos escolhidas)
  const deitadas = fotos.slice(1).filter((u) => !ehRetrato(u));
  const paraFaixa = deitadas.length ? deitadas : fotos.length ? fotos : [];
  let nFaixa = 0;
  // sem foto para "tapar buraco": o espaço que sobra fica em branco (a nota de rodapé desce para o pé da página)
  const faixa = () => (paraFaixa.length && nFaixa < 0 ? `<div class="banda"><i style="background-image:${urlCss(src(paraFaixa[0]))}"></i></div>` : "");
  // as edições são guardadas com o endereço original das fotos (não com a foto inteira): aqui volta a foto preparada
  const fotosDaEdicao = (h: string) => {
    let t = h;
    prontas?.forEach((f, u) => {
      if (f.fundo) t = t.split(`__fundo__:${u}`).join(f.fundo);
      if (f.src !== u) t = t.split(`__foto__:${u}`).join(f.src);
    });
    return t.replace(/__fundo__:(.*?)(?=&quot;|"|\))/g, "$1").replace(/__foto__:(.*?)(?=&quot;|"|\))/g, "$1");
  };
  const contaIds: Record<string, number> = {};
  let ultimaBase = "", ultimoNome = "";
  const slug = (t: string) => semAc(t).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "pagina";
  const ocultas = new Set(o.ocultas || []);
  const pagina = (conteudo: string, classe = "", cabecalho = true, comFaixa = false, idFixo?: string): string => {
    // identificação estável de cada página (para ocultar, escrever ou pôr uma página nova depois dela)
    const k = /<em>(?:<i>[^<]*<\/i>)?([^<]+)<\/em>([^<]*)/.exec(conteudo);
    const base = idFixo || (/\bcapa\b/.test(classe) ? "capa" : /\bfim\b/.test(classe) ? "fim" : conteudo.includes('class="carta') ? "carta" : k ? slug(k[1]) : ultimaBase || "pagina");
    contaIds[base] = (contaIds[base] || 0) + 1;
    const id = idFixo || (contaIds[base] > 1 ? `${base}-${contaIds[base]}` : base);
    const nome = /\bcapa\b/.test(classe) ? "Capa" : /\bfim\b/.test(classe) ? "Fechamento" : base === "carta" ? "Carta de abertura" : k ? `${k[1].trim()}${k[2].trim() ? `: ${k[2].trim()}` : ""}` : `${ultimoNome || "Página"} (continuação)`;
    if (!idFixo && k) { ultimaBase = base; ultimoNome = nome; }
    if (!idFixo && !k && !ultimaBase) { ultimaBase = base; ultimoNome = nome; }
    const depois = (o.novas || []).filter((n) => n.depois === id).map((n) => paginaNova(n)).join("");
    if (ocultas.has(id)) return depois;
    pag++;
    const nota = o.notas?.[id]?.trim() && !/\b(capa|fim)\b/.test(classe) ? `<div class="nota-corretor">${o.notas[id].trim().split(/\n+/).map((l) => `<p>${esc(l)}</p>`).join("")}</div>` : "";
    // página editada à mão: o que o corretor deixou na prévia entra no lugar do conteúdo gerado
    const editado = o.edicoes?.[id];
    const miolo = editado ? fotosDaEdicao(editado) : `${conteudo}${nota}${comFaixa ? faixa() : ""}`;
    return `<section class="pagina ${classe}${editado ? " editada" : ""}" data-id="${esc(id)}" data-nome="${esc(nome)}">${cabecalho ? `<header class="topo"><span><i class="ponto"></i>${esc(titulo)}</span><span class="num">${String(pag).padStart(2, "0")}</span></header>` : ""}${miolo}<footer class="rodape"><span>${esc(assinatura)}</span><span>${esc(o.corretorFone)}</span></footer></section>${depois}`;
  };
  // página criada pelo corretor: título, texto e (se quiser) uma imagem inteira
  const paginaNova = (n: PaginaNova): string => pagina(
    `${secao("Destaque", esc(n.titulo || "Sem título"))}${n.texto ? `<div class="pn-texto">${n.texto.split(/\n+/).map((l) => `<p>${esc(l)}</p>`).join("")}</div>` : ""}${n.imagem ? `<div class="planta-cheia pn-img" style="background-image:${urlCss(src(n.imagem))}"></div>` : ""}`,
    "nova",
    true,
    false,
    n.id,
  );
  let nSecao = 0;
  const secao = (kicker: string, tituloSecao: string, mt = false) => `<h2 class="secao${mt ? " mt" : ""}"><em><i>${String(++nSecao).padStart(2, "0")}</i>${kicker}</em>${tituloSecao}</h2>`;
  const fig = (u: string, cls = "") => `<figure class="${cls}" style="${bg(u)}">${legenda(u) ? `<figcaption>${esc(legenda(u))}</figcaption>` : ""}</figure>`;

  // ---- capa
  const destaques = [
    a.area ? [ic("area", "#fff"), a.area.toLocaleString("pt-BR", { maximumFractionDigits: 2 }), "m²"] : null,
    a.quartos != null ? [ic("quarto", "#fff"), `${a.quartos}`, a.quartos === 1 ? "quarto" : "quartos"] : null,
    a.suites ? [ic("suite", "#fff"), `${a.suites}`, a.suites === 1 ? "suíte" : "suítes"] : null,
    a.vagas != null ? [ic("vaga", "#fff"), `${a.vagas}`, a.vagas === 1 ? "vaga" : "vagas"] : null,
  ].filter(Boolean) as string[][];
  // capa como capa de livro: foto em cima, painel na cor do tema embaixo, título grande, "autor" = o corretor, lombada na lateral
  const specsCapa = [
    a.area ? `${a.area.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} m²` : "",
    a.quartos != null && a.quartos > 0 ? plural(a.quartos, "quarto", "quartos") : "",
    a.suites ? plural(a.suites, "suíte", "suítes") : "",
    a.vagas != null ? (a.vagas ? plural(a.vagas, "vaga", "vagas") : "sem vaga") : "",
    entregaFutura(a) ? `entrega ${a.entrega}` : "",
  ].filter(Boolean);
  const tamTitulo = titulo.length > 46 ? "t-p" : titulo.length > 30 ? "t-m" : "t-g";
  const capaHtml = pagina(
    `<div class="livro-foto" style="${bg(capa, 210 / 187, 0.3)}"></div>
     <div class="livro-topo">${o.cliente ? `<span>Preparado para ${esc(o.cliente)}</span>` : "<span></span>"}<span>${esc(hoje)}</span></div>
     <div class="livro-lombada"></div>
     <div class="livro-painel">
       <div class="livro-local">${esc(local)}</div>
       <h1 class="livro-titulo ${tamTitulo}">${esc(titulo)}</h1>
       <div class="livro-pe">
         <div class="livro-autor"><span>Uma seleção de</span><b>${esc(o.corretorNome || "")}</b></div>
         <div class="livro-preco">${a.preco ? `<b>${brl0(a.preco)}</b>` : ""}${specsCapa.length ? `<span>${esc(specsCapa.join("  ·  "))}</span>` : ""}</div>
       </div>
     </div>`,
    "capa livro",
    false,
  );

  // ---- carta de abertura
  const cartaHtml = pagina(
    `<div class="carta ${cartaRetrato ? "" : "deitada"}">
       <div class="carta-foto" style="${bg(heroImovel || capa, cartaRetrato ? 72 / 235 : 176 / 118)}"></div>
       <div class="carta-txt">
         <div class="selo-t">Uma seleção para você</div>
         <h2 class="grande">${o.cliente ? `Olá, ${esc(primeiroNome(o.cliente))}.` : "Olá!"}</h2>
         <p class="lead"><span class="aspas">“</span>${esc(o.abertura)}</p>
         <div class="resumo">
           ${a.preco ? `<div><span>Valor</span><b>${brl0(a.preco)}</b></div>` : ""}
           ${c.custoMes ? `<div><span>Custo fixo/mês</span><b>${brl0(c.custoMes)}</b></div>` : ""}
           ${o.objetivo === "investimento" && o.aluguel ? `<div><span>${(o.aluguelFonte || "") === "mercado" ? "Aluguel de mercado" : o.aluguelEstimado ? "Aluguel de referência" : "Aluguel anunciado"}</span><b>${brl0(o.aluguel)}</b></div>` : ""}
           ${entregaFutura(a) ? `<div><span>Entrega prevista</span><b>${esc(primeiraMaiuscula(a.entrega!))}</b></div>` : a.preco && a.area ? `<div><span>Preço por m²</span><b>${brl0(a.preco / a.area)}</b></div>` : ""}
         </div>
         <div class="corretor">${o.corretorFoto ? `<div class="avatar foto" style="background-image:url(&quot;${o.corretorFoto}&quot;)"></div>` : `<div class="avatar">${esc((o.corretorNome || "?").trim().charAt(0))}</div>`}<div><b>${esc(o.corretorNome)}</b>${o.corretorEmpresa ? `<br><span>${esc(o.corretorEmpresa)}</span>` : ""}<br><span>${esc(o.corretorFone)}</span></div></div>
       </div>
     </div>`,
  );

  // ---- galeria: cada página junta fotos do mesmo formato (em pé com em pé, deitada com deitada)
  const emPe = resto.filter(ehRetrato);
  const deitadasG = resto.filter((u) => !ehRetrato(u));
  const paginasG: { cls: string; fotos: string[] }[] = [];
  let alterna = 0;
  while (emPe.length || deitadasG.length) {
    if (emPe.length >= 2) paginasG.push({ cls: "r2", fotos: emPe.splice(0, 2) });
    else if (emPe.length === 1 && deitadasG.length >= 2) paginasG.push({ cls: "r1l2", fotos: [emPe.shift()!, ...deitadasG.splice(0, 2)] });
    else if (emPe.length === 1) paginasG.push({ cls: deitadasG.length ? "r1l1" : "r1", fotos: [emPe.shift()!, ...deitadasG.splice(0, 1)] });
    else {
      const qt = Math.min(alterna++ % 2 ? 4 : 3, deitadasG.length);
      const fs = deitadasG.splice(0, qt);
      paginasG.push({ cls: fs.length === 1 ? "m1" : fs.length === 2 ? "m2" : fs.length === 3 ? "m3" : "m4", fotos: fs });
    }
  }
  const paginasGaleria = paginasG.map((gr, gi) =>
    pagina(`${gi === 0 ? secao("Galeria", "Cada detalhe") : ""}<div class="mosaico ${gr.cls}${gi === 0 ? "" : " cheio"}">${gr.fotos.map((u, j) => fig(u, `f${j}`)).join("")}</div>`),
  );

  // ---- o imóvel
  const ficha = [
    ["area", "Área útil", a.area ? `${a.area.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} m²` : ""],
    ["quarto", "Quartos", a.quartos != null ? String(a.quartos) : ""],
    ["suite", "Suítes", a.suites ? String(a.suites) : ""],
    ["banho", "Banheiros", a.banheiros != null ? String(a.banheiros) : ""],
    ["vaga", "Vagas", a.vagas != null ? String(a.vagas) : ""],
    ["andar", "Andar", a.andar ? a.andar.replace(/^entre o /, "") : ""],
  ].filter(([, , v]) => v);
  const lista = (itens: string[]) => (itens.length ? `<ul class="checks">${itens.map((t) => `<li>${ic("check", AMBAR, 15)}<span>${esc(t)}</span></li>`).join("")}</ul>` : `<p class="cinza">—</p>`);
  // mapa da região: só o bairro (círculo aproximado), nunca o endereço
  const mapaHtml = (() => {
    const ct = a.centro;
    if (!ct || !Number.isFinite(ct.lat) || !Number.isFinite(ct.lon)) return "";
    const z = 15, n = 2 ** z, rad = (ct.lat * Math.PI) / 180;
    const xf = ((ct.lon + 180) / 360) * n, yf = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
    const tx = Math.floor(xf), ty = Math.floor(yf), fx = xf - tx, fy = yf - ty;
    const tiles: string[] = [];
    for (let dy = -2; dy <= 2; dy++) for (let dx = -3; dx <= 3; dx++) {
      const x = tx + dx, y = ty + dy;
      tiles.push(`<i style="left:calc(50% + ${((dx - fx) * 256).toFixed(1)}px);top:calc(50% + ${((dy - fy) * 256).toFixed(1)}px);background-image:url(&quot;https://tile.openstreetmap.org/${z}/${x}/${y}.png&quot;)"></i>`);
    }
    const mPorPx = (156543.03 * Math.cos(rad)) / n;
    const raio = Math.round(500 / mPorPx);
    return `<div class="mapa"><div class="mapa-in">${tiles.join("")}<span class="mapa-area" style="width:${raio * 2}px;height:${raio * 2}px"></span><span class="mapa-rot">${esc(a.bairro)}</span><span class="mapa-cred">© colaboradores do OpenStreetMap</span></div></div>`;
  })();
  const temLocal = !!(grupos.length || mapaHtml || a.pertoMetro);
  // valores: o que o anúncio traz + dados de mercado já pesquisados (nada de "—")
  const celulas: string[] = [];
  if (a.preco) celulas.push(`<div class="n-grande"><span>Valor de venda</span><b>${brl0(a.preco)}</b>${a.area ? `<small>${brl0(a.preco / a.area)} por m²</small>` : ""}</div>`);
  if (a.condominio) celulas.push(`<div><span>Condomínio</span><b>${brl0(a.condominio)}</b><small>por mês</small></div>`);
  if (a.iptu) celulas.push(`<div><span>IPTU</span><b>${brl0(a.iptu)}</b><small>por mês</small></div>`);
  if (a.condominio || a.iptu) celulas.push(`<div class="n-escuro"><span>Custo fixo</span><b>${brl0(c.custoMes)}</b><small>por mês</small></div>`);
  if (entregaFutura(a)) celulas.push(`<div class="n-escuro"><span>Entrega prevista</span><b>${esc(primeiraMaiuscula(a.entrega!))}</b><small>${esc(a.etapa && !/pronto/i.test(a.etapa) ? a.etapa : "na planta")}</small></div>`);
  if (celulas.length < 4 && a.mercado?.m2Medio) celulas.push(`<div><span>Média da região</span><b>${brl0(a.mercado.m2Medio)}</b><small>por m², imóveis parecidos</small></div>`);
  if (celulas.length < 4 && a.mercado?.aluguelP50) celulas.push(`<div><span>Aluguel típico</span><b>${brl0(a.mercado.aluguelP50)}</b><small>por mês na região</small></div>`);
  if (celulas.length < 4 && a.tabela?.precoMax && a.tabela.precoMax > (a.preco || 0)) celulas.push(`<div><span>Unidades até</span><b>${brl0(a.tabela.precoMax)}</b><small>tabela de ${esc(a.tabela.mes)}</small></div>`);
  if (celulas.length < 4 && o.objetivo === "investimento" && o.aluguel) celulas.push(`<div class="n-escuro"><span>Aluguel de referência</span><b>${brl0(o.aluguel)}</b><small>por mês</small></div>`);
  const valoresBloco = (mt: boolean) => (celulas.length ? `${secao("Valores", "Quanto custa", mt)}<div class="numeros n${celulas.length}">${celulas.join("")}</div>` : "");
  const localBloco = (mt: boolean) => !temLocal ? "" : `${secao("Localização", a.bairro ? esc(a.bairro) : "A região", mt)}
     ${a.pertoMetro ? `<div class="pilula">${ic("metro", AZUL, 18)} Perto do metrô</div>` : ""}
     ${grupos.length ? `<div class="perto">${grupos.map((gr) => `<div class="card-perto"><div class="cp-t">${esc(gr.t)}</div>${gr.itens.slice(0, 3).map((p) => `<div class="cp-i">${esc(p.nome)}</div>`).join("")}</div>`).join("")}</div>` : ""}`;
  // ---- diagramação: o imóvel, os valores, a tabela, as plantas e a localização entram em sequência e cada
  // página recebe o que couber (alturas aproximadas em mm) — nada de página quase vazia
  const CABE = 246;
  const linhasDesc = a.descricao ? Math.ceil(limparDescricao(a.descricao).length / 92) : 0;
  const nItens = Math.max(Math.min(12, a.comodidades.length), Math.min(12, a.lazer.length));
  type Bloco = { html: (primeiro: boolean) => string; h: number; flex?: boolean };
  const blocos: Bloco[] = [];
  blocos.push({
    h: 30 + 24 + (linhasDesc ? 10 + linhasDesc * 7 : 0) + (nItens ? 22 + nItens * 7.5 : 0),
    html: (pr) => `${secao("O imóvel", `${esc(a.tipo || "Imóvel")}${a.bairro ? ` ${esc(noLugar(a.bairro))}` : ""}`, !pr)}
     <div class="ficha">${ficha.map(([i, r, v]) => `<div><span class="bola">${ic(i, AZUL, 22)}</span><b>${esc(v)}</b><span>${esc(r)}</span></div>`).join("")}</div>
     ${a.descricao ? `<blockquote>${esc(limparDescricao(a.descricao))}</blockquote>` : ""}
     ${a.comodidades.length || a.lazer.length ? `<div class="duas">
       ${a.comodidades.length ? `<div class="bloco"><h3>No apartamento</h3>${lista(a.comodidades.slice(0, 12))}</div>` : ""}
       ${a.lazer.length ? `<div class="bloco"><h3>No condomínio</h3>${lista(a.lazer.slice(0, 12))}</div>` : ""}
     </div>` : ""}`,
  });
  // empreendimento com tabela: a tabela já mostra valor e m²; o bloco de valores só entra se tiver condomínio/IPTU
  const tabelaCobreValores = !!(a.tabela?.plantas?.length) && !a.condominio && !a.iptu;
  if (celulas.length && !tabelaCobreValores) blocos.push({ h: 54, html: (pr) => valoresBloco(!pr) });

  // plantas e valores (empreendimento da Órulo): tabela do mês completa + cada planta inteira
  const tb = a.tabela;
  const m2txt = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} m²`;
  const faixaArea = (l: LinhaPlanta) => (Math.abs(l.areaMax - l.areaMin) < 0.5 ? m2txt(l.areaMin) : `${m2txt(l.areaMin)} a ${m2txt(l.areaMax)}`);
  const descPlanta = (l: LinhaPlanta) => (/studio/i.test(l.tipo) ? "Studio" : [l.quartos != null ? plural(l.quartos, "dorm.", "dorms.") : l.tipo, l.suites ? plural(l.suites, "suíte", "suítes") : "", l.vagas ? plural(l.vagas, "vaga", "vagas") : "sem vaga"].filter(Boolean).join(" · "));
  if (tb && tb.plantas.length) {
    const linhasPorPag = 11;
    for (let i = 0; i < tb.plantas.length; i += linhasPorPag) {
      const ls = tb.plantas.slice(i, i + linhasPorPag), pi = i / linhasPorPag;
      const umValor = tb.precoMax - tb.precoMin < 1000;
      blocos.push({
        h: (pi === 0 ? 66 : 0) + 14 + ls.length * 12 + 14,
        html: (pr) => `${pi === 0 ? `${secao("Plantas e valores", `Tabela de ${esc(tb.mes)}`, !pr)}
           <div class="numeros">
             <div class="n-grande"><span>Valor médio das unidades</span><b>${brl0(tb.precoMedio)}</b><small>tabela de ${esc(tb.mes)}</small></div>
             <div><span>Preço médio por m²</span><b>${brl0(tb.m2Medio)}</b><small>área privativa</small></div>
             <div><span>${umValor ? "Valor de tabela" : "Faixa de valores"}</span><b>${umValor ? k(tb.precoMin) : `${k(tb.precoMin)} a ${k(tb.precoMax)}`}</b><small>preço cheio</small></div>
             <div class="n-escuro"><span>Disponíveis</span><b>${tb.disponiveis}</b><small>${tb.disponiveis === 1 ? "unidade" : "unidades"}</small></div>
           </div>` : ""}
           <table class="tab-plantas">
             <thead><tr><th>Planta</th><th>Metragem</th><th>A partir de</th><th>Valor médio</th><th>Por m²</th><th>Disp.</th></tr></thead>
             <tbody>${ls.map((l) => `<tr><td><b>${esc(descPlanta(l))}</b>${l.banheiros ? `<small>${plural(l.banheiros, "banheiro", "banheiros")}</small>` : ""}</td><td>${faixaArea(l)}</td><td>${brl0(l.precoMin)}</td><td><b>${brl0(l.precoMedio)}</b></td><td>${brl0(l.precoMedio / ((l.areaMin + l.areaMax) / 2 || 1))}</td><td>${l.disponiveis}${l.total ? `<small>de ${l.total}</small>` : ""}</td></tr>`).join("")}</tbody>
           </table>
           <p class="nota tab-nota">Valores da tabela de ${esc(tb.mes)}, sujeitos a alteração pela incorporadora.</p>`,
      });
    }
  }
  const soPlantas = (a.plantas || []).filter((p) => p.tipo !== "implantacao");
  const nPl = soPlantas.length;
  (a.plantas || []).forEach((p) => blocos.push({
    h: 105, flex: true,
    html: (pr) => p.tipo === "implantacao"
      ? `<h2 class="secao${pr ? "" : " mt"}"><em>O condomínio visto de cima</em>${esc(p.legenda || "Implantação")}</h2><div class="planta-cheia" style="background-image:${urlCss(src(p.url))}"></div>`
      : `<h2 class="secao${pr ? "" : " mt"}"><em>Planta ${soPlantas.indexOf(p) + 1} de ${nPl}</em>${esc(p.legenda || "Planta")}</h2><div class="planta-cheia" style="background-image:${urlCss(src(p.url))}"></div>`,
  }));
  if (temLocal) blocos.push({ h: 30 + (a.pertoMetro ? 9 : 0) + Math.ceil(grupos.length / 3) * 24, html: (pr) => localBloco(!pr) });
  if (mapaHtml) blocos.push({ h: 80, flex: true, html: () => mapaHtml });
  // empacota em páginas
  const paginasMiolo: string[][] = [];
  let atual: string[] = [], usado = 0;
  const fecha = () => { if (atual.length) paginasMiolo.push(atual); atual = []; usado = 0; };
  for (const b of blocos) {
    if (b.flex) {
      if (atual.length && CABE - usado < b.h) fecha();
      atual.push(b.html(!atual.length));
      fecha(); // o bloco que estica (mapa, planta) ocupa o resto da página
      continue;
    }
    if (atual.length && usado + b.h > CABE) fecha();
    atual.push(b.html(!atual.length));
    usado += b.h;
  }
  fecha();
  const imovelHtml = paginasMiolo.map((pg) => pagina(pg.join(""))).join("");
  const regiaoHtml = "", tabelaHtml = "", plantasImgHtml = "";

  // ---- valores + região
  // ---- investimento
  const mAl = aluguelDeMercado(a);
  const fonteAl = o.aluguelFonte || (a.aluguel && o.aluguel === a.aluguel ? "anuncio" : o.aluguelEstimado ? "referencia" : "anuncio");
  const invHtml = pagina(
    `${secao(o.objetivo === "moradia" ? "Se um dia quiser alugar" : "Investimento", "O que o imóvel rende")}
     <div class="inv-topo">
       <div class="anel">${anel(inv.liquidoPct, o.refMensal)}<div class="anel-ref">Sua referência: <b>${p2(o.refMensal)}</b> a.m.</div></div>
       <div class="kpis">
         <div><span>${fonteAl === "mercado" ? "Aluguel de mercado" : fonteAl === "anuncio" ? "Aluguel anunciado" : fonteAl === "manual" ? "Aluguel estimado" : "Aluguel de referência"}</span><b>${brl0(o.aluguel)}</b><small>${fonteAl === "mercado" ? "por mês · comparativo de aluguel" : `por mês (${p2(a.preco ? (o.aluguel / a.preco) * 100 : 0)} do valor)`}</small></div>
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
     ${mAl?.faixa && a.preco ? `<div class="faixa-info verde">No comparativo de mercado, imóveis parecidos ${esc(noLugar(a.mercado!.bairro))} e na região são alugados por <b>${brl0(mAl.faixa[0])}</b> a <b>${brl0(mAl.faixa[1])}</b> ao mês, o que daria de <b>${p2((mAl.faixa[0] / a.preco) * 100)}</b> a <b>${p2((mAl.faixa[1] / a.preco) * 100)}</b> ao mês sobre o valor deste imóvel. A conta acima usa ${fonteAl === "mercado" ? "a mediana" : "o aluguel informado"}: <b>${brl0(o.aluguel)}</b>.</div>` : ""}
     <p class="nota">Valores de referência${fonteAl === "mercado" && mAl ? `; o aluguel é a ${esc(mAl.fonte)}, pesquisados em ${esc(a.mercado?.mes || "")}` : fonteAl === "referencia" ? "; o aluguel considera a referência de 1% ao mês sobre o valor do imóvel" : ""}. Com o imóvel alugado, condomínio e IPTU costumam ficar com o inquilino. Rentabilidade estimada não garante resultado futuro.</p>`,
    "",
    true,
    true,
  );

  // ---- valorização e rendimento: 3 perfis
  const perfis = projetarPerfis(a, o, c);
  const CORES_PERFIL = ["#64748b", AMBAR, "#059669"];
  const graficoPerfis = () => {
    const W = 520, H = 118, pl = 54, pr = 10, pt = 10, pb = 22;
    const todos = perfis.flatMap((p) => p.curva);
    const min = Math.min(...todos) * 0.97, max = Math.max(...todos) * 1.02;
    const x = (n: number) => pl + (n / 10) * (W - pl - pr);
    const y = (v: number) => pt + (1 - (v - min) / (max - min || 1)) * (H - pt - pb);
    const grade = [0, 0.5, 1].map((t) => { const v = min + t * (max - min); return `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="#e2e8f0"/><text x="${pl - 6}" y="${y(v) + 3}" text-anchor="end" font-size="9" fill="#94a3b8">${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} mil</text>`; }).join("");
    const eixo = [0, 5, 10].map((n) => `<text x="${x(n)}" y="${H - 6}" text-anchor="${n === 10 ? "end" : n ? "middle" : "start"}" font-size="9" fill="#94a3b8">${n ? `${n} anos` : "hoje"}</text>`).join("");
    const linhas = perfis.map((p, k) => `<polyline fill="none" stroke="${CORES_PERFIL[k]}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" points="${p.curva.map((v, n) => `${x(n).toFixed(1)},${y(v).toFixed(1)}`).join(" ")}"/><circle cx="${x(10)}" cy="${y(p.curva[10])}" r="3.2" fill="${CORES_PERFIL[k]}"/>`).join("");
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Valor do imóvel em 10 anos nos três perfis">${grade}${eixo}${linhas}</svg>`;
  };
  const cartaoPerfil = (p: (typeof perfis)[number], k: number) => `
    <div class="perfil" style="--cor:${CORES_PERFIL[k]}">
      <div class="pf-topo"><i></i><b>${esc(p.nome)}</b></div>
      <div class="pf-aluguel"><span>Aluguel</span><b>${brl0(p.aluguelMes)}</b><small>${p.aluguelPct ? `${p2(p.aluguelPct)} ao mês · ` : ""}${p.aluguelPct && p.aluguelPct >= DADOS_MERCADO.referencia ? "acima" : "abaixo"} da referência de 1%</small></div>
      <div class="pf-prem">Valoriza ${String(p.valorizacao).replace(".", ",")}% a.a. · aluguel +${String(p.reajuste).replace(".", ",")}% a.a. · ${plTxt(p.vacancia, "mês vazio", "meses vazios")} por ano</div>
      <div class="pf-bloco"><span>Em 5 anos</span>
        <div class="pf-l"><em>Imóvel vale</em><strong>${brl0(p.cinco.valor)}</strong></div>
        <div class="pf-l"><em>Aluguéis recebidos</em><strong>${brl0(p.cinco.alugueis)}</strong></div>
        <div class="pf-l pf-ganho"><em>Ganho total</em><strong>${brl0(p.cinco.ganho)}</strong></div>
      </div>
      <div class="pf-bloco"><span>Em 10 anos</span>
        <div class="pf-l"><em>Imóvel vale</em><strong>${brl0(p.dez.valor)}</strong></div>
        <div class="pf-l"><em>Aluguéis recebidos</em><strong>${brl0(p.dez.alugueis)}</strong></div>
        <div class="pf-l pf-ganho"><em>Ganho total</em><strong>${brl0(p.dez.ganho)}</strong></div>
      </div>
      <div class="pf-rende"><b>${p2(p.dez.mensalPct)}</b><small>ao mês, somando aluguel e valorização (10 anos)</small></div>
    </div>`;
  const perfisHtml = a.preco
    ? pagina(
        `${secao("Valorização e rendimento", "Três cenários para o seu dinheiro")}
     <p class="pf-intro">Referência: <b>1% ao mês</b>. Os cenários usam dados de mercado: aluguel de ${esc(perfis[0]?.fonteAluguel || "anúncios parecidos")}; valorização e reajuste pelos índices FipeZAP e IPCA. Investimento total: <b>${brl0(inv.totalInvestido)}</b>.</p>
     <div class="perfis">${perfis.map(cartaoPerfil).join("")}</div>
     <h3>Valor do imóvel ao longo de 10 anos</h3>
     <div class="grafico">${graficoPerfis()}</div>
     <div class="legenda">${perfis.map((p, k) => `<span><i style="background:${CORES_PERFIL[k]}"></i>${esc(p.nome)}</span>`).join("")}</div>
     <p class="nota fontes">Fontes (${esc(DADOS_MERCADO.quando)}): valorização: conservador = FipeZAP venda São Paulo 12 meses (+${String(DADOS_MERCADO.vendaSP12m).replace(".", ",")}%), moderado = São Paulo em 2025 (+${String(DADOS_MERCADO.vendaSP2025).replace(".", ",")}%), arrojado = Brasil em 2025 (+${String(DADOS_MERCADO.vendaBR2025).replace(".", ",")}%). Reajuste do aluguel: IPCA 12 meses (+${String(DADOS_MERCADO.ipca12m).replace(".", ",")}%), FipeZAP locação São Paulo (+${String(DADOS_MERCADO.aluguelSP12m).replace(".", ",")}%) e Brasil (+${String(DADOS_MERCADO.aluguelBR12m).replace(".", ",")}%). Aluguel: quartil de baixo, mediana e quartil de cima dos anúncios parecidos. Projeções, não promessa de resultado; sem descontar imposto de renda.</p>`,
        "",
        true,
        true,
      )
    : "";

  // ---- comparativo: anúncios parecidos (fotos dos próprios anúncios, sem link nem endereço)
  const comp = o.mostrarComparaveis === false ? [] : (a.comparaveis || []).slice(0, 6);
  const m2Este = a.preco && a.area ? a.preco / a.area : 0;
  const cartaoComp = (x: Comparavel) => `
    <div class="cmp">
      <div class="cmp-foto" style="${x.foto ? bg(x.foto) : "background-image:none"}">${x.situacao && !/^pronto$/i.test(x.situacao) ? `<span>${esc(x.situacao)}</span>` : ""}</div>
      <div class="cmp-txt">
        <b>${esc(x.titulo)}</b>
        <div class="cmp-l"><em>Valor</em><strong>${brl0(x.preco)}</strong></div>
        <div class="cmp-l"><em>Área</em><strong>${x.area ? `${Math.round(x.area)} m²` : "—"}${x.vagas != null ? ` · ${Number(x.vagas) ? plural(Number(x.vagas), "vaga", "vagas") : "sem vaga"}` : ""}${x.mobiliado === true ? " · mobiliado" : ""}</strong></div>
        <div class="cmp-l"><em>Por m²</em><strong>${x.m2 ? brl0(x.m2) : "—"}</strong></div>
        ${x.renda ? `<div class="cmp-l"><em>Aluguel</em><strong>${p2(x.renda * 100)} a.m.</strong></div>` : ""}
      </div>
    </div>`;
  const compHtml = comp.length
    ? pagina(
        `${secao("Comparativo de mercado", `Imóveis parecidos à venda ${a.bairro ? `${esc(noLugar(a.bairro))} e na região` : "na região"}`)}
     <div class="numeros">
       <div class="n-grande"><span>Este imóvel</span><b>${m2Este ? brl0(m2Este) : "—"}</b><small>por m²</small></div>
       <div><span>Média dos parecidos</span><b>${a.mercado?.m2Medio ? brl0(a.mercado.m2Medio) : "—"}</b><small>por m²</small></div>
       <div><span>Diferença</span><b>${m2Este && a.mercado?.m2Medio ? `${m2Este <= a.mercado.m2Medio ? "−" : "+"}${p1(Math.abs(m2Este / a.mercado.m2Medio - 1) * 100)}` : "—"}</b><small>${m2Este && a.mercado?.m2Medio ? (m2Este <= a.mercado.m2Medio ? "abaixo da média" : "acima da média") : ""}</small></div>
       <div class="n-escuro"><span>Aluguel na região</span><b>${a.mercado?.rendaP50 ? `${p2(a.mercado.rendaP50 * 100)}` : "—"}</b><small>ao mês (mediana)</small></div>
     </div>
     <div class="cmps n${comp.length}">${comp.map(cartaoComp).join("")}</div>
     <p class="nota">Imóveis à venda no mesmo perfil (região, tamanho e faixa de valor), pesquisados em ${esc(a.mercado?.mes || "")}. Valores pedidos, que podem mudar.</p>`,
        "",
        true,
        false,
      )
    : "";

  // ---- comparativo de aluguel: imóveis parecidos PARA ALUGAR (liga e desliga no editor)
  const alug = o.mostrarAlugueis === false ? [] : (a.alugueis || []).slice(0, 6);
  const mA = a.mercado;
  const cartaoAlug = (x: Comparavel) => `
    <div class="cmp">
      <div class="cmp-foto" style="${x.foto ? bg(x.foto) : "background-image:none"}"></div>
      <div class="cmp-txt">
        <b>${esc(x.titulo)}</b>
        <div class="cmp-l"><em>Aluguel</em><strong>${brl0(Number(x.aluguel) || 0)}/mês</strong></div>
        <div class="cmp-l"><em>Área</em><strong>${x.area ? `${Math.round(x.area)} m²` : "—"}${x.vagas != null ? ` · ${Number(x.vagas) ? plural(Number(x.vagas), "vaga", "vagas") : "sem vaga"}` : ""}${x.mobiliado === true ? " · mobiliado" : ""}</strong></div>
        <div class="cmp-l"><em>Por m²</em><strong>${x.m2 ? `${brl0(x.m2)}/mês` : "—"}</strong></div>
        ${a.preco && x.aluguel ? `<div class="cmp-l"><em>Rende sobre este</em><strong>${p2((Number(x.aluguel) / a.preco) * 100)} a.m.</strong></div>` : ""}
      </div>
    </div>`;
  const rendeMediana = a.preco && mA?.aluguelP50 ? (mA.aluguelP50 / a.preco) * 100 : 0;
  const aluguelHtml = alug.length
    ? pagina(
        `${secao("Comparativo de aluguel", `Quanto se cobra de aluguel ${a.bairro ? esc(noLugar(a.bairro)) : "na região"}`)}
     <div class="numeros">
       <div class="n-grande"><span>Aluguel típico</span><b>${mA?.aluguelP50 ? brl0(mA.aluguelP50) : "—"}</b><small>por mês (mediana)</small></div>
       <div><span>Faixa de mercado</span><b style="font-size:15px;white-space:nowrap">${mA?.aluguelP25 && mA?.aluguelP75 ? `R$ ${(mA.aluguelP25 / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}–${(mA.aluguelP75 / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : "—"}</b><small>por mês</small></div>
       <div><span>Aluguel por m²</span><b>${mA?.aluguelM2 ? brl0(mA.aluguelM2) : "—"}</b><small>por mês</small></div>
       <div class="n-escuro"><span>Rende sobre o valor</span><b>${rendeMediana ? p2(rendeMediana) : "—"}</b><small>ao mês, bruto</small></div>
     </div>
     <div class="cmps n${alug.length}">${alug.map(cartaoAlug).join("")}</div>
     <p class="nota">Imóveis para alugar no mesmo perfil (região, tamanho e número de dormitórios), pesquisados em ${esc(mA?.mes || "")}${mA?.paraAlugar ? `: ${mA.paraAlugar} ${mA.paraAlugar === 1 ? "imóvel encontrado" : "imóveis encontrados"}` : ""}. Valores pedidos pelos proprietários, sem contar condomínio e IPTU, e que podem mudar.</p>`,
        "",
        true,
        false,
      )
    : "";

  // ---- financiamento
  const finHtml = pagina(
    `${secao("Financiamento", "Como fica a compra")}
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
  // botão do fim: abre a conversa no WhatsApp do corretor, já com a mensagem pronta
  const foneWA = telefoneWA(o.corretorFone);
  const linkWA = foneWA.length >= 12 ? `https://wa.me/${foneWA}?text=${encodeURIComponent(`Olá${o.corretorNome ? `, ${primeiroNome(o.corretorNome)}` : ""}! Vi a apresentação ${a.titulo ? doTitulo(tituloLimpo(a.titulo)) : "do imóvel"} e quero agendar uma visita.`)}` : "";
  const fimHtml = pagina(
    `<div class="fim-bg" style="${bg(heroFinal, 210 / 297)}"></div><div class="fim-veu"></div><div class="moldura"></div>
     <div class="fim-txt">
       <div class="kicker">Próximo passo</div>
       <h2>Vamos conhecer pessoalmente?</h2>
       <p>Clique no botão abaixo e me chame no WhatsApp com dois horários que funcionam para você nesta semana: eu já reservo a visita${o.cliente ? `, ${esc(primeiroNome(o.cliente))}` : ""}.</p>
       <div class="contato">${o.corretorFoto ? `<div class="avatar grande foto" style="background-image:url(&quot;${o.corretorFoto}&quot;)"></div>` : `<div class="avatar grande">${esc((o.corretorNome || "?").trim().charAt(0))}</div>`}<div><b>${esc(o.corretorNome)}</b>${o.corretorEmpresa ? `<span>${esc(o.corretorEmpresa)}</span>` : ""}${o.corretorCreci ? `<span>CRECI ${esc(o.corretorCreci)}</span>` : ""}${linkWA ? `<a class="fone-link" href="${esc(linkWA)}" target="_blank" rel="noopener" data-link="${esc(linkWA)}"><strong>${esc(o.corretorFone)}</strong></a>` : `<strong>${esc(o.corretorFone)}</strong>`}</div></div>
       ${linkWA ? `<a class="cta" href="${esc(linkWA)}" target="_blank" rel="noopener" data-link="${esc(linkWA)}">${ICONE_WA} Clique aqui para agendar a visita pelo WhatsApp</a><div class="cta-dica">Toque no botão: a conversa comigo abre direto no WhatsApp.</div>` : `<div class="cta">${ic("check", T.textoSobreD, 16)} Me chame para agendar a visita</div>`}
     </div>`,
    "fim",
    false,
  );

  // ---- destaques: o que o corretor acrescentou (notícias, manchetes, textos, imagens), cada um com o "por que isso importa"
  // e no lugar certo do material: assuntos da região logo depois da localização; assuntos de mercado junto do investimento
  const extras = (o.extras || []).filter((x) => x.titulo || x.imagem).map((x) => {
    const p = contextoPadraoExtra(x, o.objetivo);
    return { ...x, secao: x.secao || p.secao, contexto: x.contexto ?? p.contexto };
  });
  const porque = (x: Extra) => (x.contexto ? `<div class="ex-porque"><em>Por que isso importa</em><p>${esc(x.contexto)}</p></div>` : "");
  const cartaoExtra = (x: Extra) => x.tipo === "imagem"
    ? `<div class="ex ex-img">${x.imagem ? `<div class="ex-foto-cheia" style="background-image:${urlCss(src(x.imagem))}"></div>` : ""}${x.titulo || x.contexto ? `<div class="ex-corpo">${x.titulo ? `<b class="ex-leg">${esc(x.titulo)}</b>` : ""}${porque(x)}</div>` : ""}</div>`
    : x.tipo === "texto"
      ? `<div class="ex ex-txt"><div class="ex-aspas">“</div><b>${esc(x.titulo)}</b>${x.resumo ? `<p>${esc(x.resumo)}</p>` : ""}${porque(x)}</div>`
      : `<div class="ex${x.imagem ? " com-foto" : " ex-txt"}">${x.imagem ? `<div class="ex-foto" style="${bg(x.imagem)}"></div>` : ""}<div class="ex-corpo"><span class="ex-fonte">${esc(x.fonte || "Notícia")}${x.data ? ` · ${esc(x.data)}` : ""}</span><b>${esc(x.titulo)}</b>${x.resumo ? `<p>${esc(x.resumo.length > 260 ? x.resumo.slice(0, 260) + "…" : x.resumo)}</p>` : ""}${porque(x)}</div></div>`;
  const pesoEx = (x: Extra) => (x.tipo === "imagem" ? 2 : x.imagem ? 1.5 : 1);
  const paginasExtras = (lista: Extra[], kicker: string, tituloSec: string, intro: string) => {
    const grupos: Extra[][] = [];
    for (const x of lista) {
      const ult = grupos[grupos.length - 1];
      if (ult && ult.reduce((t, y) => t + pesoEx(y), 0) + pesoEx(x) <= 3) ult.push(x);
      else grupos.push([x]);
    }
    return grupos.map((g, gi) => {
      // página só com textos: os cartões ficam do tamanho do texto e uma foto do imóvel completa o espaço
      const soTexto = !g.some((x) => x.imagem);
      return pagina(
        `${gi === 0 ? `${secao(kicker, tituloSec)}<p class="pf-intro">${intro}</p>` : ""}<div class="exs${soTexto ? " so-texto" : ""}">${g.map(cartaoExtra).join("")}</div>`,
        "",
        true,
        soTexto,
      );
    }).join("");
  };
  const exReg = extras.filter((x) => x.secao !== "mercado");
  const exMerc = extras.filter((x) => x.secao === "mercado");
  const umOuVarios = (n: number) => (n === 1 ? "este destaque" : "estes destaques");
  const extrasRegiaoHtml = exReg.length
    ? paginasExtras(exReg, "A região", a.bairro ? `O que acontece ${esc(noLugar(a.bairro))} e arredores` : "O que acontece na região",
      `Separei ${umOuVarios(exReg.length)} sobre o entorno do imóvel. Em cada um, explico o que ele significa para ${o.objetivo === "moradia" ? "a sua rotina" : "o seu investimento"}.`)
    : "";
  const extrasMercadoHtml = exMerc.length
    ? paginasExtras(exMerc, "Mercado", "O que o mercado está mostrando",
      `${exMerc.length === 1 ? "Este destaque ajuda" : "Estes destaques ajudam"} a entender o momento do mercado e ${exMerc.length === 1 ? "reforça" : "reforçam"} as contas deste material.`)
    : "";

  const miolo = o.objetivo === "investimento" ? invHtml + perfisHtml + compHtml + aluguelHtml + extrasMercadoHtml + finHtml : finHtml + compHtml + aluguelHtml + extrasMercadoHtml + invHtml + perfisHtml;

  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}${o.cliente ? ` – ${esc(o.cliente)}` : ""}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?${T.fonteUrl ? `${T.fonteUrl}&` : ""}family=Manrope:wght@400;500;600;700&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
@page{size:A4;margin:0}
*{box-sizing:border-box}
body{margin:0;font-family:Inter,"Segoe UI",Roboto,Arial,sans-serif;color:#0f172a;background:#cbd5e1;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.pagina{width:210mm;height:297mm;margin:10mm auto;background:radial-gradient(130mm 90mm at 100% 0%,${rgba(T.d, 0.09)},transparent 70%),radial-gradient(110mm 80mm at 0% 100%,${rgba(T.p, 0.05)},transparent 70%),#fff;position:relative;padding:21mm 15mm 18mm;overflow:hidden;page-break-after:always;break-after:page;box-shadow:0 10px 30px rgba(0,0,0,.15);display:flex;flex-direction:column}
.pagina>*{flex:none}
.pagina>.banda{flex:1 1 0;min-height:0;position:relative;container-type:size}
.banda>i{position:absolute;left:0;right:0;top:6mm;bottom:0;border-radius:4mm;background:#e2e8f0 center/cover no-repeat;box-shadow:0 8px 24px rgba(15,23,42,.12)}
@container (max-height:32mm){.banda>i{display:none}}
@media print{body{background:#fff}.pagina{margin:0;box-shadow:none}}
.serif,h1,h2.grande,.secao,.fim h2{font-family:${T.titulo}}
.topo{position:absolute;top:8mm;left:15mm;right:15mm;display:flex;justify-content:space-between;align-items:center;font-size:9px;letter-spacing:.18em;text-transform:uppercase;color:#94a3b8}
.topo span{display:flex;align-items:center;gap:6px}
.topo .ponto{width:6px;height:6px;border-radius:50%;background:${AMBAR};display:inline-block}
.topo .num{width:7mm;height:7mm;border-radius:50%;border:1px solid ${rgba(T.d, 0.6)};color:${AZUL};font-weight:800;justify-content:center;letter-spacing:0;font-size:9.5px}
.rodape{position:absolute;left:15mm;right:15mm;bottom:7mm;display:flex;justify-content:space-between;font-size:9.5px;color:#94a3b8;border-top:1px solid #eef2f6;padding-top:2.5mm}
.ic{display:inline-block;vertical-align:middle;flex:none}
.cinza{color:#64748b}
.secao{font-size:31px;font-weight:700;color:${AZUL};margin:0 0 7mm;line-height:1.08;letter-spacing:-.01em}
.secao:after{content:"";display:block;width:16mm;height:3px;border-radius:3px;margin-top:3.5mm;background:linear-gradient(90deg,${AMBAR},${rgba(T.d, 0)})}
.secao em{display:flex;align-items:center;gap:8px;font-family:Inter,sans-serif;font-style:normal;font-size:10px;letter-spacing:.22em;text-transform:uppercase;color:${AMBAR};font-weight:800;margin-bottom:6px}
.secao em i{font-style:normal;color:${AZUL};opacity:.35;font-size:10px;letter-spacing:.05em}
.secao.mt{margin-top:9mm}
h3{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#64748b;margin:7mm 0 3mm;font-weight:700}
.nota{font-size:10.5px;color:#64748b;line-height:1.55;margin-top:5mm;display:flex;gap:6px;align-items:flex-start}

/* capa */
.capa{padding:0;color:#fff}
.capa-bg,.fim-bg{position:absolute;inset:0;background:#1e293b center/cover no-repeat}
.capa-veu{position:absolute;inset:0;background:linear-gradient(180deg,${rgba(T.p, 0.55)} 0%,${rgba(T.p, 0)} 22%,${rgba(T.p, 0)} 42%,${rgba(T.p, 0.94)} 78%,${AZUL} 100%)}
.moldura{position:absolute;inset:7mm;border:1px solid rgba(255,255,255,.28);border-radius:3mm;pointer-events:none}
.capa-top{position:absolute;top:14mm;left:17mm;right:17mm;display:flex;justify-content:space-between;align-items:center;font-size:12px}
.para{background:${AMBAR};color:${T.textoSobreD};font-weight:700;padding:6px 14px;border-radius:999px;font-size:12px}
.data{opacity:.85}
.capa-txt{position:absolute;left:17mm;right:17mm;bottom:22mm}
.kicker .linha{display:inline-block;width:12mm;height:2px;background:${AMBAR};margin-right:4px}
.vidro{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);border-radius:5mm;padding:6mm 7mm;box-shadow:0 20px 50px rgba(0,0,0,.25)}
.kicker{font-size:12px;letter-spacing:.16em;text-transform:uppercase;font-weight:700;color:${AMBAR};display:flex;align-items:center;gap:6px}
.capa h1{font-size:48px;font-weight:800;line-height:1.02;margin:4mm 0 7mm;letter-spacing:-.015em;text-shadow:0 2px 24px rgba(0,0,0,.3)}
.preco{font-size:36px;font-weight:800;letter-spacing:-.01em;color:#fff}
.preco small{display:block;font-size:11px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;opacity:.75}
.faixa{display:flex;gap:0;margin-top:5mm;border-top:1px solid rgba(255,255,255,.2);padding-top:5mm}
.faixa div{flex:1;display:flex;align-items:center;gap:8px;border-right:1px solid rgba(255,255,255,.2);padding-right:8px}
.faixa div:last-child{border-right:0}
.faixa b{font-size:22px}.faixa span{font-size:11.5px;opacity:.8}
.capa .rodape{color:rgba(255,255,255,.6);border-top-color:rgba(255,255,255,.15)}

/* carta */
.carta{display:grid;grid-template-columns:72mm 1fr;gap:9mm;flex:1 1 auto!important}
.carta-foto{border-radius:4mm;background:#e2e8f0 center/cover no-repeat;height:235mm;box-shadow:5mm 5mm 0 0 ${rgba(T.d, 0.22)},0 14px 34px rgba(15,23,42,.18)}
.aspas{display:block;font-family:${T.titulo};font-size:64px;line-height:.6;color:${AMBAR};margin:2mm 0 1mm}
.carta.deitada{grid-template-columns:1fr;gap:8mm}.carta.deitada .carta-foto{height:92mm;margin-right:5mm}.carta.deitada .selo-t{margin-top:0}
.selo-t{font-size:10.5px;letter-spacing:.2em;text-transform:uppercase;color:${AMBAR};font-weight:800;margin-top:6mm}
.grande{font-size:38px;color:${AZUL};margin:3mm 0 5mm}
.lead{font-size:15px;line-height:1.7;color:#334155;margin:0}
.resumo{display:grid;grid-template-columns:1fr 1fr;gap:3mm;margin:9mm 0}
.resumo div{background:#fff;border:1px solid #e8edf3;border-top:3px solid ${AMBAR};border-radius:3mm;padding:4mm;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.resumo span{display:block;font-size:10.5px;color:#64748b;text-transform:uppercase;letter-spacing:.08em}
.resumo b{font-size:19px;color:${AZUL}}
.corretor{display:flex;gap:4mm;align-items:center;font-size:13px;line-height:1.5;border-top:1px solid #eef2f6;padding-top:6mm}
.corretor span{color:#64748b}
.avatar{width:13mm;height:13mm;border-radius:50%;background:${AZUL};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:20px;font-family:${T.titulo};flex:none}
.avatar.foto{background:#e2e8f0 center/cover no-repeat;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.15)}
.avatar.grande{width:22mm;height:22mm;font-size:30px;background:${AMBAR};color:${T.textoSobreD}}
.avatar.foto,.avatar.grande.foto{background-color:#e2e8f0;background-position:center;background-size:cover;background-repeat:no-repeat}
.avatar.grande.foto{border:3px solid ${AMBAR};box-shadow:0 0 0 6px ${rgba(T.d, 0.25)},0 10px 30px rgba(0,0,0,.3)}

/* galeria */
.mosaico{display:grid;gap:3.5mm;height:225mm}
.mosaico.cheio{height:250mm}
.mosaico figure{margin:0;border-radius:4mm;background:#e2e8f0 center/cover no-repeat;position:relative;overflow:hidden;box-shadow:0 10px 28px rgba(15,23,42,.14)}
.mosaico figure:after{content:"";position:absolute;inset:0;border-radius:4mm;box-shadow:inset 0 0 0 1px rgba(255,255,255,.35);background:linear-gradient(180deg,transparent 65%,rgba(0,0,0,.28))}
.mosaico figcaption{position:absolute;z-index:1;left:4mm;bottom:4mm;background:rgba(255,255,255,.94);color:#0f172a;font-size:10px;font-weight:700;padding:4px 11px 4px 9px;border-radius:999px;letter-spacing:.03em;display:flex;align-items:center;gap:6px}
.mosaico figcaption:before{content:"";width:6px;height:6px;border-radius:50%;background:${AMBAR}}
.m1{grid-template:1fr/1fr}
.m2{grid-template:1fr 1fr/1fr}
.m3{grid-template:1.35fr 1fr/1fr 1fr}.m3 .f0{grid-column:1/3}
.m4{grid-template:1.2fr 1fr 1fr/1fr 1fr}.m4 .f0{grid-column:1/3}.m4 .f3{grid-column:1/3}
.r2{grid-template:1fr/1fr 1fr}
.r1{grid-template:1fr/1fr;width:72%;margin:0 auto}
.r1l1{grid-template:1fr/1fr 1fr}
.r1l2{grid-template:1fr 1fr/1fr 1.25fr}.r1l2 .f0{grid-row:1/3}

/* imóvel */
.ficha{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm;margin-bottom:7mm}
.ficha div{background:#fff;border:1px solid #e8edf3;border-radius:4mm;padding:4mm;display:grid;grid-template-columns:auto 1fr;grid-template-rows:auto auto;column-gap:3.5mm;align-items:center;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.ficha .bola{grid-row:1/3;width:11mm;height:11mm;border-radius:50%;background:${rgba(T.d, 0.14)};display:flex;align-items:center;justify-content:center}
.ficha b{font-size:17px;color:${AZUL};line-height:1.1}.ficha span{font-size:10.5px;color:#64748b;text-transform:uppercase;letter-spacing:.08em}
blockquote{margin:0 0 7mm;padding:5mm 6mm;border-left:4px solid ${AMBAR};background:${T.suave};font-size:14px;line-height:1.6;color:#334155;border-radius:0 3mm 3mm 0;font-style:italic}
.duas{display:grid;grid-template-columns:1fr 1fr;gap:6mm}
.bloco{background:#fff;border:1px solid #e8edf3;border-radius:4mm;padding:2mm 5mm 5mm;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.checks{list-style:none;margin:0;padding:0;font-size:12.5px;line-height:1.3}
.checks li{display:flex;gap:6px;align-items:center;padding:1.6mm 0;border-bottom:1px dashed #e2e8f0}
.checks li:last-child{border-bottom:0}

/* valores + região */
.numeros{display:grid;grid-template-columns:1.4fr 1fr 1fr 1fr;gap:3mm}
.numeros div{background:#fff;border:1px solid #e8edf3;border-radius:4mm;padding:4mm;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.numeros span{display:block;font-size:10px;color:#64748b;text-transform:uppercase;letter-spacing:.08em}
.numeros b{display:block;font-size:17px;color:${AZUL};margin:1mm 0}
.numeros small{font-size:10px;color:#94a3b8}
.n-grande{background:linear-gradient(140deg,${AZUL},${rgba(T.p, 0.82)})!important;box-shadow:0 10px 24px ${rgba(T.p, 0.28)}!important;border-color:${AZUL}!important}.n-grande span,.n-grande small{color:rgba(255,255,255,.7)!important}.n-grande b{color:#fff!important;font-size:21px!important}
.nota.fontes{font-size:9px;line-height:1.35;margin-top:2.5mm}
.exs{display:flex;flex-direction:column;gap:5mm;margin-top:4mm;flex:1 1 0!important;min-height:0}
.ex{background:#fff;border:1px solid #e8edf3;border-radius:4mm;overflow:hidden;box-shadow:0 1px 2px rgba(15,23,42,.04);display:flex;flex-direction:column;flex:1 1 0;min-height:0}
.ex.com-foto{flex-grow:1.6}
.exs.so-texto{flex:none!important}.exs.so-texto>.ex{flex:none}
.ex-foto{flex:1 1 0;min-height:38mm;background:#eef2f6 center/cover no-repeat}
.ex-corpo{flex:none;padding:5mm 6mm;display:flex;flex-direction:column;gap:2mm}
.ex-fonte{font-size:9.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${AMBAR}}
.ex-corpo b{font-family:Georgia,serif;font-size:19px;line-height:1.2;color:${AZUL}}.ex-corpo p{font-size:12px;line-height:1.5;color:#475569;margin:0}
.ex-porque{margin-top:2mm;border-left:3px solid ${AMBAR};background:${rgba(T.d, 0.08)};border-radius:0 3mm 3mm 0;padding:2.5mm 3.5mm}
.ex-porque em{display:block;font-style:normal;font-size:9.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${AZUL};margin-bottom:.8mm}
.ex-porque p{font-size:12px!important;line-height:1.5;color:#334155!important;margin:0}
.ex-txt{justify-content:center;padding:7mm 8mm;background:${rgba(T.d, 0.07)};border-color:${rgba(T.d, 0.25)}}
.ex-txt .ex-corpo{padding:0}
.ex-aspas{font-family:Georgia,serif;font-size:54px;line-height:.6;color:${AMBAR};height:8mm}
.ex-txt>b{font-family:Georgia,serif;font-size:20px;line-height:1.25;color:${AZUL}}.ex-txt>p{font-size:12.5px;line-height:1.55;color:#475569;margin:2mm 0 0}
.ex-img{flex-grow:2}
.ex-foto-cheia{flex:1 1 0;min-height:50mm;background:#fff center/contain no-repeat}
.ex-leg{font-family:inherit!important;font-size:13px!important;color:#0f172a!important}
.pf-aluguel{display:flex;flex-direction:column;background:${rgba(T.d, 0.08)};border-radius:3mm;padding:2.5mm 3mm;margin:2mm 0}
.pf-aluguel span{font-size:9.5px;text-transform:uppercase;letter-spacing:.08em;color:#64748b}.pf-aluguel b{font-size:16px;color:${AZUL}}.pf-aluguel small{font-size:9.5px;color:#64748b}
.cmps{display:grid;grid-template-columns:repeat(6,1fr);grid-auto-rows:1fr;gap:3.5mm;margin-top:6mm;flex:1 1 0!important;min-height:0}
.cmps>.cmp{grid-column:span 2}
.cmps.n1>.cmp{grid-column:span 6}.cmps.n2>.cmp,.cmps.n4>.cmp{grid-column:span 3}.cmps.n5>.cmp:nth-child(n+4){grid-column:span 3}
.cmp{background:#fff;border:1px solid #e8edf3;border-radius:4mm;overflow:hidden;box-shadow:0 1px 2px rgba(15,23,42,.04);display:flex;flex-direction:column;min-height:0}
.cmp-foto{flex:1 1 0;min-height:28mm;background:#eef2f6 center/cover no-repeat;position:relative}
.cmp-txt{flex:none}
.cmp-foto span{position:absolute;left:2mm;top:2mm;background:rgba(1,52,89,.85);color:#fff;font-size:8.5px;font-weight:700;padding:1mm 2mm;border-radius:2mm;text-transform:uppercase;letter-spacing:.05em}
.cmp-txt{padding:3mm}.cmp-txt>b{display:block;font-size:11.5px;color:${AZUL};margin-bottom:1.5mm;line-height:1.25;min-height:7mm}
.cmp-l{display:flex;justify-content:space-between;font-size:10.5px;padding:.6mm 0;border-top:1px dashed #eef2f6}.cmp-l em{font-style:normal;color:#64748b}.cmp-l strong{color:#0f172a}
.tab-plantas{width:100%;border-collapse:separate;border-spacing:0;margin-top:6mm;font-size:12px;background:#fff;border:1px solid #e8edf3;border-radius:4mm;overflow:hidden}
.tab-plantas th{background:${AZUL};color:#fff;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.06em;padding:3mm 3mm}
.tab-plantas td{padding:3mm;border-top:1px solid #eef2f6;color:#334155;vertical-align:top}
.tab-plantas tr:nth-child(even) td{background:#f8fafc}
.tab-plantas td b{color:${AZUL}}.tab-plantas td small{display:block;font-size:9.5px;color:#94a3b8;margin-top:.5mm}
.planta-cheia{flex:1 1 0;min-height:0;margin-top:5mm;border:1px solid #e8edf3;border-radius:4mm;background:#fff center/contain no-repeat;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.n-escuro{background:${T.suave};border-color:${T.suaveBorda}!important}.n-escuro b{color:${T.suaveTexto}!important}
.pilula{align-self:flex-start;display:inline-flex;align-items:center;gap:6px;background:#ecfeff;color:#0e7490;border:1px solid #a5f3fc;border-radius:999px;padding:5px 12px;font-size:12px;font-weight:700;margin-bottom:4mm}
.perto{display:grid;grid-template-columns:1fr 1fr;gap:3mm}
.card-perto{background:#fff;border:1px solid #e8edf3;border-radius:4mm;padding:4mm;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.cp-t{font-size:11px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:${AZUL};margin-bottom:2mm;display:flex;align-items:center;gap:6px}
.emoji{font-size:16px}
.cp-i{font-size:12.5px;color:#334155;padding:1mm 0}

/* investimento */
.inv-topo{display:grid;grid-template-columns:58mm 1fr;gap:6mm;align-items:center;background:linear-gradient(135deg,${T.claro},#fff);border:1px solid #e6ebf1;border-radius:4mm;padding:5mm}
.anel{text-align:center}.anel-ref{font-size:11px;color:#64748b;margin-top:1mm}
.kpis{display:grid;grid-template-columns:1fr 1fr;gap:3mm}
.kpis div{background:#fff;border-radius:3mm;padding:3.5mm;border:1px solid #e8edf3;border-top:3px solid ${AMBAR};box-shadow:0 1px 2px rgba(15,23,42,.04)}
.kpis span,.tres span,.fin-cards span{display:block;font-size:10px;color:#64748b;text-transform:uppercase;letter-spacing:.08em}
.kpis b{display:block;font-size:18px;color:${AZUL};margin:1mm 0}
.kpis small,.tres small,.fin-cards small{font-size:10px;color:#94a3b8}
.tres{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm;margin-top:5mm}
.tres div{background:#fff;border:1px solid #e8edf3;border-radius:4mm;padding:4mm;text-align:center;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.tres b{display:block;font-size:20px;color:${AZUL};margin:1mm 0}
.pilha{display:flex;height:9mm;border-radius:99px;overflow:hidden;background:#e2e8f0}
.pilha span{display:block;height:100%}
.legenda{display:flex;flex-wrap:wrap;gap:3mm 7mm;margin-top:3mm;font-size:11.5px;color:#334155}
.legenda i,.comp i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px;vertical-align:middle}
.faixa-info{margin-top:6mm;background:linear-gradient(120deg,${AZUL},${rgba(T.p, 0.85)});color:#fff;border-radius:4mm;padding:4.5mm 6mm;font-size:13.5px;box-shadow:0 10px 24px ${rgba(T.p, 0.22)}}
.faixa-info b{color:${AMBAR}}
.faixa-info.verde{background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0}.faixa-info.verde b{color:#047857}

/* perfis de valorização */
.pf-intro{font-size:13px;color:#475569;line-height:1.55;margin:0 0 4mm}
.pf-intro b{color:${AZUL}}
.perfis{display:grid;grid-template-columns:repeat(3,1fr);gap:3mm}
.perfil{background:#fff;border:1px solid #e8edf3;border-top:4px solid var(--cor);border-radius:4mm;padding:3.5mm;display:flex;flex-direction:column;gap:2.5mm;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.pf-topo{display:flex;align-items:center;gap:2mm}
.pf-topo i{width:9px;height:9px;border-radius:99px;background:var(--cor)}
.pf-topo b{font-size:14px;color:${AZUL}}
.pf-prem{font-size:9.5px;color:#64748b;line-height:1.4;min-height:7mm}
.pf-bloco{border-top:1px solid #eef2f6;padding-top:2mm}
.pf-bloco>span{display:block;font-size:9.5px;color:#94a3b8;text-transform:uppercase;letter-spacing:.08em;margin-bottom:1mm}
.pf-l{display:flex;justify-content:space-between;align-items:baseline;gap:2mm;padding:.6mm 0}
.pf-l em{font-style:normal;font-size:10.5px;color:#475569}
.pf-l strong{font-size:11.5px;color:#0f172a;white-space:nowrap}
.pf-ganho strong{color:var(--cor);font-size:12.5px}
.pf-rende{margin-top:auto;background:${T.claro};border-radius:3mm;padding:2.5mm;text-align:center}
.pf-rende b{display:block;font-size:19px;color:var(--cor)}
.pf-rende small{font-size:9px;color:#64748b;line-height:1.3;display:block}

/* financiamento */
.fin-cards{display:grid;grid-template-columns:1fr 1fr;gap:3mm}
.fin-cards div{border-radius:3mm;padding:5mm}
.fin-cards b{display:block;font-size:24px;margin:1mm 0}
.fc-claro{background:${T.suave};border:1px solid ${T.suaveBorda}}.fc-claro b{color:${T.suaveTexto}}
.fc-escuro{background:linear-gradient(140deg,${AZUL},${rgba(T.p, 0.82)});color:#fff;box-shadow:0 10px 24px ${rgba(T.p, 0.25)}}.fc-escuro span,.fc-escuro small{color:rgba(255,255,255,.7)!important}
.grafico{margin:6mm 0 2mm;background:#fff;border:1px solid #e8edf3;border-radius:4mm;padding:4mm 4mm 1mm;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.comp{width:100%;border-collapse:collapse;font-size:12.5px;margin-top:3mm}
.comp th{font-size:10.5px;text-transform:uppercase;letter-spacing:.08em;color:#64748b;text-align:right;padding:2.5mm 3mm}
.comp td{padding:2.6mm 3mm;border-top:1px solid #eef2f6;text-align:right;font-weight:600}
.comp td:first-child,.comp th:first-child{text-align:left;font-weight:500;color:#334155}

/* fechamento */
.fim{padding:0;color:#fff}
.fim-veu{position:absolute;inset:0;background:linear-gradient(180deg,${rgba(T.p, 0.25)},${rgba(T.p, 0.92)} 62%,${AZUL})}
.fim-txt{position:absolute;left:17mm;right:17mm;bottom:24mm}
.fim h2{font-size:40px;margin:4mm 0;line-height:1.1}
.fim p{font-size:15px;line-height:1.6;max-width:150mm;opacity:.92}
.contato{display:flex;gap:5mm;align-items:center;margin-top:9mm;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.2);border-radius:5mm;padding:6mm;box-shadow:0 20px 50px rgba(0,0,0,.25)}
.cta{display:inline-flex;align-items:center;gap:8px;margin-top:6mm;background:${AMBAR};color:${T.textoSobreD};font-weight:800;font-size:14px;padding:3.5mm 7mm;border-radius:999px;box-shadow:0 10px 26px ${rgba(T.d, 0.35)}}
a.cta{text-decoration:none;cursor:pointer}a.cta svg{flex:none}
.cta-dica{margin-top:2.5mm;font-size:11.5px;opacity:.75}
.fone-link{text-decoration:none;color:inherit}
.contato b{font-size:16px;display:block}.contato span{display:block;font-size:12px;opacity:.8}
.contato strong{display:block;font-size:26px;color:${AMBAR};margin-top:1mm}
.fim .rodape{color:rgba(255,255,255,.55);border-top-color:rgba(255,255,255,.15)}

/* ===== acabamento premium: papel branco, linhas finas, tipografia serifada nos números, uma cor de destaque ===== */
body{font-family:Manrope,Inter,"Segoe UI",Arial,sans-serif;color:#1c2024;font-feature-settings:"tnum" 1,"lnum" 1}
.pagina{background:#fff;padding:24mm 17mm 19mm}
.topo{top:10mm;left:17mm;right:17mm;font-size:9px;letter-spacing:.04em;text-transform:none;color:#8a9097}
.topo .ponto{display:none}
.topo .num{width:auto;height:auto;border:0;border-radius:0;color:#8a9097;font-weight:600;font-size:9px;letter-spacing:.06em}
.rodape{left:17mm;right:17mm;bottom:8mm;font-size:9px;color:#8a9097;border-top:1px solid #e7e9ec;padding-top:2.8mm;letter-spacing:.02em}
.capa .rodape,.fim .rodape{left:19mm;right:19mm;bottom:12mm;border-top:0;padding-top:0}
/* títulos de seção */
.secao{font-size:33px;font-weight:500;letter-spacing:-.015em;line-height:1.08;margin:0 0 8mm;padding-bottom:0;border-bottom:0}
.secao:after{display:none}
.secao em{font-family:Manrope,Inter,sans-serif;font-size:11px;letter-spacing:.02em;text-transform:none;font-weight:600;color:${AMBAR};margin-bottom:2.5mm}
.secao em i{display:none}
h3{font-size:11px;letter-spacing:.02em;text-transform:none;color:#5b6168;font-weight:600;margin:8mm 0 3mm}
.nota{font-size:9.5px;color:#8a9097;line-height:1.6}
/* rótulos: frase normal, sem caixa alta */
.numeros span,.kpis span,.tres span,.fin-cards span,.resumo span,.ficha span,.pf-bloco>span,.pf-aluguel span,.ex-porque em,.ex-fonte,.cp-t,.selo-t,.kicker,.preco small,.cmp-foto span,.tab-plantas th,.comp th{text-transform:none!important;letter-spacing:.01em!important}
/* números: serifados, sem caixa em volta */
.numeros{gap:0;border-top:1px solid #1c2024;padding-top:4mm}
.numeros div{background:none!important;border:0!important;border-left:1px solid #e7e9ec!important;border-radius:0;box-shadow:none!important;padding:0 4mm}
.numeros div:first-child{border-left:0!important;padding-left:0}
.numeros span{font-size:10px;color:#6b7178;font-weight:500}
.numeros b,.kpis b,.tres b,.fin-cards b,.resumo b,.ficha b{font-family:${T.titulo};font-weight:500;color:${AZUL};letter-spacing:-.01em}
.numeros b{font-size:20px;margin:1.5mm 0 1mm}
.numeros small{font-size:9.5px;color:#8a9097}
.n-grande b{color:${AZUL}!important;font-size:26px!important}
.n-grande span,.n-grande small{color:#6b7178!important}
.n-escuro b{color:${AMBAR}!important}
/* cartões: uma só linguagem, borda fina, sem sombra */
.ficha div,.bloco,.card-perto,.kpis div,.tres div,.perfil,.cmp,.ex,.grafico,.inv-topo,.resumo div,.planta-cheia,.tab-plantas{box-shadow:none!important;border-radius:1.5mm!important;border:1px solid #e7e9ec!important;background-color:#fff}
.kpis div,.resumo div{border-top:1px solid #e7e9ec!important}
.inv-topo{background:#fff!important}
/* ficha do imóvel */
.ficha{display:flex!important;gap:0;border-top:1px solid #1c2024;border-bottom:1px solid #e7e9ec}
.ficha>div{flex:1 1 0}
.ficha div{border:0!important;border-left:1px solid #e7e9ec!important;border-radius:0!important;padding:4mm 4mm}
.ficha div:first-child{border-left:0!important}
.ficha .bola{background:none;width:auto;height:auto;margin-right:1mm}
.ficha b{font-size:21px}
blockquote{background:none;border-left:2px solid ${AMBAR};border-radius:0;font-style:normal;font-family:${T.titulo};font-size:17px;line-height:1.55;color:#2b3036;padding:1mm 0 1mm 6mm}
.checks li{border-bottom:1px solid #f0f1f3}
/* galeria */
.mosaico figure{border-radius:1mm;box-shadow:none}
.mosaico figure:after{border-radius:1mm;box-shadow:none;background:linear-gradient(180deg,transparent 70%,rgba(0,0,0,.35))}
.mosaico figcaption{background:none;color:#fff;font-weight:500;font-size:10.5px;padding:0;border-radius:0;letter-spacing:.02em}
.mosaico figcaption:before{display:none}
/* faixa de foto do fim da página: de ponta a ponta, sem moldura */
.banda>i{left:-17mm;right:-17mm;top:8mm;border-radius:0;box-shadow:none}
/* capa */
.capa-veu{background:linear-gradient(180deg,${rgba(T.p, 0.35)} 0%,${rgba(T.p, 0)} 20%,${rgba(T.p, 0)} 45%,${rgba(T.p, 0.88)} 80%,${AZUL} 100%)}
.moldura{inset:8mm;border-radius:0;border-color:rgba(255,255,255,.22)}
.capa-top{top:16mm;left:19mm;right:19mm;font-size:11px;letter-spacing:.03em}
.para{background:none;color:#fff;padding:0 0 1.2mm;border-radius:0;border-bottom:1px solid ${AMBAR};font-weight:500;font-size:11px}
.capa-txt{left:19mm;right:19mm;bottom:24mm}
.kicker{font-size:12px;font-weight:500;color:rgba(255,255,255,.85)}
.kicker .linha{width:10mm;height:1px}
.kicker svg{display:none}
.capa h1{font-size:52px;font-weight:500;letter-spacing:-.02em;line-height:1.04;margin:5mm 0 9mm;text-shadow:none}
.vidro{background:none;border:0;border-top:1px solid rgba(255,255,255,.35);border-radius:0;box-shadow:none;padding:6mm 0 0;display:flex;align-items:flex-end;justify-content:space-between;gap:8mm}
.preco{font-family:${T.titulo};font-weight:500;font-size:38px}
.preco small{font-family:Manrope,Inter,sans-serif;font-size:11px;font-weight:500;opacity:.75;margin-bottom:1mm}
.faixa{border:0;margin:0;padding:0;gap:6mm;flex:none}
.faixa div{border:0;padding:0;flex:none;gap:5px}
.faixa div svg{display:none}
.faixa b{font-size:18px;font-weight:600}.faixa span{font-size:11px}
/* carta */
.carta-foto{border-radius:1mm;box-shadow:none}
.carta.deitada .carta-foto{height:118mm;margin-right:0}
.aspas{display:none}
.selo-t{font-size:11px;font-weight:600}
.grande{font-weight:500;font-size:40px;letter-spacing:-.015em}
.lead{font-size:15px;line-height:1.75;color:#2b3036}
.resumo{gap:0;border-top:1px solid #1c2024}
.resumo div{border:0!important;border-bottom:1px solid #e7e9ec!important;border-radius:0!important;padding:3.5mm 0}
.resumo div:nth-child(odd){padding-right:4mm;border-right:1px solid #e7e9ec!important}
.resumo div:nth-child(even){padding-left:4mm}
.resumo span{font-size:10px;color:#6b7178}
.resumo b{font-size:21px}
.corretor{border-top:0;padding-top:0}
.avatar{font-weight:500}
.avatar.foto{border:0;box-shadow:none}
/* localização */
.pilula{background:none;border:0;border-radius:0;padding:0;color:${AZUL};font-weight:600;font-size:12px}
.emoji{display:none}
.perto{gap:0;border-top:1px solid #1c2024}
.card-perto{border:0!important;border-bottom:1px solid #e7e9ec!important;border-radius:0!important;padding:4mm 4mm 4mm 0}
.perto .card-perto:nth-child(odd){border-right:1px solid #e7e9ec!important}
.perto .card-perto:nth-child(even){padding-left:4mm}
.cp-t{font-size:10.5px;font-weight:600;color:${AMBAR}}
/* investimento */
.kpis div{border-top:1px solid #e7e9ec!important}
.kpis b{font-size:20px}
.tres div{text-align:left}
.tres b{font-size:22px}
.pilha{height:3mm;border-radius:0}
.faixa-info,.faixa-info.verde{background:none!important;color:#2b3036!important;border:0!important;border-left:2px solid ${AMBAR}!important;border-radius:0!important;box-shadow:none!important;padding:1.5mm 0 1.5mm 5mm;font-size:13px;line-height:1.6}
.faixa-info b,.faixa-info.verde b{color:${AZUL}!important}
/* cenários */
.perfil{border-top:2px solid var(--cor)!important}
.pf-aluguel{background:none;border-left:2px solid var(--cor);border-radius:0;padding:.5mm 0 .5mm 3mm}
.pf-aluguel b{font-family:${T.titulo};font-weight:500;font-size:18px}
.pf-rende{background:none;border-top:1px solid #e7e9ec;border-radius:0;padding:3mm 0 0}
.pf-rende b{font-family:${T.titulo};font-weight:500;font-size:22px}
/* comparativos */
.cmp-foto span{background:#fff;color:#1c2024;font-weight:600;border-radius:0;font-size:9px}
.cmp-txt{padding:3.5mm 3.5mm 3mm}
.cmp-txt>b{font-family:${T.titulo};font-weight:500;font-size:13.5px;min-height:0;margin-bottom:2mm}
.cmp-l{border-top:1px solid #f0f1f3}
/* tabela */
.tab-plantas{border:0!important;border-radius:0!important}
.tab-plantas th{background:none;color:#6b7178;font-weight:600;border-bottom:1px solid #1c2024;padding:2.5mm 3mm 2.5mm 0;font-size:10px}
.tab-plantas td{padding:3mm 3mm 3mm 0;border-top:0;border-bottom:1px solid #eceef0}
.tab-plantas tr:nth-child(even) td{background:none}
/* destaques */
.ex-txt{background:#fff!important;border-color:#e7e9ec!important}
.ex-aspas{display:none}
.ex-corpo b,.ex-txt>b{font-family:${T.titulo}!important;font-weight:500}
.ex-fonte{font-weight:600;font-size:10px}
.ex-porque{background:none;border-left:2px solid ${AMBAR};border-radius:0;padding:.5mm 0 .5mm 4mm}
.ex-porque em{font-size:10px;font-weight:600;color:${AMBAR}}
/* financiamento */
.fin-cards{gap:0;border-top:1px solid #1c2024;padding-top:4mm}
.fin-cards div{background:none!important;border:0!important;box-shadow:none!important;border-radius:0;padding:0 5mm 0 0;color:#1c2024}
.fin-cards div+div{border-left:1px solid #e7e9ec!important;padding-left:5mm}
.fc-claro b{color:${AMBAR}!important}.fc-escuro b{color:${AZUL}!important}
.fc-escuro span,.fc-escuro small{color:#6b7178!important}
.fin-cards b{font-size:28px}
.grafico{border:0!important;padding:2mm 0 0}
.comp th{font-weight:600;font-size:10px}
/* fechamento */
.fim-veu{background:linear-gradient(180deg,${rgba(T.p, 0.2)},${rgba(T.p, 0.9)} 60%,${AZUL})}
.fim-txt{left:19mm;right:19mm}
.fim h2{font-weight:500;font-size:44px;letter-spacing:-.015em}
.contato{background:none;border:0;border-top:1px solid rgba(255,255,255,.3);border-radius:0;box-shadow:none;padding:7mm 0 0}
.avatar.grande.foto{border:0;box-shadow:none}
.contato strong{font-family:${T.titulo};font-weight:500;font-size:28px}
.cta{border-radius:1mm;box-shadow:none;font-weight:700;font-size:13.5px;letter-spacing:.01em}

/* mapa da região */
.pagina>.mapa{flex:1 1 0!important;min-height:0;container-type:size;position:relative;margin-top:6mm}
.mapa-in{position:absolute;inset:0;overflow:hidden;border-radius:1mm;background:#eef0f2;border:1px solid #e7e9ec}
.mapa-in>i{position:absolute;width:256px;height:256px;background-size:256px 256px;background-repeat:no-repeat}
.mapa-area{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);border-radius:50%;background:${rgba(T.p, 0.1)};border:1.5px solid ${AZUL}}
.mapa-rot{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);background:${AZUL};color:#fff;font-size:11px;font-weight:600;padding:1.2mm 3mm;border-radius:1mm;letter-spacing:.01em}
.mapa-cred{position:absolute;right:2mm;bottom:1.5mm;font-size:7.5px;color:#6b7178;background:rgba(255,255,255,.8);padding:0 1.5mm}
@container (max-height:45mm){.mapa-in{display:none}}
.pagina>p.nota:nth-last-child(2){margin-top:auto;padding-top:6mm}
.pagina>p.tab-nota{margin-top:3mm!important;padding-top:0!important}
.pagina>h3+.planta-cheia{margin-top:2mm}
.perto{grid-template-columns:repeat(3,1fr)}
.perto .card-perto{border-right:1px solid #e7e9ec!important;padding:3.5mm 4mm!important}
.perto .card-perto:nth-child(3n+1){padding-left:0!important}
.perto .card-perto:nth-child(3n){border-right:0!important}

/* ===== capa como capa de livro ===== */
.capa.livro{background:${AZUL};padding:0}
.capa.livro .rodape{display:none}
.livro-foto{position:absolute;left:0;right:0;top:0;height:63%;background:#1e293b center/cover no-repeat}
.livro-foto:after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.38) 0%,rgba(0,0,0,0) 22%,rgba(0,0,0,0) 72%,${rgba(T.p, 0.55)} 100%)}
.livro-topo{position:absolute;z-index:2;top:13mm;left:22mm;right:16mm;display:flex;justify-content:space-between;font-size:11px;letter-spacing:.04em;color:rgba(255,255,255,.92)}
.livro-topo span:first-child{border-bottom:1px solid ${AMBAR};padding-bottom:1.2mm}
.livro-lombada{position:absolute;z-index:3;left:0;top:0;bottom:0;width:6mm;background:${AMBAR}}
.livro-painel{position:absolute;left:0;right:0;bottom:0;height:37%;background:${AZUL};color:#fff;padding:0 16mm 16mm 22mm;display:flex;flex-direction:column}
.livro-local{margin-top:-11mm;align-self:flex-start;background:${AMBAR};color:${T.textoSobreD};font-size:11.5px;font-weight:600;letter-spacing:.03em;padding:2.6mm 4mm;position:relative;z-index:2}
.livro-titulo{font-family:${T.titulo};font-weight:500;color:#fff;letter-spacing:-.025em;line-height:.98;margin:7mm 0 0;max-width:165mm}
.livro-titulo.t-g{font-size:72px}.livro-titulo.t-m{font-size:58px}.livro-titulo.t-p{font-size:46px}
.livro-pe{margin-top:auto;display:flex;justify-content:space-between;align-items:flex-end;gap:8mm;border-top:1px solid rgba(255,255,255,.22);padding-top:5mm}
.livro-autor span{display:block;font-size:10.5px;color:rgba(255,255,255,.65);letter-spacing:.03em;margin-bottom:1mm}
.livro-autor b{font-family:${T.titulo};font-weight:500;font-size:21px;letter-spacing:.01em}
.livro-preco{text-align:right}
.livro-preco b{display:block;font-family:${T.titulo};font-weight:500;font-size:30px;color:#fff}
.livro-preco span{display:block;font-size:11px;color:rgba(255,255,255,.75);margin-top:1mm;white-space:pre}

.numeros.n1{grid-template-columns:1fr}.numeros.n2{grid-template-columns:1.4fr 1fr}.numeros.n3{grid-template-columns:1.4fr 1fr 1fr}
.duas:has(>.bloco:only-child){grid-template-columns:1fr}

.mapa-in>i{filter:grayscale(1) contrast(.92) brightness(1.06)}
/* comparativo com 2 ou 3 imóveis: cards deitados (o 1º largo em cima), nada de foto fina e comprida */
.cmps.n2>.cmp{grid-column:span 6}
.cmps.n3>.cmp:first-child{grid-column:span 6}.cmps.n3>.cmp:nth-child(n+2){grid-column:span 3}
/* texto escrito pelo corretor e páginas novas */
.nota-corretor{margin-top:6mm;border-left:2px solid ${AMBAR};padding:1mm 0 1mm 5mm}
.nota-corretor p{margin:0 0 2mm;font-size:13.5px;line-height:1.65;color:#2b3036}
.pn-texto p{margin:0 0 3.5mm;font-size:15px;line-height:1.75;color:#2b3036;max-width:160mm}
.pagina>.pn-img{margin-top:6mm}
</style></head><body>
${capaHtml}${cartaHtml}${paginasGaleria.join("")}${imovelHtml}${regiaoHtml}${tabelaHtml}${plantasImgHtml}${extrasRegiaoHtml}${miolo}${fimHtml}
${extra.previa ? `<style>body{background:#e2e8f0}.pagina{margin:0 auto 8mm}</style></body></html>` : `<script>
(function(){
  var urls=[].slice.call(document.querySelectorAll('[style*="background-image"]')).map(function(e){var m=/url\\(["']?([^"')]+)["']?\\)/.exec(e.style.backgroundImage);return m&&m[1]}).filter(Boolean);
  var faltam=urls.length,feito=false;
  function pronto(){if(feito)return;feito=true;(document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve()).then(function(){setTimeout(function(){window.print()},400)})}
  if(!faltam)pronto();
  urls.forEach(function(u){var i=new Image();i.onload=i.onerror=function(){if(--faltam<=0)pronto()};i.src=u});
  setTimeout(pronto,15000);
})();
</script></body></html>`}`;
}

const ESPERA_HTML = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Preparando a apresentação…</title></head>
<body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;font-family:Segoe UI,Arial,sans-serif;background:#0b2238;color:#fff">
<div style="text-align:center"><div style="font-size:22px;font-weight:700">Preparando a apresentação…</div>
<div id="p" style="margin-top:10px;opacity:.75">Ajustando as fotos e buscando a sua foto do WhatsApp</div></div></body></html>`;

/** Abre a janela já no clique, prepara as fotos (recorte e formato) e a sua foto do WhatsApp, e monta o PDF. */
export async function abrirPdf(a: Anuncio, o: Opcoes, jaProntas?: Map<string, FotoPronta>) {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open();
  w.document.write(ESPERA_HTML);
  w.document.close();
  const aviso = (t: string) => { try { const el = w.document.getElementById("p"); if (el) el.textContent = t; } catch { /* janela fechada */ } };
  const [prontas, minhaFoto] = await Promise.all([
    urlsParaPreparar(a, o).every((u) => jaProntas?.has(u)) ? Promise.resolve(jaProntas!) : prepararFotos(urlsParaPreparar(a, o), (f, t) => aviso(`Ajustando as fotos (${f} de ${t})…`)),
    pedirMinhaFoto(o.corretorFone).catch(() => null),
  ]);
  if (w.closed) return true;
  w.document.open();
  w.document.write(htmlApresentacao(a, { ...o, corretorFoto: minhaFoto || fotoManual() || ultimaFotoWhatsApp() || o.corretorFoto || null }, prontas));
  w.document.close();
  return true;
}
