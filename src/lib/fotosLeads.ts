// Fotos de perfil do WhatsApp dos leads (miniatura de ~96px), para lembrar quem é quem.
// O Inmovya Scale (1.42+) lê a foto no WhatsApp Web aberto, sem abrir a conversa, e o Inmovya guarda
// na tabela lead_fotos. Sem foto (ou foto privada): mostra as iniciais.
import { useEffect, useState } from "react";
import { supabaseComOrigem } from "@/lib/historicoAcoes";
import { checarExtensao, extensaoAtualizada } from "@/lib/esteiras";

// mudanças feitas aqui aparecem no Histórico de ações como "fotos"
const supabase = supabaseComOrigem("fotos");
const db = supabase as any;

// ---------- cache + carregamento em lote ----------
const cache = new Map<string, string | null>(); // lead_id -> data URL (null = sem foto)
const ouvintes = new Map<string, Set<(f: string | null) => void>>();
let pendentes = new Set<string>();
let timer: number | null = null;

function avisar(id: string) {
  ouvintes.get(id)?.forEach((fn) => fn(cache.get(id) ?? null));
}

async function carregarLote() {
  timer = null;
  const ids = Array.from(pendentes);
  pendentes = new Set();
  for (let i = 0; i < ids.length; i += 100) {
    const parte = ids.slice(i, i + 100);
    const { data } = await db.from("lead_fotos").select("lead_id, foto").in("lead_id", parte);
    const achou = new Map<string, string | null>(((data as any[]) || []).map((r) => [r.lead_id, r.foto || null]));
    parte.forEach((id) => {
      cache.set(id, achou.get(id) ?? null);
      avisar(id);
    });
    buscarFaltantesOpenWA(parte.filter((id) => !achou.get(id)));
  }
}

// sem foto guardada: tenta pegar na hora pelo OpenWA (no PC), uma vez por sessão por lead
const tentouOpenWA = new Set<string>();
let filaOpenWA: { id: string; tel: string }[] = [];
let rodandoOpenWA = 0;
async function buscarFaltantesOpenWA(ids: string[]) {
  const novos = ids.filter((id) => !tentouOpenWA.has(id));
  if (!novos.length) return;
  novos.forEach((id) => tentouOpenWA.add(id));
  const { data } = await db.from("leads").select("id, telefone").in("id", novos);
  ((data as any[]) || []).forEach((l) => l.telefone && filaOpenWA.push({ id: l.id, tel: l.telefone }));
  while (rodandoOpenWA < 3 && filaOpenWA.length) {
    rodandoOpenWA++;
    (async () => {
      try {
        while (filaOpenWA.length) {
          const x = filaOpenWA.shift()!;
          const ok = await fotoPeloOpenWA(x.id, x.tel).catch(() => false);
          if (!ok && !(await openwaVivo())) { tentouOpenWA.delete(x.id); filaOpenWA.forEach((y) => tentouOpenWA.delete(y.id)); filaOpenWA = []; break; } // OpenWA desligado: tenta de novo depois
        }
      } finally {
        rodandoOpenWA--;
      }
    })();
  }
}
let vivoCache: { ok: boolean; em: number } | null = null;
async function openwaVivo() {
  if (vivoCache && Date.now() - vivoCache.em < 60000) return vivoCache.ok;
  const { statusOpenWA } = await import("@/lib/openwa");
  const st: any = await (statusOpenWA as any)().catch(() => null);
  const ok = !!st && st.ligado !== false && st.ok !== false;
  vivoCache = { ok, em: Date.now() };
  return ok;
}

function pedir(id: string) {
  if (cache.has(id) || pendentes.has(id)) return;
  pendentes.add(id);
  if (timer === null) timer = window.setTimeout(carregarLote, 60);
}

/** Foto do lead (data URL) ou null. Carrega em lote e guarda em memória. */
export function useFotoLead(leadId?: string | null) {
  const [foto, setFoto] = useState<string | null>(() => (leadId ? cache.get(leadId) ?? null : null));
  useEffect(() => {
    if (!leadId) return setFoto(null);
    setFoto(cache.get(leadId) ?? null);
    const fn = (f: string | null) => setFoto(f);
    if (!ouvintes.has(leadId)) ouvintes.set(leadId, new Set());
    ouvintes.get(leadId)!.add(fn);
    pedir(leadId);
    return () => {
      ouvintes.get(leadId)?.delete(fn);
    };
  }, [leadId]);
  return foto;
}

// ---------- sincronização com o WhatsApp (computador com o Scale) ----------
const dig = (t?: string | null) => String(t || "").replace(/\D/g, "");
const CHAVE_DIA = "inmovya_fotos_sinc";
const DIAS_VALIDADE = 7;

const pedirFotos = (telefones: string[]) =>
  new Promise<{ telefone: string; achou: boolean; foto?: string | null }[] | null>((resolve) => {
    const token = crypto.randomUUID();
    const fim = window.setTimeout(() => {
      window.removeEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
      resolve(null);
    }, 70000);
    const ouvir = (ev: CustomEvent) => {
      if (ev.detail?.token !== token) return;
      window.clearTimeout(fim);
      window.removeEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
      resolve(ev.detail?.ok ? (ev.detail.conversas as any[]) || [] : null);
    };
    window.addEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
    window.dispatchEvent(new CustomEvent("INMOVYA_LER_CONVERSAS", { detail: { token, args: { modo: "fotos", telefones } } }));
  });

