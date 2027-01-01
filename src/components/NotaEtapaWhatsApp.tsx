// Escreve a etapa do Inmovya nas "Notas do cliente" do WhatsApp Business (uma linha "📊 Etapa (Inmovya): …").
// Roda no computador com o WhatsApp Web + Inmovya Scale: a cada 2 min pega os leads cuja etapa mudou e atualiza a nota.
import { useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";

const db = supabase as any;
const SEM_NOTA = new Set(["", "nenhuma", "novo", "pendente"]);
const semAcento = (s: string) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

const pedirScale = (args: any, ms = 20000) =>
  new Promise<any | null>((resolve) => {
    const token = crypto.randomUUID();
    const fim = window.setTimeout(() => {
      window.removeEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
      resolve(null);
    }, ms);
    const ouvir = (ev: CustomEvent) => {
      if (ev.detail?.token !== token) return;
      window.clearTimeout(fim);
      window.removeEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
      resolve(ev.detail?.ok ? (ev.detail.conversas || [])[0] ?? null : { ok: false, erro: ev.detail?.error });
    };
    window.addEventListener("INMOVYA_LER_CONVERSAS_RESULT", ouvir as EventListener);
    window.dispatchEvent(new CustomEvent("INMOVYA_LER_CONVERSAS", { detail: { token, args } }));
  });

export function NotaEtapaWhatsApp() {
  const rodando = useRef(false);
  const semApi = useRef(false);
  useEffect(() => {
    if (/android|iphone|ipad|mobile/i.test(navigator.userAgent)) return;
    const rodada = async () => {
      if (rodando.current || semApi.current || document.hidden) return;
      rodando.current = true;
      try {
        const { data } = await db.from("leads").select("id, telefone, status, wa_nota_etapa").not("telefone", "is", null).limit(3000);
        const pendentes = ((data as any[]) || []).filter((l) => !SEM_NOTA.has(semAcento(l.status || "")) && l.status !== l.wa_nota_etapa && String(l.telefone || "").replace(/\D/g, "").length >= 10).slice(0, 15);
        for (const l of pendentes) {
          const r = await pedirScale({ modo: "nota_etapa", telefone: l.telefone, etapa: l.status });
          if (!r) return; // Inmovya Scale / WhatsApp Web não responderam: tenta na próxima rodada
          if (r.semApi || r.semNotas || /desconhecida/i.test(r.erro || "")) { semApi.current = true; console.warn("Notas do cliente:", r.erro); return; }
          if (r.ok) await db.from("leads").update({ wa_nota_etapa: l.status }).eq("id", l.id);
          else if (/n[aã]o encontrada/i.test(r.erro || "")) await db.from("leads").update({ wa_nota_etapa: l.status }).eq("id", l.id); // sem conversa: não insiste
          await new Promise((ok) => setTimeout(ok, 1500));
        }
      } catch (e) {
        console.warn("Notas do cliente:", (e as Error).message);
      } finally {
        rodando.current = false;
      }
    };
    const t0 = window.setTimeout(rodada, 20000);
    const t = window.setInterval(rodada, 120000);
    return () => { window.clearTimeout(t0); window.clearInterval(t); };
  }, []);
  return null;
}
