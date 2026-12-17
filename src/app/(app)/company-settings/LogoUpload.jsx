'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ImageUp, Trash2 } from 'lucide-react';
import { buttonClass } from '@/components/ui';
import { companyLogoSrc, MAX_LOGO_BYTES } from '@/lib/company-logo';

/**
 * Unggah logo perusahaan (PNG/JPG, maks. 1 MB). Langsung tersimpan tanpa menekan "Simpan".
 * @param {{ company: object | null }} props data perusahaan tersimpan (null = belum pernah disimpan)
 */
export default function LogoUpload({ company }) {
  const router = useRouter();
  const input = useRef(null);
  const [logoUpdatedAt, setLogoUpdatedAt] = useState(company?.logoUpdatedAt ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);

  const src = companyLogoSrc({ logoUpdatedAt });

  const send = async (method, body) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch('/api/company-settings/logo', { method, body });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) return setError(payload.error || `Gagal (${res.status})`);
      setLogoUpdatedAt(payload.data?.logoUpdatedAt ?? null);
      setMessage(method === 'DELETE' ? 'Logo dihapus.' : 'Logo tersimpan dan langsung dipakai di kop preview & PDF.');
      router.refresh();
    } catch {
      setError('Tidak bisa terhubung ke server. Periksa koneksi.');
    } finally {
      setBusy(false);
    }
  };

  const pick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // file yang sama bisa dipilih lagi
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) return setError('Logo harus berupa gambar PNG atau JPG.');
    if (file.size > MAX_LOGO_BYTES) return setError('Ukuran logo maksimal 1 MB.');
    const body = new FormData();
    body.append('logo', file);
    send('POST', body);
  };

  return (
    <div className="sm:col-span-2">
      <p className="mb-1.5 text-sm font-medium text-slate-800">Logo perusahaan</p>
      <div className="flex flex-wrap items-center gap-4">
        <div className="grid h-20 w-32 shrink-0 place-items-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-2">
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element -- gambar unggahan pengguna dari API sendiri
            <img src={src} alt="Logo perusahaan" className="max-h-16 max-w-full object-contain" />
          ) : (
            <span className="px-2 text-center text-[11px] leading-tight text-slate-500">Belum ada logo</span>
          )}
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass.secondary} disabled={!company || busy} onClick={() => input.current?.click()}>
              <ImageUp className="h-4 w-4" aria-hidden />
              {busy ? 'Menyimpan…' : src ? 'Ganti logo' : 'Unggah logo'}
            </button>
            {src && (
              <button type="button" className={buttonClass.danger} disabled={busy} onClick={() => send('DELETE')}>
                <Trash2 className="h-4 w-4" aria-hidden />
                Hapus
              </button>
            )}
          </div>
          <p className="text-xs text-slate-600">
            {company ? 'PNG atau JPG, maksimal 1 MB. Logo persegi maupun melebar akan menyesuaikan di kop.' : 'Simpan data perusahaan dulu, lalu logo bisa diunggah.'}
          </p>
        </div>
        <input ref={input} type="file" accept="image/png,image/jpeg" className="hidden" onChange={pick} />
      </div>
      {error && (
        <p role="alert" className="mt-2 text-xs text-red-700">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="mt-2 text-xs text-emerald-700">
          {message}
        </p>
      )}
    </div>
  );
}
