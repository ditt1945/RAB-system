'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle } from 'lucide-react';
import { api } from '@/lib/client';
import { rupiah, RESOURCE_TYPE_LABEL } from '@/lib/format';
import { Alert, buttonClass, inputClass } from '@/components/ui';
import { MoneyInput } from '@/components/inputs';
import { Modal } from '@/components/overlay';
import { useToast } from '@/components/toast';

const TYPES = ['upah', 'bahan', 'alat'];
const NEW = 'new';

async function upload(file) {
  const form = new FormData();
  form.append('file', file);
  try {
    const res = await fetch('/api/resources/pricelist', { method: 'POST', body: form });
    const payload = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, ...payload } : { ok: false, error: payload.error || `Permintaan gagal (${res.status})` };
  } catch {
    return { ok: false, error: 'Tidak bisa terhubung ke server. Periksa koneksi.' };
  }
}

/**
 * Import pricelist kontraktor/toko dengan format bebas (Excel atau PDF).
 * Alur: unggah → sistem membaca nama, satuan, harga dan memasangkannya dengan master → admin meninjau dan mencentang → simpan.
 * Tidak ada yang tersimpan sebelum tombol "Simpan" ditekan.
 */
export default function PricelistImportButton({ resources, className, disabled, children }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(null); // 'read' | 'save'
  const [error, setError] = useState(null);
  const [info, setInfo] = useState(null); // { fileName, kind, skipped, truncated }
  const [rows, setRows] = useState([]);

  const byId = useMemo(() => new Map(resources.map((r) => [r.id, r])), [resources]);

  const reset = () => {
    setBusy(null);
    setError(null);
    setInfo(null);
    setRows([]);
  };

  const choose = async (file) => {
    reset();
    if (!file) return;
    setBusy('read');
    const res = await upload(file);
    setBusy(null);
    if (!res.ok) return setError(res.error);
    setInfo({ fileName: res.fileName, kind: res.kind, skipped: res.skipped, truncated: res.truncated });
    setRows(res.rows.map((r) => ({ ...r, target: r.resourceId ?? NEW, type: 'bahan', suggested: r.resourceId })));
  };

  const patch = (key, changes) => {
    setError(null);
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...changes } : r)));
  };

  const selected = rows.filter((r) => r.selected);
  const updates = selected.filter((r) => r.target !== NEW);
  const creates = selected.filter((r) => r.target === NEW);
  // Satu sumber daya tidak boleh menerima dua harga sekaligus
  const clash = new Set(updates.map((r) => r.target).filter((id, i, all) => all.indexOf(id) !== i));
  const problem =
    clash.size > 0
      ? `"${byId.get([...clash][0])?.name}" dipilih untuk lebih dari satu baris. Centang salah satunya saja.`
      : creates.some((r) => !r.unit.trim())
        ? 'Isi satuan untuk setiap barang baru yang dicentang.'
        : selected.some((r) => !(Number(r.price) > 0))
          ? 'Harga baris yang dicentang harus lebih dari 0.'
          : null;

  const save = async () => {
    setBusy('save');
    const res = await api('/api/resources/pricelist', {
      method: 'PUT',
      body: {
        source: `Pricelist: ${info.fileName}`.slice(0, 255),
        updates: updates.map((r) => ({ resourceId: r.target, unitPrice: r.price })),
        creates: creates.map((r) => ({ name: r.name, type: r.type, unit: r.unit, unitPrice: r.price })),
      },
    });
    setBusy(null);
    if (!res.ok) return setError(res.error);
    setOpen(false);
    toast(res.data.message);
    router.refresh();
  };

  return (
    <>
      <button
        type="button"
        className={className}
        disabled={disabled}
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
        size="lg"
        title="Import pricelist"
        description="Unggah daftar harga milik kontraktor atau toko apa adanya. Sistem membaca harganya dan memasangkannya dengan master."
      >
        <div className="space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-slate-900">File pricelist: Excel (.xlsx, maks. 2 MB) atau PDF (maks. 4 MB)</span>
            <input
              key={open ? 'open' : 'closed'}
              type="file"
              accept=".xlsx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={busy !== null}
              onChange={(e) => choose(e.target.files?.[0] ?? null)}
              className="block w-full text-sm text-slate-700 file:mr-3 file:rounded-lg file:border file:border-slate-300 file:bg-white file:px-3 file:py-2 file:text-sm file:font-medium file:text-slate-800 hover:file:bg-slate-50"
            />
            <span className="mt-1.5 block text-[13px] text-slate-600">
              Format kolom bebas, asal ada nama barang dan harga. PDF dibaca oleh AI dan bisa memakan waktu sampai satu menit.
            </span>
          </label>

          {busy === 'read' && (
            <p className="text-sm text-slate-600" role="status">
              Membaca pricelist…
            </p>
          )}
          <Alert>{error}</Alert>

          {info && (
            <>
              <p className="text-sm text-slate-700">
                <strong className="font-semibold text-slate-900">{rows.length} baris harga</strong> terbaca dari {info.fileName}
                {info.skipped > 0 && `, ${info.skipped} baris tanpa harga dilewati`}
                {info.truncated > 0 && `, ${info.truncated} baris terakhir tidak dimuat (maksimal ${rows.length} per file)`}. Periksa pasangannya, lalu centang yang mau
                disimpan. Baris yang ragu sengaja tidak dicentang.
              </p>

              <div className="-mx-5 max-h-[46dvh] overflow-auto border-y border-slate-200">
                <table className="w-full min-w-[860px] text-sm">
                  <thead className="sticky top-0 z-10 bg-navy-50 text-left text-xs font-semibold uppercase tracking-wide text-navy-800">
                    <tr>
                      <th className="w-10 px-3 py-2">
                        <span className="sr-only">Simpan</span>
                      </th>
                      <th className="px-2 py-2">Di pricelist</th>
                      <th className="w-40 px-2 py-2">Harga dipakai</th>
                      <th className="w-72 px-2 py-2">Masuk ke master</th>
                      <th className="w-36 px-3 py-2 text-right">Harga sekarang</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((r) => {
                      const target = r.target === NEW ? null : byId.get(r.target);
                      const unitDiffers = r.target === r.suggested ? r.unitDiffers : false;
                      const diff = target ? Number(r.price) - Number(target.unitPrice) : null;
                      return (
                        <tr key={r.key} className={r.selected ? 'bg-brand-50/40' : ''}>
                          <td className="px-3 py-2 align-top">
                            <input
                              type="checkbox"
                              checked={r.selected}
                              onChange={(e) => patch(r.key, { selected: e.target.checked })}
                              className="mt-1.5 h-4 w-4 accent-brand-600"
                              aria-label={`Simpan ${r.name}`}
                            />
                          </td>
                          <td className="px-2 py-2 align-top">
                            <p className="text-slate-900">{r.name}</p>
                            <p className="text-xs text-slate-500">{r.unit ? `per ${r.unit}` : 'satuan tidak tertulis'}</p>
                            {unitDiffers && target && (
                              <p className="mt-1 flex items-start gap-1 text-xs font-medium text-amber-700">
                                <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
                                Satuan beda: pricelist per {r.unit}, master per {target.unit}. Sesuaikan harganya dulu.
                              </p>
                            )}
                          </td>
                          <td className="px-2 py-2 align-top">
                            <MoneyInput value={r.price} onChange={(v) => patch(r.key, { price: v })} aria-label={`Harga ${r.name}`} />
                          </td>
                          <td className="space-y-1 px-2 py-2 align-top">
                            <select
                              className={inputClass}
                              value={r.target}
                              onChange={(e) => patch(r.key, { target: e.target.value })}
                              aria-label={`Pasangan master untuk ${r.name}`}
                            >
                              <option value={NEW}>+ Tambah sebagai barang baru</option>
                              {TYPES.map((type) => (
                                <optgroup key={type} label={RESOURCE_TYPE_LABEL[type]}>
                                  {resources
                                    .filter((x) => x.type === type)
                                    .map((x) => (
                                      <option key={x.id} value={x.id}>
                                        {x.code} · {x.name} ({x.unit})
                                      </option>
                                    ))}
                                </optgroup>
                              ))}
                            </select>
                            {r.target === NEW && (
                              <div className="flex gap-1">
                                <select className={inputClass} value={r.type} onChange={(e) => patch(r.key, { type: e.target.value })} aria-label={`Jenis ${r.name}`}>
                                  {TYPES.map((type) => (
                                    <option key={type} value={type}>
                                      {RESOURCE_TYPE_LABEL[type]}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  className={inputClass}
                                  value={r.unit}
                                  onChange={(e) => patch(r.key, { unit: e.target.value })}
                                  placeholder="Satuan"
                                  aria-label={`Satuan ${r.name}`}
                                />
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right align-top tabular-nums">
                            {target ? (
                              <>
                                <p className="text-slate-900">{rupiah(target.unitPrice)}</p>
                                <p className={`text-xs ${diff === 0 ? 'text-slate-500' : diff > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                                  {diff === 0 ? 'harga sama' : `${diff > 0 ? 'naik' : 'turun'} ${rupiah(Math.abs(diff))}`}
                                </p>
                              </>
                            ) : (
                              <span className="text-xs text-slate-500">barang baru</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <p className="text-[13px] text-slate-600">
                Item RAB yang sudah ada tetap memakai harga lama sampai diperbarui lewat &ldquo;Perbarui harga dari AHSP&rdquo; di proyeknya.
              </p>
            </>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-sm text-slate-700" role="status">
              {info && (problem ?? `${updates.length} harga diperbarui, ${creates.length} barang baru`)}
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setOpen(false)} className={buttonClass.secondary}>
                Batal
              </button>
              <button type="button" onClick={save} disabled={!info || selected.length === 0 || problem !== null || busy !== null} className={buttonClass.primary}>
                {busy === 'save' ? 'Menyimpan…' : `Simpan ${selected.length} baris`}
              </button>
            </div>
          </div>
        </div>
      </Modal>
    </>
  );
}
