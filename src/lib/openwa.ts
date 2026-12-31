// Fala com o OpenWA que roda no PC do Estevão (http://127.0.0.1:2785). Só funciona no próprio PC,
// com o OpenWA ligado. A chave da API fica em openwa_config (só ele lê) e nunca sai do computador:
// as chamadas vão direto do navegador para o PC.
import { supabase, SUPABASE_URL } from "@/integrations/supabase/client";

const db = supabase as any;
const BASE = "http://127.0.0.1:2785/api";

let chave: string | null = null;
let sessaoId: string | null = null;

async function lerChave() {
  if (chave) return chave;
  const { data } = await db.from("openwa_config").select("api_key").maybeSingle();
  chave = data?.api_key || null;
  return chave;
}

async function chamar(caminho: string, init: RequestInit = {}, ms = 8000): Promise<any> {
  const k = await lerChave();
  if (!k) throw new Error("O OpenWA ainda não foi instalado.");
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(BASE + caminho, { ...init, signal: ctl.signal, headers: { "X-API-Key": k, ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers || {}) } });
    const txt = await r.text();
    const j = txt ? JSON.parse(txt) : null;
    if (!r.ok) throw Object.assign(new Error(`OpenWA respondeu ${r.status}: ${j?.message || "sem detalhe"}${j?.error && j.error !== j.message ? ` (${j.error})` : ""}`), { status: r.status });
    return j;
  } finally {
    clearTimeout(t);
  }
}

export type StatusOpenWA = { ligado: false; motivo: "desligado" | "sem_chave" } | { ligado: true; status: string; numero?: string | null; nome?: string | null; detalhe?: string | null };

/** O OpenWA está ligado neste PC? E a sessão do WhatsApp, em que pé está? */
export async function statusOpenWA(): Promise<StatusOpenWA> {
  if (!(await lerChave())) return { ligado: false, motivo: "sem_chave" };
  try {
    const lista = await chamar("/sessions?name=inmovya", {}, 6000).catch(() => chamar("/sessions?name=inmovya", {}, 8000));
    const s = (Array.isArray(lista) ? lista : []).find((x: any) => x.name === "inmovya");
    if (!s) return { ligado: true, status: "sem_sessao" };
    sessaoId = s.id;
    const det = s.lastError || s.error || s.statusReason || s.reason || s.failureReason || s.actionRequired || null;
    return { ligado: true, status: s.status, numero: s.phone, nome: s.pushName, detalhe: det ? String(typeof det === "object" ? det.message || JSON.stringify(det) : det).slice(0, 200) : null };
  } catch {
    return { ligado: false, motivo: "desligado" };
  }
}

async function sessao() {
  if (sessaoId) return sessaoId;
  const st = await statusOpenWA();
  if (!st.ligado) throw new Error("O OpenWA está desligado neste PC.");
  if (!sessaoId) {
    const s = await chamar("/sessions", { method: "POST", body: JSON.stringify({ name: "inmovya" }) });
    sessaoId = s.id;
  }
  return sessaoId!;
}

