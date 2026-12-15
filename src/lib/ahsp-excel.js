// Baca dan tulis file Excel Master AHSP (khusus server). Aturan isinya ada di ahsp-import.js.
import ExcelJS from 'exceljs';
import { prisma } from '@/lib/prisma';
import { captureMaster, recordImport } from '@/lib/import-batch';
import { cellValue } from '@/lib/excel-cell';
import { AHSP_COLUMNS, AHSP_SHEET, MAX_IMPORT_ROWS, MAX_OVERHEAD, planAhspImport, RESOURCE_COLUMNS, RESOURCE_SHEET } from '@/lib/ahsp-import';

export class ImportFileError extends Error {}

const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

/** Baris data satu sheet (tanpa judul kolom). Judul kolom harus sama dengan template. */
function readSheet(workbook, name, columns) {
  const sheet = workbook.worksheets.find((ws) => sameName(ws.name, name));
  if (!sheet) return null;
  const header = columns.map((_, i) => cellValue(sheet.getRow(1).getCell(i + 1).value));
  if (!columns.every((label, i) => sameName(header[i], label))) {
    throw new ImportFileError(`Judul kolom sheet "${name}" tidak sesuai template. Urutannya harus: ${columns.join(', ')}.`);
  }
  if (sheet.actualRowCount - 1 > MAX_IMPORT_ROWS) {
    throw new ImportFileError(`Sheet "${name}" berisi lebih dari ${MAX_IMPORT_ROWS} baris. Pecah menjadi beberapa file.`);
  }
  const rows = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    rows.push({ row: rowNumber, cells: columns.map((_, i) => cellValue(row.getCell(i + 1).value)) });
  });
  return rows;
}

/** Baca file .xlsx dan periksa isinya terhadap master yang ada. Melempar ImportFileError kalau filenya tidak bisa dipakai. */
export async function readAhspImport(buffer) {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw new ImportFileError('File tidak bisa dibaca. Pastikan berformat Excel .xlsx.');
  }
  const resourceRows = readSheet(workbook, RESOURCE_SHEET, RESOURCE_COLUMNS);
  const ahspRows = readSheet(workbook, AHSP_SHEET, AHSP_COLUMNS);
  if (!resourceRows && !ahspRows) {
    throw new ImportFileError(`Sheet "${RESOURCE_SHEET}" dan "${AHSP_SHEET}" tidak ditemukan. Gunakan template yang diunduh dari halaman ini.`);
  }

  const [categories, existingResources, existingAhsp] = await Promise.all([
    prisma.ahspCategory.findMany({ select: { id: true, code: true, name: true } }),
    prisma.resource.findMany({ select: { code: true, name: true, type: true, unit: true, unitPrice: true } }),
    prisma.ahsp.findMany({
      select: { code: true, name: true, unit: true, categoryId: true, overheadPercent: true, components: { select: { coefficient: true, resource: { select: { code: true } } } } },
    }),
  ]);
  return planAhspImport({
    resourceRows: resourceRows ?? [],
    ahspRows: ahspRows ?? [],
    categories,
    existingResources,
    existingAhsp: existingAhsp.map((a) => ({ ...a, components: a.components.map((c) => ({ resourceCode: c.resource.code, coefficient: c.coefficient })) })),
  });
}

/**
 * Simpan rencana import dalam satu transaksi: semua tersimpan, atau tidak sama sekali.
 * Sumber daya dan AHSP dicocokkan dengan kodenya; komponen AHSP yang sudah ada diganti dengan isi file.
 * Data yang tidak ada di file, dan baris yang isinya sama dengan master, tidak disentuh.
 */
export async function applyAhspImport(plan, meta = {}) {
  // Bentrok dengan penyimpanan lain yang berjalan bersamaan: ulangi sekali lagi sebelum menyerah
  try {
    return await applyAhspImportOnce(plan, meta);
  } catch (error) {
    if (error?.code !== 'P2002' && error?.code !== 'P2034') throw error;
    return applyAhspImportOnce(plan, meta);
  }
}

