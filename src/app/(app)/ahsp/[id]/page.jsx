import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Pencil } from 'lucide-react';
import { requirePageUser } from '@/lib/auth';
import { parseId, serialize } from '@/lib/api';
import { prisma } from '@/lib/prisma';
import AhspDialogButton from '../AhspDialogButton';
import { findAhspWithPrice } from '@/lib/rab-data';
import { angka, rupiah, RESOURCE_TYPE_LABEL } from '@/lib/format';
import { buttonClass, Card, PageHeader } from '@/components/ui';
import DeleteAhspButton from './DeleteAhspButton';

export const metadata = { title: 'Detail AHSP - Sistem RAB Kontraktor' };

const SECTIONS = [
  ['A', 'upah'],
  ['B', 'bahan'],
  ['C', 'alat'],
];

export default async function AhspDetailPage({ params }) {
  const user = await requirePageUser();
  const { id } = await params;
  const found = await findAhspWithPrice(parseId(id));
  // AHSP nonaktif hanya untuk admin, sama seperti di daftar katalog dan API
  if (!found || (!found.ahsp.isActive && !user.isAdmin)) notFound();
  const { ahsp, price } = found;
  // Data untuk popup edit (hanya admin): kategori dan sumber daya, termasuk yang nonaktif tapi dipakai AHSP ini
  const [categories, resources] = user.isAdmin
    ? await Promise.all([
        prisma.ahspCategory.findMany({ orderBy: { sortOrder: 'asc' } }),
        prisma.resource.findMany({ where: { OR: [{ isActive: true }, { components: { some: { ahspId: ahsp.id } } }] }, orderBy: [{ type: 'asc' }, { code: 'asc' }] }),
      ])
    : [[], []];

  return (
    <>
      <Link href="/ahsp" className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-navy-900">
        <ArrowLeft className="h-4 w-4" /> Master AHSP
      </Link>

      <PageHeader
        title={ahsp.name}
        description={`${ahsp.code} · ${ahsp.category.name} · satuan ${ahsp.unit}${ahsp.isActive ? '' : ' · NONAKTIF'}`}
        actions={
          user.isAdmin && (
            <>
              <AhspDialogButton categories={serialize(categories)} resources={serialize(resources)} ahsp={serialize(ahsp)} className={buttonClass.secondary}>
                <Pencil className="h-4 w-4" /> Edit
              </AhspDialogButton>
              <DeleteAhspButton id={id} name={ahsp.name} />
            </>
          )
        }
      />

      {ahsp.description && <p className="text-sm text-slate-600">{ahsp.description}</p>}

      <Card title={`Analisa untuk 1 ${ahsp.unit}`} description="Format Permen PUPR No. 8 Tahun 2023">
        {/* ── HP: daftar per komponen (tabel 6 kolom tidak muat) ── */}
        <div className="-m-5 text-sm md:hidden">
          {SECTIONS.map(([letter, type]) => {
            const lines = price.lines.filter((l) => l.resource.type === type);
            return (
              <section key={type} className="border-b border-slate-200">
                <h3 className="bg-slate-50 px-5 py-2 text-xs font-semibold uppercase text-brand-700">
                  {letter}. {RESOURCE_TYPE_LABEL[type]}
                </h3>
                {lines.length === 0 ? (
                  <p className="px-5 py-2 text-xs text-slate-500">Tidak ada</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {lines.map((l) => (
                      <li key={l.id.toString()} className="flex items-start justify-between gap-3 px-5 py-2.5">
                        <div className="min-w-0">
                          <p className="text-slate-800">{l.resource.name}</p>
                          <p className="text-xs text-slate-500">
                            <span className="font-mono">{l.resource.code}</span> · {angka(l.coefficient, 6)} {l.resource.unit} × {rupiah(l.resource.unitPrice)}
                          </p>
                        </div>
                        <span className="shrink-0 tabular-nums text-slate-900">{rupiah(l.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex justify-between gap-3 px-5 py-2 text-xs text-slate-600">
                  <span>Jumlah {RESOURCE_TYPE_LABEL[type].toLowerCase()}</span>
                  <span className="text-sm font-medium tabular-nums text-slate-900">{rupiah(price[type])}</span>
                </div>
              </section>
            );
          })}
          <dl className="space-y-1.5 px-5 py-3 text-slate-700">
            <div className="flex justify-between gap-3">
              <dt>D. Jumlah (A + B + C)</dt>
              <dd className="tabular-nums">{rupiah(price.base)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt>E. Overhead & keuntungan {angka(ahsp.overheadPercent, 2)}%</dt>
              <dd className="tabular-nums">{rupiah(price.overhead)}</dd>
            </div>
          </dl>
          <div className="flex justify-between gap-3 rounded-b-xl bg-brand-50 px-5 py-3 font-semibold text-brand-700">
            <span>F. Harga satuan (D + E)</span>
            <span className="tabular-nums">{rupiah(price.unitPrice)}</span>
          </div>
        </div>

        <div className="-m-5 hidden overflow-x-auto md:block">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-slate-200 bg-navy-50 text-xs font-semibold uppercase tracking-wide text-navy-800">
              <tr>
                <th className="px-5 py-2 text-left font-medium">Uraian</th>
                <th className="px-3 py-2 text-left font-medium">Kode</th>
                <th className="px-3 py-2 text-center font-medium">Satuan</th>
                <th className="px-3 py-2 text-right font-medium">Koefisien</th>
                <th className="px-3 py-2 text-right font-medium">Harga satuan</th>
                <th className="px-5 py-2 text-right font-medium">Jumlah</th>
              </tr>
            </thead>
            <tbody>
              {SECTIONS.map(([letter, type]) => {
                const lines = price.lines.filter((l) => l.resource.type === type);
                return [
                  <tr key={`${type}-head`} className="bg-slate-50">
                    <td colSpan={6} className="px-5 py-2 text-xs font-semibold uppercase text-brand-700">
                      {letter}. {RESOURCE_TYPE_LABEL[type]}
                    </td>
                  </tr>,
                  ...(lines.length === 0
                    ? [
                        <tr key={`${type}-empty`}>
                          <td colSpan={6} className="px-5 py-2 text-xs text-slate-500">
                            Tidak ada
                          </td>
                        </tr>,
                      ]
                    : lines.map((l) => (
                        <tr key={l.id.toString()} className="border-b border-slate-200/60">
                          <td className="px-5 py-2 text-slate-800">{l.resource.name}</td>
                          <td className="px-3 py-2 font-mono text-xs text-slate-600">{l.resource.code}</td>
                          <td className="px-3 py-2 text-center text-slate-600">{l.resource.unit}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{angka(l.coefficient, 6)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{rupiah(l.resource.unitPrice)}</td>
                          <td className="px-5 py-2 text-right tabular-nums">{rupiah(l.amount)}</td>
                        </tr>
                      ))),
                  <tr key={`${type}-total`} className="border-b border-slate-200">
                    <td colSpan={5} className="px-3 py-2 text-right text-xs text-slate-600">
                      Jumlah {RESOURCE_TYPE_LABEL[type].toLowerCase()}
                    </td>
                    <td className="px-5 py-2 text-right font-medium tabular-nums">{rupiah(price[type])}</td>
                  </tr>,
                ];
              })}
            </tbody>
            <tfoot className="text-sm">
              <tr>
                <td colSpan={5} className="px-3 py-2 text-right text-slate-700">
                  D. Jumlah (A + B + C)
                </td>
                <td className="px-5 py-2 text-right tabular-nums">{rupiah(price.base)}</td>
              </tr>
              <tr>
                <td colSpan={5} className="px-3 py-2 text-right text-slate-700">
                  E. Overhead & keuntungan {angka(ahsp.overheadPercent, 2)}% × D
                </td>
                <td className="px-5 py-2 text-right tabular-nums">{rupiah(price.overhead)}</td>
              </tr>
              <tr className="bg-brand-50 font-semibold text-brand-700">
                <td colSpan={5} className="px-3 py-3 text-right">
                  F. Harga satuan pekerjaan (D + E)
                </td>
                <td className="px-5 py-3 text-right tabular-nums">{rupiah(price.unitPrice)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>
    </>
  );
}
