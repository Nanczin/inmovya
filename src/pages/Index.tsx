import { useState, useEffect, lazy, Suspense, type ReactNode } from "react";
import { AvisoNovaVersaoScale } from "@/components/configuracoes/ExtensaoScale";
import { useLocation, useNavigate } from "react-router-dom";
import { PonteScale } from "@/components/PonteScale";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { LogOut } from "lucide-react";
import { AppSidebar } from "@/components/AppSidebar";
import { Header } from "@/components/Header";
import { EsteiraEmAndamento } from "@/components/esteiras/EsteiraEmAndamento";
import { SincronizarFotos } from "@/components/SincronizarFotos";
import { DecisaoWhatsApp } from "@/components/DecisaoWhatsApp";
import { RespostasWhatsApp } from "@/components/esteiras/RespostasWhatsApp";
import { NotaEtapaWhatsApp } from "@/components/NotaEtapaWhatsApp";
import { SincronizacaoWhatsApp } from "@/components/SincronizacaoWhatsApp";
import { AcaoAoVivo } from "@/components/HistoricoAcoesModule";
import { BarraMobile } from "@/components/BarraMobile";
import { ConversasModule } from "@/components/ConversasModule";
import { IAAutomatica } from "@/components/InmovyaIAModule";
import { Copiloto } from "@/components/Copiloto";
import { ArenaModule } from "@/components/ArenaModule";
import { MetasDoDia } from "@/components/arena/MetasDoDia";
import { TaskViewDialog } from "@/components/dialogs/TaskViewDialog";
import { LembretesPopup } from "@/components/LembretesPopup";
import { AgendadorEnvios } from "@/components/AgendarEnvio";
import { avisarInmovyaPronto } from "@/components/SplashInmovya";

