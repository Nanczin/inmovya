// "Treinar" o Copiloto: orientações (como ele deve agir — sempre seguidas) e conhecimento
// (projetos, condições, roteiros, objeções… — ele consulta quando a pergunta precisa).
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { BookOpen, Compass, FileUp, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { confirmar } from "@/lib/confirmar";
import { LerProjeto } from "@/components/copiloto/LerProjeto";
import { resumirArquivo } from "@/lib/conhecimentoProjeto";

const db = supabase as any;
type Item = { id: string; tipo: "orientacao" | "conhecimento"; titulo: string; conteudo: string; ativo: boolean; updated_at: string };

const EXEMPLOS = {
  orientacao: [
    ["Tom das mensagens", "Escreva curto, informal e sem emojis em excesso. Trate o cliente por você."],
    ["Foco em investidor", "Sempre que o lead for investidor, fale de rentabilidade (referência de 1% ao mês) e valorização da região."],
    ["Visita", "Sempre que o lead demonstrar interesse, proponha dois horários de visita no decorado."],
  ],
  conhecimento: [
    ["Projeto X — ficha", "Localização, metragens, plantas, preço de tabela, entrega, diferenciais…"],
    ["Objeção: está caro", "Como eu respondo quando o cliente acha caro…"],
  ],
} as const;

export function CopilotoTreino() {
  const [itens, setItens] = useState<Item[] | null>(null);
  const [tipo, setTipo] = useState<"orientacao" | "conhecimento">("orientacao");
  const [editando, setEditando] = useState<Partial<Item> | null>(null);
  const [salvando, setSalvando] = useState(false);
  const arquivo = useRef<HTMLInputElement>(null);

  const ler = async () => {
    const { data } = await db.from("copiloto_treino").select("*").order("updated_at", { ascending: false });
    setItens((data as Item[]) || []);
  };
  useEffect(() => {
    ler();
  }, []);

  const [juntarEm, setJuntarEm] = useState("");
  const salvar = async () => {
    // adicionar a um conhecimento que já existe: o texto novo entra no fim dele
    const alvo = !editando?.id && juntarEm ? (itens || []).find((i) => i.id === juntarEm) : null;
    if (alvo) {
      if (!editando?.conteudo?.trim()) return toast.error("Escreva o que vai adicionar.");
      setSalvando(true);
      const data = new Date().toLocaleDateString("pt-BR");
      const extra = `${editando.titulo?.trim() ? `### ${editando.titulo.trim()}\n` : ""}${editando.conteudo.trim()}`;
      const r = await db.from("copiloto_treino").update({ conteudo: `${alvo.conteudo.trim()}\n\n--- adicionado em ${data} ---\n${extra}`, updated_at: new Date().toISOString() }).eq("id", alvo.id);
      setSalvando(false);
      if (r.error) return toast.error("Não consegui salvar: " + r.error.message);
      toast.success(`Adicionado a “${alvo.titulo}”.`);
      setEditando(null);
      setJuntarEm("");
      ler();
      return;
    }
    if (!editando?.titulo?.trim() || !editando?.conteudo?.trim()) return toast.error("Preencha o título e o texto.");
    setSalvando(true);
    const linha = { tipo: editando.tipo || tipo, titulo: editando.titulo.trim(), conteudo: editando.conteudo.trim(), ativo: editando.ativo ?? true, updated_at: new Date().toISOString() };
    const r = editando.id ? await db.from("copiloto_treino").update(linha).eq("id", editando.id) : await db.from("copiloto_treino").insert(linha);
    setSalvando(false);
    if (r.error) return toast.error("Não consegui salvar: " + r.error.message);
    toast.success(linha.tipo === "orientacao" ? "Orientação guardada — o Copiloto já segue." : "Conhecimento guardado — o Copiloto já consulta.");
    setEditando(null);
    ler();
  };
  const apagar = async (i: Item) => {
    if (!(await confirmar(`Apagar “${i.titulo}”? O Copiloto deixa de usar isso.`))) return;
    await db.from("copiloto_treino").delete().eq("id", i.id);
    ler();
  };
  const alternar = async (i: Item, ativo: boolean) => {
    setItens((xs) => (xs || []).map((x) => (x.id === i.id ? { ...x, ativo } : x)));
    await db.from("copiloto_treino").update({ ativo }).eq("id", i.id);
  };
  const [lendoArquivo, setLendoArquivo] = useState("");
  const lerArquivo = async (fs?: FileList | null) => {
    const lista = Array.from(fs || []);
    if (!lista.length) return;
    // a IA lê o arquivo (PDF, Word, Excel, foto, .md) e traz só o essencial, resumido — o documento inteiro não é guardado
    const partes: string[] = [];
    try {
      for (const f of lista) {
        setLendoArquivo(`Lendo ${f.name}…`);
        const alvo = (itens || []).find((i) => i.id === juntarEm);
        const r = await resumirArquivo(f, alvo?.titulo || editando?.titulo || "", (e) => setLendoArquivo(`${e.texto}${e.total ? ` (${e.feito}/${e.total})` : ""}…`));
        if (r.resumo.trim()) {
          partes.push((lista.length > 1 || juntarEm ? `## ${r.titulo || f.name.replace(/\.[^.]+$/, "")}\n` : "") + r.resumo.trim());
          if (lista.length === 1 && !juntarEm && r.titulo) setEditando((e) => ({ ...(e || { tipo }), titulo: e?.titulo || r.titulo }));
        } else toast.error(`Não achei o que resumir em ${f.name}.`);
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLendoArquivo("");
    }
    if (!partes.length) return;
    setEditando((e) => ({
      ...(e || { tipo }),
      tipo: e?.tipo || tipo,
      titulo: e?.titulo || lista[0].name.replace(/\.[^.]+$/, ""),
      conteudo: [e?.conteudo?.trim(), ...partes].filter(Boolean).join("\n\n"),
    }));
    toast.success(`Resumi o essencial de ${lista.length} arquivo${lista.length > 1 ? "s" : ""}. Confira e toque em Guardar.`);
  };

  const lista = (itens || []).filter((i) => i.tipo === tipo);
  const totalOrient = (itens || []).filter((i) => i.tipo === "orientacao" && i.ativo).reduce((n, i) => n + i.titulo.length + i.conteudo.length, 0);

  return (
    <div className="p-4 space-y-4 text-sm">
      <div className="grid grid-cols-2 gap-2">
        {(
          [
            ["orientacao", "Orientações", Compass, "Como ele deve agir e escrever. Vale sempre — também para a leitura das conversas."],
            ["conhecimento", "Conhecimento", BookOpen, "O que ele precisa saber: projetos, condições, roteiros, objeções. Ele consulta quando precisa."],
          ] as const
        ).map(([k, t, Icon, d]) => (
          <button key={k} type="button" onClick={() => setTipo(k)} className={`text-left rounded-xl border p-3 transition ${tipo === k ? "border-primary ring-2 ring-primary/25 bg-primary/5" : "hover:bg-muted"}`}>
            <div className="flex items-center gap-1.5 font-semibold">
              <Icon className="w-4 h-4" /> {t}
              <span className="ml-auto text-xs text-muted-foreground">{(itens || []).filter((i) => i.tipo === k).length}</span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-1 leading-snug">{d}</p>
          </button>
        ))}
      </div>

      {tipo === "conhecimento" && !editando && <LerProjeto existentes={(itens || []).filter((i) => i.tipo === "conhecimento")} aoGuardar={ler} />}

      {editando ? (
        <div className="rounded-xl border p-3 space-y-2">
          <div className="text-xs font-semibold">{editando.id ? "Editar" : "Nova"} {(editando.tipo || tipo) === "orientacao" ? "orientação" : "informação"}</div>
          {!editando.id && (editando.tipo || tipo) === "conhecimento" && (itens || []).some((i) => i.tipo === "conhecimento") && (
            <div className="space-y-1">
              <label className="block text-[11px] text-muted-foreground">Guardar em</label>
              <select className="w-full h-9 rounded-md border bg-background px-2 text-sm" value={juntarEm} onChange={(e) => setJuntarEm(e.target.value)}>
                <option value="">Novo</option>
                {(itens || []).filter((i) => i.tipo === "conhecimento").map((i) => (
                  <option key={i.id} value={i.id}>Adicionar a: {i.titulo}</option>
                ))}
              </select>
            </div>
          )}
          <Input value={editando.titulo || ""} onChange={(e) => setEditando({ ...editando, titulo: e.target.value })} placeholder={(editando.tipo || tipo) === "orientacao" ? "Ex.: Tom das mensagens" : juntarEm ? "Assunto do que vai adicionar (opcional)" : "Ex.: Projeto Bracon Quatá — ficha"} />
          <Textarea
            value={editando.conteudo || ""}
            onChange={(e) => setEditando({ ...editando, conteudo: e.target.value })}
            rows={(editando.tipo || tipo) === "orientacao" ? 4 : 9}
            placeholder={(editando.tipo || tipo) === "orientacao" ? "Escreva como você quer que ele aja. Ex.: nunca ofereça desconto antes da visita." : "Cole aqui o conteúdo (ficha do projeto, tabela, roteiro, respostas a objeções…)."}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={salvar} disabled={salvando}>
              {salvando ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : null} Guardar
            </Button>
            <Button size="sm" variant="ghost" onClick={() => { setEditando(null); setJuntarEm(""); }}>
              Cancelar
            </Button>
            <Button size="sm" variant="outline" className="gap-1 ml-auto" onClick={() => arquivo.current?.click()} title="Resumir o essencial de arquivos: PDF, Word, Excel, foto, .md, .txt (pode escolher vários)" disabled={!!lendoArquivo}>
              {lendoArquivo ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileUp className="w-4 h-4" />} De um arquivo
            </Button>
            <input ref={arquivo} type="file" multiple accept=".txt,.md,.markdown,.csv,.pdf,.docx,.xlsx,.xls,.xlsm,.ods,.png,.jpg,.jpeg,.webp,text/plain,text/markdown,application/pdf,image/*" className="hidden" onChange={(e) => { lerArquivo(e.target.files); e.target.value = ""; }} />
          </div>
          <p className="text-[11px] text-muted-foreground">{lendoArquivo || `${(editando.conteudo || "").length.toLocaleString("pt-BR")} caracteres`}{juntarEm && !lendoArquivo ? " — vão entrar no fim do conhecimento escolhido" : ""}</p>
        </div>
      ) : (
        <Button className="w-full gap-1.5" variant="outline" onClick={() => setEditando({ tipo, ativo: true })}>
          <Plus className="w-4 h-4" /> {tipo === "orientacao" ? "Nova orientação" : "Novo conhecimento"}
        </Button>
      )}

      {tipo === "orientacao" && totalOrient > 3000 && (
        <p className="text-[11px] text-amber-700 dark:text-amber-300">As orientações ativas passam de 3.000 caracteres: o Copiloto lê só o começo. Deixe-as curtas e mande o detalhe para “Conhecimento”.</p>
      )}

      {!itens ? (
        <p className="text-muted-foreground flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Carregando…
        </p>
      ) : !lista.length ? (
        <div className="rounded-xl border border-dashed p-3 space-y-2">
          <p className="text-xs text-muted-foreground">Nada aqui ainda. Exemplos para começar (toque para usar):</p>
          {EXEMPLOS[tipo].map(([t, c]) => (
            <button key={t} type="button" onClick={() => setEditando({ tipo, titulo: t, conteudo: c, ativo: true })} className="block w-full text-left rounded-lg bg-muted/60 hover:bg-muted px-3 py-2">
              <b className="text-xs">{t}</b>
              <span className="block text-[11px] text-muted-foreground">{c}</span>
            </button>
          ))}
        </div>
      ) : (
        <ul className="space-y-2">
          {lista.map((i) => (
            <li key={i.id} className={`rounded-xl border p-3 ${i.ativo ? "" : "opacity-55"}`}>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold truncate">{i.titulo}</div>
                  <p className="text-xs text-muted-foreground line-clamp-3 whitespace-pre-line">{i.conteudo}</p>
                </div>
                <Switch checked={i.ativo} onCheckedChange={(v) => alternar(i, v)} aria-label={i.ativo ? "Desligar" : "Ligar"} />
              </div>
              <div className="flex gap-1 mt-2">
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs gap-1" onClick={() => setEditando(i)}>
                  <Pencil className="w-3.5 h-3.5" /> Editar
                </Button>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs gap-1 text-muted-foreground hover:text-red-600" onClick={() => apagar(i)}>
                  <Trash2 className="w-3.5 h-3.5" /> Apagar
                </Button>
                <span className="ml-auto self-center text-[10px] text-muted-foreground">{i.conteudo.length.toLocaleString("pt-BR")} caracteres</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
