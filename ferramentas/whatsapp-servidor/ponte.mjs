// ponte.mjs — roda no servidor (Oracle), ao lado do OpenWA.
// Só LEITURA: liga a sessão do WhatsApp, manda o QR Code e o estado para o Inmovya,
// e a cada 30 min manda as etiquetas e as mensagens novas das conversas com etiqueta.
// Nunca envia mensagem para ninguém.
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const OPENWA = process.env.OPENWA_URL || "http://openwa:2785";
const PONTE = process.env.PONTE_URL || "https://hhtzdxtythejyykrpgqw.supabase.co/functions/v1/whatsapp-ponte";
const SESSAO = process.env.SESSAO || "inmovya-8929";
const ARQ_CHAVE = process.env.ARQ_CHAVE || "/openwa-data/.api-key";
const ARQ_ESTADO = "/dados/estado.json";
const A_CADA_MS = 20_000;
const ETIQUETAS_A_CADA_MS = 30 * 60_000;

const log = (...a) => console.log(new Date().toISOString(), ...a);
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- estado local (segredo da assinatura, o que já foi lido) ----------
let estado = { segredo: "", webhook: false, visto: {}, telefones: {} };
try {
  if (existsSync(ARQ_ESTADO)) estado = { ...estado, ...JSON.parse(readFileSync(ARQ_ESTADO, "utf8")) };
} catch (e) {
  log("estado ilegível, começando do zero", e.message);
}
if (!estado.segredo) estado.segredo = randomBytes(32).toString("hex"); // gerado aqui; só o Inmovya fica sabendo, no pareamento
const salvar = () => writeFileSync(ARQ_ESTADO, JSON.stringify(estado));
salvar();

// ---------- OpenWA ----------
let chave = "";
function lerChave() {
  try {
    chave = readFileSync(ARQ_CHAVE, "utf8").trim();
  } catch {
    chave = "";
  }
  return chave;
}
async function wa(caminho, opcoes = {}) {
  if (!chave && !lerChave()) throw new Error("chave do OpenWA ainda não existe");
  const r = await fetch(`${OPENWA}/api${caminho}`, {
    ...opcoes,
    headers: { "X-API-Key": chave, "content-type": "application/json", ...(opcoes.headers || {}) },
    signal: AbortSignal.timeout(60_000),
  });
  const t = await r.text();
  let j = null;
  try {
    j = t ? JSON.parse(t) : null;
  } catch {
    /* texto */
  }
  if (r.status === 401) chave = ""; // a chave pode ter mudado: lê de novo
  if (!r.ok) throw new Error(`OpenWA ${r.status} ${caminho}: ${t.slice(0, 200)}`);
  return j;
}

// ---------- Inmovya (assinado) ----------
async function inmovya(rota, corpo, assinar = true) {
  const texto = JSON.stringify(corpo);
  const headers = { "content-type": "application/json" };
  if (assinar) headers["x-ponte-assinatura"] = "sha256=" + createHmac("sha256", estado.segredo).update(texto).digest("hex");
  const r = await fetch(`${PONTE}/${rota}`, { method: "POST", headers, body: texto, signal: AbortSignal.timeout(60_000) });
  const t = await r.text();
  let j = {};
  try {
    j = JSON.parse(t);
  } catch {
    /* texto */
  }
  return { status: r.status, ...j };
}

// ---------- sessão ----------
let sessaoId = null;
async function garantirSessao() {
  const lista = (await wa(`/sessions?name=${encodeURIComponent(SESSAO)}`)) || [];
  let s = (Array.isArray(lista) ? lista : []).find((x) => x.name === SESSAO);
  if (!s) {
    log("criando a sessão", SESSAO);
    s = await wa("/sessions", { method: "POST", body: JSON.stringify({ name: SESSAO }) });
  }
  sessaoId = s.id;
  if (["created", "disconnected", "failed"].includes(s.status)) {
    log("iniciando a sessão (estava", s.status + ")");
    try {
      s = await wa(`/sessions/${sessaoId}/start`, { method: "POST" });
    } catch (e) {
      log("não iniciou:", e.message);
    }
  }
  return s;
}

async function garantirWebhook() {
  if (estado.webhook) return;
  const url = `${PONTE}/evento`;
  const lista = (await wa(`/sessions/${sessaoId}/webhooks`)) || [];
  if (!(Array.isArray(lista) ? lista : []).some((w) => w.url === url)) {
    await wa(`/sessions/${sessaoId}/webhooks`, {
      method: "POST",
      body: JSON.stringify({ url, events: ["message.received", "message.sent", "session.qr", "session.authenticated", "session.disconnected"], secret: estado.segredo }),
    });
    log("webhook criado");
  }
  estado.webhook = true;
  salvar();
}

