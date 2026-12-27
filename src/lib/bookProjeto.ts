// Book do projeto (PDF da incorporadora) → dados, fotos, plantas e implantação para a apresentação.
// O PDF é aberto aqui no navegador; cada página vira imagem; a IA (Groq, visão) diz o que cada página mostra
// e depois organiza os dados do empreendimento. As páginas úteis ficam guardadas no Inmovya (link próprio).
import { supabase } from "@/integrations/supabase/client";
import { tituloLimpo, type Anuncio } from "@/lib/apresentacaoImovel";

export type PaginaBook = { n: number; tipo: string; legenda: string; dados: string; texto: string; url?: string };
export type ResultadoBook = {
  dados: any;
  paginas: PaginaBook[];
  fotos: { url: string; legenda: string }[];
  plantas: { url: string; legenda: string; tipo?: "planta" | "implantacao" }[];
  erroIA?: string;
};
export type ProgressoBook = { fase: "abrindo" | "paginas" | "lendo" | "guardando" | "dados"; feitas: number; total: number };

const MAX_PAGINAS = 80;
const POR_PEDIDO = 4;
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const USAR_FOTO = ["fachada", "foto_area_comum", "foto_apartamento"];

async function abrirPdf(arquivo: File) {
  const pdfjs: any = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  return pdfjs.getDocument({ data: new Uint8Array(await arquivo.arrayBuffer()) }).promise;
}

function canvasParaBlob(c: HTMLCanvasElement, q = 0.86): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Não consegui gerar a imagem da página."))), "image/jpeg", q));
}

async function renderizar(pdf: any, n: number) {
  const pg = await pdf.getPage(n);
  const base = pg.getViewport({ scale: 1 });
  const escala = Math.min(3, 1800 / Math.max(base.width, base.height));
  const vp = pg.getViewport({ scale: escala });
  const c = document.createElement("canvas");
  c.width = Math.round(vp.width);
  c.height = Math.round(vp.height);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  await pg.render({ canvasContext: ctx, viewport: vp, canvas: c }).promise;
  // miniatura para a IA olhar (pequena = rápida e barata)
  const lado = 640, k = lado / Math.max(c.width, c.height);
  const t = document.createElement("canvas");
  t.width = Math.round(c.width * k);
  t.height = Math.round(c.height * k);
  t.getContext("2d")!.drawImage(c, 0, 0, t.width, t.height);
  const mini = t.toDataURL("image/jpeg", 0.72);
  const cor = estatisticas(t);
  const blob = await canvasParaBlob(c);
  let texto = "";
  try {
    const tc = await pg.getTextContent();
    texto = (tc.items || []).map((i: any) => i.str || "").join(" ").replace(/\s+/g, " ").trim();
  } catch { /* página só com imagem */ }
  pg.cleanup?.();
  c.width = c.height = 0;
  return { mini, blob, texto, cor };
}

// quanto da página é branco e quanto é colorido (foto = pouco branco e muita cor; planta = muito branco)
function estatisticas(c: HTMLCanvasElement) {
  const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
  let branco = 0, colorido = 0, n = 0;
  for (let i = 0; i < d.length; i += 16) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mn > 232) branco++;
    if (mx - mn > 38) colorido++;
    n++;
  }
  return { branco: branco / n, colorido: colorido / n, paisagem: c.width >= c.height };
}

// sem a IA (ou se ela falhar): decide pelo texto da página e pelo jeito da imagem
const semAc = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function tipoPeloPdf(texto: string, cor: { branco: number; colorido: number }) {
  const t = semAc(texto);
  if (/implanta(cao|coes)/.test(t)) return { tipo: "implantacao", legenda: "Implantação" };
  if (/\bplanta\b|planta tipo|planta (do|da)|final \d|\btipo \d/.test(t) && (/m2|m²/.test(t) || cor.branco > 0.45)) {
    const m = texto.match(/(\d{2,3}(?:[.,]\d{1,2})?)\s*m[²2]/i), q = semAc(texto).match(/(\d)\s*(dorm|quarto|suite)/);
    return { tipo: "planta", legenda: ["Planta", q ? `${q[1]} ${q[2].startsWith("s") ? "suítes" : "dorms."}` : "", m ? `${m[1]} m²` : ""].filter(Boolean).join(" · ") };
  }
  if (/localiza|mapa|como chegar/.test(t) && cor.colorido < 0.5) return { tipo: "localizacao", legenda: "" };
  const persp = texto.match(/perspectiva\s+(?:artistica\s+|artística\s+)?ilustrad[ao]\s+(?:d[aoe]s?\s+)?([^.|•\n]{3,40})/i);
  if (persp || (cor.branco < 0.3 && cor.colorido > 0.25 && texto.length < 400)) {
    const leg = persp ? persp[1].trim().replace(/\s+(com|e)\s*$/i, "") : "";
    const ehApto = /apartamento|living|sala|cozinha|dormit|su[ií]te|terra[cç]o|varanda|decorado/i.test(leg + " " + texto.slice(0, 200));
    const ehFachada = /fachada|portaria|acesso|entrada/i.test(leg);
    return { tipo: ehFachada ? "fachada" : ehApto ? "foto_apartamento" : "foto_area_comum", legenda: leg ? leg[0].toUpperCase() + leg.slice(1) : "" };
  }
  return { tipo: "outro", legenda: "" };
}

