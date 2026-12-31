// Ler um projeto inteiro para o conhecimento do Movy: book (PDF), tabela de preços (Excel/CSV/PDF/foto),
// mapa, memorial… Tudo é lido aqui no navegador e só o TEXTO vai para a IA. Os arquivos não ficam guardados
// em lugar nenhum: o que fica é a ficha do projeto (alguns KB) no conhecimento do Copiloto.
import { supabase } from "@/integrations/supabase/client";

export type Etapa = { texto: string; feito?: number; total?: number };
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MAX_PAGINAS = 80;
const MAX_VISAO = 24; // páginas só com imagem que a IA olha (cada uma custa um pedido)
const PEDACO = 16000;
/** Pelo nome, parece documento (matrícula, certidão, contrato…)? Aí a IA transcreve em vez de descrever. */
export const pareceDocumento = (nome: string) =>
  /matr[ií]cula|certid|contrato|scp|spe|alvar|registro|incorpora[cç][aã]o|memorial|escritura|cnpj|estatuto|ata\b|procura[cç]|habite|iptu|onus|ônus|documento/i.test(nome);

async function chamar(fn: "inmovya-ia" | "inmovya-midia", body: any) {
  for (let t = 0; t < 5; t++) {
    const { data, error } = await supabase.functions.invoke(fn, { body });
    if (error) throw new Error("O servidor da Inmovya IA não respondeu. Tente de novo.");
    if (data?.ok) return data;
    if (data?.limite) {
      await dormir(Math.min(60, Math.max(5, Number(data.espera) || 20)) * 1000);
      continue;
    }
    throw new Error(data?.erro || "A IA não conseguiu ler.");
  }
  throw new Error("O limite grátis do Groq encheu agora. Tente de novo em alguns minutos.");
}

async function abrirPdf(arquivo: File) {
  const pdfjs: any = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  return pdfjs.getDocument({ data: new Uint8Array(await arquivo.arrayBuffer()) }).promise;
}

async function miniaturaDaPagina(pg: any, lado = 1100) {
  const base = pg.getViewport({ scale: 1 });
  const escala = lado / Math.max(base.width, base.height);
  const vp = pg.getViewport({ scale: escala });
  const c = document.createElement("canvas");
  c.width = Math.round(vp.width);
  c.height = Math.round(vp.height);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  await pg.render({ canvasContext: ctx, viewport: vp, canvas: c }).promise;
  const url = c.toDataURL("image/jpeg", 0.75);
  c.width = c.height = 0;
  return url;
}

async function imagemParaDataUrl(f: File) {
  const bmp = await createImageBitmap(f);
  const k = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const url = c.toDataURL("image/jpeg", 0.8);
  c.width = c.height = 0;
  return url;
}

// a IA olha a imagem (página sem texto, foto de tabela, mapa) e devolve o que está escrito/mostrado
async function olhar(imagens: string[], inicio: number, documento = false) {
  if (documento) {
    const d = await chamar("inmovya-midia", { acao: "documento_paginas", imagens, inicio });
    return ((d.paginas as any[]) || []).map((p) => String(p.texto || "").trim()).filter(Boolean);
  }
  const d = await chamar("inmovya-midia", { acao: "book_paginas", imagens, textos: imagens.map(() => ""), inicio });
  return ((d.paginas as any[]) || []).map((p) => [p.legenda, p.dados].filter(Boolean).join(": ")).filter(Boolean);
}

