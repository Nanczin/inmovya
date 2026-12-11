// "O WhatsApp não carregou": em vez de criar o pedido sem as conversas em silêncio, mostra o motivo e
// deixa o Estevão escolher entre tentar de novo ou gerar mesmo assim (o computador completa depois).
import { useEffect, useRef, useState } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { registrarDecisaoWhatsApp, type DecisaoWA, type ProntidaoWA } from "@/lib/oPlano";

export function DecisaoWhatsApp() {
  const [estado, setEstado] = useState<ProntidaoWA | null>(null);
  const responder = useRef<((d: DecisaoWA) => void) | null>(null);

  useEffect(
    () =>
      registrarDecisaoWhatsApp(
        (e) =>
          new Promise<DecisaoWA>((res) => {
            responder.current = res;
            setEstado(e);
          })
      ),
    []
  );

  const escolher = (d: DecisaoWA) => {
    responder.current?.(d);
    responder.current = null;
    setEstado(null);
  };

  return (
    <AlertDialog open={!!estado} onOpenChange={(v) => !v && escolher("cancelar")}>
      <AlertDialogContent className="max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0" />
            {estado?.texto}
          </AlertDialogTitle>
          <AlertDialogDescription className="space-y-2">
            {estado?.parcial ? (
              <span className="block">
                Esperei o WhatsApp e tentei de novo, mas {estado.parcial.total - estado.parcial.lidos} conversas não carregaram
                {estado.parcial.faltam.length ? ` (${estado.parcial.faltam.slice(0, 6).join(", ")}${estado.parcial.faltam.length > 6 ? "…" : ""})` : ""}. Se gerar agora, o plano sai sem esses leads.
              </span>
            ) : (
              <span className="block">Esperei 30 segundos e não consegui ler as conversas do WhatsApp. Sem elas, o plano sai sem mensagens prontas.</span>
            )}
            <span className="block font-medium text-foreground">Como resolver: {estado?.dica}</span>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="flex-col sm:flex-row gap-2">
          <Button variant="ghost" onClick={() => escolher("cancelar")}>
            Cancelar
          </Button>
          <Button
            variant="outline"
            onClick={() => escolher("gerar")}
            title={estado?.parcial ? "O pedido é criado agora só com as conversas que foram lidas" : "O pedido é criado agora e o Inmovya aberto no computador completa com as conversas assim que o WhatsApp carregar"}
          >
            {estado?.parcial ? "Gerar com o que foi lido" : "Gerar mesmo assim, sem WhatsApp"}
          </Button>
          <Button onClick={() => escolher("tentar")} className="gap-1.5">
            <RotateCcw className="w-4 h-4" /> Tentar de novo
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
