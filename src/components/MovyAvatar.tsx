// Movy: o avatar do Copiloto Inmovya. Uma casinha azul com telhado âmbar que pisca, balança de leve
// e, quando está pensando, olha de um lado para o outro. Sem animação para quem pediu menos movimento.
type Props = { size?: number; pensando?: boolean; className?: string; title?: string };

export function MovyAvatar({ size = 28, pensando = false, className = "", title = "Movy" }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label={title}
      className={`movy ${pensando ? "movy-pensando" : ""} ${className}`}
    >
      <title>{title}</title>
      <style>{`
        .movy .movy-corpo { transform-origin: 32px 56px; animation: movy-bob 3.2s ease-in-out infinite; }
        .movy .movy-olho { transform-box: fill-box; transform-origin: center; animation: movy-pisca 4.6s infinite; }
        .movy .movy-olhar { animation: none; }
        .movy-pensando .movy-olhar { animation: movy-olha 1.6s ease-in-out infinite; }
        .movy-pensando .movy-faisca { animation: movy-faisca 1.2s ease-in-out infinite; }
        .movy .movy-faisca { transform-box: fill-box; transform-origin: center; animation: movy-faisca 3.2s ease-in-out infinite; }
        @keyframes movy-bob { 0%,100% { transform: translateY(0) rotate(0deg); } 50% { transform: translateY(-2px) rotate(-2deg); } }
        @keyframes movy-pisca { 0%,92%,100% { transform: scaleY(1); } 95% { transform: scaleY(0.1); } }
        @keyframes movy-olha { 0%,100% { transform: translateX(0); } 30% { transform: translateX(-2.5px); } 70% { transform: translateX(2.5px); } }
        @keyframes movy-faisca { 0%,100% { opacity: .55; transform: scale(.8); } 50% { opacity: 1; transform: scale(1.1); } }
        @media (prefers-reduced-motion: reduce) { .movy * { animation: none !important; } }
      `}</style>
      <g className="movy-corpo">
        {/* faísca da IA na ponta do telhado */}
        <path className="movy-faisca" d="M32 1.5l1.6 3.4 3.4 1.6-3.4 1.6L32 11.5l-1.6-3.4-3.4-1.6 3.4-1.6z" fill="#fbbf24" />
        {/* telhado */}
        <path d="M8 29 L32 11 L56 29" fill="none" stroke="#f59e0b" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        {/* corpo */}
        <path d="M13 28 L32 14.5 L51 28 V50 a6 6 0 0 1 -6 6 H19 a6 6 0 0 1 -6 -6 Z" fill="#0b4a7a" stroke="#013459" strokeWidth="2" strokeLinejoin="round" />
        {/* rosto */}
        <rect x="18" y="30" width="28" height="19" rx="9" fill="#e0f2fe" />
        <g className="movy-olhar">
          <ellipse className="movy-olho" cx="26" cy="38.5" rx="3" ry="3.6" fill="#013459" />
          <ellipse className="movy-olho" cx="38" cy="38.5" rx="3" ry="3.6" fill="#013459" />
          <circle cx="27" cy="37.3" r="1" fill="#fff" />
          <circle cx="39" cy="37.3" r="1" fill="#fff" />
        </g>
        <path d="M28.5 44 q3.5 2.6 7 0" fill="none" stroke="#013459" strokeWidth="1.8" strokeLinecap="round" />
        {/* bochechas */}
        <circle cx="21.5" cy="43" r="1.6" fill="#fbbf24" opacity=".7" />
        <circle cx="42.5" cy="43" r="1.6" fill="#fbbf24" opacity=".7" />
      </g>
    </svg>
  );
}
