// Import pricelist kontraktor/toko (format bebas) ke master harga upah, bahan, alat.
// Fungsi di file ini murni (tanpa database, Excel, atau AI) supaya mudah diuji:
// 1) menemukan kolom nama/satuan/harga di tabel yang formatnya tidak kita atur,
// 2) mencocokkan tiap baris dengan sumber daya di master,
// 3) membuat kode untuk sumber daya baru.
import { parseAngka } from '@/lib/format';
import { LIMITS, roundMoney } from '@/lib/calculations/rab';

export const MAX_PRICELIST_ITEMS = 500;
/** Skor minimal supaya sebuah sumber daya ditawarkan sebagai pasangan. */
export const SUGGEST_SCORE = 0.45;
/** Skor minimal supaya pasangan langsung dicentang tanpa perlu ditinjau satu per satu. */
export const CONFIDENT_SCORE = 0.75;

const text = (value) => (value == null ? '' : String(value).replace(/\s+/g, ' ').trim());

// Judul kolom yang umum dipakai di pricelist toko bangunan / kontraktor
const HEADER = {
  price: /harga|price|tarif|\brp\b|\bhrg\b/,
  unit: /^(sat|satuan|unit|uom)\b/,
  code: /kode|code|sku|part ?no/,
  name: /nama|uraian|barang|material|bahan|item|deskripsi|description|produk|product|keterangan|pekerja|jabatan/,
};

/**
 * Harga dari sel pricelist → { price, unit } atau null.
 * Menerima angka, "Rp 65.000", "65,000" (ribuan gaya Inggris), "65.000,-", dan "65.000/sak" (satuan ikut terbaca).
 */
export function parsePrice(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? { price: value, unit: '' } : null;
  let t = text(value).toLowerCase();
  if (!t) return null;
  let unit = '';
  const per = t.match(/^(.*\d[\d.,]*)\s*(?:\/|per\s+)\s*([a-z0-9²³]{1,10})\.?$/);
  if (per) [, t, unit] = per;
  t = t.replace(/^(idr|rp)\.?\s*/, '').replace(/,-+$|\.-+$|,00$/, '').replace(/\s/g, '');
  // "65,000" atau "1,250,000.50": koma sebagai pemisah ribuan
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '').replace('.', ',');
  const price = parseAngka(t);
  return price !== null && price > 0 ? { price, unit } : null;
}

/** Cari baris judul dan letak kolomnya di 40 baris pertama. */
function findHeader(rows) {
  for (let index = 0; index < Math.min(rows.length, 40); index += 1) {
    const columns = {};
    rows[index].forEach((cell, col) => {
      const label = text(cell).toLowerCase();
      if (!label || label.length > 40) return;
      // Urutan penting: "Harga Satuan" adalah kolom harga, bukan kolom satuan
      for (const key of ['price', 'unit', 'code', 'name']) {
        if (HEADER[key].test(label) && columns[key] === undefined) {
          columns[key] = col;
          return;
        }
      }
    });
    if (columns.name !== undefined && columns.price !== undefined) return { index, columns };
  }
  return null;
}

/** Tanpa judul kolom: tebak dari isinya. Kolom teks terpanjang = nama, kolom angka terbanyak = harga, teks pendek = satuan. */
function guessColumns(rows) {
  const stats = [];
  for (const cells of rows.slice(0, 200)) {
    cells.forEach((cell, col) => {
      const s = (stats[col] ||= { words: 0, length: 0, prices: 0, short: 0 });
      const value = text(cell);
      if (!value) return;
      const priced = parsePrice(cell);
      if (priced && priced.price >= 100) s.prices += 1;
      else if (/[a-z]/i.test(value)) {
        if (value.length <= 6) s.short += 1;
        else {
          s.words += 1;
          s.length += value.length;
        }
      }
    });
  }
  const best = (score, exclude = []) => {
    let pick;
    stats.forEach((s, col) => {
      if (!s || exclude.includes(col) || score(s) <= 0) return;
      if (pick === undefined || score(s) > score(stats[pick])) pick = col;
    });
    return pick;
  };
  const name = best((s) => s.length);
  const price = best((s) => s.prices, [name]);
  if (name === undefined || price === undefined) return null;
  return { index: -1, columns: { name, price, unit: best((s) => s.short, [name, price]) } };
}

