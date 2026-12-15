import { fail, ok, parseId, withUser } from '@/lib/api';
import { ImportUndoError, previewUndo, undoImport } from '@/lib/import-batch';

const handle = (run) =>
  withUser(
    async (_req, { params }) => {
      const id = parseId(params.id);
      if (!id) return fail('Catatan import tidak ditemukan.', 404);
      try {
        return await run(id);
      } catch (error) {
        if (error instanceof ImportUndoError) return fail(error.message, error.status);
        throw error;
      }
    },
    { admin: true },
  );

// GET /api/imports/:id → apa yang akan dikembalikan, dihapus, dan dilewati kalau import ini dibatalkan
export const GET = handle(async (id) => ok({ data: await previewUndo(id) }));

// POST /api/imports/:id → batalkan import ini
export const POST = handle(async (id) => {
  const result = await undoImport(id);
  const { resourceRestore, resourceDelete, ahspRestore, ahspDelete, skipped } = result.counts;
  const parts = [
    resourceRestore + ahspRestore > 0 && `${resourceRestore + ahspRestore} data dikembalikan`,
    resourceDelete + ahspDelete > 0 && `${resourceDelete + ahspDelete} data baru dihapus`,
    skipped > 0 && `${skipped} dilewati`,
  ].filter(Boolean);
  return ok({ message: `Import dibatalkan: ${parts.join(', ')}.`, data: result });
});
