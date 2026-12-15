import { fail, ok, parseId, withUser } from '@/lib/api';
import { listImports } from '@/lib/import-batch';

// GET /api/imports?beforeId=... → riwayat import Master AHSP (pricelist & Excel), terbaru dulu
export const GET = withUser(
  async (req) => {
    const rawBefore = new URL(req.url).searchParams.get('beforeId');
    let beforeId = null;
    if (rawBefore) {
      beforeId = parseId(rawBefore);
      if (!beforeId) return fail('Parameter beforeId tidak valid.', 400);
    }
    const { items, hasMore, nextBeforeId } = await listImports({ beforeId });
    return ok({ data: items, hasMore, nextBeforeId });
  },
  { admin: true },
);