// Word (.docx): o texto fica num XML dentro do arquivo
async function textoDoDocx(f: File) {
  const { unzipSync, strFromU8 } = await import("fflate");
  const zip = unzipSync(new Uint8Array(await f.arrayBuffer()), { filter: (a) => a.name === "word/document.xml" });
  const xml = zip["word/document.xml"] ? strFromU8(zip["word/document.xml"]) : "";
  return xml
    .replace(/<w:tab\/>/g, " ")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Tira o texto de um arquivo: PDF (texto + IA nas páginas só com imagem), Excel/CSV, foto, txt/md. */
export async function textoDoArquivo(f: File, aoAndar?: (e: Etapa) => void, documento = pareceDocumento(f.name)): Promise<string> {
  const nome = f.name.toLowerCase();
  if (/\.docx$/.test(nome)) {
    aoAndar?.({ texto: `Lendo ${f.name}` });
    return await textoDoDocx(f);
  }
  if (/\.(pdf)$/.test(nome) || f.type === "application/pdf") {
    const pdf = await abrirPdf(f).catch(() => {
      throw new Error(`Não consegui abrir “${f.name}” (pode estar protegido por senha).`);
    });
    const total = Math.min(pdf.numPages, MAX_PAGINAS);
    const partes: string[] = [];
    const semTexto: { n: number; url: string }[] = [];
    const porVez = documento ? 2 : 3;
    for (let n = 1; n <= total; n++) {
      aoAndar?.({ texto: `Lendo ${f.name}`, feito: n, total });
      const pg = await pdf.getPage(n);
      let t = "";
      try {
        const tc = await pg.getTextContent();
        t = (tc.items || []).map((i: any) => i.str || "").join(" ").replace(/\s+/g, " ").trim();
      } catch {
        /* página só com imagem */
      }
      if (t.length >= 60) partes.push(`[pág. ${n}] ${t}`);
      else if (semTexto.length < MAX_VISAO) semTexto.push({ n, url: await miniaturaDaPagina(pg, documento ? 1600 : 1100) });
      pg.cleanup?.();
    }
    pdf.destroy?.();
    // páginas que são só imagem (book de vendas costuma ser assim): a IA olha, 3 por vez
    for (let i = 0; i < semTexto.length; i += porVez) {
      aoAndar?.({ texto: documento ? `A IA está transcrevendo o documento ${f.name}` : `A IA está olhando as imagens de ${f.name}`, feito: Math.min(i + porVez, semTexto.length), total: semTexto.length });
      const grupo = semTexto.slice(i, i + porVez);
      try {
        const vistas = await olhar(grupo.map((g) => g.url), grupo[0].n, documento);
        vistas.forEach((v, k) => partes.push(`[pág. ${grupo[k]?.n ?? grupo[0].n + k}] ${v}`));
      } catch (e) {
        if (!partes.length) throw e;
        break; // já tem texto suficiente: segue sem o resto das imagens
      }
    }
    partes.sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0]));
    return partes.join("\n");
  }
  if (/\.(xlsx|xlsm|xls|ods)$/.test(nome)) {
    aoAndar?.({ texto: `Lendo a planilha ${f.name}` });
    const XLSX: any = await import("xlsx");
    const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
    return wb.SheetNames.map((s: string) => {
      const csv: string = XLSX.utils.sheet_to_csv(wb.Sheets[s], { FS: " | ", blankrows: false });
      const linhas = csv.split("\n").map((l) => l.replace(/(\s*\|\s*)+$/g, "").trim()).filter((l) => l.replace(/[|\s]/g, "").length > 0);
      return `[aba ${s}]\n${linhas.join("\n")}`;
    }).join("\n\n");
  }
  if (/\.(png|jpe?g|webp|heic)$/.test(nome) || f.type.startsWith("image/")) {
    aoAndar?.({ texto: `A IA está olhando ${f.name}` });
    return (await olhar([await imagemParaDataUrl(f)], 1, documento)).join("\n");
  }
  if (/\.(txt|md|csv)$/.test(nome) || f.type.startsWith("text/")) return await f.text();
  throw new Error(`“${f.name}”: use PDF, Word (.docx), Excel, CSV, foto (JPG/PNG) ou texto.`);
}