async function classificar(imagens: string[], textos: string[], inicio: number) {
  for (let t = 0; t < 4; t++) {
    const { data, error } = await supabase.functions.invoke("inmovya-midia", { body: { acao: "book_paginas", imagens, textos, inicio } });
    if (error) throw new Error("O servidor da Inmovya IA não respondeu. Tente de novo.");
    if (data?.ok) return data.paginas as any[];
    if (data?.limite) { await dormir(Math.min(60, Math.max(5, Number(data.espera) || 20)) * 1000); continue; }
    throw new Error(data?.erro || "A IA não conseguiu ler as páginas do book.");
  }
  throw new Error("O limite grátis do Groq encheu agora. Tente de novo em alguns minutos.");
}

/** Lê o book inteiro: devolve o que cada página mostra, as fotos, as plantas, a implantação e os dados do projeto. */
export async function lerBook(arquivo: File, aoProgresso?: (p: ProgressoBook) => void): Promise<ResultadoBook> {
  if (!/pdf$/i.test(arquivo.type) && !/\.pdf$/i.test(arquivo.name)) throw new Error("Escolha o book em PDF.");
  aoProgresso?.({ fase: "abrindo", feitas: 0, total: 0 });
  const pdf = await abrirPdf(arquivo).catch(() => { throw new Error("Não consegui abrir esse PDF. Ele pode estar protegido por senha ou corrompido."); });
  const total = Math.min(pdf.numPages, MAX_PAGINAS);

  // 1) cada página vira imagem (uma por vez: o computador tem pouca memória)
  const blobs = new Map<number, Blob>();
  const minis: string[] = [], textos: string[] = [], cores: { branco: number; colorido: number }[] = [];
  for (let n = 1; n <= total; n++) {
    const r = await renderizar(pdf, n);
    blobs.set(n, r.blob);
    minis.push(r.mini);
    textos.push(r.texto);
    cores.push(r.cor);
    aoProgresso?.({ fase: "paginas", feitas: n, total });
  }
  pdf.destroy?.();

  // 2) a IA olha as páginas, 4 por vez
  const paginas: PaginaBook[] = [];
  const grupos: number[] = [];
  for (let i = 0; i < total; i += POR_PEDIDO) grupos.push(i);
  let feitas = 0, erroIA = "";
  const fila = [...grupos];
  const trabalhar = async () => {
    while (fila.length) {
      const i = fila.shift()!;
      const ims = minis.slice(i, i + POR_PEDIDO), txs = textos.slice(i, i + POR_PEDIDO);
      let lidas: any[] = [];
      if (!erroIA) { try { lidas = await classificar(ims, txs, i + 1); } catch (e) { erroIA = (e as Error).message || "a IA não respondeu"; } }
      ims.forEach((_, k) => {
        const n = i + k + 1;
        const x = lidas.find((y) => Number(y?.pagina) === n) || lidas[k] || {};
        let tipo = normalizarTipo(String(x.tipo || ""));
        let legenda = String(x.legenda || "").trim();
        if (!tipo || tipo === "outro") { const p = tipoPeloPdf(txs[k] || "", cores[i + k]); if (p.tipo !== "outro") { tipo = p.tipo; legenda ||= p.legenda; } }
        paginas.push({ n, tipo: tipo || "outro", legenda, dados: String(x.dados || "").trim(), texto: txs[k] || "" });
      });
      feitas += ims.length;
      aoProgresso?.({ fase: "lendo", feitas, total });
    }
  };
  await Promise.all([trabalhar(), trabalhar()]);
  paginas.sort((a, b) => a.n - b.n);
  if (!paginas.some((p) => p.tipo !== "outro")) throw new Error(`Não achei fotos nem plantas nesse book${erroIA ? ` (a IA respondeu: ${erroIA})` : ""}.`);
  // o book só completa as imagens: os dados do imóvel vêm do link (Órulo / QuintoAndar)
  const dados: any = {};

  // 4) guarda as páginas úteis (fotos, plantas, implantação) no Inmovya
  const uteis = paginas.filter((p) => USAR_FOTO.includes(p.tipo) || p.tipo === "planta" || p.tipo === "implantacao");
  const { data: u } = await supabase.auth.getUser();
  const pasta = `${u?.user?.id || "anon"}/book/${crypto.randomUUID()}`;
  let guardadas = 0;
  const filaG = [...uteis];
  const guardar = async () => {
    while (filaG.length) {
      const p = filaG.shift()!;
      const caminho = `${pasta}/p${String(p.n).padStart(3, "0")}.jpg`;
      const { error } = await supabase.storage.from("empreendimentos").upload(caminho, blobs.get(p.n)!, { contentType: "image/jpeg", upsert: true });
      if (!error) p.url = supabase.storage.from("empreendimentos").getPublicUrl(caminho).data.publicUrl;
      aoProgresso?.({ fase: "guardando", feitas: ++guardadas, total: uteis.length });
    }
  };
  await Promise.all([guardar(), guardar(), guardar()]);
  blobs.clear();

  const ordem = (t: string) => USAR_FOTO.indexOf(t);
  const fotos = paginas
    .filter((p) => p.url && USAR_FOTO.includes(p.tipo))
    .sort((a, b) => ordem(a.tipo) - ordem(b.tipo) || a.n - b.n)
    .map((p) => ({ url: p.url!, legenda: p.legenda || (p.tipo === "fachada" ? "Fachada" : p.tipo === "foto_apartamento" ? "Apartamento" : "Área comum") }));
  const legPlanta = new Map<number, string>(((Array.isArray(dados?.plantas) ? dados.plantas : []) as any[]).map((x) => [Number(x?.pagina), String(x?.legenda || "")]));
  const plantas = [
    ...paginas.filter((p) => p.url && p.tipo === "planta").map((p) => ({ url: p.url!, legenda: legPlanta.get(p.n) || p.legenda || "Planta", tipo: "planta" as const })),
    ...paginas.filter((p) => p.url && p.tipo === "implantacao").map((p) => ({ url: p.url!, legenda: "Implantação", tipo: "implantacao" as const })),
  ];
  return { dados, paginas, fotos, plantas, erroIA };
}

