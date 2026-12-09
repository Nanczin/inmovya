// leitor.mjs — "servidor" do WhatsApp num Android velho (Termux), sem Docker.
// Só LEITURA: conecta como aparelho conectado do WhatsApp do 8929, lê mensagens e etiquetas
// e manda para o Inmovya (O Plano). Nunca envia mensagem para ninguém.
//
// Usa a mesma porta de entrada do servidor da Oracle (função whatsapp-ponte):
//   parear → o Estevão aprova no Inmovya → QR Code aparece no Inmovya → lê com o 8929.
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import makeWASocket, { useMultiFileAuthState, DisconnectReason, Browsers, normalizeMessageContent, fetchLatestBaileysVersion } from "baileys";
import QRCode from "qrcode";
import pino from "pino";

const PONTE = process.env.PONTE_URL || "https://hhtzdxtythejyykrpgqw.supabase.co/functions/v1/whatsapp-ponte";
const PASTA = process.env.PASTA || join(homedir(), "inmovya-leitor");
const ARQ_ESTADO = join(PASTA, "estado.json");
const PASTA_LOGIN = join(PASTA, "login-whatsapp");
const DIAS = 10; // mensagens mais velhas que isso não interessam ao Plano
const POR_CONVERSA = 25; // últimas mensagens de cada conversa no histórico

mkdirSync(PASTA, { recursive: true });
const log = (...a) => console.log(new Date().toLocaleString("pt-BR"), ...a);
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const dig = (t) => String(t || "").replace(/\D/g, "");

// ---------- estado local ----------
let estado = { segredo: "", nomesEtiquetas: {}, etiquetasDoChat: {}, telefones: {}, nomes: {}, atividade: {}, naoLidas: {} };
try {
  if (existsSync(ARQ_ESTADO)) estado = { ...estado, ...JSON.parse(readFileSync(ARQ_ESTADO, "utf8")) };
} catch (e) {
  log("estado ilegível, começando do zero", e.message);
}
if (!estado.segredo) estado.segredo = randomBytes(32).toString("hex"); // gerado aqui; o Inmovya só aceita depois que o Estevão aprova
let salvarTimer = null;
const salvar = () => {
  clearTimeout(salvarTimer);
  salvarTimer = setTimeout(() => writeFileSync(ARQ_ESTADO, JSON.stringify(estado)), 2000);
};
writeFileSync(ARQ_ESTADO, JSON.stringify(estado));

// ---------- Inmovya ----------
async function inmovya(rota, corpo, assinar = true) {
  const texto = JSON.stringify(corpo);
  const headers = { "content-type": "application/json" };
  if (assinar) headers["x-ponte-assinatura"] = "sha256=" + createHmac("sha256", estado.segredo).update(texto).digest("hex");
  try {
    const r = await fetch(`${PONTE}/${rota}`, { method: "POST", headers, body: texto, signal: AbortSignal.timeout(60_000) });
    const t = await r.text();
    let j = {};
    try {
      j = JSON.parse(t);
    } catch {
      /* texto */
    }
    return { status: r.status, ...j };
  } catch (e) {
    return { status: 0, erro: e.message };
  }
}

let ultimoEstado = "";
async function mandarEstado(st, forcar = false) {
  const chave = st.status + (st.qr || "");
  if (!forcar && chave === ultimoEstado) return;
  ultimoEstado = chave;
  const r = await inmovya("estado", st);
  log("estado →", st.status, r.status === 200 ? "" : r.erro || r.status);
}

