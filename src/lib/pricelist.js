// Import pricelist kontraktor/toko (format bebas) ke master harga upah, bahan, alat.
// Fungsi di file ini murni (tanpa database, Excel, atau AI) supaya mudah diuji:
// 1) membaca harga yang ditulis dengan berbagai gaya,
// 2) menemukan kolom nama/satuan/harga di tabel yang formatnya tidak kita atur,
// 3) mencocokkan tiap baris dengan sumber daya di master, dengan pengaman sebelum dicentang otomatis,
// 4) membuat kode untuk sumber daya baru.
import { parseAngka } from '@/lib/format';
import { LIMITS, roundMoney } from '@/lib/calculations/rab';

export const MAX_PRICELIST_ITEMS = 500;
export const MAX_UNREAD_SHOWN = 50;
/** Skor minimal supaya sebuah sumber daya ditawarkan sebagai pasangan. */
export const SUGGEST_SCORE = 0.45;
/** Skor minimal supaya pasangan langsung dicentang: namanya harus (nyaris) sama, bukan sekadar mirip. */
export const CONFIDENT_SCORE = 0.9;
/** Harga yang naik/turun lebih dari sekian kali dari harga master dianggap janggal (salah kolom, salah satuan, salah baca ribuan). */
export const PRICE_JUMP = 3;

const text = (value) => (value == null ? '' : String(value).replace(/\s+/g, ' ').trim());

// ── Membaca harga ─────────────────────────────────────────────────────
const MULTIPLIER = { rb: 1e3, ribu: 1e3, k: 1e3, jt: 1e6, juta: 1e6, miliar: 1e9, milyar: 1e9 };

/**
 * Baca satu sel harga.
 * @returns {{ ok: true, price: number, unit: string, ambiguous: boolean } | { ok: false, empty: boolean, reason: string }}
 * `ambiguous` = angkanya bisa dibaca dua cara ("1,500" = 1.500 atau 1,5), jadi perlu dilihat manusia.
 */
export function readPrice(value) {
  const bad = (reason) => ({ ok: false, empty: false, reason });
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return bad('bukan angka');
    if (value <= 0) return bad('harga nol atau negatif');
    return value > LIMITS.price ? bad('harga terlalu besar') : { ok: true, price: value, unit: '', ambiguous: false };
  }
  let t = text(value).toLowerCase();
  if (!t) return { ok: false, empty: true, reason: 'tanpa harga' };
  if (t.startsWith('#')) return bad('sel berisi galat rumus');
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return bad('sel berisi tanggal, bukan harga');
  if (/\$|usd|eur|sgd|€|¥|£/.test(t)) return bad('mata uang asing');
  t = t
    .replace(/\(.*?\)/g, ' ') // catatan dalam kurung: "(belum PPN)"
    .replace(/\+\s*ppn|\+\+|\b(inc|incl|exc|excl|belum|sudah|termasuk)\.?\s*ppn\b/g, ' ') // "65.000 + PPN", "65.000++"
    .replace(/\bnett?o?\b|\bfranco\b|\bloco\b|\bnego\b|\bmulai\b|\bdari\b|\brupiah\b/g, ' ')
    .replace(/(\d)\s*idr\b/, '$1')
    .replace(/[.,]-+/g, '') // "65.000,-" dan "65.000.-"
    .trim();
  if (/^-\s*\d/.test(t)) return bad('harga nol atau negatif');
  t = t.replace(/^[@±~+\-–\s]*(?:idr|rp)?\.?\s*/, '');
  if (/\d\s*(?:-|–|~|s\.?\/?d\.?|sampai)\s*(?:rp\.?\s*)?\d/.test(t)) return bad('harga berupa kisaran');

  let unit = '';
  // "65.000/zak", "750rb per hari", "15.000/m'", "65.000 /zak 50kg". Satuannya harus mengandung huruf: "1/2" bukan harga per satuan.
  const per = t.match(/^(.*?\d[\d.,]*\s*[a-z]{0,6})\s*(?:\/|per\s+)\s*([a-z0-9²³'][a-z0-9²³' ]{0,14}?)\.?$/);
  if (per && /[a-z]/.test(per[2])) [, t, unit] = per;

  let multiplier = 1;
  const suffix = t.match(/^([\d.,\s]*\d)\s*(rb|ribu|k|jt|juta|miliar|milyar)$/);
  if (suffix) {
    t = suffix[1];
    multiplier = MULTIPLIER[suffix[2]];
  }
  t = t.replace(/\s/g, '').replace(/,00$/, '');
  // Bisa dibaca dua cara: "1,500" (ribuan gaya Inggris atau desimal) dan "12.5" (desimal atau ribuan yang terpotong)
  const ambiguous = multiplier === 1 && (/^\d{1,3},\d{3}$/.test(t) || /^\d+\.\d{1,2}$/.test(t));
  // "65,000" atau "1,250,000.50": koma sebagai pemisah ribuan
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '').replace('.', ',');
  const parsed = parseAngka(t);
  if (parsed === null) return bad('harga tidak terbaca');
  const price = parsed * multiplier;
  if (price <= 0) return bad('harga nol atau negatif');
  if (price > LIMITS.price) return bad('harga terlalu besar');
  return { ok: true, price, unit, ambiguous };
}

