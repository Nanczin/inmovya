// Ouve as mudanças de etiqueta e de contato que o Inmovya Scale percebe no WhatsApp Web
// (inclusive as feitas pelo celular) e aplica no Inmovya na hora.
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { supabaseComOrigem } from "@/lib/historicoAcoes";
import { processarMudancas, sincLigada, type MudancaWA } from "@/lib/sincronizacaoWhatsApp";

// mudanças feitas aqui aparecem no Histórico de ações como "sinc-whatsapp"
const supabase = supabaseComOrigem("sinc-whatsapp");
export function SincronizacaoWhatsApp() {
  const rodando = useRef(false);
  useEffect(() => {
    const aoReceber = async (ev: Event) => {
      const d = (ev as CustomEvent).detail || {};
      const itens: MudancaWA[] = Array.isArray(d.itens) ? d.itens : [];
      if (!itens.length || rodando.current || !sincLigada()) return;
      rodando.current = true;
      try {
        const r = await processarMudancas(itens, Array.isArray(d.todas) ? d.todas : []);
        // confirma para a extensão só o que foi tratado (se algo deu erro, volta a tentar depois)
        if (!r.erros.length) window.dispatchEvent(new CustomEvent("INMOVYA_WA_MUDANCAS_OK", { detail: { itens: itens.map((i) => ({ telefone: i.telefone, t: i.t })) } }));
        if (r.atualizados.length || r.cadastrados.length) {
          window.dispatchEvent(new Event("refreshLeads"));
          const partes = [
            r.atualizados.length && `${r.atualizados.length} atualizado(s)`,
            r.cadastrados.length && `${r.cadastrados.length} cadastrado(s)`,
          ].filter(Boolean);
          toast.success(`WhatsApp → Inmovya: ${partes.join(" · ")}`, {
            description: [...r.cadastrados.map((c) => `novo: ${c.nome}`), ...r.atualizados.map((a) => `${a.nome}: ${a.o}`)].slice(0, 4).join("\n"),
            duration: 8000,
          });
        }
        for (const s of r.semEtiqueta) {
          toast(`${s.nome} ficou sem etiqueta no WhatsApp`, {
            description: "Pela sua regra, sem etiqueta = não é cliente. Quer tirar do Inmovya?",
            duration: 60000,
            action: {
              label: "Excluir",
              onClick: async () => {
                await supabase.from("lead_timeline").delete().eq("lead_id", s.id);
                const { error } = await supabase.from("leads").delete().eq("id", s.id);
                if (error) toast.error("Não consegui excluir", { description: error.message });
                else {
                  toast.success(`${s.nome} excluído do Inmovya`);
                  window.dispatchEvent(new Event("refreshLeads"));
                }
              },
            },
          });
        }
        if (r.erros.length) toast.error("Sincronização com o WhatsApp: alguns não deram certo", { description: r.erros.slice(0, 3).join(" · ") });
      } finally {
        rodando.current = false;
      }
    };
    window.addEventListener("INMOVYA_WA_MUDANCAS", aoReceber);
    // pega o que ficou guardado enquanto o Inmovya estava fechado, e confere de tempos em tempos
    const buscar = () => window.dispatchEvent(new CustomEvent("INMOVYA_WA_MUDANCAS_BUSCAR"));
    const t0 = window.setTimeout(buscar, 4000);
    const t = window.setInterval(buscar, 60000);
    const vis = () => document.visibilityState === "visible" && buscar();
    document.addEventListener("visibilitychange", vis);
    return () => {
      window.removeEventListener("INMOVYA_WA_MUDANCAS", aoReceber);
      window.clearTimeout(t0);
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", vis);
    };
  }, []);
  return null;
}