/**
 * Ambil daftar harga dari tabel berformat bebas.
 * @param {any[][]} rows isi satu sheet, baris demi baris
 * @returns {{ items: Array<{ row: number, code: string, name: string, unit: string, price: number }>, skipped: number }}
 */
export function extractPricelistRows(rows) {
  const header = findHeader(rows) ?? guessColumns(rows);
  if (!header) return { items: [], skipped: 0 };
  const { columns } = header;
  const items = [];
  let skipped = 0;
  rows.forEach((cells, index) => {
    if (index <= header.index) return;
    const name = text(cells[columns.name]);
    const priced = parsePrice(cells[columns.price]);
    if (!name && !priced) return; // baris kosong
    // Judul kelompok ("A. SEMEN"), baris total, atau harga kosong: dilewati dan dihitung
    if (name.length < 2 || !priced || priced.price > LIMITS.price || /^(sub ?total|total|jumlah)\b/i.test(name)) {
      skipped += 1;
      return;
    }
    items.push({
      row: index + 1,
      code: columns.code === undefined ? '' : text(cells[columns.code]).slice(0, 20),
      name: name.slice(0, 255),
      unit: (columns.unit === undefined ? '' : text(cells[columns.unit]) || priced.unit).slice(0, 50) || priced.unit,
      price: roundMoney(priced.price),
    });
  });
  return { items, skipped };
}

// ── Pencocokan dengan master ──────────────────────────────────────────
const UNIT_ALIASES = [
  ['buah', 'bh', 'biji', 'pcs', 'pc', 'unit', 'ea'],
  ['kg', 'kilogram', 'kilo'],
  ['m3', 'm³', 'kubik', 'meter kubik'],
  ['m2', 'm²', 'meter persegi'],
  ['m', "m'", 'm1', 'meter', 'mtr'],
  ['sak', 'zak', 'sack'],
  ['batang', 'btg'],
  ['lembar', 'lbr', 'lb'],
  ['liter', 'ltr', 'lt', 'l'],
  ['oh', 'hari', 'org/hari', 'orang/hari', 'hok'],
  ['jam', 'hour'],
  ['kaleng', 'klg', 'pail', 'galon', 'gln'],
  ['dus', 'box', 'kotak'],
  ['rit', 'truk', 'truck'],
];
const UNIT_GROUP = new Map(UNIT_ALIASES.flatMap((group) => group.map((alias) => [alias, group[0]])));

/** "Zak", "sak." → "sak"; satuan yang tidak dikenal dikembalikan apa adanya (huruf kecil). */
export function normalizeUnit(unit) {
  const key = text(unit).toLowerCase().replace(/\.$/, '');
  return UNIT_GROUP.get(key) ?? key;
}

// Kata yang tidak membedakan barang
const NOISE = new Set(['dan', 'atau', 'untuk', 'per', 'ex', 'merk', 'merek', 'uk', 'ukuran', 'type', 'tipe', 'kw', 'the', 'di', 'isi']);

/** "Semen Portland (PC) 50kg" → ["semen","portland","pc","50","kg"] */
export function tokenize(name) {
  return text(name)
    .toLowerCase()
    .replace(/(\d)[.,](\d)/g, '$1_$2') // 2,5 tetap satu angka
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(' ')
    .filter((token) => token && !NOISE.has(token));
}

/** Kemiripan dua nama (0..1): porsi kata yang sama, dengan kata pertama (jenis barang) berbobot lebih. */
export function similarity(a, b) {
  const [ta, tb] = [tokenize(a), tokenize(b)];
  if (ta.length === 0 || tb.length === 0) return 0;
  const setB = new Set(tb);
  const same = (token) => setB.has(token) || (token.length >= 4 && tb.some((other) => other.length >= 4 && (other.startsWith(token) || token.startsWith(other))));
  const setA = new Set(ta);
  const shared = [...setA].filter(same).length;
  if (shared === 0) return 0;
  const dice = (2 * shared) / (setA.size + setB.size);
  // Barang yang jenisnya beda ("Semen" vs "Pasir") tidak boleh dianggap mirip hanya karena ukurannya sama
  const headMatch = same(ta[0]) || setA.has(tb[0]);
  const sameNumbers = tb.filter((t) => /^\d/.test(t)).every((t) => ta.includes(t)) && ta.filter((t) => /^\d/.test(t)).every((t) => tb.includes(t));
  let score = dice * (headMatch ? 1 : 0.5);
  if (!sameNumbers) score *= 0.8; // "Besi 10 mm" bukan "Besi 12 mm"
  return Math.min(1, Math.round(score * 100) / 100);
}

