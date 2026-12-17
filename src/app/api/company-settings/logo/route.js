import { prisma } from '@/lib/prisma';
import { fail, ok, withUser } from '@/lib/api';
import { detectLogoType, MAX_LOGO_BYTES } from '@/lib/company-logo';

export const runtime = 'nodejs';

// GET /api/company-settings/logo → gambar logo yang diunggah (untuk kop di layar)
export const GET = withUser(async (_req, _ctx, user) => {
  const row = await prisma.companySettings.findUnique({
    where: { ownerId: user.id },
    select: { logoData: true, logoMime: true },
  });
  if (!row?.logoData) return fail('Logo belum diunggah', 404);
  return new Response(Buffer.from(row.logoData), {
    headers: {
      'Content-Type': row.logoMime || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      // Alamatnya memakai ?v=<waktu unggah>, jadi aman disimpan lama di cache browser
      'Cache-Control': 'private, max-age=31536000, immutable',
    },
  });
});

// POST /api/company-settings/logo (multipart: logo) → simpan / ganti logo
export const POST = withUser(async (req, _ctx, user) => {
  const company = await prisma.companySettings.findUnique({ where: { ownerId: user.id }, select: { id: true } });
  if (!company) return fail('Simpan data perusahaan dulu, baru unggah logo.', 409);

  const form = await req.formData().catch(() => null);
  const file = form?.get('logo');
  if (!file || typeof file === 'string') return fail('Pilih file logo dulu', 422);
  if (file.size > MAX_LOGO_BYTES) return fail('Ukuran logo maksimal 1 MB', 422);

  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = detectLogoType(bytes);
  if (!mime) return fail('Logo harus berupa gambar PNG atau JPG', 422);

  const data = await prisma.companySettings.update({
    where: { ownerId: user.id },
    data: { logoData: bytes, logoMime: mime, logoUpdatedAt: new Date() },
  });
  return ok({ message: 'Logo berhasil diunggah', data });
});

// DELETE /api/company-settings/logo → hapus logo yang diunggah
export const DELETE = withUser(async (_req, _ctx, user) => {
  const company = await prisma.companySettings.findUnique({ where: { ownerId: user.id }, select: { id: true } });
  if (!company) return fail('Data perusahaan belum ada', 404);
  const data = await prisma.companySettings.update({
    where: { ownerId: user.id },
    data: { logoData: null, logoMime: null, logoUpdatedAt: null },
  });
  return ok({ message: 'Logo dihapus', data });
});
