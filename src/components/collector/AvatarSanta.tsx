interface AvatarSantaProps {
  className?: string;
}

/** Avatar navideño de Papá Noel para clientes sin foto. */
export function AvatarSanta({ className = '' }: AvatarSantaProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      aria-hidden="true"
      className={`w-full h-full select-none ${className}`}
    >
      {/* Fondo festivo suave */}
      <rect width="64" height="64" fill="#fee2e2" />
      {/* Traje rojo */}
      <path d="M12 64 C14 48, 50 48, 52 64 Z" fill="#dc2626" />
      {/* Cara */}
      <circle cx="32" cy="34" r="14" fill="#fed7aa" />
      {/* Mejillas */}
      <circle cx="23.5" cy="36" r="2.2" fill="#fca5a5" opacity="0.8" />
      <circle cx="40.5" cy="36" r="2.2" fill="#fca5a5" opacity="0.8" />
      {/* Ojos */}
      <circle cx="27" cy="32" r="1.8" fill="#1e293b" />
      <circle cx="37" cy="32" r="1.8" fill="#1e293b" />
      {/* Barba blanca */}
      <path
        d="M17 35 C16 50, 24 56, 32 56 C40 56, 48 50, 47 35 C42 39, 37 40, 32 40 C27 40, 22 39, 17 35 Z"
        fill="#ffffff"
      />
      {/* Bigote */}
      <path
        d="M22 38 C25 35, 30 36, 32 38 C34 36, 39 35, 42 38 C39 41, 35 41, 32 39.5 C29 41, 25 41, 22 38 Z"
        fill="#f8fafc"
        stroke="#e2e8f0"
        strokeWidth="0.6"
      />
      {/* Nariz */}
      <circle cx="32" cy="35.5" r="2.5" fill="#fb7185" />
      {/* Gorro rojo */}
      <path d="M17 25 C20 11, 34 6, 48 12 C51 14, 52 19, 49 23 C46 21, 44 23, 45 25 Z" fill="#dc2626" />
      {/* Borde blanco del gorro */}
      <rect x="15" y="22" width="34" height="6.5" rx="3.25" fill="#ffffff" stroke="#e2e8f0" strokeWidth="0.6" />
      {/* Pompón */}
      <circle cx="50" cy="20" r="4.2" fill="#ffffff" stroke="#e2e8f0" strokeWidth="0.6" />
    </svg>
  );
}

