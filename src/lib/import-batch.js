// Riwayat import (sisi server): mencatat tiap import dan membatalkannya per import.
import { prisma } from '@/lib/prisma';
import { ahspSnapshot, diffRows, planImportUndo, rebaseLaterImports, resourceSnapshot, summarizeChanges } from '@/lib/import-history';

export class ImportUndoError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

const AHSP_INCLUDE = { components: { select: { resourceId: true, coefficient: true } } };
const MAX_LISTED = 30;
const MAX_ROWS_SHOWN = 200;

/** Baca sumber daya & AHSP yang akan disentuh sebuah import. Dipanggil sebelum dan sesudah perubahan, di dalam transaksi yang sama. */
export async function captureMaster(tx, { resourceIds = [], resourceCodes = [], ahspCodes = [] }) {
  const resourceWhere = [resourceIds.length > 0 && { id: { in: resourceIds } }, resourceCodes.length > 0 && { code: { in: resourceCodes } }].filter(Boolean);
  const [resources, ahsp] = await Promise.all([
    resourceWhere.length > 0 ? tx.resource.findMany({ where: { OR: resourceWhere } }) : [],
    ahspCodes.length > 0 ? tx.ahsp.findMany({ where: { code: { in: ahspCodes } }, include: AHSP_INCLUDE }) : [],
  ]);
  return { resources, ahsp };
}

/** Simpan catatan satu import. Tidak mencatat apa pun kalau tidak ada yang berubah. */
export async function recordImport(tx, { kind, fileName, userId, before, after }) {
  const changes = { resources: diffRows(before.resources, after.resources, resourceSnapshot), ahsp: diffRows(before.ahsp, after.ahsp, ahspSnapshot) };
  if (changes.resources.length + changes.ahsp.length === 0) return null;
  const batch = await tx.importBatch.create({ data: { kind, fileName: fileName?.slice(0, 255) || null, userId: userId ?? null, changes }, select: { id: true } });
  return batch.id;
}

/** Daftar import terbaru untuk dialog riwayat (mendukung paginasi cursor beforeId). */
export async function listImports({ beforeId = null, limit = MAX_LISTED } = {}) {
  const take = Math.max(1, Math.min(Number(limit) || MAX_LISTED, 100));
  const batches = await prisma.importBatch.findMany({
    where: beforeId ? { id: { lt: beforeId } } : undefined,
    orderBy: { id: 'desc' },
    take: take + 1,
    include: { user: { select: { name: true } } },
  });
  const hasMore = batches.length > take;
  const sliced = hasMore ? batches.slice(0, take) : batches;
  const items = sliced.map((b) => ({
    id: b.id,
    kind: b.kind,
    fileName: b.fileName,
    userName: b.user?.name ?? null,
    createdAt: b.createdAt,
    undoneAt: b.undoneAt,
    undoResult: b.undoResult,
    summary: summarizeChanges(b.changes),
  }));
  return { items, hasMore, nextBeforeId: hasMore ? sliced[sliced.length - 1].id : null };
}

async function planFor(tx, batch) {
  const [resources, ahsp, categories] = await Promise.all([
    tx.resource.findMany(),
    // Semua AHSP: dibutuhkan untuk menghitung apakah sumber daya baru masih dipakai
    tx.ahsp.findMany({ include: { ...AHSP_INCLUDE, _count: { select: { rabItems: true } } } }),
    tx.ahspCategory.findMany({ select: { id: true } }),
  ]);
  return planImportUndo({
    changes: batch.changes,
    resources,
    ahsp: ahsp.map((a) => ({ ...a, rabItemCount: a._count.rabItems })),
    categoryIds: categories.map((c) => c.id),
  });
}

