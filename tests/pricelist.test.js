// Import pricelist format bebas: membaca kolom, mencocokkan dengan master, dan membuat kode baru.
import { describe, expect, it } from 'vitest';
import { codeGenerator, extractPricelistRows, matchPricelist, normalizeUnit, parsePrice, similarity } from '../src/lib/pricelist.js';

const MASTER = [
  { id: 1n, code: 'L.01', name: 'Pekerja Konstruksi', unit: 'OH', unitPrice: 120000, type: 'upah' },
  { id: 2n, code: 'M.01', name: 'Semen Portland (PC) 50kg', unit: 'kg', unitPrice: 1500, type: 'bahan' },
  { id: 3n, code: 'M.02', name: 'Pasir Pasang', unit: 'm3', unitPrice: 280000, type: 'bahan' },
  { id: 4n, code: 'M.03', name: 'Pasir Beton', unit: 'm3', unitPrice: 300000, type: 'bahan' },
  { id: 5n, code: 'M.16', name: 'Keramik Lantai 40x40 cm', unit: 'buah', unitPrice: 9000, type: 'bahan' },
  { id: 6n, code: 'M.07', name: 'Besi Beton Polos 10 mm', unit: 'kg', unitPrice: 14000, type: 'bahan' },
];

describe('Membaca harga', () => {
  it('menerima berbagai cara penulisan harga', () => {
    expect(parsePrice(65000)).toEqual({ price: 65000, unit: '' });
    expect(parsePrice('Rp 65.000')).toEqual({ price: 65000, unit: '' });
    expect(parsePrice('65,000')).toEqual({ price: 65000, unit: '' });
    expect(parsePrice('1,250,000.50')).toEqual({ price: 1250000.5, unit: '' });
    expect(parsePrice('Rp. 65.000,-')).toEqual({ price: 65000, unit: '' });
    expect(parsePrice('Rp 65.000 / sak')).toEqual({ price: 65000, unit: 'sak' });
    expect(parsePrice('1.500,75')).toEqual({ price: 1500.75, unit: '' });
    expect(parsePrice('hubungi kami')).toBeNull();
    expect(parsePrice(0)).toBeNull();
    expect(parsePrice('')).toBeNull();
  });
});

