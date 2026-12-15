// Pemeriksaan isi file Excel Master AHSP (tanpa database dan tanpa pustaka Excel).
import { describe, expect, it } from 'vitest';
import { planAhspImport } from '../src/lib/ahsp-import.js';

const categories = [
  { id: 3n, code: 'DIV-01', name: 'Pekerjaan Tanah & Pasir' },
  { id: 4n, code: 'DIV-03', name: 'Pekerjaan Beton' },
];
const existingResources = [
  { code: 'L.01', name: 'Pekerja', type: 'upah', unit: 'OH', unitPrice: 120000 },
  { code: 'M.01', name: 'Semen Portland', type: 'bahan', unit: 'kg', unitPrice: 1500 },
  { code: 'M.02', name: 'Pasir Pasang', type: 'bahan', unit: 'm3', unitPrice: 280000 },
];
const existingAhsp = [
  {
    code: 'A.2.3.1.1', name: 'Penggalian tanah', unit: 'm3', categoryId: 3n, overheadPercent: 10,
    components: [{ resourceCode: 'L.01', coefficient: 0.75 }, { resourceCode: 'M.02', coefficient: 0.1 }],
  },
];
const rows = (list, start = 2) => list.map((cells, i) => ({ row: start + i, cells }));
const plan = (input) => planAhspImport({ categories, existingResources, existingAhsp, ...input });
const messages = (list) => list.map((e) => `${e.sheet}#${e.row}: ${e.message}`);