/** Liga a sessão para gerar o QR Code. Se o OpenWA travar (erro 500), desliga e liga de novo; se ainda travar, recria a sessão. */
export async function iniciarSessao(aoAndar?: (t: string) => void) {
  const ok = (e: any) => e?.status === 409 || e?.status === 400; // já estava ligando/ligada
  // o start pode demorar (abre o WhatsApp por dentro): se passar de 25 s, segue — o QR aparece pela atualização da tela
  const iniciar = async (id: string) => chamar(`/sessions/${id}/start`, { method: "POST" }, 25000).catch((e) => { if (!ok(e) && e?.name !== "AbortError") throw e; });
  let id = await sessao();
  try {
    await iniciar(id);
    return;
  } catch (e: any) {
    console.warn("OpenWA start falhou, reiniciando a sessão:", e?.message);
  }
  aoAndar?.("O WhatsApp do OpenWA travou: reiniciando a sessão…");
  await chamar(`/sessions/${id}/stop`, { method: "POST" }, 30000).catch(() => null);
  await new Promise((r) => setTimeout(r, 2500));
  try {
    await iniciar(id);
    return;
  } catch (e: any) {
    console.warn("OpenWA start falhou de novo:", e?.message);
    // Chrome escondido do OpenWA travado: apagar a sessão aqui obrigaria a escanear o QR de novo.
    // Quem destrava é o vigia do PC (fecha o Chrome preso e reconecta sozinho, sem QR).
    const detalhe = `${e?.message || ""} ${JSON.stringify(await chamar(`/sessions/${id}`, {}, 10000).catch(() => ({})))}`;
    if (/already running|userDataDir|browser/i.test(detalhe))
      throw new Error("O navegador interno do OpenWA travou. Em até 2 minutos ele destrava e reconecta sozinho, sem QR Code. Se não voltar, clique em Desligar OpenWA e depois em Ligar OpenWA na área de trabalho.");
  }
  aoAndar?.("Recriando a sessão do WhatsApp no OpenWA…");
  // guarda os webhooks (é por eles que as mensagens chegam no Inmovya) para refazer na sessão nova
  const ganchos: any[] = await chamar(`/sessions/${id}/webhooks`, {}, 15000).then((r) => (Array.isArray(r) ? r : r?.data || [])).catch(() => []);
  const { data: cfgW } = await db.from("openwa_config").select("segredo").maybeSingle();
  await chamar(`/sessions/${id}`, { method: "DELETE" }, 30000).catch(() => null);
  sessaoId = null;
  await new Promise((r) => setTimeout(r, 2000));
  const nova = await chamar("/sessions", { method: "POST", body: JSON.stringify({ name: "inmovya" }) }, 30000);
  sessaoId = nova.id;
  id = nova.id;
  for (const g of ganchos) {
    if (!g?.url) continue;
    await chamar(`/sessions/${id}/webhooks`, { method: "POST", body: JSON.stringify({ url: g.url, events: g.events || ["*"], ...(cfgW?.segredo ? { secret: cfgW.segredo } : {}), ...(g.headers ? { headers: g.headers } : {}) }) }, 15000).catch((e) => console.warn("webhook não refeito:", e?.message));
  }
  if (!ganchos.length) {
    // sem cópia: refaz o webhook do Inmovya do jeito que a instalação faz
    const { data: u } = await supabase.auth.getUser();
    if (u?.user && cfgW?.segredo) await chamar(`/sessions/${id}/webhooks`, { method: "POST", body: JSON.stringify({ url: `${SUPABASE_URL}/functions/v1/openwa-webhook?u=${u.user.id}`, events: ["*"], secret: cfgW.segredo }) }, 15000).catch((e) => console.warn("webhook não refeito:", e?.message));
  }
  try {
    await iniciar(id);
  } catch (e: any) {
    // último recurso: reinicia o próprio OpenWA (o navegador interno dele pode ter travado) e tenta de novo
    aoAndar?.("Reiniciando o OpenWA no seu PC… (uns 30 segundos)");
    await chamar(`/infra/restart`, { method: "POST" }, 15000).catch(() => null);
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      if ((await statusOpenWA()).ligado) break;
    }
    await iniciar(sessaoId || id);
  }
}

/** QR Code (imagem data:) para conectar, ou null se ainda não está pronto. */
export async function qrCode(): Promise<string | null> {
  const id = await sessao();
  try {
    const r = await chamar(`/sessions/${id}/qr`);
    return r?.qrCode || null;
  } catch {
    return null;
  }
}

export async function desconectar() {
  const id = await sessao();
  await chamar(`/sessions/${id}/logout`, { method: "POST" });
}

/** Telefone do lead → id do chat no WhatsApp (55 + DDD + número). */
export function chatDoTelefone(tel?: string | null) {
  let d = String(tel || "").replace(/\D/g, "");
  if (!d) return null;
  if (!d.startsWith("55") || d.length <= 11) d = `55${d}`;
  return `${d}@c.us`;
}

export type MsgConversa = { id: string; deMim: boolean; texto: string; tipo: string; quando: string; chat?: string; legenda?: string; transcricao?: string };
export const TIPOS_MIDIA = new Set(["image", "video", "ptt", "voice", "audio", "document", "sticker"]);

const ROTULO: Record<string, string> = { image: "📷 Foto", voice: "🎤 Áudio", contact: "👤 Contato", poll: "📊 Enquete", ptt: "🎤 Áudio", audio: "🎤 Áudio", video: "🎬 Vídeo", document: "📄 Documento", sticker: "Figurinha", location: "📍 Localização", vcard: "👤 Contato", call_log: "📞 Ligação", call: "📞 Ligação", revoked: "🚫 Mensagem apagada", poll_creation: "📊 Enquete" };

/** Conversa direto do WhatsApp (pelo OpenWA). */
export async function conversaDoWhatsApp(tel: string, limite = 80): Promise<MsgConversa[]> {
  const chat = chatDoTelefone(tel);
  if (!chat) return [];
  return conversaDoChat(chat, limite);
}

export type ChatWA = { id: string; nome: string; naoLidas: number; quando: string | null; ultima: string; tipoUltima?: string; arquivada: boolean; fixada: boolean };

