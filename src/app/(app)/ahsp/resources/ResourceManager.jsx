'use client';

import { Fragment, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Check, FileUp, History, Pencil, Plus, Trash2, X } from 'lucide-react';
import { api } from '@/lib/client';
import { rupiah, RESOURCE_TYPE_LABEL, tanggal } from '@/lib/format';
import { Alert, buttonClass, Card, inputClass } from '@/components/ui';
import { MoneyInput } from '@/components/inputs';
import { useConfirm } from '@/components/overlay';
import { useToast } from '@/components/toast';
import PricelistImportButton from './PricelistImportButton';
import ImportHistoryButton from '../ImportHistoryButton';

const EMPTY = { code: '', name: '', type: 'bahan', unit: '', unitPrice: '', source: '', effectiveDate: '', isActive: true };
const TYPES = ['upah', 'bahan', 'alat'];

export default function ResourceManager({ resources, canEdit }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(null); // { id | 'new', ...fields }
  const [error, setError] = useState(null);
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = useState(false);
  const working = busy || pending;

  const cancel = () => {
    setEditing(null);
    setError(null);
  };

  const startEdit = (r) => setEditing({ ...EMPTY, ...r, effectiveDate: r.effectiveDate?.slice(0, 10) ?? '', source: r.source ?? '' });
  const field = (key) => (e) => setEditing((v) => ({ ...v, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const save = async () => {
    if (working) return;
    const isNew = editing.id === 'new';
    const { id, _count, createdAt, updatedAt, ...body } = editing;
    setBusy(true);
    const res = await api(isNew ? '/api/resources' : `/api/resources/${id}`, { method: isNew ? 'POST' : 'PUT', body });
    setBusy(false);
    if (!res.ok) return setError(Object.values(res.fields)[0]?.[0] ?? res.error);
    setEditing(null);
    setError(null);
    toast(res.data.message);
    startTransition(() => router.refresh());
  };

  // Sama seperti daftar kategori: Enter simpan, Esc batal
  const keys = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
    } else if (e.key === 'Enter' && e.target.tagName !== 'SELECT' && e.target.type !== 'checkbox' && e.target.tagName !== 'BUTTON') {
      e.preventDefault();
      save();
    }
  };
  // Selama satu baris diedit, baris lain dan tombol Tambah dikunci supaya isian tidak terbuang
  const locked = working || editing !== null;

  const remove = async (r) => {
    if (working) return;
    const yes = await confirm({ title: `Hapus "${r.name}"?`, message: 'Sumber daya yang masih dipakai AHSP tidak bisa dihapus.' });
    if (!yes) return;
    setBusy(true);
    const res = await api(`/api/resources/${r.id}`, { method: 'DELETE' });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setError(null);
    toast(res.data.message);
    startTransition(() => router.refresh());
  };

  const editRow = (
    <tr className="bg-brand-50/60" onKeyDown={keys}>
      <td className="px-3 py-2">
        <input className={inputClass} value={editing?.code ?? ''} onChange={field('code')} placeholder="M.20" aria-label="Kode" autoFocus />
      </td>
      <td className="space-y-1 px-3 py-2">
        <input className={inputClass} value={editing?.name ?? ''} onChange={field('name')} placeholder="Nama" aria-label="Nama" />
        <input className={inputClass} value={editing?.source ?? ''} onChange={field('source')} placeholder="Sumber harga (opsional)" aria-label="Sumber harga" />
      </td>
      <td className="px-3 py-2">
        <select className={inputClass} value={editing?.type} onChange={field('type')} aria-label="Jenis">
          {TYPES.map((t) => (
            <option key={t} value={t}>
              {RESOURCE_TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </td>
      <td className="px-3 py-2">
        <input className={inputClass} value={editing?.unit ?? ''} onChange={field('unit')} placeholder="kg" aria-label="Satuan" />
      </td>
      <td className="space-y-1 px-3 py-2">
        <MoneyInput value={editing?.unitPrice ?? ''} onChange={(v) => setEditing((e) => ({ ...e, unitPrice: v }))} aria-label="Harga" />
        <input type="date" className={inputClass} value={editing?.effectiveDate ?? ''} onChange={field('effectiveDate')} aria-label="Tanggal berlaku" />
      </td>
      <td className="px-3 py-2 text-center">
        <input type="checkbox" checked={!!editing?.isActive} onChange={field('isActive')} className="accent-brand-600" aria-label="Aktif" />
      </td>
      <td className="px-3 py-2">
        <div className="flex justify-end gap-1">
          <button type="button" onClick={save} disabled={working} className={buttonClass.ghost} title="Simpan" aria-label="Simpan">
            <Check className="h-4 w-4 text-emerald-600" />
          </button>
          <button type="button" onClick={cancel} className={buttonClass.ghost} title="Batal" aria-label="Batal">
            <X className="h-4 w-4" />
          </button>
        </div>
      </td>
    </tr>
  );

  return (
    <Card
      bodyClassName="px-5 pb-5 pt-0 md:pt-5"
      actions={
        canEdit && (
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
            <ImportHistoryButton className={buttonClass.secondary}>
              <History className="h-4 w-4" />
              <span>
                Riwayat<span className="hidden sm:inline"> import</span>
              </span>
            </ImportHistoryButton>
            <PricelistImportButton resources={resources} disabled={locked} className={buttonClass.secondary}>
              <FileUp className="h-4 w-4" />
              <span>
                Import <span className="hidden sm:inline">pricelist</span>
                <span className="sm:hidden">harga</span>
              </span>
            </PricelistImportButton>
            <button type="button" onClick={() => setEditing({ ...EMPTY, id: 'new' })} disabled={locked} className={`${buttonClass.primary} col-span-2`}>
              <Plus className="h-4 w-4" /> Tambah
            </button>
          </div>
        )
      }
    >
      <div className="space-y-4">
        <Alert>{error}</Alert>
        {/* ── HP: kartu per sumber daya ── */}
        <div className="-mx-5 divide-y divide-slate-200 border-b border-slate-200 md:hidden">
          {editing?.id === 'new' && <EditCard editing={editing} field={field} setEditing={setEditing} onSave={save} onCancel={cancel} onKeyDown={keys} working={working} />}
          {TYPES.map((type) => (
            <section key={type}>
              <h3 className="bg-slate-50 px-4 py-2 text-xs font-semibold uppercase text-brand-700">{RESOURCE_TYPE_LABEL[type]}</h3>
              <ul className="divide-y divide-slate-100">
                {resources
                  .filter((r) => r.type === type)
                  .map((r) =>
                    editing?.id === r.id ? (
                      <li key={r.id}>
                        <EditCard editing={editing} field={field} setEditing={setEditing} onSave={save} onCancel={cancel} onKeyDown={keys} working={working} />
                      </li>
                    ) : (
                      <li key={r.id} className={`flex items-start justify-between gap-3 px-4 py-3 ${r.isActive ? '' : 'opacity-50'}`}>
                        <div className="min-w-0">
                          <p className="text-sm text-slate-900">{r.name}</p>
                          <p className="text-xs text-slate-500">
                            {r.code} · {rupiah(r.unitPrice)}/{r.unit} · dipakai {r._count.components} AHSP{r.isActive ? '' : ' · nonaktif'}
                          </p>
                        </div>
                        {canEdit && (
                          <div className="flex shrink-0 gap-1">
                            <button type="button" onClick={() => { setError(null); startEdit(r); }} disabled={locked} className={buttonClass.ghost} aria-label={`Edit ${r.name}`}>
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button type="button" onClick={() => remove(r)} disabled={locked} className={buttonClass.ghost} aria-label={`Hapus ${r.name}`}>
                              <Trash2 className="h-4 w-4 text-red-600" />
                            </button>
                          </div>
                        )}
                      </li>
                    ),
                  )}
              </ul>
            </section>
          ))}
        </div>

        {/* ── Laptop: tabel ── */}
        <div className="-mx-5 hidden overflow-x-auto md:block">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="border-y border-slate-200 bg-navy-50 text-left text-xs font-semibold uppercase tracking-wide text-navy-800">
              <tr>
                <th className="w-28 px-3 py-2 font-medium">Kode</th>
                <th className="px-3 py-2 font-medium">Nama</th>
                <th className="w-28 px-3 py-2 font-medium">Jenis</th>
                <th className="w-24 px-3 py-2 font-medium">Satuan</th>
                <th className="w-40 px-3 py-2 text-right font-medium">Harga</th>
                <th className="w-16 px-3 py-2 text-center font-medium">Aktif</th>
                <th className="w-24 px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {editing?.id === 'new' && editRow}
              {TYPES.map((type) => (
                <Fragment key={type}>
                  <tr className="bg-slate-50">
                    <td colSpan={7} className="px-3 py-2 text-xs font-semibold uppercase text-brand-700">
                      {RESOURCE_TYPE_LABEL[type]}
                    </td>
                  </tr>
                  {resources
                    .filter((r) => r.type === type)
                    .map((r) =>
                      editing?.id === r.id ? (
                        <Fragment key={r.id}>{editRow}</Fragment>
                      ) : (
                        <tr key={r.id} className={r.isActive ? '' : 'opacity-50'}>
                          <td className="px-3 py-2 font-mono text-xs text-slate-600">{r.code}</td>
                          <td className="px-3 py-2">
                            <p className="text-slate-900">{r.name}</p>
                            <p className="text-xs text-slate-500">
                              {r.source || 'Sumber tidak dicatat'}
                              {r.effectiveDate ? ` · berlaku ${tanggal(r.effectiveDate)}` : ''} · dipakai {r._count.components} AHSP
                            </p>
                          </td>
                          <td className="px-3 py-2 text-slate-700">{RESOURCE_TYPE_LABEL[r.type]}</td>
                          <td className="px-3 py-2 text-slate-700">{r.unit}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-navy-900">{rupiah(r.unitPrice)}</td>
                          <td className="px-3 py-2 text-center text-xs">{r.isActive ? 'Ya' : 'Tidak'}</td>
                          <td className="px-3 py-2">
                            {canEdit && (
                              <div className="flex justify-end gap-1">
                                <button type="button" onClick={() => { setError(null); startEdit(r); }} disabled={locked} className={buttonClass.ghost} title="Edit" aria-label={`Edit ${r.name}`}>
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button type="button" onClick={() => remove(r)} disabled={locked} className={buttonClass.ghost} title="Hapus" aria-label={`Hapus ${r.name}`}>
                                  <Trash2 className="h-3.5 w-3.5 text-red-600" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ),
                    )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {confirmDialog}
    </Card>
  );
}

/** Form edit sumber daya versi HP (kolom bertumpuk). */
function EditCard({ editing, field, setEditing, onSave, onCancel, onKeyDown, working }) {
  return (
    <div className="space-y-2 bg-brand-50/60 px-4 py-3" onKeyDown={onKeyDown}>
      <div className="grid grid-cols-2 gap-2">
        <input className={inputClass} value={editing.code ?? ''} onChange={field('code')} placeholder="Kode, mis. M.20" aria-label="Kode" />
        <select className={inputClass} value={editing.type} onChange={field('type')} aria-label="Jenis">
          {TYPES.map((t) => (
            <option key={t} value={t}>
              {RESOURCE_TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </div>
      <input className={inputClass} value={editing.name ?? ''} onChange={field('name')} placeholder="Nama" aria-label="Nama" />
      <div className="grid grid-cols-[6rem_1fr] gap-2">
        <input className={inputClass} value={editing.unit ?? ''} onChange={field('unit')} placeholder="Satuan" aria-label="Satuan" />
        <MoneyInput value={editing.unitPrice ?? ''} onChange={(v) => setEditing((e) => ({ ...e, unitPrice: v }))} aria-label="Harga" />
      </div>
      <input className={inputClass} value={editing.source ?? ''} onChange={field('source')} placeholder="Sumber harga (opsional)" aria-label="Sumber harga" />
      <div className="flex items-center justify-between gap-2">
        <input type="date" className={`${inputClass} max-w-44`} value={editing.effectiveDate ?? ''} onChange={field('effectiveDate')} aria-label="Tanggal berlaku" />
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={!!editing.isActive} onChange={field('isActive')} className="accent-brand-600" /> Aktif
        </label>
      </div>
      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onCancel} className={buttonClass.secondary}>
          Batal
        </button>
        <button type="button" onClick={onSave} disabled={working} className={buttonClass.primary}>
          <Check className="h-4 w-4" /> Simpan
        </button>
      </div>
    </div>
  );
}
