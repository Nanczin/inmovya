// Áudios e fotos das conversas → texto (transcrição pelo Whisper e descrição pela IA de visão, no Groq),
// para o Estevão ler sem ouvir e para a Inmovya IA entender a conversa toda. Guardado em midia_texto.
import { supabase } from "@/integrations/supabase/client";
import { midiaDaMensagem, statusOpenWA, conversaDoWhatsApp, type MsgConversa } from "@/lib/openwa";

const db = supabase as any;
const cache = new Map<string, string>();
export const ehAudio = (t: string) => t === "ptt" || t === "voice" || t === "audio";
export const temTextoPossivel = (t: string) => ehAudio(t) || t === "video" || t === "image";

/** Textos já guardados (transcrições/descrições) para estes ids de mensagem. */
export async function textosDasMidias(ids: string[]): Promise<Map<string, string>> {
  const faltam = [...new Set(ids)].filter((id) => id && !cache.has(id));
  for (let i = 0; i < faltam.length; i += 150) {
    const { data } = await db.from("midia_texto").select("msg_id, texto").in("msg_id", faltam.slice(i, i + 150));
    for (const r of (data as any[]) || []) cache.set(r.msg_id, r.texto);
  }
  const out = new Map<string, string>();
  ids.forEach((id) => cache.has(id) && out.set(id, cache.get(id)!));
  return out;
}

/** Junta nas mensagens o texto das mídias que já foi guardado. */
export async function comTextos(msgs: MsgConversa[]): Promise<MsgConversa[]> {
  const ids = msgs.filter((m) => temTextoPossivel(m.tipo)).map((m) => m.id);
  if (!ids.length) return msgs;
  const t = await textosDasMidias(ids);
  return msgs.map((m) => (t.has(m.id) ? { ...m, transcricao: t.get(m.id) } : m));
}

const paraBase64 = (blob: Blob) =>
  new Promise<string>((ok, erro) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result || ""));
    r.onerror = () => erro(new Error("Não consegui ler a mídia."));
    r.readAsDataURL(blob);
  });

/** Baixa a mídia pelo OpenWA e manda transcrever (áudio/vídeo) ou descrever (foto). Devolve o texto. */
export async function textoDaMidia(m: MsgConversa, posicaoDoFim: number, leadId?: string | null): Promise<string> {
  if (cache.has(m.id)) return cache.get(m.id)!;
  if (!m.chat) throw new Error("Essa mídia só pode ser lida com o OpenWA ligado.");
  const md = await midiaDaMensagem(m.chat, m.id, posicaoDoFim);
  if (!md) throw new Error("Não consegui baixar a mídia.");
  const blob = await fetch(md.url).then((r) => r.blob());
  if (blob.size > 19 * 1024 * 1024) throw new Error("Arquivo grande demais para transcrever (máximo ~19 MB).");
  const b64 = await paraBase64(blob);
  const { data, error } = await supabase.functions.invoke("inmovya-midia", {
    body: { b64, mime: md.tipo || blob.type, msg_id: m.id, chat: m.chat, lead_id: leadId || null, tipo: m.tipo, legenda: m.legenda || "", acao: m.tipo === "image" ? "descrever" : "transcrever" },
  });
  if (error) throw new Error("O servidor não respondeu. Tente de novo.");
  if (!data?.ok) throw new Error(data?.erro || "Não consegui.");
  cache.set(m.id, data.texto);
  return data.texto;
}

/** Transcreve sozinho os últimos áudios do LEAD que ainda não têm texto (um por vez). Com `fotos`, descreve também as fotos dele. */
export async function transcreverAudiosDoLead(msgs: MsgConversa[], leadId: string | null | undefined, aoTerminarUm: (id: string, texto: string) => void, max = 6, fotos = 0) {
  const pend = (ok: (m: MsgConversa) => boolean, n: number) =>
    msgs
      .map((m, i) => ({ m, pos: msgs.length - 1 - i }))
      .filter(({ m }) => !m.deMim && ok(m) && !m.transcricao && !cache.has(m.id) && m.chat)
      .slice(-n);
  const alvo = [...pend((m) => ehAudio(m.tipo) || m.tipo === "video", max), ...(fotos ? pend((m) => m.tipo === "image", fotos) : [])];
  for (const { m, pos } of alvo) {
    try {
      const t = await textoDaMidia(m, pos, leadId);
      aoTerminarUm(m.id, t);
    } catch (e: any) {
      if (/limite|OpenWA|servidor/i.test(String(e?.message || ""))) break; // limite/OpenWA fora: para aqui e tenta depois
    }
  }
}

let pronto: { ok: boolean; em: number } | null = null; // OpenWA pronto? (guardado 1 min, para não perguntar a cada lead)
const ROT: Record<string, string> = { voice: "áudio", ptt: "áudio", audio: "áudio", video: "vídeo", image: "foto" };
/**
 * Para a Inmovya IA: a conversa do lead com os áudios transcritos e fotos descritas (pelo OpenWA).
 * Devolve null se o OpenWA não estiver pronto — aí a análise usa a leitura normal.
 */
export async function conversaParaIA(telefone: string, leadId: string, limite = 30, audios = 6, fotos = 3): Promise<{ quem: "lead" | "corretor"; texto: string; hora: string }[] | null> {
  try {
    if (!pronto || Date.now() - pronto.em > 60000) {
      const st = await statusOpenWA();
      pronto = { ok: st.ligado && (st as any).status === "ready", em: Date.now() };
    }
    if (!pronto.ok) return null;
    let msgs = await comTextos(await conversaDoWhatsApp(telefone, limite));
    if (!msgs.length) return null;
    await transcreverAudiosDoLead(msgs, leadId, () => 0, audios, fotos); // áudios e fotos do lead, automático
    msgs = await comTextos(msgs);
    return msgs.map((m) => ({
      quem: m.deMim ? "corretor" : "lead",
      hora: m.quando,
      texto: m.transcricao ? `[${ROT[m.tipo] || "mídia"}${m.tipo === "image" ? " — descrição" : " transcrito"}] ${m.transcricao}${m.legenda ? ` (legenda: ${m.legenda})` : ""}` : m.texto,
    }));
  } catch {
    return null;
  }
}
