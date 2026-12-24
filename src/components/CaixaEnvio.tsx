// Caixa para escrever e enviar uma mensagem no WhatsApp pelo OpenWA (no PC do Estevão).
// Só envia quando ele aperta "Enviar"; respeita 2 minutos entre um envio e outro.
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, SendHorizonal } from "lucide-react";
import { toast } from "sonner";
import { enviarTexto, esperaParaEnviar, type MsgConversa } from "@/lib/openwa";
import { supabase } from "@/integrations/supabase/client";

export function CaixaEnvio({ destino, nome, leadId, inicial = "", onEnviado }: { destino?: string | null; nome?: string | null; leadId?: string | null; inicial?: string; onEnviado?: (m: MsgConversa) => void }) {
  const [texto, setTexto] = useState(inicial);
  const [enviando, setEnviando] = useState(false);
  const [espera, setEspera] = useState(esperaParaEnviar());
  useEffect(() => setTexto(inicial), [inicial, destino]);
  useEffect(() => {
    const t = setInterval(() => setEspera(esperaParaEnviar()), 1000);
    return () => clearInterval(t);
  }, []);

  const enviar = async () => {
    if (!destino || !texto.trim() || enviando) return;
    setEnviando(true);
    try {
      const r = await enviarTexto(destino, texto);
      const m: MsgConversa = { id: r.id || `local-${Date.now()}`, deMim: true, texto: texto.trim(), tipo: "chat", quando: new Date().toISOString() };
      onEnviado?.(m);
      setTexto("");
      setEspera(esperaParaEnviar());
      toast.success(`Mensagem enviada para ${nome?.split(" ")[0] || "o contato"}`);
      if (leadId) await (supabase as any).from("leads").update({ ultimo_contato: m.quando }).eq("id", leadId);
    } catch (e: any) {
      toast.error("Não enviei", { description: e?.message || "Erro no OpenWA." });
    } finally {
      setEnviando(false);
    }
  };

  const seg = Math.ceil(espera / 1000);
  return (
    <div className="space-y-1">
      <div className="flex items-end gap-2">
        <Textarea
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              enviar();
            }
          }}
          rows={2}
          placeholder={destino ? `Mensagem para ${nome?.split(" ")[0] || "o contato"}…` : "Sem telefone para enviar"}
          disabled={!destino || enviando}
          className="text-sm min-h-[44px] max-h-40 resize-y"
        />
        <Button onClick={enviar} disabled={!destino || !texto.trim() || enviando || espera > 0} className="h-11 gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white shrink-0" title="Enviar (Ctrl + Enter)">
          {enviando ? <Loader2 className="w-4 h-4 animate-spin" /> : <SendHorizonal className="w-4 h-4" />}
          {espera > 0 ? `${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, "0")}` : "Enviar"}
        </Button>
      </div>
      <p className="text-[10px] text-muted-foreground">
        Envia pelo seu WhatsApp (OpenWA ligado neste PC). Ctrl + Enter envia.{espera > 0 ? " Aguarde: mínimo de 2 minutos entre envios para não bloquear o número." : ""}
      </p>
    </div>
  );
}
