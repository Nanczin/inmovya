// Histórico de ações: tudo o que muda nos leads fica registrado no banco (tabela acoes_historico,
// gravada por gatilhos em leads e lead_timeline). Aqui ficam:
//  - supabaseComOrigem(origem): o mesmo cliente do Supabase, mas que avisa ao banco QUEM está fazendo
//    a mudança (cabeçalho x-inmovya-origem), para o histórico mostrar "Sincronização do WhatsApp",
//    "Esteira", "Cartão no WhatsApp"… em vez de só "Inmovya";
//  - registrarAcao(): grava ações que não mudam um lead (ex.: começou / terminou a rodada da esteira).
import { supabase } from "@/integrations/supabase/client";

export const ORIGENS: Record<string, { nome: string; icone: string; auto: boolean }> = {
  voce: { nome: "Você (no Inmovya)", icone: "🙋", auto: false },
  "cartao-whatsapp": { nome: "Você (cartão no WhatsApp)", icone: "💬", auto: false },
  "sinc-whatsapp": { nome: "Sincronização do WhatsApp", icone: "🔄", auto: true },
  respostas: { nome: "Respostas do WhatsApp", icone: "📩", auto: true },
  esteira: { nome: "Esteira", icone: "🛤️", auto: true },
  conferencia: { nome: "Conferência de etiquetas", icone: "🏷️", auto: true },
  "primeiro-contato": { nome: "1º contato automático", icone: "👋", auto: true },
  fotos: { nome: "Fotos dos contatos", icone: "🖼️", auto: true },
  piloto: { nome: "Piloto automático", icone: "🤖", auto: true },
  limpeza: { nome: "Limpeza automática", icone: "🧹", auto: true },
  "fila-celular": { nome: "Fila do celular", icone: "📱", auto: false },
  projeto: { nome: "Etiquetas de projeto", icone: "🏢", auto: true },
  ia: { nome: "Inmovya IA", icone: "🧠", auto: true },
  copiloto: { nome: "Copiloto (a seu pedido)", icone: "🧭", auto: false },
  openwa: { nome: "OpenWA (WhatsApp no PC)", icone: "📲", auto: true },
  "regra-banco": { nome: "Regra automática (Entrada automática etc.)", icone: "⚙️", auto: true },
  servidor: { nome: "Servidor (leads que chegam sozinhos)", icone: "☁️", auto: true },
  banco: { nome: "Direto no banco", icone: "🗄️", auto: true },
};
export const origemInfo = (o: string) => ORIGENS[o] || { nome: o, icone: "•", auto: true };

const CABECALHO = "x-inmovya-origem";
const METODOS = new Set(["select", "insert", "update", "upsert", "delete"]);

/** Cliente do Supabase que identifica a origem das mudanças no histórico de ações. */
export function supabaseComOrigem(origem: keyof typeof ORIGENS | string): typeof supabase {
  const marcar = (b: any) => (b && typeof b.setHeader === "function" ? b.setHeader(CABECALHO, origem) : b);
  return new Proxy(supabase, {
    get(alvo: any, prop) {
      if (prop === "from") {
        return (tabela: string) => {
          const q = alvo.from(tabela);
          return new Proxy(q, {
            get(o: any, p) {
              const v = o[p];
              if (typeof v !== "function") return v;
              if (typeof p === "string" && METODOS.has(p)) return (...a: any[]) => marcar(v.apply(o, a));
              return v.bind(o);
            },
          });
        };
      }
      if (prop === "rpc") return (...a: any[]) => marcar(alvo.rpc(...a));
      const v = alvo[prop];
      return typeof v === "function" ? v.bind(alvo) : v;
    },
  }) as typeof supabase;
}

/** Grava uma ação que não muda um lead (ex.: rodada da esteira). Nunca quebra quem chamou. */
export async function registrarAcao(origem: string, resumo: string, extra: { leadId?: string | null; leadNome?: string | null; detalhe?: any } = {}) {
  try {
    const { data } = await supabase.auth.getUser();
    if (!data?.user) return;
    await (supabase as any).from("acoes_historico").insert({
      user_id: data.user.id,
      origem,
      tipo: "acao",
      lead_id: extra.leadId || null,
      lead_nome: extra.leadNome || null,
      resumo: resumo.slice(0, 500),
      detalhe: extra.detalhe ?? null,
    });
  } catch {
    /* histórico é só informativo */
  }
}

export interface AcaoHistorico {
  id: number;
  criado_em: string;
  origem: string;
  tipo: string;
  lead_id: string | null;
  lead_nome: string | null;
  resumo: string;
  detalhe: any;
}