async function applyAhspImportOnce(plan, { userId, fileName }) {
  const resources = plan.resources.filter((r) => r.action !== 'same');
  const ahsp = plan.ahsp.filter((a) => a.action !== 'same');
  await prisma.$transaction(
    async (tx) => {
      // Keadaan sebelum import, untuk riwayat (supaya import ini bisa dibatalkan sendiri)
      const touched = { resourceCodes: resources.map((r) => r.code), ahspCodes: ahsp.map((a) => a.code) };
      const before = await captureMaster(tx, touched);

      for (const { code, name, type, unit, unitPrice } of resources) {
        await tx.resource.upsert({ where: { code }, create: { code, name, type, unit, unitPrice }, update: { name, type, unit, unitPrice } });
      }
      const resourceId = new Map((await tx.resource.findMany({ select: { id: true, code: true } })).map((r) => [r.code.toLowerCase(), r.id]));
      for (const item of ahsp) {
        const data = { name: item.name, unit: item.unit, categoryId: BigInt(item.categoryId), overheadPercent: item.overheadPercent };
        const saved = await tx.ahsp.upsert({ where: { code: item.code }, create: { code: item.code, ...data }, update: data, select: { id: true } });
        await tx.ahspComponent.deleteMany({ where: { ahspId: saved.id } });
        await tx.ahspComponent.createMany({
          data: item.components.map((c) => ({ ahspId: saved.id, resourceId: resourceId.get(c.resourceCode.toLowerCase()), coefficient: c.coefficient })),
        });
      }
      await recordImport(tx, { kind: 'ahsp', fileName, userId, before, after: await captureMaster(tx, touched) });
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
}

/** File Excel berisi master saat ini (atau contoh kalau master masih kosong): dipakai sebagai template sekaligus cadangan. */
export async function buildAhspWorkbook() {
  const [resources, list, categories] = await Promise.all([
    prisma.resource.findMany({ orderBy: [{ type: 'asc' }, { code: 'asc' }] }),
    prisma.ahsp.findMany({
      include: { category: true, components: { include: { resource: true }, orderBy: { id: 'asc' } } },
      orderBy: [{ category: { sortOrder: 'asc' } }, { code: 'asc' }],
    }),
    prisma.ahspCategory.findMany({ orderBy: { sortOrder: 'asc' } }),
  ]);

  const workbook = new ExcelJS.Workbook();
  const styleHeader = (sheet, widths) => {
    sheet.columns = widths.map((width) => ({ width }));
    const header = sheet.getRow(1);
    header.font = { bold: true };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
  };

  const guide = workbook.addWorksheet('Petunjuk');
  guide.columns = [{ width: 110 }];
  [
    'IMPORT MASTER AHSP',
    '',
    `1. Sheet "${RESOURCE_SHEET}": satu baris per upah, bahan, atau alat. Jenis diisi upah, bahan, atau alat.`,
    `2. Sheet "${AHSP_SHEET}": satu baris per komponen. Kode AHSP, Nama Pekerjaan, Satuan, Kategori, dan Overhead % cukup diisi di baris pertama tiap pekerjaan.`,
    '3. Kode Sumber Daya harus ada di sheet Sumber Daya atau sudah ada di master.',
    `4. Kategori diisi kode atau nama kategori yang sudah ada: ${categories.map((c) => `${c.code} (${c.name})`).join(', ') || 'belum ada kategori, buat dulu di tab Kategori'}.`,
    `5. Overhead % antara 0 dan ${MAX_OVERHEAD} (Permen PUPR 8/2023). Dikosongkan = 10.`,
    '6. Kode yang sudah ada di master akan DIPERBARUI (komponen AHSP diganti dengan isi file); kode baru akan ditambahkan. Data yang tidak ada di file tidak diubah.',
    '7. Jangan mengubah nama sheet dan judul kolom. Angka boleh memakai koma desimal.',
  ].forEach((line, i) => {
    guide.getCell(i + 1, 1).value = line;
    if (i === 0) guide.getCell(1, 1).font = { bold: true, size: 13 };
  });

  const resourceSheet = workbook.addWorksheet(RESOURCE_SHEET);
  resourceSheet.addRow(RESOURCE_COLUMNS);
  styleHeader(resourceSheet, [14, 48, 10, 12, 16]);
  const resourceData = resources.length
    ? resources.map((r) => [r.code, r.name, r.type, r.unit, Number(r.unitPrice)])
    : [
        ['L.01', 'Pekerja', 'upah', 'OH', 120000],
        ['M.01', 'Semen Portland (PC) 50kg', 'bahan', 'kg', 1500],
      ];
  resourceData.forEach((row) => resourceSheet.addRow(row));

  const ahspSheet = workbook.addWorksheet(AHSP_SHEET);
  ahspSheet.addRow(AHSP_COLUMNS);
  styleHeader(ahspSheet, [16, 60, 10, 16, 12, 18, 12]);
  for (const item of list) {
    item.components.forEach((component, index) => {
      ahspSheet.addRow(
        index === 0
          ? [item.code, item.name, item.unit, item.category.code, Number(item.overheadPercent), component.resource.code, Number(component.coefficient)]
          : ['', '', '', '', '', component.resource.code, Number(component.coefficient)],
      );
    });
  }
  if (list.length === 0) {
    ahspSheet.addRow(['A.2.3.1.1', 'Penggalian 1 m3 Tanah Biasa Sedalam 1 meter', 'm3', categories[0]?.code ?? '', 10, 'L.01', 0.75]);
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
