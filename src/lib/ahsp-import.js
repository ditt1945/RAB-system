// Import Master AHSP dari Excel: memeriksa isi file dan menyusun rencana perubahan.
// Fungsi di file ini murni (tanpa database dan tanpa pustaka Excel) supaya mudah diuji.
import { parseAngka } from '@/lib/format';
import { LIMITS, roundMoney } from '@/lib/calculations/rab';

export const RESOURCE_SHEET = 'Sumber Daya';
export const AHSP_SHEET = 'AHSP';
export const RESOURCE_COLUMNS = ['Kode', 'Nama', 'Jenis', 'Satuan', 'Harga'];
export const AHSP_COLUMNS = ['Kode AHSP', 'Nama Pekerjaan', 'Satuan', 'Kategori', 'Overhead %', 'Kode Sumber Daya', 'Koefisien'];
export const MAX_IMPORT_ROWS = 5000;
export const MAX_OVERHEAD = 15; // Permen PUPR 8/2023
const TYPES = ['upah', 'bahan', 'alat'];

const text = (value) => (value == null ? '' : String(value).trim());
const number = (value) => (typeof value === 'number' ? (Number.isFinite(value) ? value : null) : parseAngka(text(value)));
const isBlank = (cells) => cells.every((cell) => text(cell) === '');
const key = (value) => text(value).toLowerCase();

/**
 * Periksa baris-baris Excel dan susun rencana import.
 * Semua kesalahan dikumpulkan sekaligus (dengan nama sheet dan nomor baris) supaya bisa diperbaiki dalam satu kali jalan.
 *
 * @param {object} input
 * @param {Array<{ row: number, cells: any[] }>} input.resourceRows baris sheet "Sumber Daya" tanpa judul kolom
 * @param {Array<{ row: number, cells: any[] }>} input.ahspRows baris sheet "AHSP" tanpa judul kolom
 * @param {Array<{ id: any, code: string, name: string }>} input.categories kategori yang sudah ada
 * @param {string[]} input.existingResourceCodes kode sumber daya yang sudah ada di database
 * @param {string[]} input.existingAhspCodes kode AHSP yang sudah ada di database
 * @returns {{ resources: object[], ahsp: object[], errors: Array<{ sheet: string, row: number, message: string }>, summary: object }}
 */
