// Import pricelist format bebas: membaca harga dan kolom, mencocokkan dengan master, dan membuat kode baru.
import { describe, expect, it } from 'vitest';
import { codeGenerator, extractPricelistRows, looksLikeThousands, matchPricelist, normalizeUnit, readPrice, similarity, suggestConversion } from '../src/lib/pricelist.js';

const MASTER = [
  { id: 1n, code: 'L.01', name: 'Pekerja Konstruksi', unit: 'OH', unitPrice: 120000, type: 'upah' },
  { id: 2n, code: 'M.01', name: 'Semen Portland (PC) 50kg', unit: 'kg', unitPrice: 1500, type: 'bahan' },
  { id: 3n, code: 'M.02', name: 'Pasir Pasang', unit: 'm3', unitPrice: 280000, type: 'bahan' },
  { id: 4n, code: 'M.03', name: 'Pasir Beton', unit: 'm3', unitPrice: 300000, type: 'bahan' },
  { id: 5n, code: 'M.16', name: 'Keramik Lantai 40x40 cm', unit: 'buah', unitPrice: 9000, type: 'bahan' },
  { id: 6n, code: 'M.07', name: 'Besi Beton Polos 10 mm', unit: 'kg', unitPrice: 14000, type: 'bahan' },
  { id: 7n, code: 'L.02', name: 'Tukang Batu', unit: 'OH', unitPrice: 140000, type: 'upah' },
  { id: 8n, code: 'M.14', name: 'Cat Dasar Tembok', unit: 'kg', unitPrice: 30000, type: 'bahan' },
  { id: 9n, code: 'M.11', name: 'Paku Usuk 5 cm - 10 cm', unit: 'kg', unitPrice: 22000, type: 'bahan' },
];
const price = (value) => {
  const r = readPrice(value);
  return r.ok ? r.price : r.reason;
};

describe('Membaca harga', () => {
  it('menerima berbagai cara penulisan harga', () => {
    expect(price(65000)).toBe(65000);
    expect(price('Rp 65.000')).toBe(65000);
    expect(price('65,000')).toBe(65000);
    expect(price('1,250,000.50')).toBe(1250000.5);
    expect(price('Rp. 65.000,-')).toBe(65000);
    expect(price('65.000.-')).toBe(65000);
    expect(price('1.500,75')).toBe(1500.75);
    expect(price('1.037')).toBe(1037);
    expect(price('65rb')).toBe(65000);
    expect(price('65 ribu')).toBe(65000);
    expect(price('65K')).toBe(65000);
    expect(price('1,5 jt')).toBe(1500000);
    expect(price('@65.000')).toBe(65000);
    expect(price('± 65.000')).toBe(65000);
    expect(price('Rp 65.000 (belum PPN)')).toBe(65000);
    expect(price('65.000 nett')).toBe(65000);
    expect(price('65 000')).toBe(65000);
    expect(readPrice('Rp. 65.000,- /zak')).toMatchObject({ price: 65000, unit: 'zak' });
    expect(readPrice('Rp 120.000 per kaleng')).toMatchObject({ price: 120000, unit: 'kaleng' });
    expect(readPrice("15.000/m'")).toMatchObject({ price: 15000, unit: "m'" });
    expect(readPrice('Rp 65.000 /zak 50kg')).toMatchObject({ price: 65000, unit: 'zak 50kg' });
    expect(price('65.000 + PPN')).toBe(65000);
    expect(price('65.000++')).toBe(65000);
    expect(price('65.000 nego')).toBe(65000);
    expect(price('mulai 65.000')).toBe(65000);
    expect(price('65 ribu rupiah')).toBe(65000);
    expect(price('65.000 IDR')).toBe(65000);
  });

  it('harga yang tidak bisa dipakai dijelaskan alasannya, bukan dibuang diam-diam', () => {
    expect(price('65.000 - 70.000')).toBe('harga berupa kisaran');
    expect(price('65.000 s.d. 70.000')).toBe('harga berupa kisaran');
    expect(price('1/2')).toBe('harga tidak terbaca');
    expect(price('3 x 65.000')).toBe('harga tidak terbaca');
    expect(price('$ 12.50')).toBe('mata uang asing');
    expect(price('USD 12')).toBe('mata uang asing');
    expect(price('call')).toBe('harga tidak terbaca');
    expect(price('#REF!')).toBe('sel berisi galat rumus');
    expect(price(0)).toBe('harga nol atau negatif');
    expect(price(-65000)).toBe('harga nol atau negatif');
    expect(price('-65000')).toBe('harga nol atau negatif');
    expect(price(1e15)).toBe('harga terlalu besar');
    expect(readPrice('')).toMatchObject({ ok: false, empty: true });
  });

  it('angka yang bisa dibaca dua cara ditandai', () => {
    expect(readPrice('1,500')).toMatchObject({ price: 1500, ambiguous: true });
    expect(readPrice('12.5')).toMatchObject({ price: 12.5, ambiguous: true });
    expect(readPrice('1.500')).toMatchObject({ price: 1500, ambiguous: false });
    expect(readPrice('65.000')).toMatchObject({ ambiguous: false });
  });
});

