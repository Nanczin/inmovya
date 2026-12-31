// Movy: o avatar do Copiloto Inmovya — uma casinha azul com telhado âmbar e uma faísca de IA na ponta.
// Sem fundo: cores fortes e contorno claro para aparecer tanto no tema escuro quanto no claro.
// Pisca, balança de leve e, quando está pensando, olha de um lado para o outro. Sem animação para quem pediu menos movimento.
type Props = { size?: number; pensando?: boolean; className?: string; title?: string };

export function MovyAvatar({ size = 32, pensando = false, className = "", title = "Movy" }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label={title}
      className={`movy shrink-0 overflow-visible ${pensando ? "movy-pensando" : ""} ${className}`}
    >
      <title>{title}</title>
      <style>{`
        .movy .mv-corpo { transform-origin: 32px 60px; animation: mv-bob 3.2s ease-in-out infinite; }
        .movy .mv-olho { transform-box: fill-box; transform-origin: center; animation: mv-pisca 4.6s infinite; }
        .movy .mv-faisca { transform-box: fill-box; transform-origin: center; animation: mv-faisca 2.6s ease-in-out infinite; }
        .movy-pensando .mv-olhar { animation: mv-olha 1.6s ease-in-out infinite; }
        .movy-pensando .mv-faisca { animation-duration: .9s; }
        @keyframes mv-bob { 0%,100% { transform: translateY(0) rotate(0deg); } 50% { transform: translateY(-2px) rotate(-2.5deg); } }
        @keyframes mv-pisca { 0%,92%,100% { transform: scaleY(1); } 95% { transform: scaleY(.1); } }
        @keyframes mv-olha { 0%,100% { transform: translateX(0); } 30% { transform: translateX(-3px); } 70% { transform: translateX(3px); } }
        @keyframes mv-faisca { 0%,100% { opacity: .7; transform: scale(.8) rotate(0deg); } 50% { opacity: 1; transform: scale(1.15) rotate(20deg); } }
        @media (prefers-reduced-motion: reduce) { .movy * { animation: none !important; } }
      `}</style>
      <g className="mv-corpo">
        {/* faísca da IA na ponta do telhado */}
        <path className="mv-faisca" d="M32 0l2.2 4.6 4.6 2.2-4.6 2.2L32 13.6l-2.2-4.6-4.6-2.2 4.6-2.2z" fill="#fbbf24" stroke="#fff7d6" strokeWidth="1" strokeLinejoin="round" />
        {/* corpo da casa (contorno claro para destacar no fundo escuro) */}
        <path d="M10 30 L32 13.5 L54 30 V52 a8 8 0 0 1 -8 8 H18 a8 8 0 0 1 -8 -8 Z" fill="#2563eb" stroke="#e0f2fe" strokeWidth="3" strokeLinejoin="round" />
        {/* telhado */}
        <path d="M5 31 L32 11 L59 31" fill="none" stroke="#f59e0b" strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round" />
        {/* rosto */}
        <rect x="16" y="31" width="32" height="22" rx="11" fill="#f0f9ff" />
        <g className="mv-olhar">
          <ellipse className="mv-olho" cx="25" cy="40.5" rx="3.6" ry="4.4" fill="#013459" />
          <ellipse className="mv-olho" cx="39" cy="40.5" rx="3.6" ry="4.4" fill="#013459" />
          <circle cx="26.3" cy="39" r="1.3" fill="#fff" />
          <circle cx="40.3" cy="39" r="1.3" fill="#fff" />
        </g>
        <path d="M27.5 47 q4.5 3.4 9 0" fill="none" stroke="#013459" strokeWidth="2.4" strokeLinecap="round" />
        {/* bochechas */}
        <circle cx="19.5" cy="46" r="2.1" fill="#fbbf24" opacity=".85" />
        <circle cx="44.5" cy="46" r="2.1" fill="#fbbf24" opacity=".85" />
      </g>
    </svg>
  );
}
