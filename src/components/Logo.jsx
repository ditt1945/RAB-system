/** Tanda logo: atap rumah + garis anggaran (RAB konstruksi). Sama dengan favicon src/app/icon.svg. */
export function LogoMark({ className = 'h-8 w-8' }) {
  return (
    <svg viewBox="0 0 32 32" className={`shrink-0 ${className}`} aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="var(--color-brand-600)" />
      <path d="M7 15.5 16 8l9 7.5" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M11 19.5h10M11 24h6" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

/** Logo aplikasi: tanda + nama (tidak pernah terpotong ke baris kedua). */
export default function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark />
      <span className="whitespace-nowrap text-sm font-bold tracking-tight text-navy-900">
        Sistem RAB <span className="text-brand-600">Kontraktor</span>
      </span>
    </span>
  );
}
