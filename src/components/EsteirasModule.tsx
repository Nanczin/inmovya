import { EntradaAutomatica } from "@/components/esteiras/EntradaAutomatica";
import { SemRespostaEsteira } from "@/components/esteiras/SemRespostaEsteira";
import { EntradaPorEtiqueta } from "@/components/esteiras/EntradaPorEtiqueta";
import { FimDaEsteira } from "@/components/esteiras/FimDaEsteira";
import { avisarTravaMudou } from "@/components/esteiras/TravaQuadro";
import { travaAlarme, travaPode, travaRegistrar, travaResposta } from "@/lib/trava";
import { chamadosHojeNoWhatsApp, desdeDaEsteira, respondeuNoWhatsAppAberto, varrerRespostas } from "@/lib/varrerRespostas";
import { getTempoEnvio, novoLote, pausaDeLoteMin, proximoIntervaloEsteira, setTempoEnvio, TEMPO_MINIMO_MIN, variarAutomatico, type TempoEnvio } from "@/lib/variacao";
import { ehSemWhatsapp, excluirSemWhatsapp, excluiAoFim, montarEtiquetasFim } from "@/lib/esteiras";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useLeads, Lead } from "@/context/LeadsContext";
import { supabase } from "@/integrations/supabase/client";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { NEGOCIO_STAGES, getStageForStatus } from "@/lib/negociosStages";
import {
  Esteira,
  EsteiraPasso,
  EsteiraAnexo,
  ANEXO_MAX_MB,
  escolherArquivosDoComputador,
  partesDaMensagem,
  etiquetasDaEsteira,
  cortarNaEtapaFinal,
  finalizarEsteirasVencidas,
  esquecerArquivoLocal,
  liberarArquivosLocais,
  anexosPrecisandoLiberar,
  prepararAnexosParaEnvio,
  removerAnexoDoStorage,
  garantirCopiasNaNuvem,
  apagarDaExtensao,
  tamanhoLegivel,
  avancarLead,
  checarExtensao,
  extensaoAtualizada,
  getDoisHoje,
  setDoisHoje,
  enviadoHoje,
  getIntervaloMensagens,
  setIntervaloMensagens,
  colocarNaEsteira,
  enviarPeloWhatsApp,
  colarEmLotePeloScale,
  executarImportacao,
  getMeuNome,
  getSegundoPlano,
  setSegundoPlano,
  getPausaEsteira,
  setPausaEsteira,
  type ConfigPausa,
  intervaloAleatorio,
  lerDadosDoScale,
  montarMensagem,
  planejarImportacao,
  PlanoImportacao,
  setMeuNome,
  telefoneWhatsApp,
  tirarDaEsteira,
  moverParaPasso,
  esperarVezDoPrimeiroContato,
} from "@/lib/esteiras";
import { ConteudoPassoEditor } from "@/components/esteiras/ConteudoPassoEditor";
import { PrimeiroContatoPainel } from "@/components/esteiras/PrimeiroContatoPainel";
import { RelatorioPrimeiroContato } from "@/components/esteiras/RelatorioPrimeiroContato";
import { LinhasEsteiras, ParadaSelecionada, LeadNaLinha, corDaEsteira } from "@/components/esteiras/LinhasEsteiras";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { baixarBackupEsteiras, lerBackupEsteiras, restaurarBackupEsteiras, BackupEsteiras } from "@/lib/esteirasBackup";
import { isWhatsAppOcupado, setWhatsAppOcupado } from "@/lib/whatsappOcupado";
import {
  ConfigPiloto,
  lerPiloto,
  salvarPiloto,
  horarioDaVez,
  marcarHorarioFeito,
  proximoEnvio,
  leadRespondeu,
  marcarRespondeu,
  avisar,
  pedirPermissaoDeAviso,
} from "@/lib/pilotoAutomatico";
import {
  assinarExecucao,
  lerExecucao,
  setEstadoEsteira,
  setRodandoEsteira,
  setContagemEsteira,
  setEmPausaEsteira,
  setProgressoEsteira,
  pedirParadaEsteira,
  deveParar,
  limparParada,
} from "@/lib/execucaoEsteira";
import {
  Paperclip,
  X as XIcon,
  Play,
  Square,
  Send,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Save,
  Upload,
  Download,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Zap,
  X,
  ExternalLink,
  Clock,
  Workflow,
  ClipboardPaste,
  ChevronDown,
  CalendarClock,
  Settings2,
  Users,
  Bot,
  UserPlus,
} from "lucide-react";
import { ColocarNaEsteiraDialog } from "@/components/esteiras/ColocarNaEsteiraDialog";

type LeadEsteira = Lead & {
  esteira_id?: string | null;
  esteira_passo?: number | null;
  esteira_proximo?: string | null;
  esteira_ultimo_envio?: string | null;
  wa_etiqueta?: string | null; // etiquetas do funil já aplicadas no WhatsApp
};

type ItemFila = {
  lead: LeadEsteira;
  esteira: Esteira;
  passos: EsteiraPasso[];
  passo: EsteiraPasso;
  mensagem: string;
  telefone: string;
};

type EstadoItem = "pendente" | "enviando" | "enviado" | "erro" | "pulado";

const fimDeHoje = () => {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.getTime();
};

const fmtData = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "agora";

// mesma variação do spintax para o mesmo lead + passo no mesmo dia (prévia = envio)
const sementeSpin = (leadId: string, passoId: string) => `${leadId}:${passoId}:${new Date().toDateString()}`;

// Rodada em andamento (para continuar depois de recarregar a página)
const CHAVE_RODADA = "inmovya_esteira_rodada";
const hojeTexto = () => new Date().toLocaleDateString("pt-BR");
const salvarRodada = (ids: string[], auto: boolean) => {
  try {
    localStorage.setItem(CHAVE_RODADA, JSON.stringify({ ids, auto, dia: hojeTexto(), em: Date.now() }));
  } catch {
    /* ignore */
  }
};
const limparRodada = () => {
  try {
    localStorage.removeItem(CHAVE_RODADA);
  } catch {
    /* ignore */
  }
};
export const lerRodada = (): { ids: string[]; auto: boolean } | null => {
  try {
    const r = JSON.parse(localStorage.getItem(CHAVE_RODADA) || "null");
    if (!r || r.dia !== hojeTexto() || !Array.isArray(r.ids) || !r.ids.length) return null;
    return r;
  } catch {
    return null;
  }
};