// ---------- etiquetas e histórico ----------
const dig = (t) => String(t || "").replace(/\D/g, "");
async function telefoneDe(chatId) {
  if (/@c\.us$/.test(chatId)) return dig(chatId.split("@")[0]);
  if (estado.telefones[chatId] !== undefined) return estado.telefones[chatId];
  try {
    const r = await wa(`/sessions/${sessaoId}/contacts/${encodeURIComponent(chatId)}/phone`);
    estado.telefones[chatId] = r?.phone ? dig(r.phone) : null;
  } catch {
    estado.telefones[chatId] = null;
  }
  return estado.telefones[chatId];
}
const textoDe = (m) => {
  const tipo = String(m.type || "chat");
  let t = String(m.body || "");
  if (/^data:|^\/9j\//.test(t)) t = "";
  if (!t && tipo !== "chat" && tipo !== "text") t = `[${/ptt|audio/.test(tipo) ? "áudio" : /image/.test(tipo) ? "imagem" : /video/.test(tipo) ? "vídeo" : /document/.test(tipo) ? "documento" : tipo}]`;
  return t;
};

async function enviarEtiquetas() {
  const labels = (await wa(`/sessions/${sessaoId}/labels`)) || [];
  const porChat = new Map();
  for (const l of labels) {
    let chats = [];
    try {
      chats = (await wa(`/sessions/${sessaoId}/labels/${encodeURIComponent(l.id)}/chats`)) || [];
    } catch (e) {
      log("etiqueta", l.name, "não leu:", e.message);
    }
    for (const c of chats) {
      if (!c?.id || c.isGroup || !/@(c\.us|lid)$/.test(c.id)) continue;
      const atual = porChat.get(c.id) || { chat_id: c.id, nome: c.name || null, etiquetas: [], ultima_atividade: c.timestamp || null, nao_lidas: c.unreadCount || 0 };
      atual.etiquetas.push(l.name);
      porChat.set(c.id, atual);
    }
    await dormir(300);
  }
  for (const c of porChat.values()) c.telefone = await telefoneDe(c.chat_id);
  salvar();
  const lista = [...porChat.values()];
  const r = await inmovya("etiquetas", { chats: lista, completo: true });
  log("etiquetas enviadas:", lista.length, "conversas", r.status);

  // mensagens novas das conversas com etiqueta (só as que tiveram movimento desde a última leitura)
  const lote = [];
  const ordem = lista.sort((a, b) => (b.ultima_atividade || 0) - (a.ultima_atividade || 0)).slice(0, 300);
  for (const c of ordem) {
    const ts = Number(c.ultima_atividade) || 0;
    if (ts && estado.visto[c.chat_id] && ts <= estado.visto[c.chat_id]) continue;
    try {
      const msgs = (await wa(`/sessions/${sessaoId}/messages/${encodeURIComponent(c.chat_id)}/history?limit=25`)) || [];
      for (const m of msgs) {
        const texto = textoDe(m);
        if (!texto || m.isStatusBroadcast) continue;
        lote.push({ id: m.id, chat_id: c.chat_id, telefone: c.telefone, nome: c.nome, de_mim: !!m.fromMe, texto, tipo: m.type, hora: m.timestamp });
      }
      estado.visto[c.chat_id] = ts || Math.floor(Date.now() / 1000);
    } catch (e) {
      log("histórico de", c.chat_id, "falhou:", e.message);
    }
    if (lote.length >= 500) {
      await inmovya("historico", { mensagens: lote.splice(0) });
    }
    await dormir(400);
  }
  if (lote.length) await inmovya("historico", { mensagens: lote });
  salvar();
}

// ---------- laço principal ----------
let ultimoEstado = "";
let ultimoEnvioEstado = 0;
let ultimasEtiquetas = 0;

async function rodada() {
  const p = await inmovya("parear", { segredo: estado.segredo }, false);
  if (!p.aprovado) {
    log("aguardando aprovação no Inmovya", p.erro || "");
    return;
  }
  const s = await garantirSessao();
  let st = { status: "iniciando" };
  if (s.status === "qr_ready") {
    const q = await wa(`/sessions/${sessaoId}/qr`).catch(() => null);
    st = { status: "qr", qr: q?.qrCode || null };
  } else if (s.status === "ready") st = { status: "conectado", telefone: s.phone || null };
  else if (["disconnected", "failed", "action_required"].includes(s.status)) st = { status: "desconectado", aviso: s.status };
  const chaveEstado = st.status + (st.qr || "");
  if (chaveEstado !== ultimoEstado || Date.now() - ultimoEnvioEstado > 5 * 60_000) {
    await inmovya("estado", st);
    ultimoEstado = chaveEstado;
    ultimoEnvioEstado = Date.now();
  }
  if (st.status === "conectado") {
    await garantirWebhook();
    if (Date.now() - ultimasEtiquetas > ETIQUETAS_A_CADA_MS) {
      ultimasEtiquetas = Date.now();
      await enviarEtiquetas().catch((e) => log("etiquetas falharam:", e.message));
    }
  } else {
    estado.webhook = estado.webhook && st.status !== "desconectado";
  }
}

log("ponte do Inmovya ligada (só leitura)");
for (;;) {
  try {
    await rodada();
  } catch (e) {
    log("erro:", e.message);
  }
  await dormir(A_CADA_MS);
}
