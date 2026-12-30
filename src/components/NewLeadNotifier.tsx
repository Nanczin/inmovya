import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useNotifications } from "@/hooks/useNotifications";

// Avisa na hora quando entra um lead novo vindo da captura automática
// (Bitrix/roleta ou Meta Ads): alerta na tela, som, sininho e aviso do sistema.

const isAutoLead = (lead: any) => {
  const tags: string[] = Array.isArray(lead?.tags) ? lead.tags.map((t: any) => String(t).toLowerCase()) : [];
  const origem = String(lead?.origem || "").toLowerCase();
  return origem === "roleta" || origem === "midrah" || tags.includes("roleta") || tags.includes("meta ads") || tags.includes("midrah");
};

const playChime = () => {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const notes = [880, 1175, 1568];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.35, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.35);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.4);
    });
    setTimeout(() => ctx.close?.(), 1500);
  } catch {
    // sem som não é problema
  }
};

// Telefone no formato do discador: +55DDDNUMERO
export const telParaDiscar = (telefone?: string | null) => {
  let d = String(telefone || "").replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("00")) d = d.slice(2);
  if (!d.startsWith("55") && (d.length === 10 || d.length === 11)) d = "55" + d;
  return "+" + d;
};

const isMobile = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

const discar = (tel: string) => {
  window.location.href = `tel:${tel}`;
};

const resumo = (lead: any) => {
  const fonte = String(lead?.origem || "").toLowerCase() === "roleta" ? "Roleta (Bitrix)" : "Meta Ads";
  const obs = String(lead?.observacoes || "").split("\n")[0].replace(/Bitrix #\d+/g, "").trim();
  return [fonte, lead?.telefone, obs].filter(Boolean).join(" · ").slice(0, 160);
};

export function NewLeadNotifier() {
  const { addNotification, subscribeToPush } = useNotifications();
  const seen = useRef<Set<string>>(new Set());

  // Pede permissão de notificação com um clique (navegadores exigem o clique)
  useEffect(() => {
    if (!("Notification" in window) || Notification.permission !== "default") return;
    const t = setTimeout(() => {
      toast("Ative os avisos de lead novo", {
        description: "Para ser avisado na hora, mesmo com o Inmovya fechado.",
        duration: 30000,
        action: {
          label: "Ativar",
          onClick: async () => {
            const perm = await Notification.requestPermission();
            if (perm === "granted") {
              await subscribeToPush();
              toast.success("Avisos de lead novo ativados");
            }
          },
        },
      });
    }, 4000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let currentUserId: string | null = null;

    const stop = () => {
      if (channel) supabase.removeChannel(channel);
      channel = null;
      currentUserId = null;
    };

    const start = (userId: string) => {
      if (currentUserId === userId && channel) return;
      stop();
      currentUserId = userId;

      // Garante que este aparelho está inscrito para receber push com o app fechado
      if ("Notification" in window && Notification.permission === "granted") {
        subscribeToPush().catch(() => undefined);
      }

      channel = supabase
        .channel(`new-lead-notifier-${userId}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "leads", filter: `user_id=eq.${userId}` },
          (payload) => {
            const lead: any = payload.new;
            if (!lead?.id || seen.current.has(lead.id) || !isAutoLead(lead)) return;
            seen.current.add(lead.id);

            const titulo = `🔥 Lead novo: ${lead.nome || "sem nome"}`;
            const texto = resumo(lead);

            const tel = telParaDiscar(lead.telefone);

            playChime();
            toast(titulo, {
              description: texto,
              duration: 60000,
              action:
                tel && isMobile()
                  ? { label: "📞 Ligar", onClick: () => discar(tel) }
                  : {
                      label: "Abrir",
                      onClick: () => {
                        window.location.href = `/?leadId=${lead.id}`;
                      },
                    },
            });
            addNotification({
              type: "info",
              title: titulo,
              message: texto,
              leadId: lead.id,
              tag: `lead-${lead.id}`,
              tel: tel || undefined,
            });
          }
        )
        .subscribe();
    };

    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user) start(user.id);
    });

    const { data: authSub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) start(session.user.id);
      else stop();
    });

    return () => {
      authSub.subscription.unsubscribe();
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <CallLauncher />;
}

// Aberta pela notificação de lead novo no celular: /?ligar=+55...&nome=...
// Tenta abrir o discador na hora e mostra um botão grande caso o celular peça um toque.
function CallLauncher() {
  const [chamada, setChamada] = useState<{ tel: string; nome: string } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tel = params.get("ligar");
    if (!tel) return;
    const nome = params.get("nome") || "lead";
    setChamada({ tel, nome });

    // Tira o "ligar" da URL para não discar de novo ao recarregar
    params.delete("ligar");
    params.delete("nome");
    const resto = params.toString();
    window.history.replaceState(null, "", window.location.pathname + (resto ? `?${resto}` : ""));

    discar(tel);
  }, []);

  if (!chamada) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/60 p-4" onClick={() => setChamada(null)}>
      <div className="w-full max-w-sm rounded-2xl bg-background p-5 shadow-xl text-center space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="space-y-1">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Lead novo</p>
          <p className="text-lg font-semibold break-words">{chamada.nome}</p>
          <p className="text-sm text-muted-foreground">{chamada.tel}</p>
        </div>
        <a
          href={`tel:${chamada.tel}`}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-green-600 px-4 py-4 text-lg font-semibold text-white active:bg-green-700"
        >
          📞 Ligar agora
        </a>
        <button type="button" className="w-full py-2 text-sm text-muted-foreground" onClick={() => setChamada(null)}>
          Fechar
        </button>
      </div>
    </div>
  );
}