/** Lê todos os arquivos e devolve a ficha do projeto pronta para guardar no conhecimento. */
export async function montarFichaDoProjeto(
  opcoes: { projeto: string; arquivos: File[]; pesquisar: boolean; fichaAtual?: string; documentos?: Set<File> },
  aoAndar?: (e: Etapa) => void,
): Promise<{ titulo: string; ficha: string; pesquisou: boolean; lidos: { nome: string; ok: boolean; detalhe: string }[] }> {
  const fatos: string[] = [];
  const lidos: { nome: string; ok: boolean; detalhe: string }[] = [];
  // arquivos de texto (.md/.txt): a IA tira só o essencial e junta na ficha
  const ehTexto = (f: File) => /\.(md|txt|markdown)$/i.test(f.name);
  const textos: string[] = [];
  for (const f of opcoes.arquivos.filter(ehTexto)) {
    try {
      const r = await resumirArquivo(f, opcoes.projeto, aoAndar);
      lidos.push({ nome: f.name, ok: !!r.resumo, detalhe: r.resumo ? "resumido no essencial" : "não achei o que resumir" });
      if (r.resumo) textos.push(`## ${r.titulo || f.name.replace(/\.[^.]+$/, "")}\n${r.resumo}`);
    } catch (e) {
      lidos.push({ nome: f.name, ok: false, detalhe: (e as Error).message });
    }
  }
  const outros = opcoes.arquivos.filter((f) => !ehTexto(f));
  if (!outros.length) {
    if (!textos.length) throw new Error("Os arquivos estão vazios.");
    const novo = textos.join("\n\n");
    const data = new Date().toLocaleDateString("pt-BR");
    const ficha = opcoes.fichaAtual ? `${opcoes.fichaAtual.trim()}\n\n--- adicionado em ${data} ---\n${novo}` : novo;
    return { titulo: opcoes.projeto || opcoes.arquivos[0].name.replace(/\.[^.]+$/, ""), ficha, pesquisou: false, lidos };
  }
  for (const f of outros) {
    let texto = "";
    try {
      texto = (await textoDoArquivo(f, aoAndar, opcoes.documentos ? opcoes.documentos.has(f) : pareceDocumento(f.name))).trim();
    } catch (e) {
      lidos.push({ nome: f.name, ok: false, detalhe: (e as Error).message });
      continue;
    }
    if (!texto) { lidos.push({ nome: f.name, ok: false, detalhe: "não achei texto nem imagem que a IA conseguisse ler" }); continue; }
    lidos.push({ nome: f.name, ok: true, detalhe: `${texto.length.toLocaleString("pt-BR")} caracteres lidos` });
    // arquivo grande vai em pedaços; cada pedaço vira uma lista de fatos
    const pedacos: string[] = [];
    for (let i = 0; i < texto.length && pedacos.length < 8; i += PEDACO) pedacos.push(texto.slice(i, i + PEDACO));
    for (let k = 0; k < pedacos.length; k++) {
      aoAndar?.({ texto: `Organizando o que tem em ${f.name}`, feito: k + 1, total: pedacos.length });
      const d = await chamar("inmovya-ia", { acao: "projeto_trecho", projeto: opcoes.projeto, arquivo: f.name, parte: k + 1, texto: pedacos[k] });
      fatos.push(`### ${f.name}${pedacos.length > 1 ? ` (parte ${k + 1})` : ""}\n${d.fatos}`);
    }
  }
  if (!fatos.length && !textos.length) throw new Error(`Não consegui ler nenhum arquivo: ${lidos.map((l) => `${l.nome} (${l.detalhe})`).join("; ")}`);
  if (!fatos.length) {
    const novo = textos.join("\n\n");
    const data = new Date().toLocaleDateString("pt-BR");
    return { titulo: opcoes.projeto || "Conhecimento", ficha: opcoes.fichaAtual ? `${opcoes.fichaAtual.trim()}\n\n--- adicionado em ${data} ---\n${novo}` : novo, pesquisou: false, lidos };
  }
  aoAndar?.({ texto: opcoes.pesquisar ? "Pesquisando a incorporadora e a região na internet e montando a ficha" : "Montando a ficha do projeto" });
  // a ficha que já existe NÃO vai para a IA reescrever (ficha grande seria cortada): o material novo entra no fim
  const d = await chamar("inmovya-ia", { acao: "ficha_projeto", projeto: opcoes.projeto, fatos: fatos.join("\n\n"), pesquisar: opcoes.pesquisar && !opcoes.fichaAtual, atual: "" });
  const titulo = String(d.titulo || "").trim() || `Projeto — ${opcoes.projeto || "sem nome"}`;
  const novo = [String(d.ficha || "").trim(), ...textos].filter(Boolean).join("\n\n");
  const ficha = opcoes.fichaAtual ? `${opcoes.fichaAtual.trim()}\n\n--- adicionado em ${new Date().toLocaleDateString("pt-BR")} ---\n${novo}` : novo;
  return { titulo, ficha, pesquisou: !!d.pesquisou, lidos };
}

/** Lê um arquivo e devolve só o essencial, resumido em tópicos (o documento inteiro não é guardado). */
export async function resumirArquivo(f: File, tema = "", aoAndar?: (e: Etapa) => void): Promise<{ titulo: string; resumo: string }> {
  const texto = (/\.(md|txt|markdown|csv)$/i.test(f.name) ? await f.text() : await textoDoArquivo(f, aoAndar)).trim();
  if (!texto) throw new Error(`Não achei texto em ${f.name}.`);
  const pedacos: string[] = [];
  for (let i = 0; i < texto.length && pedacos.length < 6; i += PEDACO) pedacos.push(texto.slice(i, i + PEDACO));
  const partes: string[] = [];
  let titulo = "";
  for (let k = 0; k < pedacos.length; k++) {
    aoAndar?.({ texto: `Resumindo o essencial de ${f.name}`, feito: k + 1, total: pedacos.length });
    const d = await chamar("inmovya-ia", { acao: "resumo_conhecimento", arquivo: f.name, tema, texto: pedacos[k] });
    titulo ||= String(d.titulo || "");
    partes.push(String(d.resumo || ""));
  }
  // arquivo grande: junta os resumos das partes num só
  if (partes.length > 1) {
    aoAndar?.({ texto: `Juntando o resumo de ${f.name}` });
    const d = await chamar("inmovya-ia", { acao: "resumo_conhecimento", arquivo: f.name, tema, texto: partes.join("\n\n") });
    return { titulo: String(d.titulo || titulo), resumo: String(d.resumo || "") };
  }
  return { titulo, resumo: partes[0] || "" };
}
