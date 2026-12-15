// Baca file pricelist (khusus server): Excel dibaca langsung, PDF dibaca AI. Aturan pencocokan ada di pricelist.js.
import ExcelJS from 'exceljs';
import { prisma } from '@/lib/prisma';
import { cellValue } from '@/lib/excel-cell';
import { extractPricelistFromPdf } from '@/lib/ai/gemini';
import { codeGenerator, extractPricelistRows, matchPricelist, MAX_PRICELIST_ITEMS } from '@/lib/pricelist';

export class PricelistFileError extends Error {}

/** Semua sheet dibaca; baris harga dari tiap sheet digabung. */
async function readExcel(buffer) {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw new PricelistFileError('File tidak bisa dibaca. Pastikan berformat Excel .xlsx (file .xls lama perlu disimpan ulang sebagai .xlsx).');
  }
  const items = [];
  let skipped = 0;
  for (const sheet of workbook.worksheets) {
    if (sheet.state && sheet.state !== 'visible') continue;
    const rows = [];
    const width = Math.min(sheet.actualColumnCount || sheet.columnCount || 0, 40);
    sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      if (rowNumber > 5000) return;
      rows[rowNumber - 1] = Array.from({ length: width }, (_, i) => cellValue(row.getCell(i + 1).value));
    });
    const found = extractPricelistRows(Array.from(rows, (r) => r ?? []));
    items.push(...found.items);
    skipped += found.skipped;
  }
  return { items, skipped };
}

/**
 * Baca pricelist dan pasangkan dengan master. Tidak menyimpan apa pun.
 * @param {{ buffer: Buffer, kind: 'excel' | 'pdf' }} input
 */
export async function previewPricelist({ buffer, kind }) {
  const resources = await prisma.resource.findMany({ orderBy: [{ type: 'asc' }, { code: 'asc' }] });
  const { items, skipped } = kind === 'pdf' ? { items: await extractPricelistFromPdf({ pdf: buffer, resources }), skipped: 0 } : await readExcel(buffer);
  if (items.length === 0) {
    throw new PricelistFileError(
      kind === 'pdf'
        ? 'Tidak ada baris harga yang terbaca dari PDF ini. PDF hasil scan/foto yang buram sering gagal; coba versi Excel-nya.'
        : 'Tidak ada baris harga yang terbaca. Pastikan ada kolom nama barang dan kolom harga.',
    );
  }
  const rows = matchPricelist(items.slice(0, MAX_PRICELIST_ITEMS), resources);
  return { rows, skipped, truncated: Math.max(0, items.length - MAX_PRICELIST_ITEMS) };
}

/** Simpan hasil tinjauan dalam satu transaksi: harga diperbarui, sumber daya baru dibuat dengan kode otomatis. */
export async function applyPricelist({ updates, creates, source }) {
  const today = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date()));
  return prisma.$transaction(
    async (tx) => {
      const existing = await tx.resource.findMany({ select: { id: true, code: true, type: true } });
      const known = new Set(existing.map((r) => r.id.toString()));
      const missing = updates.find((u) => !known.has(u.resourceId));
      if (missing) throw new PricelistFileError('Ada sumber daya yang sudah dihapus. Muat ulang halaman, lalu unggah pricelist lagi.');

      for (const { resourceId, unitPrice } of updates) {
        await tx.resource.update({ where: { id: BigInt(resourceId) }, data: { unitPrice, source, effectiveDate: today } });
      }
      const nextCode = codeGenerator(existing);
      const created = [];
      for (const { name, type, unit, unitPrice } of creates) {
        const code = nextCode(type);
        await tx.resource.create({ data: { code, name, type, unit, unitPrice, source, effectiveDate: today } });
        created.push(code);
      }
      return { updated: updates.length, created };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
}
