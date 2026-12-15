import { prisma } from '@/lib/prisma';
import { fail, ok, parseId, readJson, validationFailed, withUser } from '@/lib/api';
import { buildRabItemData, isProjectLocked, LOCKED_MESSAGE } from '@/lib/rab-data';
import { rabItemSchema } from '@/lib/validation/schemas';

function findOwnedItem(params, userId) {
  const projectId = parseId(params.id);
  const itemId = parseId(params.itemId);
  if (!projectId || !itemId) return null;
  return prisma.rabItem.findFirst({ where: { id: itemId, projectId, project: { createdBy: userId } }, include: { project: { select: { status: true } } } });
}

export const PATCH = withUser(async (req, { params }, user) => {
  const item = await findOwnedItem(params, user.id);
  if (!item) return fail('Item RAB tidak ditemukan', 404);
  if (isProjectLocked(item.project)) return fail(LOCKED_MESSAGE, 409);

  const parsed = rabItemSchema.safeParse(await readJson(req));
  if (!parsed.success) return validationFailed(parsed.error);

  // AHSP sama → snapshot lama (harga, uraian, satuan) dipertahankan; pakai "Perbarui harga" untuk menyegarkan
  const sameAhsp = item.ahspId != null && parsed.data.ahspId && BigInt(parsed.data.ahspId) === item.ahspId;
  const built = await buildRabItemData(parsed.data, { keep: sameAhsp ? item : undefined });
  if (built.error) return fail(built.error, 422);

  const data = await prisma.rabItem.update({ where: { id: item.id }, data: built.data });
  return ok({ message: 'Item RAB berhasil diperbarui', data });
});

export const DELETE = withUser(async (_req, { params }, user) => {
  const item = await findOwnedItem(params, user.id);
  if (!item) return fail('Item RAB tidak ditemukan', 404);
  if (isProjectLocked(item.project)) return fail(LOCKED_MESSAGE, 409);

  await prisma.rabItem.delete({ where: { id: item.id } });
  return ok({ message: 'Item RAB berhasil dihapus' });
});
