// Baca file pricelist (khusus server): Excel dibaca langsung, PDF dibaca AI. Aturan pembacaan dan pencocokan ada di pricelist.js.
import ExcelJS from 'exceljs';
import { prisma } from '@/lib/prisma';
import { cellValue } from '@/lib/excel-cell';
import { extractPricelistFromPdf } from '@/lib/ai/gemini';
import { roundMoney } from '@/lib/calculations/rab';
import { codeGenerator, extractPricelistRows, matchPricelist, MAX_PRICELIST_ITEMS, MAX_UNREAD_SHOWN, readPrice } from '@/lib/pricelist';

export class PricelistFileError extends Error {}

const MAX_SHEET_ROWS = 5000;

/** Semua sheet yang terlihat dibaca; baris harga dari tiap sheet digabung. */
async function readExcel(buffer, priceChoice) {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw new PricelistFileError('File tidak bisa dibaca. Pastikan berformat Excel .xlsx (file .xls lama perlu disimpan ulang sebagai .xlsx).');
  }
  const result = { items: [], unread: [], skipped: 0, priceColumns: [], uncertain: false, rowsNotRead: 0 };
  for (const sheet of workbook.worksheets) {
    if (sheet.state && sheet.state !== 'visible') continue;
    const rows = [];
    const width = Math.min(sheet.actualColumnCount || sheet.columnCount || 0, 40);
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > MAX_SHEET_ROWS) {
        result.rowsNotRead += 1;
        return;
      }
      rows[rowNumber - 1] = Array.from({ length: width }, (_, i) => cellValue(row.getCell(i + 1).value));
    });
    const found = extractPricelistRows(Array.from(rows, (r) => r ?? []), { priceChoice });
    const many = workbook.worksheets.length > 1;
    const label = (entry) => (many ? { ...entry, sheet: sheet.name } : entry);
    result.items.push(...found.items.map(label));
    result.unread.push(...found.unread.map(label));
    result.skipped += found.skipped;
    if (found.items.length > 0) {
      if (result.priceColumns.length === 0) result.priceColumns = found.priceColumns;
      result.uncertain ||= found.uncertain;
    }
  }
  return result;
}

/** PDF: AI menyalin teks harga apa adanya, lalu angkanya dibaca dengan aturan yang sama seperti Excel. */
async function readPdf(buffer, resources) {
  const { items: copied, notes } = await extractPricelistFromPdf({ pdf: buffer, resources });
  const result = { items: [], unread: [], skipped: 0, priceColumns: [], uncertain: false, rowsNotRead: 0, notes };
  for (const entry of copied) {
    const price = readPrice(entry.rawPrice);
    if (!price.ok) {
      if (price.empty) result.skipped += 1;
      else result.unread.push({ row: null, name: entry.name.slice(0, 120), raw: entry.rawPrice, reason: price.reason });
      continue;
    }
    result.items.push({ name: entry.name, unit: entry.unit || price.unit, price: roundMoney(price.price), ambiguous: price.ambiguous, aiCode: entry.aiCode });
  }
  return result;
}

/**
 * Baca pricelist dan pasangkan dengan master. Tidak menyimpan apa pun.
 * @param {{ buffer: Buffer, kind: 'excel' | 'pdf', priceChoice?: number }} input
 */
export async function previewPricelist({ buffer, kind, priceChoice = 0 }) {
  const resources = await prisma.resource.findMany({ orderBy: [{ type: 'asc' }, { code: 'asc' }] });
  const found = kind === 'pdf' ? await readPdf(buffer, resources) : await readExcel(buffer, priceChoice);
  if (found.items.length === 0 && found.unread.length === 0) {
    throw new PricelistFileError(
      kind === 'pdf'
        ? 'Tidak ada baris harga yang terbaca dari PDF ini. Pastikan isinya daftar harga; PDF hasil scan yang buram juga sering gagal.'
        : 'Tidak ada baris harga yang terbaca. Pastikan ada kolom nama barang dan kolom harga, dan tabelnya disusun ke bawah (satu barang per baris).',
    );
  }
  return {
    rows: matchPricelist(found.items.slice(0, MAX_PRICELIST_ITEMS), resources, { uncertain: found.uncertain }),
    skipped: found.skipped,
    unread: found.unread.slice(0, MAX_UNREAD_SHOWN),
    unreadCount: found.unread.length,
    truncated: Math.max(0, found.items.length - MAX_PRICELIST_ITEMS),
    rowsNotRead: found.rowsNotRead,
    priceColumns: found.priceColumns,
    priceChoice: Math.min(priceChoice, Math.max(0, found.priceColumns.length - 1)),
    uncertain: found.uncertain,
    notes: found.notes ?? [],
  };
}

/** Simpan hasil tinjauan dalam satu transaksi: harga diperbarui, sumber daya baru dibuat dengan kode otomatis. */
export async function applyPricelist({ updates, creates, source }) {
  const today = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date()));
  return prisma.$transaction(
    async (tx) => {
      const existing = await tx.resource.findMany({ select: { id: true, code: true, type: true, name: true } });
      const known = new Set(existing.map((r) => r.id.toString()));
      if (updates.some((u) => !known.has(u.resourceId))) throw new PricelistFileError('Ada sumber daya yang sudah dihapus. Muat ulang halaman, lalu unggah pricelist lagi.');
      // Barang baru yang namanya sudah ada di master hampir pasti salah pilih: seharusnya memperbarui yang ada
      const names = new Map(existing.map((r) => [r.name.trim().toLowerCase(), r]));
      const clash = creates.map((c) => names.get(c.name.toLowerCase())).find(Boolean);
      if (clash) throw new PricelistFileError(`"${clash.name}" sudah ada di master (${clash.code}). Pasangkan baris itu ke ${clash.code}, jangan ditambah sebagai barang baru.`);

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
