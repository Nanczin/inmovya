// Fica rodando em qualquer tela do Inmovya: quando o Inmovya Scale avisa que um lead mandou mensagem
// no WhatsApp, o lead sai da esteira na hora e vai para a coluna Respondeu do Negócios.
// (Inmovya Scale 1.12.0+. Se o Inmovya estiver fechado, a extensão guarda e entrega quando abrir.)
import { useEffect, useRef } from "react";
import { supabaseComOrigem } from "@/lib/historicoAcoes";
import { useLeads } from "@/context/LeadsContext";
import { useToast } from "@/hooks/use-toast";
import { avisar } from "@/lib/pilotoAutomatico";
import { varrerRespostas } from "@/lib/varrerRespostas";
import { excluirQuemTerminouSemResposta } from "@/lib/esteiras";

// mudanças feitas aqui aparecem no Histórico de ações como "respostas"
const supabase = supabaseComOrigem("respostas");
type Resposta = { telefone: string; t: number };

/** DDD + últimos 8 dígitos: casa número com ou sem 55 e com ou sem o 9 da frente. */
const chave = (tel?: string | null) => {
  let d = String(tel || "").replace(/\D/g, "");
  if (d.startsWith("55") && d.length >= 12) d = d.slice(2);
  if (d.length < 10) return "";
  return d.slice(0, 2) + d.slice(-8);
};

export function RespostasWhatsApp() {
  const { refreshLeads } = useLeads();
  const { toast } = useToast();
  const ocupado = useRef(false);
  // funções guardadas em ref: o efeito liga uma vez só
  const refreshRef = useRef(refreshLeads);
  refreshRef.current = refreshLeads;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  useEffect(() => {
    const processar = async (itens: Resposta[]) => {
      if (ocupado.current || !itens?.length) return;
      ocupado.current = true;
      try {
        const { data, error } = await supabase
          .from("leads")
          .select("id, nome, telefone, esteira_id, esteira_entrada")
          .not("esteira_id", "is", null);
        if (error) return; // tenta de novo no próximo aviso
        const porChave = new Map<string, { id: string; nome: string; esteira_entrada?: string | null }[]>();
        (data || []).forEach((l: any) => {
          const k = chave(l.telefone);
          if (k) porChave.set(k, [...(porChave.get(k) || []), l]);
        });
        const sairam: string[] = [];
        for (const it of itens) {
          for (const l of porChave.get(chave(it.telefone)) || []) {
            // mensagem de ANTES de o lead entrar (ou voltar) na esteira não tira ele de novo
            const tMsg = Number(it.t) ? (Number(it.t) < 1e12 ? Number(it.t) * 1000 : Number(it.t)) : 0;
            if (l.esteira_entrada && tMsg && tMsg <= new Date(l.esteira_entrada).getTime()) continue;
            const { error: e2 } = await supabase
              .from("leads")
              .update({ status: "Respondeu", esteira_id: null, esteira_passo: 0, esteira_proximo: null })
              .eq("id", l.id);
            if (!e2) sairam.push(l.nome);
          }
        }
        // avisos já tratados (mesmo de quem não estava em esteira) saem da fila da extensão
        window.dispatchEvent(new CustomEvent("INMOVYA_RESPOSTAS_OK", { detail: { telefones: itens.map((i) => i.telefone) } }));
        if (sairam.length) {
          const nomes = sairam.join(", ");
          toastRef.current({ title: "Lead respondeu: saiu da esteira", description: `${nomes} foi para Respondeu.` });
          avisar("Lead respondeu", `${nomes} respondeu no WhatsApp e saiu da esteira.`);
          refreshRef.current();
        }
      } finally {
        ocupado.current = false;
      }
    };
    const onRespostas = (ev: Event) => processar(((ev as CustomEvent).detail?.itens || []) as Resposta[]);
    window.addEventListener("INMOVYA_RESPOSTAS", onRespostas);
    // ao abrir e a cada minuto, pede à extensão o que chegou enquanto o Inmovya estava fechado
    const buscar = () => window.dispatchEvent(new CustomEvent("INMOVYA_RESPOSTAS_BUSCAR"));
    const t0 = window.setTimeout(buscar, 2500);
    const t = window.setInterval(buscar, 60000);
    // varredura: confere no WhatsApp Web todos os leads em esteira (pega respostas que chegaram
    // com o WhatsApp Web fechado). Ao abrir e a cada 10 minutos.
    const varrer = async () => {
      // 1º quem respondeu sai; depois, quem terminou a esteira sem responder (e a esteira manda excluir) é apagado
      const r = await varrerRespostas();
      excluirQuemTerminouSemResposta().then((nomes) => {
        if (!nomes.length) return;
        toastRef.current({ title: `${nomes.length} lead(s) terminaram a esteira sem responder e foram excluídos`, description: nomes.join(", ") });
        refreshRef.current();
      });
      if (r.ok && r.sairam.length) {
        const nomes = r.sairam.join(", ");
        toastRef.current({ title: `${r.sairam.length} lead(s) já tinham respondido: saíram da esteira`, description: `${nomes} foram para Respondeu.` });
        avisar("Leads responderam", `${nomes} saíram da esteira.`);
        refreshRef.current();
      }
    };
    const v0 = window.setTimeout(varrer, 15000);
    const v = window.setInterval(varrer, 10 * 60000);
    return () => {
      window.removeEventListener("INMOVYA_RESPOSTAS", onRespostas);
      window.clearTimeout(t0);
      window.clearInterval(t);
      window.clearTimeout(v0);
      window.clearInterval(v);
    };
  }, []);

  return null;
}
