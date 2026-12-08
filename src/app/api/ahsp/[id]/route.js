import { prisma } from '@/lib/prisma';
import { fail, ok, parseId, readJson, validationFailed, withUser } from '@/lib/api';
import { findAhspWithPrice } from '@/lib/rab-data';
import { checkAhspReferences } from '@/lib/ahsp';
import { ahspSchema } from '@/lib/validation/schemas';

const NOT_FOUND = 'AHSP tidak ditemukan';

// Detail AHSP + rincian perhitungan (upah, bahan, alat, overhead, HSP).
// AHSP nonaktif hanya bisa dibuka admin, sama seperti di daftar katalog.
export const GET = withUser(async (_req, { params }, user) => {
  const found = await findAhspWithPrice(parseId(params.id));
  if (!found || (!found.ahsp.isActive && !user.isAdmin)) return fail(NOT_FOUND, 404);
  return ok({ data: { ...found.ahsp, price: found.price } });
});

export const PUT = withUser(
  async (req, { params }) => {
    const id = parseId(params.id);
    if (!id || !(await prisma.ahsp.findUnique({ where: { id } }))) return fail(NOT_FOUND, 404);

    const parsed = ahspSchema.safeParse(await readJson(req));
    if (!parsed.success) return validationFailed(parsed.error);
    const { components, categoryId, ...rest } = parsed.data;
    const badReference = await checkAhspReferences(parsed.data);
    if (badReference) return badReference;

    // Ganti seluruh komponen dalam satu transaksi
    const data = await prisma.$transaction(async (tx) => {
      await tx.ahspComponent.deleteMany({ where: { ahspId: id } });
      return tx.ahsp.update({
        where: { id },
        data: {
          ...rest,
          categoryId: BigInt(categoryId),
          components: { create: components.map((c) => ({ resourceId: BigInt(c.resourceId), coefficient: c.coefficient })) },
        },
      });
    });
    return ok({ message: 'AHSP berhasil diperbarui. Item RAB lama tetap memakai harga lamanya.', data });
  },
  { admin: true },
);

// AHSP yang masih dipakai item RAB tidak boleh dihapus: item akan kehilangan rincian
// material, komposisi biaya, dan tombol perbarui harga. Sama seperti bahan/upah/alat.
export const DELETE = withUser(
  async (_req, { params }) => {
    const id = parseId(params.id);
    const ahsp = id && (await prisma.ahsp.findUnique({ where: { id }, include: { _count: { select: { rabItems: true } } } }));
    if (!ahsp) return fail(NOT_FOUND, 404);
    if (ahsp._count.rabItems > 0) {
      return fail(`Masih dipakai di ${ahsp._count.rabItems} item RAB. Nonaktifkan saja supaya tidak muncul di katalog.`, 409);
    }

    await prisma.ahsp.delete({ where: { id } });
    return ok({ message: 'AHSP berhasil dihapus' });
  },
  { admin: true },
);
