import { fail, ok, withUser } from '@/lib/api';
import { applyAhspImport, buildAhspWorkbook, ImportFileError, readAhspImport } from '@/lib/ahsp-excel';

export const runtime = 'nodejs';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ERRORS_SHOWN = 50;

// GET /api/ahsp/import → file Excel berisi master saat ini (template import sekaligus cadangan)
export const GET = withUser(
  async () => {
    const buffer = await buildAhspWorkbook();
    return new Response(buffer, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="master-ahsp.xlsx"',
        'Cache-Control': 'no-store',
      },
    });
  },
  { admin: true },
);

// POST /api/ahsp/import (multipart: file, confirm)
// Tanpa confirm=1 file hanya diperiksa. Dengan confirm=1 dan tanpa kesalahan, semua disimpan dalam satu transaksi.
export const POST = withUser(
  async (req) => {
    const form = await req.formData().catch(() => null);
    const file = form?.get('file');
    if (!file || typeof file === 'string') return fail('Pilih file Excel (.xlsx) dulu', 422);
    if (!file.name?.toLowerCase().endsWith('.xlsx')) return fail('File harus berformat Excel .xlsx', 422);
    if (file.size > MAX_FILE_BYTES) return fail('Ukuran file maksimal 2 MB', 422);

    let plan;
    try {
      plan = await readAhspImport(Buffer.from(await file.arrayBuffer()));
    } catch (error) {
      if (error instanceof ImportFileError) return fail(error.message, 422);
      throw error;
    }

    const body = { summary: plan.summary, errors: plan.errors.slice(0, MAX_ERRORS_SHOWN), errorCount: plan.errors.length };
    if (plan.errors.length > 0) {
      return fail(`Ada ${plan.errors.length} kesalahan di file. Belum ada data yang disimpan.`, 422, body);
    }
    if (form.get('confirm') !== '1') return ok({ ...body, applied: false });

    await applyAhspImport(plan);
    const { resourceCreate, resourceUpdate, ahspCreate, ahspUpdate } = plan.summary;
    return ok({
      ...body,
      applied: true,
      message: `Import selesai: ${resourceCreate + resourceUpdate} sumber daya dan ${ahspCreate + ahspUpdate} AHSP tersimpan.`,
    });
  },
  { admin: true },
);
