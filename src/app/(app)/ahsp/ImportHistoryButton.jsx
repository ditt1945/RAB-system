'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Undo2 } from 'lucide-react';
import { api } from '@/lib/client';
import { waktuRelatif } from '@/lib/format';
import { IMPORT_KIND_LABEL } from '@/lib/import-history';
import { Alert, buttonClass } from '@/components/ui';
import { Modal } from '@/components/overlay';
import { useToast } from '@/components/toast';

const waktu = (value) => new Date(value).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** "2 harga/data diubah, 1 barang baru, 1 AHSP baru" */
function ringkas({ resourceCreate, resourceUpdate, ahspCreate, ahspUpdate }) {
  return (
    [
      resourceUpdate > 0 && `${resourceUpdate} sumber daya diubah`,
      resourceCreate > 0 && `${resourceCreate} sumber daya baru`,
      ahspUpdate > 0 && `${ahspUpdate} AHSP diubah`,
      ahspCreate > 0 && `${ahspCreate} AHSP baru`,
    ]
      .filter(Boolean)
      .join(', ') || 'tidak ada perubahan'
  );
}

function Group({ title, tone = 'slate', rows, render }) {
  if (rows.length === 0) return null;
  const tones = { slate: 'border-slate-200', red: 'border-red-200', amber: 'border-amber-300 bg-amber-50' };
  return (
    <section>
      <h3 className="mb-1.5 text-sm font-semibold text-slate-900">
        {title} ({rows.length})
      </h3>
      <ul className={`max-h-52 divide-y divide-slate-100 overflow-auto rounded-lg border text-sm ${tones[tone]}`}>
        {rows.map((row, index) => (
          <li key={`${row.code}-${index}`} className="px-3 py-2">
            <span className="font-mono text-[13px] text-slate-600">{row.code}</span> <span className="text-slate-900">{row.name}</span>
            {render && <p className="text-[13px] text-slate-600">{render(row)}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Tombol admin: riwayat import Master AHSP (pricelist & Excel). Tiap import bisa dibatalkan sendiri-sendiri.
 * Pembatalan menampilkan dulu apa yang dikembalikan, dihapus, dan dilewati sebelum dijalankan.
 */
export default function ImportHistoryButton({ className, children }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(null);
  const [nextBeforeId, setNextBeforeId] = useState(null);
  const [preview, setPreview] = useState(null); // rencana pembatalan satu import
  const [busy, setBusy] = useState(null); // 'list' | 'more' | id yang sedang dimuat | 'undo'
  const [error, setError] = useState(null);

  const load = async (beforeId = null) => {
    setBusy(beforeId ? 'more' : 'list');
    setError(null);
    const res = await api(beforeId ? `/api/imports?beforeId=${encodeURIComponent(beforeId)}` : '/api/imports');
    setBusy(null);
    if (!res.ok) return setError(res.error);
    setList((prev) => (beforeId && prev ? [...prev, ...res.data.data] : res.data.data));
    setNextBeforeId(res.data.nextBeforeId ?? null);
  };

  const show = () => {
    setOpen(true);
    setPreview(null);
    setList(null);
    setNextBeforeId(null);
    load();
  };

  const choose = async (id) => {
    setBusy(id);
    setError(null);
    const res = await api(`/api/imports/${id}`);
    setBusy(null);
    if (!res.ok) return setError(res.error);
    setPreview(res.data.data);
  };

  const undo = async () => {
    setBusy('undo');
    const res = await api(`/api/imports/${preview.id}`, { method: 'POST' });
    setBusy(null);
    if (!res.ok) return setError(res.error);
    toast(res.data.message);
    setPreview(null);
    router.refresh();
    load();
  };

  const back = () => {
    setPreview(null);
    setError(null);
  };

  return (
    <>
      <button type="button" onClick={show} className={className}>
        {children}
      </button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={preview ? 'Batalkan import ini?' : 'Riwayat import'}
        description={
          preview
            ? `${IMPORT_KIND_LABEL[preview.kind] ?? preview.kind}${preview.fileName ? ` · ${preview.fileName}` : ''} · ${waktu(preview.createdAt)}`
            : 'Tiap import pricelist dan Excel tercatat di sini dan bisa dibatalkan sendiri-sendiri.'
        }
        size="md"
      >
        <div className="space-y-4">
          {error && <Alert>{error}</Alert>}

          {!preview && busy === 'list' && !list && (
            <p className="text-sm text-slate-600" role="status">
              Memuat riwayat…
            </p>
          )}

          {!preview && list?.length === 0 && <p className="text-sm text-slate-600">Belum ada import. Import berikutnya akan tercatat di sini.</p>}

          {!preview && list?.length > 0 && (
            <>
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {list.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3">
                    <div className="min-w-0 flex-1 basis-56">
                      <p className="truncate text-sm font-medium text-slate-900">{item.fileName || '(tanpa nama file)'}</p>
                      <p className="text-[13px] text-slate-600">
                        {IMPORT_KIND_LABEL[item.kind] ?? item.kind} · {waktuRelatif(item.createdAt)}
                        {item.userName ? ` · ${item.userName}` : ''}
                      </p>
                      <p className="text-[13px] text-slate-600">{ringkas(item.summary)}</p>
                    </div>
                    {item.undoneAt ? (
                      <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[13px] font-medium text-slate-600">
                        Dibatalkan {waktuRelatif(item.undoneAt)}
                        {item.undoResult?.skipped > 0 ? ` · ${item.undoResult.skipped} dilewati` : ''}
                      </span>
                    ) : (
                      <button type="button" onClick={() => choose(item.id)} disabled={busy !== null} className={buttonClass.secondary}>
                        <Undo2 className="h-4 w-4" /> {busy === item.id ? 'Memeriksa…' : 'Batalkan'}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {nextBeforeId && (
                <div className="flex justify-center">
                  <button type="button" onClick={() => load(nextBeforeId)} disabled={busy !== null} className={buttonClass.secondary}>
                    {busy === 'more' ? 'Memuat…' : 'Muat lebih banyak'}
                  </button>
                </div>
              )}
              <p className="text-[13px] text-slate-600">
                Membatalkan satu import tidak mengganggu import lain. Data yang sudah diubah lagi sesudahnya tidak ditimpa. Item RAB di proyek tidak ikut berubah sampai &ldquo;Perbarui harga dari
                AHSP&rdquo; ditekan.
              </p>
            </>
          )}

          {preview && (
            <>
              {preview.actionCount === 0 ? (
                <Alert>Tidak ada yang bisa dibatalkan: semua data dari import ini sudah diubah lagi, dipakai, atau dihapus.</Alert>
              ) : (
                <p className="text-sm text-slate-700">Periksa dulu apa yang akan terjadi. Tidak ada yang berubah sampai tombol di bawah ditekan.</p>
              )}
              <Group title="Dikembalikan seperti sebelum import" rows={[...preview.resourceRestore, ...preview.ahspRestore]} render={(row) => row.details.join(' · ')} />
              <Group title="Dihapus karena baru ditambahkan import ini" tone="red" rows={[...preview.resourceDelete, ...preview.ahspDelete]} />
              <Group title="Dilewati, tidak diubah" tone="amber" rows={preview.skipped} render={(row) => row.reason} />
              {preview.counts.gone > 0 && <p className="text-[13px] text-slate-600">{preview.counts.gone} data dari import ini sudah dihapus sebelumnya.</p>}

              <div className="sticky -bottom-5 z-20 -mx-5 -mb-5 flex flex-wrap justify-between gap-2 border-t border-slate-200 bg-white px-5 py-3">
                <button type="button" onClick={back} disabled={busy === 'undo'} className={buttonClass.secondary}>
                  <ArrowLeft className="h-4 w-4" /> Kembali
                </button>
                <button type="button" onClick={undo} disabled={busy === 'undo' || preview.actionCount === 0} className={buttonClass.danger ?? buttonClass.primary}>
                  {busy === 'undo' ? 'Membatalkan…' : 'Batalkan import ini'}
                </button>
              </div>
            </>
          )}
        </div>
      </Modal>
    </>
  );
}