describe('Membaca tabel pricelist format bebas', () => {
  it('menemukan judul kolom di tengah file, melewati judul kelompok dan baris total, mencatat harga yang tak terbaca', () => {
    const result = extractPricelistRows([
      ['TB. SUMBER MAKMUR'],
      ['Daftar harga berlaku Desember 2026'],
      [],
      ['No', 'Kode', 'Nama Barang', 'Sat', 'Harga Satuan (Rp)', 'Keterangan'],
      ['', '', 'A. SEMEN & PASIR'],
      [1, 'SMN-01', 'Semen Tiga Roda 50 kg', 'zak', '65.000', 'ready'],
      [2, 'PSR-01', 'Pasir pasang', 'm3', 285000],
      [3, '', 'Keramik 40x40', 'dus', 'call'],
      ['', '', 'Total', '', 350000],
    ]);
    expect(result.items).toEqual([
      { row: 6, code: 'SMN-01', name: 'Semen Tiga Roda 50 kg', unit: 'zak', price: 65000, ambiguous: false },
      { row: 7, code: 'PSR-01', name: 'Pasir pasang', unit: 'm3', price: 285000, ambiguous: false },
    ]);
    expect(result.unread).toEqual([{ row: 8, name: 'Keramik 40x40', raw: 'call', reason: 'harga tidak terbaca' }]);
    expect(result.skipped).toBe(2);
    expect(result.uncertain).toBe(false);
  });

  it('kolom total dan kolom qty tidak pernah dipakai sebagai harga, di mana pun letaknya', () => {
    const total = extractPricelistRows([
      ['Nama Barang', 'Jumlah Harga', 'Harga Satuan', 'Sat'],
      ['Pasir pasang', 2850000, 285000, 'm3'],
    ]);
    expect(total.items[0]).toMatchObject({ price: 285000, unit: 'm3' });
    expect(total.priceColumns).toEqual([]);
    const qty = extractPricelistRows([
      ['Uraian', 'Vol', 'Sat', 'Harga Satuan', 'Jumlah'],
      ['Pasir beton', 10, 'm3', 315000, 3150000],
    ]);
    expect(qty.items[0].price).toBe(315000);
  });

  it('baris judul palsu dilewati sampai ketemu judul kolom yang diikuti data', () => {
    const { items } = extractPricelistRows([
      ['Daftar Harga', 'Material Bangunan 2026'],
      ['Update', 'Desember'],
      [],
      ['Uraian', 'Sat', 'Harga Satuan'],
      ['Pasir pasang', 'm3', 285000],
    ]);
    expect(items.map((i) => [i.name, i.price])).toEqual([['Pasir pasang', 285000]]);
  });

  it('dua tabel berdampingan dibaca dua-duanya', () => {
    const { items } = extractPricelistRows([
      ['Nama Barang', 'Sat', 'Harga', '', 'Nama Barang', 'Sat', 'Harga'],
      ['Pasir pasang', 'm3', 285000, '', 'Tukang batu', 'hari', 150000],
      ['Pasir beton', 'm3', 315000, '', 'Pekerja', 'hari', 125000],
    ]);
    expect(items.map((i) => `${i.name}/${i.unit}/${i.price}`)).toEqual(['Pasir pasang/m3/285000', 'Tukang batu/hari/150000', 'Pasir beton/m3/315000', 'Pekerja/hari/125000']);
  });

  it('beberapa kolom harga menjadi pilihan, termasuk judul dua baris', () => {
    const rows = [
      ['No', 'Nama Barang', 'Sat', 'Harga', ''],
      ['', '', '', 'Grosir', 'Eceran'],
      [1, 'Pasir pasang', 'm3', 270000, 295000],
    ];
    const first = extractPricelistRows(rows);
    expect(first.priceColumns).toEqual(['Harga Grosir', 'Harga Eceran']);
    expect(first.items[0].price).toBe(270000);
    expect(extractPricelistRows(rows, { priceChoice: 1 }).items[0].price).toBe(295000);
    // Sel yang digabung di Excel terbaca berulang di setiap sel gabungannya
    const merged = extractPricelistRows([['No', 'Nama Barang', 'Sat', 'Harga', 'Harga'], ['No', 'Nama Barang', 'Sat', 'Grosir', 'Eceran'], [1, 'Pasir pasang', 'm3', 270000, 295000]]);
    expect([merged.priceColumns, merged.items.length, merged.unread.length]).toEqual([['Harga Grosir', 'Harga Eceran'], 1, 0]);
    const flat = extractPricelistRows([['Nama', 'Harga Grosir', 'Harga Eceran'], ['Pasir pasang', 270000, 295000]], { priceChoice: 1 });
    expect([flat.priceColumns, flat.items[0].price]).toEqual([['Harga Grosir', 'Harga Eceran'], 295000]);
  });

  it('tanpa judul kolom: kolom ditebak, ditandai tidak pasti, dan kolom angka lain ditawarkan sebagai pilihan', () => {
    const rows = [
      [1, 'Pasir pasang', 'm3', 5000, 285000],
      [2, 'Bata merah', 'bh', 120000, 950],
      [3, 'Paku usuk', 'kg', 800, 21000],
    ];
    const result = extractPricelistRows(rows);
    expect(result.uncertain).toBe(true);
    expect(result.priceColumns).toEqual(['Kolom E', 'Kolom D']);
    expect(result.items.map((i) => [i.name, i.unit, i.price])).toEqual([
      ['Pasir pasang', 'm3', 285000],
      ['Bata merah', 'bh', 950],
      ['Paku usuk', 'kg', 21000],
    ]);
    expect(extractPricelistRows(rows, { priceChoice: 1 }).items[0].price).toBe(5000);
  });

  it('kolom catatan dan harga lama tidak dianggap tabel kedua; harga lama menjadi pilihan kolom', () => {
    const result = extractPricelistRows([
      ['Nama Barang', 'Sat', 'Harga', 'Keterangan', 'Harga Lama'],
      ['Pasir pasang', 'm3', 285000, 'naik per Des', 270000],
    ]);
    expect(result.items.map((i) => [i.name, i.price])).toEqual([['Pasir pasang', 285000]]);
    expect(result.priceColumns).toEqual(['Harga', 'Harga Lama']);
    // Kalau "Keterangan" satu-satunya kolom teks, dialah nama barangnya
    expect(extractPricelistRows([['No', 'Keterangan', 'Harga'], [1, 'Pasir pasang', 285000]]).items[0].name).toBe('Pasir pasang');
  });

  it('merek dan ukuran di kolom terpisah digabung ke nama barang', () => {
    const { items } = extractPricelistRows([
      ['No', 'Nama Barang', 'Merk', 'Ukuran', 'Satuan', 'Harga'],
      [1, 'Besi beton polos', 'KS', '10 mm', 'kg', 14500],
      [2, 'Besi beton polos', 'KS', '12 mm', 'kg', 15500],
      [3, 'Semen Tiga Roda', 'Tiga Roda', '', 'zak', 65000],
    ]);
    expect(items.map((i) => i.name)).toEqual(['Besi beton polos KS 10 mm', 'Besi beton polos KS 12 mm', 'Semen Tiga Roda']);
  });

  it('judul kolom yang menyebut ribuan ditandai, dan "Upah/Hari" dikenali sebagai kolom harga', () => {
    expect(extractPricelistRows([['Nama Barang', 'Sat', 'Harga (Rp.000)'], ['Pasir pasang', 'm3', 285]])).toMatchObject({ thousands: true, items: [{ price: 285 }] });
    expect(extractPricelistRows([['Nama Barang', 'Sat', 'Harga'], ['Pasir pasang', 'm3', 285000]]).thousands).toBe(false);
    const upah = extractPricelistRows([['Jabatan', 'Upah/Hari'], ['Tukang batu', 150000]]);
    expect([upah.uncertain, upah.unread, upah.items[0].price]).toEqual([false, [], 150000]);
  });

  it('judul kelompok yang selnya digabung tidak masuk daftar harga tak terbaca', () => {
    const result = extractPricelistRows([['Nama Barang', 'Sat', 'Harga'], ['A. PASIR', 'A. PASIR', 'A. PASIR'], ['Pasir pasang', 'm3', 285000]]);
    expect([result.unread, result.skipped, result.items.length]).toEqual([[], 1, 1]);
  });

  it('satuan yang menempel di harga ikut terbaca kalau kolom satuan tidak ada', () => {
    const { items } = extractPricelistRows([
      ['Uraian', 'Harga'],
      ['Cat tembok 5 kg', 'Rp 120.000/kaleng'],
    ]);
    expect(items[0]).toMatchObject({ unit: 'kaleng', price: 120000 });
  });

  it('tabel mendatar, tabel tanpa nama, atau tanpa harga menghasilkan daftar kosong, bukan baris ngawur', () => {
    expect(extractPricelistRows([['Nama', 'Pasir pasang', 'Pasir beton'], ['Satuan', 'm3', 'm3'], ['Harga', 285000, 315000]]).items).toEqual([]);
    expect(extractPricelistRows([['a'], ['b']]).items).toEqual([]);
    expect(extractPricelistRows([]).items).toEqual([]);
  });
});

