import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { fail, ok, parseId, readJson, validationFailed, withUser } from '@/lib/api';
import { buildRabItemData, findOwnedProject, isProjectLocked, LOCKED_MESSAGE, nextSortOrder } from '@/lib/rab-data';
import { findTemplate } from '@/lib/templates';

const schema = z.object({ key: z.string().min(1).max(50) });

// Tambahkan semua pekerjaan dari satu template RAB (harga tetap dihitung dari AHSP).
export const POST = withUser(async (req, { params }, user) => {
  const project = await findOwnedProject(parseId(params.id), user.id);
  if (!project) return fail('Proyek tidak ditemukan', 404);
  if (isProjectLocked(project)) return fail(LOCKED_MESSAGE, 409);

  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success) return validationFailed(parsed.error);
  const template = findTemplate(parsed.data.key);
  if (!template) return fail('Template tidak ditemukan', 404);

  const codes = template.items.map(([code]) => code);
  const ahspByCode = new Map(
    (await prisma.ahsp.findMany({ where: { code: { in: codes }, isActive: true }, select: { id: true, code: true } })).map((a) => [a.code, a.id]),
  );

  // Pekerjaan yang sudah ada di RAB tidak ditambahkan lagi (volumenya di RAB dibiarkan apa adanya)
  const existing = new Set(
    (await prisma.rabItem.findMany({ where: { projectId: project.id, ahspId: { not: null } }, select: { ahspId: true } })).map((i) => i.ahspId.toString()),
  );

  const rows = [];
  let duplicates = 0;
  let missing = 0;
  for (const [code, volume] of template.items) {
    const ahspId = ahspByCode.get(code);
    if (!ahspId) {
      missing++;
      continue;
    }
    if (existing.has(ahspId.toString())) {
      duplicates++;
      continue;
    }
    const built = await buildRabItemData({ ahspId: ahspId.toString(), volume });
    if (built.error) missing++;
    else rows.push(built.data);
  }
  if (rows.length === 0 && duplicates > 0) {
    return ok({ message: `Semua pekerjaan template "${template.name}" sudah ada di RAB, jadi tidak ada yang ditambahkan.`, added: 0 });
  }
  if (rows.length === 0) return fail('Pekerjaan pada template ini belum ada di katalog AHSP', 422);

  await prisma.$transaction(async (tx) => {
    let sortOrder = await nextSortOrder(project.id, tx);
    await tx.rabItem.createMany({ data: rows.map((row) => ({ ...row, projectId: project.id, sortOrder: sortOrder++ })) });
  });

  const notes = [duplicates && `${duplicates} dilewati karena sudah ada di RAB`, missing && `${missing} dilewati karena tidak ada di katalog`].filter(Boolean);
  return ok(
    {
      message: `${rows.length} pekerjaan dari template "${template.name}" ditambahkan${notes.length ? ` (${notes.join(', ')})` : ''}. Sesuaikan volumenya.`,
      added: rows.length,
    },
    { status: 201 },
  );
});
