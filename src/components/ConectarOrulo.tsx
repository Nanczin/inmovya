// Conectar a Órulo: Client ID e Secret da imobiliária (ficam guardados só na sua conta do Inmovya)
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Building2, Check, Loader2 } from "lucide-react";
import { salvarConfig, type IAConfig } from "@/lib/inmovyaIA";

export function ConectarOrulo({ cfg, onMudou }: { cfg: IAConfig | null; onMudou: () => void }) {
  const conectado = !!(cfg?.orulo_client_id && cfg?.orulo_client_secret);
  const [aberto, setAberto] = useState(false);
  const [id, setId] = useState("");
  const [segredo, setSegredo] = useState("");
  const [testando, setTestando] = useState(false);
  const salvar = async () => {
    setTestando(true);
    try {
      await salvarConfig({ orulo_client_id: id.trim(), orulo_client_secret: segredo.trim(), orulo_token: null } as any);
      const { data } = await supabase.functions.invoke("inmovya-ia", { body: { acao: "testar_orulo" } });
      if (!data?.ok) throw new Error(data?.erro || "A Órulo não respondeu.");
      toast.success("Órulo conectada ✓ — a busca de imóveis já procura lá também.");
      setAberto(false); setId(""); setSegredo("");
      onMudou();
    } catch (e: any) {
      toast.error(e?.message || "Não consegui conectar a Órulo.");
    } finally {
      setTestando(false);
    }
  };
  if (conectado && !aberto)
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Building2 className="w-3.5 h-3.5" /> Órulo: <b className="text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-0.5"><Check className="w-3 h-3" /> conectada</b>
        <button type="button" className="underline" onClick={() => setAberto(true)}>trocar credenciais</button>
        <button type="button" className="underline" onClick={async () => { await salvarConfig({ orulo_client_id: null, orulo_client_secret: null, orulo_token: null } as any); onMudou(); }}>desconectar</button>
      </div>
    );
  if (!aberto)
    return (
      <button type="button" onClick={() => setAberto(true)} className="inline-flex items-center gap-1.5 text-xs rounded-full border px-3 py-1 hover:bg-muted">
        <Building2 className="w-3.5 h-3.5" /> Conectar a Órulo (buscar lançamentos e empreendimentos)
      </button>
    );
  return (
    <div className="rounded-xl border p-4 space-y-3 max-w-2xl">
      <p className="font-semibold text-sm flex items-center gap-2"><Building2 className="w-4 h-4" /> Conectar a Órulo</p>
      <ol className="list-decimal pl-5 space-y-1 text-xs text-muted-foreground">
        <li>Entre na Órulo e abra a área de <b>integrações / API</b> da imobiliária (Midrah).</li>
        <li>Copie o <b>Client ID</b> e o <b>Client Secret</b>. Se não aparecer para você, peça para quem administra a conta da Midrah na Órulo.</li>
        <li>Cole aqui embaixo e clique em <b>Salvar e testar</b>.</li>
      </ol>
      <div className="grid sm:grid-cols-2 gap-2">
        <Input value={id} onChange={(e) => setId(e.target.value)} placeholder="Client ID" autoComplete="off" />
        <Input type="password" value={segredo} onChange={(e) => setSegredo(e.target.value)} placeholder="Client Secret" autoComplete="off" />
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={salvar} disabled={testando || !id.trim() || !segredo.trim()} className="gap-1.5">{testando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Salvar e testar</Button>
        <Button size="sm" variant="ghost" onClick={() => setAberto(false)}>Cancelar</Button>
      </div>
      <p className="text-[11px] text-muted-foreground">As credenciais ficam guardadas só na sua conta do Inmovya e são usadas apenas para buscar empreendimentos.</p>
    </div>
  );
}
