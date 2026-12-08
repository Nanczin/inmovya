// Instalar o Inmovya como app (celular e computador).
// O Chrome/Android avisa cedo ("beforeinstallprompt"): guardamos o aviso para o botão "Instalar app" usar depois.
type PedidoInstalar = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

let pedido: PedidoInstalar | null = null;
const ouvintes = new Set<() => void>();
const avisar = () => ouvintes.forEach((f) => f());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    pedido = e as PedidoInstalar;
    avisar();
  });
  window.addEventListener("appinstalled", () => {
    pedido = null;
    avisar();
  });
}

export const jaInstalado = () =>
  typeof window !== "undefined" && (window.matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true);
export const ehIPhone = () => typeof navigator !== "undefined" && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
export const ehCelularOuTablet = () => typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
export const podeInstalarDireto = () => !!pedido;
export const aoMudarInstalacao = (f: () => void) => {
  ouvintes.add(f);
  return () => {
    ouvintes.delete(f);
  };
};

/** Abre a janela de instalação do próprio navegador. Devolve false se o navegador não oferece (aí mostramos o passo a passo). */
export async function instalarAgora() {
  if (!pedido) return false;
  const p = pedido;
  pedido = null;
  await p.prompt();
  await p.userChoice.catch(() => null);
  avisar();
  return true;
}
