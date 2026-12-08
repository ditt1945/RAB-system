'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';
import { buttonClass } from '@/components/ui';

// Error di dalam aplikasi: tampil di area konten, sidebar dan menu tetap ada.
// (Error di luar aplikasi, mis. halaman login, ditangani src/app/error.jsx.)
export default function AppError({ error, retry }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex flex-col items-center justify-center px-4 py-16 text-center">
      <span className="grid h-14 w-14 place-items-center rounded-full bg-amber-100">
        <TriangleAlert className="h-7 w-7 text-amber-700" />
      </span>
      <h1 className="mt-4 text-xl font-semibold text-navy-900">Halaman ini gagal ditampilkan</h1>
      <p className="mt-2 max-w-md text-sm text-slate-600">
        Data yang sudah tersimpan tidak hilang. Coba muat ulang. Kalau tetap gagal, periksa koneksi ke server dan database.
        {error?.digest && <span className="mt-1 block text-xs text-slate-500">Kode: {error.digest}</span>}
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <button type="button" onClick={() => retry()} className={buttonClass.primary}>
          Coba lagi
        </button>
        <Link href="/dashboard" className={buttonClass.secondary}>
          Ke dashboard
        </Link>
      </div>
    </div>
  );
}
