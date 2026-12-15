'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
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

async function upload(file, priceChoice, signal) {
  const form = new FormData();
  form.append('file', file);
  form.append('priceChoice', String(priceChoice));
  try {
    const res = await fetch('/api/resources/pricelist', { method: 'POST', body: form, signal });
    const payload = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, ...payload } : { ok: false, error: payload.error || `Permintaan gagal (${res.status})` };
  } catch (error) {
    if (error?.name === 'AbortError') return { ok: false, aborted: true };
    return { ok: false, error: 'Tidak bisa terhubung ke server. Periksa koneksi.' };
  }
}

/**
 * Centang otomatis di sisi layar, dengan aturan yang sama seperti server: dipakai setelah semua harga dikalikan 1.000.
 * Hanya pasangan yang namanya nyaris sama, satuannya sama, harganya wajar, dan tidak bertanda yang dicentang.
 */
function autoSelect(rows, byId) {
  const taken = new Set();
  return rows.map((r) => {
    const master = Number(byId.get(r.resourceId)?.unitPrice ?? 0);
    const ratio = master > 0 ? r.price / master : 1;
    const safe = r.resourceId && r.score >= 0.9 && !r.unitDiffers && !r.ambiguous && !r.duplicate && !r.codeConflict && r.price !== master && ratio <= 3 && ratio >= 1 / 3 && !taken.has(r.resourceId);
    if (safe) taken.add(r.resourceId);
    return { ...r, selected: Boolean(safe) };
  });
}

