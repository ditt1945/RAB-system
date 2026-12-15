import { prisma } from '@/lib/prisma';
import { fail, ok, parseId, readJson, validationFailed, withUser } from '@/lib/api';
import { findOwnedProject, isProjectLocked, loadProjectRab } from '@/lib/rab-data';
import { projectSchema } from '@/lib/validation/schemas';

const NOT_FOUND = 'Proyek tidak ditemukan';
const COST_FIELDS = ['rabDiscount', 'rabServiceFee', 'targetMarginPercent', 'rabTaxPercent'];

export const GET = withUser(async (_req, { params }, user) => {
  const rab = await loadProjectRab(parseId(params.id), user.id);
  if (!rab) return fail(NOT_FOUND, 404);
  return ok({ data: rab });
});

export const PUT = withUser(async (req, { params }, user) => {
  const project = await findOwnedProject(parseId(params.id), user.id);
  if (!project) return fail(NOT_FOUND, 404);

  const parsed = projectSchema.safeParse(await readJson(req));
  if (!parsed.success) return validationFailed(parsed.error);

  // Proyek yang tetap Selesai/Dibatalkan: data umum boleh dirapikan, tetapi angka RAB (diskon, jasa, margin, PPN) dikunci
  if (isProjectLocked(project) && isProjectLocked(parsed.data)) {
    const changed = COST_FIELDS.some((key) => parsed.data[key] !== undefined && Number(parsed.data[key]) !== Number(project[key]));
    if (changed) return fail('Proyek berstatus Selesai atau Dibatalkan, jadi diskon, jasa, margin, dan PPN dikunci. Ubah status proyek dulu kalau masih perlu mengubahnya.', 409);
  }

  const data = await prisma.project.update({ where: { id: project.id }, data: parsed.data });
  return ok({ message: 'Proyek berhasil diperbarui', data });
});

// Item RAB dan riwayat AI ikut terhapus (onDelete: Cascade)
export const DELETE = withUser(async (_req, { params }, user) => {
  const project = await findOwnedProject(parseId(params.id), user.id);
  if (!project) return fail(NOT_FOUND, 404);

  await prisma.project.delete({ where: { id: project.id } });
  return ok({ message: 'Proyek berhasil dihapus' });
});
