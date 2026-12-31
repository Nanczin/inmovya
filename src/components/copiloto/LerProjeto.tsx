// "Ler um projeto": o Movy lê book, tabela de preços, mapa… e monta a ficha do projeto no conhecimento dele.
import { useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { FileStack, Loader2, X } from "lucide-react";
import { montarFichaDoProjeto, pareceDocumento, type Etapa } from "@/lib/conhecimentoProjeto";

const db = supabase as any;
type Existente = { id: string; titulo: string; conteudo: string };

export function LerProjeto({ existentes, aoGuardar }: { existentes: Existente[]; aoGuardar: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [projeto, setProjeto] = useState("");
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [documentos, setDocumentos] = useState<Set<File>>(new Set());
  const [pesquisar, setPesquisar] = useState(true);
  const [atualizarId, setAtualizarId] = useState("");
  const [etapa, setEtapa] = useState<Etapa | null>(null);
  const [resultado, setResultado] = useState<{ titulo: string; ficha: string; pesquisou: boolean; lidos: { nome: string; ok: boolean; detalhe: string }[] } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const entrada = useRef<HTMLInputElement>(null);
  const projetos = existentes;

  const limpar = () => {
    setProjeto("");
    setArquivos([]);
    setDocumentos(new Set());
    setAtualizarId("");
    setResultado(null);
    setEtapa(null);
  };
  const ler = async () => {
    if (!arquivos.length) return toast.error("Escolha pelo menos um arquivo do projeto.");
    setResultado(null);
    setEtapa({ texto: "Começando" });
    try {
      const atual = existentes.find((e) => e.id === atualizarId);
      const r = await montarFichaDoProjeto(
        { projeto: projeto.trim() || atual?.titulo.replace(/^projeto\s*[—-]\s*/i, "") || "", arquivos, pesquisar, fichaAtual: atual?.conteudo, documentos },
        setEtapa,
      );
      setResultado({ ...r, titulo: atual?.titulo || r.titulo });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setEtapa(null);
    }
  };
  const guardar = async () => {
    if (!resultado?.ficha.trim()) return;
    setSalvando(true);
    const linha = { tipo: "conhecimento", titulo: resultado.titulo.trim(), conteudo: resultado.ficha.trim(), ativo: true, updated_at: new Date().toISOString() };
    const r = atualizarId ? await db.from("copiloto_treino").update(linha).eq("id", atualizarId) : await db.from("copiloto_treino").insert(linha);
    setSalvando(false);
    if (r.error) return toast.error("Não consegui guardar: " + r.error.message);
    toast.success("Ficha guardada — o Movy já consulta este projeto.");
    limpar();
    setAberto(false);
    aoGuardar();
  };

  if (!aberto)
    return (
      <Button className="w-full gap-1.5" onClick={() => setAberto(true)}>
        <FileStack className="w-4 h-4" /> Ler um projeto (book, tabela, documentos…)
      </Button>
    );

  return (
    <div className="rounded-xl border p-3 space-y-3">
      <div className="flex items-center gap-2">
        <b className="flex-1">Ler um projeto</b>
        <button type="button" className="p-1 rounded hover:bg-muted" onClick={() => { limpar(); setAberto(false); }} aria-label="Fechar">
          <X className="w-4 h-4" />
        </button>
      </div>
      <p className="text-[11px] text-muted-foreground leading-snug">
        O Movy lê os arquivos aqui mesmo, tira tudo o que importa e monta a ficha do projeto. Os arquivos não ficam guardados em lugar nenhum — fica só o texto da ficha.
      </p>
      {!resultado && (
        <>
          {projetos.length > 0 && (
            <div className="space-y-1">
            <label className="block text-[11px] text-muted-foreground">Guardar em</label>
            <select className="w-full h-9 rounded-md border bg-background px-2 text-sm" value={atualizarId} onChange={(e) => setAtualizarId(e.target.value)} disabled={!!etapa}>
              <option value="">Novo</option>
              {projetos.map((p) => (
                <option key={p.id} value={p.id}>
                  Adicionar a: {p.titulo}
                </option>
              ))}
            </select>
            </div>
          )}
          {!atualizarId && <Input value={projeto} onChange={(e) => setProjeto(e.target.value)} placeholder="Nome do projeto (se souber)" disabled={!!etapa} />}
          <div className="space-y-1.5">
            <Button variant="outline" className="w-full" onClick={() => entrada.current?.click()} disabled={!!etapa}>
              Escolher arquivos
            </Button>
            <input
              ref={entrada}
              type="file"
              multiple
              accept=".pdf,.docx,.xlsx,.xls,.xlsm,.ods,.csv,.txt,.md,.png,.jpg,.jpeg,.webp,application/pdf,image/*"
              className="hidden"
              onChange={(e) => {
                const novos = Array.from(e.target.files || []);
                setArquivos((a) => [...a, ...novos].slice(0, 10));
                setDocumentos((d) => { const n = new Set(d); novos.forEach((f) => pareceDocumento(f.name) && n.add(f)); return n; });
                e.target.value = "";
              }}
            />
            <p className="text-[11px] text-muted-foreground">Book (PDF), tabela de preços (Excel, PDF ou foto), matrícula, certidões, contrato da SCP, alvará, memorial (PDF, Word ou foto), mapa, fluxo… até 10 arquivos. Marque <b>Documento</b> nos que são documentos, para a IA transcrever o texto inteiro.</p>
            {arquivos.map((f, i) => (
              <div key={i} className="flex items-center gap-2 text-xs rounded-md bg-muted/60 px-2 py-1">
                <span className="flex-1 truncate">{f.name}</span>
                {!/\.(md|txt|markdown|csv|xlsx|xls|xlsm|ods)$/i.test(f.name) && (
                  <button
                    type="button"
                    disabled={!!etapa}
                    onClick={() => setDocumentos((d) => { const n = new Set(d); n.has(f) ? n.delete(f) : n.add(f); return n; })}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${documentos.has(f) ? "bg-sky-600 text-white border-sky-600" : "text-muted-foreground"}`}
                    title="Documento (matrícula, certidão, contrato…): a IA transcreve o texto inteiro"
                  >
                    Documento
                  </button>
                )}
                <span className="text-muted-foreground">{(f.size / 1024 / 1024).toFixed(1)} MB</span>
                {!etapa && (
                  <button type="button" onClick={() => { setArquivos((a) => a.filter((_, k) => k !== i)); setDocumentos((d) => { const n = new Set(d); n.delete(f); return n; }); }} aria-label={`Tirar ${f.name}`}>
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
          <label className="flex items-start gap-2 text-xs">
            <Switch checked={pesquisar} onCheckedChange={setPesquisar} disabled={!!etapa} />
            <span>Pesquisar na internet o histórico da incorporadora e o que tem perto do projeto</span>
          </label>
          <Button className="w-full gap-1.5" onClick={ler} disabled={!!etapa || !arquivos.length}>
            {etapa ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileStack className="w-4 h-4" />} {etapa ? "Lendo…" : "Ler e montar a ficha"}
          </Button>
          {etapa && (
            <p className="text-xs text-muted-foreground">
              {etapa.texto}
              {etapa.total ? ` (${etapa.feito}/${etapa.total})` : "…"} — pode levar alguns minutos em books grandes. Deixe esta tela aberta.
            </p>
          )}
        </>
      )}
      {resultado && (
        <div className="space-y-2">
          <ul className="space-y-1 text-xs">
            {resultado.lidos.map((l, i) => (
              <li key={i} className={l.ok ? "text-emerald-700 dark:text-emerald-300" : "text-red-600 dark:text-red-400"}>
                {l.ok ? "✓" : "✗"} {l.nome}: {l.detalhe}
              </li>
            ))}
          </ul>
          <Input value={resultado.titulo} onChange={(e) => setResultado({ ...resultado, titulo: e.target.value })} />
          <Textarea value={resultado.ficha} onChange={(e) => setResultado({ ...resultado, ficha: e.target.value })} rows={16} className="text-xs font-mono" />
          <p className="text-[11px] text-muted-foreground">
            Confira e corrija o que precisar antes de guardar.
            {resultado.pesquisou ? " A parte da incorporadora e da região veio da internet — confira as fontes." : ""} {resultado.ficha.length.toLocaleString("pt-BR")} caracteres.
          </p>
          <div className="flex gap-2">
            <Button onClick={guardar} disabled={salvando} className="gap-1">
              {salvando && <Loader2 className="w-4 h-4 animate-spin" />} Guardar no conhecimento
            </Button>
            <Button variant="ghost" onClick={() => setResultado(null)}>
              Voltar
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