describe('Membaca tabel pricelist format bebas', () => {
  it('menemukan judul kolom di tengah file, melewati judul kelompok dan baris total', () => {
    const { items, skipped } = extractPricelistRows([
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
    expect(items).toEqual([
      { row: 6, code: 'SMN-01', name: 'Semen Tiga Roda 50 kg', unit: 'zak', price: 65000 },
      { row: 7, code: 'PSR-01', name: 'Pasir pasang', unit: 'm3', price: 285000 },
    ]);
    expect(skipped).toBe(3);
  });

  it('tanpa judul kolom pun kolom nama, satuan, dan harga ditebak dari isinya', () => {
    const { items } = extractPricelistRows([
      [1, 'Semen Gresik 40 kg', 'sak', 'Rp 58.000'],
      [2, 'Pasir beton', 'm3', 'Rp 310.000'],
      [3, 'Bata merah press', 'bh', 950],
    ]);
    expect(items.map((i) => [i.name, i.unit, i.price])).toEqual([
      ['Semen Gresik 40 kg', 'sak', 58000],
      ['Pasir beton', 'm3', 310000],
      ['Bata merah press', 'bh', 950],
    ]);
  });

  it('satuan yang menempel di harga ikut terbaca kalau kolom satuan tidak ada', () => {
    const { items } = extractPricelistRows([
      ['Uraian', 'Harga'],
      ['Cat tembok 5 kg', 'Rp 120.000/kaleng'],
    ]);
    expect(items[0]).toMatchObject({ unit: 'kaleng', price: 120000 });
  });

  it('tabel tanpa nama atau tanpa harga menghasilkan daftar kosong', () => {
    expect(extractPricelistRows([['a'], ['b']]).items).toEqual([]);
    expect(extractPricelistRows([]).items).toEqual([]);
  });
});

describe('Mencocokkan dengan master', () => {
  it('satuan dengan ejaan berbeda dianggap sama', () => {
    expect(normalizeUnit('Zak')).toBe(normalizeUnit('sak'));
    expect(normalizeUnit('bh')).toBe(normalizeUnit('Buah'));
    expect(normalizeUnit('M³')).toBe(normalizeUnit('m3'));
    expect(normalizeUnit('sak')).not.toBe(normalizeUnit('kg'));
  });

  it('barang sejenis mirip, barang lain jenis atau lain ukuran tidak', () => {
    expect(similarity('Pasir pasang', 'Pasir Pasang')).toBe(1);
    expect(similarity('Semen Tiga Roda 50 kg', 'Semen Portland (PC) 50kg')).toBeGreaterThanOrEqual(0.45);
    expect(similarity('Besi beton polos 12 mm', 'Besi Beton Polos 10 mm')).toBeLessThan(0.75);
    expect(similarity('Paku 5 cm', 'Semen Portland (PC) 50kg')).toBe(0);
  });

  it('pasangan yang yakin dan satuannya sama langsung dicentang; yang ragu atau beda satuan tidak', () => {
    const rows = matchPricelist(
      [
        { name: 'Pasir pasang', unit: 'm3', price: 285000 },
        { name: 'Semen Tiga Roda 50 kg', unit: 'zak', price: 65000 },
        { name: 'Paku beton 5 cm', unit: 'kg', price: 22000 },
        { name: 'Keramik lantai 40x40 cm', unit: 'bh', price: 9000 },
      ],
      MASTER,
    );
    expect(rows[0]).toMatchObject({ resourceId: '3', selected: true, unitDiffers: false });
    expect(rows[1]).toMatchObject({ resourceId: '2', selected: false, unitDiffers: true });
    expect(rows[2]).toMatchObject({ resourceId: null, selected: false });
    // Harga sama dengan master: dipasangkan tetapi tidak perlu disimpan
    expect(rows[3]).toMatchObject({ resourceId: '5', selected: false, samePrice: true });
  });

  it('kode yang sama persis menang, dan satu sumber daya hanya dicentang untuk satu baris', () => {
    const rows = matchPricelist(
      [
        { name: 'Pasir pasang ex Lumajang', unit: 'm3', price: 290000 },
        { name: 'Pasir pasang', unit: 'm3', price: 285000 },
        { code: 'm.03', name: 'Agregat halus', unit: 'm3', price: 320000 },
      ],
      MASTER,
    );
    expect(rows.map((r) => [r.resourceId, r.selected])).toEqual([
      ['3', false],
      ['3', true],
      ['4', true],
    ]);
  });

  it('saran kode dari AI dipakai kalau pencocokan kata tidak yakin, dan diabaikan kalau kodenya tidak ada', () => {
    const rows = matchPricelist(
      [
        { name: 'Kuli harian', unit: 'hari', price: 130000, aiCode: 'L.01' },
        { name: 'Kuli harian', unit: 'hari', price: 130000, aiCode: 'X.99' },
      ],
      MASTER,
    );
    expect(rows[0]).toMatchObject({ resourceId: '1', unitDiffers: false });
    expect(rows[1].resourceId).toBeNull();
  });
});

describe('Kode sumber daya baru', () => {
  it('melanjutkan pola kode per jenis dan tidak pernah bentrok', () => {
    const next = codeGenerator([...MASTER, { code: 'M.17', type: 'bahan' }, { code: 'M.18', type: 'alat' }]);
    expect(next('bahan')).toBe('M.19');
    expect(next('bahan')).toBe('M.20');
    expect(next('upah')).toBe('L.02');
    expect(next('alat')).toBe('M.21');
  });

  it('master kosong memakai awalan bawaan', () => {
    const next = codeGenerator([]);
    expect([next('upah'), next('bahan'), next('alat')]).toEqual(['L.01', 'M.01', 'E.01']);
  });
});