const normalizarTipo = (t: string) => {
  const x = semAc(t).replace(/[^a-z_ ]/g, "").trim();
  if (!x) return "";
  if (/implant/.test(x)) return "implantacao";
  if (/planta/.test(x)) return "planta";
  if (/fachada/.test(x)) return "fachada";
  if (/apartamento|decorado|unidade|interior/.test(x)) return "foto_apartamento";
  if (/area|comum|lazer|foto|perspectiva/.test(x)) return "foto_area_comum";
  if (/localiza|mapa/.test(x)) return "localizacao";
  if (/capa/.test(x)) return "capa";
  return x.replace(/\s+/g, "_");
};

const num = (v: any) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
const semRua = (t: string) => String(t || "").replace(/\b(rua|r\.|av\.|avenida|alameda|al\.|travessa)\s+[^,.;\n]+,?\s*(n[ºo°.]?\s*)?\d*/gi, "").replace(/\s{2,}/g, " ").trim();

function partesDoBook(r: ResultadoBook): Partial<Anuncio> {
  const d = r.dados || {};
  const dif: string[] = Array.isArray(d.diferenciais) ? d.diferenciais.map(String).filter(Boolean) : [];
  const ficha = [d.construtora ? `Realização: ${d.construtora}` : "", d.entrega ? `Entrega prevista: ${d.entrega}` : "", d.torres ? `${d.torres} ${Number(d.torres) > 1 ? "torres" : "torre"}` : "", d.andares ? `${d.andares} andares` : "", d.unidades ? `${d.unidades} unidades` : ""].filter(Boolean);
  return {
    titulo: tituloLimpo(String(d.nome || "")),
    tipo: String(d.tipo || "Apartamento"),
    bairro: String(d.bairro || ""),
    cidade: String(d.cidade || "São Paulo"),
    uf: String(d.uf || "SP"),
    area: num(d.area_min),
    quartos: num(d.quartos_min) ?? num(d.quartos_max),
    suites: num(d.suites),
    vagas: num(d.vagas_min) ?? num(d.vagas_max),
    preco: num(d.preco_a_partir),
    descricao: semRua(String(d.descricao || "")),
    lazer: Array.isArray(d.lazer) ? d.lazer.map(String).filter(Boolean).slice(0, 30) : [],
    comodidades: [...ficha, ...dif].slice(0, 20),
    fotos: r.fotos,
    plantas: r.plantas,
  };
}

/** Apresentação nova só com o book. */
export function anuncioDoBook(r: ResultadoBook): Anuncio {
  const p = partesDoBook(r);
  return {
    fonte: "Book do projeto", titulo: p.titulo || "Empreendimento", tipo: p.tipo || "Apartamento", bairro: p.bairro || "", cidade: p.cidade || "São Paulo", uf: p.uf || "SP",
    area: p.area ?? null, quartos: p.quartos ?? null, suites: p.suites ?? null, banheiros: null, vagas: p.vagas ?? null, andar: "",
    preco: p.preco ?? null, condominio: null, iptu: null, aluguel: null, descricao: p.descricao || "",
    fotos: p.fotos || [], comodidades: p.comodidades || [], lazer: p.lazer || [], perto: [], pertoMetro: false, mobiliado: null, avisos: [],
    plantas: p.plantas || [],
  };
}

/** Junta o book com o anúncio lido pelo link: o link manda nos dados; do book entram só as imagens (fotos, plantas e implantação). */
export function juntarBook(a: Anuncio, r: ResultadoBook): Anuncio {
  const urls = new Set(a.fotos.map((f) => f.url));
  const pls = new Set((a.plantas || []).map((x) => x.url));
  return { ...a, fotos: [...r.fotos.filter((f) => !urls.has(f.url)), ...a.fotos], plantas: [...(a.plantas || []), ...r.plantas.filter((x) => !pls.has(x.url))] };
}
