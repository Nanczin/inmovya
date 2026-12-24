// Caixas de confirmação/aviso do próprio Inmovya (no lugar das janelas do navegador "inmovya-main.vercel.app diz").
// Uso: if (!(await confirmar("Excluir?"))) return;   ·   await avisar("Pronto");   ·   const t = await pedirTexto("Cole o código");
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

type Pedido = { tipo: "confirmar" | "avisar" | "texto"; mensagem: string; titulo?: string; ok?: string; cancelar?: string; perigo?: boolean };

function Caixa({ p, fim }: { p: Pedido; fim: (v: boolean | string | null) => void }) {
  const [texto, setTexto] = useState("");
  const okRef = useRef<HTMLButtonElement>(null);
  const inRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    (p.tipo === "texto" ? inRef.current : okRef.current)?.focus();
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") fim(p.tipo === "texto" ? null : false); };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, []);
  const perigo = p.perigo ?? /exclu|apag|remov|desconect|tirar|esquecer/i.test(p.mensagem + (p.ok || ""));
  const confirmarAgora = () => fim(p.tipo === "texto" ? texto : true);
  return (
    <div style={{ pointerEvents: "auto" }} className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4 animate-in fade-in" onMouseDown={(e) => { if (e.target === e.currentTarget) fim(p.tipo === "texto" ? null : false); }}>
      <div role="alertdialog" aria-modal="true" className="w-full max-w-sm rounded-2xl border bg-background text-foreground shadow-2xl p-5 animate-in zoom-in-95">
        <p className="font-semibold text-base mb-1.5">{p.titulo || (p.tipo === "avisar" ? "Aviso" : p.tipo === "texto" ? "Inmovya" : "Confirmar")}</p>
        <p className="text-sm text-muted-foreground whitespace-pre-line">{p.mensagem}</p>
        {p.tipo === "texto" && (
          <input ref={inRef} value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") confirmarAgora(); }}
            className="mt-3 w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/40" />
        )}
        <div className="mt-5 flex justify-end gap-2">
          {p.tipo !== "avisar" && (
            <button onClick={() => fim(p.tipo === "texto" ? null : false)} className="rounded-lg border px-4 py-2 text-sm hover:bg-muted">{p.cancelar || "Cancelar"}</button>
          )}
          <button ref={okRef} onClick={confirmarAgora}
            className={`rounded-lg px-4 py-2 text-sm font-medium text-white ${perigo && p.tipo === "confirmar" ? "bg-red-600 hover:bg-red-700" : "bg-[#013459] hover:bg-[#024a7d]"}`}>
            {p.ok || (p.tipo === "avisar" ? "Entendi" : perigo ? "Excluir" : "Confirmar")}
          </button>
        </div>
      </div>
    </div>
  );
}

function abrir(p: Pedido): Promise<any> {
  return new Promise((resolve) => {
    const el = document.createElement("div");
    // por cima de uma janela (Dialog/Sheet) aberta: o Radix bloqueia cliques fora dela (pointer-events: none no body)
    el.setAttribute("data-inmovya-confirmar", "");
    el.style.pointerEvents = "auto";
    ["pointerdown", "mousedown", "touchstart", "focusin"].forEach((ev) => el.addEventListener(ev, (e) => e.stopPropagation()));
    document.body.appendChild(el);
    const root = createRoot(el);
    const fim = (v: any) => { root.unmount(); el.remove(); resolve(v); };
    root.render(<Caixa p={p} fim={fim} />);
  });
}

type Opc = { titulo?: string; ok?: string; cancelar?: string; perigo?: boolean };
export const confirmar = (mensagem: string, o: Opc = {}): Promise<boolean> => abrir({ tipo: "confirmar", mensagem, ...o });
export const avisar = (mensagem: string, o: Opc = {}): Promise<void> => abrir({ tipo: "avisar", mensagem, ...o });
export const pedirTexto = (mensagem: string, o: Opc = {}): Promise<string | null> => abrir({ tipo: "texto", mensagem, ...o });
