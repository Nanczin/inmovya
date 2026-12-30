// Cria a apresentação do imóvel em PDF (direto no navegador, sem janela de impressão), guarda no Inmovya
// e envia pelo WhatsApp (OpenWA) com um texto que especifica cada coisa do imóvel.
// Regras do Estevão: sem link do anúncio, sem portal e sem rua; só o preço cheio; termina com pergunta.
import { supabase } from "@/integrations/supabase/client";
import { brl0 } from "@/lib/fluxoObra";
import { calcular, entregaFutura, lugarDeVerdade, noLugar, htmlApresentacao, pedirMinhaFoto, prepararFotos, urlsParaPreparar, fotoManual, ultimaFotoWhatsApp, type Anuncio, type Opcoes } from "@/lib/apresentacaoImovel";

const pn = (n?: string | null) => { const p = String(n || "").trim().split(/\s+/)[0] || ""; return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : ""; };
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Texto do WhatsApp com cada especificação do imóvel (cabe na legenda do WhatsApp: até ~1000 caracteres). */
export function fichaDoImovel(a: Anuncio, o: Opcoes, cliente = ""): string {
  // texto curto que vai junto do PDF: gancho, o essencial em poucas linhas e UMA chamada clara para responder
  const c = calcular(a, o);
  const nome = pn(cliente);
  const studio = /studio|kitnet|kitchenette/i.test(a.tipo || "");
  const tipo = studio ? "Studio" : (a.tipo || "Imóvel").replace(/([a-z])([A-Z])/g, "$1 $2");
  const investe = o.objetivo === "investimento";
  const naPlanta = entregaFutura(a);
  const ondeTxt = a.bairro ? ` ${noLugar(a.bairro)}` : "";
  const linhas: string[] = [];
  // 1) gancho
  linhas.push(
    investe
      ? `${nome ? `${nome}, achei` : "Achei"} uma oportunidade${naPlanta ? " na planta" : ""}${ondeTxt} que encaixa no que você procura 👇`
      : `${nome ? `${nome}, achei` : "Achei"} um${/^(casa|cobertura)/i.test(tipo) ? "a" : ""} ${tipo.toLowerCase()}${ondeTxt} com a sua cara 👇`,
  );
  linhas.push("");
  // 2) o essencial
  const ficha = [studio ? "Studio" : a.quartos ? plural(a.quartos, "dorm.", "dorms.") : tipo, a.area ? `${a.area} m²` : "", a.vagas ? plural(a.vagas, "vaga", "vagas") : "sem vaga"].filter(Boolean);
  linhas.push(`🏢 *${ficha.join(" · ")}*`);
  if (a.preco) linhas.push(`💰 ${/órulo/i.test(a.fonte || "") ? "A partir de " : ""}*${brl0(a.preco)}*`);
  if (naPlanta) linhas.push(`🗓️ Entrega: *${a.entrega}*`);
  if (investe && a.preco) linhas.push(`📈 Aluguel de referência: *≈ ${brl0(a.preco * 0.01)}/mês* (1% ao mês)`);
  else if (!investe && (a.condominio || a.iptu)) linhas.push(`🧾 Custo fixo ≈ ${brl0(c.custoMes)}/mês (condomínio + IPTU)`);
  // perto de: só geradores de demanda (metrô/trem, faculdade, hospital, shopping), um de cada tipo, nessa ordem
  // investimento e moradia: primeiro o que gera demanda (metrô, faculdade, hospital, shopping);
  // em moradia completa com o dia a dia (mercado, escola, parque)
  const ORDEM_DEMANDA = ["Metrô/trem", "Faculdade", "Hospital", "Shopping", ...(investe ? [] : ["Mercado", "Escola", "Parque"])];
  const demanda = ORDEM_DEMANDA.map((t) => (a.perto || []).find((p) => p.tipo === t && p.nome && lugarDeVerdade(p))).filter(Boolean) as { nome: string; tipo: string }[];
  const rotulo = (p: { nome: string; tipo: string }) => (p.tipo === "Metrô/trem" ? (/esta[çc][ãa]o|metr[ôo]/i.test(p.nome) ? p.nome : `Estação ${p.nome}`) : p.tipo === "Shopping" && !/shopping/i.test(p.nome) ? `Shopping ${p.nome}` : p.nome);
  const lazer = (a.lazer || []).slice(0, 3).join(", ");
  if (demanda.length) linhas.push(`📍 Perto de: ${demanda.slice(0, 3).map(rotulo).join(" · ")}`);
  else if (a.pertoMetro) linhas.push("📍 Perto do metrô");
  else if (lazer) linhas.push(`🏊 ${lazer}`);
  linhas.push("");
  linhas.push("📎 Na apresentação estão as fotos, as plantas e as contas completas.");
  linhas.push("");
  // 3) chamada para ação: uma pergunta, resposta fácil
  linhas.push(
    investe
      ? naPlanta
        ? "👉 Quer que eu separe a melhor unidade disponível e te mande a simulação de pagamento? Me responde *SIM*."
        : "👉 Quer que eu confirme a disponibilidade e te mostre os números de perto? Me responde *SIM* que eu agendo."
      : "👉 Quer conhecer pessoalmente? Me diz o melhor dia que eu agendo a visita.",
  );
  return linhas.join("\n").slice(0, 1024);
}

