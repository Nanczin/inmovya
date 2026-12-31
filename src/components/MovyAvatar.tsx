// Movy: o avatar do Copiloto Inmovya — um corretor robô de terno e gravata âmbar, segurando a chave do imóvel.
// Pisca os olhos de LED, a antena acende, balança de leve e acena com a chave. Pensando: os olhos "carregam".
// Sem animação para quem pediu menos movimento no sistema.
import { useId } from "react";

type Props = { size?: number; pensando?: boolean; className?: string; title?: string; fundo?: boolean };

export function MovyAvatar({ size = 32, pensando = false, className = "", title = "Movy", fundo = true }: Props) {
  const corte = `mv-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label={title}
      className={`movy shrink-0 ${pensando ? "movy-pensando" : ""} ${className}`}
    >
      <title>{title}</title>
      <style>{`
        .movy .mv-corpo { transform-origin: 32px 60px; animation: mv-bob 3.4s ease-in-out infinite; }
        .movy .mv-olho { transform-box: fill-box; transform-origin: center; animation: mv-pisca 4.2s infinite; }
        .movy .mv-luz { animation: mv-luz 2s ease-in-out infinite; }
        .movy .mv-braco { transform-origin: 47px 44px; animation: mv-acena 5s ease-in-out infinite; }
        .movy-pensando .mv-olho { animation: mv-carrega 0.9s ease-in-out infinite; }
        .movy-pensando .mv-olho2 { animation-delay: .3s; }
        .movy-pensando .mv-luz { animation-duration: .6s; }
        @keyframes mv-bob { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-1.6px); } }
        @keyframes mv-pisca { 0%,90%,100% { transform: scaleY(1); } 94% { transform: scaleY(.15); } }
        @keyframes mv-luz { 0%,100% { opacity: .45; } 50% { opacity: 1; } }
        @keyframes mv-acena { 0%,70%,100% { transform: rotate(0deg); } 76% { transform: rotate(-22deg); } 82% { transform: rotate(4deg); } 88% { transform: rotate(-18deg); } 94% { transform: rotate(0deg); } }
        @keyframes mv-carrega { 0%,100% { transform: scaleY(1); opacity: 1; } 50% { transform: scaleY(.35); opacity: .5; } }
        @media (prefers-reduced-motion: reduce) { .movy * { animation: none !important; } }
      `}</style>
      <defs>
        <clipPath id={corte}>
          <circle cx="32" cy="32" r="30" />
        </clipPath>
      </defs>
      {fundo && <circle cx="32" cy="32" r="31" fill="#e0f2fe" />}
      <g clipPath={fundo ? `url(#${corte})` : undefined}>
      <g className="mv-corpo">
        {/* antena */}
        <line x1="32" y1="8" x2="32" y2="14" stroke="#013459" strokeWidth="2.2" strokeLinecap="round" />
        <circle className="mv-luz" cx="32" cy="7" r="3" fill="#f59e0b" />
        {/* terno */}
        <path d="M14 62 C14 49 21 44 32 44 C43 44 50 49 50 62 Z" fill="#013459" />
        {/* camisa + gravata */}
        <path d="M27 44.5 L32 52 L37 44.5 Z" fill="#fff" />
        <path d="M30.6 46.5 L33.4 46.5 L34.4 49 L32 58 L29.6 49 Z" fill="#f59e0b" />
        {/* lapelas */}
        <path d="M27 44.5 L32 52 L28 55 L23.5 46.5 Z" fill="#0b4a7a" />
        <path d="M37 44.5 L32 52 L36 55 L40.5 46.5 Z" fill="#0b4a7a" />
        {/* pescoço */}
        <rect x="28.5" y="38" width="7" height="7" rx="1.5" fill="#94a3b8" />
        {/* cabeça */}
        <rect x="15" y="14" width="34" height="27" rx="9" fill="#2563eb" stroke="#013459" strokeWidth="2" />
        <rect x="11.5" y="22" width="4" height="10" rx="2" fill="#013459" />
        <rect x="48.5" y="22" width="4" height="10" rx="2" fill="#013459" />
        {/* visor */}
        <rect x="19" y="19" width="26" height="15" rx="6" fill="#013459" />
        <rect className="mv-olho" x="23.5" y="22.5" width="5" height="7" rx="2.5" fill="#67e8f9" />
        <rect className="mv-olho mv-olho2" x="35.5" y="22.5" width="5" height="7" rx="2.5" fill="#67e8f9" />
        {/* sorriso de LED */}
        <path d="M27.5 36.5 q4.5 3 9 0" fill="none" stroke="#fde68a" strokeWidth="2" strokeLinecap="round" />
        {/* braço acenando com a chave */}
        <g className="mv-braco">
          <path d="M46 47 L53 38" stroke="#013459" strokeWidth="5" strokeLinecap="round" />
          <circle cx="54" cy="36.5" r="2.8" fill="#94a3b8" />
          <circle cx="56.5" cy="31" r="3.2" fill="none" stroke="#f59e0b" strokeWidth="2.2" />
          <path d="M55.6 34 L54.2 39.5 M54.7 37.6 L56.6 38.1" stroke="#f59e0b" strokeWidth="2" strokeLinecap="round" />
        </g>
      </g>
      </g>
      {fundo && <circle cx="32" cy="32" r="31" fill="none" stroke="#f59e0b" strokeWidth="2" />}
    </svg>
  );
}
