// Barra de navegação de baixo, só no celular: as telas do dia a dia num toque + "Mais" abre o menu.
import { Briefcase, Calendar, Home, Menu, Users } from "lucide-react";
import { useSidebar } from "@/components/ui/sidebar";

const ITENS = [
  { id: "arena", label: "Hoje", icon: Home },
  { id: "leads", label: "Leads", icon: Users },
  { id: "negocios", label: "Negócios", icon: Briefcase },
  { id: "agenda", label: "Agenda", icon: Calendar },
];

export function BarraMobile({ ativo, onIr }: { ativo: string; onIr: (m: string) => void }) {
  const { setOpenMobile } = useSidebar();
  const naLista = ITENS.some((i) => i.id === ativo);
  return (
    <nav
      className="md:hidden fixed inset-x-0 bottom-0 z-40 border-t bg-card/90 backdrop-blur-xl supports-[backdrop-filter]:bg-card/75 pb-[env(safe-area-inset-bottom)] print:hidden"
      aria-label="Navegação principal"
    >
      <div className="grid grid-cols-5 h-16">
        {ITENS.map(({ id, label, icon: Icon }) => {
          const sel = ativo === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onIr(id)}
              aria-current={sel ? "page" : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${sel ? "text-primary" : "text-muted-foreground"}`}
            >
              <span className={`flex items-center justify-center h-7 w-12 rounded-full transition-colors ${sel ? "bg-primary/15" : ""}`}>
                <Icon className="w-5 h-5" />
              </span>
              {label}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setOpenMobile(true)}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${!naLista ? "text-primary" : "text-muted-foreground"}`}
        >
          <span className={`flex items-center justify-center h-7 w-12 rounded-full ${!naLista ? "bg-primary/15" : ""}`}>
            <Menu className="w-5 h-5" />
          </span>
          Mais
        </button>
      </div>
    </nav>
  );
}
