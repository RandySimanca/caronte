interface GorroNavidadProps {
  className?: string;
}

/** Gorro navideño decorativo para superponer en botones circulares sin interceptar toques. */
export function GorroNavidad({ className = '' }: GorroNavidadProps) {
  return (
    <svg
      viewBox="0 0 64 50"
      aria-hidden="true"
      className={`pointer-events-none select-none drop-shadow-sm ${className}`}
    >
      {/* Copa roja del gorro inclinada a la derecha */}
      <path
        d="M8 35 C11 13, 27 3, 47 7 C54 9, 59 14, 57 21 C50 17, 45 21, 46 35 Z"
        fill="#dc2626"
      />
      {/* Sombra suave en el pliegue */}
      <path
        d="M17 35 C20 19, 31 10, 47 10 C39 15, 36 24, 37 35 Z"
        fill="#b91c1c"
        opacity="0.45"
      />
      {/* Borde blanco de peluche cubriendo el diámetro */}
      <rect x="4" y="32" width="46" height="12" rx="6" fill="#ffffff" />
      <rect x="4" y="32" width="46" height="12" rx="6" fill="none" stroke="#e2e8f0" strokeWidth="1" />
      {/* Pompón blanco en la punta */}
      <circle cx="56" cy="20" r="6.5" fill="#ffffff" stroke="#e2e8f0" strokeWidth="1" />
    </svg>
  );
}

