// Ícones do Chat (redesign A1), traço como os do protótipo. Sem 'use client': só SVG.
const props = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

export const icVoltar = (
  <svg {...props} strokeWidth={2.3}>
    <path d="M15 5l-7 7 7 7" />
  </svg>
);
export const icSeta = (
  <svg {...props} strokeWidth={2.6}>
    <path d="M9 5l7 7-7 7" />
  </svg>
);
export const icHash = (
  <svg {...props} strokeWidth={2.1}>
    <path d="M5 9h15M4 15h15M10 3.5 8 20.5M16 3.5 14 20.5" />
  </svg>
);
export const icSubir = (
  <svg {...props} strokeWidth={2.6}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </svg>
);
export const icEscrever = (
  <svg {...props} strokeWidth={1.9}>
    <path d="M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" />
    <path d="M17.6 3.6a2 2 0 0 1 2.8 2.8L12 14.8 8.5 15.5l.7-3.5Z" />
  </svg>
);
export const icX = (
  <svg {...props} strokeWidth={2.4}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
);
export const icBusca = (
  <svg {...props} strokeWidth={2.2}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
);
export const icCadeado = (
  <svg {...props} strokeWidth={2}>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);
export const icRelogio = (
  <svg {...props} strokeWidth={2}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);
export const icPontos = (
  <svg {...props} strokeWidth={3.2}>
    <path d="M5 12h.01M12 12h.01M19 12h.01" />
  </svg>
);
export const icLapis = (
  <svg {...props} strokeWidth={1.9}>
    <path d="M16.9 3.9a2.3 2.3 0 0 1 3.2 3.2L8.4 18.8 4 20l1.2-4.4Z" />
    <path d="m14.6 6.2 3.2 3.2" />
  </svg>
);
export const icCopiar = (
  <svg {...props} strokeWidth={1.9}>
    <rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.6" />
    <path d="M15.5 8.5V6.6A2.6 2.6 0 0 0 12.9 4H6.6A2.6 2.6 0 0 0 4 6.6v6.3a2.6 2.6 0 0 0 2.6 2.6h1.9" />
  </svg>
);
export const icLixo = (
  <svg {...props} strokeWidth={1.9}>
    <path d="M4 6.5h16M9.5 6V4.5A1 1 0 0 1 10.5 3.5h3a1 1 0 0 1 1 1V6M6 6.5l.8 12a2 2 0 0 0 2 1.9h6.4a2 2 0 0 0 2-1.9l.8-12M10 10.5v6M14 10.5v6" />
  </svg>
);
export const icCheck = (
  <svg {...props} strokeWidth={2.8}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);

/** Ícone do canal Geral e da menção: tinta com o # dourado. */
export const Canal = ({ className = '' }: { className?: string }) => (
  <span aria-hidden="true" className={`ch-canal ${className}`}>
    #
  </span>
);
