'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Download, FileSpreadsheet } from 'lucide-react';
import { Alert, buttonClass } from '@/components/ui';
import { Modal } from '@/components/overlay';
import { useToast } from '@/components/toast';

/** Kirim file ke API import. confirm=false hanya memeriksa file. */
async function send(file, confirm) {
  const form = new FormData();
  form.append('file', file);
  if (confirm) {
    form.append('confirm', '1');
    form.append('acknowledge', '1'); // tombol simpan baru aktif setelah peringatan dicentang
  }
  try {
    const res = await fetch('/api/ahsp/import', { method: 'POST', body: form });
    const payload = await res.json().catch(() => ({}));
    return { ok: res.ok, ...payload, error: res.ok ? null : payload.error || `Permintaan gagal (${res.status})` };
  } catch {
    return { ok: false, error: 'Tidak bisa terhubung ke server. Periksa koneksi.' };
  }
}

/**
 * Tombol admin untuk import Master AHSP dari Excel.
 * Alur: unduh template → pilih file → file diperiksa dan ringkasannya ditampilkan → konfirmasi simpan.
 */
export default function AhspImportButton({ className, children }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null); // hasil pemeriksaan file
  const [busy, setBusy] = useState(null); // 'check' | 'save'
  const [acknowledged, setAcknowledged] = useState(false); // admin sudah membaca peringatan

  const reset = () => {
    setFile(null);
    setResult(null);
    setBusy(null);
    setAcknowledged(false);
  };

  const choose = async (chosen) => {
    setFile(chosen);
    setResult(null);
    setAcknowledged(false);
    if (!chosen) return;
    setBusy('check');
    setResult(await send(chosen, false));
    setBusy(null);
  };

  const save = async () => {
    setBusy('save');
    const res = await send(file, true);
    setBusy(null);
    if (!res.ok || !res.applied) return setResult(res);
    setOpen(false);
    toast(res.message);
    router.refresh();
  };

  const summary = result?.summary;
  const rows = summary && [
    ['Sumber daya baru', summary.resourceCreate],
    ['Sumber daya diubah', summary.resourceUpdate],
    ['AHSP baru', summary.ahspCreate],
    ['AHSP diubah', summary.ahspUpdate],
    ['Sama dengan master (tidak disentuh)', summary.resourceSame + summary.ahspSame],
  ];
  const nothingToSave = result?.ok && result.changeCount === 0;
  const needsAck = result?.ok && result.warningCount > 0;

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          reset();
          setOpen(true);
        }}
      >
        {children}
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Import Master AHSP dari Excel"
        description="Menambah atau memperbarui harga upah, bahan, alat, dan analisa pekerjaan sekaligus."
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
            <p>
              Unduh file master saat ini, ubah atau tambahkan baris di Excel, lalu unggah kembali. Kode yang sudah ada diperbarui, kode baru ditambahkan, dan data
              yang tidak ada di file tidak diubah. File unduhan ini juga berguna sebagai cadangan. Tiap import tercatat di &ldquo;Riwayat import&rdquo; dan bisa dibatalkan dari sana.
            </p>
            <a href="/api/ahsp/import" download className={`${buttonClass.secondary} mt-3`}>
              <Download className="h-4 w-4" /> Unduh template (master saat ini)
            </a>
          </div>

          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-slate-900">File Excel (.xlsx, maksimal 2 MB)</span>
            <input
              key={open ? 'open' : 'closed'}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={busy !== null}
              onChange={(e) => choose(e.target.files?.[0] ?? null)}
              className="block w-full text-sm text-slate-700 file:mr-3 file:rounded-lg file:border file:border-slate-300 file:bg-white file:px-3 file:py-2 file:text-sm file:font-medium file:text-slate-800 hover:file:bg-slate-50"
            />
          </label>

          {busy === 'check' && (
            <p className="text-sm text-slate-600" role="status">
              Memeriksa file…
            </p>
          )}

          {result && !result.ok && <Alert>{result.error}</Alert>}

          {result?.errors?.length > 0 && (
            <div>
              <p className="mb-1.5 text-sm font-medium text-slate-900">
                Perbaiki baris berikut di Excel, lalu pilih filenya lagi
                {result.errorCount > result.errors.length ? ` (ditampilkan ${result.errors.length} dari ${result.errorCount})` : ''}:
              </p>
              <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 text-[13px]">
                {result.errors.map((e, i) => (
                  <li key={i} className="flex gap-3 px-3 py-2">
                    <span className="w-36 shrink-0 text-slate-500">
                      {e.sheet} · baris {e.row}
                    </span>
                    <span className="text-slate-900">{e.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {result?.ok && rows && (
            <div className="space-y-3">
              <div>
                <p className="mb-1.5 flex items-center gap-2 text-sm font-medium text-slate-900">
                  <FileSpreadsheet className="h-4 w-4 text-brand-600" /> {nothingToSave ? 'Isi file sama dengan master, tidak ada yang perlu disimpan' : 'File lolos pemeriksaan'}
                </p>
                <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
                  {rows.map(([label, value]) => (
                    <div key={label} className="flex items-center justify-between gap-3 px-3 py-1.5">
                      <dt className="text-slate-700">{label}</dt>
                      <dd className="font-semibold tabular-nums text-navy-900">{value}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              {needsAck && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 text-sm text-amber-900">
                  <p className="flex items-center gap-2 px-3 pt-2 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0" /> {result.warningCount} peringatan: perubahan ini sah, tetapi sering kali tidak disengaja
                  </p>
                  <ul className="max-h-40 space-y-1 overflow-y-auto px-3 py-2 text-[13px]">
                    {result.warnings.map((w, i) => (
                      <li key={i}>
                        <span className="text-amber-800">
                          {w.sheet} · baris {w.row}:
                        </span>{' '}
                        {w.message}
                      </li>
                    ))}
                  </ul>
                  <label className="flex items-start gap-3 border-t border-amber-300 px-3 py-3 font-medium md:gap-2 md:py-2">
                    <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600 md:h-4 md:w-4" />
                    Saya sudah memeriksa peringatan di atas dan memang ingin menyimpannya
                  </label>
                </div>
              )}

              {result.changeCount > 0 && (
                <div>
                  <p className="mb-1.5 text-sm font-medium text-slate-900">
                    Yang akan berubah
                    {result.changeCount > result.changes.length ? ` (ditampilkan ${result.changes.length} dari ${result.changeCount})` : ` (${result.changeCount})`}
                  </p>
                  <ul className="max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 text-[13px]">
                    {result.changes.map((c) => (
                      <li key={`${c.kind}-${c.code}`} className="px-3 py-1.5">
                        <span className={`mr-2 rounded px-1.5 py-0.5 text-xs font-medium ${c.action === 'create' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>
                          {c.action === 'create' ? 'baru' : 'diubah'}
                        </span>
                        <span className="font-mono text-xs text-slate-600">{c.code}</span> <span className="text-slate-900">{c.name}</span>
                        <span className="block text-slate-600">{c.details.join(' · ')}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-[13px] text-slate-600">
                    Item RAB yang sudah ada tetap memakai harga lama sampai diperbarui lewat &ldquo;Perbarui harga dari AHSP&rdquo; di proyeknya.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Menempel di bawah supaya tombol Import selalu terlihat, juga di HP */}
          <div className="sticky -bottom-5 z-20 -mx-5 -mb-5 flex justify-end gap-2 border-t border-slate-200 bg-white px-5 py-3">
            <button type="button" onClick={() => setOpen(false)} className={buttonClass.secondary}>
              Batal
            </button>
            <button type="button" onClick={save} disabled={!result?.ok || nothingToSave || (needsAck && !acknowledged) || busy !== null} className={buttonClass.primary}>
              {busy === 'save' ? 'Menyimpan…' : 'Import sekarang'}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
