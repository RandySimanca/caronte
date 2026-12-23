interface GorroNavidadProps {
  className?: string;
}

/** Gorro navideño decorativo para superponer en botones circulares sin interceptar toques. */
export function GorroNavidad({ className = '' }: GorroNavidadProps) {
  return (
    <svg
      viewBox="0 0 64 52"
      aria-hidden="true"
      className={`pointer-events-none select-none drop-shadow-sm ${className}`}
    >
      {/* Copa roja del gorro inclinada a la derecha */}
      <path
        d="M12 36 C14 16, 28 6, 46 10 C52 11, 56 16, 54 22 C48 18, 43 22, 44 36 Z"
        fill="#dc2626"
      />
      {/* Sombra suave en el pliegue */}
      <path
        d="M20 36 C22 22, 32 13, 46 13 C38 17, 35 25, 36 36 Z"
        fill="#b91c1c"
        opacity="0.45"
      />
      {/* Borde blanco de peluche */}
      <rect x="8" y="33" width="40" height="11" rx="5.5" fill="#ffffff" />
      <rect x="8" y="33" width="40" height="11" rx="5.5" fill="none" stroke="#e2e8f0" strokeWidth="1" />
      {/* Pompón blanco en la punta */}
      <circle cx="53" cy="21" r="6.5" fill="#ffffff" stroke="#e2e8f0" strokeWidth="1" />
    </svg>
  );
}

