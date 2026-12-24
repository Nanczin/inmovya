// Teste de envio pelo OpenWA: manda um texto e um PDF pequeno para um número (ex.: o seu pessoal) e mostra o resultado de cada um.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, Send } from "lucide-react";
import { confirmar } from "@/lib/confirmar";

export function TesteEnvioWhatsApp() {
  const [numero, setNumero] = useState("");
  const [rodando, setRodando] = useState(false);
  const [res, setRes] = useState<string[]>([]);
  const testar = async () => {
    const d = numero.replace(/\D/g, "");
    if (d.length < 10) return setRes(["Digite o número com DDD."]);
    if (!(await confirmar(`Mandar 2 mensagens de teste para ${numero}: um texto e, 2 minutos depois, um PDF pequeno?`, { ok: "Mandar teste", perigo: false }))) return;
    setRodando(true);
    const log: string[] = [];
    const anota = (t: string) => { log.push(t); setRes([...log]); };
    try {
      const { enviarTexto, enviarMidiaPorUrl, esperaParaEnviar } = await import("@/lib/openwa");
      try { await enviarTexto(d, "Teste do Inmovya ✅ (pode ignorar)"); anota("✅ Texto enviado."); } catch (e: any) { anota(`❌ Texto falhou: ${e?.message || e}`); }
      const falta = esperaParaEnviar();
      if (falta > 0) { anota(`⏳ Esperando ${Math.ceil(falta / 1000)} s (regra dos 2 minutos)…`); await new Promise((ok) => setTimeout(ok, falta + 500)); }
      const { jsPDF } = await import("jspdf");
      const pdf = new jsPDF();
      pdf.text("Teste do Inmovya - pode ignorar", 20, 30);
      const blob = pdf.output("blob");
      try { await enviarMidiaPorUrl(d, { tipo: "arquivo", url: "", nomeArquivo: "teste-inmovya.pdf", legenda: "PDF de teste do Inmovya", blob }); anota("✅ PDF enviado."); } catch (e: any) { anota(`❌ PDF falhou: ${e?.message || e}`); }
    } finally {
      setRodando(false);
    }
  };
  return (
    <div className="rounded-xl border p-3 space-y-2">
      <p className="text-sm font-semibold">Testar envio</p>
      <p className="text-xs text-muted-foreground">Manda um texto e um PDF pequeno para o número que você digitar (use o seu pessoal) e mostra o que deu certo.</p>
      <div className="flex gap-2">
        <Input value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="(11) 98888-7777" className="h-9 max-w-[220px]" />
        <Button size="sm" onClick={testar} disabled={rodando} className="gap-1">{rodando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Testar</Button>
      </div>
      {res.map((r, i) => <p key={i} className="text-xs">{r}</p>)}
    </div>
  );
}
