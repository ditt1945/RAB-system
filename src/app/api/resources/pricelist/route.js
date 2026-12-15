import { fail, ok, readJson, validationFailed, withUser } from '@/lib/api';
import { AiBusyError, AiConfigError } from '@/lib/ai/gemini';
import { applyPricelist, previewPricelist, PricelistFileError } from '@/lib/pricelist-file';
import { hit } from '@/lib/rate-limit';
import { pricelistApplySchema } from '@/lib/validation/schemas';

export const runtime = 'nodejs';
export const maxDuration = 120;

const MAX_BYTES = { excel: 2 * 1024 * 1024, pdf: 4 * 1024 * 1024 };

// POST /api/resources/pricelist (multipart: file)
// Membaca pricelist format bebas (.xlsx atau .pdf) dan memasangkannya dengan master. Tidak menyimpan apa pun.
export const POST = withUser(
  async (req, _ctx, user) => {
    const form = await req.formData().catch(() => null);
    const file = form?.get('file');
    if (!file || typeof file === 'string') return fail('Pilih file pricelist dulu', 422);
    const name = file.name?.toLowerCase() ?? '';
    const kind = name.endsWith('.xlsx') ? 'excel' : name.endsWith('.pdf') ? 'pdf' : null;
    if (!kind) return fail('File harus Excel (.xlsx) atau PDF', 422);
    if (file.size > MAX_BYTES[kind]) return fail(`Ukuran file ${kind === 'pdf' ? 'PDF maksimal 4 MB' : 'Excel maksimal 2 MB'}`, 422);

    const buffer = Buffer.from(await file.arrayBuffer());
    if (kind === 'pdf') {
      // Diperiksa sebelum memakai kuota AI: PDF asli punya penanda awal dan penanda akhir
      const tail = buffer.subarray(Math.max(0, buffer.length - 2048)).toString('latin1');
      if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-' || !/%%EOF|startxref/.test(tail)) return fail('File ini bukan PDF yang valid, atau filenya rusak', 422);
      // PDF dibaca AI, jadi ikut batas permintaan AI: maksimal 20 per jam per pengguna
      if (!hit(`ai:${user.id}`, { limit: 20, windowMs: 60 * 60 * 1000 })) return fail('Batas permintaan AI tercapai (20 per jam). Coba lagi nanti.', 429);
    }

    try {
      const priceChoice = Math.min(Math.max(Number.parseInt(form.get('priceChoice') ?? '0', 10) || 0, 0), 20);
      return ok({ kind, fileName: file.name.slice(0, 200), ...(await previewPricelist({ buffer, kind, priceChoice })) });
    } catch (error) {
      if (error instanceof PricelistFileError) return fail(error.message, 422);
      if (error instanceof AiConfigError) return fail(error.message, 503);
      if (error instanceof AiBusyError) return fail(error.message, 503);
      if (kind === 'pdf') {
        console.error('[API pricelist] AI gagal membaca PDF:', error?.message ?? error);
        if (error?.status === 400) return fail('PDF ini tidak bisa dibuka (rusak atau dikunci kata sandi). Coba simpan ulang PDF-nya, atau pakai versi Excel-nya.', 422);
        return fail('AI gagal membaca PDF ini. Coba lagi, atau pakai versi Excel-nya.', 502);
      }
      throw error;
    }
  },
  { admin: true },
);

// PUT /api/resources/pricelist (JSON: { source, updates, creates })
// Menyimpan baris yang sudah ditinjau dan dicentang admin.
export const PUT = withUser(
  async (req, _ctx, user) => {
    const parsed = pricelistApplySchema.safeParse(await readJson(req));
    if (!parsed.success) {
      const flat = parsed.error.flatten();
      const first = flat.formErrors[0] ?? Object.values(flat.fieldErrors)[0]?.[0];
      return first ? fail(first, 422) : validationFailed(parsed.error);
    }
    try {
      const source = parsed.data.source ?? null;
      const result = await applyPricelist({ ...parsed.data, source, userId: user.id, fileName: source?.replace(/^Pricelist:\s*/, '') });
      const parts = [result.updated && `${result.updated} harga diperbarui`, result.created.length && `${result.created.length} sumber daya baru ditambahkan`].filter(Boolean);
      return ok({ message: `Pricelist diimport: ${parts.join(', ')}.`, ...result });
    } catch (error) {
      if (error instanceof PricelistFileError) return fail(error.message, 409);
      throw error;
    }
  },
  { admin: true },
);