// ── Menemukan kolom ───────────────────────────────────────────────────
// Urutan penting: "Jumlah Harga" adalah total (bukan harga satuan), "Harga Satuan" adalah harga (bukan satuan).
const HEADER = [
  ['total', /^(jumlah harga|total harga|sub ?total|total|jumlah|amount|nilai)\b/],
  ['qty', /^(qty|kuantitas|quantity|stok|stock|vol|volume|banyak|banyaknya|isi|sisa)\b/],
  ['price', /harga|price|tarif|\brp\b|\bhrg\b|^(upah|gaji|ongkos|biaya|sewa)\s*(\/|per\b)/],
  ['unit', /^(sat|satuan|unit|uom)\b/],
  ['code', /kode|code|sku|part ?no/],
  // Kolom catatan bukan nama barang, kecuali memang tidak ada kolom nama lain
  ['note', /^(keterangan|ket|catatan|note|notes|remark|remarks)\b/],
  // Merek/ukuran/tipe yang dipisah dari nama digabungkan kembali ke nama barang
  ['attr', /^(merk|merek|brand|ukuran|size|dimensi|tipe|type|spesifikasi|spek|spec)\b/],
  ['name', /nama|uraian|barang|material|bahan|item|deskripsi|description|produk|product|pekerja|jabatan/],
  ['no', /^(no|no\.|nomor|#)$/],
];
const TOTAL_ROW = /^(sub ?total|grand total|total|jumlah|ppn|pajak|diskon|discount)\b/i;
const columnLetter = (col) => (col < 26 ? '' : String.fromCharCode(64 + Math.floor(col / 26))) + String.fromCharCode(65 + (col % 26));

function classify(cell) {
  const label = text(cell).toLowerCase();
  if (!label || label.length > 40) return null;
  return HEADER.find(([, pattern]) => pattern.test(label))?.[0] ?? null;
}

/**
 * Pecah satu baris judul menjadi kelompok kolom. Dua tabel yang diletakkan berdampingan menghasilkan dua kelompok;
 * beberapa kolom harga dalam satu kelompok (Grosir, Eceran) menjadi pilihan harga.
 */
function headerGroups(cells, noteAsName = false) {
  const groups = [];
  let current = null;
  cells.forEach((cell, col) => {
    let key = classify(cell);
    if (key === 'note') key = noteAsName ? 'name' : null;
    if (!key) return;
    if (!current || (['name', 'code', 'unit', 'no'].includes(key) && current[key] !== undefined)) {
      current = { prices: [], attrs: [] };
      groups.push(current);
    }
    if (key === 'price') current.prices.push({ col, label: text(cell) });
    else if (key === 'attr') current.attrs.push(col);
    else if (current[key] === undefined) {
      current[key] = col;
      if (key === 'name') current.nameLabel = text(cell);
    }
  });
  const valid = groups.filter((g) => g.name !== undefined && g.prices.length > 0);
  return valid.length === 0 && !noteAsName && cells.some((cell) => classify(cell) === 'note') ? headerGroups(cells, true) : valid;
}

/** Judul kolom harga yang menyebut ribuan: "Harga (Rp.000)", "Harga (x1000)", "Harga (ribuan)". */
const THOUSANDS_LABEL = /ribuan|x\s*1\.?000|\(\s*(?:rp\.?\s*)?[.,]?000\s*\)|dalam ribu/i;

/** Baris kedua judul ("Grosir | Eceran" di bawah "Harga" yang digabung) → pilihan harga per sub-kolom. */
function applySubHeader(group, below) {
  // Sel judul yang digabung (merge) terbaca berulang: "Harga | Harga" di atas "Grosir | Eceran", dan "Nama Barang" lagi di baris kedua
  const merged = group.prices.every((p) => p.label === group.prices[0].label);
  const nameBelow = below ? text(below[group.name]) : '';
  if (!below || !merged || (nameBelow && nameBelow !== group.nameLabel)) return false;
  const [{ col, label }] = group.prices;
  const options = [];
  for (let c = col; c < below.length; c += 1) {
    const sub = text(below[c]);
    if (!sub || readPrice(below[c]).ok || (c !== col && classify(below[c]) && classify(below[c]) !== 'price')) break;
    options.push({ col: c, label: sub.toLowerCase().includes(label.toLowerCase()) ? sub : `${label} ${sub}` });
  }
  if (options.length < 2) {
    // Bukan judul dua baris: kolom "Harga" kembar tanpa sub-judul dibedakan dengan huruf kolomnya
    if (group.prices.length > 1) group.prices = group.prices.map((p) => ({ ...p, label: `${p.label} (kolom ${columnLetter(p.col)})` }));
    return false;
  }
  group.prices = options;
  return true;
}

function collect(rows, start, groups, choice, { numericNames = true } = {}) {
  const items = [];
  const unread = [];
  let skipped = 0;
  for (let index = start; index < rows.length; index += 1) {
    const cells = rows[index] ?? [];
    for (const group of groups) {
      const priceCol = (group.prices[choice] ?? group.prices[0]).col;
      const baseName = text(cells[group.name]);
      // "Besi beton polos" + merek "KS" + ukuran "10 mm" → satu nama, supaya dua ukuran tidak terlihat kembar
      const name = [baseName, ...(group.attrs ?? []).map((col) => text(cells[col])).filter((part) => part && !baseName.toLowerCase().includes(part.toLowerCase()))].join(' ');
      const price = readPrice(cells[priceCol]);
      const raw = text(cells[priceCol]);
      if (!baseName && !price.ok) continue; // baris kosong
      // Judul kelompok yang selnya digabung terbaca berulang di semua kolom; baris judul di file tanpa judul yang dikenali tidak berangka
      if (!price.ok && (raw === baseName || (!numericNames && !/\d/.test(raw)))) {
        skipped += 1;
        continue;
      }
      // Judul kelompok ("A. SEMEN") dan baris total dilewati
      if (baseName.length < 2 || TOTAL_ROW.test(baseName) || (!numericNames && /^[\d.,\s]+$/.test(baseName))) {
        skipped += 1;
        continue;
      }
      if (!price.ok) {
        if (price.empty) skipped += 1;
        else unread.push({ row: index + 1, name: name.slice(0, 120), raw: raw.slice(0, 60), reason: price.reason });
        continue;
      }
      const ownUnit = group.unit === undefined ? '' : text(cells[group.unit]);
      items.push({
        row: index + 1,
        code: group.code === undefined ? '' : text(cells[group.code]).slice(0, 20),
        name: name.slice(0, 255),
        unit: (ownUnit || price.unit).slice(0, 50),
        price: roundMoney(price.price),
        ambiguous: price.ambiguous,
      });
    }
  }
  return { items, unread, skipped };
}

/** Tanpa judul kolom: tebak dari isinya. Kalau ada lebih dari satu kolom angka, pengguna yang memilih mana harganya. */
function guessGroups(rows) {
  const stats = [];
  for (const cells of rows.slice(0, 200)) {
    (cells ?? []).forEach((cell, col) => {
      const s = (stats[col] ||= { col, length: 0, prices: 0, short: 0, filled: 0, sequence: true, last: null });
      const value = text(cell);
      if (!value) return;
      s.filled += 1;
      const price = readPrice(cell);
      if (price.ok && !/[a-z]/i.test(value.replace(/rp|idr|rb|ribu|jt|juta/gi, ''))) {
        s.prices += 1;
        if (s.last !== null && price.price !== s.last + 1) s.sequence = false;
        s.last = price.price;
      } else if (/[a-z]/i.test(value)) {
        if (value.length <= 6) s.short += 1;
        else s.length += value.length;
      }
    });
  }
  const columns = stats.filter(Boolean);
  const name = [...columns].sort((a, b) => b.length - a.length)[0];
  if (!name || name.length === 0) return null;
  // Kolom nomor urut (1, 2, 3, …) bukan harga
  const prices = columns.filter((s) => s.col !== name.col && s.prices >= Math.max(1, s.filled * 0.6) && !(s.sequence && s.prices > 1));
  if (prices.length === 0) return null;
  const unit = columns.filter((s) => s.col !== name.col && s.short > 0 && !prices.includes(s)).sort((a, b) => b.short - a.short)[0];
  return [{ name: name.col, unit: unit?.col, attrs: [], prices: prices.map((s) => ({ col: s.col, label: `Kolom ${columnLetter(s.col)}` })).reverse() }];
}

/**
 * Ambil daftar harga dari tabel berformat bebas.
 * @param {any[][]} rows isi satu sheet, baris demi baris
 * @param {{ priceChoice?: number }} [options] pilihan kolom harga kalau ada lebih dari satu
 * @returns {{ items: object[], unread: object[], skipped: number, priceColumns: string[], uncertain: boolean, thousands: boolean }}
 * `uncertain` = kolom harga ditebak tanpa judul, jadi tidak ada baris yang boleh dicentang otomatis.
 * `thousands` = judul kolom harga menyebut ribuan ("Harga (Rp.000)"); angkanya belum dikalikan, pengguna yang memutuskan.
 */
export function extractPricelistRows(rows, { priceChoice = 0 } = {}) {
  // Baris judul pertama yang benar-benar diikuti data. Baris seperti "Daftar Harga | Material Bangunan" tidak dihitung.
  let unreadable = null; // judul kolom ketemu tetapi tak satu pun harganya terbaca: dipakai kalau tidak ada yang lebih baik
  for (let index = 0; index < Math.min(rows.length, 100); index += 1) {
    const groups = headerGroups(rows[index] ?? []);
    if (groups.length === 0) continue;
    const hasSub = groups.map((group) => applySubHeader(group, rows[index + 1])).some(Boolean);
    const usedLabel = (groups[0].prices[priceChoice] ?? groups[0].prices[0]).label;
    const found = {
      ...collect(rows, index + (hasSub ? 2 : 1), groups, priceChoice),
      priceColumns: groups[0].prices.length > 1 ? groups[0].prices.map((p) => p.label) : [],
      uncertain: false,
      thousands: THOUSANDS_LABEL.test(usedLabel) || (rows[index] ?? []).some((cell) => THOUSANDS_LABEL.test(text(cell)) && classify(cell) === 'price'),
    };
    if (found.items.length > 0) return found;
    if (found.unread.length > 0) unreadable ??= found;
  }
  const guessed = guessGroups(rows);
  if (guessed) {
    const found = collect(rows, 0, guessed, priceChoice, { numericNames: false });
    if (found.items.length > 0) return { ...found, priceColumns: guessed[0].prices.length > 1 ? guessed[0].prices.map((p) => p.label) : [], uncertain: true, thousands: false };
  }
  return unreadable ?? { items: [], unread: [], skipped: 0, priceColumns: [], uncertain: false, thousands: false };
}

// ── Pencocokan dengan master ──────────────────────────────────────────
const UNIT_ALIASES = [
  ['buah', 'bh', 'biji', 'pcs', 'pc', 'unit', 'ea'],
  ['kg', 'kilogram', 'kilo'],
  ['m3', 'm³', 'kubik', 'meter kubik'],
  ['m2', 'm²', 'meter persegi'],
  ['m', "m'", 'm1', 'meter', 'mtr'],
  ['sak', 'zak', 'sack', 'bag'],
  ['batang', 'btg'],
  ['lembar', 'lbr', 'lb'],
  ['liter', 'ltr', 'lt', 'l'],
  ['oh', 'hari', 'org/hari', 'orang/hari', 'hok', 'day'],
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

// Kata yang tidak membedakan barang (kata sambung dan satuan ukuran; angkanya sendiri tetap dibandingkan)
const NOISE = new Set(['dan', 'atau', 'untuk', 'per', 'ex', 'merk', 'merek', 'uk', 'ukuran', 'type', 'tipe', 'kw', 'the', 'di', 'isi', 'x', 'cm', 'mm', 'kg', 'gr', 'm', 'inch']);
// Singkatan dan istilah Inggris yang umum di pricelist
const WORD_ALIAS = {
  smn: 'semen', cement: 'semen', psr: 'pasir', sand: 'pasir', tk: 'tukang', tkg: 'tukang', mason: 'tukang', krmk: 'keramik', tile: 'keramik', tiles: 'keramik',
  brick: 'bata', bricks: 'bata', nail: 'paku', nails: 'paku', paint: 'cat', worker: 'pekerja', labor: 'pekerja', labour: 'pekerja', kuli: 'pekerja', kenek: 'pekerja',
  steel: 'besi', rebar: 'besi', plywood: 'triplek', multiplek: 'triplek', wood: 'kayu', timber: 'kayu', foreman: 'mandor', gravel: 'kerikil', split: 'kerikil', stone: 'batu',
  molen: 'mixer',
};

/** "Smn Portland (PC) 50kg" → ["semen","portland","pc","50"] */
export function tokenize(name) {
  return text(name)
    .toLowerCase()
    .replace(/(\d)[.,](\d)/g, '$1_$2') // 2,5 tetap satu angka
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/[^a-z0-9_]+/g, ' ')
    .split(' ')
    .map((token) => WORD_ALIAS[token] ?? token)
    .filter((token) => token && !NOISE.has(token));
}

/** Sama, salah satunya awalan yang lain, atau beda satu huruf (salah ketik: "lntai" ~ "lantai"). Hanya untuk kata yang cukup panjang. */
function nearlySame(a, b) {
  if (a === b) return true;
  if (/\d/.test(a) || /\d/.test(b) || Math.min(a.length, b.length) < 5) return false;
  if (a.startsWith(b) || b.startsWith(a)) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let [i, j, edits] = [0, 0, 0];
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else {
      i += 1;
      j += 1;
    }
  }
  return true;
}

/** Kemiripan dua nama (0..1): porsi kata yang sama; kata pertama (jenis barang) dan angka ukuran harus cocok. */
export function similarity(a, b) {
  const [ta, tb] = [[...new Set(tokenize(a))], [...new Set(tokenize(b))]];
  if (ta.length === 0 || tb.length === 0) return 0;
  const shared = ta.filter((token) => tb.some((other) => nearlySame(token, other))).length;
  if (shared === 0) return 0;
  let score = (2 * shared) / (ta.length + tb.length);
  // Semua kata di pricelist ada di nama master ("Paku" ⊂ "Paku Usuk 5 cm - 10 cm"): layak ditawarkan, belum tentu sama
  if (shared === ta.length) score = Math.max(score, 0.6);
  // Kata pertama menentukan jenis barang: "Batu bata" bukan "Tukang Batu"
  if (!nearlySame(ta[0], tb[0])) score *= 0.6;
  const numbers = (tokens) => tokens.filter((t) => /^\d/.test(t)).sort().join(' ');
  if (numbers(ta) !== numbers(tb)) score *= 0.8; // "Besi 10 mm" bukan "Besi 12 mm"
  return Math.min(1, Math.round(score * 100) / 100);
}

/**
 * Kalau pricelist menjual per kemasan ("zak" berisi 50 kg) sedangkan master per isi ("kg"),
 * tawarkan harga per satuan master. Hanya tawaran; pengguna yang memutuskan.
 * @returns {{ factor: number, price: number } | null}
 */
export function suggestConversion(item, masterUnit) {
  const target = normalizeUnit(masterUnit);
  const sources = [item.unit, item.name].map((s) => text(s).toLowerCase());
  for (const source of sources) {
    for (const m of source.matchAll(/(\d+(?:[.,]\d+)?)\s*([a-z²³'][a-z0-9²³']*)/g)) {
      const factor = Number(m[1].replace(',', '.'));
      if (normalizeUnit(m[2]) === target && factor > 1) return { factor, price: roundMoney(item.price / factor) };
    }
  }
  // "dus isi 6", "1000 bh" tanpa menyebut satuan isinya: hanya kalau master dihitung per biji
  if (['buah', 'lembar', 'batang'].includes(target)) {
    const m = sources[0].match(/(?:isi|@)\s*(\d+)/) ?? sources[0].match(/^(\d+)\s/);
    if (m && Number(m[1]) > 1) return { factor: Number(m[1]), price: roundMoney(item.price / Number(m[1])) };
  }
  return null;
}

/**
 * Pasangkan tiap baris pricelist dengan sumber daya master.
 * Baris hanya dicentang otomatis kalau SEMUA pengaman lolos: nama (nyaris) sama, satuan sama, harga tidak melonjak,
 * angkanya tidak bermakna ganda, tidak ada baris lain untuk barang yang sama, dan kolom harganya tidak ditebak.
 *
 * @param {Array<{ name: string, unit: string, price: number, code?: string, aiCode?: string, ambiguous?: boolean }>} items
 * @param {Array<{ id: any, code: string, name: string, unit: string, unitPrice: any, type: string }>} resources
 * @param {{ uncertain?: boolean }} [options]
 */
export function matchPricelist(items, resources, { uncertain = false } = {}) {
  const byCode = new Map(resources.map((r) => [r.code.toLowerCase(), r]));
  const matched = items.map((item, index) => {
    let best = null;
    let score = 0;
    const exact = byCode.get(text(item.code).toLowerCase()) ?? null;
    const fromAi = byCode.get(text(item.aiCode).toLowerCase()) ?? null;
    for (const resource of resources) {
      const s = similarity(item.name, resource.name);
      if (s > score) [best, score] = [resource, s];
    }
    // Kode di file menunjuk satu barang, tetapi namanya (nyaris) persis sama dengan barang LAIN: jangan percaya kodenya, minta ditinjau
    const codeConflict = exact && best && exact !== best && score >= CONFIDENT_SCORE ? { code: exact.code, name: exact.name } : null;
    // Kode yang sama dengan master hanya dipercaya kalau namanya juga nyambung: kode toko bisa kebetulan sama.
    // Saat bentrok, pasangan mengikuti nama; barisnya ditandai dan tidak dicentang.
    if (!codeConflict && exact && (exact === best || similarity(item.name, exact.name) >= SUGGEST_SCORE)) [best, score] = [exact, 1];
    // Saran AI dipakai kalau pencocokan kata tidak yakin, tetapi tetap di bawah batas centang otomatis: tebakan AI harus ditinjau
    else if (!codeConflict && fromAi && score < CONFIDENT_SCORE) [best, score] = [fromAi, Math.max(score, 0.7)];
    if (score < SUGGEST_SCORE) best = null;

    const masterPrice = best ? Number(best.unitPrice) : 0;
    const unitDiffers = Boolean(best && item.unit && normalizeUnit(item.unit) !== normalizeUnit(best.unit));
    const ratio = masterPrice > 0 ? item.price / masterPrice : 1;
    return {
      key: index,
      row: item.row ?? null,
      sheet: item.sheet ?? null,
      codeConflict,
      name: item.name,
      unit: item.unit,
      price: item.price,
      resourceId: best ? String(best.id) : null,
      score: best ? score : 0,
      unitDiffers,
      conversion: unitDiffers ? suggestConversion(item, best.unit) : null,
      priceJump: Boolean(best) && !unitDiffers && (ratio > PRICE_JUMP || ratio < 1 / PRICE_JUMP),
      ambiguous: Boolean(item.ambiguous),
      duplicate: false,
      samePrice: Boolean(best) && masterPrice === item.price,
      selected: false,
    };
  });

  // Barang yang sama muncul beberapa kali dengan harga berbeda: tidak ada yang dipilihkan
  const perResource = new Map();
  for (const m of matched) if (m.resourceId && m.score >= CONFIDENT_SCORE) perResource.set(m.resourceId, [...(perResource.get(m.resourceId) ?? []), m]);
  for (const group of perResource.values()) {
    if (new Set(group.map((m) => m.price)).size > 1) for (const m of group) m.duplicate = true;
  }
  const taken = new Set();
  for (const m of matched) {
    const safe = m.resourceId && m.score >= CONFIDENT_SCORE && !m.unitDiffers && !m.priceJump && !m.ambiguous && !m.duplicate && !m.codeConflict && !m.samePrice && !uncertain;
    if (!safe || taken.has(m.resourceId)) continue;
    m.selected = true;
    taken.add(m.resourceId);
  }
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

/**
 * Banyak harga yang sekitar seperseribu harga master berarti pricelist ditulis dalam ribuan rupiah (285 = Rp 285.000).
 * @param {Array<{ price: number, resourceId: string | null, unitDiffers: boolean }>} rows hasil matchPricelist
 * @param {Array<{ id: any, unitPrice: any }>} resources
 */
export function looksLikeThousands(rows, resources) {
  const priceOf = new Map(resources.map((r) => [String(r.id), Number(r.unitPrice)]));
  const comparable = rows.filter((r) => r.resourceId && !r.unitDiffers && priceOf.get(r.resourceId) > 0);
  const tiny = comparable.filter((r) => {
    const ratio = (r.price * 1000) / priceOf.get(r.resourceId);
    return ratio > 1 / PRICE_JUMP && ratio < PRICE_JUMP && r.price / priceOf.get(r.resourceId) < 1 / PRICE_JUMP;
  });
  return tiny.length >= 2 && tiny.length >= comparable.length * 0.6;
}