export function planAhspImport({ resourceRows = [], ahspRows = [], categories = [], existingResourceCodes = [], existingAhspCodes = [] }) {
  const errors = [];
  const fail = (sheet, row, message) => errors.push({ sheet, row, message });
  const knownResources = new Set(existingResourceCodes.map(key));
  const knownAhsp = new Set(existingAhspCodes.map(key));

  // ── Sumber daya ────────────────────────────────────────────────────
  const resources = [];
  const resourceInFile = new Set();
  for (const { row, cells } of resourceRows) {
    if (isBlank(cells)) continue;
    const [code, name, type, unit, price] = [text(cells[0]), text(cells[1]), key(cells[2]), text(cells[3]), number(cells[4])];
    const before = errors.length;
    if (!code) fail(RESOURCE_SHEET, row, 'Kode wajib diisi');
    else if (code.length > 20) fail(RESOURCE_SHEET, row, 'Kode maksimal 20 karakter');
    else if (resourceInFile.has(key(code))) fail(RESOURCE_SHEET, row, `Kode "${code}" muncul lebih dari sekali`);
    if (name.length < 2) fail(RESOURCE_SHEET, row, 'Nama minimal 2 karakter');
    else if (name.length > 255) fail(RESOURCE_SHEET, row, 'Nama maksimal 255 karakter');
    if (!TYPES.includes(type)) fail(RESOURCE_SHEET, row, 'Jenis harus upah, bahan, atau alat');
    if (!unit) fail(RESOURCE_SHEET, row, 'Satuan wajib diisi');
    else if (unit.length > 50) fail(RESOURCE_SHEET, row, 'Satuan maksimal 50 karakter');
    if (text(cells[4]) === '') fail(RESOURCE_SHEET, row, 'Harga wajib diisi');
    else if (price === null) fail(RESOURCE_SHEET, row, 'Harga harus angka');
    else if (price < 0) fail(RESOURCE_SHEET, row, 'Harga tidak boleh negatif');
    else if (price > LIMITS.price) fail(RESOURCE_SHEET, row, 'Harga terlalu besar');
    if (code) resourceInFile.add(key(code));
    if (errors.length > before) continue;
    resources.push({ code, name, type, unit, unitPrice: roundMoney(price), action: knownResources.has(key(code)) ? 'update' : 'create' });
  }

  // ── AHSP: satu baris per komponen; kolom kiri boleh dikosongkan di baris lanjutan ──
  const categoryByKey = new Map();
  for (const category of categories) {
    categoryByKey.set(key(category.code), category);
    categoryByKey.set(key(category.name), category);
  }
  const byCode = new Map();
  let current = null;
  for (const { row, cells } of ahspRows) {
    if (isBlank(cells)) continue;
    const code = text(cells[0]);
    if (code) {
      if (code.length > 30) {
        fail(AHSP_SHEET, row, 'Kode AHSP maksimal 30 karakter');
        current = null;
        continue;
      }
      if (!byCode.has(key(code))) byCode.set(key(code), { code, row, name: '', unit: '', category: '', overhead: '', components: [], invalid: false });
      current = byCode.get(key(code));
    }
    if (!current) {
      fail(AHSP_SHEET, row, 'Kode AHSP wajib diisi di baris pertama setiap pekerjaan');
      continue;
    }
    // Data pekerjaan diambil dari baris pertama yang mengisinya
    current.name ||= text(cells[1]);
    current.unit ||= text(cells[2]);
    current.category ||= text(cells[3]);
    if (current.overhead === '' && text(cells[4]) !== '') current.overhead = cells[4];

    const resourceCode = text(cells[5]);
    const coefficient = number(cells[6]);
    if (!resourceCode && text(cells[6]) === '') continue; // baris hanya berisi data pekerjaan
    if (!resourceCode) {
      fail(AHSP_SHEET, row, 'Kode Sumber Daya wajib diisi');
      current.invalid = true;
      continue;
    }
    const before = errors.length;
    if (!resourceInFile.has(key(resourceCode)) && !knownResources.has(key(resourceCode))) {
      fail(AHSP_SHEET, row, `Sumber daya "${resourceCode}" tidak ada di sheet ${RESOURCE_SHEET} maupun di master`);
    }
    if (current.components.some((c) => key(c.resourceCode) === key(resourceCode))) {
      fail(AHSP_SHEET, row, `Sumber daya "${resourceCode}" dobel di AHSP ${current.code}`);
    }
    if (text(cells[6]) === '') fail(AHSP_SHEET, row, 'Koefisien wajib diisi');
    else if (coefficient === null) fail(AHSP_SHEET, row, 'Koefisien harus angka');
    else if (coefficient <= 0) fail(AHSP_SHEET, row, 'Koefisien harus lebih dari 0');
    else if (coefficient > LIMITS.coefficient) fail(AHSP_SHEET, row, 'Koefisien terlalu besar');
    if (errors.length > before) {
      current.invalid = true;
      continue;
    }
    current.components.push({ resourceCode, coefficient: Math.round(coefficient * 1e6) / 1e6 });
  }

  const ahsp = [];
  for (const entry of byCode.values()) {
    const before = errors.length;
    if (entry.name.length < 3) fail(AHSP_SHEET, entry.row, `Nama Pekerjaan AHSP ${entry.code} minimal 3 karakter`);
    else if (entry.name.length > 255) fail(AHSP_SHEET, entry.row, 'Nama Pekerjaan maksimal 255 karakter');
    if (!entry.unit) fail(AHSP_SHEET, entry.row, `Satuan AHSP ${entry.code} wajib diisi`);
    else if (entry.unit.length > 50) fail(AHSP_SHEET, entry.row, 'Satuan maksimal 50 karakter');
    const category = categoryByKey.get(key(entry.category));
    if (!entry.category) fail(AHSP_SHEET, entry.row, `Kategori AHSP ${entry.code} wajib diisi`);
    else if (!category) fail(AHSP_SHEET, entry.row, `Kategori "${entry.category}" belum ada. Buat dulu di tab Kategori, atau pakai kode/nama kategori yang ada.`);
    const overhead = entry.overhead === '' ? 10 : number(entry.overhead);
    if (overhead === null) fail(AHSP_SHEET, entry.row, 'Overhead % harus angka');
    else if (overhead < 0 || overhead > MAX_OVERHEAD) fail(AHSP_SHEET, entry.row, `Overhead % harus antara 0 dan ${MAX_OVERHEAD} (Permen PUPR 8/2023)`);
    if (entry.components.length === 0 && !entry.invalid) fail(AHSP_SHEET, entry.row, `AHSP ${entry.code} belum punya komponen upah/bahan/alat`);
    if (errors.length > before || entry.invalid) continue;
    ahsp.push({
      code: entry.code,
      name: entry.name,
      unit: entry.unit,
      categoryId: String(category.id),
      overheadPercent: Math.round(overhead * 100) / 100,
      components: entry.components,
      action: knownAhsp.has(key(entry.code)) ? 'update' : 'create',
    });
  }

  if (errors.length === 0 && resources.length === 0 && ahsp.length === 0) {
    fail(RESOURCE_SHEET, 2, 'File tidak berisi data. Isi minimal satu baris di sheet Sumber Daya atau AHSP.');
  }
  errors.sort((a, b) => a.sheet.localeCompare(b.sheet) || a.row - b.row);

  const count = (list, action) => list.filter((item) => item.action === action).length;
  return {
    resources,
    ahsp,
    errors,
    summary: {
      resourceCreate: count(resources, 'create'),
      resourceUpdate: count(resources, 'update'),
      ahspCreate: count(ahsp, 'create'),
      ahspUpdate: count(ahsp, 'update'),
      componentCount: ahsp.reduce((sum, item) => sum + item.components.length, 0),
    },
  };
}