/** Monta o PDF (uma página A4 por seção) a partir da mesma apresentação da tela. */
export async function gerarPdfApresentacao(a: Anuncio, o: Opcoes, aoAndar?: (t: string) => void): Promise<Blob> {
  // html-to-image desenha a página com o próprio navegador (SVG foreignObject): texto, espaços e fotos saem iguais à tela
  const [{ toJpeg }, { jsPDF }] = await Promise.all([import("html-to-image"), import("jspdf")]);
  aoAndar?.("Ajustando as fotos…");
  const [prontas, minhaFoto] = await Promise.all([
    prepararFotos(urlsParaPreparar(a, o), (f, t) => aoAndar?.(`Ajustando as fotos (${f} de ${t})…`)),
    pedirMinhaFoto(o.corretorFone).catch(() => null),
  ]);
  const html = htmlApresentacao(a, { ...o, corretorFoto: minhaFoto || fotoManual() || ultimaFotoWhatsApp() || o.corretorFoto || null }, prontas, { previa: true })
    .replace("</body>", "<style>body{background:#fff!important}.pagina{margin:0!important;box-shadow:none!important}</style></body>");
  const fr = document.createElement("iframe");
  fr.setAttribute("aria-hidden", "true");
  fr.style.cssText = "position:fixed;left:-12000px;top:0;width:800px;height:1200px;border:0;opacity:0;pointer-events:none";
  document.body.appendChild(fr);
  try {
    const doc = fr.contentDocument!;
    doc.open();
    doc.write(html);
    doc.close();
    aoAndar?.("Montando as páginas…");
    await new Promise((ok) => (doc.readyState === "complete" ? ok(null) : fr.addEventListener("load", () => ok(null), { once: true })));
    await Promise.race([(doc as any).fonts?.ready || Promise.resolve(), new Promise((ok) => setTimeout(ok, 6000))]);
    // espera as fotos de fundo
    const urls = [...doc.querySelectorAll<HTMLElement>('[style*="background-image"]')].map((e) => /url\(["']?([^"')]+)["']?\)/.exec(e.style.backgroundImage)?.[1]).filter(Boolean) as string[];
    await Promise.race([Promise.all(urls.map((u) => new Promise((ok) => { const i = new Image(); i.onload = i.onerror = () => ok(null); i.src = u; }))), new Promise((ok) => setTimeout(ok, 15000))]);
    await new Promise((ok) => setTimeout(ok, 300));
    const paginas = [...doc.querySelectorAll<HTMLElement>("section.pagina")];
    if (!paginas.length) throw new Error("A apresentação ficou vazia.");
    const pdf = new jsPDF({ unit: "mm", format: "a4", compress: true });
    for (let i = 0; i < paginas.length; i++) {
      aoAndar?.(`Gerando o PDF (página ${i + 1} de ${paginas.length})…`);
      const el = paginas[i];
      const jpg = await toJpeg(el, { quality: 0.85, pixelRatio: 1.6, backgroundColor: "#ffffff", width: el.offsetWidth, height: el.offsetHeight, cacheBust: false, skipAutoScale: true });
      if (i) pdf.addPage();
      pdf.addImage(jpg, "JPEG", 0, 0, 210, 297, undefined, "FAST");
      // botões e telefone continuam clicáveis no PDF (abre o WhatsApp)
      const base = el.getBoundingClientRect(), esc = 210 / (el.offsetWidth || 1);
      el.querySelectorAll<HTMLElement>("[data-link]").forEach((b) => {
        const r = b.getBoundingClientRect();
        const url = b.getAttribute("data-link") || "";
        if (url && r.width && r.height) pdf.link((r.left - base.left) * esc, (r.top - base.top) * esc, r.width * esc, r.height * esc, { url });
      });
    }
    return pdf.output("blob");
  } finally {
    fr.remove();
  }
}