// ---------- conversas ----------
const pessoal = (jid) => /@(s\.whatsapp\.net|lid)$/.test(String(jid || ""));
const lembrarTelefone = (lid, pn) => {
  if (!lid || !pn || !/@lid$/.test(lid)) return;
  const d = dig(String(pn).split("@")[0].split(":")[0]);
  if (d.length >= 10 && estado.telefones[lid] !== d) {
    estado.telefones[lid] = d;
    salvar();
  }
};
let sock = null;
async function telefoneDe(jid) {
  if (/@s\.whatsapp\.net$/.test(jid)) return dig(jid.split("@")[0].split(":")[0]);
  if (estado.telefones[jid]) return estado.telefones[jid];
  try {
    const pn = await sock?.signalRepository?.lidMapping?.getPNForLID(jid);
    if (pn) lembrarTelefone(jid, pn);
  } catch {
    /* sem telefone conhecido */
  }
  return estado.telefones[jid] || null;
}

function textoDe(m) {
  const c = normalizeMessageContent(m.message);
  if (!c) return { texto: "", tipo: "" };
  if (c.conversation) return { texto: c.conversation, tipo: "chat" };
  if (c.extendedTextMessage?.text) return { texto: c.extendedTextMessage.text, tipo: "chat" };
  if (c.imageMessage) return { texto: c.imageMessage.caption || "[imagem]", tipo: "image" };
  if (c.videoMessage) return { texto: c.videoMessage.caption || "[vídeo]", tipo: "video" };
  if (c.audioMessage) return { texto: "[áudio]", tipo: "ptt" };
  if (c.documentMessage) return { texto: c.documentMessage.caption || `[documento${c.documentMessage.fileName ? ": " + c.documentMessage.fileName : ""}]`, tipo: "document" };
  if (c.documentWithCaptionMessage) return { texto: "[documento]", tipo: "document" };
  if (c.stickerMessage) return { texto: "[figurinha]", tipo: "sticker" };
  if (c.locationMessage) return { texto: "[localização]", tipo: "location" };
  if (c.contactMessage) return { texto: `[contato: ${c.contactMessage.displayName || ""}]`, tipo: "vcard" };
  if (c.buttonsResponseMessage) return { texto: c.buttonsResponseMessage.selectedDisplayText || "", tipo: "chat" };
  if (c.listResponseMessage) return { texto: c.listResponseMessage.title || "", tipo: "chat" };
  return { texto: "", tipo: "" }; // reação, apagada, protocolo etc.
}

const fila = []; // mensagens esperando ir para o Inmovya
const limite = () => Date.now() / 1000 - DIAS * 86400;
function guardar(m, doHistorico = false) {
  const jid = m.key?.remoteJid;
  if (!pessoal(jid) || !m.key?.id) return;
  if (m.key.remoteJidAlt) lembrarTelefone(jid, m.key.remoteJidAlt);
  const hora = Number(m.messageTimestamp || 0);
  if (hora && hora > (estado.atividade[jid] || 0)) estado.atividade[jid] = hora;
  if (!m.key.fromMe && m.pushName && !estado.nomes[jid]) estado.nomes[jid] = m.pushName;
  if (hora && hora < limite()) return;
  const { texto, tipo } = textoDe(m);
  if (!texto) return;
  fila.push({ id: m.key.id, chat_id: jid, de_mim: !!m.key.fromMe, texto: texto.slice(0, 2000), tipo, hora: hora || Math.floor(Date.now() / 1000), _h: doHistorico });
  salvar();
}

async function mandarMensagens() {
  if (!fila.length || !conectado) return;
  // no histórico, fica só com as últimas de cada conversa
  const porChat = new Map();
  for (const m of fila.splice(0)) {
    const l = porChat.get(m.chat_id) || [];
    l.push(m);
    porChat.set(m.chat_id, l);
  }
  const lote = [];
  for (const [jid, l] of porChat) {
    l.sort((a, b) => b.hora - a.hora);
    const tel = await telefoneDe(jid);
    for (const m of l.slice(0, POR_CONVERSA)) {
      const { _h, ...resto } = m;
      lote.push({ ...resto, telefone: tel, nome: m.de_mim ? null : estado.nomes[jid] || null });
    }
  }
  for (let i = 0; i < lote.length; i += 500) {
    const r = await inmovya("historico", { mensagens: lote.slice(i, i + 500) });
    if (r.status !== 200) {
      log("mensagens não foram:", r.erro || r.status);
      fila.push(...lote.slice(i));
      return;
    }
  }
  log("mensagens enviadas:", lote.length);
}