export function EsteirasModule({ initialEsteiraId }: { initialEsteiraId?: string } = {}) {
  const { leads, refreshLeads } = useLeads();
  const { toast } = useToast();
  const [conferindoRespostas, setConferindoRespostas] = useState(false);
  // quantos enviar por vez no envio manual (0 = todos)
  const [qtdAgora, setQtdAgoraState] = useState<number>(() => {
    try {
      return Math.max(0, parseInt(localStorage.getItem("inmovya_esteira_qtd") || "0") || 0);
    } catch {
      return 0;
    }
  });
  const setQtdAgora = (n: number) => {
    const v = Math.max(0, Math.floor(n) || 0);
    setQtdAgoraState(v);
    try {
      localStorage.setItem("inmovya_esteira_qtd", String(v));
    } catch {
      /* ignore */
    }
  };
  const [jaRodouHoje, setJaRodouHoje] = useState(false);
  // tempo entre envios: automático (sorteado, igual ao Disparo) ou o que você definir
  const [tempoEnvio, setTempoEnvioState] = useState<TempoEnvio>(getTempoEnvio);
  const [verTempo, setVerTempo] = useState(false);
  const mudarTempo = (t: Partial<TempoEnvio>) => {
    const novo = { ...tempoEnvio, ...t };
    setTempoEnvioState(novo);
    setTempoEnvio(novo);
  };
  const [semWhatsHoje, setSemWhatsHoje] = useState<string[]>([]);
  const conferirRespostas = async () => {
    setConferindoRespostas(true);
    const r = await varrerRespostas();
    setConferindoRespostas(false);
    if (!r.ok) {
      toast({ title: "Não consegui conferir as respostas", description: r.erro, variant: "destructive" });
      return;
    }
    if (r.sairam.length) {
      toast({ title: `${r.sairam.length} lead(s) tinham respondido e saíram da esteira`, description: r.sairam.join(", ") });
      await refreshLeads();
    } else {
      toast({ title: "Ninguém respondeu", description: `Conferi ${r.conferidos} lead(s) em esteira no WhatsApp.` });
    }
  };
  // Confirmação dentro do Inmovya (em vez da janela do navegador)
  const [confirmacao, setConfirmacao] = useState<{
    titulo: string;
    descricao: string;
    acao: string;
    perigo?: boolean;
    resolver: (ok: boolean) => void;
  } | null>(null);
  const confirmar = (titulo: string, descricao: string, acao = "Confirmar", perigo = false) =>
    new Promise<boolean>((resolver) => setConfirmacao({ titulo, descricao, acao, perigo, resolver }));
  const responderConfirmacao = (ok: boolean) => {
    confirmacao?.resolver(ok);
    setConfirmacao(null);
  };

  const [esteiras, setEsteiras] = useState<Esteira[]>([]);
  const [passos, setPassos] = useState<EsteiraPasso[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [semTabelas, setSemTabelas] = useState(false);
  const [extensaoOk, setExtensaoOk] = useState<boolean | null>(null);
  const [aba, setAba] = useState("esteiras");
  const [verLista, setVerLista] = useState(false); // lista de quem recebe hoje
  const [parada, setParada] = useState<ParadaSelecionada>(null); // bolinha aberta
  const [configAberta, setConfigAberta] = useState(false); // painel de configurações da esteira

  const copiasConferidasRef = useRef(false);
  const carregar = useCallback(async () => {
    setCarregando(true);
    const [{ data: e, error: e1 }, { data: p, error: e2 }] = await Promise.all([
      supabase.from("esteiras").select("*").order("ordem").order("created_at"),
      supabase.from("esteira_passos").select("*").order("ordem"),
    ]);
    if (e1 || e2) {
      console.error("Erro ao carregar esteiras:", e1 || e2);
      setSemTabelas(true);
    } else {
      setSemTabelas(false);
      setEsteiras((e as Esteira[]) || []);
      setPassos((p as EsteiraPasso[]) || []);
      // anexos que só estão no navegador ganham uma cópia na nuvem (uma vez por abertura)
      if (!copiasConferidasRef.current) {
        copiasConferidasRef.current = true;
        garantirCopiasNaNuvem((p as EsteiraPasso[]) || [])
          .then(async (n) => {
            if (n > 0) {
              const { data: p2 } = await supabase.from("esteira_passos").select("*").order("ordem");
              if (p2) setPassos(p2 as EsteiraPasso[]);
            }
          })
          .catch(() => {});
      }
    }
    setCarregando(false);
  }, []);

  useEffect(() => {
    carregar();
    checarExtensao().then(setExtensaoOk);
    finalizarEsteirasVencidas().then((n) => n > 0 && refreshLeads());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carregar]);


  // todos os passos cadastrados (editor / salvar)
  const todosPassosDe = useCallback(
    (esteiraId: string) => passos.filter((p) => p.esteira_id === esteiraId).sort((a, b) => a.ordem - b.ordem),
    [passos]
  );
  // passos que valem para envio: param na "Etapa final" da esteira (se tiver)
  const passosDe = useCallback(
    (esteiraId: string) => cortarNaEtapaFinal(esteiras.find((e) => e.id === esteiraId), todosPassosDe(esteiraId)),
    [esteiras, todosPassosDe]
  );

  const leadsEmEsteira = useMemo(
    () => ((leads || []) as LeadEsteira[]).filter((l) => l.esteira_id && esteiras.some((e) => e.id === l.esteira_id)),
    [leads, esteiras]
  );

  // ---------------- HOJE ----------------
  const fila = useMemo<ItemFila[]>(() => {
    const limite = fimDeHoje();
    const itens: ItemFila[] = [];
    leadsEmEsteira.forEach((lead) => {
      const prox = lead.esteira_proximo ? new Date(lead.esteira_proximo).getTime() : 0;
      if (prox > limite) return;
      const esteira = esteiras.find((e) => e.id === lead.esteira_id)!;
      const ps = passosDe(esteira.id);
      if (!ps.length) return;
      if ((lead.esteira_passo || 0) >= ps.length) return; // já recebeu tudo: aguardando resposta
      const passo = ps[Math.min(Math.max(lead.esteira_passo || 0, 0), ps.length - 1)];
      itens.push({
        lead,
        esteira,
        passos: ps,
        passo,
        mensagem: montarMensagem(passo.mensagem, lead.nome, lead.observacoes, sementeSpin(lead.id, passo.id)),
        telefone: telefoneWhatsApp(lead.telefone),
      });
    });
    return itens.sort((a, b) => a.esteira.ordem - b.esteira.ordem || (a.passo.ordem - b.passo.ordem));
  }, [leadsEmEsteira, esteiras, passosDe]);

  const agendados = useMemo(() => {
    const limite = fimDeHoje();
    return leadsEmEsteira
      .filter((l) => l.esteira_proximo && new Date(l.esteira_proximo).getTime() > limite)
      .map((lead) => {
        const esteira = esteiras.find((e) => e.id === lead.esteira_id)!;
        const ps = passosDe(esteira.id);
        const passo = ps.length ? ps[Math.min(Math.max(lead.esteira_passo || 0, 0), ps.length - 1)] : null;
        return { lead, esteira, passo, total: ps.length, quando: new Date(lead.esteira_proximo as string) };
      })
      .sort((a, b) => a.quando.getTime() - b.quando.getTime());
  }, [leadsEmEsteira, esteiras, passosDe]);
  const proximosDias = agendados.length;
  const [verAgendados, setVerAgendados] = useState(false);

  // Forçar hoje: quem está agendado para outro dia (na esteira escolhida, ou em todas) vai para a fila de hoje
  const [forcando, setForcando] = useState(false);
  const forcarHoje = async (sel: string[]) => {
    const alvo = agendados.filter((a) => !sel.length || sel.includes(a.esteira.id));
    if (!alvo.length) return;
    setForcando(true);
    const ids = alvo.map((a) => a.lead.id);
    let erro = "";
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await supabase.from("leads").update({ esteira_proximo: new Date().toISOString() }).in("id", ids.slice(i, i + 200));
      if (error) erro = error.message;
    }
    await refreshLeads();
    setForcando(false);
    if (erro) toast({ title: "Não consegui trazer todos para hoje", description: erro, variant: "destructive" });
    else
      toast({
        title: `${ids.length} lead(s) trazidos para hoje`,
        description: "Quem já recebeu mensagem hoje continua fora para não repetir (dá para liberar um a um na lista).",
      });
  };

  const [desmarcados, setDesmarcados] = useState<Set<string>>(new Set());
  // a rodada vive fora da tela (lib/execucaoEsteira): trocar de aba não perde o andamento nem o botão Parar
  const execucao = useSyncExternalStore(assinarExecucao, lerExecucao);
  const { estado, rodando, contagem, emPausa } = execucao;
  const setEstado = setEstadoEsteira;
  const setRodando = setRodandoEsteira;
  const setContagem = setContagemEsteira;
  const setEmPausa = setEmPausaEsteira;
  const pararRef = useMemo(
    () => ({
      get current() {
        return deveParar();
      },
      set current(v: boolean) {
        v ? pedirParadaEsteira() : limparParada();
      },
    }),
    []
  );
  // {{meu_nome}} vem do login (sem precisar digitar)
  useEffect(() => {
    if (getMeuNome()) return;
    supabase.auth.getUser().then(({ data }) => {
      const m = (data.user?.user_metadata || {}) as Record<string, string>;
      const nome = (m.full_name || m.name || m.nome || "").trim().split(/\s+/)[0] || "";
      if (nome) setMeuNome(nome);
    });
  }, []);
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  // Leads que fazem 2 esteiras hoje: só vão para o próximo dia depois da 2ª
  const [doisHoje, setDoisHojeState] = useState<Set<string>>(getDoisHoje());
  const alternarDois = (id: string) =>
    setDoisHojeState((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      setDoisHoje(n);
      return n;
    });
  const [gap, setGap] = useState(getIntervaloMensagens());
  const mudarGap = (campo: "min" | "max", v: number) => {
    const n = { ...gap, [campo]: Math.max(0, v || 0) };
    if (n.max < n.min) {
      if (campo === "min") n.max = n.min;
      else n.min = n.max;
    }
    setGap(n);
    setIntervaloMensagens(n.min, n.max);
  };

  // Bloco do dia: rodar uma esteira por vez (ex.: 70% de manhã, 50% à tarde)
  // pode escolher VÁRIAS esteiras (um grupo): [] = todas
  const [esteirasSel, setEsteirasSel] = useState<string[]>([]);
  // "todas" | id de uma esteira | "grupo" (2 ou mais escolhidas)
  const filtroEsteira = esteirasSel.length === 0 ? "todas" : esteirasSel.length === 1 ? esteirasSel[0] : "grupo";
  const naSelecao = (esteiraId: string) => esteirasSel.length === 0 || esteirasSel.includes(esteiraId);
  const nomesSel = esteirasSel.map((id) => esteiras.find((e) => e.id === id)?.nome).filter(Boolean).join(", ");
  // Momento (passo) dentro da esteira escolhida: "todos" ou o id do passo (ex.: D1 Manhã)
  const [filtroPasso, setFiltroPasso] = useState<string>("todos");
  const setFiltroEsteira = (v: string) => {
    setEsteirasSel(v === "todas" ? [] : [v]);
    setFiltroPasso("todos");
  };
  // clicar numa esteira marca/desmarca ela no grupo
  const alternarEsteira = (id: string) => {
    setEsteirasSel((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
    setFiltroPasso("todos");
  };
  const setFiltroEsteiraRef = useRef(setFiltroEsteira);
  setFiltroEsteiraRef.current = setFiltroEsteira;
  // 2ª rodada: leads que já receberam hoje e cujo próximo passo ficou para outro dia
  const inicioDeHoje = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const segundaRodada = agendados.filter(
    (a) =>
      a.lead.esteira_ultimo_envio &&
      new Date(a.lead.esteira_ultimo_envio).getTime() >= inicioDeHoje() &&
      naSelecao(a.esteira.id)
  );
  const contagemPorEsteira = useMemo(() => {
    const c: Record<string, number> = {};
    fila.forEach((i) => {
      if (estado[i.lead.id]?.s === "enviado") return;
      c[i.esteira.id] = (c[i.esteira.id] || 0) + 1;
    });
    return c;
  }, [fila, estado]);
  const filaDaEsteira = filtroEsteira === "todas" ? fila : fila.filter((i) => naSelecao(i.esteira.id));
  // momentos (passos) da esteira escolhida que têm envio hoje, na ordem da esteira
  // posição do passo dentro da esteira (0 = D1, 1 = D2…)
  const posicaoDoPasso = (esteiraId: string, passoId: string) => passosDe(esteiraId).findIndex((p) => p.id === passoId);
  // dias (passos) para escolher: da esteira escolhida (todos os passos, mesmo sem envio hoje)
  // ou, em "Todas as esteiras", por posição (1º dia, 2º dia…)
  const momentosDaEsteira = useMemo(() => {
    const pendente = (i: ItemFila) => estado[i.lead.id]?.s !== "enviado";
    if (filtroEsteira === "todas" || filtroEsteira === "grupo") {
      const max = Math.max(0, ...esteiras.filter((e) => naSelecao(e.id)).map((e) => passosDe(e.id).length));
      return Array.from({ length: max }, (_, k) => ({
        id: `idx:${k}`,
        nome: `D${k + 1}`,
        n: filaDaEsteira.filter((i) => pendente(i) && posicaoDoPasso(i.esteira.id, i.passo.id) === k).length,
      }));
    }
    return passosDe(filtroEsteira).map((p, k) => ({
      id: p.id,
      nome: p.titulo || `D${k + 1}`,
      n: filaDaEsteira.filter((i) => pendente(i) && i.passo.id === p.id).length,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fila, filaDaEsteira, filtroEsteira, estado, esteiras, passosDe]);
  // Vindo do Negócios ("Executar esteira" de uma coluna): mostra só os leads daquela coluna
  const [filtroColuna, setFiltroColuna] = useState<string | null>(() => {
    try {
      // não apaga aqui: se a tela montar de novo (ex.: o login renovou), o filtro continua.
      // Sai ao clicar em "Ver todas as colunas" ou ao trocar de aba pelo menu.
      return sessionStorage.getItem("inmovya_esteira_coluna") || null;
    } catch {
      return null;
    }
  });
  const colunaAlvo = filtroColuna ? getStageForStatus(filtroColuna) : null;
  const filaPorPasso =
    filtroPasso === "todos"
      ? filaDaEsteira
      : filtroPasso.startsWith("idx:")
        ? filaDaEsteira.filter((i) => posicaoDoPasso(i.esteira.id, i.passo.id) === Number(filtroPasso.slice(4)))
        : filaDaEsteira.filter((i) => i.passo.id === filtroPasso);
  const filaVisivel = colunaAlvo ? filaPorPasso.filter((i) => getStageForStatus(i.lead.status)?.id === colunaAlvo.id) : filaPorPasso;
  // "Só colar" do Scale agora também entra no envio: a mensagem pode ser personalizada aqui antes de rodar
  const filaAuto = filaVisivel;
  const filaManual: ItemFila[] = [];
  const [editados, setEditados] = useState<Record<string, string>>({});
  const textoDo = (item: ItemFila) => editados[item.lead.id] ?? montarMensagem(item.passo.mensagem, item.lead.nome, item.lead.observacoes, sementeSpin(item.lead.id, item.passo.id));
  // Anti-repetição: quem já recebeu mensagem hoje (esteira ou 1º contato) ou tem o mesmo número de outro lead da fila
  // não entra no envio — evita mandar 2 vezes no mesmo dia e bloqueio do WhatsApp. Dá para liberar um a um.
  const [liberados, setLiberados] = useState<Set<string>>(new Set());
  const bloqueios = useMemo(() => {
    const m: Record<string, string> = {};
    const numeros = new Map<string, string>();
    filaAuto.forEach((i) => {
      const l: any = i.lead;
      if (i.telefone) {
        const dono = numeros.get(i.telefone);
        if (dono) m[l.id] = `mesmo número de ${dono} (vai só uma mensagem)`;
        else numeros.set(i.telefone, l.nome || "outro lead");
      }
      if (m[l.id]) return;
      if (enviadoHoje(l.esteira_ultimo_envio) && !doisHoje.has(l.id)) m[l.id] = "já recebeu mensagem da esteira hoje";
      else if (l.primeiro_contato_status === "enviado" && enviadoHoje(l.primeiro_contato_em)) m[l.id] = "recebeu o 1º contato hoje";
    });
    liberados.forEach((id) => delete m[id]);
    return m;
  }, [filaAuto, doisHoje, liberados]);
  const selecionados = filaAuto.filter((i) => !desmarcados.has(i.lead.id) && i.telefone && estado[i.lead.id]?.s !== "enviado" && !bloqueios[i.lead.id]);

  // Executar de novo no mesmo dia: libera quem já recebeu hoje e traz para hoje quem já fez a esteira hoje
  // (eles recebem o PRÓXIMO passo). Só com aviso, porque 2 mensagens no mesmo dia aumentam o risco de bloqueio.
  const repetiveisHoje = useMemo(() => {
    const naFila = Object.entries(bloqueios).filter(([, motivo]) => !motivo.startsWith("mesmo número")).map(([id]) => id);
    const agendadosHoje = agendados
      .filter((a: any) => naSelecao(a.esteira.id) && enviadoHoje(a.lead.esteira_ultimo_envio))
      .map((a: any) => a.lead.id as string);
    return { naFila, agendadosHoje, total: new Set([...naFila, ...agendadosHoje]).size };
  }, [bloqueios, agendados, esteirasSel]);
  const [repetindo, setRepetindo] = useState(false);
  const executarDeNovoHoje = async () => {
    const { naFila, agendadosHoje, total } = repetiveisHoje;
    if (!total) return;
    const ok = await confirmar(
      "Executar a esteira de novo hoje?",
      `⚠️ ${total} lead(s) já receberam mensagem hoje e vão receber OUTRA hoje (o próximo passo da esteira). ` +
        "Mais de uma mensagem no mesmo dia para o mesmo lead aumenta o risco de denúncia e de bloqueio do WhatsApp. Use com moderação.",
      "Executar de novo",
      true
    );
    if (!ok) return;
    setRepetindo(true);
    let erro = "";
    for (let i = 0; i < agendadosHoje.length; i += 200) {
      const { error } = await supabase.from("leads").update({ esteira_proximo: new Date().toISOString() }).in("id", agendadosHoje.slice(i, i + 200));
      if (error) erro = error.message;
    }
    setLiberados((x) => {
      const n = new Set(x);
      naFila.forEach((id) => n.add(id));
      agendadosHoje.forEach((id) => n.add(id));
      return n;
    });
    if (agendadosHoje.length) await refreshLeads();
    setRepetindo(false);
    if (erro) toast({ title: "Não consegui trazer todos para hoje", description: erro, variant: "destructive" });
    else toast({ title: `${total} lead(s) liberados para hoje`, description: "Confira a lista e aperte Enviar." });
  };

  // Regra: lead no 1º passo (P1/D1) que já recebeu contato hoje (1º contato, esteira ou mensagem sua no WhatsApp)
  // pula o D1: vai para o próximo passo da esteira (D2), marcado para amanhã. Assim não recebe 2 vezes no mesmo dia
  // e o contato de hoje conta como o D1.
  const empurrandoRef = useRef(false);
  const amanha = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(0, 0, 0, 0);
    return d.toISOString();
  };
  const empurrarP1ParaAmanha = async (ids: string[]) => {
    if (!ids.length) return;
    for (let i = 0; i < ids.length; i += 200) {
      await supabase
        .from("leads")
        .update({ esteira_passo: 1, esteira_proximo: amanha() })
        .in("id", ids.slice(i, i + 200))
        .eq("esteira_passo", 0);
    }
  };
  const ultimaConferenciaWhats = useRef(0);
  useEffect(() => {
    if (empurrandoRef.current || rodando) return;
    // todos os leads no 1º passo (não só os de hoje), menos quem você liberou à mão
    const p1 = (leadsEmEsteira as any[]).filter((l) => (Number(l.esteira_passo) || 0) === 0 && !liberados.has(l.id) && !doisHoje.has(l.id));
    if (!p1.length) return;
    // a esteira precisa ter um 2º passo para pular
    const temD2 = (l: any) => passosDe(l.esteira_id).length > 1;
    empurrandoRef.current = true;
    (async () => {
      const ids = new Set<string>(
        p1
          .filter((l) => temD2(l) && (enviadoHoje(l.esteira_ultimo_envio) || (l.primeiro_contato_status === "enviado" && enviadoHoje(l.primeiro_contato_em))))
          .map((l) => l.id)
      );
      // mensagem sua hoje no WhatsApp (à mão, por outro sistema…): confere no máx. 1x por minuto
      if (Date.now() - ultimaConferenciaWhats.current > 60000) {
        ultimaConferenciaWhats.current = Date.now();
        const resto = p1.filter((l) => temD2(l) && !ids.has(l.id));
        const chamados = await chamadosHojeNoWhatsApp(resto.map((l) => l.telefone || ""));
        resto.forEach((l) => {
          if (l.telefone && chamados.has(String(l.telefone).replace(/\D/g, "").slice(-8))) ids.add(l.id);
        });
      }
      if (!ids.size) return;
      await empurrarP1ParaAmanha(Array.from(ids));
      toast({ title: `${ids.size} lead(s) pularam o D1`, description: "Já tinham recebido contato hoje: vão para o D2, amanhã." });
      await refreshLeads();
    })().finally(() => {
      empurrandoRef.current = false;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadsEmEsteira.length, rodando, passosDe]);

  /** Confere no banco, na hora de enviar, se o lead já recebeu hoje (outra aba, outro computador, 1º contato). */
  const jaRecebeuHojeNoBanco = async (item: ItemFila, enviadosAgora: Set<string>) => {
    if (liberados.has(item.lead.id)) return null;
    if (item.telefone && enviadosAgora.has(item.telefone)) return "mesmo número já recebeu agora";
    const { data } = await supabase
      .from("leads")
      .select("esteira_ultimo_envio, primeiro_contato_status, primeiro_contato_em")
      .eq("id", item.lead.id)
      .maybeSingle();
    const l: any = data || {};
    if (enviadoHoje(l.esteira_ultimo_envio) && !doisHoje.has(item.lead.id)) return "já recebeu mensagem da esteira hoje";
    if (l.primeiro_contato_status === "enviado" && enviadoHoje(l.primeiro_contato_em)) return "recebeu o 1º contato hoje";
    return null;
  };

  // Em segundo plano o Chrome atrasa os timers da aba escondida: a espera usa o relógio, não a contagem de ticks
  const [segundoPlano, setSegundoPlanoState] = useState<boolean>(getSegundoPlano());
  const [pausaVersao, setPausaVersao] = useState(0); // re-renderiza o editor ao mudar a pausa de uma esteira

  const esperar = (segundos: number) =>
    new Promise<void>((resolve) => {
      const fim = Date.now() + segundos * 1000;
      let restante = segundos;
      setContagem(restante);
      const t = setInterval(() => {
        restante = Math.max(0, Math.ceil((fim - Date.now()) / 1000));
        setContagem(restante);
        if (restante <= 0 || pararRef.current) {
          clearInterval(t);
          setContagem(0);
          resolve();
        }
      }, 1000);
    });

  // ---------------- PILOTO AUTOMÁTICO ----------------
  const [piloto, setPilotoState] = useState<ConfigPiloto>(lerPiloto);
  const mudarPiloto = (c: Partial<ConfigPiloto>) => {
    setPilotoState((atual) => {
      const n = { ...atual, ...c };
      salvarPiloto(n);
      return n;
    });
  };
  const [respondidosHoje, setRespondidosHoje] = useState<string[]>([]);
  const [verPiloto, setVerPiloto] = useState(false);
  const [novoHorario, setNovoHorario] = useState("");

  const rodar = async (opts: { auto?: boolean; ids?: string[]; porCartao?: boolean; esteiras?: string[]; forcarHoje?: boolean } = {}) => {
    // retomada depois de recarregar: só quem faltava; envio manual com quantidade: só os X primeiros
    // pedido do cartão do WhatsApp: o lead vem da fila completa (os filtros da tela não valem)
    let selecionadosAgora = opts.porCartao && opts.ids
      ? fila.filter((i) => opts.ids!.includes(i.lead.id) && i.telefone)
      : opts.ids
      ? filaAuto.filter((i) => opts.ids!.includes(i.lead.id) && i.telefone && !bloqueios[i.lead.id])
      : !opts.auto && qtdAgora > 0
        ? selecionados.slice(0, qtdAgora)
        : opts.esteiras && opts.esteiras.length
          ? selecionados.filter((i) => opts.esteiras!.includes(i.esteira.id))
          : [...selecionados];
    // libera a leitura dos arquivos do computador (o Chrome pede logo após o clique)
    const comAnexo = selecionadosAgora.flatMap((i) => i.passo.anexos || []);
    const unicos = Array.from(new Map(comAnexo.map((a) => [a.local_id || a.path || a.name, a])).values());
    if (unicos.length) {
      const faltando = opts.porCartao ? await anexosPrecisandoLiberar(unicos) : await liberarArquivosLocais(unicos);
      if (faltando.length && opts.porCartao) {
        // pedido do cartão: mostra o botão "Liberar anexo e enviar" (um clique aqui libera para sempre)
        const it = selecionadosAgora[0];
        if (it) {
          setPedidoLiberar({ id: it.lead.id, nome: it.lead.nome, passo: (Number((it.lead as any).esteira_passo) || 0) + 1, anexos: it.passo.anexos || [], nomes: faltando });
          statusCartao(it.lead.id, "aguardando", `o anexo ${faltando.join(", ")} está no seu computador: na aba do Inmovya, clique em "Liberar anexo e enviar" (só precisa uma vez)`);
        }
        return;
      }
      if (faltando.length) {
        if (!opts.auto && !opts.ids) {
          toast({
            title: "Arquivo não encontrado neste computador",
            description: `${faltando.join(", ")}. Anexe de novo na aba Esteiras ou desmarque esses leads.`,
            variant: "destructive",
          });
          return;
        }
        // automático: segue com quem não depende desses arquivos e avisa
        const falta = new Set(faltando);
        selecionadosAgora = selecionadosAgora.filter((i) => !(i.passo.anexos || []).some((a) => falta.has(a.name)));
        toast({
          title: "Piloto automático: alguns anexos precisam de liberação",
          description: `${faltando.join(", ")} — clique em Enviar uma vez para liberar. Os leads com esses arquivos ficaram para depois.`,
          variant: "destructive",
        });
        avisar("Inmovya: anexo precisa de liberação", `${faltando.join(", ")}. Abra o Inmovya e clique em Enviar.`);
      }
    }
    const ok = await checarExtensao();
    setExtensaoOk(ok);
    if (!ok) {
      toast({
        title: "Inmovya Scale não encontrado",
        description: "Abra este Inmovya no Chrome onde a extensão está instalada e ativa.",
        variant: "destructive",
      });
      return;
    }
    if (!extensaoAtualizada("1.2.6")) {
      toast({
        title: "Atualize o Inmovya Scale",
        description: "Abra chrome://extensions e clique em Recarregar no Inmovya Scale (versão 1.2.6 — etiquetas do WhatsApp e anexos de fotos/vídeos). Depois recarregue esta página e o WhatsApp Web.",
        variant: "destructive",
      });
      return;
    }
    const lista = selecionadosAgora;
    if (!lista.length) return;
    pararRef.current = false;
    setRodando(true);
    // se o disparo da Oferta Ativa estiver enviando, espera terminar
    while (isWhatsAppOcupado()) await new Promise((r) => setTimeout(r, 1000));
    setWhatsAppOcupado(true); // o disparo da Oferta Ativa espera a esteira
    let enviados = 0;
    const porEsteira: Record<string, number> = {};
    const prontosParaSegunda: string[] = [];
    const enviadosAgora = new Set<string>();
    // tempo automático (igual ao Disparo): lote e pausa sorteados quando a esteira não tem pausa própria
    let loteAlvo = novoLote();
    let noLote = 0;
    // Trava de engajamento: esteira pausada (poucas respostas) é pulada; 🟡 = intervalo dobrado
    const travadas = new Map<string, string>();
    let fatorTrava = 1;
    let paradaPelaTrava = "";
    for (let i = 0; i < lista.length; i++) {
      if (pararRef.current) break;
      const item = lista[i];
      fatorTrava = 1;
      if (travadas.has(item.esteira.id)) {
        // fica para amanhã no mesmo passo (nada muda no lead)
        setEstado((s) => ({ ...s, [item.lead.id]: { s: "pulado", erro: `trava: ${travadas.get(item.esteira.id)}` } }));
        continue;
      }
      // guarda quem falta: se a página recarregar, o envio continua daqui
      salvarRodada(lista.slice(i).map((x) => x.lead.id), !!opts.auto);
      setProgressoEsteira(i, lista.length, item.lead.nome);
      const motivo = opts.forcarHoje ? null : await jaRecebeuHojeNoBanco(item, enviadosAgora).catch(() => null);
      if (motivo) {
        // no 1º passo e já recebeu contato hoje: vai para amanhã (mesmo passo)
        if ((Number((item.lead as any).esteira_passo) || 0) === 0 && !/mesmo número/.test(motivo)) {
          await empurrarP1ParaAmanha([item.lead.id]).catch(() => {});
          setEstado((s) => ({ ...s, [item.lead.id]: { s: "pulado", erro: `${motivo}: pulou o D1, vai para o D2 amanhã` } }));
        } else setEstado((s) => ({ ...s, [item.lead.id]: { s: "erro", erro: `não enviado: ${motivo}` } }));
        continue; // sem esperar o intervalo: nada foi enviado
      }
      // 1º contato de lead novo tem prioridade: espera ele passar
      const esperou = await esperarVezDoPrimeiroContato(
        () => setEstado((s) => ({ ...s, [item.lead.id]: { s: "enviando", erro: "aguardando o 1º contato de um lead novo" } })),
        () => pararRef.current
      );
      if (pararRef.current) break;
      if (esperou) setEstado((s) => ({ ...s, [item.lead.id]: { s: "pendente" } }));
      // respondeu? sai da esteira e vai para Respondeu (não recebe follow-up)
      if (piloto.checarResposta && item.telefone) {
        setEstado((s) => ({ ...s, [item.lead.id]: { s: "enviando" } }));
        // 1º pelo WhatsApp Web já aberto (sem abrir janela); se não der para saber, lê a conversa como antes
        const desde = desdeDaEsteira(item.lead as any);
        const noAberto = await respondeuNoWhatsAppAberto(item.telefone, desde);
        // voltou para a esteira e ainda não recebeu nada dela: a última mensagem dele é de antes, não tira de novo
        const voltou = !!(item.lead as any).esteira_entrada && new Date((item.lead as any).esteira_entrada).getTime() >= new Date((item.lead as any).esteira_ultimo_envio || 0).getTime();
        const respondeu = noAberto ?? (voltou ? false : await leadRespondeu(item.telefone));
        if (respondeu) {
          travaResposta([{ telefone: item.telefone, t: Date.now() }]);
          try {
            await marcarRespondeu(item.lead.id);
            setEstado((s) => ({ ...s, [item.lead.id]: { s: "pulado", erro: "respondeu: foi para Respondeu" } }));
            setRespondidosHoje((r) => (r.includes(item.lead.nome) ? r : [...r, item.lead.nome]));
            avisar("Lead respondeu", `${item.lead.nome} respondeu no WhatsApp e saiu da esteira ${item.esteira.nome}.`);
          } catch (err: any) {
            setEstado((s) => ({ ...s, [item.lead.id]: { s: "erro", erro: `respondeu, mas não consegui mover: ${err?.message || "erro"}` } }));
          }
          continue;
        }
      }
      // Trava de engajamento: pode enviar? (alarme, limite do dia, termômetro desta esteira)
      const tv = await travaPode(item.esteira.id, item.esteira.nome);
      if (tv && !tv.pode) {
        const motivo = tv.motivo || "pausado pela trava de engajamento";
        setEstado((s) => ({ ...s, [item.lead.id]: { s: "pulado", erro: `trava: ${motivo}` } }));
        avisarTravaMudou();
        if (tv.tipo === "origem") {
          travadas.set(item.esteira.id, motivo);
          toast({ title: `Esteira ${item.esteira.nome} pausada`, description: motivo, variant: "destructive" });
          avisar(`Inmovya: esteira ${item.esteira.nome} pausada`, motivo);
          continue; // as outras esteiras seguem
        }
        paradaPelaTrava = motivo; // alarme ou limite do dia: para tudo
        break;
      }
      fatorTrava = tv?.fator && tv.fator > 1 ? tv.fator : 1;
      setEstado((s) => ({ ...s, [item.lead.id]: { s: "enviando" } }));
      try {
        // monta de novo na hora (saudação pode mudar ao longo do dia) e varia sinônimos/pontuação
        // (texto que você editou à mão vai exatamente como escreveu)
        const texto = editados[item.lead.id] != null ? textoDo(item) : variarAutomatico(textoDo(item));
        const anexos = await prepararAnexosParaEnvio(item.passo.anexos, item.lead.nome, partesDaMensagem(texto).length, item.lead.observacoes);
        const cfgEsteira = getPausaEsteira(item.esteira.id);
        await enviarPeloWhatsApp(item.telefone, texto, anexos, segundoPlano && extensaoAtualizada("1.3.0"), { min: cfgEsteira.gapMin, max: cfgEsteira.gapMax });
        // 2 esteiras hoje: se é o 1º envio do dia, o próximo passo fica para hoje; no 2º, vai para o próximo dia
        const proximoHoje = doisHoje.has(item.lead.id) && !enviadoHoje(item.lead.esteira_ultimo_envio);
        if (item.telefone) enviadosAgora.add(item.telefone);
        if (item.telefone) travaRegistrar(item.esteira.id, item.esteira.nome, item.telefone).then(avisarTravaMudou);
        await avancarLead(item.lead, item.esteira, item.passos, item.passo, texto, { proximoHoje });
        if (proximoHoje) prontosParaSegunda.push(item.lead.id);
        enviados++;
        setEstado((s) => ({ ...s, [item.lead.id]: { s: "enviado" } }));
        setEditados((m) => { const n = { ...m }; delete n[item.lead.id]; return n; });
      } catch (err: any) {
        console.error("Falha no envio da esteira:", err);
        if (ehSemWhatsapp(err)) {
          // número não existe no WhatsApp: sai do CRM (e da esteira) na hora
          const como = await excluirSemWhatsapp(item.lead).catch(() => null);
          setEstado((s) => ({
            ...s,
            [item.lead.id]: { s: "pulado", erro: como === "excluido" ? "número sem WhatsApp: excluído do CRM" : "número sem WhatsApp: saiu da esteira (Deny List)" },
          }));
          setSemWhatsHoje((r) => (r.includes(item.lead.nome) ? r : [...r, item.lead.nome]));
          avisar("Número sem WhatsApp", `${item.lead.nome} (${item.lead.telefone || "sem número"}) não tem WhatsApp e foi excluído do Inmovya.`);
          continue; // nada foi enviado: sem intervalo
        }
        setEstado((s) => ({ ...s, [item.lead.id]: { s: "erro", erro: err?.message || "Falha" } }));
        // erro de envio = alarme da trava (pausa tudo até você clicar em Retomar)
        await travaAlarme(String(err?.message || "falha no envio"), false);
        avisarTravaMudou();
      }
      if (i < lista.length - 1 && !pararRef.current) {
        // pausa depois de X envios desta esteira; senão, o intervalo normal entre leads
        porEsteira[item.esteira.id] = (porEsteira[item.esteira.id] || 0) + 1;
        const pe = getPausaEsteira(item.esteira.id);
        let pausaMin = 0;
        if (pe.cada > 0 && porEsteira[item.esteira.id] % pe.cada === 0) pausaMin = Math.max(pausaMin, pe.minutos);
        // sem pausa própria configurada: pausa automática a cada 12–22 envios (10–25 min)
        noLote++;
        if (!pausaMin && pe.cada <= 0 && tempoEnvio.modo === "auto" && noLote >= loteAlvo) pausaMin = pausaDeLoteMin();
        if (pausaMin > 0) {
          noLote = 0;
          loteAlvo = novoLote();
          setEmPausa(true);
          toast({ title: "Pausa de segurança", description: `${enviados} envio(s) feitos. Retomando em ${pausaMin} min.` });
          await esperar(Math.round(pausaMin * 60));
          setEmPausa(false);
        } else {
          // 🟡 poucas respostas nesta esteira: o intervalo dobra (o mínimo de 2 min continua valendo)
          if (fatorTrava > 1) setEstado((s) => ({ ...s, [item.lead.id]: { ...(s[item.lead.id] || { s: "enviado" }), erro: "🟡 poucas respostas: próximo intervalo dobrado" } }));
          await esperar(proximoIntervaloEsteira(tempoEnvio) * fatorTrava);
        }
      }
    }
    if (paradaPelaTrava) {
      toast({ title: "Envios pausados pela trava de engajamento", description: paradaPelaTrava, variant: "destructive" });
      avisar("Inmovya: envios pausados", paradaPelaTrava);
    }
    limparRodada(); // terminou ou você clicou em Parar: não retoma
    setRodando(false);
    setWhatsAppOcupado(false);
    pararRef.current = false;
    await refreshLeads();
    // quem faz 2 esteiras hoje volta para a fila com o próximo passo, pronto para a 2ª rodada
    if (prontosParaSegunda.length) {
      setEstado((s) => {
        const n = { ...s };
        prontosParaSegunda.forEach((id) => delete n[id]);
        return n;
      });
    }
    toast({ title: opts.auto ? "Piloto automático" : "Esteira de hoje", description: `${enviados} mensagem(ns) enviada(s).` });
    if (opts.auto) avisar("Inmovya: esteiras enviadas", `${enviados} mensagem(ns) enviada(s) pelo piloto automático.`);
  };


  // Só colar: o Inmovya Scale abre a conversa do lead na aba do WhatsApp (pelo nome; senão pelo número),
  // ENVIA as mídias do passo e deixa o texto escrito, sem enviar. Você confere e aperta Enter.
  // O lead avança na esteira como enviado. Sem o Scale 1.5.4: abre pelo link, só com o texto.
  const [colando, setColando] = useState(false);
  const colarLista = async (lista: ItemFila[]) => {
    lista = lista.filter((i) => i.telefone);
    if (!lista.length) return;
    // libera a leitura dos arquivos do computador (o Chrome pede logo após o clique)
    const comAnexo = lista.flatMap((i) => i.passo.anexos || []);
    const unicos = Array.from(new Map(comAnexo.map((a) => [a.local_id || a.path || a.name, a])).values());
    if (unicos.length) {
      const faltando = await liberarArquivosLocais(unicos);
      if (faltando.length) {
        toast({ title: "Arquivo não encontrado neste computador", description: `${faltando.join(", ")}. Anexe de novo na esteira ou desmarque esses leads.`, variant: "destructive" });
        return;
      }
    }
    const ok = await checarExtensao();
    setExtensaoOk(ok);
    if (!ok || !extensaoAtualizada("1.5.4")) {
      toast({
        title: ok ? "Atualize o Inmovya Scale" : "Inmovya Scale não encontrado",
        description: ok
          ? "Para colar com as mídias, atualize para a versão 1.5.4 (chrome://extensions → Recarregar) e recarregue esta página e o WhatsApp."
          : "Abra este Inmovya no Chrome onde a extensão está ativa.",
        variant: "destructive",
      });
      return;
    }
    setColando(true);
    setEstado((s) => { const n = { ...s }; lista.forEach((i) => (n[i.lead.id] = { s: "enviando" })); return n; });
    let colados = 0;
    const voltam: string[] = [];
    try {
      const enviadosAgora = new Set<string>();
      for (const item of lista) {
        const texto = textoDo(item);
        const motivo = await jaRecebeuHojeNoBanco(item, enviadosAgora).catch(() => null);
        if (motivo) {
          setEstado((s) => ({ ...s, [item.lead.id]: { s: "erro", erro: `não colado: ${motivo}` } }));
          continue;
        }
        if (item.telefone) enviadosAgora.add(item.telefone);
        try {
          const anexos = item.passo.anexos?.length
            ? await prepararAnexosParaEnvio(item.passo.anexos, item.lead.nome, 1, item.lead.observacoes)
            : [];
          const [r] = await colarEmLotePeloScale([
            { id: item.lead.id, phone: item.telefone, name: item.lead.nome, text: texto.replace(/\n*===\n*/g, "\n\n").trim(), attachments: anexos },
          ]);
          if (!r?.ok) {
            setEstado((s) => ({ ...s, [item.lead.id]: { s: "erro", erro: r?.error || "Não colado" } }));
            continue;
          }
          const proximoHoje = doisHoje.has(item.lead.id) && !enviadoHoje(item.lead.esteira_ultimo_envio);
          await avancarLead(item.lead, item.esteira, item.passos, item.passo, texto, { proximoHoje });
          if (proximoHoje) voltam.push(item.lead.id);
          colados++;
          setEstado((s) => ({ ...s, [item.lead.id]: { s: "enviado", colado: true } }));
          setEditados((m) => { const n = { ...m }; delete n[item.lead.id]; return n; });
        } catch (err: any) {
          setEstado((s) => ({ ...s, [item.lead.id]: { s: "erro", erro: err?.message || "Falha" } }));
        }
      }
      await refreshLeads();
      if (voltam.length) setEstado((s) => { const n = { ...s }; voltam.forEach((id) => delete n[id]); return n; });
      toast({
        title: "Mensagens coladas",
        description: `${colados} de ${lista.length} conversa(s) com as mídias enviadas e o texto pronto (sem enviar). Abra cada uma e aperte Enter.`,
      });
    } finally {
      setColando(false);
    }
  };
  const colarNaConversa = (item: ItemFila) => colarLista([item]);
  const colarTodos = () => colarLista([...selecionados]);

  const marcarManualEnviado = async (item: ItemFila) => {
    try {
      await avancarLead(item.lead, item.esteira, item.passos, item.passo, montarMensagem(item.passo.mensagem, item.lead.nome, item.lead.observacoes, sementeSpin(item.lead.id, item.passo.id)));
      setEstado((s) => ({ ...s, [item.lead.id]: { s: "enviado" } }));
      await refreshLeads();
    } catch (err: any) {
      toast({ title: "Erro", description: err?.message, variant: "destructive" });
    }
  };

  const pularHoje = async (item: ItemFila) => {
    const amanha = new Date(Date.now() + 86400000).toISOString();
    const { error } = await supabase.from("leads").update({ esteira_proximo: amanha }).eq("id", item.lead.id);
    if (error) return toast({ title: "Erro", description: error.message, variant: "destructive" });
    setEstado((s) => ({ ...s, [item.lead.id]: { s: "pulado" } }));
    await refreshLeads();
  };

  const trazerParaHoje = async (leadId: string) => {
    const { error } = await supabase.from("leads").update({ esteira_proximo: new Date().toISOString() }).eq("id", leadId);
    if (error) return toast({ title: "Erro", description: error.message, variant: "destructive" });
    await refreshLeads();
  };

  // Realocar: põe o lead em outro dia (passo) da esteira, para enviar hoje
  const realocarDia = async (leadId: string, nome: string, esteiraId: string, k: number) => {
    const ps = passosDe(esteiraId);
    if (k < 0 || k >= ps.length) return;
    try {
      await moverParaPasso([leadId], esteiraId, k, ps);
    } catch (err: any) {
      return toast({ title: "Não consegui mudar o dia", description: err?.message, variant: "destructive" });
    }
    await refreshLeads();
    toast({ title: `${nome} foi para o ${ps[k].titulo || `D${k + 1}`}`, description: "Ele entra na fila de hoje com a mensagem desse dia." });
  };
  const seletorDia = (lead: any, esteiraId: string, atualBruto: number) => {
    const ps = passosDe(esteiraId);
    if (ps.length < 2) return null;
    const terminou = atualBruto >= ps.length;
    const atual = terminou ? -1 : Math.max(atualBruto, 0);
    return (
      <select
        className="h-6 max-w-[7.5rem] shrink-0 rounded-md border bg-background px-1 text-[11px] font-semibold text-foreground"
        value={atual}
        disabled={rodando}
        title="Mudar o lead de dia na esteira"
        aria-label="Mudar o lead de dia na esteira"
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => realocarDia(lead.id, lead.nome, esteiraId, Number(e.target.value))}
      >
        {terminou && <option value={-1}>terminou</option>}
        {ps.map((p, k) => (
          <option key={p.id} value={k}>
            {p.titulo || `D${k + 1}`}
          </option>
        ))}
      </select>
    );
  };

  const tirarLead = async (leadId: string, nome: string) => {
    try {
      await tirarDaEsteira([leadId]);
      toast({ title: "Lead tirado da esteira", description: nome });
      await refreshLeads();
    } catch (err: any) {
      toast({ title: "Erro", description: err?.message, variant: "destructive" });
    }
  };

  // Selecionar vários leads para tirar da esteira de uma vez
  const [marcadosTirar, setMarcadosTirar] = useState<Set<string>>(new Set());
  const [tirandoVarios, setTirandoVarios] = useState(false);
  const alternarTirar = (id: string) =>
    setMarcadosTirar((x) => {
      const n = new Set(x);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const caixaTirar = (id: string, nome: string) => (
    <input
      type="checkbox"
      className="h-4 w-4 shrink-0 accent-primary cursor-pointer"
      checked={marcadosTirar.has(id)}
      disabled={rodando || tirandoVarios}
      onChange={() => alternarTirar(id)}
      onClick={(ev) => ev.stopPropagation()}
      aria-label={`Selecionar ${nome}`}
    />
  );
  const tirarMarcados = async (nomeEsteira: string) => {
    const ids = [...marcadosTirar];
    if (!ids.length) return;
    if (
      !(await confirmar(
        `Tirar ${ids.length} lead(s) da esteira?`,
        `Eles param de receber as mensagens${nomeEsteira ? ` de "${nomeEsteira}"` : ""} e ficam na etapa em que estão. Os leads não são apagados do Inmovya.`,
        "Tirar da esteira",
        true
      ))
    )
      return;
    setTirandoVarios(true);
    try {
      for (let i = 0; i < ids.length; i += 200) await tirarDaEsteira(ids.slice(i, i + 200));
      setMarcadosTirar(new Set());
      await refreshLeads();
      toast({ title: `${ids.length} lead(s) tirados da esteira` });
    } catch (err: any) {
      toast({ title: "Erro", description: err?.message, variant: "destructive" });
    } finally {
      setTirandoVarios(false);
    }
  };
  const moverMarcados = async (esteiraId: string, k: number) => {
    const ps = passosDe(esteiraId);
    // só os marcados que estão nesta esteira
    const daEsteira = new Set(leadsEmEsteira.filter((l) => l.esteira_id === esteiraId).map((l) => l.id));
    const ids = [...marcadosTirar].filter((id) => daEsteira.has(id));
    if (!ids.length || !ps[k]) return;
    setTirandoVarios(true);
    try {
      await moverParaPasso(ids, esteiraId, k, ps);
      setMarcadosTirar(new Set());
      await refreshLeads();
      toast({ title: `${ids.length} lead(s) foram para o ${ps[k].titulo || `D${k + 1}`}`, description: "Entram na fila de hoje com a mensagem desse dia." });
    } catch (err: any) {
      toast({ title: "Não consegui mudar o dia", description: err?.message, variant: "destructive" });
    } finally {
      setTirandoVarios(false);
    }
  };
  // barra: selecionar todos (desta lista) · todos da esteira · mudar de dia · tirar selecionados
  const barraTirar = (idsDaLista: string[], esteiraId: string, nomeEsteira: string, rotuloLista = "desta lista") => {
    const daEsteira = leadsEmEsteira.filter((l) => l.esteira_id === esteiraId).map((l) => l.id);
    const todosLista = idsDaLista.length > 0 && idsDaLista.every((id) => marcadosTirar.has(id));
    const todosEsteira = daEsteira.length > 0 && daEsteira.every((id) => marcadosTirar.has(id));
    if (!idsDaLista.length && !daEsteira.length) return null;
    const ps = passosDe(esteiraId);
    const ocupado = rodando || tirandoVarios;
    return (
      <div className="space-y-2">
        {/* seleção */}
        <div className="flex items-center justify-between gap-2 text-xs">
          {idsDaLista.length > 0 && (
            <label className="inline-flex items-center gap-2 cursor-pointer select-none font-medium">
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary"
                checked={todosLista}
                disabled={ocupado}
                onChange={() =>
                  setMarcadosTirar((x) => {
                    const n = new Set(x);
                    idsDaLista.forEach((id) => (todosLista ? n.delete(id) : n.add(id)));
                    return n;
                  })
                }
              />
              Todos {rotuloLista}
            </label>
          )}
          {daEsteira.length > idsDaLista.length && (
            <button
              type="button"
              className="text-primary hover:underline font-medium disabled:opacity-50"
              disabled={ocupado}
              onClick={() =>
                setMarcadosTirar((x) => {
                  const n = new Set(x);
                  daEsteira.forEach((id) => (todosEsteira ? n.delete(id) : n.add(id)));
                  return n;
                })
              }
            >
              {todosEsteira ? "Desmarcar a esteira" : `Toda a esteira (${daEsteira.length})`}
            </button>
          )}
        </div>
        {/* ações para os selecionados */}
        {marcadosTirar.size > 0 && (
          <div className="rounded-xl border border-primary/30 bg-primary/[0.05] p-2.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <b>
                {marcadosTirar.size} selecionado{marcadosTirar.size === 1 ? "" : "s"}
              </b>
              <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => setMarcadosTirar(new Set())}>
                Limpar
              </button>
            </div>
            <div className="flex gap-2">
              {ps.length > 1 && (
                <select
                  className="h-8 flex-1 min-w-0 rounded-md border bg-background px-2 text-xs font-semibold"
                  value=""
                  disabled={ocupado}
                  aria-label="Mandar os selecionados para outro dia da esteira"
                  onChange={(ev) => ev.target.value !== "" && moverMarcados(esteiraId, Number(ev.target.value))}
                >
                  <option value="">📅 Mandar para o dia…</option>
                  {ps.map((p, k) => (
                    <option key={p.id} value={k}>
                      {p.titulo || `D${k + 1}`}
                    </option>
                  ))}
                </select>
              )}
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={ocupado}
                onClick={() => tirarMarcados(nomeEsteira)}
              >
                {tirandoVarios ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <XIcon className="w-3.5 h-3.5 mr-1" />}
                Tirar
              </Button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const liberarSegundaRodada = async () => {
    const ids = segundaRodada.map((a) => a.lead.id);
    if (!ids.length) return;
    if (!(await confirmar("Liberar 2ª rodada hoje", `O próximo passo será liberado hoje para ${ids.length} lead(s) que já receberam a esteira hoje.`, "Liberar"))) return;
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await supabase.from("leads").update({ esteira_proximo: new Date().toISOString() }).in("id", ids.slice(i, i + 200));
      if (error) return toast({ title: "Erro", description: error.message, variant: "destructive" });
    }
    setEstado({});
    await refreshLeads();
    toast({ title: "2ª rodada liberada", description: `${ids.length} lead(s) voltaram para a fila de hoje com o próximo passo.` });
  };

  // relógio do piloto: a cada 30 s confere se chegou um horário marcado
  const rodarRef = useRef(rodar);
  rodarRef.current = rodar;

  // recarregou a página no meio do envio: continua de onde parou
  const retomouRef = useRef(false);
  useEffect(() => {
    if (retomouRef.current || carregando || rodando) return;
    const r = lerRodada();
    if (!r) return;
    retomouRef.current = true;
    const restantes = r.ids.filter((id) => fila.some((i) => i.lead.id === id));
    if (!restantes.length) {
      limparRodada();
      return;
    }
    setFiltroEsteira("todas");
    toast({ title: "Continuando o envio", description: `A página recarregou no meio do envio. Retomando de onde parou: ${restantes.length} lead(s).` });
    window.setTimeout(async () => {
      const ok = await checarExtensao();
      setExtensaoOk(ok);
      if (!ok) {
        toast({ title: "Não deu para continuar o envio", description: "O Inmovya Scale não respondeu. Confira o WhatsApp Web e clique em Enviar.", variant: "destructive" });
        return;
      }
      rodarRef.current({ ids: restantes, auto: r.auto });
    }, 4000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carregando, rodando, fila]);
  // ---- "Executar o dia" pedido pelo cartão do WhatsApp (um lead só) ----
  // Acha o lead na fila COMPLETA de hoje (sem os filtros da tela), envia pelo mesmo caminho do botão Enviar
  // e vai contando o andamento para o cartão (inmovya_executar_dia_status).
  const filaRef = useRef(fila);
  filaRef.current = fila;
  const [pedidoLiberar, setPedidoLiberar] = useState<{ id: string; nome: string; passo: number; anexos: any[]; nomes: string[] } | null>(null);
  const liberarEEnviar = async () => {
    if (!pedidoLiberar) return;
    const faltando = await liberarArquivosLocais(pedidoLiberar.anexos);
    if (faltando.length) {
      toast({ title: "Arquivo não liberado", description: `${faltando.join(", ")}. Clique de novo e permita a leitura, ou anexe de novo na esteira.`, variant: "destructive" });
      return;
    }
    const id = pedidoLiberar.id;
    setPedidoLiberar(null);
    executarPeloCartao(id);
  };
  const cartaoRodandoRef = useRef(false);
  const statusCartao = (id: string, estadoTxt: string, msg: string) => {
    try {
      localStorage.setItem("inmovya_executar_dia_status", JSON.stringify({ id, estado: estadoTxt, msg, em: Date.now() }));
    } catch {
      /* ignore */
    }
  };
  const executarPeloCartao = async (id: string, forcar = false) => {
    if (cartaoRodandoRef.current) return;
    if (lerExecucao().rodando) return statusCartao(id, "erro", "já tem uma esteira enviando agora no Inmovya — espere terminar");
    cartaoRodandoRef.current = true;
    // você confirmou no cartão que quer mandar de novo hoje: libera este lead (não pula o D1 nem barra por "já recebeu hoje")
    if (forcar) setLiberados((x) => new Set(x).add(id));
    try {
      statusCartao(id, "preparando", "preparando o envio no Inmovya");
      await refreshLeads();
      let item: ItemFila | undefined;
      for (let i = 0; i < 24 && !item; i++) {
        await new Promise((r) => setTimeout(r, 500));
        item = filaRef.current.find((x) => x.lead.id === id);
      }
      if (!item) return statusCartao(id, "erro", "o lead não entrou na fila de hoje (a esteira acabou para ele ou o passo não tem mensagem)");
      if (!item.telefone) return statusCartao(id, "erro", "o lead não tem um telefone válido");
      // anexo do computador ainda sem liberação: o Chrome só deixa ler depois de um clique nesta página
      const travados = await anexosPrecisandoLiberar(item.passo.anexos).catch(() => [] as string[]);
      if (travados.length) {
        setPedidoLiberar({ id, nome: item.lead.nome, passo: (Number((item.lead as any).esteira_passo) || 0) + 1, anexos: item.passo.anexos || [], nomes: travados });
        return statusCartao(id, "aguardando", `o anexo ${travados.join(", ")} está no seu computador: na aba do Inmovya, clique em "Liberar anexo e enviar" (só precisa uma vez)`);
      }
      statusCartao(id, "enviando", `enviando o D${(Number((item.lead as any).esteira_passo) || 0) + 1} pelo WhatsApp`);
      await rodarRef.current({ ids: [id], porCartao: true, forcarHoje: forcar });
      try {
        if (JSON.parse(localStorage.getItem("inmovya_executar_dia_status") || "null")?.estado === "aguardando") return;
      } catch {
        /* ignore */
      }
      const e = lerExecucao().estado[id];
      if (e?.s === "enviado") statusCartao(id, "enviado", "enviado");
      else statusCartao(id, "erro", e?.erro || "não foi enviado (veja a aba Esteiras)");
    } catch (err: any) {
      statusCartao(id, "erro", err?.message || "falha no envio");
    } finally {
      cartaoRodandoRef.current = false;
    }
  };
  const pedidoDoCartao = () => {
    try {
      const p = JSON.parse(localStorage.getItem("inmovya_executar_dia") || "null");
      if (!p?.id) return;
      localStorage.removeItem("inmovya_executar_dia");
      if (Date.now() - (p.em || 0) > 3 * 60000) return; // pedido velho: ignora
      executarPeloCartao(p.id, !!p.forcar);
    } catch {
      /* ignore */
    }
  };
  useEffect(() => {
    window.addEventListener("INMOVYA_EXECUTAR_DIA", pedidoDoCartao);
    return () => window.removeEventListener("INMOVYA_EXECUTAR_DIA", pedidoDoCartao);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // a aba Esteiras acabou de abrir por causa do pedido: atende assim que carregar
  useEffect(() => {
    if (!carregando) pedidoDoCartao();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carregando]);
  const ocupadoRef = useRef(false);
  ocupadoRef.current = rodando || colando || carregando;
  // ---- pedido do Copiloto (com permissão do Estevão): roda as esteiras de hoje ----
  const esteirasRef = useRef(esteiras);
  esteirasRef.current = esteiras;
  useEffect(() => {
    const atender = async () => {
      let p: any = null;
      try { p = JSON.parse(localStorage.getItem("inmovya.copiloto.rodarEsteiras") || "null"); } catch { p = null; }
      if (!p || Date.now() - Number(p.em || 0) > 3 * 60000) return;
      if (ocupadoRef.current) return void setTimeout(atender, 3000);
      localStorage.removeItem("inmovya.copiloto.rodarEsteiras");
      const ok = await checarExtensao();
      setExtensaoOk(ok);
      if (!ok) {
        toast({ title: "Não deu para rodar as esteiras", description: "O Inmovya Scale não respondeu. Abra o WhatsApp Web neste computador e peça de novo.", variant: "destructive" });
        return;
      }
      await refreshLeads();
      setFiltroEsteiraRef.current("todas");
      const nomes: string[] = (p.esteiras || []).map((x: string) => x.toLowerCase());
      const ids = nomes.length ? esteirasRef.current.filter((e: any) => nomes.some((n) => String(e.nome || "").toLowerCase().includes(n) || e.id === n)).map((e: any) => e.id) : [];
      toast({ title: "Copiloto: rodando as esteiras", description: nomes.length ? `Só: ${p.esteiras.join(", ")}` : "Todas as esteiras de hoje." });
      setTimeout(() => rodarRef.current({ auto: true, esteiras: ids }), 1500);
    };
    window.addEventListener("inmovya:copiloto-esteiras", atender);
    const t = setTimeout(atender, 2500); // a tela acabou de abrir por causa do pedido
    return () => { window.removeEventListener("inmovya:copiloto-esteiras", atender); clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [, setTick] = useState(0);
  useEffect(() => {
    const checar = async () => {
      setTick((t) => t + 1); // atualiza o "próximo envio"
      const h = horarioDaVez(lerPiloto());
      if (!h || ocupadoRef.current) return;
      marcarHorarioFeito(h);
      const ok = await checarExtensao();
      setExtensaoOk(ok);
      if (!ok) {
        avisar("Inmovya: piloto automático parado", "O Inmovya Scale não respondeu. Abra o Inmovya no Chrome com a extensão e o WhatsApp Web.");
        return;
      }
      await refreshLeads();
      // o piloto envia as esteiras escolhidas nele (nenhuma escolhida = todas)
      setFiltroEsteiraRef.current("todas");
      const doPiloto = lerPiloto().esteiras || [];
      setTimeout(() => rodarRef.current({ auto: true, esteiras: doPiloto }), 1500); // deixa a fila atualizar com os leads novos
    };
    const t = setInterval(checar, 30000);
    checar();
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------------- EDITOR ----------------
  const [esteiraSel, setEsteiraSel] = useState<string | null>(null);
  const [addLeads, setAddLeads] = useState(false); // "Adicionar leads" (escolhe esteira, dia e leads)
  const [rascunho, setRascunho] = useState<{ esteira: Esteira; passos: EsteiraPasso[] } | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (!esteiraSel && esteiras.length) setEsteiraSel(esteiras[0].id);
  }, [esteiras, esteiraSel]);

  // Link direto (/esteiras?esteira=ID, ex.: vindo da Agenda): abre já nesta esteira — só navegação, não envia nada
  const linkDiretoFeito = useRef(false);
  useEffect(() => {
    if (!initialEsteiraId || linkDiretoFeito.current || !esteiras.length) return;
    const e = esteiras.find((x) => x.id === initialEsteiraId);
    if (!e) return;
    linkDiretoFeito.current = true;
    setAba("esteiras");
    setFiltroEsteira(e.id);
    setEsteiraSel(e.id);
    setParada({ esteiraId: e.id, idx: 0 } as ParadaSelecionada);
    window.setTimeout(() => document.getElementById(`esteira-${e.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 400);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialEsteiraId, esteiras]);

  useEffect(() => {
    const e = esteiras.find((x) => x.id === esteiraSel);
    setRascunho(e ? { esteira: { ...e }, passos: todosPassosDe(e.id).map((p) => ({ ...p })) } : null);
  }, [esteiraSel, esteiras, passosDe]);

  const novaEsteira = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { data, error } = await supabase
      .from("esteiras")
      .insert({ nome: "Nova esteira", ordem: esteiras.length, user_id: user.id, ao_concluir_tag: "disparo", ao_concluir_etapa: "Lista fria" } as any)
      .select("*")
      .single();
    if (error) return toast({ title: "Erro", description: error.message, variant: "destructive" });
    await carregar();
    setEsteiraSel(data.id);
  };

  const criarProspeccao = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { data, error } = await supabase
      .from("esteiras")
      .insert({
        nome: "Prospecção P1–P7",
        ordem: esteiras.length,
        user_id: user.id,
        ao_concluir_tag: "disparo",
        ao_concluir_etapa: "Lista fria",
        ...(esteiras.some((x) => "ao_concluir_dias" in x) ? { ao_concluir_dias: 1 } : {}),
        etapa: "Primeiro impacto",
      })
      .select("*")
      .single();
    if (error) {
      return toast({
        title: "Erro ao criar",
        description: /ao_concluir_etapa|etapa/.test(error.message) ? "Rode antes o SQL “P1..P7 ligados” no Supabase." : error.message,
        variant: "destructive",
      });
    }
    const linhas = Array.from({ length: 7 }, (_, i) => ({
      esteira_id: data.id,
      user_id: user.id,
      ordem: i,
      titulo: `P${i + 1}`,
      mensagem: "",
      dias_espera: i === 0 ? 0 : 1,
      so_colar: false,
      etapa: `P${i + 1}`,
    }));
    const { error: e2 } = await supabase.from("esteira_passos").insert(linhas);
    if (e2) return toast({ title: "Erro ao criar os passos", description: e2.message, variant: "destructive" });
    await carregar();
    setEsteiraSel(data.id);
    toast({ title: "Esteira Prospecção criada", description: "Escreva as mensagens de P1 a P7 e clique em Salvar esteira." });
  };

  const salvarEsteira = async () => {
    if (!rascunho) return;
    setSalvando(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const { esteira, passos: ps } = rascunho;
      const { error } = await supabase
        .from("esteiras")
        .update({
          nome: esteira.nome,
          ao_concluir_tag: esteira.ao_concluir_tag || null,
          etapa: esteira.etapa || null,
          ...(esteiras.some((x) => "ao_concluir_etapa" in x) ? { ao_concluir_etapa: esteira.ao_concluir_etapa || null } : {}),
          ...(esteiras.some((x) => "ao_concluir_dias" in x) ? { ao_concluir_dias: Math.max(0, Number(esteira.ao_concluir_dias) || 0) } : {}),
          ...(esteiras.some((x) => "etapa_final" in x) ? { etapa_final: esteira.etapa_final || null } : {}),
        })
        .eq("id", esteira.id);
      if (error) throw error;
      if (esteira.etapa_final && !esteiras.some((x) => "etapa_final" in x)) {
        toast({ title: "Etapa final não foi salva", description: "Rode antes o SQL “esteira_fim_servidor.sql” no Supabase.", variant: "destructive" });
      }

      const atuais = todosPassosDe(esteira.id);
      const temColunaAnexos = passos.some((x) => "anexos" in x);
      const temColunaEtapa = passos.some((x) => "etapa" in x);
      const manter = new Set(ps.filter((p) => !p.id.startsWith("novo-")).map((p) => p.id));
      const remover = atuais.filter((p) => !manter.has(p.id)).map((p) => p.id);
      if (remover.length) {
        const { error: eDel } = await supabase.from("esteira_passos").delete().in("id", remover);
        if (eDel) throw eDel;
      }
      for (const [ordem, p] of ps.entries()) {
        const row = {
          esteira_id: esteira.id,
          ordem,
          titulo: p.titulo,
          mensagem: p.mensagem,
          dias_espera: Math.max(0, Number(p.dias_espera) || 0),
          so_colar: !!p.so_colar,
          ...(temColunaAnexos || (p.anexos && p.anexos.length) ? { anexos: p.anexos || [] } : {}),
          ...(temColunaEtapa || p.etapa ? { etapa: p.etapa || null } : {}),
        };
        const { error: eUp } = p.id.startsWith("novo-")
          ? await supabase.from("esteira_passos").insert({ ...row, user_id: user?.id })
          : await supabase.from("esteira_passos").update(row).eq("id", p.id);
        if (eUp) throw eUp;
      }
      // apaga do Storage os anexos que saíram da esteira
      const chave = (a: EsteiraAnexo) => a.local_id || a.path || "";
      const ficam = new Set(ps.flatMap((p) => (p.anexos || []).map(chave)));
      const sairam = atuais.flatMap((p) => p.anexos || []).filter((a) => !ficam.has(chave(a)));
      for (const a of sairam) {
        if (a.path) await removerAnexoDoStorage(a.path).catch(() => {});
        if (a.local_id) await esquecerArquivoLocal(a.local_id);
        if (a.local_id || a.path) await apagarDaExtensao(a.local_id || a.path || "").catch(() => {});
      }
      toast({ title: "Esteira salva" });
      await carregar();
    } catch (err: any) {
      toast({ title: "Erro ao salvar", description: err?.message, variant: "destructive" });
    } finally {
      setSalvando(false);
    }
  };

  const excluirEsteira = async () => {
    if (!rascunho) return;
    const qtd = leadsEmEsteira.filter((l) => l.esteira_id === rascunho.esteira.id).length;
    if (!(await confirmar(`Excluir a esteira "${rascunho.esteira.nome}"?`, qtd ? `${qtd} lead(s) saem dela. Isso não pode ser desfeito.` : "Isso não pode ser desfeito.", "Excluir", true))) return;
    const { error } = await supabase.from("esteiras").delete().eq("id", rascunho.esteira.id);
    if (error) return toast({ title: "Erro", description: error.message, variant: "destructive" });
    setEsteiraSel(null);
    setConfigAberta(false);
    setParada(null);
    await carregar();
    await refreshLeads();
  };

  // Limpar a lista: tira todos os leads desta esteira (não apaga os leads, só tira da esteira)
  const limparEsteira = async () => {
    if (!rascunho) return;
    const ids = leadsEmEsteira.filter((l) => l.esteira_id === rascunho.esteira.id).map((l) => l.id);
    if (!ids.length) return toast({ title: "A esteira já está vazia" });
    if (
      !(await confirmar(
        `Tirar os ${ids.length} lead(s) da esteira "${rascunho.esteira.nome}"?`,
        "Eles param de receber as mensagens desta esteira e ficam na etapa em que estão. Os leads não são apagados do Inmovya.",
        "Tirar todos",
        true
      ))
    )
      return;
    let erro = "";
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await supabase
        .from("leads")
        .update({ esteira_id: null, esteira_passo: 0, esteira_proximo: null })
        .in("id", ids.slice(i, i + 200));
      if (error) erro = error.message;
    }
    await refreshLeads();
    if (erro) toast({ title: "Alguns leads não saíram", description: erro, variant: "destructive" });
    else toast({ title: "Lista da esteira limpa", description: `${ids.length} lead(s) saíram de ${rascunho.esteira.nome}.` });
  };

  const mudarPasso = (idx: number, campo: keyof EsteiraPasso, valor: any) =>
    setRascunho((r) => (r ? { ...r, passos: r.passos.map((p, i) => (i === idx ? { ...p, [campo]: valor } : p)) } : r));

  // Etiquetas já usadas nos leads (para escolher na esteira)
  const etiquetasExistentes = useMemo(() => {
    const cont = new Map<string, number>();
    ((leads || []) as any[]).forEach((l) =>
      (Array.isArray(l.tags) ? l.tags : []).forEach((t: string) => {
        const k = String(t || "").trim();
        if (k) cont.set(k, (cont.get(k) || 0) + 1);
      })
    );
    ["disparo", "nutrição"].forEach((t) => !cont.has(t) && cont.set(t, 0));
    return Array.from(cont.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
  }, [leads]);
  const [novaEtiqueta, setNovaEtiqueta] = useState("");
  const mudarEtiquetas = (lista: string[]) =>
    setRascunho((r) => (r ? { ...r, esteira: { ...r.esteira, ao_concluir_tag: montarEtiquetasFim(lista, excluiAoFim(r.esteira)) } } : r));

  const moverPasso = (idx: number, dir: -1 | 1) =>
    setRascunho((r) => {
      if (!r) return r;
      const ps = [...r.passos];
      const j = idx + dir;
      if (j < 0 || j >= ps.length) return r;
      [ps[idx], ps[j]] = [ps[j], ps[idx]];
      return { ...r, passos: ps };
    });

  const [buscaLead, setBuscaLead] = useState("");
  const resultadosBusca = useMemo(() => {
    const t = buscaLead.trim().toLowerCase();
    if (t.length < 2 || !rascunho) return [] as LeadEsteira[];
    const dig = t.replace(/\D/g, "");
    return ((leads || []) as LeadEsteira[])
      .filter((l) => l.esteira_id !== rascunho.esteira.id)
      .filter((l) => (l.nome || "").toLowerCase().includes(t) || (dig.length >= 3 && (l.telefone || "").replace(/\D/g, "").includes(dig)))
      .slice(0, 10);
  }, [buscaLead, leads, rascunho]);

  // ---------------- BACKUP ----------------
  const [baixandoBackup, setBaixandoBackup] = useState(false);
  const [backupLido, setBackupLido] = useState<BackupEsteiras | null>(null);
  const [restaurarPosicoes, setRestaurarPosicoes] = useState(true);
  const [restaurando, setRestaurando] = useState(false);
  const backupRef = useRef<HTMLInputElement>(null);

  const baixarBackup = async () => {
    setBaixandoBackup(true);
    try {
      const b = await baixarBackupEsteiras();
      toast({ title: "Backup baixado", description: `${b.esteiras.length} esteira(s), ${b.passos.length} passo(s) e ${b.leads.length} lead(s) em esteira.` });
    } catch (err: any) {
      toast({ title: "Não consegui gerar o backup", description: err?.message, variant: "destructive" });
    } finally {
      setBaixandoBackup(false);
    }
  };

  const lerArquivoBackup = async (file?: File | null) => {
    if (backupRef.current) backupRef.current.value = "";
    if (!file) return;
    try {
      setBackupLido(lerBackupEsteiras(await file.text()));
    } catch (err: any) {
      toast({ title: "Arquivo inválido", description: err?.message, variant: "destructive" });
    }
  };

  const restaurarBackup = async () => {
    if (!backupLido) return;
    const ok = await confirmar(
      "Restaurar backup das esteiras?",
      `As ${backupLido.esteiras.length} esteira(s) do arquivo voltam como estavam em ${new Date(backupLido.criado_em).toLocaleString("pt-BR")}` +
        (restaurarPosicoes ? ", e os leads voltam ao passo em que estavam." : ".") +
        " Antes, um backup de agora é baixado por segurança.",
      "Restaurar"
    );
    if (!ok) return;
    setRestaurando(true);
    try {
      await baixarBackupEsteiras("esteiras-antes-de-restaurar");
      const r = await restaurarBackupEsteiras(backupLido, { posicoes: restaurarPosicoes });
      toast({
        title: "Backup restaurado",
        description: `${r.esteiras} esteira(s), ${r.passos} passo(s)${restaurarPosicoes ? ` e ${r.leads} lead(s) reposicionados` : ""}.`,
      });
      setBackupLido(null);
      await carregar();
      await refreshLeads();
    } catch (err: any) {
      toast({ title: "Erro ao restaurar", description: err?.message, variant: "destructive" });
    } finally {
      setRestaurando(false);
    }
  };

  // ---------------- IMPORTAR ----------------
  const [plano, setPlano] = useState<PlanoImportacao | null>(null);
  const [importando, setImportando] = useState(false);
  const [lendo, setLendo] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const prepararPlano = (backup: any) => {
    const p = planejarImportacao(backup, (leads || []) as any);
    if (!p.esteiras.length) throw new Error("Não encontrei categorias (esteiras) nesse backup.");
    setPlano(p);
  };

  const lerDoScale = async () => {
    setLendo(true);
    try {
      prepararPlano(await lerDadosDoScale());
    } catch (err: any) {
      toast({ title: "Não consegui ler o Scale", description: err?.message, variant: "destructive" });
    } finally {
      setLendo(false);
    }
  };

  const lerArquivo = async (file?: File | null) => {
    if (!file) return;
    try {
      prepararPlano(JSON.parse(await file.text()));
    } catch (err: any) {
      toast({ title: "Arquivo inválido", description: err?.message, variant: "destructive" });
    }
  };

  const importar = async () => {
    if (!plano) return;
    setImportando(true);
    try {
      await executarImportacao(plano);
      toast({ title: "Importação concluída", description: `${plano.esteiras.length} esteira(s) e ${plano.leads.length} lead(s).` });
      setPlano(null);
      await carregar();
      await refreshLeads();
      setAba("esteiras");
    } catch (err: any) {
      toast({ title: "Erro na importação", description: err?.message, variant: "destructive" });
    } finally {
      setImportando(false);
    }
  };

  // Leads que já estão na etapa ligada mas fora da esteira (ex.: antes da ligação existir)
  const foraDaEsteira = useMemo(() => {
    const etapa = rascunho?.esteira.etapa;
    if (!etapa || esteiras.find((e) => e.id === rascunho?.esteira.id)?.etapa !== etapa) return [];
    const alvo = getStageForStatus(etapa)?.id;
    // outras esteiras na mesma coluna: quem já está nelas não conta
    const mesmas = esteiras.filter((e) => e.id !== rascunho!.esteira.id && e.etapa && getStageForStatus(e.etapa)?.id === alvo);
    return ((leads || []) as LeadEsteira[]).filter((l) => {
      if (l.esteira_id === rascunho!.esteira.id || !alvo || getStageForStatus(l.status)?.id !== alvo) return false;
      return !mesmas.some((e) => e.id === l.esteira_id);
    });
  }, [rascunho, esteiras, leads]);

  const colocarEtapaNaEsteira = async () => {
    if (!rascunho || !foraDaEsteira.length) return;
    try {
      await colocarNaEsteira(foraDaEsteira.map((l) => l.id), rascunho.esteira.id);
      toast({ title: "Leads colocados na esteira", description: `${foraDaEsteira.length} lead(s) no primeiro passo.` });
      await refreshLeads();
    } catch (err: any) {
      toast({ title: "Erro", description: err?.message, variant: "destructive" });
    }
  };

  // ---------------- PARADA (bolinha aberta) ----------------
  // a lista de quem recebe aparece ao pedir, enquanto envia ou vindo do Negócios
  const mostrarLista = verLista || rodando || colando || !!colunaAlvo;

  const renderPainelParada = (e: Esteira, idx: number, naParada: LeadNaLinha[]) => {
    const ps = passosDe(e.id);
    const fim = idx >= ps.length;
    const salvo = ps[idx];
    const p = rascunho && rascunho.esteira.id === e.id ? rascunho.passos[idx] : undefined;
    const alterado =
      !!p && !!salvo && (p.mensagem !== salvo.mensagem || p.dias_espera !== salvo.dias_espera || JSON.stringify(p.anexos || []) !== JSON.stringify(salvo.anexos || []));
    const ultimo = ps[ps.length - 1];
    const diasFim = Number(e.ao_concluir_dias) > 0 ? Number(e.ao_concluir_dias) : Math.max(1, Number(ultimo?.dias_espera) || 0);
    const tags = etiquetasDaEsteira(e);
    const limite = fimDeHoje();
    return (
      <div className="flex flex-col lg:flex-row gap-4">
        <div className="lg:w-80 shrink-0 space-y-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-extrabold">
              <span className="w-2.5 h-2.5 rounded-full" style={{ background: corDaEsteira(esteiras, e.id) }} />
              {fim ? "Aguardando resposta" : salvo?.titulo || `Passo ${idx + 1}`}
            </div>
            <div className="text-xs text-muted-foreground">{naParada.length ? `${naParada.length} lead${naParada.length === 1 ? "" : "s"} nesta parada` : "Ninguém nesta parada"}</div>
          </div>
          {barraTirar(naParada.map((l) => l.id), e.id, e.nome, "desta parada")}
          {naParada.length > 0 && (
            <div className="max-h-64 overflow-y-auto divide-y rounded-xl border">
              {naParada.map((l) => {
                const t = l.esteira_proximo ? new Date(l.esteira_proximo).getTime() : 0;
                const hoje = t <= limite;
                return (
                  <div key={l.id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                    {caixaTirar(l.id, l.nome)}
                    <span className="flex-1 min-w-0 truncate">{l.nome}</span>
                    {seletorDia(l, e.id, Number((l as any).esteira_passo) || 0)}
                    {!fim &&
                      (hoje ? (
                        <span className="text-[11px] font-semibold text-success shrink-0">hoje</span>
                      ) : (
                        <button
                          type="button"
                          disabled={rodando}
                          className="text-[11px] text-muted-foreground hover:text-foreground underline shrink-0"
                          title="Trazer o envio para hoje"
                          onClick={() => trazerParaHoje(l.id)}
                        >
                          {new Date(t).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}
                        </button>
                      ))}
                    <button
                      type="button"
                      disabled={rodando}
                      className="p-1 text-muted-foreground hover:text-destructive shrink-0"
                      title="Tirar da esteira"
                      aria-label={`Tirar ${l.nome} da esteira`}
                      onClick={() => tirarLead(l.id, l.nome)}
                    >
                      <XIcon className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div className="flex-1 min-w-0 space-y-3">
          {fim ? (
            <p className="text-sm text-muted-foreground">
              Já receberam todos os passos. Sem resposta em <b className="text-foreground">{diasFim} dia(s)</b> vão para{" "}
              <b className="text-foreground">{e.ao_concluir_etapa || "fora do funil"}</b>
              {tags.length ? (
                <>
                  {" "}+ etiqueta <b className="text-foreground">{tags.join(", ")}</b>
                </>
              ) : null}
              . Quem responder, mova para Respondeu.
            </p>
          ) : !p ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" /> Carregando...
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">Enviar</span>
                <Input
                  type="number"
                  min={0}
                  className="h-9 w-16"
                  aria-label="Dias de espera"
                  value={p.dias_espera}
                  onChange={(ev) => mudarPasso(idx, "dias_espera", parseInt(ev.target.value) || 0)}
                />
                <span className="text-muted-foreground">{idx === 0 ? "dia(s) depois de entrar na esteira" : "dia(s) depois do passo anterior"}</span>
              </div>
              <ConteudoPassoEditor
                mensagem={p.mensagem}
                anexos={p.anexos || []}
                onMensagem={(v) => mudarPasso(idx, "mensagem", v)}
                onAnexos={(v) => mudarPasso(idx, "anexos", v)}
                exemploLead={naParada[0] || leadsEmEsteira.find((l) => l.esteira_id === e.id) || null}
              />
            </>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              variant="ghost"
              className="h-10 px-2"
              onClick={() => {
                setEsteiraSel(e.id);
                setConfigAberta(true);
              }}
            >
              <Settings2 className="w-4 h-4 mr-1.5" /> Configurações da esteira
            </Button>
            {!fim && (
              <Button className="h-10 px-5" onClick={salvarEsteira} disabled={salvando || !alterado}>
                <Save className="w-4 h-4 mr-1.5" /> {salvando ? "Salvando…" : alterado ? "Salvar" : "Salvo"}
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  };

  // ---------------- UI ----------------
  if (semTabelas) {
    return (
      <div className="max-w-xl rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm">
        <p className="font-semibold text-amber-800">Falta ativar as esteiras no banco de dados.</p>
        <p className="mt-1 text-amber-800">
          Rode o arquivo <code>supabase/esteiras.sql</code> no SQL Editor do Supabase (botão Run) e recarregue esta página.
        </p>
      </div>
    );
  }

  const leadsDaEsteiraSel = rascunho ? leadsEmEsteira.filter((l) => l.esteira_id === rascunho.esteira.id) : [];

  return (
    <div className="flex flex-col gap-4 min-w-0">
      {pedidoLiberar && (
        <div className="sticky top-2 z-30 flex flex-wrap items-center gap-3 rounded-xl border-2 border-amber-400 bg-amber-50 p-3 text-amber-950 shadow-lg dark:bg-amber-950 dark:text-amber-50">
          <div className="flex-1 min-w-[220px] text-sm">
            <b>Pedido do WhatsApp: D{pedidoLiberar.passo} de {pedidoLiberar.nome}.</b> O anexo <b>{pedidoLiberar.nomes.join(", ")}</b> está no seu computador e o Chrome precisa de um clique para liberar.
            Depois desta vez, os envios automáticos não pedem mais.
          </div>
          <Button className="bg-green-600 hover:bg-green-700 text-white font-bold" onClick={liberarEEnviar}>
            Liberar anexo e enviar
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              statusCartao(pedidoLiberar.id, "erro", "envio cancelado no Inmovya");
              setPedidoLiberar(null);
            }}
          >
            Cancelar
          </Button>
        </div>
      )}
      <AlertDialog open={!!confirmacao} onOpenChange={(aberto) => !aberto && responderConfirmacao(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmacao?.titulo}</AlertDialogTitle>
            <AlertDialogDescription>{confirmacao?.descricao}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => responderConfirmacao(false)}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className={confirmacao?.perigo ? "bg-red-600 hover:bg-red-700 text-white" : undefined}
              onClick={() => responderConfirmacao(true)}
            >
              {confirmacao?.acao}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <FimDaEsteira leads={leads} aoMudar={() => refreshLeads()} />
      <Tabs value={aba} onValueChange={setAba} className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList className="h-10">
            <TabsTrigger value="esteiras" className="font-semibold">Esteiras <span className="ml-1.5 tabular-nums text-muted-foreground">{fila.length}</span></TabsTrigger>
            <TabsTrigger value="primeiro" className="font-semibold">1º contato</TabsTrigger>
            <TabsTrigger value="importar" className="font-semibold">Backup</TabsTrigger>
          </TabsList>
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-medium ${extensaoOk ? "text-success" : extensaoOk === null ? "text-muted-foreground" : "text-warning"}`}
            title={extensaoOk ? "O Inmovya Scale envia as mensagens no WhatsApp Web" : "Abra o Inmovya no Chrome com a extensão ativa"}
          >
            <span className={`w-2 h-2 rounded-full ${extensaoOk ? "bg-success" : extensaoOk === null ? "bg-muted-foreground" : "bg-warning"}`} />
            {extensaoOk === null ? "Procurando o Inmovya Scale…" : extensaoOk ? "Inmovya Scale conectado" : "Inmovya Scale não encontrado"}
          </span>
        </div>

        <TabsContent value="primeiro" className="mt-4 space-y-4">
          <RelatorioPrimeiroContato />
          <PrimeiroContatoPainel />
        </TabsContent>

        {/* ESTEIRAS: envio de hoje + linhas */}
        <TabsContent value="esteiras" className="mt-4 space-y-4">
          {carregando ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" /> Carregando...
            </div>
          ) : (
            <>
              {colunaAlvo && (
                <div className="rounded-xl border border-primary/30 bg-primary/[0.06] px-4 py-2.5 flex flex-wrap items-center gap-2 text-sm">
                  <span>
                    Executando a esteira da coluna <b>{colunaAlvo.name}</b> do Negócios — {filaVisivel.length} lead(s) com envio para hoje. Confira e clique em <b>Enviar</b> ou <b>Só colar</b>.
                  </span>
                  <Button size="sm" variant="ghost" className="h-7 ml-auto" disabled={rodando} onClick={() => {
                      setFiltroColuna(null);
                      try {
                        sessionStorage.removeItem("inmovya_esteira_coluna");
                      } catch {
                        /* ignore */
                      }
                    }}>
                    Ver todas as colunas
                  </Button>
                </div>
              )}
              {esteiras.length > 0 && (
                <div className="flex items-center gap-1.5 -mx-3 px-3 sm:mx-0 sm:px-0 overflow-x-auto flex-nowrap sm:flex-wrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <span className="shrink-0 text-xs font-semibold text-muted-foreground mr-1">Executar:</span>
                  <button
                    type="button"
                    disabled={rodando}
                    onClick={() => setFiltroEsteira("todas")}
                    className={`shrink-0 whitespace-nowrap text-xs font-semibold rounded-full px-3 py-1.5 transition-colors ${filtroEsteira === "todas" ? "bg-primary text-primary-foreground" : "bg-card border hover:bg-muted"}`}
                  >
                    Todas as esteiras ({Object.values(contagemPorEsteira).reduce((a: number, b: number) => a + b, 0)})
                  </button>
                  {esteiras.map((e) => {
                    const ag = agendados.filter((a) => a.esteira.id === e.id).length;
                    return (
                      <button
                        key={e.id}
                        type="button"
                        disabled={rodando}
                        onClick={() => alternarEsteira(e.id)}
                        title={`${contagemPorEsteira[e.id] || 0} para hoje · ${ag} agendado(s) para outros dias`}
                        className={`shrink-0 whitespace-nowrap text-xs font-semibold rounded-full px-3 py-1.5 transition-colors ${esteirasSel.includes(e.id) ? "bg-primary text-primary-foreground" : "bg-card border hover:bg-muted"}`}
                      >
                        {esteirasSel.includes(e.id) ? "✓ " : ""}
                        {e.nome} ({contagemPorEsteira[e.id] || 0})
                      </button>
                    );
                  })}
                  {(() => {
                    const n = agendados.filter((a) => naSelecao(a.esteira.id)).length;
                    if (!n) return null;
                    return (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 ml-auto shrink-0"
                        disabled={rodando || forcando}
                        onClick={() => forcarHoje(esteirasSel)}
                        title="Quem está agendado para outro dia nesta esteira passa a receber hoje (o passo em que está)"
                      >
                        {forcando ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Zap className="w-4 h-4 mr-1" />}
                        Forçar hoje ({n})
                      </Button>
                    );
                  })()}
                </div>
              )}
              {momentosDaEsteira.length > 1 && (
                <div className="flex items-center gap-1.5 pl-3 border-l-2 border-primary/30 overflow-x-auto flex-nowrap sm:flex-wrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <span className="shrink-0 text-xs font-semibold text-muted-foreground mr-1">Dia:</span>
                  <button
                    type="button"
                    disabled={rodando}
                    onClick={() => setFiltroPasso("todos")}
                    className={`shrink-0 whitespace-nowrap text-[11px] font-semibold rounded-full px-2.5 py-1 ${filtroPasso === "todos" ? "bg-primary/15 text-primary" : "bg-card border hover:bg-muted"}`}
                  >
                    Todos os dias ({momentosDaEsteira.reduce((a, m) => a + m.n, 0)})
                  </button>
                  {momentosDaEsteira.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      disabled={rodando}
                      onClick={() => setFiltroPasso(m.id)}
                      className={`shrink-0 whitespace-nowrap text-[11px] font-semibold rounded-full px-2.5 py-1 ${filtroPasso === m.id ? "bg-primary/15 text-primary" : "bg-card border hover:bg-muted"} ${m.n === 0 ? "opacity-60" : ""}`}
                    >
                      {m.nome} ({m.n})
                    </button>
                  ))}
                </div>
              )}

              <div className="rounded-2xl border bg-card p-4 shadow-card flex flex-col xl:flex-row xl:items-center gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="text-3xl font-extrabold tabular-nums tracking-tight">{selecionados.length}</span>
                    <span className="text-sm text-muted-foreground">
                      de {filaAuto.length} mensage{filaAuto.length === 1 ? "m" : "ns"} prontas para hoje
                      {filtroEsteira !== "todas" && <> · só <b className="text-foreground" title={nomesSel}>{esteirasSel.length > 1 ? `${esteirasSel.length} esteiras escolhidas` : nomesSel}</b></>}
                      {filtroPasso !== "todos" && <> · só <b className="text-foreground">{momentosDaEsteira.find((m) => m.id === filtroPasso)?.nome}</b></>}
                    </span>
                    {Object.keys(bloqueios).length > 0 && (
                      <span className="text-xs font-semibold text-warning" title="Já receberam mensagem hoje (esteira ou 1º contato) ou têm o mesmo número de outro lead">
                        · {Object.keys(bloqueios).length} fora para não repetir hoje
                      </span>
                    )}
                    {repetiveisHoje.total > 0 && !rodando && (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-full border border-warning/60 bg-warning/10 px-2 py-0.5 text-xs font-semibold text-warning hover:bg-warning/20 disabled:opacity-50"
                        disabled={repetindo}
                        onClick={executarDeNovoHoje}
                        title="Manda de novo hoje para quem já recebeu a esteira hoje (com aviso)"
                      >
                        <AlertTriangle className="w-3 h-3" /> {repetindo ? "Liberando…" : `Executar de novo hoje (${repetiveisHoje.total})`}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5 text-xs text-muted-foreground">
                    <button type="button" className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => setVerAgendados((v) => !v)}>
                      <CalendarClock className="w-3.5 h-3.5" /> {proximosDias} agendado{proximosDias === 1 ? "" : "s"} para os próximos dias
                      <ChevronDown className={`w-3.5 h-3.5 transition-transform ${verAgendados ? "rotate-180" : ""}`} />
                    </button>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer select-none" title="Envia pelo WhatsApp Web que já está aberto, nesta mesma janela, sem tirar você da tela em que está. Se o WhatsApp Web não estiver aberto, abre uma aba escondida nesta janela e fecha sozinho. Só não feche o Inmovya.">
                      <Switch
                        className="scale-75 -mx-1"
                        disabled={rodando}
                        checked={segundoPlano}
                        onCheckedChange={(v) => {
                          setSegundoPlano(v);
                          setSegundoPlanoState(v);
                        }}
                      />
                      Em segundo plano
                      {segundoPlano && !extensaoAtualizada("1.3.0") && <span className="text-warning">(atualize o Scale)</span>}
                    </label>
                    <button
                      type="button"
                      className="underline decoration-dotted underline-offset-2 hover:text-foreground"
                      onClick={() => setVerTempo((v) => !v)}
                      title="Escolher o tempo entre um envio e outro"
                    >
                      ⏱ {tempoEnvio.modo === "auto" ? "Tempo automático" : tempoEnvio.minMin === tempoEnvio.maxMin ? `${tempoEnvio.minMin} min entre envios` : `${tempoEnvio.minMin} a ${tempoEnvio.maxMin} min entre envios`}
                    </button>
                  </div>
                  {verTempo && (
                    <div className="mt-2 rounded-xl border bg-muted/30 p-3 text-xs space-y-2 max-w-[520px]">
                      <label className="flex items-start gap-2 cursor-pointer">
                        <input type="radio" name="tempo-esteira" className="mt-0.5" checked={tempoEnvio.modo === "auto"} onChange={() => mudarTempo({ modo: "auto" })} disabled={rodando} />
                        <span>
                          <b className="text-foreground">Automático (recomendado)</b> — sorteia de 2 a 4 min entre um lead e outro (às vezes um pouco mais) e faz uma pausa de 10 a 25 min a cada 12 a 22 envios.
                        </span>
                      </label>
                      <label className="flex items-start gap-2 cursor-pointer">
                        <input type="radio" name="tempo-esteira" className="mt-0.5" checked={tempoEnvio.modo === "fixo"} onChange={() => mudarTempo({ modo: "fixo" })} disabled={rodando} />
                        <span className="flex flex-wrap items-center gap-1.5">
                          <b className="text-foreground">Definir o tempo:</b> entre
                          <Input
                            type="number"
                            min={TEMPO_MINIMO_MIN}
                            className="h-7 w-16 text-xs"
                            value={tempoEnvio.minMin}
                            disabled={rodando}
                            onChange={(ev) => {
                              const v = Math.max(TEMPO_MINIMO_MIN, Number(ev.target.value) || TEMPO_MINIMO_MIN);
                              mudarTempo({ modo: "fixo", minMin: v, maxMin: Math.max(v, tempoEnvio.maxMin) });
                            }}
                          />
                          e
                          <Input
                            type="number"
                            min={TEMPO_MINIMO_MIN}
                            className="h-7 w-16 text-xs"
                            value={tempoEnvio.maxMin}
                            disabled={rodando}
                            onChange={(ev) => mudarTempo({ modo: "fixo", maxMin: Math.max(tempoEnvio.minMin, Number(ev.target.value) || tempoEnvio.minMin) })}
                          />
                          minutos
                        </span>
                      </label>
                      <p className="text-muted-foreground">
                        Os dois números iguais = tempo exato. Mínimo de {TEMPO_MINIMO_MIN} min para não arriscar bloqueio. No tempo definido, só valem as pausas que você configurou em cada esteira.
                        O texto continua variando sozinho nos dois modos. Vale também para o piloto automático.
                      </p>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 xl:shrink-0 xl:justify-end">
                {rodando ? (
                  <Button variant="destructive" className="h-11" onClick={() => (pararRef.current = true)}>
                    <Square className="w-4 h-4 mr-1" /> Parar {contagem > 0 ? `(${emPausa ? "pausa — retoma" : "próximo"} em ${Math.floor(contagem / 60)}:${String(contagem % 60).padStart(2, "0")})` : ""}
                  </Button>
                ) : (
                  <>
                  {filaAuto.length > 0 && (
                    <Button variant="outline" className="h-11" onClick={() => setVerLista((v) => !v)} aria-expanded={mostrarLista}>
                      <Users className="w-4 h-4 mr-1" /> {mostrarLista ? "Esconder lista" : "Ver quem recebe"}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    className="h-11"
                    disabled={!selecionados.length || colando || rodando}
                    onClick={colarTodos}
                    title="Para cada lead marcado, sem intervalo: envia as mídias do passo e deixa o texto escrito na conversa (sem enviar). Depois você abre cada conversa e aperta Enter."
                  >
                    {colando ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <ClipboardPaste className="w-4 h-4 mr-1" />} Só colar
                  </Button>
                  <label className="flex items-center gap-1.5 h-11 px-2 rounded-md border bg-background text-xs font-semibold text-muted-foreground" title="Quantos enviar agora. O resto fica na fila: depois é só clicar em Continuar. Vazio = todos.">
                    Quantos
                    <Input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      placeholder="todos"
                      className="h-8 w-[70px] text-sm text-foreground"
                      value={qtdAgora || ""}
                      onChange={(ev) => setQtdAgora(parseInt(ev.target.value))}
                      aria-label="Quantos enviar agora"
                    />
                  </label>
                  <Button
                    className="h-11 px-5 bg-success hover:bg-success/90 text-success-foreground font-bold"
                    disabled={!selecionados.length}
                    onClick={() => {
                      setJaRodouHoje(true);
                      rodar();
                    }}
                  >
                    <Play className="w-4 h-4 mr-1.5" /> {jaRodouHoje && qtdAgora > 0 ? "Continuar" : "Enviar"} {qtdAgora > 0 ? Math.min(qtdAgora, selecionados.length) : selecionados.length}
                    {qtdAgora > 0 && selecionados.length > qtdAgora && <span className="ml-1 font-normal opacity-80">de {selecionados.length}</span>}
                    {filtroEsteira !== "todas" && (
                      <span className="ml-1 font-normal opacity-90 max-w-[10rem] truncate">· {esteirasSel.length > 1 ? `${esteirasSel.length} esteiras` : `só ${nomesSel}`}</span>
                    )}
                  </Button>
                  </>
                )}
                </div>
              </div>

              {/* Piloto automático */}
              <div className={`rounded-2xl border p-4 flex flex-col gap-3 ${piloto.ativo ? "border-success/40 bg-success/[0.06]" : "bg-card"}`}>
                <div className="flex flex-wrap items-center gap-3">
                  <Bot className={`w-5 h-5 shrink-0 ${piloto.ativo ? "text-success" : "text-muted-foreground"}`} aria-hidden="true" />
                  <div className="flex-1 min-w-[200px]">
                    <div className="text-sm font-extrabold">Piloto automático {piloto.ativo ? "ligado" : "desligado"}</div>
                    <div className="text-xs text-muted-foreground">
                      {piloto.ativo
                        ? piloto.horarios.length
                          ? `Envia sozinho às ${piloto.horarios.join(" e ")}${piloto.soDiasUteis ? " (seg a sex)" : ""} · ${piloto.esteiras.length ? `só ${piloto.esteiras.map((id) => esteiras.find((e) => e.id === id)?.nome).filter(Boolean).join(", ")}` : "todas as esteiras"} · próximo: ${proximoEnvio(piloto) || "—"}`
                          : "Escolha pelo menos um horário."
                        : "Ligue para a fila do dia ser enviada sozinha nos horários que você escolher."}
                    </div>
                  </div>
                  <Button variant="ghost" className="h-10 px-3 text-sm" onClick={() => setVerPiloto((v) => !v)} aria-expanded={verPiloto}>
                    {verPiloto ? "Fechar" : "Horários"}
                  </Button>
                  <Switch
                    checked={piloto.ativo}
                    aria-label="Ligar piloto automático"
                    onCheckedChange={(v) => {
                      if (v) pedirPermissaoDeAviso();
                      mudarPiloto({ ativo: v });
                    }}
                  />
                </div>
                {verPiloto && (
                  <div className="flex flex-col gap-3 border-t pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-muted-foreground">Horários de envio:</span>
                      {piloto.horarios.map((h) => (
                        <span key={h} className="inline-flex items-center gap-1 h-9 pl-3 pr-1 rounded-lg border bg-card text-sm font-semibold tabular-nums">
                          {h}
                          <button
                            type="button"
                            className="p-1 text-muted-foreground hover:text-destructive"
                            aria-label={`Tirar o horário ${h}`}
                            onClick={() => mudarPiloto({ horarios: piloto.horarios.filter((x) => x !== h) })}
                          >
                            <XIcon className="w-3.5 h-3.5" />
                          </button>
                        </span>
                      ))}
                      <Input
                        type="time"
                        className="h-9 w-[120px]"
                        aria-label="Adicionar horário"
                        value={novoHorario}
                        onChange={(ev) => setNovoHorario(ev.target.value)}
                      />
                      <Button
                        variant="outline"
                        className="h-9"
                        disabled={!novoHorario}
                        onClick={() => {
                          mudarPiloto({ horarios: Array.from(new Set([...piloto.horarios, novoHorario])).sort() });
                          setNovoHorario("");
                        }}
                      >
                        <Plus className="w-4 h-4 mr-1" /> Adicionar
                      </Button>
                    </div>
                    <label className="flex items-center gap-2 text-sm cursor-pointer w-fit">
                      <Switch checked={piloto.soDiasUteis} onCheckedChange={(v) => mudarPiloto({ soDiasUteis: v })} />
                      Só de segunda a sexta
                    </label>
                    <label className="flex items-center gap-2 text-sm cursor-pointer w-fit">
                      <Switch checked={piloto.checarResposta} onCheckedChange={(v) => mudarPiloto({ checarResposta: v })} />
                      Antes de enviar, conferir se o lead respondeu (se sim, sai da esteira e vai para Respondeu)
                    </label>
                    <div className="space-y-1.5">
                      <div className="text-sm font-semibold">Quais esteiras o piloto executa</div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => mudarPiloto({ esteiras: [] })}
                          className={`text-xs font-semibold rounded-full px-3 py-1.5 ${!piloto.esteiras.length ? "bg-primary text-primary-foreground" : "bg-card border hover:bg-muted"}`}
                        >
                          Todas
                        </button>
                        {esteiras.map((e) => {
                          const marcada = piloto.esteiras.includes(e.id);
                          return (
                            <button
                              key={e.id}
                              type="button"
                              onClick={() =>
                                mudarPiloto({ esteiras: marcada ? piloto.esteiras.filter((x) => x !== e.id) : [...piloto.esteiras, e.id] })
                              }
                              className={`text-xs font-semibold rounded-full px-3 py-1.5 ${marcada ? "bg-primary text-primary-foreground" : "bg-card border hover:bg-muted"}`}
                            >
                              {marcada ? "✓ " : ""}
                              {e.nome}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Para funcionar, deixe este Inmovya aberto numa aba do Chrome (pode ficar atrás) com o Inmovya Scale e o WhatsApp Web. O envio usa as mesmas regras
                      de sempre: intervalo de 2 a 3 min, pausas de cada esteira, variações {"{a|b}"} e ninguém recebe duas vezes no dia.
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2 border-t pt-3 text-xs text-muted-foreground">
                  <span className="flex-1 min-w-[200px]">
                    Quem responder no WhatsApp sai da esteira sozinho e vai para Respondeu (na hora, e uma conferência geral a cada 10 min com o WhatsApp Web aberto).
                  </span>
                  <Button variant="outline" size="sm" className="h-8" disabled={conferindoRespostas} onClick={conferirRespostas}>
                    {conferindoRespostas ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : null}
                    Conferir respostas agora
                  </Button>
                </div>
                {semWhatsHoje.length > 0 && (
                  <div className="text-xs rounded-lg bg-destructive/10 text-foreground px-3 py-2">
                    <b>Números sem WhatsApp, excluídos do Inmovya:</b> {semWhatsHoje.join(", ")}
                  </div>
                )}
                {respondidosHoje.length > 0 && (
                  <div className="text-xs rounded-lg bg-primary/10 text-foreground px-3 py-2">
                    <b>Responderam e saíram da esteira:</b> {respondidosHoje.join(", ")}
                  </div>
                )}
              </div>

              <EntradaAutomatica esteiras={esteiras} />

              {verAgendados && (
                <div className="rounded-2xl border bg-card p-3 space-y-1 max-h-96 overflow-y-auto">
                  <h3 className="text-sm font-bold mb-1 px-1">Agendados</h3>
                  {agendados.length === 0 && <p className="text-xs text-muted-foreground">Nenhum lead agendado.</p>}
                  {agendados.map((a) => (
                    <div key={a.lead.id} className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 border-b last:border-0 py-1.5 text-sm">
                      <span className="w-24 shrink-0 text-xs font-semibold text-primary capitalize">
                        {a.quando.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" })}
                      </span>
                      <span className="font-medium truncate flex-1 min-w-0">{a.lead.nome}</span>
                      <span className="text-[11px] rounded-md px-1.5 py-0.5 bg-muted text-muted-foreground truncate">
                        {a.esteira.nome}
                        {(a.lead.esteira_passo || 0) >= a.total
                          ? ` · sem resposta → ${a.esteira.ao_concluir_etapa || "sai do funil"}${etiquetasDaEsteira(a.esteira).length ? ` + ${etiquetasDaEsteira(a.esteira).join(", ")}` : ""}`
                          : a.passo
                          ? ` · ${a.passo.titulo || `Passo ${a.passo.ordem + 1}`} (${(a.lead.esteira_passo || 0) + 1}/${a.total})`
                          : ""}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {seletorDia(a.lead, a.esteira.id, Number(a.lead.esteira_passo) || 0)}
                        <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={rodando} onClick={() => trazerParaHoje(a.lead.id)}>
                          Enviar hoje
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 text-xs text-red-600 hover:text-red-700" disabled={rodando} onClick={() => tirarLead(a.lead.id, a.lead.nome)}>
                          Tirar da esteira
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {fila.length === 0 && esteiras.length === 0 && (
                <div className="rounded-2xl border border-dashed p-10 text-center text-sm text-muted-foreground">
                  <span className="block font-semibold text-foreground">Nenhuma esteira ainda.</span>
                  Clique em “Nova esteira” ou importe do Scale na aba Backup.
                </div>
              )}

              {mostrarLista && filaAuto.length > 0 && (
                <div className="space-y-2">
                  {(() => {
                    const marcaveis = filaAuto.filter((i) => i.telefone && estado[i.lead.id]?.s !== "enviado" && !bloqueios[i.lead.id]);
                    const todosMarcados = marcaveis.length > 0 && marcaveis.every((i) => !desmarcados.has(i.lead.id));
                    const algum = marcaveis.some((i) => !desmarcados.has(i.lead.id));
                    return (
                      <label className="flex items-center gap-2 text-sm font-semibold px-3 pt-1 cursor-pointer select-none w-fit">
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          disabled={rodando || marcaveis.length === 0}
                          checked={todosMarcados}
                          ref={(el) => {
                            if (el) el.indeterminate = algum && !todosMarcados;
                          }}
                          onChange={() =>
                            setDesmarcados((s) => {
                              const n = new Set(s);
                              marcaveis.forEach((i) => (todosMarcados ? n.add(i.lead.id) : n.delete(i.lead.id)));
                              return n;
                            })
                          }
                        />
                        Selecionar todos ({marcaveis.filter((i) => !desmarcados.has(i.lead.id)).length}/{marcaveis.length})
                      </label>
                    );
                  })()}
                  <p className="text-xs text-muted-foreground px-3 -mt-1">
                    Clique no texto para personalizar.{" "}
                    <button
                      type="button"
                      disabled={rodando}
                      className="underline hover:text-foreground"
                      onClick={() => {
                        const todos = filaAuto.map((i) => i.lead.id);
                        const marcarTodos = todos.some((id) => !doisHoje.has(id));
                        const n = new Set(doisHoje);
                        todos.forEach((id) => (marcarTodos ? n.add(id) : n.delete(id)));
                        setDoisHoje(n);
                        setDoisHojeState(n);
                      }}
                    >
                      {filaAuto.some((i) => !doisHoje.has(i.lead.id)) ? "Todos fazem 2 esteiras hoje" : "Ninguém faz 2 esteiras hoje"}
                    </button>
                  </p>
                  {filaAuto.map((item) => {
                    const st = estado[item.lead.id]?.s || "pendente";
                    const aberto = abertos.has(item.lead.id);
                    return (
                      <div key={item.lead.id} className={`group rounded-xl border bg-card p-3 transition-colors ${st === "enviado" ? "opacity-60" : "hover:border-primary/30"}`}>
                        <div className="flex items-start gap-3">
                          <input
                            type="checkbox"
                            className="mt-1 h-4 w-4 shrink-0"
                            disabled={rodando || st === "enviado" || !item.telefone || !!bloqueios[item.lead.id]}
                            checked={!desmarcados.has(item.lead.id) && !!item.telefone && !bloqueios[item.lead.id]}
                            onChange={() =>
                              setDesmarcados((s) => {
                                const n = new Set(s);
                                n.has(item.lead.id) ? n.delete(item.lead.id) : n.add(item.lead.id);
                                return n;
                              })
                            }
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="font-semibold text-sm truncate">{item.lead.nome}</span>
                              {!item.telefone && <span className="text-xs text-destructive">sem telefone</span>}
                              {bloqueios[item.lead.id] && st !== "enviado" && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold rounded-md bg-warning/15 text-warning px-1.5 py-0.5">
                                  <AlertTriangle className="w-3 h-3" /> {bloqueios[item.lead.id]}
                                  <button
                                    type="button"
                                    disabled={rodando}
                                    className="underline font-normal ml-1"
                                    title="Liberar o envio para este lead hoje mesmo assim"
                                    onClick={() => setLiberados((x) => new Set(x).add(item.lead.id))}
                                  >
                                    enviar mesmo assim
                                  </button>
                                </span>
                              )}
                              <span className="text-[11px] font-semibold rounded-md px-1.5 py-0.5 bg-primary/10 text-primary">
                                {item.esteira.nome} · {item.passo.titulo || `Passo ${item.passo.ordem + 1}`} <span className="tabular-nums opacity-70">{item.passos.indexOf(item.passo) + 1}/{item.passos.length}</span>
                              </span>
                              {st !== "enviado" && st !== "enviando" && (
                                seletorDia(item.lead, item.esteira.id, Number(item.lead.esteira_passo) || 0)
                              )}
                              {st === "enviando" && <Loader2 className="w-4 h-4 animate-spin text-blue-600" />}
                              {st === "enviando" && estado[item.lead.id]?.erro && (
                                <span className="text-xs text-muted-foreground">{estado[item.lead.id]?.erro}</span>
                              )}
                              {st === "enviado" && !estado[item.lead.id]?.colado && <CheckCircle2 className="w-4 h-4 text-green-600" />}
                              {st === "enviado" && estado[item.lead.id]?.colado && (
                                <span className="text-[11px] font-semibold rounded-md bg-success/15 text-success px-1.5 py-0.5">colado na conversa</span>
                              )}
                              {st === "erro" && (
                                <span className="text-xs text-red-600 flex items-center gap-1">
                                  <AlertTriangle className="w-3.5 h-3.5" /> {estado[item.lead.id]?.erro}
                                </span>
                              )}
                              {st === "pulado" && <span className="text-xs text-muted-foreground">adiado para amanhã</span>}
                              <button
                                type="button"
                                disabled={rodando || st === "enviado"}
                                onClick={() => alternarDois(item.lead.id)}
                                title="Este lead faz 2 esteiras hoje? Se sim, depois do 1º envio ele recebe o próximo passo ainda hoje e só depois do 2º vai para o próximo dia."
                                className={`text-[11px] font-semibold rounded-md px-1.5 py-0.5 ${doisHoje.has(item.lead.id) ? "bg-chart-4 text-white" : "text-muted-foreground opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-muted"}`}
                              >
                                {doisHoje.has(item.lead.id)
                                  ? enviadoHoje(item.lead.esteira_ultimo_envio)
                                    ? "2ª esteira de hoje"
                                    : "2 esteiras hoje ✓"
                                  : "2 esteiras hoje?"}
                              </button>
                              {!!item.passo.anexos?.length && (
                                <span className="text-[11px] rounded-md bg-muted px-1.5 py-0.5 inline-flex items-center gap-1" title={item.passo.anexos.map((a) => a.name).join(", ")}>
                                  <Paperclip className="w-3 h-3" /> {item.passo.anexos.length}
                                </span>
                              )}
                              {item.passo.so_colar && (
                                <span className="text-[11px] font-semibold rounded-md bg-warning/15 text-warning px-1.5 py-0.5">personalizar</span>
                              )}
                            </div>
                            {aberto ? (
                              <div className="mt-1 space-y-1">
                                <Textarea
                                  value={textoDo(item)}
                                  disabled={rodando || st === "enviado"}
                                  onChange={(ev) => setEditados((m) => ({ ...m, [item.lead.id]: ev.target.value }))}
                                  className="text-xs min-h-[120px]"
                                />
                                <div className="flex gap-2 text-[11px]">
                                  <button type="button" className="text-blue-700 underline" onClick={() => setAbertos((x) => { const n = new Set(x); n.delete(item.lead.id); return n; })}>
                                    Fechar
                                  </button>
                                  {editados[item.lead.id] !== undefined && (
                                    <button type="button" className="text-slate-500 underline" onClick={() => setEditados((m) => { const n = { ...m }; delete n[item.lead.id]; return n; })}>
                                      Voltar ao texto da esteira
                                    </button>
                                  )}
                                  <span className="text-muted-foreground">Partes separadas por === viram mensagens separadas.</span>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="mt-1.5 text-left text-[13px] text-muted-foreground hover:text-foreground line-clamp-2 break-words w-full"
                                onClick={() => setAbertos((x) => new Set(x).add(item.lead.id))}
                                title="Clique para ver ou editar"
                              >
                                {textoDo(item).replace(/\s+/g, " ")}
                              </button>
                            )}
                          </div>
                          {!rodando && !colando && st !== "enviado" && item.telefone && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="shrink-0 h-8 w-8 p-0 text-primary"
                              onClick={() => colarNaConversa(item)}
                              title="Só colar: abre a conversa, envia as mídias do passo e deixa o texto escrito, sem enviar"
                              aria-label="Só colar"
                            >
                              <ClipboardPaste className="w-4 h-4" />
                            </Button>
                          )}
                          {!rodando && st !== "enviado" && (
                            <Button size="sm" variant="ghost" className="shrink-0 h-8 w-8 p-0" onClick={() => pularHoje(item)} title="Deixar para amanhã" aria-label="Deixar para amanhã">
                              <Clock className="w-4 h-4" />
                            </Button>
                          )}
                          {!rodando && st !== "enviado" && (
                            <Button size="sm" variant="ghost" className="shrink-0 h-8 w-8 p-0 text-muted-foreground hover:text-destructive" onClick={() => tirarLead(item.lead.id, item.lead.nome)} title="Tirar da esteira" aria-label="Tirar da esteira">
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <h2 className="text-sm font-extrabold uppercase tracking-wide text-muted-foreground whitespace-nowrap">Suas esteiras</h2>
                <div className="flex flex-wrap gap-2">
                  <Button className="h-10" onClick={() => setAddLeads(true)}>
                    <UserPlus className="w-4 h-4 mr-1" /> Adicionar leads
                  </Button>
                  <Button variant="outline" className="h-10" onClick={async () => { await novaEsteira(); setConfigAberta(true); }}>
                    <Plus className="w-4 h-4 mr-1" /> Nova esteira
                  </Button>
                </div>
                <ColocarNaEsteiraDialog open={addLeads} onOpenChange={setAddLeads} esteiraId={parada?.esteiraId || (esteirasSel.length === 1 ? esteirasSel[0] : null)} aoConcluir={() => refreshLeads()} />
              </div>
              <LinhasEsteiras
                esteiras={esteiras}
                passosDe={passosDe}
                leads={leadsEmEsteira as LeadNaLinha[]}
                fimDeHoje={fimDeHoje()}
                selecionada={parada}
                onSelecionar={(p) => {
                  setParada(p);
                  if (p) setEsteiraSel(p.esteiraId);
                }}
                renderPainel={renderPainelParada}
              />
            </>
          )}
        </TabsContent>

        {/* CONFIGURAÇÕES DA ESTEIRA (painel lateral) */}
        <Sheet open={configAberta} onOpenChange={setConfigAberta}>
          <SheetContent side="right" className="w-full sm:max-w-3xl overflow-y-auto">
            <SheetHeader className="mb-4">
              <SheetTitle>Configurações da esteira</SheetTitle>
              <SheetDescription>Siga de cima para baixo: nome, como o lead entra, ritmo, o que acontece no fim e as mensagens. Clique em Salvar esteira no fim.</SheetDescription>
            </SheetHeader>
            {rascunho ? (
              <div className="flex-1 min-w-0 space-y-4">
                <SecaoConfig n={1} titulo="Nome">
                  <div className="grid gap-1">
                    <Label className="text-xs">Nome da esteira</Label>
                    <Input value={rascunho.esteira.nome} onChange={(ev) => setRascunho({ ...rascunho, esteira: { ...rascunho.esteira, nome: ev.target.value } })} />
                  </div>
                </SecaoConfig>

                <SecaoConfig n={2} titulo="Como o lead entra nesta esteira" descricao="Escolha uma ou as duas formas. O lead sempre começa no 1º passo.">
                  <div className="grid gap-1">
                    <span className="text-xs font-semibold">Pela etiqueta do WhatsApp</span>
                    {rascunho.esteira.id ? (
                      <EntradaPorEtiqueta esteira={rascunho.esteira} esteiras={esteiras} />
                    ) : (
                      <p className="text-xs text-muted-foreground">Salve a esteira primeiro para ligar uma etiqueta.</p>
                    )}
                  </div>
                  {rascunho.esteira.id && (
                    <div className="grid gap-1 pt-2">
                      <span className="text-xs font-semibold">Quando o lead parar de responder</span>
                      <SemRespostaEsteira esteiraId={rascunho.esteira.id} />
                    </div>
                  )}
                  <div className="border-t" />
                  <div className="grid gap-1">
                    <span className="text-xs font-semibold">Pela coluna do Negócios</span>
                    <Select
                      value={rascunho.esteira.etapa || "nenhuma"}
                      onValueChange={(v) => setRascunho({ ...rascunho, esteira: { ...rascunho.esteira, etapa: v === "nenhuma" ? null : v } })}
                    >
                      <SelectTrigger className="h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="max-h-[50vh]">
                        <SelectItem value="nenhuma">Nenhuma (só manual)</SelectItem>
                        {NEGOCIO_STAGES.map((st) => {
                          const usadaPor = esteiras.filter((x) => x.id !== rascunho.esteira.id && x.etapa === st.value);
                          return (
                            <SelectItem key={st.id} value={st.value}>
                              {st.name}
                              {usadaPor.length ? ` (também: ${usadaPor.map((x) => x.nome).join(", ")})` : ""}
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-muted-foreground">
                      Quem você mover para essa coluna (em Negócios ou Leads) entra no 1º passo; se sair da coluna, sai da esteira. Se mais de uma esteira usar a mesma coluna, o lead não entra sozinho: você escolhe.
                    </p>
                    {foraDaEsteira.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 rounded-md bg-blue-50 border border-blue-200 px-2 py-1.5 text-xs">
                        <span>
                          {foraDaEsteira.length} lead(s) já estão na etapa <b>{rascunho.esteira.etapa}</b> e fora desta esteira.
                        </span>
                        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={colocarEtapaNaEsteira}>
                          Colocar no D1
                        </Button>
                      </div>
                    )}
                  </div>
                </SecaoConfig>

                {rascunho.esteira.id && (
                  <SecaoConfig n={3} titulo="Ritmo de envio" descricao="Para não enviar tudo de uma vez e evitar bloqueio. Salva na hora.">
                  {rascunho.esteira.id && (() => {
                    void pausaVersao;
                    const pe = getPausaEsteira(rascunho.esteira.id);
                    const mudar = (c: ConfigPausa) => {
                      setPausaEsteira(rascunho.esteira.id, c);
                      setPausaVersao((v) => v + 1);
                    };
                    return (
                      <div className="grid gap-1.5">
                        <div className="flex flex-wrap items-center gap-1 text-sm">
                          <span>A cada</span>
                          <Input type="number" min={0} className="h-9 w-20" value={pe.cada} onChange={(e) => mudar({ ...pe, cada: parseInt(e.target.value) || 0 })} />
                          <span>envios desta esteira, parar</span>
                          <Input type="number" min={1} className="h-9 w-20" value={pe.minutos} onChange={(e) => mudar({ ...pe, minutos: parseFloat(e.target.value) || 0 })} />
                          <span>minutos</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 text-sm">
                          <span>Entre as mensagens do mesmo lead:</span>
                          <Input type="number" min={0} className="h-9 w-20" value={pe.gapMin} onChange={(e) => mudar({ ...pe, gapMin: parseFloat(e.target.value) || 0 })} />
                          <span>a</span>
                          <Input type="number" min={0} className="h-9 w-20" value={pe.gapMax} onChange={(e) => mudar({ ...pe, gapMax: parseFloat(e.target.value) || 0 })} />
                          <span>segundos (aleatório)</span>
                        </div>
                        <span className="text-[11px] text-muted-foreground">Pausa: 0 = sem pausa. Salva na hora.</span>
                      </div>
                    );
                  })()}
                  </SecaoConfig>
                )}

                <SecaoConfig n={4} titulo="Quando termina sem resposta" descricao="O que acontece com quem passou por todos os passos e não respondeu." destaque>
                  {(() => {
                    const e = rascunho.esteira;
                    const colunas = Array.from(new Set(rascunho.passos.map((p) => (p.etapa || "").trim()).filter(Boolean)));
                    const finalValida = !!e.etapa_final && colunas.some((c) => c.toLowerCase() === String(e.etapa_final).trim().toLowerCase());
                    const passosValem = cortarNaEtapaFinal(e, rascunho.passos);
                    const ultimo = passosValem[passosValem.length - 1];
                    const nomeFinal = finalValida ? e.etapa_final : ultimo ? (ultimo.etapa || ultimo.titulo || `Passo ${passosValem.length}`) : "último passo";
                    const dias = Number(e.ao_concluir_dias) || 0;
                    const diasEfetivos = dias > 0 ? dias : Math.max(1, Number(ultimo?.dias_espera) || 0);
                    const tags = etiquetasDaEsteira(e);
                    const mudar = (c: Partial<Esteira>) => setRascunho({ ...rascunho, esteira: { ...e, ...c } });
                    return (
                      <div className="grid gap-2">
                        <div className="grid sm:grid-cols-3 gap-2">
                          <div className="grid gap-1">
                            <span className="text-[11px] text-muted-foreground">Etapa final</span>
                            <Select value={finalValida ? String(e.etapa_final) : "ultimo"} onValueChange={(v) => mudar({ etapa_final: v === "ultimo" ? null : v })}>
                              <SelectTrigger className="h-9 bg-card">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent className="max-h-[50vh]">
                                <SelectItem value="ultimo">Último passo</SelectItem>
                                {colunas.map((c) => (
                                  <SelectItem key={c} value={c}>
                                    {c}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="grid gap-1">
                            <span className="text-[11px] text-muted-foreground">Dias sem resposta</span>
                            <Input
                              type="number"
                              min={0}
                              className="h-9 bg-card"
                              value={dias}
                              onChange={(ev) => mudar({ ao_concluir_dias: Math.max(0, parseInt(ev.target.value) || 0) })}
                            />
                          </div>
                          <div className="grid gap-1">
                            <span className="text-[11px] text-muted-foreground">Mover para</span>
                            <Select disabled={excluiAoFim(e)} value={e.ao_concluir_etapa || "nenhuma"} onValueChange={(v) => mudar({ ao_concluir_etapa: v === "nenhuma" ? null : v })}>
                              <SelectTrigger className="h-9 bg-card">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent className="max-h-[50vh]">
                                <SelectItem value="nenhuma">Tirar da etapa (só a etiqueta)</SelectItem>
                                {NEGOCIO_STAGES.map((st) => (
                                  <SelectItem key={st.id} value={st.value}>
                                    {st.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>
                        {!excluiAoFim(e) && (
                  <div className="grid gap-1">
                    <span className="text-[11px] text-muted-foreground">Etiquetas que o lead ganha no Inmovya</span>
                    <div className="flex flex-wrap items-center gap-1.5 rounded-md border px-2 py-1.5 min-h-9">
                      {etiquetasDaEsteira(rascunho.esteira).map((t) => (
                        <span key={t} className="inline-flex items-center gap-1 rounded-full bg-blue-50 text-blue-800 border border-blue-200 px-2 py-0.5 text-xs">
                          {t}
                          <button
                            type="button"
                            title="Tirar etiqueta"
                            className="hover:text-red-600"
                            onClick={() => mudarEtiquetas(etiquetasDaEsteira(rascunho.esteira).filter((x) => x !== t))}
                          >
                            <XIcon className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                      <input
                        value={novaEtiqueta}
                        list="etiquetas-existentes"
                        placeholder={etiquetasDaEsteira(rascunho.esteira).length ? "+ etiqueta" : "Escolha ou digite (Enter)"}
                        className="flex-1 min-w-[120px] text-sm outline-none bg-transparent"
                        onChange={(ev) => {
                          const v = ev.target.value;
                          // escolheu da lista
                          if (etiquetasExistentes.includes(v)) {
                            mudarEtiquetas([...etiquetasDaEsteira(rascunho.esteira), v]);
                            setNovaEtiqueta("");
                          } else setNovaEtiqueta(v.replace(/,/g, ""));
                        }}
                        onKeyDown={(ev) => {
                          if ((ev.key === "Enter" || ev.key === ",") && novaEtiqueta.trim()) {
                            ev.preventDefault();
                            mudarEtiquetas([...etiquetasDaEsteira(rascunho.esteira), novaEtiqueta]);
                            setNovaEtiqueta("");
                          }
                        }}
                        onBlur={() => {
                          if (novaEtiqueta.trim()) {
                            mudarEtiquetas([...etiquetasDaEsteira(rascunho.esteira), novaEtiqueta]);
                            setNovaEtiqueta("");
                          }
                        }}
                      />
                      <datalist id="etiquetas-existentes">
                        {etiquetasExistentes
                          .filter((t) => !etiquetasDaEsteira(rascunho.esteira).includes(t))
                          .map((t) => (
                            <option key={t} value={t} />
                          ))}
                      </datalist>
                    </div>
                    {etiquetasExistentes.filter((t) => !etiquetasDaEsteira(rascunho.esteira).includes(t)).length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {etiquetasExistentes
                          .filter((t) => !etiquetasDaEsteira(rascunho.esteira).includes(t))
                          .slice(0, 12)
                          .map((t) => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => mudarEtiquetas([...etiquetasDaEsteira(rascunho.esteira), t])}
                              className="text-[11px] rounded-full border px-2 py-0.5 text-slate-600 hover:bg-slate-50"
                            >
                              + {t}
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                        )}
                        <label className="flex items-start gap-2 text-sm cursor-pointer rounded-md border border-destructive/30 bg-card px-2.5 py-2">
                          <Switch
                            checked={excluiAoFim(e)}
                            onCheckedChange={(v) => mudar({ ao_concluir_tag: montarEtiquetasFim(tags, v) })}
                            aria-label="Excluir quem terminar sem responder"
                          />
                          <span>
                            <b>Excluir do Inmovya quem terminar sem responder</b>
                            <span className="block text-xs text-muted-foreground">
                              Em vez de mover para outra etapa, o lead é apagado do CRM (com o histórico). Não dá para desfazer. Quem respondeu nunca é apagado.
                            </span>
                          </span>
                        </label>
                        <p className="text-xs text-amber-900">
                          {excluiAoFim(e) ? (
                            <>
                              Chegou em <b>{nomeFinal}</b> e ficou <b>{diasEfetivos} dia(s)</b> sem resposta → <b className="text-destructive">é excluído do Inmovya</b>. Quem for para Respondeu não
                              entra nisso.
                            </>
                          ) : (
                            <>
                              Chegou em <b>{nomeFinal}</b> e ficou <b>{diasEfetivos} dia(s)</b> sem resposta → vai para <b>{e.ao_concluir_etapa || "fora do funil"}</b>
                              {tags.length ? <> + etiqueta(s) <b>{tags.join(", ")}</b></> : null} e sai da esteira. Quem for para Respondeu não entra nisso.
                            </>
                          )}
                        </p>
                        {finalValida && passosValem.length < rascunho.passos.length && (
                          <p className="text-[11px] text-muted-foreground">
                            Os passos depois de {e.etapa_final} ({rascunho.passos.length - passosValem.length}) ficam guardados, mas não são enviados.
                          </p>
                        )}
                        {!colunas.length && (
                          <p className="text-[11px] text-muted-foreground">Para escolher uma etapa final, ligue os passos a colunas do Negócios (ex.: P1, P2, P3).</p>
                        )}
                        <p className="text-[11px] text-muted-foreground">Dias = 0: usa o intervalo do último passo (mínimo 1 dia). O servidor confere de hora em hora.</p>
                      </div>
                    );
                  })()}
                </SecaoConfig>

                <div className="flex items-center gap-2 pt-1">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-primary text-primary-foreground text-xs font-bold">5</span>
                  <h3 className="text-sm font-bold">Mensagens (passos)</h3>
                </div>
                  <p className="text-[11px] text-muted-foreground px-1">
                    Variáveis: {"{{nome}}"} (primeiro nome), {"{{empreendimento}}"} (da descrição do lead; sem ela: "imóveis"), {"{{saudacao}}"}, {"{{meu_nome}}"}, {"{{data}}"}, {"{{hora}}"}. Separe mensagens com uma linha <code>===</code>.
                  </p>

                <div className="space-y-3">
                  {rascunho.passos.map((p, idx) => (
                    <div key={p.id} className="rounded-2xl border bg-card p-4 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold rounded bg-slate-100 px-2 py-0.5">{idx + 1}</span>
                        <Input className="h-8 flex-1 min-w-[140px]" value={p.titulo} placeholder={`D${idx + 1}`} onChange={(ev) => mudarPasso(idx, "titulo", ev.target.value)} />
                        <div className="flex items-center gap-1 text-xs">
                          <span className="text-muted-foreground">enviar</span>
                          <Input type="number" min={0} className="h-8 w-16" value={p.dias_espera} onChange={(ev) => mudarPasso(idx, "dias_espera", parseInt(ev.target.value) || 0)} />
                          <span className="text-muted-foreground">{idx === 0 ? "dia(s) após entrar" : "dia(s) após o anterior"}</span>
                        </div>
                        <label className="flex items-center gap-1 text-xs">
                          <Switch checked={!!p.so_colar} onCheckedChange={(v) => mudarPasso(idx, "so_colar", v)} /> só colar
                        </label>
                        <div className="flex items-center gap-1 text-xs" title="Quando este passo for enviado, o card vai para esta coluna no Negócios">
                          <span className="text-muted-foreground">coluna</span>
                          <Select value={p.etapa || "nenhuma"} onValueChange={(v) => mudarPasso(idx, "etapa", v === "nenhuma" ? null : v)}>
                            <SelectTrigger className="h-8 w-[130px] text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent className="max-h-[50vh]">
                              <SelectItem value="nenhuma">— nenhuma —</SelectItem>
                              {NEGOCIO_STAGES.map((st) => (
                                <SelectItem key={st.id} value={st.value}>
                                  {st.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="flex gap-1 ml-auto">
                          <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => moverPasso(idx, -1)} disabled={idx === 0}>
                            <ArrowUp className="w-4 h-4" />
                          </Button>
                          <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => moverPasso(idx, 1)} disabled={idx === rascunho.passos.length - 1}>
                            <ArrowDown className="w-4 h-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-red-600"
                            onClick={() => setRascunho({ ...rascunho, passos: rascunho.passos.filter((_, i) => i !== idx) })}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                      <ConteudoPassoEditor
                        mensagem={p.mensagem}
                        anexos={p.anexos || []}
                        onMensagem={(v) => mudarPasso(idx, "mensagem", v)}
                        onAnexos={(v) => mudarPasso(idx, "anexos", v)}
                        exemploLead={leadsDaEsteiraSel[0] || null}
                      />
                    </div>
                  ))}
                  <Button
                    variant="outline"
                    onClick={() =>
                      setRascunho({
                        ...rascunho,
                        passos: [
                          ...rascunho.passos,
                          {
                            id: `novo-${crypto.randomUUID()}`,
                            esteira_id: rascunho.esteira.id,
                            ordem: rascunho.passos.length,
                            titulo: `D${rascunho.passos.length + 1}`,
                            mensagem: "",
                            dias_espera: rascunho.passos.length ? 1 : 0,
                            so_colar: false,
                          },
                        ],
                      })
                    }
                  >
                    <Plus className="w-4 h-4 mr-1" /> Adicionar passo
                  </Button>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button onClick={salvarEsteira} disabled={salvando}>
                    <Save className="w-4 h-4 mr-1" /> {salvando ? "Salvando…" : "Salvar esteira"}
                  </Button>
                  <Button variant="outline" onClick={limparEsteira} disabled={!leadsDaEsteiraSel.length}>
                    <X className="w-4 h-4 mr-1" /> Limpar lista de leads ({leadsDaEsteiraSel.length})
                  </Button>
                  <Button variant="outline" className="text-red-600" onClick={excluirEsteira}>
                    <Trash2 className="w-4 h-4 mr-1" /> Excluir esteira
                  </Button>
                </div>

                <div className="rounded-2xl border bg-card p-4">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <h3 className="text-sm font-semibold">Leads nesta esteira ({leadsDaEsteiraSel.length})</h3>
                  </div>
                  {leadsDaEsteiraSel.length > 0 && <div className="mb-2">{barraTirar(leadsDaEsteiraSel.map((l) => l.id), rascunho.esteira.id, rascunho.esteira.nome, "da esteira")}</div>}
                  <div className="mb-3">
                    <Input
                      value={buscaLead}
                      onChange={(ev) => setBuscaLead(ev.target.value)}
                      placeholder="Adicionar lead: buscar por nome ou telefone..."
                      className="h-9"
                    />
                    {resultadosBusca.length > 0 && (
                      <div className="mt-1 rounded-md border divide-y max-h-56 overflow-y-auto">
                        {resultadosBusca.map((l) => {
                          const atual = l.esteira_id ? esteiras.find((e) => e.id === l.esteira_id)?.nome : null;
                          return (
                            <div key={l.id} className="flex items-center gap-2 px-2 py-1.5 text-sm">
                              <span className="flex-1 min-w-0 truncate">
                                {l.nome} <span className="text-xs text-muted-foreground">{l.telefone}</span>
                                {atual && <span className="text-[11px] text-amber-700"> · hoje em {atual}</span>}
                              </span>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs shrink-0"
                                onClick={async () => {
                                  try {
                                    await colocarNaEsteira([l.id], rascunho.esteira.id);
                                    toast({ title: "Lead adicionado", description: `${l.nome} no primeiro passo.` });
                                    setBuscaLead("");
                                    await refreshLeads();
                                  } catch (err: any) {
                                    toast({ title: "Erro", description: err?.message, variant: "destructive" });
                                  }
                                }}
                              >
                                {atual ? "Mover para cá" : "Adicionar"}
                              </Button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  {leadsDaEsteiraSel.length === 0 ? (
                    <p className="text-xs text-muted-foreground">Busque acima, ou na aba Negócios use “Selecionar vários” → “Pôr na esteira”, ou o botão de esteira no card.</p>
                  ) : (
                    <div className="divide-y max-h-80 overflow-y-auto">
                      {leadsDaEsteiraSel.map((l) => {
                        const ps = passosDe(rascunho.esteira.id);
                        const passo = ps[Math.min(l.esteira_passo || 0, Math.max(ps.length - 1, 0))];
                        return (
                          <div key={l.id} className="flex items-center gap-2 py-1.5 text-sm">
                            {caixaTirar(l.id, l.nome)}
                            <span className="flex-1 min-w-0 truncate">{l.nome}</span>
                            <Select
                              value={String(Math.min(l.esteira_passo || 0, ps.length))}
                              onValueChange={async (v) => {
                                try {
                                  await moverParaPasso([l.id], rascunho.esteira.id, parseInt(v), ps);
                                  await refreshLeads();
                                  toast({ title: "Lead movido", description: `${l.nome} → ${ps[parseInt(v)]?.titulo || `Passo ${parseInt(v) + 1}`} (envio hoje)` });
                                } catch (err: any) {
                                  toast({ title: "Erro", description: err?.message, variant: "destructive" });
                                }
                              }}
                            >
                              <SelectTrigger className="h-7 w-[120px] text-xs shrink-0" title="Mudar o dia (passo) da esteira deste lead">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent className="max-h-[50vh]">
                                {ps.map((p, i) => (
                                  <SelectItem key={p.id} value={String(i)}>
                                    {p.titulo || `Passo ${i + 1}`}
                                  </SelectItem>
                                ))}
                                {(l.esteira_passo || 0) >= ps.length && <SelectItem value={String(ps.length)}>sem resposta</SelectItem>}
                              </SelectContent>
                            </Select>
                            <span className="text-xs text-muted-foreground shrink-0 w-12 text-right">{fmtData(l.esteira_proximo)}</span>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-xs shrink-0"
                              onClick={async () => {
                                await tirarDaEsteira([l.id]);
                                await refreshLeads();
                              }}
                            >
                              Tirar
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
                Escolha uma esteira.
              </div>
            )}
          </SheetContent>
        </Sheet>

        {/* IMPORTAR */}
        <TabsContent value="importar" className="mt-4 space-y-4">
          <div className="rounded-2xl border bg-card p-5 space-y-3 max-w-2xl shadow-card">
            <h3 className="font-semibold">Backup das esteiras</h3>
            <p className="text-sm">
              Baixa um arquivo com todas as esteiras, passos, mensagens, colunas, etiquetas e a posição de cada lead. Guarde o arquivo (ex.: no Google Drive)
              e use-o para voltar tudo como estava.
            </p>
            <p className="text-xs text-muted-foreground">
              Os anexos vão só com o nome: os arquivos continuam no seu computador. Restaurando neste mesmo computador e navegador, eles continuam
              funcionando; em outro, anexe de novo.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <Button onClick={baixarBackup} disabled={baixandoBackup}>
                {baixandoBackup ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Download className="w-4 h-4 mr-1" />}
                Baixar backup
              </Button>
              <Button variant="outline" onClick={() => backupRef.current?.click()} disabled={restaurando}>
                <Upload className="w-4 h-4 mr-1" /> Restaurar backup (.json)
              </Button>
              <input ref={backupRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => lerArquivoBackup(e.target.files?.[0])} />
            </div>
            {backupLido && (
              <div className="rounded-md border border-blue-200 bg-blue-50/50 p-3 space-y-2 text-sm">
                <p>
                  Backup de <b>{new Date(backupLido.criado_em).toLocaleString("pt-BR")}</b>: {backupLido.esteiras.length} esteira(s) (
                  {backupLido.esteiras.map((e) => e.nome).join(", ")}), {backupLido.passos.length} passo(s) e {backupLido.leads.length} lead(s) em esteira.
                </p>
                <label className="flex items-center gap-2 text-xs">
                  <Switch checked={restaurarPosicoes} onCheckedChange={setRestaurarPosicoes} />
                  Voltar também os leads para o passo e a data em que estavam
                </label>
                <div className="flex gap-2">
                  <Button onClick={restaurarBackup} disabled={restaurando}>
                    {restaurando ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : null}
                    {restaurando ? "Restaurando..." : "Restaurar agora"}
                  </Button>
                  <Button variant="ghost" onClick={() => setBackupLido(null)} disabled={restaurando}>
                    Cancelar
                  </Button>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-2xl border bg-card p-5 space-y-3 max-w-2xl shadow-card">
            <h3 className="font-semibold">Importar do Inmovya Scale</h3>
            <p className="text-sm">
              Traz para o Inmovya as categorias (esteiras), as mensagens D1, D2… e o passo em que cada lead está no Inmovya Scale. Os leads são
              encontrados pelo telefone ou, se não houver, pelo nome exato.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <Button onClick={lerDoScale} disabled={lendo}>
                {lendo ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Download className="w-4 h-4 mr-1" />}
                Ler direto do Inmovya Scale
              </Button>
              <Button variant="outline" onClick={() => fileRef.current?.click()}>
                <Upload className="w-4 h-4 mr-1" /> Usar arquivo de backup do Scale (.json)
              </Button>
              <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => lerArquivo(e.target.files?.[0])} />
            </div>
          </div>

          {plano && (
            <div className="rounded-2xl border bg-card p-5 space-y-3 max-w-2xl shadow-card">
              <h3 className="font-semibold">O que será importado</h3>
              <ul className="text-sm space-y-1">
                {plano.esteiras.map((e) => (
                  <li key={e.scaleId}>
                    <b>{e.nome}</b> — {e.passos.length} passo(s): {e.passos.map((p) => p.titulo).join(", ") || "nenhum"}
                  </li>
                ))}
              </ul>
              <p className="text-sm">
                <b>{plano.leads.length}</b> lead(s) encontrados no Inmovya e posicionados no passo em que estavam.
                {plano.concluidos > 0 && ` ${plano.concluidos} já tinham concluído (não entram).`}
              </p>
              {plano.semCorrespondencia.length > 0 && (
                <p className="text-xs text-amber-700">
                  {plano.semCorrespondencia.length} contato(s) do Scale não foram achados no Inmovya: {plano.semCorrespondencia.slice(0, 15).join(", ")}
                  {plano.semCorrespondencia.length > 15 ? "…" : ""}
                </p>
              )}
              {plano.anexosIgnorados > 0 && (
                <p className="text-xs text-amber-700">
                  {plano.anexosIgnorados} anexo(s) das mensagens não são importados (só o texto). Passos com anexo podem ser marcados como “só colar”.
                </p>
              )}
              <p className="text-xs text-muted-foreground">Importar de novo atualiza as mesmas esteiras, sem duplicar.</p>
              <Button onClick={importar} disabled={importando}>
                {importando ? "Importando…" : "Importar agora"}
              </Button>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** Bloco numerado das configurações da esteira (deixa claro o que é cada parte). */
function SecaoConfig({ n, titulo, descricao, destaque, children }: { n: number; titulo: string; descricao?: string; destaque?: boolean; children: ReactNode }) {
  return (
    <section className={`rounded-2xl border p-4 space-y-3 ${destaque ? "border-amber-200 bg-amber-50/60 dark:bg-amber-500/5" : "bg-card"}`}>
      <div className="flex items-start gap-2">
        <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground text-xs font-bold">{n}</span>
        <div>
          <h3 className="text-sm font-bold leading-6">{titulo}</h3>
          {descricao && <p className="text-xs text-muted-foreground">{descricao}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}
