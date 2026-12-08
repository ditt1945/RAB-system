// Logika akses data RAB dengan Prisma tiruan (tanpa database): cek kepemilikan, snapshot harga,
// dan validasi lain yang tidak tercakup oleh test mesin hitung.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  project: { findFirst: vi.fn() },
  ahsp: { findUnique: vi.fn(), findMany: vi.fn() },
  ahspCategory: { findMany: vi.fn() },
}));
vi.mock('@/lib/prisma', () => ({ prisma: db }));

const { buildRabItemData, findOwnedProject, loadProjectRab } = await import('../src/lib/rab-data.js');
const { aiAcceptSchema, ahspSchema } = await import('../src/lib/validation/schemas.js');
const { responseSchema } = await import('../src/lib/ai/gemini.js');
const { isPrivateIp } = await import('../src/lib/pdf/logo.js');
const { normalizePastedNumber } = await import('../src/components/inputs.jsx');

const AHSP = {
  id: 7n,
  code: 'A.4.1.1.17',
  name: 'Pasang 1 m2 dinding bata merah',
  unit: 'm2',
  isActive: true,
  overheadPercent: 10,
  category: { id: 1n, name: 'Pekerjaan Dinding' },
  components: [
    { coefficient: 0.3, resource: { id: 1n, code: 'L.01', name: 'Pekerja', unit: 'OH', type: 'upah', unitPrice: 100000 } },
    { coefficient: 70, resource: { id: 2n, code: 'M.01', name: 'Bata merah', unit: 'bh', type: 'bahan', unitPrice: 1000 } },
  ],
};
// HSP = (30.000 + 70.000) × 1,1 = 110.000

beforeEach(() => vi.clearAllMocks());

describe('Cek kepemilikan', () => {
  it('proyek selalu dicari dengan createdBy pengguna yang login', async () => {
    db.project.findFirst.mockResolvedValue(null);
    await findOwnedProject(5n, 9n);
    expect(db.project.findFirst).toHaveBeenCalledWith({ where: { id: 5n, createdBy: 9n } });
  });

  it('data RAB proyek orang lain tidak dimuat (null)', async () => {
    db.project.findFirst.mockResolvedValue(null);
    expect(await loadProjectRab(5n, 9n)).toBeNull();
    expect(db.project.findFirst.mock.calls[0][0].where).toEqual({ id: 5n, createdBy: 9n });
  });

  it('id kosong tidak pernah menjalankan query', async () => {
    expect(await findOwnedProject(null, 9n)).toBeNull();
    expect(db.project.findFirst).not.toHaveBeenCalled();
  });
});

describe('Item RAB dari AHSP', () => {
  it('item baru memakai harga, uraian, dan satuan AHSP terkini dari server', async () => {
    db.ahsp.findUnique.mockResolvedValue(AHSP);
    const { data } = await buildRabItemData({ ahspId: '7', volume: 2, unitPrice: 1 });
    expect(data).toMatchObject({ unitPrice: 110000, subtotal: 220000, name: AHSP.name, unit: 'm2', code: AHSP.code, groupName: 'Pekerjaan Dinding' });
  });

  it('edit item dengan AHSP sama mempertahankan snapshot utuh (harga + uraian + satuan)', async () => {
    db.ahsp.findUnique.mockResolvedValue({ ...AHSP, name: 'Nama baru', unit: 'm3' });
    const old = { unitPrice: '95000.50', code: 'A.4.1.1.17', name: 'Nama lama', unit: 'm2' };
    const { data } = await buildRabItemData({ ahspId: '7', volume: 2 }, { keep: old });
    expect(data).toMatchObject({ unitPrice: '95000.50', name: 'Nama lama', unit: 'm2', subtotal: 190001 });
  });

  it('AHSP nonaktif ditolak untuk item baru, tetapi item lama tetap bisa diedit', async () => {
    db.ahsp.findUnique.mockResolvedValue({ ...AHSP, isActive: false });
    expect((await buildRabItemData({ ahspId: '7', volume: 1 })).error).toMatch(/dinonaktifkan/);
    const kept = await buildRabItemData({ ahspId: '7', volume: 1 }, { keep: { unitPrice: 100, code: 'X', name: 'Lama', unit: 'm2' } });
    expect(kept.error).toBeUndefined();
  });

  it('AHSP yang tidak ada → error, bukan crash', async () => {
    db.ahsp.findUnique.mockResolvedValue(null);
    expect((await buildRabItemData({ ahspId: '99', volume: 1 })).error).toBe('AHSP tidak ditemukan');
  });
});

describe('Validasi lain', () => {
  it('saran AI yang sama tidak bisa dimasukkan dua kali dalam satu permintaan', () => {
    const parsed = aiAcceptSchema.safeParse({ requestId: '1', items: [{ ahspId: '7', volume: 1 }, { ahspId: '7', volume: 2 }] });
    expect(parsed.success).toBe(false);
  });

  it('overhead AHSP maksimal 15% (Permen PUPR 8/2023)', () => {
    const base = { code: 'X.1', name: 'Uji', unit: 'm2', categoryId: '1', components: [{ resourceId: '1', coefficient: 1 }] };
    expect(ahspSchema.safeParse({ ...base, overheadPercent: 15 }).success).toBe(true);
    expect(ahspSchema.safeParse({ ...base, overheadPercent: 16 }).error.issues[0].message).toMatch(/maksimal 15%/);
  });

  it('balasan AI dibatasi jumlah dan panjangnya', () => {
    const parsed = responseSchema.parse({
      items: Array.from({ length: 200 }, (_, i) => ({ ahspCode: `A.${i}`, volume: 1, reason: 'x'.repeat(5000) })),
      outOfCatalog: [],
      notes: 'y'.repeat(10000),
    });
    expect(parsed.items).toHaveLength(60);
    expect(parsed.items[0].reason).toHaveLength(500);
    expect(parsed.notes).toHaveLength(2000);
  });
});

describe('Logo: alamat jaringan internal ditolak', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1'])(
    '%s privat',
    (ip) => expect(isPrivateIp(ip)).toBe(true),
  );
  it.each(['8.8.8.8', '172.32.0.1', '2606:4700::1111'])('%s publik', (ip) => expect(isPrivateIp(ip)).toBe(false));
});

describe('Tempel angka di kolom rupiah', () => {
  it.each([
    ['1,234,567.89', '1234567,89'],
    ['1234.5', '1234,5'],
    ['Rp 1.500.000', '1.500.000'],
    ['1.234.567,89', '1.234.567,89'],
  ])('%s → %s', (text, expected) => expect(normalizePastedNumber(text)).toBe(expected));
});