/** Peringatan per baris. Baris yang punya peringatan tidak pernah dicentang otomatis. */
function Warning({ children }) {
  return (
    <p className="mt-1 flex items-start gap-1 text-xs font-medium text-amber-800">
      <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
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
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState(null);
  const [file, setFile] = useState(null);
  const [info, setInfo] = useState(null); // ringkasan hasil baca
  const [rows, setRows] = useState([]);
  const [multiplied, setMultiplied] = useState(false); // harga sudah dikalikan 1.000
  const request = useRef(null);

  const byId = useMemo(() => new Map(resources.map((r) => [r.id, r])), [resources]);

  // Penghitung waktu selama file dibaca (PDF bisa lama)
  useEffect(() => {
    if (busy !== 'read') return undefined;
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  const reset = () => {
    request.current?.abort();
    setBusy(null);
    setError(null);
    setInfo(null);
    setRows([]);
    setMultiplied(false);
  };

  // Pricelist yang ditulis dalam ribuan (285 = Rp 285.000): kalikan semua, lalu centang ulang yang aman
  const multiplyThousand = () => {
    setError(null);
    setMultiplied(true);
    setRows((list) =>
      autoSelect(
        list.map((r) => ({ ...r, price: Math.round(Number(r.price) * 1000 * 100) / 100, original: Math.round(r.original * 1000 * 100) / 100, conversion: r.conversion && { ...r.conversion, price: r.conversion.price * 1000 } })),
        byId,
      ),
    );
  };

  const read = async (chosen, priceChoice = 0) => {
    reset();
    setFile(chosen);
    if (!chosen) return;
    const controller = new AbortController();
    request.current = controller;
    setSeconds(0);
    setBusy('read');
    const res = await upload(chosen, priceChoice, controller.signal);
    if (request.current !== controller) return; // sudah diganti permintaan lain
    setBusy(null);
    if (res.aborted) return;
    if (!res.ok) return setError(res.error);
    setInfo(res);
    setRows(res.rows.map((r) => ({ ...r, target: r.resourceId ?? NEW, type: 'bahan', suggested: r.resourceId, original: r.price })));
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

  const notices = info && [
    info.thousands && multiplied && 'Semua harga sudah dikalikan 1.000. Periksa beberapa baris sebelum menyimpan.',
    info.uncertain &&
      'File ini tidak punya judul kolom, jadi kolom nama dan harga ditebak dari isinya. Tidak ada baris yang dicentang otomatis; periksa harganya sebelum mencentang.',
    info.rowsNotRead > 0 && `File terlalu panjang: ${info.rowsNotRead.toLocaleString('id-ID')} baris setelah baris ke-5.000 tidak dibaca. Pecah filenya menjadi beberapa bagian.`,
    info.truncated > 0 && `Hanya ${rows.length} baris harga pertama yang dimuat; ${info.truncated.toLocaleString('id-ID')} baris berikutnya tidak dimuat. Pecah filenya menjadi beberapa bagian.`,
    ...(info.notes ?? []).map((note) => `Catatan di dokumen: ${note}`),
  ].filter(Boolean);

  return (
    <>
      <button
        type="button"
        className={className}
        disabled={disabled}
        onClick={() => {
          reset();
          setFile(null);
          setOpen(true);
        }}
      >
        {children}
      </button>
      <Modal
        open={open}
        onClose={() => {
          reset();
          setOpen(false);
        }}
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
              onChange={(e) => read(e.target.files?.[0] ?? null)}
              className="block w-full text-sm text-slate-700 file:mr-3 file:rounded-lg file:border file:border-slate-300 file:bg-white file:px-3 file:py-2 file:text-sm file:font-medium file:text-slate-800 hover:file:bg-slate-50"
            />
            <span className="mt-1.5 block text-[13px] text-slate-600">
              Format kolom bebas, asal ada nama barang dan harga, satu barang per baris. PDF dibaca oleh AI dan bisa memakan waktu sampai dua menit.{' '}
              <a href="/api/ahsp/import" download className="font-medium text-brand-700 underline underline-offset-2">
                Unduh cadangan master
              </a>{' '}
              kalau ingin menyimpan salinannya. Import ini tercatat di &ldquo;Riwayat import&rdquo; dan bisa dibatalkan dari sana.
            </span>
          </label>

          {busy === 'read' && (
            <div className="flex flex-wrap items-center gap-3 text-sm text-slate-700" role="status">
              <span>
                Membaca pricelist… {seconds} detik{file?.name.toLowerCase().endsWith('.pdf') ? ' (PDF dibaca AI, mohon tunggu)' : ''}
              </span>
              <button type="button" onClick={reset} className={buttonClass.secondary}>
                Batalkan
              </button>
            </div>
          )}
          <Alert>{error}</Alert>

          {info && (
            <>
              <p className="text-sm text-slate-700">
                <strong className="font-semibold text-slate-900">{rows.length} baris harga</strong> terbaca dari {info.fileName}
                {info.skipped > 0 && `, ${info.skipped} baris judul/total/tanpa harga dilewati`}. Periksa pasangannya, lalu centang yang mau disimpan. Baris yang ragu atau
                bertanda peringatan sengaja tidak dicentang.
              </p>

              {info.priceColumns.length > 1 && (
                <label className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  <span className="font-medium">File ini punya {info.priceColumns.length} kolom harga. Yang dipakai:</span>
                  <select className={`${inputClass} w-auto`} value={info.priceChoice} disabled={busy !== null} onChange={(e) => read(file, Number(e.target.value))} aria-label="Kolom harga yang dipakai">
                    {info.priceColumns.map((label, i) => (
                      <option key={label + i} value={i}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {info.thousands && !multiplied && (
                <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  <span className="flex-1 basis-64 font-medium">
                    Harga di file ini tampaknya ditulis dalam ribuan rupiah (misalnya 285 untuk Rp 285.000), jadi belum ada baris yang dicentang.
                  </span>
                  <button type="button" onClick={multiplyThousand} className={buttonClass.secondary}>
                    Kalikan semua harga × 1.000
                  </button>
                </div>
              )}

              {notices.length > 0 && (
                <ul className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  {notices.map((notice) => (
                    <li key={notice} className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{notice}</span>
                    </li>
                  ))}
                </ul>
              )}

              {info.unreadCount > 0 && (
                <details className="rounded-lg border border-slate-200 text-sm">
                  <summary className="cursor-pointer px-3 py-2 font-medium text-slate-900">
                    {info.unreadCount} baris tidak dimuat karena harganya tidak bisa dibaca. Lihat barisnya
                  </summary>
                  <ul className="max-h-40 divide-y divide-slate-100 overflow-y-auto border-t border-slate-200 text-[13px]">
                    {info.unread.map((u, i) => (
                      <li key={i} className="flex flex-wrap gap-x-3 px-3 py-1.5">
                        <span className="text-slate-900">{u.name}</span>
                        <span className="text-slate-600">
                          {u.sheet ? `${u.sheet} · ` : ''}
                          {u.row ? `baris ${u.row} · ` : ''}tertulis &ldquo;{u.raw}&rdquo; · {u.reason}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {info.unreadCount > info.unread.length && <p className="border-t border-slate-200 px-3 py-1.5 text-[13px] text-slate-600">Ditampilkan {info.unread.length} baris pertama.</p>}
                </details>
              )}

              {/* HP: tiap baris menjadi kartu bertumpuk. Laptop: tabel dengan area gulir sendiri. */}
              {rows.length > 0 && (
                <div className="-mx-5 border-y border-slate-200 md:max-h-[44dvh] md:overflow-auto">
                  <table className="block w-full text-sm md:table md:min-w-[860px]">
                    <thead className="sticky top-0 z-10 hidden bg-navy-50 text-left text-xs font-semibold uppercase tracking-wide text-navy-800 md:table-header-group">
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
                    <tbody className="block divide-y divide-slate-200 md:table-row-group md:divide-slate-100">
                      {rows.map((r) => {
                        const target = r.target === NEW ? null : byId.get(r.target);
                        const asSuggested = r.target === r.suggested && Number(r.price) === r.original;
                        const master = target ? Number(target.unitPrice) : 0;
                        const diff = target ? Number(r.price) - master : null;
                        const ratio = target && master > 0 && Number(r.price) > 0 ? Number(r.price) / master : 1;
                        const jump = ratio > 3 || ratio < 1 / 3;
                        return (
                          <tr key={r.key} className={`relative block py-2 pl-12 pr-4 md:table-row md:p-0 ${r.selected ? 'bg-brand-50/40' : ''}`}>
                            <td className="absolute left-0 top-0 md:static md:px-3 md:py-2 md:align-top">
                              {/* HP: area sentuh 48 px di sekeliling kotak centang */}
                              <label className="flex h-12 w-12 items-start justify-center pt-3 md:block md:h-auto md:w-auto md:p-0">
                                <input
                                  type="checkbox"
                                  checked={r.selected}
                                  onChange={(e) => patch(r.key, { selected: e.target.checked })}
                                  className="h-5 w-5 accent-brand-600 md:mt-1.5 md:h-4 md:w-4"
                                  aria-label={`Simpan ${r.name}`}
                                />
                              </label>
                            </td>
                            <td className="block py-1 md:table-cell md:px-2 md:py-2 md:align-top">
                              <p className="text-slate-900">{r.name}</p>
                              <p className="text-xs text-slate-500">
                                {r.unit ? `per ${r.unit}` : 'satuan tidak tertulis'}
                                {r.sheet ? ` · sheet ${r.sheet}` : ''}
                              </p>
                              {r.codeConflict && r.target === r.suggested && (
                                <Warning>
                                  Kode di file ({r.codeConflict.code}) milik &ldquo;{r.codeConflict.name}&rdquo;, tetapi namanya cocok dengan barang lain. Dipasangkan menurut nama; pastikan mana yang
                                  benar.
                                </Warning>
                              )}
                              {asSuggested && r.unitDiffers && target && (
                                <Warning>
                                  Satuan beda: pricelist per {r.unit}, master per {target.unit}.{' '}
                                  {r.conversion ? (
                                    <button
                                      type="button"
                                      onClick={() => patch(r.key, { price: r.conversion.price })}
                                      className="inline-block py-2 text-left font-semibold underline underline-offset-2 md:py-0"
                                    >
                                      Pakai {rupiah(r.conversion.price)} per {target.unit} (harga ÷ {r.conversion.factor.toLocaleString('id-ID')})
                                    </button>
                                  ) : (
                                    'Sesuaikan harganya dulu.'
                                  )}
                                </Warning>
                              )}
                              {target && jump && !(asSuggested && r.unitDiffers) && (
                                <Warning>
                                  Harga {ratio > 1 ? 'naik' : 'turun'} lebih dari 3 kali dari harga master. Periksa satuan, kolom, dan angka ribuannya.
                                </Warning>
                              )}
                              {r.ambiguous && Number(r.price) === r.original && <Warning>Angka di file bisa dibaca dua cara (ribuan atau desimal). Pastikan harganya benar.</Warning>}
                              {r.duplicate && r.target === r.suggested && <Warning>Barang ini muncul lebih dari sekali di pricelist dengan harga berbeda. Pilih satu.</Warning>}
                            </td>
                            <td className="block py-1 md:table-cell md:px-2 md:py-2 md:align-top">
                              <MoneyInput value={r.price} onChange={(v) => patch(r.key, { price: v })} aria-label={`Harga ${r.name}`} />
                            </td>
                            <td className="block space-y-1 py-1 md:table-cell md:px-2 md:py-2 md:align-top">
                              <select className={inputClass} value={r.target} onChange={(e) => patch(r.key, { target: e.target.value })} aria-label={`Pasangan master untuk ${r.name}`}>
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
                                  <input className={inputClass} value={r.unit} onChange={(e) => patch(r.key, { unit: e.target.value })} placeholder="Satuan" aria-label={`Satuan ${r.name}`} />
                                </div>
                              )}
                            </td>
                            <td className="flex flex-wrap items-baseline gap-x-2 py-1 tabular-nums md:table-cell md:px-3 md:py-2 md:text-right md:align-top">
                              {target ? (
                                <>
                                  <p className="text-slate-900">
                                    <span className="text-xs text-slate-500 md:hidden">Harga sekarang </span>
                                    {rupiah(target.unitPrice)}
                                  </p>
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
              )}

              <p className="text-[13px] text-slate-600">
                Item RAB yang sudah ada tetap memakai harga lama sampai diperbarui lewat &ldquo;Perbarui harga dari AHSP&rdquo; di proyeknya.
              </p>
            </>
          )}

          {/* Menempel di bawah supaya tombol Simpan selalu terlihat, juga di HP */}
          <div className="sticky -bottom-5 z-20 -mx-5 -mb-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-5 py-3">
            <p className="text-sm text-slate-700" role="status">
              {info && (problem ?? `${updates.length} harga diperbarui, ${creates.length} barang baru`)}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  reset();
                  setOpen(false);
                }}
                className={buttonClass.secondary}
              >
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
