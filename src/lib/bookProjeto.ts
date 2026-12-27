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
  const blob = await canvasParaBlob(c);
  let texto = "";
  try {
    const tc = await pg.getTextContent();
    texto = (tc.items || []).map((i: any) => i.str || "").join(" ").replace(/\s+/g, " ").trim();
  } catch { /* página só com imagem */ }
  pg.cleanup?.();
  c.width = c.height = 0;
  return { mini, blob, texto };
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
  const minis: string[] = [], textos: string[] = [];
  for (let n = 1; n <= total; n++) {
    const r = await renderizar(pdf, n);
    blobs.set(n, r.blob);
    minis.push(r.mini);
    textos.push(r.texto);
    aoProgresso?.({ fase: "paginas", feitas: n, total });
  }
  pdf.destroy?.();

  // 2) a IA olha as páginas, 4 por vez
  const paginas: PaginaBook[] = [];
  const grupos: number[] = [];
  for (let i = 0; i < total; i += POR_PEDIDO) grupos.push(i);
  let feitas = 0;
  const fila = [...grupos];
  const trabalhar = async () => {
    while (fila.length) {
      const i = fila.shift()!;
      const ims = minis.slice(i, i + POR_PEDIDO), txs = textos.slice(i, i + POR_PEDIDO);
      let lidas: any[] = [];
      try { lidas = await classificar(ims, txs, i + 1); } catch (e) { if (!paginas.length && !fila.length) throw e; }
      ims.forEach((_, k) => {
        const n = i + k + 1;
        const x = lidas.find((y) => Number(y?.pagina) === n) || lidas[k] || {};
        paginas.push({ n, tipo: String(x.tipo || "outro").toLowerCase().trim(), legenda: String(x.legenda || "").trim(), dados: String(x.dados || "").trim(), texto: txs[k] || "" });
      });
      feitas += ims.length;
      aoProgresso?.({ fase: "lendo", feitas, total });
    }
  };
  await Promise.all([trabalhar(), trabalhar()]);
  paginas.sort((a, b) => a.n - b.n);
  if (!paginas.some((p) => p.tipo !== "outro")) throw new Error("A IA não conseguiu entender as páginas desse book. Tente de novo em alguns minutos.");

  // 3) os dados do projeto (nome, metragens, lazer, entrega...)
  aoProgresso?.({ fase: "dados", feitas: 0, total: 1 });
  let dados: any = {};
  for (let t = 0; t < 3; t++) {
    const { data } = await supabase.functions.invoke("inmovya-ia", { body: { acao: "book_dados", arquivo: arquivo.name, paginas: paginas.map(({ n, tipo, legenda, dados, texto }) => ({ n, tipo, legenda, dados, texto: texto.slice(0, 600) })) } });
    if (data?.ok) { dados = data.dados || {}; break; }
    if (data?.limite) { await dormir(Math.min(60, Math.max(5, Number(data.espera) || 20)) * 1000); continue; }
    break; // sem os dados, fica com as imagens: o corretor preenche
  }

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
  return { dados, paginas, fotos, plantas };
}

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

/** Junta o book com o anúncio já lido: fotos e plantas do book entram, e o que estiver vazio é preenchido. */
export function juntarBook(a: Anuncio, r: ResultadoBook): Anuncio {
  const p = partesDoBook(r);
  const vazio = (v: any) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);
  const out: any = { ...a };
  for (const k of ["titulo", "bairro", "area", "quartos", "suites", "vagas", "preco", "descricao"] as const) if (vazio(out[k]) && !vazio((p as any)[k])) out[k] = (p as any)[k];
  const urls = new Set(a.fotos.map((f) => f.url));
  out.fotos = [...(p.fotos || []).filter((f) => !urls.has(f.url)), ...a.fotos];
  const pls = new Set((a.plantas || []).map((x) => x.url));
  out.plantas = [...(a.plantas || []), ...(p.plantas || []).filter((x) => !pls.has(x.url))];
  out.lazer = [...new Set([...(a.lazer || []), ...(p.lazer || [])])];
  out.comodidades = [...new Set([...(a.comodidades || []), ...(p.comodidades || [])])];
  return out as Anuncio;
}
