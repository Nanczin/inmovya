// Oferta Ativa: baixa um arquivo (planilha .csv) com quem caiu na Caixa Postal / não atendeu, para fazer disparo.
// Só lê: não cria lista e não mexe nos contatos — a oferta ativa segue o curso dela.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2, PhoneMissed } from "lucide-react";
import { confirmar } from "@/lib/confirmar";

export const CAIXA_POSTAL = "Caixa Postal/Cliente Não Atendeu";

type Extrair = (contato: any, lista?: any) => { nome: string; telefone: string; email: string | null };

const digitos = (t?: string | null) => String(t || "").replace(/\D/g, "");
// chave do telefone (últimos 9 dígitos) — a mesma usada para não repetir número no arquivo
const chaveTel = (t?: string | null) => digitos(t).replace(/^0+/, "").slice(-9);

// Quem já saiu num arquivo fica anotado no próprio mailing: listas_contatos.metadados.disparo_exportados
// = { "<últimos 9 dígitos>": "<data>" }. Assim o mesmo lead não volta num arquivo novo (de nenhum mailing).
async function lerJaExportados(): Promise<Set<string>> {
  const { data } = await supabase.from("listas_contatos").select("id, metadados");
  const s = new Set<string>();
  for (const l of data || []) for (const k of Object.keys((l as any).metadados?.disparo_exportados || {})) s.add(k);
  return s;
}

