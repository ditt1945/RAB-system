// Import Master AHSP dari Excel: memeriksa isi file dan menyusun rencana perubahan.
// Fungsi di file ini murni (tanpa database dan tanpa pustaka Excel) supaya mudah diuji.
// Tiga keluaran: `errors` (file ditolak), `warnings` (boleh disimpan setelah dibaca admin), dan `changes` (apa persisnya yang berubah).
import { angka, parseAngka, rupiah } from '@/lib/format';
import { LIMITS, roundMoney } from '@/lib/calculations/rab';

export const RESOURCE_SHEET = 'Sumber Daya';
export const AHSP_SHEET = 'AHSP';
export const RESOURCE_COLUMNS = ['Kode', 'Nama', 'Jenis', 'Satuan', 'Harga'];
export const AHSP_COLUMNS = ['Kode AHSP', 'Nama Pekerjaan', 'Satuan', 'Kategori', 'Overhead %', 'Kode Sumber Daya', 'Koefisien'];
export const MAX_IMPORT_ROWS = 5000;
export const MAX_OVERHEAD = 15; // Permen PUPR 8/2023
const TYPES = ['upah', 'bahan', 'alat'];
/** Harga yang naik/turun lebih dari sekian kali dianggap janggal dan diberi peringatan. */
const PRICE_JUMP = 3;

const text = (value) => (value == null ? '' : String(value).trim());
const number = (value) => (typeof value === 'number' ? (Number.isFinite(value) ? value : null) : parseAngka(text(value)));
const isBlank = (cells) => cells.every((cell) => text(cell) === '');
const key = (value) => text(value).toLowerCase();
const isFormulaError = (value) => text(value).startsWith('#');
const words = (value) => new Set(key(value).split(/[^a-z0-9]+/).filter((w) => w.length > 2));

/**
 * Periksa baris-baris Excel dan susun rencana import.
 * Semua kesalahan dikumpulkan sekaligus (dengan nama sheet dan nomor baris) supaya bisa diperbaiki dalam satu kali jalan.
 *
 * @param {object} input
 * @param {Array<{ row: number, cells: any[] }>} input.resourceRows baris sheet "Sumber Daya" tanpa judul kolom
 * @param {Array<{ row: number, cells: any[] }>} input.ahspRows baris sheet "AHSP" tanpa judul kolom
 * @param {Array<{ id: any, code: string, name: string }>} input.categories kategori yang sudah ada
 * @param {Array<{ code: string, name: string, type: string, unit: string, unitPrice: any }>} input.existingResources isi master saat ini
 * @param {Array<{ code: string, name: string, unit: string, categoryId: any, overheadPercent: any, components: Array<{ resourceCode: string, coefficient: any }> }>} input.existingAhsp
 */