let sincronizando = false;
/**
 * Busca no WhatsApp as fotos que faltam (ou com mais de 7 dias). Uma vez por dia, em segundo plano.
 * `forcar`: ignora o "uma vez por dia" (ex.: lead aberto agora).
 */
export async function sincronizarFotos(opts: { forcar?: boolean; leadIds?: string[] } = {}) {
  if (sincronizando) return 0;
  try {
    if (!opts.forcar && localStorage.getItem(CHAVE_DIA) === new Date().toDateString()) return 0;
  } catch {
    /* sem localStorage: segue */
  }
  if (!(await checarExtensao(2000)) || !extensaoAtualizada("1.42.0")) return 0;
  sincronizando = true;
  let salvas = 0;
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return 0;
    let q = supabase.from("leads").select("id, telefone").eq("user_id", user.id).order("created_at", { ascending: false }).limit(3000);
    if (opts.leadIds?.length) q = q.in("id", opts.leadIds);
    const { data: leads } = await q;
    const { data: fotos } = await db.from("lead_fotos").select("lead_id, atualizada_em").eq("user_id", user.id).limit(5000);
    const limite = Date.now() - DIAS_VALIDADE * 86400000;
    const recentes = new Set(((fotos as any[]) || []).filter((f) => new Date(f.atualizada_em).getTime() > limite).map((f) => f.lead_id));
    const falta = ((leads as any[]) || []).filter((l) => dig(l.telefone).length >= 10 && (opts.forcar || !recentes.has(l.id))).slice(0, 400);
    for (let i = 0; i < falta.length; i += 20) {
      const lote = falta.slice(i, i + 20);
      const r = await pedirFotos(lote.map((l) => dig(l.telefone)));
      if (!r) break; // WhatsApp ocupado ou fechado: tenta outro dia
      const porTel = new Map(r.map((x) => [dig(x.telefone).slice(-8), x]));
      const linhas = lote
        .map((l) => ({ l, x: porTel.get(dig(l.telefone).slice(-8)) }))
        .filter(({ x }) => x?.achou)
        .map(({ l, x }) => ({ lead_id: l.id, user_id: user.id, foto: x!.foto || null, atualizada_em: new Date().toISOString() }));
      if (linhas.length) {
        const { error } = await db.from("lead_fotos").upsert(linhas, { onConflict: "lead_id" });
        if (!error) {
          linhas.forEach((x) => {
            cache.set(x.lead_id, x.foto);
            avisar(x.lead_id);
          });
          salvas += linhas.filter((x) => x.foto).length;
        }
      }
    }
    try {
      if (!opts.leadIds) localStorage.setItem(CHAVE_DIA, new Date().toDateString());
    } catch {
      /* ok */
    }
  } finally {
    sincronizando = false;
  }
  return salvas;
}

// ao abrir a ficha de um lead no computador: busca a foto dele agora (uma vez por sessão)
const jaPedidos = new Set<string>();
export function atualizarFotoDoLead(leadId?: string | null) {
  if (!leadId || jaPedidos.has(leadId)) return;
  jaPedidos.add(leadId);
  window.setTimeout(() => sincronizarFotos({ forcar: true, leadIds: [leadId] }).catch(() => undefined), 800);
}

// ---------- foto pelo OpenWA (no PC, mesmo sem o WhatsApp Web aberto) ----------
async function paraMiniatura(url: string): Promise<string> {
  // tenta guardar a miniatura (96px); se o WhatsApp não deixar copiar a imagem, guarda o próprio link
  try {
    const r = await fetch(url, { mode: "cors" });
    if (!r.ok) throw new Error("x");
    const bmp = await createImageBitmap(await r.blob());
    const c = document.createElement("canvas");
    c.width = c.height = 96;
    const lado = Math.min(bmp.width, bmp.height);
    c.getContext("2d")!.drawImage(bmp, (bmp.width - lado) / 2, (bmp.height - lado) / 2, lado, lado, 0, 0, 96, 96);
    return c.toDataURL("image/jpeg", 0.82);
  } catch {
    return url;
  }
}

/** Busca a foto atual do lead pelo OpenWA e guarda. Devolve true se achou. */
export async function fotoPeloOpenWA(leadId: string, telefone: string): Promise<boolean> {
  const { fotoDePerfil } = await import("@/lib/openwa");
  const url = await fotoDePerfil(telefone).catch(() => null);
  if (!url) return false;
  const foto = await paraMiniatura(url);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;
  const { error } = await db.from("lead_fotos").upsert({ lead_id: leadId, user_id: user.id, foto, atualizada_em: new Date().toISOString() }, { onConflict: "lead_id" });
  cache.set(leadId, foto);
  avisar(leadId);
  return !error;
}