// Por mailing: só os contatos daquela lista (lista)
export function ListaCaixaPostal({ lista, listas, extrair, onCriada }: { lista: any; listas: any[]; extrair: Extrair; onCriada?: (listaId: string, nome?: string) => void }) {
  const { toast } = useToast();
  const [total, setTotal] = useState<number | null>(null); // de hoje
  const [totalGeral, setTotalGeral] = useState<number>(0); // todos os dias
  const [incluirAntigos, setIncluirAntigos] = useState(false);
  const [aberto, setAberto] = useState(false);
  const [qtd, setQtd] = useState<number>(0);
  const [nome, setNome] = useState("");
  const [gerando, setGerando] = useState(false);
  const [naoRepetir, setNaoRepetir] = useState(true);
  const [carregando, setCarregando] = useState(false);
  const [contatosCP, setContatosCP] = useState<any[]>([]); // caixa postal deste mailing (todos os dias)
  const [jaExportados, setJaExportados] = useState<Set<string>>(new Set());

  // "de hoje" = classificado como caixa postal hoje (a hora da última mudança do contato)
  const inicioHoje = () => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.toISOString();
  };
  const contar = useCallback(async () => {
    const [hoje, geral] = await Promise.all([
      supabase
        .from("contatos")
        .select("id", { count: "exact", head: true })
        .eq("lista_id", lista.id)
        .eq("dados_extras->>classificacao", CAIXA_POSTAL)
        .gte("updated_at", inicioHoje()),
      supabase.from("contatos").select("id", { count: "exact", head: true }).eq("lista_id", lista.id).eq("dados_extras->>classificacao", CAIXA_POSTAL),
    ]);
    setTotal(hoje.error ? null : hoje.count || 0);
    setTotalGeral(geral.count || 0);
  }, [lista.id]);
  // contas da janela: quantos entram de verdade (tirando quem já foi exportado, se marcado)
  const hojeISO = inicioHoje();
  const candidatos = (antigos: boolean, semRepetir: boolean) => {
    const vistos = new Set<string>();
    let n = 0;
    let repetidos = 0;
    for (const c of contatosCP) {
      if (!antigos && !(c.updated_at >= hojeISO)) continue;
      const k = chaveTel(extrair(c, lista).telefone);
      if (k.length < 8 || vistos.has(k)) continue;
      vistos.add(k);
      if (jaExportados.has(k)) {
        repetidos++;
        if (semRepetir) continue;
      }
      n++;
    }
    return { n, repetidos };
  };
  const conta = aberto && !carregando ? candidatos(incluirAntigos, naoRepetir) : null;
  const disponiveis = conta ? conta.n : incluirAntigos ? totalGeral : total || 0;

  useEffect(() => {
    contar();
    const t = window.setInterval(contar, 60000);
    return () => window.clearInterval(t);
  }, [contar, listas.length]);

  const buscarTodos = async () => {
    const todos: any[] = [];
    for (let de = 0; ; de += 1000) {
      const { data, error } = await supabase
        .from("contatos")
        .select("*")
        .eq("lista_id", lista.id)
        .eq("dados_extras->>classificacao", CAIXA_POSTAL)
        .range(de, de + 999);
      if (error) throw error;
      todos.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    return todos;
  };

  const abrir = async () => {
    setIncluirAntigos(false);
    setNaoRepetir(true);
    setNome(`${lista.nome} — Caixa Postal ${new Date().toLocaleDateString("pt-BR")}`);
    setAberto(true);
    setCarregando(true);
    try {
      const [todos, ja] = await Promise.all([buscarTodos(), lerJaExportados()]);
      setContatosCP(todos);
      setJaExportados(ja);
    } catch (e: any) {
      toast({ title: "Não consegui carregar os contatos", description: e?.message || String(e), variant: "destructive" });
    } finally {
      setCarregando(false);
    }
  };
  // quando terminar de carregar (ou mudar as opções), sugere a quantidade máxima
  useEffect(() => {
    if (aberto && !carregando) setQtd(candidatos(incluirAntigos, naoRepetir).n);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, carregando, incluirAntigos, naoRepetir, contatosCP, jaExportados]);

  // anota no mailing quem saiu neste arquivo
  const anotarExportados = async (chaves: string[]) => {
    const { data: atual } = await supabase.from("listas_contatos").select("metadados").eq("id", lista.id).maybeSingle();
    const meta = ((atual as any)?.metadados || {}) as any;
    const hoje = new Date().toISOString();
    const exp = { ...(meta.disparo_exportados || {}) };
    for (const k of chaves) exp[k] = hoje;
    const { error } = await supabase
      .from("listas_contatos")
      .update({ metadados: { ...meta, disparo_exportados: exp } } as any)
      .eq("id", lista.id);
    if (error) throw error;
  };

  const zerarHistorico = async () => {
    if (!(await confirmar(`Esquecer quem já foi exportado do mailing "${lista.nome}"? Eles poderão sair de novo num próximo arquivo.`))) return;
    const { data: atual } = await supabase.from("listas_contatos").select("metadados").eq("id", lista.id).maybeSingle();
    const meta = { ...(((atual as any)?.metadados || {}) as any) };
    delete meta.disparo_exportados;
    const { error } = await supabase.from("listas_contatos").update({ metadados: meta } as any).eq("id", lista.id);
    if (error) {
      toast({ title: "Não consegui zerar", description: error.message, variant: "destructive" });
      return;
    }
    setJaExportados(await lerJaExportados());
    toast({ title: "Histórico zerado", description: "Os contatos deste mailing podem sair de novo no arquivo." });
  };

  const gerar = async () => {
    setGerando(true);
    try {
      // só lê os contatos — não muda nada na oferta ativa
      const ja = naoRepetir ? await lerJaExportados() : new Set<string>(); // relê na hora (outro arquivo pode ter saído)
      const todos = (await buscarTodos()).filter((c) => incluirAntigos || c.updated_at >= inicioHoje());
      // menos tentativas primeiro; um contato por telefone
      todos.sort((a, b) => (a.dados_extras?.tentativas_caixa_postal || 0) - (b.dados_extras?.tentativas_caixa_postal || 0));
      const vistos = new Set<string>();
      const linhas: string[][] = [];
      const chaves: string[] = [];
      for (const c of todos) {
        const dados = extrair(c, listas.find((l) => l.id === c.lista_id));
        let tel = digitos(dados.telefone).replace(/^0+/, "");
        const k = tel.slice(-9);
        if (k.length < 8 || vistos.has(k)) continue;
        vistos.add(k);
        if (ja.has(k)) continue; // já saiu num arquivo antes
        chaves.push(k);
        if (tel.length <= 11) tel = `55${tel}`; // formato do WhatsApp (55 + DDD + número)
        const nomeC = String(dados.nome || "").trim();
        linhas.push([nomeC, nomeC.split(/\s+/)[0] || "", tel, dados.email || "", String(c.dados_extras?.tentativas_caixa_postal || 0)]);
        if (qtd > 0 && linhas.length >= qtd) break;
      }
      if (!linhas.length)
        throw new Error(naoRepetir ? "todos os contatos de caixa postal já foram exportados antes" : "nenhum contato de caixa postal com telefone válido");

      const cel = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
      const csv = [["Nome", "Primeiro nome", "Telefone", "Email", "Tentativas caixa postal"], ...linhas].map((l) => l.map(cel).join(";")).join("\r\n");
      const blob = new Blob([`\ufeff${csv}`], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const arquivo = (nome.trim() || `${lista.nome} - Caixa Postal`).replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, "_");
      link.href = url;
      link.download = `${arquivo}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      let anotou = true;
      try {
        await anotarExportados(chaves);
      } catch {
        anotou = false;
      }
      toast({
        title: "Arquivo baixado",
        description: anotou
          ? `${linhas.length} contato(s) para disparo. Eles não vão sair de novo num próximo arquivo. A oferta ativa continua igual.`
          : `${linhas.length} contato(s) para disparo. Atenção: não consegui anotar que já foram exportados.`,
        variant: anotou ? undefined : "destructive",
      });
      setAberto(false);
    } catch (e: any) {
      toast({ title: "Não consegui gerar o arquivo", description: e?.message || String(e), variant: "destructive" });
    } finally {
      setGerando(false);
    }
  };

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="w-full text-xs sm:text-sm"
        onClick={(e) => {
          e.stopPropagation();
          abrir();
        }}
        disabled={!total && !totalGeral}
        title={`Hoje: ${total ?? 0} na caixa postal neste mailing (no total: ${totalGeral})`}
      >
        <PhoneMissed className="w-3.5 h-3.5 mr-1.5 shrink-0" />
        <span className="truncate">Arquivo da caixa postal (disparo)</span>
        <span className="ml-1.5 rounded-full bg-warning/20 text-foreground px-2 text-xs font-bold tabular-nums">{total ?? "…"} hoje</span>
      </Button>
      <Dialog open={aberto} onOpenChange={(v) => !gerando && setAberto(v)}>
        <DialogContent className="sm:max-w-[440px]" onClick={(e) => e.stopPropagation()}>
          <DialogHeader>
            <DialogTitle>Arquivo da caixa postal para disparo</DialogTitle>
            <DialogDescription>
              Hoje, <b>{total}</b> contato(s) do mailing <b>{lista.nome}</b> caíram na Caixa Postal/Não atenderam. Baixe um arquivo (abre no Excel) com nome e telefone para fazer o disparo.
              A oferta ativa não muda: eles continuam na fila para você ligar de novo.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <label className="grid gap-1 text-sm font-semibold">
              Nome do arquivo
              <Input value={nome} onChange={(e) => setNome(e.target.value)} />
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={incluirAntigos}
                onChange={(e) => {
                  setIncluirAntigos(e.target.checked);
                  setQtd(e.target.checked ? totalGeral : total || 0);
                }}
              />
              Incluir também os de dias anteriores ({totalGeral} no total)
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={naoRepetir} onChange={(e) => setNaoRepetir(e.target.checked)} />
              Não repetir quem já foi exportado antes
            </label>
            {carregando ? (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Conferindo quem já foi exportado…
              </p>
            ) : conta ? (
              <p className="text-xs text-muted-foreground">
                <b className="text-foreground">{conta.n}</b> {naoRepetir ? "novo(s)" : "contato(s)"}
                {conta.repetidos > 0 && (
                  <>
                    {" "}· {conta.repetidos} já {conta.repetidos === 1 ? "foi exportado" : "foram exportados"} antes{naoRepetir ? " (ficam de fora)" : " (vão sair de novo)"}
                  </>
                )}
                {jaExportados.size > 0 && (
                  <>
                    {" "}·{" "}
                    <button type="button" className="underline hover:text-foreground" onClick={zerarHistorico}>
                      zerar histórico deste mailing
                    </button>
                  </>
                )}
              </p>
            ) : null}
            <label className="grid gap-1 text-sm font-semibold">
              Quantos contatos
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={1}
                  max={disponiveis || undefined}
                  className="w-28"
                  value={qtd || ""}
                  onChange={(e) => setQtd(Math.max(0, Math.min(disponiveis, parseInt(e.target.value) || 0)))}
                />
                <span className="text-xs font-normal text-muted-foreground">
                  de {disponiveis} disponíveis {incluirAntigos ? "(todos os dias)" : "(de hoje)"}
                </span>
              </div>
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAberto(false)} disabled={gerando}>
              Cancelar
            </Button>
            <Button onClick={gerar} disabled={gerando || carregando || !qtd}>
              {gerando ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : null}
              Baixar arquivo com {qtd || 0}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