// ---------- etiquetas ----------
let etiquetasMudaram = true;
let ultimasEtiquetas = 0;
async function mandarEtiquetas() {
  if (!conectado) return;
  const chats = [];
  for (const [jid, ids] of Object.entries(estado.etiquetasDoChat)) {
    if (!pessoal(jid)) continue;
    const nomes = (ids || []).map((id) => estado.nomesEtiquetas[id]).filter(Boolean);
    if (!nomes.length) continue;
    chats.push({ chat_id: jid, telefone: await telefoneDe(jid), nome: estado.nomes[jid] || null, etiquetas: nomes, ultima_atividade: estado.atividade[jid] || null, nao_lidas: estado.naoLidas[jid] || 0 });
  }
  if (!Object.keys(estado.nomesEtiquetas).length) return; // ainda não recebeu as etiquetas do WhatsApp
  const r = await inmovya("etiquetas", { chats, completo: true });
  log("etiquetas enviadas:", chats.length, "conversas", r.status === 200 ? "" : r.erro || r.status);
  if (r.status === 200) {
    etiquetasMudaram = false;
    ultimasEtiquetas = Date.now();
  }
}

// ---------- WhatsApp ----------
let conectado = false;
let ligando = false;
async function ligarWhatsApp() {
  if (ligando) return;
  ligando = true;
  const { state, saveCreds } = await useMultiFileAuthState(PASTA_LOGIN);
  let version;
  try {
    version = (await fetchLatestBaileysVersion()).version;
  } catch {
    /* usa a padrão */
  }
  sock = makeWASocket({
    auth: state,
    version,
    logger: pino({ level: "silent" }),
    browser: Browsers.ubuntu("Inmovya Leitor"),
    markOnlineOnConnect: false, // não "rouba" as notificações do celular do 8929
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
  });
  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", async (u) => {
    if (u.qr) {
      const qr = await QRCode.toDataURL(u.qr, { margin: 1, width: 300 });
      log("QR Code novo — leia pelo Inmovya (Fila do WhatsApp → Servidor)");
      await mandarEstado({ status: "qr", qr });
    }
    if (u.connection === "open") {
      conectado = true;
      log("conectado ao WhatsApp");
      await mandarEstado({ status: "conectado", telefone: dig(String(sock.user?.id || "").split(":")[0].split("@")[0]) }, true);
    }
    if (u.connection === "close") {
      conectado = false;
      ligando = false;
      const codigo = u.lastDisconnect?.error?.output?.statusCode;
      if (codigo === DisconnectReason.loggedOut) {
        log("o WhatsApp desconectou este aparelho — vai pedir QR Code de novo");
        rmSync(PASTA_LOGIN, { recursive: true, force: true });
        estado.nomesEtiquetas = {};
        estado.etiquetasDoChat = {};
        salvar();
        await mandarEstado({ status: "desconectado", aviso: "O WhatsApp desconectou este aparelho. Leia o QR Code de novo." }, true);
        await dormir(10_000);
      } else {
        log("conexão caiu (", codigo || "?", ") — religando em 5 s");
        await dormir(5_000);
      }
      if (aprovado) ligarWhatsApp().catch((e) => log("não religou:", e.message));
    }
  });

  sock.ev.on("messages.upsert", ({ messages }) => {
    for (const m of messages || []) guardar(m);
  });
  sock.ev.on("messaging-history.set", ({ messages, contacts, chats, lidPnMappings }) => {
    for (const x of lidPnMappings || []) lembrarTelefone(x.lid, x.pn);
    for (const c of contacts || []) if (c.id && (c.name || c.notify)) estado.nomes[c.id] = c.name || c.notify;
    for (const c of chats || []) {
      if (!pessoal(c.id)) continue;
      if (c.unreadCount != null) estado.naoLidas[c.id] = c.unreadCount;
      const ts = Number(c.conversationTimestamp || 0);
      if (ts > (estado.atividade[c.id] || 0)) estado.atividade[c.id] = ts;
    }
    for (const m of messages || []) guardar(m, true);
    etiquetasMudaram = true;
  });
  sock.ev.on("lid-mapping.update", (x) => {
    for (const p of Array.isArray(x) ? x : [x]) lembrarTelefone(p?.lid, p?.pn);
  });
  sock.ev.on("contacts.upsert", (l) => {
    for (const c of l || []) if (c.id && (c.name || c.notify)) estado.nomes[c.id] = c.name || c.notify;
    salvar();
  });
  sock.ev.on("contacts.update", (l) => {
    for (const c of l || []) if (c.id && (c.name || c.notify)) estado.nomes[c.id] = c.name || c.notify;
    salvar();
  });
  sock.ev.on("chats.upsert", (l) => {
    for (const c of l || []) if (pessoal(c.id) && c.unreadCount != null) estado.naoLidas[c.id] = c.unreadCount;
  });
  sock.ev.on("chats.update", (l) => {
    for (const c of l || []) if (pessoal(c.id) && c.unreadCount != null) estado.naoLidas[c.id] = c.unreadCount;
  });

  sock.ev.on("labels.edit", (l) => {
    if (!l?.id) return;
    if (l.deleted) delete estado.nomesEtiquetas[l.id];
    else if (l.name) estado.nomesEtiquetas[l.id] = l.name;
    etiquetasMudaram = true;
    salvar();
  });
  sock.ev.on("labels.association", ({ association, type }) => {
    if (!association?.chatId || !association.labelId || association.type !== "label_jid") return;
    const jid = association.chatId;
    const atual = new Set(estado.etiquetasDoChat[jid] || []);
    if (type === "add") atual.add(association.labelId);
    else atual.delete(association.labelId);
    if (atual.size) estado.etiquetasDoChat[jid] = [...atual];
    else delete estado.etiquetasDoChat[jid];
    etiquetasMudaram = true;
    salvar();
  });
}

