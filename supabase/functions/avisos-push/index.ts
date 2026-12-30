// avisos-push: manda notificação para o celular/computador mesmo com o Inmovya FECHADO.
//  lembretes (a cada minuto, pelo pg_cron): compromissos da Agenda que venceram agora
//  teste: uma notificação de teste para os aparelhos do dono
// Quem chama precisa do segredo guardado no Vault (cabeçalho x-segredo).
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "https://esm.sh/web-push@3.6.7";

const ok = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const quandoSP = (d: string) => new Date(d).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
const corta = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

Deno.serve(async (req) => {
  if (req.method !== "POST") return ok({ ok: false }, 405);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: passou } = await sb.rpc("segredo_push_ok", { p: req.headers.get("x-segredo") || "" });
  if (passou !== true) return ok({ ok: false, erro: "não autorizado" }, 401);
  const pub = Deno.env.get("VAPID_PUBLIC_KEY"), priv = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!pub || !priv) return ok({ ok: false, erro: "chaves VAPID não configuradas" }, 500);
  webpush.setVapidDetails("mailto:admin@inmovya.com", pub, priv);
  const op = await req.json().catch(() => ({}));

  const subsCache = new Map<string, any[]>();
  const enviar = async (uid: string, payload: Record<string, unknown>) => {
    if (!subsCache.has(uid)) {
      const { data } = await sb.from("user_push_subscriptions").select("id, subscription").eq("user_id", uid);
      subsCache.set(uid, data || []);
    }
    let entregues = 0;
    for (const s of subsCache.get(uid)!) {
      try {
        await webpush.sendNotification(s.subscription, JSON.stringify(payload), { TTL: 3600, urgency: "high" });
        entregues++;
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) {
          await sb.from("user_push_subscriptions").delete().eq("id", s.id); // aparelho que não existe mais
          subsCache.set(uid, subsCache.get(uid)!.filter((x) => x.id !== s.id));
        } else console.error("push:", e?.statusCode, e?.message);
      }
    }
    return entregues;
  };

  try {
    if (op.acao === "teste") {
      const n = await enviar(op.user_id, { title: "Inmovya", body: "Notificações ligadas: elas chegam mesmo com o app fechado ✅", icon: "/icons/icon-192x192.png", url: "/", tag: "teste-push" });
      return ok({ ok: true, aparelhos: n });
    }
    if (op.acao === "lembretes") {
      const agora = Date.now();
      const { data: tarefas, error } = await sb.from("tasks")
        .select("id, user_id, lead_id, title, description, due_date")
        .eq("status", "pending").is("push_em", null)
        .lte("due_date", new Date(agora + 30e3).toISOString())
        .gte("due_date", new Date(agora - 30 * 60e3).toISOString())
        .limit(50);
      if (error) throw error;
      const res: unknown[] = [];
      for (const t of tarefas || []) {
        if (String(t.title || "").startsWith("Lembrete de Follow-up (Temperatura")) { await sb.from("tasks").update({ push_em: new Date().toISOString() }).eq("id", t.id); continue; }
        // marca antes de mandar: nunca repete o mesmo aviso
        const { data: marcou } = await sb.from("tasks").update({ push_em: new Date().toISOString() }).eq("id", t.id).is("push_em", null).select("id");
        if (!marcou?.length) continue;
        let nome = "";
        if (t.lead_id) nome = (await sb.from("leads").select("nome").eq("id", t.lead_id).maybeSingle()).data?.nome || "";
        const n = await enviar(t.user_id, {
          title: `⏰ ${corta(t.title || "Compromisso", 70)}`,
          body: corta([quandoSP(t.due_date), nome, t.description].filter(Boolean).join(" · "), 160),
          icon: "/icons/icon-192x192.png",
          url: `/agenda?compromisso=${t.id}`,
          tag: `tarefa-${t.id}`,
        });
        res.push({ tarefa: t.id, aparelhos: n });
      }
      return ok({ ok: true, avisos: res });
    }
    return ok({ ok: false, erro: "ação desconhecida" }, 400);
  } catch (e) {
    console.error("avisos-push:", (e as Error).message);
    return ok({ ok: false, erro: "erro interno" }, 500);
  }
});
