// Abertura do Inmovya: a logo é "desenhada" por uma linha de luz (a casa e a espiral), ganha o preenchimento,
// o nome sobe letra por letra e a tela se abre para o sistema. Rápida (~1,6 s) e sai assim que o sistema carregou.
import { useEffect, useState } from "react";

// a logo como UMA linha só (mesmo desenho de /brand/marca-*.png), para animar o traço
const TRACO =
  "M43,104 L43,80 C43,70 50,64 59,64 C68,64 75,70 75,80 L75,100 C75,118 50,128 30,139 C16,147 7,157 4,168 C30,165 62,160 86,146 C106,134 115,116 115,96 L115,52 L60,6 L4,52 L4,98 C4,102 6,106 10,106 L73,106";

const CHAVE = "inmovya_abertura_vista";
const NOME = "Inmovya".split("");

const CSS = `
.spl-raiz{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;overflow:hidden;
  background:radial-gradient(50rem 36rem at 0% 0%,rgba(1,80,140,.85),rgba(1,80,140,0) 62%),radial-gradient(44rem 34rem at 100% 100%,rgba(245,161,66,.20),rgba(245,161,66,0) 60%),linear-gradient(160deg,#013459,#011a2e);
}
.spl-raiz.spl-saindo{animation:spl-sai .7s cubic-bezier(.7,0,.2,1) forwards}
.spl-luz{position:absolute;width:46vmin;height:46vmin;border-radius:50%;background:radial-gradient(circle,rgba(93,178,234,.45),rgba(245,161,66,.12) 45%,transparent 70%);filter:blur(30px);opacity:0;animation:spl-luz 1.5s ease-out .1s forwards}
.spl-centro{position:relative;display:flex;flex-direction:column;align-items:center;gap:22px;animation:spl-respira 1.6s cubic-bezier(.2,.7,.2,1) forwards}
.spl-marca{position:relative;width:112px;height:160px}
.spl-marca svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.spl-traco{stroke-dasharray:1;stroke-dashoffset:1;animation:spl-desenha .9s cubic-bezier(.65,0,.35,1) .1s forwards,spl-some .4s ease-out 1s forwards}
.spl-brilho{stroke-dasharray:.06 1;stroke-dashoffset:1.06;opacity:.95;animation:spl-cometa .9s cubic-bezier(.65,0,.35,1) .1s forwards}
.spl-img{position:absolute;inset:0;width:100%;height:100%;opacity:0;transform:scale(.96);animation:spl-preenche .4s ease-out .95s forwards}
.spl-nome{display:flex;font-family:inherit;font-weight:800;font-size:34px;letter-spacing:-.03em;color:#ffffff}
.spl-nome span{display:inline-block;opacity:0;transform:translateY(14px);filter:blur(6px);animation:spl-letra .5s cubic-bezier(.2,.8,.2,1) forwards}
.spl-sub{font-family:inherit;font-size:12px;letter-spacing:.32em;text-transform:uppercase;color:#9cc3e0;opacity:0;animation:spl-sub .5s ease-out 1.2s forwards}
@keyframes spl-desenha{to{stroke-dashoffset:0}}
@keyframes spl-cometa{0%{stroke-dashoffset:1.06;opacity:0}10%{opacity:1}90%{opacity:1}100%{stroke-dashoffset:.06;opacity:0}}
@keyframes spl-some{to{opacity:0}}
@keyframes spl-preenche{to{opacity:1;transform:scale(1)}}
@keyframes spl-letra{to{opacity:1;transform:none;filter:blur(0)}}
@keyframes spl-sub{to{opacity:1}}
@keyframes spl-luz{0%{opacity:0;transform:scale(.6)}60%{opacity:1}100%{opacity:.75;transform:scale(1.15)}}
@keyframes spl-respira{0%{transform:scale(.94)}100%{transform:scale(1)}}
@keyframes spl-sai{to{opacity:0;transform:scale(1.04);filter:blur(4px);visibility:hidden}}
@media (prefers-reduced-motion: reduce){
  .spl-raiz.spl-saindo{animation:spl-sai .3s ease forwards}
  .spl-traco,.spl-brilho{animation:none;stroke-dashoffset:0}
  .spl-brilho{display:none}
  .spl-img,.spl-nome span,.spl-sub,.spl-luz{animation:none;opacity:1;transform:none;filter:none}
  .spl-centro{animation:none}
}
`;

// o Inmovya avisa quando terminou de carregar (sessão + dados); a abertura só sai depois disso
export function avisarInmovyaPronto() {
  (window as any).__inmovyaPronto = true;
  window.dispatchEvent(new Event("inmovya-pronto"));
}

export function SplashInmovya() {
  // toda vez que o Inmovya é aberto (carregamento da página), mas não no recarregamento automático de versão nova
  const [mostrar, setMostrar] = useState(() => {
    try {
      const ultima = Number(sessionStorage.getItem(CHAVE) || 0);
      return Date.now() - ultima > 15000;
    } catch {
      return true;
    }
  });
  const [saindo, setSaindo] = useState(false);

  useEffect(() => {
    if (!mostrar) return;
    try {
      sessionStorage.setItem(CHAVE, String(Date.now()));
    } catch {
      /* sem sessionStorage: mostra mesmo assim */
    }
    const inicio = Date.now();
    let feito = false;
    const sair = () => {
      if (feito) return;
      feito = true;
      // a animação da logo leva ~1,6 s; se o Inmovya carregar antes, espera ela terminar
      const falta = Math.max(0, 1600 - (Date.now() - inicio));
      window.setTimeout(() => {
        setSaindo(true);
        window.setTimeout(() => setMostrar(false), 700);
      }, falta);
    };
    if ((window as any).__inmovyaPronto) sair();
    window.addEventListener("inmovya-pronto", sair);
    const limite = window.setTimeout(sair, 9000); // nunca prende a tela
    return () => {
      window.removeEventListener("inmovya-pronto", sair);
      window.clearTimeout(limite);
    };
  }, [mostrar]);

  if (!mostrar) return null;
  return (
    <div className={`spl-raiz${saindo ? " spl-saindo" : ""}`} role="presentation" aria-hidden="true" onClick={() => setMostrar(false)}>
      <style>{CSS}</style>
      <div className="spl-luz" />
      <div className="spl-centro">
        <div className="spl-marca">
          <svg viewBox="0 0 121 173" fill="none">
            <defs>
              <linearGradient id="spl-grad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#9fd3f7" />
                <stop offset="1" stopColor="#f5a142" />
              </linearGradient>
            </defs>
            <path className="spl-traco" d={TRACO} pathLength={1} stroke="url(#spl-grad)" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
            <path className="spl-brilho" d={TRACO} pathLength={1} stroke="#ffffff" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" style={{ filter: "drop-shadow(0 0 6px #f5a142)" }} />
          </svg>
          <img className="spl-img" src="/brand/marca-branca.png" alt="" />
        </div>
        <div className="spl-nome">
          {NOME.map((l, i) => (
            <span key={i} style={{ animationDelay: `${1.0 + i * 0.04}s` }}>
              {l}
            </span>
          ))}
        </div>
        <div className="spl-sub">Vendas imobiliárias</div>
      </div>
    </div>
  );
}
