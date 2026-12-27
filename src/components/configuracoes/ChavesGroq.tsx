// Chaves do Groq (IA grátis) em rotação: ficam juntas na configuração da IA, separadas por vírgula.
// O servidor usa uma por vez e, se uma bater no limite, passa para a seguinte.
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { KeyRound, Loader2, Sparkles } from "lucide-react";
import { lerConfig, salvarConfig, testarChave, type IAConfig } from "@/lib/inmovyaIA";
import { confirmar } from "@/lib/confirmar";

export function ChavesGroq() {
  const [cfg, setCfg] = useState<IAConfig | null>(null);
  const [chave, setChave] = useState("");
  const [testando, setTestando] = useState(false);
  const carregar = useCallback(() => lerConfig().then(setCfg).catch(() => setCfg(null)), []);
  useEffect(() => { carregar(); }, [carregar]);

  const chaves = String(cfg?.groq_key || "").split(/[,;\s]+/).filter(Boolean);
  const mascara = (k: string) => `gsk_…${k.slice(-4)}`;

  const adicionar = async () => {
    const k = chave.trim();
    if (!/^gsk_/.test(k)) return toast.error("A chave do Groq começa com gsk_. Copie a chave inteira.");
    if (chaves.includes(k)) return toast.info("Essa chave já está na rotação.");
    setTestando(true);
    try {
      const r = await testarChave(k);
      if (!r?.ok) throw new Error(r?.erro || "A chave não funcionou.");
      const todas = [...chaves, k];
      await salvarConfig({ groq_key: todas.join(","), ...(chaves.length ? {} : { ligada: true }) });
      setChave("");
      toast.success(chaves.length ? `Chave adicionada: agora são ${todas.length} na rotação.` : "Inmovya IA ligada!", { description: r.frase });
      carregar();
    } catch (e: any) {
      toast.error(e?.message || "Não consegui testar a chave.");
    } finally {
      setTestando(false);
    }
  };
  const tirar = async (k: string) => {
    const resto = chaves.filter((x) => x !== k);
    if (!resto.length) {
      if (!(await confirmar("Tirar a última chave desliga a Inmovya IA (Copiloto, análise dos leads, áudios). Continuar?", { ok: "Tirar e desligar", titulo: "Tirar chave" }))) return;
      await salvarConfig({ groq_key: null, ligada: false } as any);
    } else await salvarConfig({ groq_key: resto.join(",") });
    toast.success("Chave tirada da rotação.");
    carregar();
  };

  return (
    <section className="rounded-2xl border bg-card p-5 sm:p-6 shadow-card space-y-3">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center"><KeyRound className="w-5 h-5" /></div>
        <div>
          <h2 className="font-bold text-lg leading-tight">Chaves do Groq (IA grátis)</h2>
          <p className="text-sm text-muted-foreground">{chaves.length ? `${chaves.length} ${chaves.length === 1 ? "chave" : "chaves"} em rotação` : "Nenhuma chave: a Inmovya IA está desligada"}</p>
        </div>
      </div>
      {chaves.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {chaves.map((k) => (
            <span key={k} className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-mono">
              {mascara(k)}
              <button type="button" title="Tirar da rotação" className="text-muted-foreground hover:text-red-600" onClick={() => tirar(k)}>×</button>
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-2 max-w-xl">
        <Input type="password" value={chave} onChange={(e) => setChave(e.target.value)} placeholder={chaves.length ? "Adicionar outra chave: gsk_…" : "Cole a chave: gsk_…"} autoComplete="off" className="h-9" />
        <Button size="sm" onClick={adicionar} disabled={testando || !chave.trim()} className="gap-1.5 shrink-0">
          {testando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} Testar e adicionar
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Crie a chave em <a className="underline" href="https://console.groq.com/keys" target="_blank" rel="noreferrer">console.groq.com/keys</a> (Create API Key → Copy). Cada pedido à IA usa a próxima chave da lista e, se uma bater no limite grátis, passa para a seguinte. Para ter mais limite, use contas diferentes do Groq: várias chaves na mesma conta dividem o mesmo limite.
      </p>
    </section>
  );
}
