// Painel "Terminaram a esteira": os leads que acabaram a esteira (Lista fria) esperando a sua decisão —
// excluir ou mandar para uma etiqueta. Um por vez ou vários de uma vez.
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ChevronDown, Flag } from "lucide-react";
import { FotoLead } from "@/components/FotoLead";
import { DefinirEtiquetaDialog, type LeadMini } from "@/components/DefinirEtiquetaDialog";
import type { Lead } from "@/context/LeadsContext";

const quando = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const dias = Math.floor((Date.now() - d.getTime()) / 86400000);
  return dias <= 0 ? "hoje" : dias === 1 ? "ontem" : `há ${dias} dias`;
};

export function FimDaEsteira({ leads, aoMudar }: { leads: Lead[]; aoMudar: () => void }) {
  const fila = useMemo(
    () =>
      leads
        .filter((l) => String(l.status || "").trim().toLowerCase() === "lista fria" && !(l as any).esteira_id)
        .sort((a, b) => String((b as any).esteira_ultimo_envio || b.ultimo_contato || "").localeCompare(String((a as any).esteira_ultimo_envio || a.ultimo_contato || ""))),
    [leads]
  );
  const [aberto, setAberto] = useState(true);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [decidir, setDecidir] = useState<LeadMini[] | null>(null);
  if (!fila.length) return null;

  const mini = (l: Lead): LeadMini => ({ id: l.id, nome: l.nome, telefone: l.telefone, tags: l.tags || [] });
  const selecionados = fila.filter((l) => marcados.has(l.id));
  const todos = selecionados.length === fila.length;
  const alternar = (id: string) =>
    setMarcados((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <section className="rounded-xl border-2 border-sky-300/70 bg-sky-50/60 dark:bg-sky-950/30 dark:border-sky-800" aria-label="Leads que terminaram a esteira">
      <button type="button" onClick={() => setAberto((v) => !v)} aria-expanded={aberto} className="flex w-full items-center gap-2 px-3 py-2.5 text-left">
        <Flag className="w-4 h-4 text-sky-600 shrink-0" />
        <span className="flex-1 min-w-0">
          <span className="font-semibold">Terminaram a esteira</span>{" "}
          <span className="rounded-full bg-sky-600 text-white px-2 py-0.5 text-xs font-bold tabular-nums">{fila.length}</span>
          <span className="block text-xs text-muted-foreground">Decida o que fazer: excluir ou mandar para uma etiqueta.</span>
        </span>
        <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform ${aberto ? "rotate-180" : ""}`} />
      </button>
      {aberto && (
        <div className="px-3 pb-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
              <Checkbox checked={todos} onCheckedChange={() => setMarcados(todos ? new Set() : new Set(fila.map((l) => l.id)))} aria-label="Selecionar todos" />
              Selecionar todos
            </label>
            {selecionados.length > 0 && (
              <Button size="sm" className="h-8 rounded-full ml-auto" onClick={() => setDecidir(selecionados.map(mini))}>
                Decidir {selecionados.length} selecionado(s)
              </Button>
            )}
          </div>
          <ul className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
            {fila.map((l) => (
              <li key={l.id} className="flex items-center gap-2.5 rounded-lg border bg-background/80 px-2.5 py-2">
                <Checkbox checked={marcados.has(l.id)} onCheckedChange={() => alternar(l.id)} aria-label={`Selecionar ${l.nome}`} />
                <FotoLead leadId={l.id} nome={l.nome} tamanho={32} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium truncate">{l.nome}</span>
                  <span className="block text-[11px] text-muted-foreground truncate">
                    {[quando((l as any).esteira_ultimo_envio || l.ultimo_contato), ...(l.tags || []).slice(0, 3)].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <Button size="sm" variant="outline" className="h-8 rounded-full shrink-0" onClick={() => setDecidir([mini(l)])}>
                  Decidir
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <DefinirEtiquetaDialog
        leads={decidir}
        onOpenChange={(v) => !v && setDecidir(null)}
        aoConcluir={() => {
          setMarcados(new Set());
          aoMudar();
        }}
      />
    </section>
  );
}