export function planAhspImport({ resourceRows = [], ahspRows = [], categories = [], existingResources = [], existingAhsp = [] }) {
  const errors = [];
  const warnings = [];
  const changes = [];
  const fail = (sheet, row, message) => errors.push({ sheet, row, message });
  const warn = (sheet, row, message) => warnings.push({ sheet, row, message });
  const knownResources = new Map(existingResources.map((r) => [key(r.code), r]));
  const knownAhsp = new Map(existingAhsp.map((a) => [key(a.code), a]));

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
    if (isFormulaError(cells[4])) fail(RESOURCE_SHEET, row, `Sel Harga berisi galat rumus (${text(cells[4])})`);
    else if (text(cells[4]) === '') fail(RESOURCE_SHEET, row, 'Harga wajib diisi');
    else if (price === null) fail(RESOURCE_SHEET, row, 'Harga harus angka');
    else if (price < 0) fail(RESOURCE_SHEET, row, 'Harga tidak boleh negatif');
    else if (price > LIMITS.price) fail(RESOURCE_SHEET, row, 'Harga terlalu besar');
    if (code) resourceInFile.add(key(code));
    if (errors.length > before) continue;

    const unitPrice = roundMoney(price);
    const old = knownResources.get(key(code));
    const details = [];
    if (!old) {
      if (unitPrice === 0) warn(RESOURCE_SHEET, row, `${code} ${name}: harga 0. AHSP yang memakainya akan dihitung tanpa biaya ini.`);
    } else {
      const oldPrice = Number(old.unitPrice);
      if (old.name !== name) {
        details.push(`nama "${old.name}" → "${name}"`);
        if (![...words(name)].some((w) => words(old.name).has(w))) warn(RESOURCE_SHEET, row, `${code}: nama berubah total dari "${old.name}" menjadi "${name}". Pastikan kodenya tidak tertukar.`);
      }
      if (old.type !== type) {
        details.push(`jenis ${old.type} → ${type}`);
        warn(RESOURCE_SHEET, row, `${code} ${name}: jenis berubah dari ${old.type} menjadi ${type}. Komposisi biaya (upah/bahan/alat) semua AHSP yang memakainya ikut berubah.`);
      }
      if (old.unit !== unit) {
        details.push(`satuan ${old.unit} → ${unit}`);
        warn(RESOURCE_SHEET, row, `${code} ${name}: satuan berubah dari ${old.unit} menjadi ${unit}. Koefisien di AHSP masih dihitung per ${old.unit}; pastikan harga dan koefisiennya ikut disesuaikan.`);
      }
      if (oldPrice !== unitPrice) {
        details.push(`harga ${rupiah(oldPrice)} → ${rupiah(unitPrice)}`);
        if (unitPrice === 0) warn(RESOURCE_SHEET, row, `${code} ${name}: harga menjadi 0 (sebelumnya ${rupiah(oldPrice)}).`);
        else if (oldPrice > 0 && (unitPrice / oldPrice > PRICE_JUMP || unitPrice / oldPrice < 1 / PRICE_JUMP)) {
          warn(RESOURCE_SHEET, row, `${code} ${name}: harga berubah lebih dari ${PRICE_JUMP} kali (${rupiah(oldPrice)} → ${rupiah(unitPrice)}). Periksa angka ribuannya.`);
        }
      }
    }
    const action = !old ? 'create' : details.length ? 'update' : 'same';
    // Kode ditulis seperti di master supaya "m.02" tidak dianggap kode lain
    resources.push({ code: old?.code ?? code, name, type, unit, unitPrice, action });
    if (action !== 'same') changes.push({ kind: 'Sumber daya', code: old?.code ?? code, name, action, details: old ? details : [`${type}, ${rupiah(unitPrice)} per ${unit}`] });
  }

  // ── AHSP: satu baris per komponen; kolom kiri boleh dikosongkan di baris lanjutan ──
  const categoryByKey = new Map();
  const categoryById = new Map();
  for (const category of categories) {
    categoryByKey.set(key(category.code), category);
    categoryByKey.set(key(category.name), category);
    categoryById.set(String(category.id), category);
  }
  const byCode = new Map();
  let current = null;
  for (const { row, cells } of ahspRows) {
    if (isBlank(cells)) continue;
    const code = text(cells[0]);
    const [name, unit, category] = [text(cells[1]), text(cells[2]), text(cells[3])];
    if (code) {
      if (code.length > 30) {
        fail(AHSP_SHEET, row, 'Kode AHSP maksimal 30 karakter');
        current = null;
        continue;
      }
      const existing = byCode.get(key(code));
      if (existing && existing !== current) {
        // Blok yang terpisah hampir pasti salah ketik kode; menggabungkannya diam-diam akan mencampur dua pekerjaan
        fail(AHSP_SHEET, row, `Kode AHSP "${code}" sudah dipakai di baris ${existing.row}. Satukan semua komponennya dalam baris yang berurutan, atau perbaiki kodenya.`);
        existing.invalid = true;
        current = existing;
        continue;
      }
      if (!existing) byCode.set(key(code), { code, row, name: '', unit: '', category: '', overhead: '', components: [], invalid: false });
      current = byCode.get(key(code));
    }
    if (!current) {
      fail(AHSP_SHEET, row, 'Kode AHSP wajib diisi di baris pertama setiap pekerjaan');
      continue;
    }
    // Baris lanjutan yang punya nama/satuan/kategori lain biasanya pekerjaan baru yang kodenya lupa diisi
    const differs = [
      ['Nama Pekerjaan', name, current.name],
      ['Satuan', unit, current.unit],
      ['Kategori', category, current.category],
    ].find(([, value, known]) => value && known && key(value) !== key(known));
    if (differs) {
      fail(
        AHSP_SHEET,
        row,
        code
          ? `${differs[0]} "${differs[1]}" berbeda dengan baris pertama AHSP ${current.code} ("${differs[2]}").`
          : `Baris ini punya ${differs[0]} sendiri ("${differs[1]}") tetapi Kode AHSP kosong. Isi kodenya kalau ini pekerjaan baru, atau kosongkan kolom itu kalau ini komponen lanjutan AHSP ${current.code}.`,
      );
      current.invalid = true;
      continue;
    }
    current.name ||= name;
    current.unit ||= unit;
    current.category ||= category;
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
    const rounded = coefficient === null ? null : Math.round(coefficient * 1e6) / 1e6;
    // Teks "1.000" dibaca seribu (titik = ribuan). Kalau maksudnya satu, hasil hitungnya meleset seribu kali.
    if (typeof cells[6] === 'string' && /^\d{1,3}(\.\d{3})+$/.test(text(cells[6]))) {
      warn(AHSP_SHEET, row, `AHSP ${current.code}: koefisien "${text(cells[6])}" dibaca ${angka(coefficient, 6)} (titik dianggap pemisah ribuan). Kalau maksudnya desimal, pakai koma.`);
    }
    if (isFormulaError(cells[6])) fail(AHSP_SHEET, row, `Sel Koefisien berisi galat rumus (${text(cells[6])})`);
    else if (text(cells[6]) === '') fail(AHSP_SHEET, row, 'Koefisien wajib diisi');
    else if (coefficient === null) fail(AHSP_SHEET, row, 'Koefisien harus angka');
    else if (coefficient <= 0) fail(AHSP_SHEET, row, 'Koefisien harus lebih dari 0');
    else if (rounded === 0) fail(AHSP_SHEET, row, 'Koefisien terlalu kecil: paling kecil 0,000001 (6 angka di belakang koma)');
    else if (coefficient > LIMITS.coefficient) fail(AHSP_SHEET, row, 'Koefisien terlalu besar');
    if (errors.length > before) {
      current.invalid = true;
      continue;
    }
    current.components.push({ resourceCode: knownResources.get(key(resourceCode))?.code ?? resourceCode, coefficient: rounded });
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
    // "10%" yang diketik sebagai teks diterima sebagai 10
    const overhead = entry.overhead === '' ? 10 : number(typeof entry.overhead === 'string' ? entry.overhead.replace(/\s*%\s*$/, '') : entry.overhead);
    // Sel berformat persen di Excel menyimpan 10% sebagai 0,1
    if (overhead !== null && overhead > 0 && overhead < 1) {
      warn(AHSP_SHEET, entry.row, `AHSP ${entry.code}: overhead ${angka(overhead, 2)}% sangat kecil. Kalau maksudnya ${angka(overhead * 100, 2)}% (sel berformat persen di Excel), tulis angkanya ${angka(overhead * 100, 2)} tanpa format persen.`);
    }
    if (isFormulaError(entry.overhead)) fail(AHSP_SHEET, entry.row, `Sel Overhead % berisi galat rumus (${text(entry.overhead)})`);
    else if (overhead === null) fail(AHSP_SHEET, entry.row, 'Overhead % harus angka');
    else if (overhead < 0 || overhead > MAX_OVERHEAD) fail(AHSP_SHEET, entry.row, `Overhead % harus antara 0 dan ${MAX_OVERHEAD} (Permen PUPR 8/2023)`);
    if (entry.components.length === 0 && !entry.invalid) fail(AHSP_SHEET, entry.row, `AHSP ${entry.code} belum punya komponen upah/bahan/alat`);
    if (errors.length > before || entry.invalid) continue;

    const overheadPercent = Math.round(overhead * 100) / 100;
    const old = knownAhsp.get(key(entry.code));
    const details = [];
    if (old) {
      if (old.name !== entry.name) details.push(`nama "${old.name}" → "${entry.name}"`);
      if (old.unit !== entry.unit) {
        details.push(`satuan ${old.unit} → ${entry.unit}`);
        warn(AHSP_SHEET, entry.row, `AHSP ${old.code}: satuan berubah dari ${old.unit} menjadi ${entry.unit}. Volume item RAB yang sudah ada masih dalam ${old.unit}.`);
      }
      if (String(old.categoryId) !== String(category.id)) details.push(`kategori ${categoryById.get(String(old.categoryId))?.name ?? '?'} → ${category.name}`);
      if (Number(old.overheadPercent) !== overheadPercent) details.push(`overhead ${angka(Number(old.overheadPercent), 2)}% → ${angka(overheadPercent, 2)}%`);
      const oldParts = new Map(old.components.map((c) => [key(c.resourceCode), Number(c.coefficient)]));
      const newParts = new Map(entry.components.map((c) => [key(c.resourceCode), c.coefficient]));
      const removed = old.components.filter((c) => !newParts.has(key(c.resourceCode))).map((c) => c.resourceCode);
      const added = entry.components.filter((c) => !oldParts.has(key(c.resourceCode))).map((c) => c.resourceCode);
      const altered = entry.components.filter((c) => oldParts.has(key(c.resourceCode)) && oldParts.get(key(c.resourceCode)) !== c.coefficient);
      if (added.length) details.push(`komponen ditambah: ${added.join(', ')}`);
      if (removed.length) {
        details.push(`komponen dihapus: ${removed.join(', ')}`);
        warn(AHSP_SHEET, entry.row, `AHSP ${old.code}: ${removed.length} dari ${old.components.length} komponen akan dihapus (${removed.join(', ')}) karena tidak ada di file.`);
      }
      for (const c of altered) details.push(`koefisien ${c.resourceCode} ${angka(oldParts.get(key(c.resourceCode)), 6)} → ${angka(c.coefficient, 6)}`);
    }
    const action = !old ? 'create' : details.length ? 'update' : 'same';
    ahsp.push({ code: old?.code ?? entry.code, name: entry.name, unit: entry.unit, categoryId: String(category.id), overheadPercent, components: entry.components, action });
    if (action !== 'same') {
      changes.push({ kind: 'AHSP', code: old?.code ?? entry.code, name: entry.name, action, details: old ? details : [`${entry.components.length} komponen, overhead ${angka(overheadPercent, 2)}%`] });
    }
  }

  if (errors.length === 0 && resources.length === 0 && ahsp.length === 0) {
    fail(RESOURCE_SHEET, 2, 'File tidak berisi data. Isi minimal satu baris di sheet Sumber Daya atau AHSP.');
  }
  const order = (a, b) => a.sheet.localeCompare(b.sheet) || a.row - b.row;
  errors.sort(order);
  warnings.sort(order);

  const count = (list, action) => list.filter((item) => item.action === action).length;
  return {
    resources,
    ahsp,
    errors,
    warnings,
    changes,
    summary: {
      resourceCreate: count(resources, 'create'),
      resourceUpdate: count(resources, 'update'),
      resourceSame: count(resources, 'same'),
      ahspCreate: count(ahsp, 'create'),
      ahspUpdate: count(ahsp, 'update'),
      ahspSame: count(ahsp, 'same'),
      componentCount: ahsp.reduce((sum, item) => sum + item.components.length, 0),
    },
  };
}
