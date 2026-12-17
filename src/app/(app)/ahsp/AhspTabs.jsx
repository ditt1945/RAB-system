import Link from 'next/link';

const TABS = [
  { key: 'analisa', href: '/ahsp', label: 'Analisa (AHSP)', short: 'Analisa' },
  { key: 'harga', href: '/ahsp/resources', label: 'Harga upah, bahan, alat', short: 'Harga' },
  { key: 'kategori', href: '/ahsp/categories', label: 'Kategori', short: 'Kategori' },
];

/** Tab di dalam Master AHSP supaya tiga halaman master terasa satu bagian. */
export default function AhspTabs({ current }) {
  return (
    <nav aria-label="Bagian Master AHSP" className="overflow-x-auto border-b border-slate-200">
      {/* Di HP label dipendekkan dan tab dibagi rata, jadi ketiganya selalu terlihat */}
      <ul className="grid grid-cols-3 sm:flex sm:min-w-max sm:gap-1">
        {TABS.map((tab) => {
          const active = tab.key === current;
          return (
            <li key={tab.key}>
              <Link
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                className={`-mb-px block border-b-2 px-3 py-2.5 text-center text-sm font-medium transition sm:inline-block ${
                  active ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-navy-900'
                }`}
              >
                <span className="sm:hidden">{tab.short}</span>
                <span className="hidden sm:inline">{tab.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