const nomeArquivo = (a: Anuncio, cliente: string) =>
  `Apresentacao ${a.tipo || "imovel"} ${a.bairro || ""}${cliente ? ` - ${pn(cliente)}` : ""}.pdf`.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w .-]+/g, "").replace(/\s+/g, " ").trim();

/** Guarda o PDF no Inmovya e devolve um link temporário (o OpenWA baixa por ele para enviar). */
export async function guardarPdf(blob: Blob, a: Anuncio, cliente: string) {
  const { data: u } = await supabase.auth.getUser();
  if (!u?.user) throw new Error("Faça login no Inmovya.");
  const caminho = `${u.user.id}/${crypto.randomUUID()}.pdf`;
  const { error } = await supabase.storage.from("apresentacoes").upload(caminho, blob, { contentType: "application/pdf", upsert: false });
  if (error) throw new Error(`Não consegui guardar o PDF: ${error.message}`);
  const { data, error: e2 } = await supabase.storage.from("apresentacoes").createSignedUrl(caminho, 60 * 60 * 24 * 30);
  if (e2 || !data?.signedUrl) throw new Error("Não consegui gerar o link do PDF.");
  return { url: data.signedUrl, caminho, nome: nomeArquivo(a, cliente) };
}

export function baixarBlob(blob: Blob, nome: string) {
  const url = URL.createObjectURL(blob);
  const el = document.createElement("a");
  el.href = url;
  el.download = nome;
  document.body.appendChild(el);
  el.click();
  el.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export { nomeArquivo };

/** Envia a apresentação (PDF) com o texto junto, pelo WhatsApp do OpenWA. Sem OpenWA: baixa o PDF e copia o texto. */
export async function enviarApresentacaoWhatsApp(a: Anuncio, o: Opcoes, lead: { nome?: string | null; telefone?: string | null }, texto: string, aoAndar?: (t: string) => void, pdfPronto?: Blob | null): Promise<"enviado" | "baixado"> {
  if (!lead.telefone) throw new Error("Esse lead não tem telefone.");
  const { enviarMidiaPorUrl, esperaParaEnviar, statusOpenWA } = await import("@/lib/openwa");
  const st = await statusOpenWA();
  const pdf = pdfPronto || (await gerarPdfApresentacao(a, { ...o, cliente: lead.nome || o.cliente }, aoAndar));
  if (!st.ligado || st.status !== "ready") {
    baixarBlob(pdf, nomeArquivo(a, lead.nome || ""));
    await navigator.clipboard.writeText(texto).catch(() => {});
    return "baixado";
  }
  const falta = esperaParaEnviar();
  if (falta > 0) {
    aoAndar?.(`Aguardando o tempo entre envios (${Math.ceil(falta / 1000)} s)…`);
    await new Promise((ok) => setTimeout(ok, falta + 500));
  }
  aoAndar?.("Guardando o PDF…");
  const g = await guardarPdf(pdf, a, lead.nome || "");
  aoAndar?.("Enviando pelo WhatsApp…");
  await enviarPdfOuLink(lead.telefone, g, texto, pdf, aoAndar);
  return "enviado";
}

/** Tenta mandar o PDF como arquivo; se o WhatsApp do OpenWA recusar, manda o texto com o link do PDF (o nosso, não o do anúncio). */
export async function enviarPdfOuLink(telefone: string, g: { url: string; nome: string }, texto: string, pdf: Blob, aoAndar?: (t: string) => void): Promise<"arquivo" | "link"> {
  const { enviarMidiaPorUrl, enviarTexto } = await import("@/lib/openwa");
  try {
    await enviarMidiaPorUrl(telefone, { tipo: "arquivo", url: g.url, nomeArquivo: g.nome, legenda: texto, blob: pdf });
    return "arquivo";
  } catch (e: any) {
    console.warn("PDF como arquivo falhou, mandando o link:", e?.message);
    aoAndar?.("O WhatsApp recusou o arquivo: mandando o texto com o link do PDF…");
    await enviarTexto(telefone, `${texto}\n\n📄 Apresentação completa (PDF): ${g.url}`);
    return "link";
  }
}