// Telas carregadas sob demanda: o Inmovya abre mais rápido. Depois de abrir, elas são baixadas em segundo plano,
// então trocar de tela continua instantâneo.
import { AvisoInstalarCelular } from "@/components/InstalarApp";
const LeadsModule = lazy(() => import("@/components/LeadsModule").then((x) => ({ default: x.LeadsModule })));
const GmailSystemModule = lazy(() => import("@/components/GmailSystemModule").then((x) => ({ default: x.GmailSystemModule })));
const MailingModule = lazy(() => import("@/components/MailingModule").then((x) => ({ default: x.MailingModule })));
const LigacoesModule = lazy(() => import("@/components/LigacoesModule").then((x) => ({ default: x.LigacoesModule })));
const RelatoriosModule = lazy(() => import("@/components/RelatoriosModule").then((x) => ({ default: x.RelatoriosModule })));
const ConfiguracoesModule = lazy(() => import("@/components/ConfiguracoesModule").then((x) => ({ default: x.ConfiguracoesModule })));
const AgendaModule = lazy(() => import("@/components/AgendaModule").then((x) => ({ default: x.AgendaModule })));
const NegociosModule = lazy(() => import("@/components/NegociosModule").then((x) => ({ default: x.NegociosModule })));
const FilaWhatsAppModule = lazy(() => import("@/components/FilaWhatsAppModule").then((x) => ({ default: x.FilaWhatsAppModule })));
const OPlanoModule = lazy(() => import("@/components/OPlanoModule").then((x) => ({ default: x.OPlanoModule })));
const HistoricoAcoesModule = lazy(() => import("@/components/HistoricoAcoesModule").then((x) => ({ default: x.HistoricoAcoesModule })));
const InmovyaIAModule = lazy(() => import("@/components/InmovyaIAModule").then((x) => ({ default: x.InmovyaIAModule })));
const ApresentacaoImovelModule = lazy(() => import("@/components/ApresentacaoImovelModule").then((x) => ({ default: x.ApresentacaoImovelModule })));
const FluxoObraModule = lazy(() => import("@/components/FluxoObraModule").then((x) => ({ default: x.FluxoObraModule })));
const EsteirasModule = lazy(() => import("@/components/EsteirasModule").then((x) => ({ default: x.EsteirasModule })));
// Oferta Ativa: as listas (antigo Mailing) e as ligações numa tela só, em duas abas
function OfertaAtiva({
  abaInicial,
  aba,
  setAba,
  listas,
  ligar,
}: {
  abaInicial: "ligar" | "listas";
  aba: "ligar" | "listas";
  setAba: (a: "ligar" | "listas") => void;
  listas: ReactNode;
  ligar: ReactNode;
}) {
  useEffect(() => {
    setAba(abaInicial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abaInicial]);
  const botao = (id: "ligar" | "listas", rotulo: string) => (
    <button
      type="button"
      onClick={() => setAba(id)}
      className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${aba === id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
      aria-pressed={aba === id}
    >
      {rotulo}
    </button>
  );
  return (
    <div className="space-y-4">
      <div className="inline-flex items-center gap-1 rounded-full border bg-card p-1">
        {botao("ligar", "Ligar")}
        {botao("listas", "Listas e importação")}
      </div>
      <div className={aba === "ligar" ? "" : "hidden"}>{ligar}</div>
      {aba === "listas" && listas}
    </div>
  );
}

const preCarregarTelas = () => {
  const telas = [
    () => import("@/components/LeadsModule"),
    () => import("@/components/NegociosModule"),
    () => import("@/components/EsteirasModule"),
    () => import("@/components/OPlanoModule"),
    () => import("@/components/FilaWhatsAppModule"),
    () => import("@/components/LigacoesModule"),
    () => import("@/components/AgendaModule"),
    () => import("@/components/RelatoriosModule"),
    () => import("@/components/MailingModule"),
    () => import("@/components/GmailSystemModule"),
    () => import("@/components/ConfiguracoesModule"),
  ];
  telas.forEach((t, i) => window.setTimeout(() => t().catch(() => {}), 600 + i * 250));
};

const Index = () => {
  // envio da esteira interrompido por recarregar a página: abre direto em Esteiras para continuar
  const [activeModule, setActiveModule] = useState(() => {
    try {
      const r = JSON.parse(localStorage.getItem("inmovya_esteira_rodada") || "null");
      if (r && r.dia === new Date().toLocaleDateString("pt-BR") && Array.isArray(r.ids) && r.ids.length) return "esteiras";
    } catch {
      /* ignore */
    }
    return "arena";
  });
  const [navigationParams, setNavigationParams] = useState<any>(null);
  // o cartão do WhatsApp pediu para rodar o dia da esteira de um lead: abre Esteiras (que faz o envio)
  useEffect(() => {
    const ir = () => setActiveModule("esteiras");
    window.addEventListener("INMOVYA_EXECUTAR_DIA", ir);
    return () => window.removeEventListener("INMOVYA_EXECUTAR_DIA", ir);
  }, []);
  // corrigir a apresentação de um envio agendado: abre a Apresentação de imóvel com ela
  useEffect(() => {
    const ir = (e: Event) => { setNavigationParams({ envioId: (e as CustomEvent).detail?.envioId }); setActiveModule("apresentacao"); setNavKey((k: number) => k + 1); };
    window.addEventListener("inmovya:editar-apresentacao", ir);
    return () => window.removeEventListener("inmovya:editar-apresentacao", ir);
  }, []);
  const [globalViewTaskId, setGlobalViewTaskId] = useState<string | null>(null);
  const { user, loading, signOut } = useAuth();
  // terminou de carregar: a abertura animada pode abrir a tela
  useEffect(() => {
    if (!loading) {
      avisarInmovyaPronto();
      preCarregarTelas();
    }
  }, [loading]);
  const navigate = useNavigate();
  const location = useLocation();
  // muda a cada link direto, para a tela abrir de novo já no lugar certo
  const [navKey, setNavKey] = useState(0);

  // Links diretos: /leads?lead=ID · /negocios?coluna=p2 · /esteiras?esteira=ID · /ligacoes · /relatorios?registrar=1 · /agenda
  useEffect(() => {
    const seg = location.pathname.replace(/^\/+/, "").split("/")[0];
    const modulos: Record<string, string> = { leads: "leads", negocios: "negocios", esteiras: "esteiras", piloto: "arena", ligacoes: "ligacoes", relatorios: "relatorios", agenda: "agenda", hoje: "arena", conversas: "conversas", configuracoes: "settings", apresentacao: "apresentacao", historico: "historico", fluxo: "fluxo" };
    const mod = modulos[seg];
    if (!mod) return;
    const p = new URLSearchParams(location.search);
    setActiveModule(mod);
    setNavigationParams({
      id: p.get("lead") || p.get("compromisso") || undefined,
      coluna: p.get("coluna") || undefined,
      esteira: p.get("esteira") || undefined,
      registrar: p.has("registrar"),
    });
    setNavKey((k) => k + 1);
  }, [location.key, location.pathname, location.search]);

    useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const taskId = params.get('taskId');
    const leadId = params.get('leadId');

    if (taskId) {
      setGlobalViewTaskId(taskId);
      window.history.replaceState({}, '', '/');
    } else if (leadId) {
      setActiveModule('leads');
      setNavigationParams({ id: leadId });
      window.history.replaceState({}, '', '/');
    }
  }, []);

  // Redirect to auth if not logged in
  useEffect(() => {
    if (!loading && !user) {
      navigate('/auth');
    }
  }, [user, loading, navigate]);

  const [abaOferta, setAbaOferta] = useState<"ligar" | "listas">("ligar");
  const handleNavigation = (module: string, params?: any) => {
    if (module === 'view-task') {
      setGlobalViewTaskId(params?.id);
      return;
    }
    setActiveModule(module);
    if (params) {
      setNavigationParams(params);
    }
  };

  // Show loading or auth check
  // carregando: a abertura animada (SplashInmovya) cobre a tela; aqui só o fundo escuro dela
  if (loading) {
    return <div className="min-h-screen" style={{ background: "linear-gradient(160deg,#013459,#011a2e)" }} />;
  }

  // Show login prompt if not authenticated
  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center space-y-4">
          <h1 className="text-3xl font-bold">Inmovya</h1>
          <p className="text-muted-foreground">Sistema de Gestão Imobiliária</p>
          <Button onClick={() => navigate('/auth')}>
            Fazer Login
          </Button>
        </div>
      </div>
    );
  }

  const renderModule = () => {
    switch (activeModule) {
      case "dashboard": // o Início virou a tela Hoje
        return <ArenaModule onIr={handleNavigation} />;
      case "agenda":
        return <AgendaModule initialTaskId={navigationParams?.id} />;
      case "leads":
        return <LeadsModule key={navKey} initialLeadId={navigationParams?.id} />;
      case "email-marketing":
        return <GmailSystemModule />;
      case "negocios":
        return <NegociosModule key={navKey} onNavigate={handleNavigation} initialColuna={navigationParams?.coluna} />;
      case "esteiras":
        return <EsteirasModule key={navKey} initialEsteiraId={navigationParams?.esteira} />;
      case "whatsapp":
        return <FilaWhatsAppModule onIr={handleNavigation} />;
      case "o-plano":
        return <OPlanoModule onIr={handleNavigation} />;
      case "mailing": // Mailing e Ligações agora são uma tela só: Oferta Ativa
      case "ligacoes":
        return (
          <OfertaAtiva
            key={activeModule}
            abaInicial={activeModule === "mailing" ? "listas" : "ligar"}
            listas={<MailingModule onModuleChange={(m) => (m === "ligacoes" ? setAbaOferta("ligar") : setActiveModule(m))} />}
            ligar={<LigacoesModule />}
            aba={abaOferta}
            setAba={setAbaOferta}
          />
        );
      case "funil": // o funil agora fica dentro de Relatórios
      case "relatorios":
        return <RelatoriosModule key={navKey} abrirRegistrar={!!navigationParams?.registrar} />;
      case "arena":
        return <ArenaModule onIr={handleNavigation} />;
      case "fluxo":
        return <FluxoObraModule />;
      case "apresentacao":
        return <ApresentacaoImovelModule key={navKey} linkInicial={navigationParams?.link} leadIdInicial={navigationParams?.leadId} envioIdInicial={navigationParams?.envioId} />;
      case "ia":
        return <InmovyaIAModule onIr={handleNavigation} />;
      case "historico":
        return <HistoricoAcoesModule onIr={handleNavigation} />;
      case "conversas":
        return <ConversasModule onIr={handleNavigation} />;
      case "openwa":
      case "settings":
        return <ConfiguracoesModule />;
      default:
        return <ArenaModule onIr={handleNavigation} />;
    }
  };

  return (
    <SidebarProvider>
      <PonteScale />
      <div className="min-h-screen flex w-full bg-background">
        <AppSidebar
          activeModule={activeModule}
          onModuleChange={(m) => {
            // pelo menu, Esteiras abre com todas as colunas (o filtro é só quando vem do botão do Negócios)
            try {
              sessionStorage.removeItem("inmovya_esteira_coluna");
            } catch {
              /* ignore */
            }
            setActiveModule(m);
            setNavigationParams(null);
            // saiu de um link direto pelo menu: a barra de endereço volta para o início
            if (location.pathname !== "/") navigate("/", { replace: true });
          }}
        />

        <div className="flex-1 flex flex-col overflow-x-clip min-w-0">


          <Header activeModule={activeModule} onNavigate={handleNavigation} />
          <AvisoInstalarCelular />

          <main className="flex-1 overflow-auto">
            <div className="h-full p-3 sm:p-4 md:p-6 pb-[calc(var(--barra-mobile,0px)+6rem)] md:pb-24">
              <AvisoNovaVersaoScale />
              <Suspense
                fallback={
                  <div className="flex h-40 items-center justify-center" aria-label="Abrindo">
                    <div className="h-7 w-7 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-primary" />
                  </div>
                }
              >
                {/* key = tela atual: a cada troca de aba a tela entra com animação */}
                <div key={activeModule} className="troca-tela">
                  {renderModule()}
                </div>
              </Suspense>
            </div>
          </main>
          <BarraMobile ativo={activeModule} onIr={(m) => handleNavigation(m)} />
        </div>
      </div>
    <TaskViewDialog taskId={globalViewTaskId} onClose={() => setGlobalViewTaskId(null)} />
    <LembretesPopup
      onVerTarefa={(id) => setGlobalViewTaskId(id)}
      onVerLead={(id) => { setActiveModule("leads"); setNavigationParams({ id }); }}
    />
    <MetasDoDia onAbrirArena={() => setActiveModule("arena")} />
    <RespostasWhatsApp />
    <SincronizacaoWhatsApp />
    <NotaEtapaWhatsApp />
    <IAAutomatica />
    <Copiloto onIr={handleNavigation} />
    <AgendadorEnvios />
    {activeModule !== "historico" && <AcaoAoVivo onAbrir={() => setActiveModule("historico")} />}
    <SincronizarFotos />
    <DecisaoWhatsApp />
    {activeModule !== "esteiras" && <EsteiraEmAndamento onAbrir={() => setActiveModule("esteiras")} />}
    </SidebarProvider>
  );
};

export default Index;