describe('Import Master AHSP dari Excel', () => {
  it('sumber daya dan AHSP yang benar masuk rencana, baris lanjutan mengikuti AHSP di atasnya', () => {
    const result = plan({
      resourceRows: rows([
        ['L.01', 'Pekerja', 'Upah', 'OH', 125000],
        ['L.04', 'Mandor', 'upah', 'OH', '175.000'],
        ['', '', '', '', ''],
      ]),
      ahspRows: rows([
        ['A.9.1', 'Urugan 1 m3 Tanah', 'm3', 'div-01', '', 'L.01', '0,75'],
        ['', '', '', '', '', 'L.04', 0.025],
      ]),
    });
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.resources.map((r) => [r.code, r.type, r.unitPrice, r.action])).toEqual([
      ['L.01', 'upah', 125000, 'update'],
      ['L.04', 'upah', 175000, 'create'],
    ]);
    expect(result.ahsp).toEqual([
      {
        code: 'A.9.1', name: 'Urugan 1 m3 Tanah', unit: 'm3', categoryId: '3', overheadPercent: 10, action: 'create',
        components: [{ resourceCode: 'L.01', coefficient: 0.75 }, { resourceCode: 'L.04', coefficient: 0.025 }],
      },
    ]);
    expect(result.summary).toMatchObject({ resourceCreate: 1, resourceUpdate: 1, resourceSame: 0, ahspCreate: 1, ahspUpdate: 0, componentCount: 2 });
    expect(result.changes.find((c) => c.code === 'L.01').details).toEqual(['harga Rp 120.000 → Rp 125.000']);
  });

  it('file yang sama persis dengan master tidak mengubah apa pun', () => {
    const result = plan({
      resourceRows: rows([['l.01', 'Pekerja', 'upah', 'OH', 120000]]),
      ahspRows: rows([
        ['a.2.3.1.1', 'Penggalian tanah', 'm3', 'Pekerjaan Tanah & Pasir', 10, 'L.01', 0.75],
        ['', '', '', '', '', 'm.02', '0,1'],
      ]),
    });
    expect(result.errors).toEqual([]);
    expect(result.changes).toEqual([]);
    expect(result.summary).toMatchObject({ resourceSame: 1, ahspSame: 1, resourceUpdate: 0, ahspUpdate: 0 });
    // Kode ditulis seperti di master, bukan seperti di file
    expect([result.resources[0].code, result.ahsp[0].code, result.ahsp[0].components[1].resourceCode]).toEqual(['L.01', 'A.2.3.1.1', 'M.02']);
  });

  it('perubahan yang sah tetapi berisiko diberi peringatan: jenis, satuan, harga 0, harga melonjak, komponen hilang', () => {
    const result = plan({
      resourceRows: rows([
        ['L.01', 'Pekerja', 'bahan', 'OH', 120000],
        ['M.01', 'Semen Portland', 'bahan', 'zak', 1500],
        ['M.02', 'Pasir Pasang', 'bahan', 'm3', 0],
        ['M.09', 'Kawat', 'bahan', 'kg', 0],
        ['M.10', 'Paku', 'bahan', 'kg', 21000],
      ]),
      ahspRows: rows([['A.2.3.1.1', 'Penggalian tanah', 'm2', 'DIV-01', 10, 'L.01', 0.5]], 20),
    });
    expect(result.errors).toEqual([]);
    expect(result.warnings.map((w) => `${w.sheet}#${w.row}`)).toEqual(['AHSP#20', 'AHSP#20', 'Sumber Daya#2', 'Sumber Daya#3', 'Sumber Daya#4', 'Sumber Daya#5']);
    expect(result.warnings.map((w) => w.message).join('\n')).toMatch(/jenis berubah dari upah menjadi bahan[\s\S]*satuan berubah dari kg menjadi zak[\s\S]*harga menjadi 0[\s\S]*harga 0/);
    expect(result.changes.find((c) => c.code === 'A.2.3.1.1').details).toEqual(['satuan m3 → m2', 'komponen dihapus: M.02', 'koefisien L.01 0,75 → 0,5']);

    const jump = plan({ resourceRows: rows([['M.01', 'Semen Portland', 'bahan', 'kg', 1.5]]) });
    expect(jump.warnings[0].message).toMatch(/harga berubah lebih dari 3 kali/);
  });

  it('kesalahan dikumpulkan dengan sheet dan nomor barisnya, dan baris yang salah tidak ikut rencana', () => {
    const result = plan({
      resourceRows: rows([
        ['M.11', 'Semen', 'material', 'kg', 1500],
        ['M.12', 'Pasir', 'bahan', 'm3', 'mahal'],
        ['M.13', 'Kerikil', 'bahan', 'm3', 300000],
        ['M.13', 'Kerikil lagi', 'bahan', 'm3', 300000],
        ['M.14', 'Galat', 'bahan', 'm3', '#DIV/0!'],
      ]),
      ahspRows: rows([
        ['A.1', 'Pekerjaan satu', 'm3', 'DIV-99', 20, 'X.99', 0],
        ['A.2', 'Pekerjaan dua', 'm3', 'DIV-01', '', 'M.13', 1],
        ['', '', '', '', '', 'M.13', 2],
        ['A.3', 'Pekerjaan tiga', 'm3', 'DIV-01', '', '', ''],
        ['A.4', 'Pekerjaan empat', 'm3', 'DIV-01', '', 'L.01', 0.0000001],
      ]),
    });
    expect(messages(result.errors)).toEqual([
      'AHSP#2: Sumber daya "X.99" tidak ada di sheet Sumber Daya maupun di master',
      'AHSP#2: Koefisien harus lebih dari 0',
      'AHSP#2: Kategori "DIV-99" belum ada. Buat dulu di tab Kategori, atau pakai kode/nama kategori yang ada.',
      'AHSP#2: Overhead % harus antara 0 dan 15 (Permen PUPR 8/2023)',
      'AHSP#4: Sumber daya "M.13" dobel di AHSP A.2',
      'AHSP#5: AHSP A.3 belum punya komponen upah/bahan/alat',
      'AHSP#6: Koefisien terlalu kecil: paling kecil 0,000001 (6 angka di belakang koma)',
      'Sumber Daya#2: Jenis harus upah, bahan, atau alat',
      'Sumber Daya#3: Harga harus angka',
      'Sumber Daya#5: Kode "M.13" muncul lebih dari sekali',
      'Sumber Daya#6: Sel Harga berisi galat rumus (#DIV/0!)',
    ]);
    expect(result.resources.map((r) => r.code)).toEqual(['M.13']);
    expect(result.ahsp).toEqual([]);
  });

  it('kode AHSP yang lupa diisi atau terpisah tidak digabung diam-diam', () => {
    const result = plan({
      ahspRows: rows([
        ['A.1', 'Pekerjaan satu', 'm2', 'DIV-01', 10, 'L.01', 1],
        ['', 'Pekerjaan lain tanpa kode', 'm2', 'DIV-01', 10, 'M.01', 1],
        ['A.2', 'Pekerjaan dua', 'm2', 'DIV-01', 10, 'L.01', 1],
        ['A.1', 'Pekerjaan satu', 'm2', 'DIV-01', 10, 'M.02', 1],
        ['A.2', 'Nama lain untuk kode sama', 'm2', 'DIV-01', 10, 'M.02', 1],
      ]),
    });
    expect(messages(result.errors)).toEqual([
      'AHSP#3: Baris ini punya Nama Pekerjaan sendiri ("Pekerjaan lain tanpa kode") tetapi Kode AHSP kosong. Isi kodenya kalau ini pekerjaan baru, atau kosongkan kolom itu kalau ini komponen lanjutan AHSP A.1.',
      'AHSP#5: Kode AHSP "A.1" sudah dipakai di baris 2. Satukan semua komponennya dalam baris yang berurutan, atau perbaiki kodenya.',
      'AHSP#6: Kode AHSP "A.2" sudah dipakai di baris 4. Satukan semua komponennya dalam baris yang berurutan, atau perbaiki kodenya.',
    ]);
    expect(result.ahsp).toEqual([]);
  });

  it('kode AHSP boleh diulang di tiap baris asal berurutan dan datanya sama', () => {
    const result = plan({
      ahspRows: rows([
        ['A.1', 'Pekerjaan satu', 'm2', 'DIV-01', 10, 'L.01', 1],
        ['A.1', 'Pekerjaan satu', 'm2', 'DIV-01', 10, 'M.01', 2],
      ]),
    });
    expect(result.errors).toEqual([]);
    expect(result.ahsp[0].components).toHaveLength(2);
  });

  it('overhead "10%" diterima; overhead 0,1 (sel berformat persen) dan koefisien "1.000" diberi peringatan', () => {
    const result = plan({
      ahspRows: rows([
        ['A.1', 'Overhead teks', 'm2', 'DIV-01', '10%', 'L.01', 1],
        ['A.2', 'Overhead persen Excel', 'm2', 'DIV-01', 0.1, 'L.01', 1],
        ['A.3', 'Koefisien seribu', 'm2', 'DIV-01', 10, 'L.01', '1.000'],
      ]),
    });
    expect(result.errors).toEqual([]);
    expect(result.ahsp.map((a) => [a.overheadPercent, a.components[0].coefficient])).toEqual([[10, 1], [0.1, 1], [10, 1000]]);
    expect(messages(result.warnings)).toEqual([
      'AHSP#3: AHSP A.2: overhead 0,1% sangat kecil. Kalau maksudnya 10% (sel berformat persen di Excel), tulis angkanya 10 tanpa format persen.',
      'AHSP#4: AHSP A.3: koefisien "1.000" dibaca 1.000 (titik dianggap pemisah ribuan). Kalau maksudnya desimal, pakai koma.',
    ]);
  });

  it('baris komponen tanpa kode AHSP di atasnya ditolak, dan file kosong diberi tahu', () => {
    expect(plan({ ahspRows: rows([['', '', '', '', '', 'L.01', 1]]) }).errors[0].message).toBe('Kode AHSP wajib diisi di baris pertama setiap pekerjaan');
    expect(plan({}).errors[0].message).toMatch(/File tidak berisi data/);
  });
});