/**
 * Pasangkan tiap baris pricelist dengan sumber daya master.
 * `selected` hanya true kalau pasangannya meyakinkan DAN satuannya sama, dan satu sumber daya hanya dicentang sekali
 * (pricelist sering memuat beberapa merek untuk barang yang sama).
 *
 * @param {Array<{ name: string, unit: string, price: number, code?: string, aiCode?: string }>} items
 * @param {Array<{ id: any, code: string, name: string, unit: string, unitPrice: any, type: string }>} resources
 */
export function matchPricelist(items, resources) {
  const byCode = new Map(resources.map((r) => [r.code.toLowerCase(), r]));
  const matched = items.map((item, index) => {
    let best = null;
    let score = 0;
    const exact = byCode.get(text(item.code).toLowerCase()) ?? null;
    const fromAi = byCode.get(text(item.aiCode).toLowerCase()) ?? null;
    if (exact) [best, score] = [exact, 1];
    else {
      for (const resource of resources) {
        const s = similarity(item.name, resource.name);
        if (s > score) [best, score] = [resource, s];
      }
      // Saran AI dipakai kalau pencocokan kata tidak yakin, tetapi tetap di bawah batas centang otomatis: tebakan AI harus ditinjau
      if (fromAi && score < CONFIDENT_SCORE) [best, score] = [fromAi, Math.max(score, 0.7)];
    }
    if (score < SUGGEST_SCORE) best = null;
    const unitDiffers = Boolean(best && item.unit && normalizeUnit(item.unit) !== normalizeUnit(best.unit));
    return {
      key: index,
      row: item.row ?? null,
      name: item.name,
      unit: item.unit,
      price: item.price,
      resourceId: best ? String(best.id) : null,
      score: best ? score : 0,
      unitDiffers,
      selected: Boolean(best) && score >= CONFIDENT_SCORE && !unitDiffers && Number(best.unitPrice) !== item.price,
      samePrice: Boolean(best) && Number(best.unitPrice) === item.price,
    };
  });

  // Satu sumber daya hanya boleh dicentang sekali: pertahankan yang skornya tertinggi
  const winner = new Map();
  for (const m of matched) {
    if (!m.selected) continue;
    const current = winner.get(m.resourceId);
    if (!current || m.score > current.score) winner.set(m.resourceId, m);
  }
  for (const m of matched) if (m.selected && winner.get(m.resourceId) !== m) m.selected = false;
  return matched;
}

// ── Kode untuk sumber daya baru ───────────────────────────────────────
const DEFAULT_PREFIX = { upah: 'L.', bahan: 'M.', alat: 'E.' };

/**
 * Pembuat kode berikutnya per jenis, mengikuti pola yang sudah dipakai di master ("M.01", "M.02", … → "M.27").
 * @param {Array<{ code: string, type: string }>} resources
 * @returns {(type: string) => string}
 */
export function codeGenerator(resources) {
  const used = new Set(resources.map((r) => r.code.toLowerCase()));
  const state = {};
  for (const type of Object.keys(DEFAULT_PREFIX)) {
    const counts = new Map();
    let width = 2;
    for (const r of resources) {
      const m = r.type === type && r.code.match(/^(.*?)(\d+)$/);
      if (!m) continue;
      const entry = counts.get(m[1]) ?? { count: 0, max: 0 };
      counts.set(m[1], { count: entry.count + 1, max: Math.max(entry.max, Number(m[2])) });
      width = Math.max(width, m[2].length);
    }
    const [prefix, entry] = [...counts].sort((a, b) => b[1].count - a[1].count)[0] ?? [DEFAULT_PREFIX[type], { max: 0 }];
    state[type] = { prefix, next: entry.max + 1, width: Math.min(width, 6) };
  }
  return (type) => {
    const s = state[type] ?? state.bahan;
    for (;;) {
      const code = `${s.prefix}${String(s.next).padStart(s.width, '0')}`.slice(0, 20);
      s.next += 1;
      if (!used.has(code.toLowerCase())) {
        used.add(code.toLowerCase());
        return code;
      }
    }
  };
}