describe('Mencocokkan dengan master', () => {
  it('satuan dengan ejaan berbeda dianggap sama', () => {
    expect(normalizeUnit('Zak')).toBe(normalizeUnit('sak'));
    expect(normalizeUnit('bh')).toBe(normalizeUnit('Buah'));
    expect(normalizeUnit('M³')).toBe(normalizeUnit('m3'));
    expect(normalizeUnit('hari')).toBe(normalizeUnit('OH'));
    expect(normalizeUnit('sak')).not.toBe(normalizeUnit('kg'));
  });

  it('nama sama, singkatan, salah ketik, dan istilah Inggris dikenali; barang lain jenis tidak', () => {
    expect(similarity('Pasir pasang', 'Pasir Pasang')).toBe(1);
    expect(similarity('Keramik lantai 40x40', 'Keramik Lantai 40x40 cm')).toBe(1);
    expect(similarity('Keramik lntai 40x40', 'Keramik Lantai 40x40 cm')).toBe(1);
    expect(similarity('Smn Portland PC 50kg', 'Semen Portland (PC) 50kg')).toBe(1);
    expect(similarity('Portland cement 50 kg', 'Semen Portland (PC) 50kg')).toBeGreaterThanOrEqual(0.45);
    expect(similarity('Paku', 'Paku Usuk 5 cm - 10 cm')).toBeGreaterThanOrEqual(0.45);
    expect(similarity('Cat tembok', 'Cat Dasar Tembok')).toBeLessThan(0.9);
    expect(similarity('Besi beton polos 12 mm', 'Besi Beton Polos 10 mm')).toBeLessThan(0.9);
    expect(similarity('Batu bata', 'Tukang Batu')).toBeLessThan(0.45);
    expect(similarity('Bata merah', 'Batu Belah')).toBe(0);
    expect(similarity('Paku 5 cm', 'Semen Portland (PC) 50kg')).toBe(0);
  });

  it('hanya pasangan yang lolos semua pengaman yang dicentang', () => {
    const rows = matchPricelist(
      [
        { name: 'Pasir pasang', unit: 'm3', price: 285000 },
        { name: 'Semen Portland PC 50kg', unit: 'zak', price: 65000 },
        { name: 'Paku beton 5 cm', unit: 'kg', price: 22000 },
        { name: 'Keramik lantai 40x40 cm', unit: 'bh', price: 9000 },
        { name: 'Cat tembok', unit: 'kg', price: 31000 },
        { name: 'Pasir beton', unit: 'm3', price: 1575000 },
        { name: 'Tukang batu', unit: 'hari', price: 150, ambiguous: false },
        { name: 'Pekerja konstruksi', unit: 'OH', price: 1500, ambiguous: true },
      ],
      MASTER,
    );
    expect(rows[0]).toMatchObject({ resourceId: '3', selected: true });
    expect(rows[1]).toMatchObject({ resourceId: '2', selected: false, unitDiffers: true, conversion: { factor: 50, price: 1300 } });
    expect(rows[2].selected).toBe(false);
    expect(rows[3]).toMatchObject({ resourceId: '5', selected: false, samePrice: true });
    // Mirip tetapi bukan barang yang sama: ditawarkan, tidak dicentang
    expect(rows[4]).toMatchObject({ resourceId: '8', selected: false });
    // Harga melonjak lebih dari 3 kali (salah kolom / salah ribuan)
    expect(rows[5]).toMatchObject({ resourceId: '4', priceJump: true, selected: false });
    expect(rows[6]).toMatchObject({ resourceId: '7', priceJump: true, selected: false });
    expect(rows[7]).toMatchObject({ resourceId: '1', ambiguous: true, selected: false });
  });

  it('kolom harga yang ditebak tidak pernah dicentang otomatis', () => {
    const rows = matchPricelist([{ name: 'Pasir pasang', unit: 'm3', price: 285000 }], MASTER, { uncertain: true });
    expect(rows[0]).toMatchObject({ resourceId: '3', selected: false });
  });

  it('barang yang sama dengan dua harga berbeda tidak dipilihkan; dengan harga sama hanya satu yang dicentang', () => {
    const differ = matchPricelist([{ name: 'Pasir pasang', unit: 'm3', price: 285000 }, { name: 'Pasir pasang', unit: 'm3', price: 299000 }], MASTER);
    expect(differ.map((r) => [r.duplicate, r.selected])).toEqual([[true, false], [true, false]]);
    const same = matchPricelist([{ name: 'Pasir pasang', unit: 'm3', price: 285000 }, { name: 'Pasir Pasang', unit: 'm3', price: 285000 }], MASTER);
    expect(same.map((r) => r.selected)).toEqual([true, false]);
  });

  it('kode yang sama dengan master hanya dipercaya kalau namanya nyambung', () => {
    const rows = matchPricelist([{ code: 'm.03', name: 'Pasir beton cor', unit: 'm3', price: 320000 }, { code: 'M.03', name: 'Engsel pintu', unit: 'bh', price: 320000 }], MASTER);
    expect(rows[0]).toMatchObject({ resourceId: '4', score: 1 });
    expect(rows[1].resourceId).toBeNull();
  });

  it('kode yang menunjuk barang lain padahal namanya persis cocok: ikut nama, ditandai, tidak dicentang', () => {
    const rows = matchPricelist([{ code: 'M.03', name: 'Pasir pasang', unit: 'm3', price: 285000 }, { code: 'M.02', name: 'Pasir beton', unit: 'm3', price: 315000 }], MASTER);
    expect(rows.map((r) => [r.resourceId, r.selected, r.codeConflict?.code])).toEqual([['3', false, 'M.03'], ['4', false, 'M.02']]);
  });

  it('banyak harga sekitar seperseribu harga master berarti file ditulis dalam ribuan', () => {
    const ribuan = matchPricelist([{ name: 'Pasir pasang', unit: 'm3', price: 285 }, { name: 'Tukang batu', unit: 'OH', price: 150 }, { name: 'Engsel', unit: 'bh', price: 35 }], MASTER);
    expect(looksLikeThousands(ribuan, MASTER)).toBe(true);
    const normal = matchPricelist([{ name: 'Pasir pasang', unit: 'm3', price: 285000 }, { name: 'Tukang batu', unit: 'OH', price: 150000 }], MASTER);
    expect(looksLikeThousands(normal, MASTER)).toBe(false);
  });

  it('saran kode dari AI ditawarkan tetapi tidak dicentang, dan diabaikan kalau kodenya tidak ada', () => {
    const rows = matchPricelist([{ name: 'Kuli harian', unit: 'hari', price: 130000, aiCode: 'L.02' }, { name: 'Engsel', unit: 'bh', price: 130000, aiCode: 'X.99' }], MASTER);
    expect(rows[0]).toMatchObject({ resourceId: '7', selected: false });
    expect(rows[1].resourceId).toBeNull();
  });

  it('harga per kemasan ditawarkan menjadi harga per satuan master', () => {
    expect(suggestConversion({ name: 'Semen 50 kg', unit: 'zak', price: 65000 }, 'kg')).toEqual({ factor: 50, price: 1300 });
    expect(suggestConversion({ name: 'Pasir pasang', unit: 'rit (7 m3)', price: 1900000 }, 'm3')).toEqual({ factor: 7, price: 271428.57 });
    expect(suggestConversion({ name: 'Keramik 40x40', unit: 'dus isi 6', price: 57000 }, 'buah')).toEqual({ factor: 6, price: 9500 });
    expect(suggestConversion({ name: 'Bata merah', unit: '1000 bh', price: 950000 }, 'buah')).toEqual({ factor: 1000, price: 950 });
    expect(suggestConversion({ name: 'Besi 10 mm', unit: 'btg 12m', price: 95000 }, 'kg')).toBeNull();
  });
});

describe('Kode sumber daya baru', () => {
  it('melanjutkan pola kode per jenis dan tidak pernah bentrok', () => {
    const next = codeGenerator([...MASTER, { code: 'M.17', type: 'bahan' }, { code: 'M.18', type: 'alat' }]);
    expect(next('bahan')).toBe('M.19');
    expect(next('bahan')).toBe('M.20');
    expect(next('upah')).toBe('L.03');
    expect(next('alat')).toBe('M.21');
  });

  it('master kosong memakai awalan bawaan', () => {
    const next = codeGenerator([]);
    expect([next('upah'), next('bahan'), next('alat')]).toEqual(['L.01', 'M.01', 'E.01']);
  });
});
