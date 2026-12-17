// Logo perusahaan: jenis file dibaca dari isinya, dan logo unggahan didahulukan dari URL.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ companySettings: { findUnique: vi.fn() } }));
vi.mock('@/lib/prisma', () => ({ prisma: db }));

const { companyLogoSrc, detectLogoType } = await import('../src/lib/company-logo.js');
const { loadCompanyLogo } = await import('../src/lib/pdf/logo.js');

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);

describe('detectLogoType', () => {
  it('mengenali PNG dan JPEG dari isi file', () => {
    expect(detectLogoType(PNG)).toBe('image/png');
    expect(detectLogoType(JPG)).toBe('image/jpeg');
  });

  it('menolak file lain walaupun namanya .png (SVG, GIF, teks, kosong)', () => {
    expect(detectLogoType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(detectLogoType(new TextEncoder().encode('GIF89a......'))).toBeNull();
    expect(detectLogoType(new Uint8Array())).toBeNull();
    expect(detectLogoType(PNG.slice(0, 4))).toBeNull();
  });
});

describe('companyLogoSrc', () => {
  it('logo unggahan didahulukan, dengan penanda versi supaya cache browser ikut berganti', () => {
    const at = '2026-12-17T06:00:00.000Z';
    expect(companyLogoSrc({ logoUpdatedAt: at, logoUrl: 'https://contoh.id/logo.png' })).toBe(`/api/company-settings/logo?v=${Date.parse(at)}`);
  });

  it('tanpa unggahan memakai URL, tanpa keduanya null', () => {
    expect(companyLogoSrc({ logoUpdatedAt: null, logoUrl: 'https://contoh.id/logo.png' })).toBe('https://contoh.id/logo.png');
    expect(companyLogoSrc({ logoUrl: '' })).toBeNull();
    expect(companyLogoSrc(null)).toBeNull();
  });
});

describe('loadCompanyLogo (untuk PDF)', () => {
  beforeEach(() => db.companySettings.findUnique.mockReset());

  it('mengambil isi logo unggahan milik pemilik proyek', async () => {
    db.companySettings.findUnique.mockResolvedValue({ logoData: PNG });
    const logo = await loadCompanyLogo('5', { logoUpdatedAt: '2026-12-17T06:00:00.000Z' });
    expect(Buffer.isBuffer(logo)).toBe(true);
    expect(db.companySettings.findUnique).toHaveBeenCalledWith({ where: { ownerId: 5n }, select: { logoData: true } });
  });

  it('tanpa logo sama sekali: tidak ke database, hasilnya null', async () => {
    expect(await loadCompanyLogo('5', { logoUpdatedAt: null, logoUrl: null })).toBeNull();
    expect(db.companySettings.findUnique).not.toHaveBeenCalled();
  });
});