/** Todas as conversas individuais do WhatsApp (sem grupos), mais recentes primeiro. */
export async function listarChats(): Promise<ChatWA[]> {
  const id = await sessao();
  const r = await chamar(`/sessions/${id}/chats`, {}, 30000);
  const lista = Array.isArray(r) ? r : r?.data || [];
  return lista
    .filter((c: any) => !c.isGroup && c.kind !== "group" && !/@g\.us$|@broadcast$|@newsletter$/.test(String(c.id)))
    .map((c: any) => ({
      id: String(c.id),
      nome: String(c.name || "").trim(),
      naoLidas: Number(c.unreadCount) || 0,
      quando: c.timestamp ? new Date(Number(c.timestamp) * (Number(c.timestamp) > 1e12 ? 1 : 1000)).toISOString() : null,
      ultima: typeof c.lastMessage === "string" ? c.lastMessage : String(c.lastMessage?.body || ""),
      tipoUltima: c.lastMessageType,
      arquivada: !!c.archived,
      fixada: !!c.pinned,
    }))
    .sort((a: ChatWA, b: ChatWA) => (b.quando || "").localeCompare(a.quando || ""));
}

// número de telefone de cada conversa (o WhatsApp esconde o número em "@lid"): guarda no navegador
const CHAVE_TEL = "inmovya.openwa.telefones";
let mapaTel: Record<string, string> | null = null;
function lerMapa() {
  if (!mapaTel) {
    try {
      mapaTel = JSON.parse(localStorage.getItem(CHAVE_TEL) || "{}");
    } catch {
      mapaTel = {};
    }
  }
  return mapaTel!;
}
export async function telefonesDosChats(ids: string[], aoAndar?: (parcial: Record<string, string>) => void): Promise<Record<string, string>> {
  const mapa = lerMapa();
  const sessaoAtual = await sessao();
  const falta = ids.filter((i) => !(i in mapa));
  for (const i of ids) if (/@c\.us$/.test(i) && !(i in mapa)) mapa[i] = i.split("@")[0];
  let feitos = 0;
  const fila = falta.filter((i) => !(i in mapa));
  const trabalhar = async () => {
    while (fila.length) {
      const c = fila.shift()!;
      try {
        const r = await chamar(`/sessions/${sessaoAtual}/contacts/${encodeURIComponent(c)}/phone`, {}, 8000);
        mapa[c] = String(r?.phone || r?.number || "").replace(/\D/g, "");
      } catch {
        /* tenta outro dia */
      }
      feitos++;
      if (feitos % 25 === 0) aoAndar?.({ ...mapa });
    }
  };
  await Promise.all(Array.from({ length: 6 }, trabalhar));
  try {
    localStorage.setItem(CHAVE_TEL, JSON.stringify(mapa));
  } catch {
    /* cheio: segue sem guardar */
  }
  return mapa;
}

/** Mensagens de uma conversa pelo id do chat (…@c.us ou …@lid). `antigas` busca mais para trás. */
export async function conversaDoChat(chat: string, limite = 80, antigas = false): Promise<MsgConversa[]> {
  const id = await sessao();
  const r = await chamar(`/sessions/${id}/messages/${encodeURIComponent(chat)}/history?limit=${limite}${antigas || limite > 100 ? "&deep=true" : ""}`, {}, 45000);
  const lista = Array.isArray(r) ? r : r?.messages || r?.data || [];
  const corpo = (m: any) => { const b = String(m.body || m.text || m.caption || "").trim(); return /^\[[a-z_ ]+\]$/i.test(b) ? "" : b; }; // "[voice]" etc. não é texto
  return lista.map((m: any) => ({
    id: String(m.id),
    deMim: !!m.fromMe,
    texto: corpo(m) || ROTULO[m.type] || `[${m.type || "mensagem"}]`,
    legenda: TIPOS_MIDIA.has(m.type) ? corpo(m) : undefined,
    chat: String(m.chatId || chat),
    tipo: m.type || "chat",
    quando: new Date((Number(m.timestamp) || 0) * (Number(m.timestamp) > 1e12 ? 1 : 1000)).toISOString(),
  }));
}

/** Conversa guardada no Inmovya (mensagens que o OpenWA mandou desde a instalação). Funciona em qualquer aparelho. */
export async function conversaGuardada(leadId: string, limite = 200): Promise<MsgConversa[]> {
  const { data } = await db.from("mensagens_whatsapp").select("msg_id, from_me, texto, tipo, enviada_em").eq("lead_id", leadId).order("enviada_em", { ascending: false }).limit(limite);
  return ((data as any[]) || []).reverse().map((m) => ({ id: m.msg_id, deMim: m.from_me, texto: m.texto, tipo: m.tipo || "chat", quando: m.enviada_em }));
}

