// whatsapp-ponte — porta de entrada do WhatsApp do servidor (OpenWA na Oracle) para o Inmovya.
// Só LEITURA: recebe mensagens e etiquetas para O Plano. Nunca envia nada ao WhatsApp.
//
// Rotas (POST):
//   /parear     o servidor se apresenta com o segredo dele (fica "aguardando aprovação" até o Estevão aprovar no Inmovya)
//   /estado     status da conexão e QR Code (assinado)
//   /evento     webhook do OpenWA: message.received / message.sent (assinado com X-OpenWA-Signature)
//   /historico  lote de mensagens antigas das conversas com etiqueta (assinado)
//   /etiquetas  foto das etiquetas de cada conversa (assinado)
//
// Assinatura: HMAC-SHA256 do corpo cru com o segredo do servidor, no cabeçalho "sha256=<hex>".
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const DONO = "8ed696dc-7740-44b3-abf8-cde10fbbf492"; // conta do Estevão no Inmovya (não é segredo)
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

const resp = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
const dig = (t?: string | null) => String(t || "").replace(/\D/g, "");
const tel = (id?: string | null) => {
  const s = String(id || "");
  if (!/@c\.us$|@s\.whatsapp\.net$/.test(s)) return null; // @lid, grupo etc.: sem telefone direto
  const d = dig(s.split("@")[0].split(":")[0]);
  return d.length >= 10 ? d : null;
};
const ehConversaPessoal = (id?: string | null) => /@(c\.us|s\.whatsapp\.net|lid)$/.test(String(id || ""));
const iso = (t: unknown) => {
  const n = Number(t);
  if (Number.isFinite(n) && n > 0) return new Date(n > 1e12 ? n : n * 1000).toISOString();
  const d = new Date(String(t || ""));
  return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
};

