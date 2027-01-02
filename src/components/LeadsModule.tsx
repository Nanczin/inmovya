import { abrirWhatsAppComAviso } from "@/lib/agendaIrPara";
import { useState, useRef, useEffect, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { RegistrarLigacaoDialog } from "@/components/leads/RegistrarLigacaoDialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { LeadTimeline } from "@/components/LeadTimeline";
import { EmailComposer } from "@/components/EmailComposer";
import { LeadFilters } from "@/components/LeadFilters";
import { TaskDialog } from "@/components/dialogs/TaskDialog";
import { useLeads } from "@/context/LeadsContext";
import { ProjetoOrigemInput, grafiaCadastrada } from "@/components/leads/ProjetoOrigemInput";
import { useNotifications } from "@/hooks/useNotifications";
import { supabase } from "@/integrations/supabase/client";
import Papa from "papaparse";
import * as XLSX from "xlsx";
import { findBestSheetData } from "@/utils/excelUtils";
import { formatCurrency } from "@/utils/formatUtils";
import { NEGOCIO_STAGES, getStageForStatus } from "@/lib/negociosStages";
import {
  Plus,
  Upload,
  Search,
  Filter,
  MessageCircle,
  Mail,
  Eye,
  MoreHorizontal,
  UserPlus,
  Download,
  Edit,
  Trash2,
  Clock,
  HelpCircle,
  FileText,
  AlertTriangle,
  Flame,
  ThermometerSun,
  Snowflake,
  Bell,
  PhoneOutgoing,
  CalendarPlus,
  Phone,
  Loader2,
  Tag,
  Users,
  Sparkles as SparklesIcon,
  Workflow,
  MessageSquareText,
  Merge,
} from "lucide-react";
import { ColocarNaEsteiraDialog } from "@/components/esteiras/ColocarNaEsteiraDialog";
import { ConversaWhatsApp } from "@/components/ConversaWhatsApp";

import { FotoLead } from "@/components/FotoLead";
import { RastroEsteira } from "@/components/esteiras/RastroEsteira";
/** DDD + últimos 8 dígitos: o mesmo número com ou sem 55 e com ou sem o 9 da frente. */
const chaveTelefone = (tel?: string | null) => {
  let d = String(tel || "").replace(/\D/g, "");
  if (d.startsWith("55") && d.length >= 12) d = d.slice(2);
  if (d.length < 10) return "";
  return d.slice(0, 2) + d.slice(-8);
};
/** Lead sem e-mail: um e-mail de exemplo, único por telefone (nunca recebe nada). */
const emailDeExemplo = (tel?: string | null) => `${String(tel || "").replace(/\D/g, "") || Date.now()}@sememail.inmovya.com`;

const normalizeLeadTag = (tag: string) => tag
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .trim()
  .toLocaleLowerCase("pt-BR");

export function LeadsModule({ initialLeadId }: { initialLeadId?: string }) {
  const { leads, refreshLeads } = useLeads();
  const { addNotification } = useNotifications();



  // Polling para verificar lembretes vencidos
  // Task polling moved to global TaskNotificationPoller component


  const lastProcessedLeadId = useRef<string | null>(null);
  const formatPhone = (value: string): string => {
    // Remove all non-digits
    const digits = value.replace(/\D/g, '');

    // Apply formatting based on length
    if (digits.length <= 2) {
      return `(${digits}`;
    } else if (digits.length <= 7) {
      return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    } else if (digits.length <= 11) {
      return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
    } else {
      // Limit to 11 digits
      return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
    }
  };

  const [searchTerm, setSearchTerm] = useState("");
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isTimelineOpen, setIsTimelineOpen] = useState(false);
  const [isJourneyMapOpen, setIsJourneyMapOpen] = useState(false);
  const [isEmailOpen, setIsEmailOpen] = useState(false);
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isImportHelpOpen, setIsImportHelpOpen] = useState(false);
  const [selectedLead, setSelectedLead] = useState<any>(null);
  const [limiteCelular, setLimiteCelular] = useState(60);
  const [conversaDe, setConversaDe] = useState<any>(null);
  const [ligacaoDe, setLigacaoDe] = useState<any | null>(null);
  const [selectedLeadsIds, setSelectedLeadsIds] = useState<string[]>([]);
  const [naEsteira, setNaEsteira] = useState<string[] | null>(null); // "Colocar na esteira"
  const [isBulkDeleteDialogOpen, setIsBulkDeleteDialogOpen] = useState(false);
  const [isBulkTagDialogOpen, setIsBulkTagDialogOpen] = useState(false);
  const [bulkTagsRaw, setBulkTagsRaw] = useState("");
  const [bulkSelectedTags, setBulkSelectedTags] = useState<string[]>([]);
  const [isBulkTagging, setIsBulkTagging] = useState(false);
  const [isTaskDialogOpen, setIsTaskDialogOpen] = useState(false);
  const [selectedLeadForTask, setSelectedLeadForTask] = useState<any>(null);
  const [editLead, setEditLead] = useState({
    nome: "",
    telefone: "",
    email: "",
    origem: "",
    projeto_origem: "",
    observacoes: "",
    tags: [] as string[],
    renda: "",
    profissao: "",
    possuiEntrada: "",
    valorEntrada: "",
    status: "",
    tagsRaw: undefined as string | undefined
  });
  const [etiquetasProjetoAberto, setEtiquetasProjetoAberto] = useState(false);
  const [activeFilters, setActiveFilters] = useState({
    status: [] as string[],
    origem: [] as string[],
    etapa: [] as string[],
    tags: [] as string[],
    etiquetaProjeto: [] as string[],
    dataInicio: "",
    dataFim: ""
  });
  const [confirmouDuplicado, setConfirmouDuplicado] = useState(false);
  const [newLead, setNewLead] = useState({
    nome: "",
    telefone: "",
    email: "",
    origem: "",
    projeto_origem: "",
    observacoes: "",
    tags: [] as string[],
    renda: "",
    profissao: "",
    possuiEntrada: "",
    valorEntrada: "",
    status: "Validação",
    tagsRaw: undefined as string | undefined
  });

  // Estados para dados reais
  // const [leadsReais, setLeadsReais] = useState<any[]>([]); // REMOVIDO: Usar do Contexto



  // Etapas únicas do sistema: as mesmas da aba Negócios (e do Funil)
  const funnelStages = NEGOCIO_STAGES.map(stage => ({ id: stage.id, name: stage.value }));

  const [statsReais, setStatsReais] = useState({
    total: 0,
    novosHoje: 0,
    interessados: 0,
    aguardando: 0
  });
  const [loading, setLoading] = useState(true);



  // Estado para o Dialog de Importação Simplificado
  const [importDialogState, setImportDialogState] = useState<{
    isOpen: boolean;
    file: File | null;
    data: any[];
    listName: string;
  }>({
    isOpen: false,
    file: null,
    data: [],
    listName: ""
  });



  const { toast } = useToast();

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Calcular estatísticas sempre que 'leads' do contexto mudar
  useEffect(() => {
    if (!leads || !Array.isArray(leads)) {
      setLoading(false);
      return;
    }

    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);

    const total = leads.length;
    const novosHoje = leads.filter(lead => {
      if (!lead.created_at && !lead.dataCadastro) return false;
      const dataLead = new Date(lead.created_at || lead.dataCadastro!);
      dataLead.setHours(0, 0, 0, 0);
      return dataLead.getTime() === hoje.getTime();
    }).length;

    const interessados = leads.filter(lead =>
      lead.status === 'Interessado' || lead.status === 'Qualificado' || lead.status === 'Proposta'
    ).length;

    const aguardando = leads.filter(lead =>
      lead.status === 'Novo' || lead.status === 'Pendente' || lead.status === 'Visita Agendada'
    ).length;

    setStatsReais({
      total,
      novosHoje,
      interessados,
      aguardando
    });

    setLoading(false);
  }, [leads]);

  // Carregar dados auxiliares ao inicializar
  useEffect(() => {
    refreshLeads(); // Garante dados frescos
  }, []);

  const getStatusColor = (status: string) => {
    switch (status) {
      case "Novo": return "bg-primary text-primary-foreground";
      case "Contatado": return "bg-accent text-accent-foreground";
      case "Interessado": return "bg-success text-success-foreground";
      case "Não Atendeu": return "bg-warning text-warning-foreground";
      case "Descartado": return "bg-destructive text-destructive-foreground";
      default: return "bg-muted text-muted-foreground";
    }
  }

  const handleKanbanStatusChange = async (leadId: string, newStatus: string) => {
    try {
      const { error } = await supabase
        .from('leads')
        .update({ status: newStatus })
        .eq('id', leadId);

      if (error) throw error;
      
      toast({
        title: "Status atualizado",
        description: `Lead movido para ${newStatus}`,
      });
      refreshLeads();
    } catch (error) {
      console.error('Erro ao atualizar status:', error);
      toast({
        title: "Erro ao atualizar",
        description: "Não foi possível alterar o status do lead.",
        variant: "destructive",
      });
    }
  };

  const applyFilters = (filters: any) => {
    setActiveFilters(filters);

    // Mostrar toast com filtros aplicados
    const filterCount = Object.values(filters).flat().filter(Boolean).length;
    toast({
      title: "Filtros aplicados",
      description: `${filterCount} filtro(s) ativo(s)`,
    });
  };

  const getActiveFiltersCount = () => {
    return activeFilters.status.length +
      activeFilters.origem.length +
      activeFilters.etapa.length +
      activeFilters.tags.length +
      (activeFilters.etiquetaProjeto?.length || 0) +
      (activeFilters.dataInicio ? 1 : 0) +
      (activeFilters.dataFim ? 1 : 0);
  };

  // Função para obter todas as tags disponíveis dos leads
  const getAvailableTags = () => {
    if (!leads || !Array.isArray(leads)) return [];
    const tagsExtrasPrefixes = ["Renda: ", "Profissão: ", "Entrada: "];
    const allTags = leads.flatMap(lead => lead.tags || []).filter((t: string) => {
      // Retornar apenas tags normais, ignorando as de sistema
      return !tagsExtrasPrefixes.some(prefix => t.startsWith(prefix));
    });
    const uniqueTags = new Map<string, string>();
    allTags.forEach((tag: string) => {
      const normalizedTag = normalizeLeadTag(tag);
      if (normalizedTag && !uniqueTags.has(normalizedTag)) {
        uniqueTags.set(normalizedTag, tag.trim());
      }
    });
    return Array.from(uniqueTags.values()).sort((a, b) => a.localeCompare(b, "pt-BR"));
  };

  // Função para obter origens únicas, normalizando letras minúsculas/maiúsculas
  const getAvailableOrigins = () => {
    if (!leads || !Array.isArray(leads)) return [];
    const originMap = new Map<string, string>();
    leads.forEach(l => {
      if (l.origem) {
        const key = l.origem.trim().toLowerCase();
        if (!originMap.has(key)) {
          originMap.set(key, l.origem.trim());
        } else {
          const existing = originMap.get(key)!;
          if (existing === existing.toLowerCase() && l.origem.trim() !== existing) {
            originMap.set(key, l.origem.trim()); // Prefere versão com letras maiúsculas
          }
        }
      }
    });
    return Array.from(originMap.values()).sort();
  };

  const filteredLeads = (leads && Array.isArray(leads) ? leads : [])
    .map(lead => {
      // Diferenciar homônimos adicionando telefone ou email ao nome de exibição
      const extraInfo = lead.telefone ? ` - ${lead.telefone}` : (lead.email ? ` - ${lead.email}` : '');
      const displayNome = `${lead.nome}${extraInfo}`;

      return { ...lead, tags: lead.tags || [], displayNome };
    })
    .filter(lead => {
    // Filtro por busca textual
    const matchesSearch = lead.nome.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (lead.email && lead.email.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (lead.telefone && lead.telefone.includes(searchTerm));

    if (!matchesSearch) return false;

    // Filtros específicos
    if (activeFilters.status.length > 0 && !activeFilters.status.includes(getStageForStatus(lead.status)?.value ?? lead.status)) {
      return false;
    }

    if (activeFilters.origem.length > 0) {
      if (!lead.origem) return false;
      const normalizedLeadOrigem = lead.origem.trim().toLowerCase();
      const match = activeFilters.origem.some(o => o.trim().toLowerCase() === normalizedLeadOrigem);
      if (!match) return false;
    }

    // Filtro por etiqueta de projeto
    if (activeFilters.etiquetaProjeto?.length) {
      const etqs: string[] = (lead as any).etiqueta_projeto || [];
      const ok = activeFilters.etiquetaProjeto.some((e) => (e === "__sem__" ? etqs.length === 0 : etqs.includes(e)));
      if (!ok) return false;
    }

    // Filtro por tags
    if (activeFilters.tags.length > 0) {
      const selectedTags = new Set(activeFilters.tags.map(normalizeLeadTag));
      const hasMatchingTag = (lead.tags || []).some(tag => selectedTags.has(normalizeLeadTag(tag)));
      if (!hasMatchingTag) return false;
    }



    // Filtro por data de cadastro
    if (activeFilters.dataInicio) {
      const leadDate = new Date(lead.created_at);
      const startDate = new Date(activeFilters.dataInicio);
      if (leadDate < startDate) return false;
    }

    if (activeFilters.dataFim) {
      const leadDate = new Date(lead.created_at);
      const endDate = new Date(activeFilters.dataFim);
      if (leadDate > endDate) return false;
    }

    return true;
  });

  // todos os leads duplicados (mesmo telefone ou mesmo e-mail), para conferir
  const [verDuplicados, setVerDuplicados] = useState(false);
  const gruposDuplicados = useMemo(() => {
    // duplicado = mesmo NÚMERO (DDD + últimos 8 dígitos); nome e e-mail não contam
    const porTel = new Map<string, any[]>();
    (leads || []).forEach((l: any) => {
      const k = chaveTelefone(l.telefone);
      if (k) porTel.set(k, [...(porTel.get(k) || []), l]);
    });
    const grupos: { chave: string; motivo: string; leads: any[] }[] = [];
    porTel.forEach((ls, k) => {
      if (ls.length > 1) grupos.push({ chave: `t${k}`, motivo: `Mesmo número (${ls[0].telefone})`, leads: ls });
    });
    return grupos;
  }, [leads]);

  // unificar duplicados: em cada grupo, qual fica (o resto é juntado nele e apagado)
  const ORDEM_ETAPA = ["Fechado", "70%", "75%", "50%", "20%", "Bitrix"];
  const sugerirPrincipal = (ls: any[]) =>
    [...ls].sort((a, b) => {
      const ea = ORDEM_ETAPA.indexOf(a.status), eb = ORDEM_ETAPA.indexOf(b.status);
      const ra = ea < 0 ? 99 : ea, rb = eb < 0 ? 99 : eb;
      if (ra !== rb) return ra - rb; // etapa mais avançada
      if (!!a.esteira_id !== !!b.esteira_id) return a.esteira_id ? -1 : 1; // quem está em esteira
      return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime(); // o mais antigo
    })[0]?.id;
  const [principalDe, setPrincipalDe] = useState<Record<string, string>>({});
  const [confirmarUnir, setConfirmarUnir] = useState<string | null>(null); // chave do grupo, ou "todos"
  const [unindo, setUnindo] = useState<string | null>(null);
  const principalDoGrupo = (g: { chave: string; leads: any[] }) => principalDe[g.chave] && g.leads.some((l) => l.id === principalDe[g.chave]) ? principalDe[g.chave] : sugerirPrincipal(g.leads);
  const unificarGrupos = async (grupos: { chave: string; leads: any[] }[], qual: string) => {
    setUnindo(qual);
    let ok = 0, apagados = 0;
    const erros: string[] = [];
    for (const g of grupos) {
      const fica = principalDoGrupo(g);
      const outros = g.leads.filter((l) => l.id !== fica).map((l) => l.id);
      const { data, error } = await (supabase as any).rpc("unificar_leads", { p_principal: fica, p_outros: outros });
      if (error) erros.push(`${g.leads[0]?.nome}: ${error.message}`);
      else { ok++; apagados += data?.apagados || 0; }
    }
    setUnindo(null);
    setConfirmarUnir(null);
    await refreshLeads();
    if (ok) toast({ title: ok === 1 ? "Contato unificado" : `${ok} contatos unificados`, description: `${apagados} duplicado(s) juntado(s). Histórico, tarefas, mensagens e ligações ficaram no contato escolhido.` });
    if (erros.length) toast({ title: "Alguns não foram unificados", description: erros.slice(0, 3).join(" · "), variant: "destructive" });
  };

  // leads parecidos com o que está sendo cadastrado: mesmo telefone (DDD + últimos 8 dígitos) ou mesmo e-mail
  const duplicadosNovo = useMemo(() => {
    const kTel = chaveTelefone(newLead.telefone);
    if (!kTel) return [] as any[];
    return (leads || []).filter((l: any) => chaveTelefone(l.telefone) === kTel).slice(0, 5);
  }, [leads, newLead.telefone]);
  useEffect(() => setConfirmouDuplicado(false), [newLead.telefone]);

  const handleCreateLead = async () => {
    // Validação básica: nome e telefone (e-mail é opcional)
    if (!newLead.nome.trim() || !newLead.telefone.trim()) {
      toast({
        title: "Faltou preencher",
        description: "Nome e telefone são obrigatórios.",
        variant: "destructive",
      });
      return;
    }
    // já existe lead com esse telefone ou e-mail? avisa e só cadastra no segundo clique
    if (duplicadosNovo.length && !confirmouDuplicado) {
      setConfirmouDuplicado(true);
      toast({
        title: "Esse lead parece já estar cadastrado",
        description: `Esse número já está em: ${duplicadosNovo.map((d) => d.nome).join(", ")}. Abra o existente ou clique de novo em Cadastrar mesmo assim.`,
        variant: "destructive",
      });
      return;
    }

    try {
      // Verificar se o usuário está autenticado
      const { data: { user } } = await supabase.auth.getUser();

      if (!user) {
        toast({
          title: "Erro de autenticação",
          description: "Você precisa estar logado para criar leads.",
          variant: "destructive",
        });
        return;
      }

      // Salvar no Supabase com user_id
      const { error } = await supabase
        .from('leads')
        .insert([{
          nome: newLead.nome,
          telefone: newLead.telefone,
          email: newLead.email.trim() || emailDeExemplo(newLead.telefone),
          origem: newLead.origem || null,
          projeto_origem: grafiaCadastrada(newLead.projeto_origem, leads),
          observacoes: newLead.observacoes || null,
          ultimo_contato: new Date().toISOString(),
          status: newLead.status || 'Validação',
          tags: [
            ...newLead.tags,
            // Campos extras como tags
            newLead.renda ? `Renda: ${newLead.renda}` : null,
            newLead.profissao ? `Profissão: ${newLead.profissao}` : null,
            newLead.possuiEntrada ? `Entrada: ${newLead.possuiEntrada === 'sim' ? (newLead.valorEntrada ? `Sim (${newLead.valorEntrada})` : 'Sim') : 'Não'}` : null
          ].filter(Boolean) as string[],
          user_id: user.id
        }]);

      if (error) {
        throw error;
      }

      toast({
        title: "Lead criado com sucesso!",
        description: `${newLead.nome} foi adicionado à lista de leads.`,
      });

      // Resetar formulário e fechar dialog
      setNewLead({
        nome: "",
        telefone: "",
        email: "",
        origem: "",
        projeto_origem: "",
        observacoes: "",
        tags: [],
        tagsRaw: "",
        renda: "",
        profissao: "",
        possuiEntrada: "",
        valorEntrada: "",
        status: "Validação"
      });
      setIsDialogOpen(false);
      setConfirmouDuplicado(false);

      // Recarregar a lista de leads
      refreshLeads();

    } catch (error: any) {
      console.error('Erro ao criar lead:', JSON.stringify(error, null, 2));
      const msg = String(error?.message || "");
      toast({
        title: "Não consegui cadastrar o lead",
        description:
          error?.code === "23505" || /duplicate|unique/i.test(msg)
            ? "Já existe um lead com esse telefone ou e-mail. Procure por ele na lista (busque pelo telefone) e atualize o existente."
            : `${msg || "erro desconhecido"}${error?.details ? ` (${error.details})` : ""}${error?.hint ? ` · ${error.hint}` : ""}`,
        variant: "destructive",
      });
    }
  };

  const handleWhatsApp = (lead: any) => {
    // abre na aba do WhatsApp que já está aberta (entra na fila se algo estiver rodando) — nunca outra aba
    abrirWhatsAppComAviso(toast, lead.telefone);
  };

  const handleEmail = (lead: any) => {
    setSelectedLead(lead);
    setIsEmailOpen(true);
  };

  const handleViewTimeline = (lead: any) => {
    setSelectedLead(lead);
    setIsTimelineOpen(true);
  };

  

  const handleDeleteTask = async (taskId: string) => {
    try {
      const { error } = await supabase.from('tasks').delete().eq('id', taskId);
      if (error) throw error;
      toast({ title: 'Lembrete excluído', description: 'O lembrete foi removido com sucesso.' });
      refreshLeads();
    } catch (error: any) {
      toast({ title: 'Erro', description: error.message, variant: 'destructive' });
    }
  };

  const handleCreateTask = (lead: any) => {
    setSelectedLeadForTask(lead);
    setIsTaskDialogOpen(true);
  };

  const handleEditLead = (lead: any) => {
    setSelectedLead(lead);

    // Tags normais (sem os campos extras) vão para o campo de tags; "Interesse: ..." fica como tag
    const tagsExtrasPrefixes = ["Renda: ", "Profissão: ", "Entrada: "];
    const tagsNormais = (lead.tags || []).filter((t: string) => !tagsExtrasPrefixes.some(prefix => t.startsWith(prefix)));

    // Extrair campos extras das tags
    const rendaTag = (lead.tags || []).find((t: string) => t.startsWith("Renda: "));
    const profissaoTag = (lead.tags || []).find((t: string) => t.startsWith("Profissão: "));
    const entradaTag = (lead.tags || []).find((t: string) => t.startsWith("Entrada: "));

    setEditLead({
      nome: lead.nome,
      telefone: lead.telefone,
      email: lead.email,
      origem: lead.origem || "",
      projeto_origem: lead.projeto_origem || "",
      observacoes: lead.observacoes || "",
      tags: tagsNormais,
      renda: rendaTag ? rendaTag.replace("Renda: ", "") : "",
      profissao: profissaoTag ? profissaoTag.replace("Profissão: ", "") : "",
      possuiEntrada: entradaTag ? (entradaTag.includes("Sim") ? "sim" : "nao") : "",
      valorEntrada: entradaTag && entradaTag.includes("(") ? entradaTag.split("(")[1].replace(")", "") : "",
      status: getStageForStatus(lead.status)?.value ?? (lead.status || "Validação"),
      tagsRaw: tagsNormais.join(', ')
    });
    setIsEditDialogOpen(true);
  };

  // Handle initialLeadId to auto-open edit dialog
  useEffect(() => {
    if (!initialLeadId) return;
    if (!leads || !Array.isArray(leads) || leads.length === 0) return;
    if (initialLeadId === lastProcessedLeadId.current) return;

    const lead = leads.find(l => l.id === initialLeadId);
    if (lead) {
      handleEditLead(lead);
      lastProcessedLeadId.current = initialLeadId;
    }
  }, [initialLeadId, leads]);

  const handleDeleteLead = (lead: any) => {
    setSelectedLead(lead);
    setIsDeleteDialogOpen(true);
  };

  const handleRegisterContact = async (lead: any) => {
    try {
      const now = new Date().toISOString();

      // Atualizar Lead (ultimo_contato)
      const { error: leadError } = await supabase
        .from('leads')
        .update({ ultimo_contato: now })
        .eq('id', lead.id);

      if (leadError) throw leadError;

      // Adicionar Timeline
      const { error: timelineError } = await supabase
        .from('lead_timeline')
        .insert({
          lead_id: lead.id,
          type: 'call',
          title: 'Contato Realizado',
          description: 'Contato registrado manualmente através da lista de leads.',
          author: 'Usuário'
        });

      if (timelineError) {
        // Se falhar timeline, não é critico, mas logar
        console.error("Erro ao salvar timeline:", timelineError);
      }

      toast({
        title: "Contato registrado",
        description: `Último contato atualizado para ${lead.nome}.`,
        variant: "default"
      });

      // Atualizar lista
      refreshLeads();

    } catch (error) {
      console.error('Error registering contact:', error);
      toast({
        title: "Erro",
        description: "Erro ao registrar contato.",
        variant: "destructive"
      });
    }
  };

  const confirmEdit = async () => {
    // Validação básica
    if (!editLead.nome || !editLead.telefone || !editLead.email) {
      toast({
        title: "Erro de validação",
        description: "Nome, telefone e email são obrigatórios.",
        variant: "destructive",
      });
      return;
    }

    if (!selectedLead) return;

    try {
      // Verificar se as observações foram alteradas
      const observacoesAlteradas = editLead.observacoes !== selectedLead.observacoes;

      console.log('=== DEBUGGING TIMELINE ===');
      console.log('Observações alteradas:', observacoesAlteradas);
      console.log('Observações antigas:', selectedLead.observacoes);
      console.log('Observações novas:', editLead.observacoes);
      console.log('Lead ID:', selectedLead.id);

      // Atualizar no banco de dados Supabase
      const { error } = await supabase
        .from('leads')
        .update({
          nome: editLead.nome,
          telefone: editLead.telefone,
          email: editLead.email,
          origem: editLead.origem || null,
          projeto_origem: grafiaCadastrada(editLead.projeto_origem, leads),
          observacoes: editLead.observacoes || null,
          status: editLead.status || 'Validação',
          tags: [
            ...editLead.tags,
            // Campos extras como tags
            editLead.renda ? `Renda: ${editLead.renda}` : null,
            editLead.profissao ? `Profissão: ${editLead.profissao}` : null,
            editLead.possuiEntrada ? `Entrada: ${editLead.possuiEntrada === 'sim' ? (editLead.valorEntrada ? `Sim (${editLead.valorEntrada})` : 'Sim') : 'Não'}` : null
          ].filter(Boolean) as string[],
          updated_at: new Date().toISOString()
        })
        .eq('id', selectedLead.id);

      if (error) {
        console.error('Erro ao atualizar lead:', JSON.stringify(error, null, 2));
        toast({
          title: "Erro ao atualizar lead",
          description: "Não foi possível salvar as alterações. Tente novamente.",
          variant: "destructive",
        });
        return;
      }

      // Sempre adicionar entrada na timeline quando há observações (seja nova ou atualizada)
      if (editLead.observacoes && editLead.observacoes.trim()) {
        console.log('Adicionando à timeline...');
        try {
          const { data: timelineData, error: timelineError } = await supabase
            .from('lead_timeline')
            .insert({
              lead_id: selectedLead.id,
              type: 'note',
              title: observacoesAlteradas ? 'Observações atualizadas' : 'Observações',
              description: editLead.observacoes.trim(),
              author: 'Usuário' // TODO: Pegar do contexto de autenticação
            })
            .select();

          if (timelineError) {
            console.error('Erro ao adicionar timeline:', timelineError);
            toast({
              title: "Aviso",
              description: "Lead atualizado, mas não foi possível adicionar à timeline.",
              variant: "default",
            });
          } else {
            console.log('Timeline adicionada com sucesso:', timelineData);
          }
        } catch (timelineError) {
          console.error('Erro inesperado ao adicionar timeline:', timelineError);
        }
      } else {
        console.log('Nenhuma observação para adicionar à timeline');
      }

      toast({
        title: "Lead atualizado com sucesso!",
        description: `As informações de ${editLead.nome} foram atualizadas.`,
      });

      setIsEditDialogOpen(false);

      // Recarregar a lista de leads para mostrar as alterações
      refreshLeads();

    } catch (error) {
      console.error('Erro inesperado ao atualizar lead:', error);
      toast({
        title: "Erro inesperado",
        description: "Ocorreu um erro inesperado. Tente novamente.",
        variant: "destructive",
      });
    }
  };

  const confirmDelete = async () => {
    if (!selectedLead) return;

    try {
      // Deletar do banco de dados Supabase
      const { error } = await supabase
        .from('leads')
        .delete()
        .eq('id', selectedLead.id);

      if (error) {
        console.error('Erro ao excluir lead:', error);
        toast({
          title: "Erro ao excluir lead",
          description: "Não foi possível excluir o lead. Tente novamente.",
          variant: "destructive",
        });
        return;
      }

      // Atualizar a lista via contexto
      refreshLeads();

      toast({
        title: "Lead excluído com sucesso!",
        description: `${selectedLead.nome} foi removido da lista de leads.`,
      });
    } catch (error) {
      console.error('Erro inesperado ao excluir lead:', error);
      toast({
        title: "Erro inesperado",
        description: "Ocorreu um erro inesperado. Tente novamente.",
        variant: "destructive",
      });
    } finally {
      setIsDeleteDialogOpen(false);
    }
  };



  const handleToggleSelectLead = (id: string) => {
    setSelectedLeadsIds(prev =>
      prev.includes(id) ? prev.filter(leadId => leadId !== id) : [...prev, id]
    );
  };

  const handleSelectAllLeads = (checked: boolean) => {
    if (checked) {
      setSelectedLeadsIds(filteredLeads.map(l => l.id));
    } else {
      setSelectedLeadsIds([]);
    }
  };

  const handleBulkAddTags = async () => {
    const typedTags = bulkTagsRaw.split(',').map(tag => tag.trim()).filter(Boolean);
    const newTags = Array.from(new Set([...bulkSelectedTags, ...typedTags]));

    if (selectedLeadsIds.length === 0 || newTags.length === 0) {
      toast({
        title: "Informe uma etiqueta",
        description: "Digite pelo menos uma etiqueta para aplicar aos leads selecionados.",
        variant: "destructive",
      });
      return;
    }

    setIsBulkTagging(true);
    try {
      const selectedLeads = leads.filter(lead => selectedLeadsIds.includes(lead.id));
      const results = await Promise.all(selectedLeads.map(lead => {
        const mergedTags = Array.from(new Set([...(lead.tags || []), ...newTags]));
        return supabase.from('leads').update({ tags: mergedTags }).eq('id', lead.id);
      }));
      const failedUpdate = results.find(result => result.error);
      if (failedUpdate?.error) throw failedUpdate.error;

      toast({
        title: "Etiquetas adicionadas",
        description: `${newTags.length} etiqueta(s) aplicada(s) a ${selectedLeads.length} lead(s).`,
      });
      setBulkTagsRaw("");
      setBulkSelectedTags([]);
      setIsBulkTagDialogOpen(false);
      setSelectedLeadsIds([]);
      await refreshLeads();
    } catch (error) {
      console.error('Erro ao etiquetar leads em massa:', error);
      toast({
        title: "Erro ao adicionar etiquetas",
        description: "Não foi possível atualizar todos os leads selecionados.",
        variant: "destructive",
      });
    } finally {
      setIsBulkTagging(false);
    }
  };

  const confirmBulkDelete = async () => {
    try {
      if (selectedLeadsIds.length === 0) return;

      const { error } = await supabase
        .from('leads')
        .delete()
        .in('id', selectedLeadsIds);

      if (error) {
        throw error;
      }

      toast({
        title: "Leads excluídos",
        description: `${selectedLeadsIds.length} leads foram removidos com sucesso.`,
      });

      setSelectedLeadsIds([]);
      refreshLeads();
    } catch (error) {
      console.error('Erro ao excluir leads em massa:', error);
      toast({
        title: "Erro na exclusão",
        description: "Não foi possível excluir os leads selecionados.",
        variant: "destructive",
      });
    } finally {
      setIsBulkDeleteDialogOpen(false);
    }
  };

  const handleImportCSV = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    // Validar tipo de arquivo
    const validTypes = ['.csv', '.xlsx', '.xls'];
    const isCsv = file.name.toLowerCase().endsWith('.csv');
    const isExcel = file.name.toLowerCase().endsWith('.xlsx') || file.name.toLowerCase().endsWith('.xls');

    if (!isCsv && !isExcel) {
      toast({
        title: "Arquivo inválido",
        description: "Por favor, selecione um arquivo válido (.csv, .xlsx, .xls).",
        variant: "destructive",
      });
      return;
    }

    toast({
      title: "Lendo arquivo...",
      description: `Processando arquivo: ${file.name}`,
    });

    try {
      const parseSuccess = (data: any[]) => {
        if (!data || data.length === 0) {
          toast({
            title: "Arquivo vazio",
            description: "Não foi possível encontrar dados no arquivo.",
            variant: "destructive",
          });
          return;
        }

        // Processar importação diretamente
        const listName = file.name.split('.')[0].replace(/[-_]/g, ' ');
        processImportData(data, listName);
      };

      if (isCsv) {
        Papa.parse(file, {
          header: true,
          skipEmptyLines: true,
          complete: (results) => {
            parseSuccess(results.data);
          },
          error: (error) => {
            console.error('Erro ao ler CSV:', error);
            toast({ title: "Erro ao ler arquivo", description: error.message, variant: "destructive" });
          }
        });
      } else if (isExcel) {
        const reader = new FileReader();
        reader.onload = async (e) => {
          try {
            const data = e.target?.result;
            const workbook = XLSX.read(data, { type: 'array' });
            const jsonData = await findBestSheetData(workbook);
            parseSuccess(jsonData);
          } catch (error) {
            console.error('Erro ao processar Excel:', error);
            toast({
              title: "Erro na leitura",
              description: "Não foi possível ler o arquivo Excel.",
              variant: "destructive"
            });
          }
        };
        reader.readAsArrayBuffer(file);
      }
    } catch (error) {
      console.error('Erro geral na importação:', error);
      toast({
        title: "Erro inesperado",
        description: "Ocorreu um erro ao processar o arquivo.",
        variant: "destructive",
      });
    }

    // Reset do input para permitir selecionar o mesmo arquivo novamente
    event.target.value = '';
  };

  const processImportData = async (data: any[], listName: string) => {
    if (!data || data.length === 0) return;

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        toast({ title: "Erro", description: "Usuário não autenticado.", variant: "destructive" });
        return;
      }

      // Lógica de Detecção Automática - TODOS OS CAMPOS
      const headers = Object.keys(data[0] || {});
      const normalize = (str: string) => (str || "").toLowerCase().trim();

      const findColumn = (keywords: string[]) => {
        const normalizedKeywords = keywords.map(k => normalize(k));
        return headers.find(h => normalizedKeywords.some(k => normalize(h).includes(k))) || "";
      };

      // Detectar todas as colunas possíveis
      const colNome = findColumn(["nome", "name", "cliente", "lead", "pessoa", "usuario", "consumidor"]);
      const colEmail = findColumn(["email", "e-mail", "mail", "eletronico", "correio"]);
      const colTelefone = findColumn(["telefone", "celular", "whatsapp", "phone", "tel", "cel", "contato", "mobile"]);
      const colOrigem = findColumn(["origem", "source", "fonte", "canal", "midia"]);
      const colRenda = findColumn(["renda", "salario", "income", "renda mensal", "rendimento"]);
      const colProfissao = findColumn(["profissao", "profissão", "ocupacao", "ocupação", "cargo", "profession"]);
      const colEntrada = findColumn(["entrada", "possui entrada", "tem entrada", "down payment", "sinal", "tem sinal"]);
      let colValorEntrada = findColumn([
        "valor entrada", "valor da entrada", "valor de entrada",
        "entrada valor", "valor", "vlr entrada", "vl entrada",
        "down payment value", "valor sinal", "quanto de entrada",
        "quanto entrada", "entrada quanto", "entrada $", "entrada r$",
        "valor do sinal", "vl sinal", "vlr sinal", "sinal valor",
        "entrada (r$)", "entrada (valor)", "entrada reais"
      ]);
      const colInteresse = findColumn(["interesse", "projeto", "imovel", "imóvel", "property"]);
      const colProjeto = findColumn(["projeto_origem", "projeto de origem", "projeto", "empreendimento"]);
      const colObservacoes = findColumn(["observacoes", "observações", "obs", "notas", "notes", "comentarios", "comentários"]);
      const colTags = findColumn(["tags", "etiquetas", "labels", "categorias"]);

      // Debug: mostrar colunas detectadas
      console.log('📊 Colunas detectadas:', {
        Nome: colNome,
        Email: colEmail,
        Telefone: colTelefone,
        Origem: colOrigem,
        Renda: colRenda,
        Profissão: colProfissao,
        Entrada: colEntrada,
        'Valor Entrada': colValorEntrada,
        Interesse: colInteresse,
        Observações: colObservacoes,
        Tags: colTags
      });

      // Fallback: Se não encontrou coluna de valor entrada, mas encontrou coluna "entrada",
      // tentar usar a próxima coluna se ela parecer conter valores numéricos
      if (!colValorEntrada && colEntrada && data.length > 0) {
        const indexEntrada = headers.indexOf(colEntrada);
        if (indexEntrada >= 0 && indexEntrada < headers.length - 1) {
          const proximaColuna = headers[indexEntrada + 1];
          // Verificar se a próxima coluna tem valores que parecem numéricos
          const primeiroValor = data[0][proximaColuna];
          if (primeiroValor && /[\d]/.test(primeiroValor.toString())) {
            colValorEntrada = proximaColuna;
            console.log(`💡 Detectado automaticamente "${proximaColuna}" como coluna de Valor Entrada (próxima a "${colEntrada}")`);
          }
        }
      }



      if (!colNome && !colEmail && !colTelefone) {
        toast({
          title: "Colunas não identificadas",
          description: "Não foi possível identificar colunas de Nome, Email ou Telefone automaticamente.",
          variant: "destructive",
        });
        return;
      }

      const leadsToInsert = data.map(row => {
        const nome = colNome ? row[colNome] : "";
        const email = colEmail ? row[colEmail] : "";
        const telefoneRaw = colTelefone ? row[colTelefone] : "";
        const origem = colOrigem ? row[colOrigem] : listName;
        let renda = colRenda ? row[colRenda] : "";
        const profissao = colProfissao ? row[colProfissao] : "";
        let entrada = colEntrada ? row[colEntrada] : "";
        let valorEntrada = colValorEntrada ? row[colValorEntrada] : "";

        // Função para formatar valores monetários para padrão brasileiro
        const formatarValorMonetario = (valor: string): string => {
          if (!valor) return "";

          // Extrair apenas números do valor
          const apenasNumeros = valor.toString().replace(/[^\d]/g, '');
          if (!apenasNumeros) return valor; // Se não tem números, retorna original

          // Converter para número
          const numero = parseInt(apenasNumeros);

          // Formatar para padrão brasileiro
          return `R$ ${numero.toLocaleString('pt-BR')}`;
        };

        // Se a coluna "entrada" contém um valor monetário, extrair
        if (entrada && !valorEntrada) {
          const entradaStr = entrada.toString();
          // Verificar se tem valor monetário na mesma célula (ex: "Sim - R$ 50.000")
          const matchValor = entradaStr.match(/R?\$?\s*[\d.,]+/i);
          if (matchValor) {
            valorEntrada = matchValor[0];
          }
        }

        // Formatar renda para padrão brasileiro
        if (renda) {
          renda = formatarValorMonetario(renda);
        }

        // Formatar valor da entrada para padrão brasileiro
        if (valorEntrada) {
          valorEntrada = formatarValorMonetario(valorEntrada);
        }

        const interesse = colInteresse ? row[colInteresse] : "";
        const observacoes = colObservacoes ? row[colObservacoes] : "";
        const projetoOrigem = colProjeto ? String(row[colProjeto] ?? "").trim() : "";
        const tagsRaw = colTags ? row[colTags] : "";

        if (!nome && !email && !telefoneRaw) return null;

        const finalNome = nome || (email ? email.split('@')[0] : (telefoneRaw || 'Lead Importado'));

        // Formatar telefone
        const cleanPhone = telefoneRaw ? String(telefoneRaw).replace(/\D/g, '') : '';
        const formattedPhone = cleanPhone ? (
          cleanPhone.length > 10 ? `(${cleanPhone.slice(0, 2)}) ${cleanPhone.slice(2, 7)}-${cleanPhone.slice(7, 11)}` :
            cleanPhone.length > 9 ? `(${cleanPhone.slice(0, 2)}) ${cleanPhone.slice(2, 6)}-${cleanPhone.slice(6)}` :
              cleanPhone
        ) : '';

        // Construir array de tags
        const tags = [`Importação: ${listName}`];

        // Interesse da planilha vira tag
        if (interesse) {
          tags.push(`Interesse: ${interesse}`);
        }

        // Adicionar renda como tag se existir
        if (renda) {
          tags.push(`Renda: ${renda}`);
        }

        // Adicionar profissão como tag se existir
        if (profissao) {
          tags.push(`Profissão: ${profissao}`);
        }

        // Adicionar entrada como tag se existir
        if (entrada) {
          const entradaTexto = entrada.toString().toLowerCase();
          if (entradaTexto.includes('sim') || entradaTexto.includes('yes') || entradaTexto === '1') {
            if (valorEntrada) {
              tags.push(`Entrada: Sim (${valorEntrada})`);
            } else {
              tags.push(`Entrada: Sim`);
            }
          } else if (entradaTexto.includes('nao') || entradaTexto.includes('não') || entradaTexto.includes('no') || entradaTexto === '0') {
            tags.push(`Entrada: Não`);
          }
        }

        // Adicionar tags personalizadas da planilha
        if (tagsRaw) {
          const customTags = tagsRaw.toString().split(',').map((t: string) => t.trim()).filter(Boolean);
          tags.push(...customTags);
        }

        return {
          nome: finalNome,
          email: email || '',
          telefone: formattedPhone,
          origem: origem || listName,
          status: 'novo',
          user_id: user.id,
          observacoes: observacoes || '',
          ...(projetoOrigem ? { projeto_origem: grafiaCadastrada(projetoOrigem, leads) } : {}),
          tags: tags
        };
      }).filter(Boolean);

      if (leadsToInsert.length === 0) {
        toast({ title: "Aviso", description: "Nenhum lead válido encontrado.", variant: "warning" });
        return;
      }

      // Inserir em lotes
      const batchSize = 50;
      let successCount = 0;
      for (let i = 0; i < leadsToInsert.length; i += batchSize) {
        const batch = leadsToInsert.slice(i, i + batchSize);
        const { error } = await supabase.from('leads').insert(batch);
        if (!error) successCount += batch.length;
      }

      toast({
        title: "Importação concluída",
        description: `${successCount} leads importados para a lista "${listName}".`,
      });


      refreshLeads();

    } catch (error) {
      console.error("Erro na importação:", error);
      toast({ title: "Erro", description: "Falha ao processar importação.", variant: "destructive" });
    }
  };



  const handleExport = (format: 'csv' | 'excel') => {
    const data = filteredLeads.map(lead => {
      const tags = lead.tags || [];
      const renda = tags.find((t: string) => t.startsWith("Renda: "))?.replace("Renda: ", "") || '';
      const profissao = tags.find((t: string) => t.startsWith("Profissão: "))?.replace("Profissão: ", "") || '';
      const entrada = tags.find((t: string) => t.startsWith("Entrada: "))?.replace("Entrada: ", "") || '';

      return {
        Nome: lead.nome || '',
        Telefone: lead.telefone || '',
        Email: lead.email || '',
        Renda: renda,
        Profissão: profissao,
        Entrada: entrada,
        Observações: lead.observacoes || ''
      };
    });

    if (format === 'excel') {
      const worksheet = XLSX.utils.json_to_sheet(data);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Leads");
      XLSX.writeFile(workbook, `leads_export_${new Date().toISOString().split('T')[0]}.xlsx`);
    } else {
      const csvContent = Papa.unparse(data);
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      link.setAttribute('href', url);
      link.setAttribute('download', `leads_export_${new Date().toISOString().split('T')[0]}.csv`);
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }

    toast({
      title: "Exportação concluída!",
      description: `${filteredLeads.length} leads foram exportados.`,
    });
  };



  return (
    <div className="space-y-4 md:space-y-6">
      <ColocarNaEsteiraDialog open={!!naEsteira} onOpenChange={(v) => !v && setNaEsteira(null)} leadIds={naEsteira || []} aoConcluir={() => setSelectedLeadsIds([])} />
      {/* Header Actions */}
      <div className="flex flex-col gap-3 2xl:flex-row 2xl:items-center 2xl:justify-between">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-3">
          <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
            <DialogTrigger asChild>
              <Button variant="hero" className="shadow-elegant w-full sm:w-auto">
                <Plus className="w-4 h-4 mr-2" />
                Novo Lead
              </Button>
            </DialogTrigger>
            <DialogContent className="w-[95vw] max-w-[500px] max-h-[90vh] overflow-y-auto mx-auto">
              <DialogHeader>
                <DialogTitle>Criar Novo Lead</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 py-4">
                <div className="space-y-2">
                  <Label htmlFor="nome">Nome *</Label>
                  <Input
                    id="nome"
                    value={newLead.nome}
                    onChange={(e) => setNewLead({ ...newLead, nome: e.target.value })}
                    placeholder="Nome completo"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="telefone">Telefone *</Label>
                  <Input
                    id="telefone"
                    value={newLead.telefone}
                    onChange={(e) => {
                      const formatted = formatPhone(e.target.value);
                      setNewLead({ ...newLead, telefone: formatted });
                    }}
                    placeholder="(11) 99999-9999"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="email">Email (opcional)</Label>
                  <Input
                    id="email"
                    type="email"
                    value={newLead.email}
                    onChange={(e) => setNewLead({ ...newLead, email: e.target.value })}
                    placeholder="Sem e-mail? Deixe vazio que o Inmovya preenche"
                  />
                </div>
                {duplicadosNovo.length > 0 && (
                  <div role="alert" className="rounded-lg border border-warning/40 bg-warning/10 p-3 space-y-2">
                    <div className="text-sm font-bold">Atenção: já existe lead com esse número</div>
                    {duplicadosNovo.map((d: any) => (
                      <div key={d.id} className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-semibold">{d.nome}</span>
                        <span className="text-muted-foreground">{d.telefone}</span>
                        {d.status && <span className="text-xs rounded bg-muted px-1.5 py-0.5">{d.status}</span>}
                        {d.projeto_origem && <span className="text-xs text-muted-foreground">· {d.projeto_origem}</span>}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="ml-auto h-8"
                          onClick={() => {
                            setIsDialogOpen(false);
                            handleEditLead(d);
                          }}
                        >
                          Abrir este
                        </Button>
                      </div>
                    ))}
                    <div className="text-xs text-muted-foreground">Se for outra pessoa, clique em “Cadastrar mesmo assim”.</div>
                  </div>
                )}
                <div className="space-y-2">
                  <Label htmlFor="origem">Origem</Label>
                  <Input
                    id="origem"
                    value={newLead.origem}
                    onChange={(e) => setNewLead({ ...newLead, origem: e.target.value })}
                    placeholder="Ex: Facebook, Indicação, Google..."
                  />
                </div>

                {/* Novos Campos Opcionais */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="renda">Renda Mensal (Opcional)</Label>
                    <Input
                      id="renda"
                      value={newLead.renda}
                      onChange={(e) => {
                        const formatted = formatCurrency(e.target.value);
                        setNewLead({ ...newLead, renda: formatted });
                      }}
                      placeholder="Ex: R$ 5.000,00"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="profissao">Profissão (Opcional)</Label>
                    <Input
                      id="profissao"
                      value={newLead.profissao}
                      onChange={(e) => setNewLead({ ...newLead, profissao: e.target.value })}
                      placeholder="Ex: Médico"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="status">Etapa do Funil</Label>
                  <Select value={newLead.status} onValueChange={(value) => setNewLead({ ...newLead, status: value })}>
                    <SelectTrigger>
                      <SelectValue placeholder="Selecione a etapa do funil" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Nenhuma">Nenhuma</SelectItem>
                      {funnelStages.map(stage => (
                        <SelectItem key={`new-${stage.id}`} value={stage.name}>
                          {stage.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="entrada">Possui Entrada? (Opcional)</Label>
                  <div className="flex gap-2">
                    <Select value={newLead.possuiEntrada} onValueChange={(value) => setNewLead({ ...newLead, possuiEntrada: value })}>
                      <SelectTrigger className="w-[140px]">
                        <SelectValue placeholder="Selecione…" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="sim">Sim</SelectItem>
                        <SelectItem value="nao">Não</SelectItem>
                      </SelectContent>
                    </Select>

                    {newLead.possuiEntrada === 'sim' && (
                      <Input
                        placeholder="Valor (R$)"
                        value={newLead.valorEntrada}
                        onChange={(e) => {
                          const formatted = formatCurrency(e.target.value);
                          setNewLead({ ...newLead, valorEntrada: formatted });
                        }}
                        className="flex-1"
                      />
                    )}
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="projeto_origem">Projeto de origem</Label>
                  <ProjetoOrigemInput
                    id="projeto_origem"
                    value={newLead.projeto_origem}
                    onChange={(v) => setNewLead({ ...newLead, projeto_origem: v })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="observacoes">Observações</Label>
                  <Textarea
                    id="observacoes"
                    value={newLead.observacoes}
                    onChange={(e) => setNewLead({ ...newLead, observacoes: e.target.value })}
                    placeholder="Observações adicionais…"
                    rows={3}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="tags">Tags/Etiquetas</Label>
                  <Input
                    id="tags"
                    value={newLead.tagsRaw !== undefined ? newLead.tagsRaw : newLead.tags.join(', ')}
                    onChange={(e) => {
                      const val = e.target.value;
                      const tagsArray = val.split(',').map(tag => tag.trim()).filter(tag => tag);
                      setNewLead({ ...newLead, tags: tagsArray, tagsRaw: val });
                    }}
                    placeholder="Digite as tags separadas por vírgula"
                  />
                  <div className="text-xs text-muted-foreground">
                    Separe múltiplas tags com vírgula. Ex: vip, interessado, follow-up
                  </div>
                  {newLead.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {newLead.tags.map((tag, index) => (
                        <Badge key={index} variant="secondary" className="text-xs">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex gap-2 pt-4">
                  <Button onClick={handleCreateLead} className="flex-1" variant={duplicadosNovo.length && confirmouDuplicado ? "destructive" : "default"}>
                    {duplicadosNovo.length && confirmouDuplicado ? "Cadastrar mesmo assim" : "Criar Lead"}
                  </Button>
                  <Button variant="outline" onClick={() => setIsDialogOpen(false)} className="flex-1">
                    Cancelar
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          <div className="grid grid-cols-2 sm:flex sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-3 w-full sm:w-auto">
            <div className="flex items-center gap-1 col-span-1 w-full sm:w-auto">
              <Button variant="success" onClick={handleImportCSV} className="flex-1 sm:flex-initial sm:w-auto">
                <Upload className="w-4 h-4 mr-2" />
                <span className="inline">Importar<span className="hidden sm:inline"> CSV</span></span>
              </Button>
              <Button variant="ghost" size="icon" onClick={() => setIsImportHelpOpen(true)} title="Ajuda sobre Importação">
                <HelpCircle className="w-4 h-4 text-muted-foreground" />
              </Button>
            </div>

            {/* Bulk Actions */}
            {selectedLeadsIds.length > 0 && (
              <>
                <Button
                  variant="outline"
                  onClick={() => setIsBulkTagDialogOpen(true)}
                  className="col-span-1 w-full sm:w-auto animate-in fade-in border-primary text-primary hover:bg-primary/10"
                >
                  <Tag className="w-4 h-4 mr-2" />
                  Etiquetar ({selectedLeadsIds.length})
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setNaEsteira([...selectedLeadsIds])}
                  className="col-span-1 w-full sm:w-auto animate-in fade-in border-primary text-primary hover:bg-primary/10"
                >
                  <Workflow className="w-4 h-4 mr-2" />
                  Pôr na esteira ({selectedLeadsIds.length})
                </Button>
                <Button
                  variant="destructive"
                  onClick={() => setIsBulkDeleteDialogOpen(true)}
                  className="col-span-1 w-full sm:w-auto animate-in fade-in"
                >
                  <Trash2 className="w-4 h-4 mr-2" />
                  Excluir ({selectedLeadsIds.length})
                </Button>
              </>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept=".csv, .xlsx, .xls"
              onChange={handleFileChange}
              className="hidden"
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="col-span-1 w-full sm:w-auto">
                  <Download className="w-4 h-4 mr-2" />
                  <span className="inline">Exportar</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onClick={() => handleExport('csv')}>
                  Exportar como CSV
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleExport('excel')}>
                  Exportar como Excel
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="outline" className="col-span-1 w-full sm:w-auto" onClick={() => setVerDuplicados(true)}>
              <Users className="w-4 h-4 mr-2" />
              Duplicados{gruposDuplicados.length ? ` (${gruposDuplicados.length})` : ""}
            </Button>
            <Dialog open={verDuplicados} onOpenChange={setVerDuplicados}>
              <DialogContent className="w-[95vw] max-w-[720px] max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Leads duplicados</DialogTitle>
                </DialogHeader>
                <p className="text-sm text-muted-foreground">
                  Leads com o mesmo telefone. Marque qual contato fica e clique em <b>Unificar</b>: os outros são juntados nele (histórico, tarefas, mensagens, ligações, etiquetas e observações) e apagados.
                </p>
                {gruposDuplicados.length > 1 && (
                  confirmarUnir === "todos" ? (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-2.5 text-sm">
                      <span className="flex-1 min-w-[200px]">Unificar os {gruposDuplicados.length} grupos? Fica o contato marcado em cada um. Não dá para desfazer.</span>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmarUnir(null)} disabled={!!unindo}>Voltar</Button>
                      <Button size="sm" variant="destructive" onClick={() => unificarGrupos(gruposDuplicados, "todos")} disabled={!!unindo}>
                        {unindo === "todos" ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Merge className="w-4 h-4 mr-1.5" />} Unificar todos
                      </Button>
                    </div>
                  ) : (
                    <Button size="sm" variant="outline" className="self-start" onClick={() => setConfirmarUnir("todos")} disabled={!!unindo}>
                      <Merge className="w-4 h-4 mr-1.5" /> Unificar todos ({gruposDuplicados.length})
                    </Button>
                  )
                )}
                {gruposDuplicados.length === 0 ? (
                  <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Nenhum lead duplicado. 👍</div>
                ) : (
                  <div className="space-y-3">
                    {gruposDuplicados.map((g) => {
                      const fica = principalDoGrupo(g);
                      const nomeFica = g.leads.find((l: any) => l.id === fica)?.nome;
                      return (
                      <div key={g.chave} className="rounded-lg border p-3 space-y-1.5">
                        <div className="text-xs font-semibold text-muted-foreground">
                          {g.motivo} · {g.leads.length} leads
                        </div>
                        {g.leads.map((l: any) => (
                          <div key={l.id} className="flex flex-wrap items-center gap-2 text-sm">
                            <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                              <input
                                type="radio"
                                name={`fica-${g.chave}`}
                                className="h-4 w-4 accent-primary shrink-0"
                                checked={fica === l.id}
                                onChange={() => setPrincipalDe((m) => ({ ...m, [g.chave]: l.id }))}
                                aria-label={`Manter ${l.nome}`}
                              />
                              <span className="font-semibold">{l.nome}</span>
                              {fica === l.id && <span className="text-[10px] rounded bg-primary/10 text-primary px-1.5 py-0.5 font-semibold">fica</span>}
                            </label>
                            <span className="text-muted-foreground">{l.telefone}</span>
                            {l.status && <span className="text-xs rounded bg-muted px-1.5 py-0.5">{l.status}</span>}
                            {l.projeto_origem && <span className="text-xs text-muted-foreground">· {l.projeto_origem}</span>}
                            {l.created_at && <span className="text-xs text-muted-foreground">· desde {new Date(l.created_at).toLocaleDateString("pt-BR")}</span>}
                            <Button
                              variant="outline"
                              size="sm"
                              className="ml-auto h-8"
                              onClick={() => {
                                setVerDuplicados(false);
                                handleEditLead(l);
                              }}
                            >
                              Abrir
                            </Button>
                          </div>
                        ))}
                        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                          {confirmarUnir === g.chave ? (
                            <>
                              <span className="flex-1 min-w-[180px] text-xs text-muted-foreground">Fica <b>{nomeFica}</b>; {g.leads.length - 1} contato(s) serão juntados nele e apagados.</span>
                              <Button size="sm" variant="ghost" className="h-8" onClick={() => setConfirmarUnir(null)} disabled={!!unindo}>Voltar</Button>
                              <Button size="sm" variant="destructive" className="h-8" onClick={() => unificarGrupos([g], g.chave)} disabled={!!unindo}>
                                {unindo === g.chave ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Merge className="w-4 h-4 mr-1.5" />} Confirmar
                              </Button>
                            </>
                          ) : (
                            <Button size="sm" className="h-8" onClick={() => setConfirmarUnir(g.chave)} disabled={!!unindo}>
                              <Merge className="w-4 h-4 mr-1.5" /> Unificar
                            </Button>
                          )}
                        </div>
                      </div>
                      );
                    })}
                  </div>
                )}
              </DialogContent>
            </Dialog>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 w-full 2xl:w-auto">
          <div className="relative flex-1 min-w-0 2xl:flex-initial">
            <Search className="w-4 h-4 absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Buscar leads…"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-10 w-full 2xl:w-80"
            />
          </div>
          <Button
            variant="outline"
            onClick={() => setIsFiltersOpen(true)}
            className="relative w-full sm:w-auto shrink-0"
          >
            <Filter className="w-4 h-4 mr-2" />
            <span className="hidden sm:inline">Filtros</span>
            <span className="sm:hidden">Filtrar</span>
            {getActiveFiltersCount() > 0 && (<Badge variant="destructive" className="absolute -top-2 -right-2 min-w-[20px] h-5 px-1 text-xs flex items-center justify-center">{getActiveFiltersCount()}</Badge>)}</Button></div></div>

      {/* Stats Summary */}
      <div className="grid grid-cols-2 gap-4">
        <Card className="shadow-card">
          <CardContent className="p-3 lg:p-4">
            <div className="text-xl lg:text-2xl font-bold text-primary">
              {loading ? "..." : statsReais.total.toLocaleString()}
            </div>
            <div className="text-xs lg:text-sm text-muted-foreground">Total de Leads</div>
          </CardContent>
        </Card>
        <Card className="shadow-card">
          <CardContent className="p-3 lg:p-4">
            <div className="text-xl lg:text-2xl font-bold text-accent">
              {loading ? "..." : statsReais.novosHoje.toLocaleString()}
            </div>
            <div className="text-xs lg:text-sm text-muted-foreground">Novos Hoje</div>
          </CardContent>
        </Card>
      </div>

      {(<Card className="shadow-card">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserPlus className="w-5 h-5" />
            Gerenciamento de Leads
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {/* Mobile Cards View */}
          <div className="block lg:hidden">
            {loading ? (
              <div className="p-6 text-center text-muted-foreground">
                Carregando leads...
              </div>
            ) : filteredLeads.length === 0 ? (
              <div className="p-6 text-center text-muted-foreground">
                Nenhum lead encontrado
              </div>
            ) : (
              <div className="divide-y divide-border/60">
                {filteredLeads.slice(0, limiteCelular).map((lead) => {
                  const interesses = Array.from(new Set((lead.tags || []).filter((t: string) => t.startsWith("Interesse: ")).map((t: string) => t.replace("Interesse: ", "")).filter(Boolean)));
                  const outrasTags = (lead.tags || []).filter((t: string) => !t.startsWith("Interesse: "));
                  return (
                    <div key={lead.id} className="flex items-center gap-2.5 px-3 py-2.5 active:bg-muted/50">
                      <Checkbox
                        checked={selectedLeadsIds.includes(lead.id)}
                        onCheckedChange={() => handleToggleSelectLead(lead.id)}
                        className="h-4 w-4 min-w-[16px] min-h-[16px] shrink-0 rounded-sm"
                        aria-label={`Selecionar ${lead.nome}`}
                      />
                      <button type="button" className="flex items-center gap-2.5 flex-1 min-w-0 text-left" onClick={() => handleEditLead(lead)}>
                        <FotoLead leadId={lead.id} nome={lead.nome} tamanho={40} />
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-[15px] leading-snug text-foreground line-clamp-2 break-words" title={lead.nome}>{lead.displayNome}</div>
                          <div className="flex items-center gap-1.5 min-w-0 text-xs text-muted-foreground tabular-nums">
                            {lead.status && <Badge className={`${getStatusColor(lead.status)} text-[10px] px-1.5 py-0 shrink-0`}>{lead.status}</Badge>}
                            <span className="truncate">{lead.telefone || "sem telefone"}
                            {lead.origem ? ` · ${lead.origem}` : ""}
                            {lead.created_at ? ` · ${new Date(lead.created_at).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}` : ""}</span>
                          </div>
                          {((lead as any).projeto_origem || interesses.length > 0 || outrasTags.length > 0) && (
                            <div className="flex items-center gap-1 mt-1 min-w-0 overflow-hidden">
                              {(lead as any).projeto_origem && <span className="text-[10px] rounded bg-primary/10 text-primary px-1.5 py-0.5 truncate max-w-[60%]">{(lead as any).projeto_origem}</span>}
                              {interesses.slice(0, 1).map((t) => (
                                <span key={t} className="text-[10px] rounded bg-amber-400/15 px-1.5 py-0.5 truncate max-w-[45%]">{t}</span>
                              ))}
                              {outrasTags.slice(0, 2).map((t: string) => (
                                <span key={t} className="text-[10px] rounded bg-muted px-1.5 py-0.5 truncate max-w-[30%]">{t}</span>
                              ))}
                              {outrasTags.length > 2 && <span className="text-[10px] text-muted-foreground shrink-0">+{outrasTags.length - 2}</span>}
                            </div>
                          )}
                        </div>
                      </button>
                      {lead.telefone && (
                        <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0 text-emerald-600" onClick={() => handleWhatsApp(lead)} aria-label={`WhatsApp de ${lead.nome}`}>
                          <MessageCircle className="w-5 h-5" />
                        </Button>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label="Mais ações">
                            <MoreHorizontal className="w-4 h-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="z-50">
                          {lead.telefone && (
                            <DropdownMenuItem onClick={() => setConversaDe(lead)}>
                              <MessageSquareText className="w-4 h-4 mr-2" />
                              Ler a conversa
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem onClick={() => setLigacaoDe(lead)}>
                            <Phone className="w-4 h-4 mr-2" />
                            Registrar ligação
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => handleViewTimeline(lead)}>
                            <Clock className="w-4 h-4 mr-2" />
                            Histórico
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => handleEmail(lead)}>
                            <Mail className="w-4 h-4 mr-2" />
                            Email
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setNaEsteira([lead.id])}>
                            <Workflow className="w-4 h-4 mr-2" />
                            Colocar na esteira
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => handleEditLead(lead)}>
                            <Edit className="w-4 h-4 mr-2" />
                            Editar
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => handleDeleteLead(lead)} className="text-destructive">
                            <Trash2 className="w-4 h-4 mr-2" />
                            Excluir
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  );
                })}
                {filteredLeads.length > limiteCelular && (
                  <div className="p-3">
                    <Button variant="outline" className="w-full" onClick={() => setLimiteCelular((n) => n + 60)}>
                      Mostrar mais ({filteredLeads.length - limiteCelular} restantes)
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Desktop Table View */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full min-w-[800px]">
              <thead>
                <tr className="border-b border-border">
                  <th className="p-3 w-[40px]">
                    <div className="flex items-center justify-center">
                      <Checkbox
                        className="h-4 w-4 min-w-[16px] min-h-[16px] rounded-sm"
                        style={{ width: '16px', height: '16px' }}
                        checked={filteredLeads.length > 0 && selectedLeadsIds.length === filteredLeads.length}
                        onCheckedChange={(checked) => handleSelectAllLeads(checked as boolean)}
                      />
                    </div>
                  </th>
                  <th className="text-left p-3 font-medium text-muted-foreground">Nome</th>
                  <th className="text-left p-3 font-medium text-muted-foreground">Contato</th>
                  <th className="text-left p-3 font-medium text-muted-foreground">Origem</th>
                  <th className="text-left p-3 font-medium text-muted-foreground">Status</th>
                  <th className="text-left p-3 font-medium text-muted-foreground">Tags</th>
                  <th className="text-left p-3 font-medium text-muted-foreground">Interesse</th>
                  <th className="text-left p-3 font-medium text-muted-foreground">Cadastro</th>
                  <th className="text-left p-3 font-medium text-muted-foreground">Ações</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={9} className="p-6 text-center text-muted-foreground">
                      Carregando leads...
                    </td>
                  </tr>
                ) : filteredLeads.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-6 text-center text-muted-foreground">
                      Nenhum lead encontrado
                    </td>
                  </tr>
                ) : (
                  filteredLeads.map((lead) => (
                    <tr key={lead.id} className="border-b border-border hover:bg-muted/50 transition-colors">
                      <td className="p-3">
                        <div className="flex items-center justify-center">
                          <Checkbox
                            className="h-4 w-4 min-w-[16px] min-h-[16px] rounded-sm"
                            style={{ width: '16px', height: '16px' }}
                            checked={selectedLeadsIds.includes(lead.id)}
                            onCheckedChange={() => handleToggleSelectLead(lead.id)}
                          />
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="flex items-center gap-2 min-w-0">
                          <FotoLead leadId={lead.id} nome={lead.nome} tamanho={32} />
                          <div className="font-medium text-foreground min-w-0" title={lead.nome}>{lead.displayNome}</div>
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="space-y-1">
                          <div className="text-sm text-foreground">{lead.telefone || 'N/A'}</div>
                          <div className="text-sm text-muted-foreground truncate max-w-[150px]">{lead.email || 'N/A'}</div>
                        </div>
                      </td>
                      <td className="p-3">
                        <Badge variant="outline">{lead.origem || 'N/A'}</Badge>
                        {(lead as any).projeto_origem && (
                          <div className="mt-1 text-xs text-muted-foreground max-w-[220px]" title={`Projeto de origem: ${(lead as any).projeto_origem}`}>
                            <div className="truncate">Projeto: {(lead as any).projeto_origem}</div>
                          </div>
                        )}
                      </td>
                      <td className="p-3">
                        <Badge className={`${getStatusColor(lead.status)} text-xs`}>
                          {lead.status}
                        </Badge>
                      </td>

                      <td className="p-3">
                        <div className="flex flex-wrap gap-1 max-w-[120px]">
                          {lead.tags && lead.tags.length > 0 ? (
                            lead.tags.slice(0, 2).map((tag: string, index: number) => (
                              <Badge key={index} variant="secondary" className="text-xs">
                                {tag}
                              </Badge>
                            ))
                          ) : (
                            <span className="text-xs text-muted-foreground">-</span>
                          )}
                          {lead.tags && lead.tags.length > 2 && (
                            <Badge variant="secondary" className="text-xs">
                              +{lead.tags.length - 2}
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="flex flex-col gap-1 max-w-[180px]">
                          {(() => {
                            const tagInterests = (lead.tags || [])
                              .filter((t: string) => t.startsWith("Interesse: "))
                              .map((t: string) => t.replace("Interesse: ", ""));
                            const allInterests = Array.from(new Set(tagInterests.filter(Boolean)));

                            if (allInterests.length === 0) return <span className="text-sm text-foreground">N/A</span>;

                            return allInterests.map((interest, idx) => (
                              <div key={idx} className="text-sm text-foreground truncate" title={interest as string}>
                                {interest}
                              </div>
                            ));
                          })()}
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="text-sm text-muted-foreground">{new Date(lead.created_at).toLocaleDateString('pt-BR')}</div>
                      </td>
                      <td className="p-3">
                        <div className="flex gap-1">
                          
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleRegisterContact(lead)}
                            title="Registrar Contato"
                            className="bg-blue-100 hover:bg-blue-200 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border border-blue-200/50"
                          >
                            <PhoneOutgoing className="w-4 h-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleCreateTask(lead)}
                            title="Criar Lembrete"
                            className="text-orange-500 hover:text-orange-600 hover:bg-orange-50 dark:hover:bg-orange-950/30"
                          >
                            <CalendarPlus className="w-4 h-4" />
                          </Button>
                          {lead.telefone && (
                            <Button variant="ghost" size="sm" onClick={() => setConversaDe(lead)} title="Ler a conversa do WhatsApp aqui" className="text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30">
                              <MessageSquareText className="w-4 h-4" />
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleViewTimeline(lead)}
                            title="Ver Timeline"
                            className="bg-primary/5 hover:bg-primary/10 text-primary"
                          >
                            <Clock className="w-4 h-4" />
                          </Button>

                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="sm">
                                <MoreHorizontal className="w-4 h-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="z-50">
                              <DropdownMenuItem onClick={() => handleEmail(lead)}>
                                <Mail className="w-4 h-4 mr-2" />
                                Enviar Email
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => handleWhatsApp(lead)}>
                                <MessageCircle className="w-4 h-4 mr-2" />
                                WhatsApp
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setNaEsteira([lead.id])}>
                                <Workflow className="w-4 h-4 mr-2" />
                                Colocar na esteira
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => handleEditLead(lead)}>
                                <Edit className="w-4 h-4 mr-2" />
                                Editar
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => handleDeleteLead(lead)} className="text-destructive">
                                <Trash2 className="w-4 h-4 mr-2" />
                                Excluir
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>)}{/* Timeline Dialog */}
      <LeadTimeline
        leadId={selectedLead?.id}
        isOpen={isTimelineOpen}
        onClose={() => setIsTimelineOpen(false)}
      />

      {/* Email Composer Dialog */}
      <EmailComposer
        lead={selectedLead}
        isOpen={isEmailOpen}
        onClose={() => setIsEmailOpen(false)}
      />

      {/* Filters Dialog */}
      <LeadFilters
        isOpen={isFiltersOpen}
        onClose={() => setIsFiltersOpen(false)}
        onApplyFilters={applyFilters}
        activeFilters={activeFilters}
        availableTags={getAvailableTags()}
        availableOrigins={getAvailableOrigins()}
        availableStages={funnelStages.map(s => s.name)}
        availableProjectLabels={Array.from(new Set(leads.flatMap((l: any) => l.etiqueta_projeto || []))).sort((a: any, b: any) => String(a).localeCompare(String(b), "pt-BR")) as string[]}
      />

      <RegistrarLigacaoDialog lead={ligacaoDe} onFechar={() => setLigacaoDe(null)} />
      {/* Ler a conversa do WhatsApp do lead */}
      <Dialog open={!!conversaDe} onOpenChange={(v) => !v && setConversaDe(null)}>
        <DialogContent className="w-[96vw] max-w-[640px] max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {conversaDe && <FotoLead leadId={conversaDe.id} nome={conversaDe.nome} tamanho={32} />}
              <span className="truncate">{conversaDe?.nome}</span>
              {conversaDe?.status && <Badge className={`${getStatusColor(conversaDe.status)} text-xs`}>{conversaDe.status}</Badge>}
            </DialogTitle>
          </DialogHeader>
          {conversaDe && <ConversaWhatsApp leadId={conversaDe.id} telefone={conversaDe.telefone} nome={conversaDe.nome} autoLer alto />}
        </DialogContent>
      </Dialog>

      {/* Edit Lead Dialog */}
      <Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen}>
        <DialogContent className="w-[95vw] max-w-[500px] max-h-[90vh] overflow-y-auto mx-auto">
          <DialogHeader>
            <DialogTitle>Editar Lead</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="edit-nome">Nome *</Label>
              <Input
                id="edit-nome"
                value={editLead.nome}
                onChange={(e) => setEditLead({ ...editLead, nome: e.target.value })}
                placeholder="Nome completo"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-telefone">Telefone *</Label>
              <Input
                id="edit-telefone"
                value={editLead.telefone}
                onChange={(e) => {
                  const formatted = formatPhone(e.target.value);
                  setEditLead({ ...editLead, telefone: formatted });
                }}
                placeholder="(11) 99999-9999"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-email">Email *</Label>
              <Input
                id="edit-email"
                type="email"
                value={editLead.email}
                onChange={(e) => setEditLead({ ...editLead, email: e.target.value })}
                placeholder="seuemail@inmovya.com"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-origem">Origem</Label>
              <Input
                id="edit-origem"
                value={editLead.origem}
                onChange={(e) => setEditLead({ ...editLead, origem: e.target.value })}
                placeholder="Ex: Facebook, Indicação, Google..."
              />
            </div>

            {/* Novos Campos Opcionais - Edição */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="edit-renda">Renda Mensal (Opcional)</Label>
                <Input
                  id="edit-renda"
                  value={editLead.renda}
                  onChange={(e) => {
                    const formatted = formatCurrency(e.target.value);
                    setEditLead({ ...editLead, renda: formatted });
                  }}
                  placeholder="Ex: R$ 5.000,00"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="edit-profissao">Profissão (Opcional)</Label>
                <Input
                  id="edit-profissao"
                  value={editLead.profissao}
                  onChange={(e) => setEditLead({ ...editLead, profissao: e.target.value })}
                  placeholder="Ex: Médico"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="edit-status">Etapa do Funil</Label>
              <Select value={editLead.status} onValueChange={(value) => setEditLead({ ...editLead, status: value })}>
                <SelectTrigger>
                  <SelectValue placeholder="Selecione a etapa" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Nenhuma">Nenhuma</SelectItem>
                  {funnelStages.map(stage => (
                    <SelectItem key={`edit-${stage.id}`} value={stage.name}>
                      {stage.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="edit-entrada">Possui Entrada? (Opcional)</Label>
              <div className="flex gap-2">
                <Select value={editLead.possuiEntrada} onValueChange={(value) => setEditLead({ ...editLead, possuiEntrada: value })}>
                  <SelectTrigger className="w-[140px]">
                    <SelectValue placeholder="Selecione…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="sim">Sim</SelectItem>
                    <SelectItem value="nao">Não</SelectItem>
                  </SelectContent>
                </Select>

                {editLead.possuiEntrada === 'sim' && (
                  <Input
                    placeholder="Valor (R$)"
                    value={editLead.valorEntrada}
                    onChange={(e) => {
                      const formatted = formatCurrency(e.target.value);
                      setEditLead({ ...editLead, valorEntrada: formatted });
                    }}
                    className="flex-1"
                  />
                )}
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-projeto_origem">Projeto de origem</Label>
              <ProjetoOrigemInput
                id="edit-projeto_origem"
                value={editLead.projeto_origem}
                onChange={(v) => setEditLead({ ...editLead, projeto_origem: v })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-observacoes">Observações</Label>
              <Textarea
                id="edit-observacoes"
                value={editLead.observacoes}
                onChange={(e) => setEditLead({ ...editLead, observacoes: e.target.value })}
                placeholder="Observações adicionais…"
                rows={3}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-tags">Tags/Etiquetas</Label>
              <Input
                id="edit-tags"
                value={editLead.tagsRaw !== undefined ? editLead.tagsRaw : editLead.tags.join(', ')}
                onChange={(e) => {
                  const val = e.target.value;
                  const tagsArray = val.split(',').map(tag => tag.trim()).filter(tag => tag);
                  setEditLead({ ...editLead, tags: tagsArray, tagsRaw: val });
                }}
                placeholder="Digite as tags separadas por vírgula"
              />
              <div className="text-xs text-muted-foreground">
                Separe múltiplas tags com vírgula. Ex: vip, interessado, follow-up
              </div>
              {editLead.tags.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-2">
                  {editLead.tags.map((tag, index) => (
                    <Badge key={index} variant="secondary" className="text-xs">
                      {tag}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
            <div className="flex gap-2 pt-4">
              <Button onClick={confirmEdit} className="flex-1">
                Salvar Alterações
              </Button>
              <Button variant="outline" onClick={() => setIsEditDialogOpen(false)} className="flex-1">
                Cancelar
              </Button>
            </div>

            {/* Ações Rápidas */}
            <div className="border-t pt-4 mt-4">
              <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 block">
                Ações Rápidas
              </Label>
              <div className="flex flex-col gap-2">
                <Button
                  variant="outline"
                  className="w-full justify-start text-green-600 hover:text-green-700 hover:bg-green-50 dark:hover:bg-green-900/20 border-green-200"
                  onClick={() => handleWhatsApp(selectedLead)}
                >
                  <MessageCircle className="w-4 h-4 mr-2" />
                  WhatsApp
                </Button>
                <Button
                  variant="outline"
                  className="w-full justify-start text-blue-600 hover:text-blue-700 hover:bg-blue-50 dark:hover:bg-blue-900/20 border-blue-200"
                  onClick={() => handleEmail(selectedLead)}
                >
                  <Mail className="w-4 h-4 mr-2" />
                  Email
                </Button>
                <Button variant="outline" className="w-full justify-start" onClick={() => setNaEsteira([selectedLead.id])}>
                  <Workflow className="w-4 h-4 mr-2" />
                  Colocar na esteira
                </Button>
              </div>
              <RastroEsteira lead={selectedLead} />
              {selectedLead?.id && <ConversaWhatsApp leadId={selectedLead.id} telefone={selectedLead.telefone} nome={selectedLead.nome} />}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmar Exclusão</AlertDialogTitle>
            <AlertDialogDescription>
              Tem certeza que deseja excluir o lead <strong>{selectedLead?.nome}</strong>?
              Esta ação não pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setIsDeleteDialogOpen(false)}>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-destructive hover:bg-destructive/90">
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog
        open={isBulkTagDialogOpen}
        onOpenChange={open => {
          setIsBulkTagDialogOpen(open);
          if (!open && !isBulkTagging) {
            setBulkTagsRaw("");
            setBulkSelectedTags([]);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Adicionar etiquetas em massa</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              As etiquetas serão adicionadas aos {selectedLeadsIds.length} leads selecionados sem remover as atuais.
            </p>
            <div className="space-y-2">
              <Label>Etiquetas existentes</Label>
              {getAvailableTags().length > 0 ? (
                <div className="max-h-48 space-y-2 overflow-y-auto rounded-md border p-3">
                  {getAvailableTags().map(tag => (
                    <label key={tag} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 hover:bg-muted">
                      <Checkbox
                        checked={bulkSelectedTags.includes(tag)}
                        onCheckedChange={checked => {
                          setBulkSelectedTags(current => checked
                            ? Array.from(new Set([...current, tag]))
                            : current.filter(item => item !== tag));
                        }}
                      />
                      <span className="text-sm">{tag}</span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
                  Nenhuma etiqueta existente. Crie uma nova abaixo.
                </p>
              )}
              {bulkSelectedTags.length > 0 && (
                <p className="text-xs text-primary">{bulkSelectedTags.length} etiqueta(s) existente(s) selecionada(s).</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="bulk-lead-tags">Criar novas etiquetas</Label>
              <Input
                id="bulk-lead-tags"
                value={bulkTagsRaw}
                onChange={event => setBulkTagsRaw(event.target.value)}
                placeholder="Ex: prioridade, retorno"
                onKeyDown={event => {
                  if (event.key === 'Enter' && !isBulkTagging) handleBulkAddTags();
                }}
              />
              <p className="text-xs text-muted-foreground">Separe várias etiquetas com vírgulas.</p>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setIsBulkTagDialogOpen(false)} disabled={isBulkTagging}>
                Cancelar
              </Button>
              <Button onClick={handleBulkAddTags} disabled={isBulkTagging || (!bulkTagsRaw.trim() && bulkSelectedTags.length === 0)}>
                {isBulkTagging && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Aplicar etiquetas
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Bulk Delete Confirmation Dialog */}
      <AlertDialog open={isBulkDeleteDialogOpen} onOpenChange={setIsBulkDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmar Exclusão em Massa</AlertDialogTitle>
            <AlertDialogDescription>
              Tem certeza que deseja excluir <strong>{selectedLeadsIds.length}</strong> leads selecionados?
              Esta ação não pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setIsBulkDeleteDialogOpen(false)}>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={confirmBulkDelete} className="bg-destructive hover:bg-destructive/90">
              Excluir Selecionados
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      





      {/* Task Dialog */}
      {selectedLeadForTask && (
        <TaskDialog
          isOpen={isTaskDialogOpen}
          onClose={() => setIsTaskDialogOpen(false)}
          lead={selectedLeadForTask}
        />
      )}

      {/* Import Help Dialog */}
      <Dialog open={isImportHelpOpen} onOpenChange={setIsImportHelpOpen}>
        <DialogContent className="sm:max-w-[600px]">
          <DialogHeader>
            <DialogTitle>Instruções de Importação</DialogTitle>
          </DialogHeader>
          <div className="bg-amber-50 dark:bg-amber-900/20 p-4 rounded-md text-sm text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800/30">
            <h5 className="font-semibold mb-2 flex items-center gap-2">
              <span className="text-xl">📢</span> Formatação da Planilha
            </h5>
            <p className="mb-3">Sua planilha pode conter as seguintes colunas (o sistema detecta automaticamente):</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 mb-3">
              <ul className="list-disc list-inside space-y-1 text-xs font-medium opacity-90">
                <li><strong>Nome</strong> * (obrigatório)</li>
                <li><strong>Telefone/Celular</strong> *</li>
                <li><strong>Email</strong></li>
                <li><strong>Origem</strong></li>
                <li><strong>Renda/Renda Mensal</strong></li>
                <li><strong>Profissão</strong></li>
              </ul>
              <ul className="list-disc list-inside space-y-1 text-xs font-medium opacity-90">
                <li><strong>Entrada</strong> (Sim/Não)</li>
                <li><strong>Valor Entrada</strong></li>
                <li><strong>Interesse</strong></li>
                <li><strong>Observações</strong></li>
                <li><strong>Tags</strong> (separadas por vírgula)</li>
              </ul>
            </div>
            <div className="space-y-2 text-xs opacity-80 border-t border-amber-200/50 pt-3">
              <p><strong>* Requisito:</strong> Pelo menos Nome OU Telefone deve estar preenchido.</p>
              <p>💡 <strong>Entrada:</strong> Pode ser "Sim/Não" em uma coluna e o valor (ex: 50000) em outra coluna "Valor Entrada", ou tudo junto na mesma coluna (ex: "Sim - R$ 50.000"). O sistema detecta automaticamente colunas adjacentes.</p>
              <p>💰 <strong>Valores:</strong> Renda e Valor Entrada são formatados automaticamente para R$ XX.XXX (ex: 50000 vira R$ 50.000,00).</p>
            </div>
          </div>
          <div className="flex justify-end pt-2">
            <Button onClick={() => setIsImportHelpOpen(false)}>Entendi</Button>
          </div>
        </DialogContent>
      </Dialog>


    </div >
  );
}