/** Link da foto de perfil atual do contato (ou null se não tem / é privada). */
export async function fotoDePerfil(tel: string): Promise<string | null> {
  const chat = chatDoTelefone(tel);
  if (!chat) return null;
  const id = await sessao();
  try {
    const r = await chamar(`/sessions/${id}/contacts/${encodeURIComponent(chat)}/profile-picture`, {}, 15000);
    return r?.url || null;
  } catch {
    return null;
  }
}

export type Midia = { url: string; tipo: string; nome?: string };
const cacheMidia = new Map<string, Midia>();
const b64ParaBlob = (b64: string, tipo: string) => {
  const bin = atob(b64.replace(/^data:[^,]*,/, ""));
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type: tipo || "application/octet-stream" });
};

/** Baixa a mídia de uma mensagem (foto, áudio, vídeo, documento). `posicaoDoFim`: 0 = última mensagem da conversa. */
export async function midiaDaMensagem(chat: string, msgId: string, posicaoDoFim = 0): Promise<Midia | null> {
  const k = `${chat}|${msgId}`;
  if (cacheMidia.has(k)) return cacheMidia.get(k)!;
  const id = await sessao();
  const chaveApi = await lerChave();
  // 1) mídia guardada pelo OpenWA (mensagens desde que ele foi instalado)
  try {
    const r = await fetch(`${BASE}/sessions/${id}/messages/${encodeURIComponent(chat)}/${encodeURIComponent(msgId)}/media`, { headers: { "X-API-Key": chaveApi! } });
    if (r.ok) {
      const blob = await r.blob();
      const nome = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(r.headers.get("content-disposition") || "")?.[1];
      const m = { url: URL.createObjectURL(blob), tipo: blob.type || r.headers.get("content-type") || "", nome: nome ? decodeURIComponent(nome) : undefined };
      cacheMidia.set(k, m);
      return m;
    }
  } catch {
    /* tenta pelo histórico */
  }
  // 2) baixa direto do WhatsApp pelo histórico da conversa
  const limite = Math.min(100, Math.max(5, posicaoDoFim + 3));
  const r = await chamar(`/sessions/${id}/messages/${encodeURIComponent(chat)}/history?limit=${limite}&includeMedia=true`, {}, 90000);
  const lista = Array.isArray(r) ? r : r?.messages || [];
  const msg = lista.find((x: any) => String(x.id) === msgId);
  const md = msg?.media;
  if (!md?.data) return null;
  const tipo = md.mimetype || md.mimeType || "";
  const m = { url: URL.createObjectURL(b64ParaBlob(md.data, tipo)), tipo, nome: md.filename || md.fileName };
  cacheMidia.set(k, m);
  return m;
}

// ---------- envio (só quando o próprio Estevão aperta "Enviar") ----------
export const INTERVALO_ENVIO_MS = 2 * 60 * 1000; // padrão: 2 minutos entre envios (evita bloqueio)
// tempo entre envios avulsos (Copiloto, apresentação, conversas): ele escolhe em Configurações → Conectar WhatsApp
const CHAVE_INTERVALO = "inmovya.openwa.intervaloMin";
export const INTERVALO_MINIMO_MIN = 2;
export function getIntervaloEnvioMin(): number {
  try { const v = Number(localStorage.getItem(CHAVE_INTERVALO)); return v >= INTERVALO_MINIMO_MIN ? v : INTERVALO_MINIMO_MIN; } catch { return INTERVALO_MINIMO_MIN; }
}
export function setIntervaloEnvioMin(min: number) {
  try { localStorage.setItem(CHAVE_INTERVALO, String(Math.max(INTERVALO_MINIMO_MIN, Number(min) || INTERVALO_MINIMO_MIN))); } catch { /* ok */ }
}
const CHAVE_ULTIMO_ENVIO = "inmovya.openwa.ultimoEnvio";
export function esperaParaEnviar(): number {
  try {
    const ult = Number(localStorage.getItem(CHAVE_ULTIMO_ENVIO) || 0);
    return Math.max(0, ult + getIntervaloEnvioMin() * 60000 - Date.now());
  } catch {
    return 0;
  }
}