async function hmacHex(segredo: string, corpo: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(corpo));
  return Array.from(new Uint8Array(s)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function iguais(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** Confere a assinatura e se o servidor já foi aprovado no Inmovya. */
async function conferir(req: Request, corpo: string, cabecalho: string) {
  const [{ data: seg }, { data: srv }] = await Promise.all([
    db.from("whatsapp_servidor_segredo").select("segredo").eq("user_id", DONO).maybeSingle(),
    db.from("whatsapp_servidor").select("aprovado").eq("user_id", DONO).maybeSingle(),
  ]);
  if (!seg?.segredo) return "servidor não pareado";
  const recebida = String(req.headers.get(cabecalho) || "").replace(/^sha256=/, "");
  const certa = await hmacHex(seg.segredo, corpo);
  if (!recebida || !iguais(recebida, certa)) return "assinatura inválida";
  if (!srv?.aprovado) return "aguardando aprovação no Inmovya";
  return null;
}

function linhaMensagem(m: any) {
  const deMim = !!m.fromMe;
  const chat = String(m.chatId || (deMim ? m.to : m.from) || "");
  if (!ehConversaPessoal(chat) || m.isGroup || m.isStatusBroadcast) return null;
  const tipo = String(m.type || "chat");
  let texto = String(m.body || m.caption || "");
  if (/^data:|^\/9j\//.test(texto)) texto = "";
  if (!texto && tipo !== "chat" && tipo !== "text") texto = `[${/ptt|audio/.test(tipo) ? "áudio" : /image/.test(tipo) ? "imagem" : /video/.test(tipo) ? "vídeo" : /document/.test(tipo) ? "documento" : tipo}]`;
  if (!texto) return null;
  return {
    id: String(m.id || m.messageId || `${chat}:${m.timestamp}`),
    user_id: DONO,
    chat_id: chat,
    telefone: tel(chat) || (deMim ? null : dig(m.senderPhone) || null),
    nome: deMim ? null : m.contact?.pushname || m.contact?.name || m.notifyName || null,
    de_mim: deMim,
    texto: texto.slice(0, 2000),
    tipo,
    hora: iso(m.timestamp),
  };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return resp(405, { erro: "use POST" });
  const rota = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  const corpo = await req.text();
  if (corpo.length > 3_000_000) return resp(413, { erro: "grande demais" });
  let d: any;
  try {
    d = JSON.parse(corpo || "{}");
  } catch {
    return resp(400, { erro: "JSON inválido" });
  }

  // ---------- pareamento: o servidor se apresenta ----------
  if (rota === "parear") {
    const segredo = String(d.segredo || "");
    if (segredo.length < 32) return resp(400, { erro: "segredo curto" });
    const [{ data: seg }, { data: srv }] = await Promise.all([
      db.from("whatsapp_servidor_segredo").select("segredo").eq("user_id", DONO).maybeSingle(),
      db.from("whatsapp_servidor").select("aprovado").eq("user_id", DONO).maybeSingle(),
    ]);
    if (seg?.segredo && iguais(seg.segredo, segredo)) {
      if (!srv) {
        // foi desconectado no Inmovya: volta a pedir aprovação
        const ip0 = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || null;
        await db.from("whatsapp_servidor").upsert({ user_id: DONO, status: "aguardando_aprovacao", aprovado: false, ip: ip0, qr: null, pedido_em: new Date().toISOString(), atualizado_em: new Date().toISOString() });
      }
      return resp(200, { ok: true, aprovado: !!srv?.aprovado });
    }
    if (seg?.segredo && srv?.aprovado) return resp(409, { erro: "já existe um servidor aprovado; desconecte-o no Inmovya para trocar" });
    const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || null;
    await db.from("whatsapp_servidor_segredo").upsert({ user_id: DONO, segredo, criado_em: new Date().toISOString() });
    await db.from("whatsapp_servidor").upsert({ user_id: DONO, status: "aguardando_aprovacao", aprovado: false, ip, qr: null, pedido_em: new Date().toISOString(), atualizado_em: new Date().toISOString() });
    return resp(200, { ok: true, aprovado: false });
  }

  const erro = await conferir(req, corpo, rota === "evento" ? "x-openwa-signature" : "x-ponte-assinatura");
  if (erro) return resp(erro.startsWith("aguardando") ? 403 : 401, { erro });

  // ---------- estado da conexão / QR ----------
  if (rota === "estado") {
    const agora = new Date().toISOString();
    const status = ["qr", "conectado", "desconectado", "erro", "iniciando"].includes(d.status) ? d.status : "erro";
    await db
      .from("whatsapp_servidor")
      .update({ status, qr: status === "qr" ? String(d.qr || "").slice(0, 200_000) || null : null, telefone: d.telefone ? dig(d.telefone) : undefined, aviso: d.aviso ? String(d.aviso).slice(0, 300) : null, ultimo_sinal: agora, atualizado_em: agora })
      .eq("user_id", DONO);
    return resp(200, { ok: true });
  }

  // ---------- webhook do OpenWA ----------
  if (rota === "evento") {
    if (d.event === "message.received" || d.event === "message.sent") {
      const linha = linhaMensagem(d.data || {});
      if (linha) {
        if (!linha.telefone) {
          const { data: e } = await db.from("whatsapp_etiquetas").select("telefone").eq("user_id", DONO).eq("chat_id", linha.chat_id).maybeSingle();
          linha.telefone = e?.telefone || null;
        }
        await db.from("whatsapp_mensagens").upsert(linha, { onConflict: "user_id,id" });
      }
    }
    if (d.event === "session.qr" && d.data?.qr) await db.from("whatsapp_servidor").update({ status: "qr", qr: String(d.data.qr).slice(0, 200_000), ultimo_sinal: new Date().toISOString() }).eq("user_id", DONO);
    if (d.event === "session.authenticated") await db.from("whatsapp_servidor").update({ status: "conectado", qr: null, telefone: dig(d.data?.phone) || null, ultimo_sinal: new Date().toISOString() }).eq("user_id", DONO);
    if (d.event === "session.disconnected") await db.from("whatsapp_servidor").update({ status: "desconectado", aviso: String(d.data?.reason || "").slice(0, 200) || null, ultimo_sinal: new Date().toISOString() }).eq("user_id", DONO);
    return resp(200, { ok: true });
  }

  // ---------- histórico em lote ----------
  if (rota === "historico") {
    const linhas = (Array.isArray(d.mensagens) ? d.mensagens : [])
      .slice(0, 3000)
      .map((m: any) =>
        m && m.id && m.chat_id && m.texto
          ? { id: String(m.id), user_id: DONO, chat_id: String(m.chat_id), telefone: dig(m.telefone) || null, nome: m.nome ? String(m.nome).slice(0, 120) : null, de_mim: !!m.de_mim, texto: String(m.texto).slice(0, 2000), tipo: m.tipo ? String(m.tipo) : null, hora: iso(m.hora) }
          : null
      )
      .filter(Boolean);
    for (let i = 0; i < linhas.length; i += 500) {
      const { error } = await db.from("whatsapp_mensagens").upsert(linhas.slice(i, i + 500), { onConflict: "user_id,id", ignoreDuplicates: true });
      if (error) { console.error("ponte:", error.message); return resp(500, { erro: "erro interno" }); }
    }
    return resp(200, { ok: true, gravadas: linhas.length });
  }

  // ---------- etiquetas ----------
  if (rota === "etiquetas") {
    const agora = new Date().toISOString();
    const linhas = (Array.isArray(d.chats) ? d.chats : []).slice(0, 5000).map((c: any) => ({
      user_id: DONO,
      chat_id: String(c.chat_id),
      telefone: dig(c.telefone) || tel(c.chat_id),
      nome: c.nome ? String(c.nome).slice(0, 120) : null,
      etiquetas: (Array.isArray(c.etiquetas) ? c.etiquetas : []).map((x: unknown) => String(x).slice(0, 40)).slice(0, 20),
      ultima_atividade: c.ultima_atividade ? iso(c.ultima_atividade) : null,
      nao_lidas: Math.max(0, Number(c.nao_lidas) || 0),
      atualizado_em: agora,
    }));
    for (let i = 0; i < linhas.length; i += 500) {
      const { error } = await db.from("whatsapp_etiquetas").upsert(linhas.slice(i, i + 500), { onConflict: "user_id,chat_id" });
      if (error) { console.error("ponte:", error.message); return resp(500, { erro: "erro interno" }); }
    }
    if (d.completo) {
      // conversas que perderam todas as etiquetas
      await db.from("whatsapp_etiquetas").update({ etiquetas: [], atualizado_em: agora }).eq("user_id", DONO).lt("atualizado_em", agora);
    }
    await db.rpc("whatsapp_preencher_telefones", { p_user: DONO });
    await db.from("whatsapp_servidor").update({ ultima_etiquetas: agora, ultimo_sinal: agora }).eq("user_id", DONO);
    return resp(200, { ok: true, conversas: linhas.length });
  }

  return resp(404, { erro: "rota desconhecida" });
});