const trimmed = (plan) => ({
  resourceRestore: plan.resourceRestore.slice(0, MAX_ROWS_SHOWN).map(({ code, name, details }) => ({ code, name, details })),
  resourceDelete: plan.resourceDelete.slice(0, MAX_ROWS_SHOWN).map(({ code, name }) => ({ code, name })),
  ahspRestore: plan.ahspRestore.slice(0, MAX_ROWS_SHOWN).map(({ code, name, details }) => ({ code, name, details })),
  ahspDelete: plan.ahspDelete.slice(0, MAX_ROWS_SHOWN).map(({ code, name }) => ({ code, name })),
  skipped: plan.skipped.slice(0, MAX_ROWS_SHOWN),
  counts: {
    resourceRestore: plan.resourceRestore.length,
    resourceDelete: plan.resourceDelete.length,
    ahspRestore: plan.ahspRestore.length,
    ahspDelete: plan.ahspDelete.length,
    skipped: plan.skipped.length,
    gone: plan.gone,
  },
  actionCount: plan.actionCount,
});

async function findBatch(tx, id) {
  const batch = await tx.importBatch.findUnique({ where: { id } });
  if (!batch) throw new ImportUndoError('Catatan import tidak ditemukan.', 404);
  if (batch.undoneAt) throw new ImportUndoError('Import ini sudah pernah dibatalkan.');
  return batch;
}

/** Apa yang akan terjadi kalau import ini dibatalkan sekarang (tidak mengubah apa pun). */
export async function previewUndo(id) {
  const batch = await findBatch(prisma, id);
  return { id: batch.id, kind: batch.kind, fileName: batch.fileName, createdAt: batch.createdAt, ...trimmed(await planFor(prisma, batch)) };
}

/** Batalkan satu import: kembalikan yang masih seperti hasil import itu, hapus yang baru ditambahkannya, lewati sisanya. */
export async function undoImport(id) {
  return prisma.$transaction(
    async (tx) => {
      const current = await findBatch(tx, id);
      // Klaim atomik di awal transaksi agar dua admin tidak membatalkan import yang sama bersamaan
      const claim = await tx.importBatch.updateMany({ where: { id, undoneAt: null }, data: { undoneAt: new Date() } });
      if (claim.count === 0) throw new ImportUndoError('Import ini sudah pernah dibatalkan.');
      const plan = await planFor(tx, current);
      if (plan.actionCount === 0) throw new ImportUndoError('Tidak ada yang bisa dibatalkan: semua data dari import ini sudah diubah lagi, dipakai, atau dihapus.');

      for (const item of plan.ahspDelete) await tx.ahsp.delete({ where: { id: BigInt(item.id) } });
      for (const item of plan.ahspRestore) {
        const { name, unit, categoryId, overheadPercent, components } = item.data;
        await tx.ahsp.update({ where: { id: BigInt(item.id) }, data: { name, unit, categoryId: BigInt(categoryId), overheadPercent } });
        await tx.ahspComponent.deleteMany({ where: { ahspId: BigInt(item.id) } });
        await tx.ahspComponent.createMany({ data: components.map((c) => ({ ahspId: BigInt(item.id), resourceId: BigInt(c.resourceId), coefficient: c.coefficient })) });
      }
      for (const item of plan.resourceRestore) {
        const { effectiveDate, ...rest } = item.data;
        await tx.resource.update({ where: { id: BigInt(item.id) }, data: { ...rest, ...('effectiveDate' in item.data ? { effectiveDate: effectiveDate ? new Date(effectiveDate) : null } : {}) } });
      }
      for (const item of plan.resourceDelete) await tx.resource.delete({ where: { id: BigInt(item.id) } });

      // Import sesudahnya yang berangkat dari hasil import ini dialihkan ke keadaan sebelum import ini
      const later = await tx.importBatch.findMany({ where: { id: { gt: id }, undoneAt: null }, orderBy: { id: 'asc' }, select: { id: true, changes: true } });
      for (const batch of rebaseLaterImports(current.changes, later)) await tx.importBatch.update({ where: { id: batch.id }, data: { changes: batch.changes } });

      const result = trimmed(plan);
      await tx.importBatch.update({ where: { id }, data: { undoResult: result.counts } });
      return result;
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
}