/** Envia um texto pelo WhatsApp conectado no OpenWA. `destino`: telefone ou id do chat. */
export async function enviarTexto(destino: string, texto: string): Promise<{ id?: string }> {
  const t = texto.trim();
  if (!t) throw new Error("Escreva a mensagem.");
  const falta = esperaParaEnviar();
  if (falta > 0) throw new Error(`Espere ${Math.ceil(falta / 1000)} s: é o tempo mínimo entre um envio e outro (Configurações → Conectar WhatsApp).`);
  const chat = /@/.test(destino) ? destino : chatDoTelefone(destino);
  if (!chat) throw new Error("Esse lead não tem telefone.");
  const st = await statusOpenWA();
  if (!st.ligado) throw new Error("O OpenWA não está ligado neste computador.");
  if (st.status !== "ready") throw new Error("O WhatsApp do OpenWA não está conectado (Configurações → Conectar WhatsApp).");
  const id = await sessao();
  const r = await chamar(`/sessions/${id}/messages/send-text`, { method: "POST", body: JSON.stringify({ chatId: chat, text: t }), headers: { "Idempotency-Key": crypto.randomUUID() } }, 30000);
  try {
    localStorage.setItem(CHAVE_ULTIMO_ENVIO, String(Date.now()));
  } catch {
    /* ok */
  }
  return { id: r?.id || r?.messageId };
}

/** Envia foto (url pública) ou arquivo (PDF etc., url pública) pelo OpenWA, com legenda. Mesma trava de 2 minutos. */

/** Pergunta ao WhatsApp o id certo do número (resolve o 9º dígito e contas antigas). */
const cacheWid = new Map<string, string>();
async function chatCerto(id: string, chat: string): Promise<string> {
  if (!/@c\.us$/.test(chat)) return chat;
  const dig = chat.replace(/\D/g, "");
  if (cacheWid.has(dig)) return cacheWid.get(dig)!;
  try {
    const r = await chamar(`/sessions/${id}/contacts/check/${dig}`, {}, 15000);
    if (r?.exists === false) throw new Error("Esse número não tem WhatsApp.");
    const wid = String(r?.whatsappId || r?.chatId || r?.id || "");
    const certo = /@/.test(wid) ? wid : wid ? `${wid.replace(/\D/g, "")}@c.us` : chat;
    cacheWid.set(dig, certo);
    return certo;
  } catch (e: any) {
    if (/não tem WhatsApp/.test(e?.message || "")) throw e;
    return chat;
  }
}
const blobParaBase64 = (b: Blob) => new Promise<string>((ok, erro) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => erro(r.error); r.readAsDataURL(b); });
export async function enviarMidiaPorUrl(destino: string, m: { tipo: "imagem" | "arquivo"; url: string; legenda?: string; nomeArquivo?: string; blob?: Blob | null }): Promise<{ id?: string }> {
  const falta = esperaParaEnviar();
  if (falta > 0) throw new Error(`Espere ${Math.ceil(falta / 1000)} s: é o tempo mínimo entre um envio e outro (Configurações → Conectar WhatsApp).`);
  const chat = /@/.test(destino) ? destino : chatDoTelefone(destino);
  if (!chat) throw new Error("Esse lead não tem telefone.");
  const st = await statusOpenWA();
  if (!st.ligado) throw new Error("O OpenWA não está ligado neste computador.");
  if (st.status !== "ready") throw new Error("O WhatsApp do OpenWA não está conectado (Configurações → Conectar WhatsApp).");
  const id = await sessao();
  const chatOk = await chatCerto(id, chat);
  const rota = `/sessions/${id}/messages/${m.tipo === "imagem" ? "send-image" : "send-document"}`;
  const base = m.tipo === "imagem" ? { chatId: chatOk, caption: m.legenda || undefined } : { chatId: chatOk, mimetype: "application/pdf", filename: m.nomeArquivo || "arquivo.pdf", caption: m.legenda || undefined };
  let r: any;
  // 1º: o arquivo vai junto (base64) — o OpenWA não precisa baixar nada; se ele recusar, tenta pelo link
  if (m.blob) {
    try {
      r = await chamar(rota, { method: "POST", body: JSON.stringify({ ...base, base64: await blobParaBase64(m.blob), mimetype: m.blob.type || (base as any).mimetype || "application/pdf" }), headers: { "Idempotency-Key": crypto.randomUUID() } }, 120000);
    } catch (e: any) {
      console.warn("OpenWA base64 falhou, tentando pelo link:", e?.message);
      if (!m.url) throw e;
    }
  }
  if (!r) r = await chamar(rota, { method: "POST", body: JSON.stringify({ ...base, url: m.url }), headers: { "Idempotency-Key": crypto.randomUUID() } }, 120000);
  try { localStorage.setItem(CHAVE_ULTIMO_ENVIO, String(Date.now())); } catch { /* ok */ }
  return { id: r?.id || r?.messageId };
}