// ---------- laço principal ----------
let aprovado = false;
let ultimoSinal = 0;
log("leitor do Inmovya ligado (só leitura). Pasta:", PASTA);
for (;;) {
  try {
    if (!aprovado) {
      const p = await inmovya("parear", { segredo: estado.segredo }, false);
      if (p.aprovado) {
        aprovado = true;
        log("aprovado no Inmovya — ligando o WhatsApp");
        await mandarEstado({ status: "iniciando" }, true);
        await ligarWhatsApp();
      } else log("aguardando você aprovar no Inmovya (Fila do WhatsApp → Servidor)", p.erro || "");
    } else {
      await mandarMensagens();
      if (etiquetasMudaram ? Date.now() - ultimasEtiquetas > 60_000 : Date.now() - ultimasEtiquetas > 30 * 60_000) await mandarEtiquetas();
      if (Date.now() - ultimoSinal > 5 * 60_000) {
        ultimoSinal = Date.now();
        if (conectado) await mandarEstado({ status: "conectado", telefone: dig(String(sock?.user?.id || "").split(":")[0].split("@")[0]) }, true);
        // se foi desconectado no Inmovya, volta a pedir aprovação
        const p = await inmovya("parear", { segredo: estado.segredo }, false);
        if (p.status === 200 && !p.aprovado) {
          log("o Inmovya desconectou este leitor — aguardando nova aprovação");
          aprovado = false;
          try {
            sock?.end(undefined);
          } catch {
            /* já fechado */
          }
        }
      }
    }
  } catch (e) {
    log("erro:", e.message);
  }
  await dormir(aprovado ? 20_000 : 20_000);
}
