// Pemeriksaan isi file Excel Master AHSP (tanpa database dan tanpa pustaka Excel).
import { describe, expect, it } from 'vitest';
import { planAhspImport } from '../src/lib/ahsp-import.js';

const categories = [{ id: 3n, code: 'DIV-01', name: 'Pekerjaan Tanah & Pasir' }];
const rows = (list, start = 2) => list.map((cells, i) => ({ row: start + i, cells }));
const plan = (input) => planAhspImport({ categories, ...input });

describe('Import Master AHSP dari Excel', () => {
  it('sumber daya dan AHSP yang benar masuk rencana, baris lanjutan mengikuti AHSP di atasnya', () => {
    const result = plan({
      resourceRows: rows([
        ['L.01', 'Pekerja', 'Upah', 'OH', 120000],
        ['L.04', 'Mandor', 'upah', 'OH', '175.000'],
        ['', '', '', '', ''],
      ]),
      ahspRows: rows([
        ['A.2.3.1.1', 'Penggalian 1 m3 Tanah Biasa', 'm3', 'div-01', '', 'L.01', '0,75'],
        ['', '', '', '', '', 'L.04', 0.025],
      ]),
      existingResourceCodes: ['L.01'],
    });
    expect(result.errors).toEqual([]);
    expect(result.resources.map((r) => [r.code, r.type, r.unitPrice, r.action])).toEqual([
      ['L.01', 'upah', 120000, 'update'],
      ['L.04', 'upah', 175000, 'create'],
    ]);
    expect(result.ahsp).toEqual([
      {
        code: 'A.2.3.1.1',
        name: 'Penggalian 1 m3 Tanah Biasa',
        unit: 'm3',
        categoryId: '3',
        overheadPercent: 10,
        action: 'create',
        components: [
          { resourceCode: 'L.01', coefficient: 0.75 },
          { resourceCode: 'L.04', coefficient: 0.025 },
        ],
      },
    ]);
    expect(result.summary).toEqual({ resourceCreate: 1, resourceUpdate: 1, ahspCreate: 1, ahspUpdate: 0, componentCount: 2 });
  });

  it('kategori boleh ditulis dengan namanya, AHSP yang sudah ada ditandai diperbarui', () => {
    const result = plan({
      ahspRows: rows([['a.2.3.1.1', 'Penggalian tanah', 'm3', 'Pekerjaan Tanah & Pasir', 12.5, 'L.01', 1]]),
      existingResourceCodes: ['l.01'],
      existingAhspCodes: ['A.2.3.1.1'],
    });
    expect(result.errors).toEqual([]);
    expect(result.ahsp[0]).toMatchObject({ action: 'update', overheadPercent: 12.5, categoryId: '3' });
  });

  it('kesalahan dikumpulkan dengan sheet dan nomor barisnya, dan baris yang salah tidak ikut rencana', () => {
    const result = plan({
      resourceRows: rows([
        ['M.01', 'Semen', 'material', 'kg', 1500],
        ['M.02', 'Pasir', 'bahan', 'm3', 'mahal'],
        ['M.03', 'Kerikil', 'bahan', 'm3', 300000],
        ['M.03', 'Kerikil lagi', 'bahan', 'm3', 300000],
      ]),
      ahspRows: rows([
        ['A.1', 'Pekerjaan satu', 'm3', 'DIV-99', 20, 'X.99', 0],
        ['A.2', 'Pekerjaan dua', 'm3', 'DIV-01', '', 'M.03', 1],
        ['', '', '', '', '', 'M.03', 2],
        ['A.3', 'Pekerjaan tiga', 'm3', 'DIV-01', '', '', ''],
      ]),
    });
    const messages = result.errors.map((e) => `${e.sheet}#${e.row}: ${e.message}`);
    expect(messages).toEqual([
      'AHSP#2: Sumber daya "X.99" tidak ada di sheet Sumber Daya maupun di master',
      'AHSP#2: Koefisien harus lebih dari 0',
      'AHSP#2: Kategori "DIV-99" belum ada. Buat dulu di tab Kategori, atau pakai kode/nama kategori yang ada.',
      'AHSP#2: Overhead % harus antara 0 dan 15 (Permen PUPR 8/2023)',
      'AHSP#4: Sumber daya "M.03" dobel di AHSP A.2',
      'AHSP#5: AHSP A.3 belum punya komponen upah/bahan/alat',
      'Sumber Daya#2: Jenis harus upah, bahan, atau alat',
      'Sumber Daya#3: Harga harus angka',
      'Sumber Daya#5: Kode "M.03" muncul lebih dari sekali',
    ]);
    expect(result.resources.map((r) => r.code)).toEqual(['M.03']);
    expect(result.ahsp).toEqual([]);
  });

  it('baris komponen tanpa kode AHSP di atasnya ditolak, dan file kosong diberi tahu', () => {
    expect(plan({ ahspRows: rows([['', '', '', '', '', 'L.01', 1]]) }).errors[0].message).toBe('Kode AHSP wajib diisi di baris pertama setiap pekerjaan');
    expect(plan({}).errors[0].message).toMatch(/File tidak berisi data/);
  });
});
