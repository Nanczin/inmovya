// Ouve as mudanças de etiqueta e de contato que o Inmovya Scale percebe no WhatsApp Web
// (inclusive as feitas pelo celular) e aplica no Inmovya na hora.
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { supabaseComOrigem } from "@/lib/historicoAcoes";
import { processarMudancas, sincLigada, type MudancaWA } from "@/lib/sincronizacaoWhatsApp";
import { etiquetasLidasPeloPC, marcarMudancasFeitas, pegarMudancasDoPC } from "@/lib/etiquetasOpenWA";

// mudanças feitas aqui aparecem no Histórico de ações como "sinc-whatsapp"
const supabase = supabaseComOrigem("sinc-whatsapp");
export function SincronizacaoWhatsApp() {
  const rodando = useRef(false);
  useEffect(() => {
    // aplica um lote de mudanças (venha do Inmovya Scale ou do OpenWA do PC) e avisa o que mudou
    const aplicar = async (itens: MudancaWA[], todas: string[], aoTerminar: (r: Awaited<ReturnType<typeof processarMudancas>>) => Promise<void> | void) => {
      if (!itens.length || rodando.current || !sincLigada()) return;
      rodando.current = true;
      try {
        const r = await processarMudancas(itens, todas);
        await aoTerminar(r);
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
        // quem ficou sem etiqueta: avisa uma vez só por lead (não empilha o mesmo aviso a cada rodada)
        const chaveAvisados = "inmovya_sem_etiqueta_avisados";
        const avisados: Record<string, number> = (() => { try { return JSON.parse(localStorage.getItem(chaveAvisados) || "{}"); } catch { return {}; } })();
        const novos = r.semEtiqueta.filter((s) => !avisados[s.id]);
        novos.forEach((s) => (avisados[s.id] = Date.now()));
        try { localStorage.setItem(chaveAvisados, JSON.stringify(avisados)); } catch { /* sem espaço */ }
        const excluir = async (s: { id: string; nome: string }) => {
          await supabase.from("lead_timeline").delete().eq("lead_id", s.id);
          const { error } = await supabase.from("leads").delete().eq("id", s.id);
          if (error) toast.error("Não consegui excluir", { description: error.message });
          else {
            toast.success(`${s.nome} excluído do Inmovya`);
            window.dispatchEvent(new Event("refreshLeads"));
          }
        };
        if (novos.length > 3) {
          toast(`${novos.length} leads ficaram sem etiqueta no WhatsApp`, {
            id: "sem-etiqueta-varios",
            description: `${novos.slice(0, 5).map((s) => s.nome).join(", ")}${novos.length > 5 ? "…" : ""}. Pela sua regra, sem etiqueta = não é cliente: confira em Leads.`,
            duration: 30000,
          });
        } else {
          for (const s of novos) {
            toast(`${s.nome} ficou sem etiqueta no WhatsApp`, {
              id: `sem-etiqueta-${s.id}`,
              description: "Pela sua regra, sem etiqueta = não é cliente. Quer tirar do Inmovya?",
              duration: 30000,
              action: { label: "Excluir", onClick: () => excluir(s) },
              cancel: { label: "Manter", onClick: () => undefined },
            });
          }
        }
        if (r.erros.length) toast.error("Sincronização com o WhatsApp: alguns não deram certo", { description: r.erros.slice(0, 3).join(" · ") });
      } finally {
        rodando.current = false;
      }
    };
    const aoReceber = (ev: Event) => {
      const d = (ev as CustomEvent).detail || {};
      const itens: MudancaWA[] = Array.isArray(d.itens) ? d.itens : [];
      return aplicar(itens, Array.isArray(d.todas) ? d.todas : [], (r) => {
        // confirma para a extensão só o que foi tratado (se algo deu erro, volta a tentar depois)
        if (!r.erros.length) window.dispatchEvent(new CustomEvent("INMOVYA_WA_MUDANCAS_OK", { detail: { itens: itens.map((i) => ({ telefone: i.telefone, t: i.t })) } }));
      });
    };
    // mudanças lidas pelo OpenWA do PC (funciona com o Inmovya aberto em qualquer aparelho, inclusive o celular)
    const doPC = async () => {
      if (rodando.current || !sincLigada()) return;
      const { ids, itens } = await pegarMudancasDoPC();
      if (!itens.length) return;
      const { nomes } = await etiquetasLidasPeloPC();
      await aplicar(itens, nomes, () => marcarMudancasFeitas(ids));
    };
    window.addEventListener("INMOVYA_WA_MUDANCAS", aoReceber);
    // pega o que ficou guardado enquanto o Inmovya estava fechado, e confere de tempos em tempos
    const buscar = () => {
      window.dispatchEvent(new CustomEvent("INMOVYA_WA_MUDANCAS_BUSCAR"));
      window.setTimeout(() => doPC().catch(() => undefined), 1500);
    };
    window.addEventListener("inmovya:sincronizar-etiquetas", buscar);
    const t0 = window.setTimeout(buscar, 4000);
    const t = window.setInterval(buscar, 60000);
    const vis = () => document.visibilityState === "visible" && buscar();
    document.addEventListener("visibilitychange", vis);
    return () => {
      window.removeEventListener("INMOVYA_WA_MUDANCAS", aoReceber);
      window.removeEventListener("inmovya:sincronizar-etiquetas", buscar);
      window.clearTimeout(t0);
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", vis);
    };
  }, []);
  return null;
}
