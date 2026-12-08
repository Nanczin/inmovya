// "Instalar o Inmovya como app": botão no menu do usuário + aviso no celular (uma vez, dá para fechar).
import { useEffect, useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Download, Share, MoreVertical, PlusSquare, X } from "lucide-react";
import { aoMudarInstalacao, ehCelularOuTablet, ehIPhone, instalarAgora, jaInstalado, podeInstalarDireto } from "@/lib/instalarApp";

const K_FECHOU = "inmovya_aviso_instalar_fechado";

export function useInstalarApp() {
  const [, setV] = useState(0);
  const [passos, setPassos] = useState(false);
  useEffect(() => aoMudarInstalacao(() => setV((v) => v + 1)), []);
  const instalar = async () => {
    if (await instalarAgora()) return;
    setPassos(true); // iPhone, ou navegador que não oferece o botão: mostra como fazer
  };
  return { instalado: jaInstalado(), instalar, passos, setPassos };
}

export function PassosInstalar({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const iphone = ehIPhone();
  const celular = ehCelularOuTablet();
  const Passo = ({ n, children }: { n: number; children: ReactNode }) => (
    <li className="flex items-start gap-3">
      <span className="shrink-0 w-6 h-6 rounded-full bg-primary text-primary-foreground grid place-items-center text-xs font-bold">{n}</span>
      <span className="pt-0.5">{children}</span>
    </li>
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Instalar o Inmovya</DialogTitle>
          <DialogDescription>Fica com ícone na tela inicial e abre em tela cheia, como um app.</DialogDescription>
        </DialogHeader>
        <ol className="space-y-3 text-sm">
          {iphone ? (
            <>
              <Passo n={1}>Abra o Inmovya no <b>Safari</b>.</Passo>
              <Passo n={2}>
                Toque em <Share className="inline w-4 h-4 -mt-0.5" /> <b>Compartilhar</b> (na barra de baixo).
              </Passo>
              <Passo n={3}>
                Toque em <PlusSquare className="inline w-4 h-4 -mt-0.5" /> <b>Adicionar à Tela de Início</b> e depois em <b>Adicionar</b>.
              </Passo>
            </>
          ) : celular ? (
            <>
              <Passo n={1}>Abra o Inmovya no <b>Chrome</b>.</Passo>
              <Passo n={2}>
                Toque no menu <MoreVertical className="inline w-4 h-4 -mt-0.5" /> (canto de cima).
              </Passo>
              <Passo n={3}>
                Toque em <b>Instalar app</b> (ou <b>Adicionar à tela inicial</b>) e confirme.
              </Passo>
            </>
          ) : (
            <>
              <Passo n={1}>No Chrome, olhe o fim da barra de endereço.</Passo>
              <Passo n={2}>
                Clique no ícone de <b>instalar</b> (um monitor com seta) ou no menu <MoreVertical className="inline w-4 h-4 -mt-0.5" /> → <b>Transmitir, salvar e compartilhar</b> → <b>Instalar página como app</b>.
              </Passo>
              <Passo n={3}>No celular, abra este mesmo endereço e faça o mesmo: o login é o mesmo.</Passo>
            </>
          )}
        </ol>
        <Button className="w-full mt-2" onClick={() => onOpenChange(false)}>
          Entendi
        </Button>
      </DialogContent>
    </Dialog>
  );
}

/** Faixa no celular, logo abaixo do topo: "Instale o Inmovya". Some depois de instalar ou de fechar. */
export function AvisoInstalarCelular() {
  const { instalado, instalar, passos, setPassos } = useInstalarApp();
  const [fechou, setFechou] = useState(() => {
    try {
      return localStorage.getItem(K_FECHOU) === "1";
    } catch {
      return false;
    }
  });
  if (instalado || fechou || !ehCelularOuTablet()) return <PassosInstalar open={passos} onOpenChange={setPassos} />;
  const fechar = () => {
    setFechou(true);
    try {
      localStorage.setItem(K_FECHOU, "1");
    } catch {
      /* ignore */
    }
  };
  return (
    <>
      <div className="md:hidden mx-3 mt-3 flex items-center gap-3 rounded-2xl border bg-card px-3 py-2.5">
        <img src="/icons/icon-192x192.png" alt="" className="w-9 h-9 rounded-xl shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold leading-tight">Instale o Inmovya</div>
          <div className="text-xs text-muted-foreground leading-tight">Ícone na tela inicial e tela cheia.</div>
        </div>
        <Button size="sm" className="rounded-full h-8" onClick={instalar}>
          <Download className="w-3.5 h-3.5 mr-1" /> Instalar
        </Button>
        <button onClick={fechar} aria-label="Fechar aviso" className="p-1 text-muted-foreground hover:text-foreground">
          <X className="w-4 h-4" />
        </button>
      </div>
      <PassosInstalar open={passos} onOpenChange={setPassos} />
    </>
  );
}
