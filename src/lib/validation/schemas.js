// Semua skema validasi input (Zod). Dipakai di API (wajib) dan boleh dipakai di form.
// Batas angka disamakan dengan ukuran kolom database supaya input besar dibalas 422, bukan error 500.
import { z } from 'zod';
import { LIMITS, roundMoney, roundVolume } from '@/lib/calculations/rab';
import { parseAngka } from '@/lib/format';

/** String opsional: "" / spasi → null */
const optionalText = (max = 255) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(max, `Maksimal ${max} karakter`).nullish());

const optionalDate = z.preprocess(
  (v) => (v === '' || v == null ? null : v),
  z.coerce
    .date({ message: 'Tanggal tidak valid' })
    .refine((date) => date.getFullYear() >= 1900 && date.getFullYear() <= 2100, 'Tahun harus antara 1900 dan 2100')
    .nullable(),
);

// BigInt MySQL maksimal 19 digit; dibatasi 18 digit supaya tidak pernah melewati batas.
const idString = z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d{1,18}$/, 'ID tidak valid'));

// Angka dibaca dengan aturan yang sama seperti di form ("11,5", "1.500" = 1500).
// Isian kosong memakai `ifEmpty` (nilai bawaan kolom); tanpa `ifEmpty` dibalas "wajib diisi".
// `rules` memasang batas (min/max/transform) pada angka hasil baca.
const number = (label, { ifEmpty, rules = (n) => n } = {}) =>
  z.preprocess(
    (v) => {
      if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return ifEmpty;
      return parseAngka(v) ?? Number.NaN;
    },
    rules(z.number({ error: (issue) => (issue.input === undefined ? `${label} wajib diisi` : `${label} harus angka`) })),
  );
const rupiah = (label, ifEmpty) =>
  number(label, {
    ifEmpty,
    rules: (n) => n.min(0, `${label} tidak boleh negatif`).max(LIMITS.price, `${label} terlalu besar`).transform(roundMoney),
  });
const percent = (label, ifEmpty) =>
  number(label, { ifEmpty, rules: (n) => n.min(0, `${label} minimal 0`).max(100, `${label} maksimal 100`) });
const volume = number('Volume', {
  rules: (n) => n.min(0, 'Volume tidak boleh negatif').max(LIMITS.volume, 'Volume terlalu besar').transform(roundVolume),
});

const email = z.string().trim().toLowerCase().email('Format email tidak valid').max(255, 'Email maksimal 255 karakter');
// bcrypt hanya membaca 72 byte pertama, jadi batasnya dihitung dalam byte, bukan karakter
const password = (label) =>
  z
    .string()
    .min(8, `${label} minimal 8 karakter`)
    .refine((v) => new TextEncoder().encode(v).length <= 72, `${label} terlalu panjang (maksimal 72 byte)`);

// ── Akun ──────────────────────────────────────────────────────────────
export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(255),
  email,
  password: password('Kata sandi'),
});

export const profileSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(255),
  email,
  phoneNumber: optionalText(20),
  department: optionalText(255),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Kata sandi lama wajib diisi'),
  newPassword: password('Kata sandi baru'),
});

export const companySchema = z.object({
  companyName: z.string().trim().min(2, 'Nama perusahaan minimal 2 karakter').max(255),
  businessField: optionalText(150),
  address: z.string().trim().min(5, 'Alamat minimal 5 karakter').max(1000),
  phone: optionalText(20),
  email: z.preprocess((v) => (v === '' ? null : v), email.nullish()),
  logoUrl: z.preprocess(
    (v) => (v === '' ? null : v),
    z
      .string()
      .trim()
      .url('URL logo tidak valid')
      .max(512)
      .refine((v) => v.startsWith('https://'), 'URL logo harus diawali https://')
      .nullish(),
  ),
});

// ── Proyek ────────────────────────────────────────────────────────────
export const projectSchema = z
  .object({
    projectName: z.string().trim().min(3, 'Nama proyek minimal 3 karakter').max(255),
    clientName: z.string().trim().min(2, 'Nama klien minimal 2 karakter').max(255),
    rabNumber: optionalText(50),
    approvedBy: optionalText(255),
    location: optionalText(255),
    description: optionalText(5000),
    startDate: optionalDate,
    endDate: optionalDate,
    status: z.enum(['planning', 'progress', 'completed', 'cancelled']).default('planning'),
    rabDiscount: rupiah('Diskon', 0),
    rabServiceFee: rupiah('Biaya jasa', 0),
    targetMarginPercent: percent('Margin', 0),
    rabTaxPercent: percent('PPN', 11),
  })
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, {
    message: 'Tanggal selesai tidak boleh sebelum tanggal mulai',
    path: ['endDate'],
  });

// ── Item RAB ──────────────────────────────────────────────────────────
// Dari AHSP: cukup ahspId + volume. Manual: name, unit, unitPrice, volume.
export const rabItemSchema = z
  .object({
    ahspId: idString.nullish(),
    groupName: optionalText(255),
    name: optionalText(255),
    unit: optionalText(50),
    volume,
    unitPrice: rupiah('Harga satuan').nullish(),
  })
  .superRefine((v, ctx) => {
    if (v.ahspId) return;
    if (!v.name || v.name.length < 2) ctx.addIssue({ code: 'custom', path: ['name'], message: 'Uraian pekerjaan minimal 2 karakter' });
    if (!v.unit) ctx.addIssue({ code: 'custom', path: ['unit'], message: 'Satuan wajib diisi' });
    if (v.unitPrice == null) ctx.addIssue({ code: 'custom', path: ['unitPrice'], message: 'Harga satuan wajib diisi untuk item manual' });
  });

export const repriceSchema = z.object({ itemId: idString.nullish() }).nullish();

// ── Master AHSP ───────────────────────────────────────────────────────
export const resourceSchema = z.object({
  code: z.string().trim().min(1, 'Kode wajib diisi').max(20, 'Kode maksimal 20 karakter'),
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(255),
  type: z.enum(['upah', 'bahan', 'alat'], { message: 'Jenis harus upah, bahan, atau alat' }),
  unit: z.string().trim().min(1, 'Satuan wajib diisi').max(50),
  unitPrice: rupiah('Harga'),
  source: optionalText(255),
  effectiveDate: optionalDate,
  isActive: z.boolean().default(true),
});

export const categorySchema = z.object({
  code: z.string().trim().min(1, 'Kode wajib diisi').max(20, 'Kode maksimal 20 karakter'),
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(255),
  sortOrder: z.coerce.number({ message: 'Urutan harus angka' }).int('Urutan harus bilangan bulat').min(0).max(9999).default(0),
});

export const ahspSchema = z.object({
  code: z.string().trim().min(1, 'Kode wajib diisi').max(30, 'Kode maksimal 30 karakter'),
  name: z.string().trim().min(3, 'Nama pekerjaan minimal 3 karakter').max(255),
  unit: z.string().trim().min(1, 'Satuan wajib diisi').max(50),
  categoryId: idString,
  // Permen PUPR 8/2023: overhead & keuntungan maksimal 15%
  overheadPercent: number('Overhead', { ifEmpty: 10, rules: (n) => n.min(0, 'Overhead minimal 0').max(15, 'Overhead maksimal 15% (Permen PUPR 8/2023)') }),
  description: optionalText(5000),
  isActive: z.boolean().default(true),
  components: z
    .array(
      z.object({
        resourceId: idString,
        coefficient: number('Koefisien', {
          rules: (n) => n.positive('Koefisien harus lebih dari 0').max(LIMITS.coefficient, 'Koefisien terlalu besar'),
        }),
      }),
    )
    .min(1, 'Minimal satu komponen upah/bahan/alat')
    .refine((list) => new Set(list.map((c) => c.resourceId)).size === list.length, 'Sumber daya tidak boleh dobel'),
});

// Hasil tinjauan import pricelist: harga yang diperbarui dan sumber daya baru.
// Harga 0 ditolak di sini (beda dengan form manual): pricelist yang menolkan harga hampir pasti salah baca.
const pricelistPrice = rupiah('Harga').refine((v) => v > 0, 'Harga harus lebih dari 0');
export const pricelistApplySchema = z
  .object({
    source: optionalText(255),
    updates: z
      .array(z.object({ resourceId: idString, unitPrice: pricelistPrice }))
      .max(500, 'Maksimal 500 baris per import')
      .default([])
      .refine((list) => new Set(list.map((u) => u.resourceId)).size === list.length, 'Satu sumber daya dipilih untuk lebih dari satu baris pricelist'),
    creates: z
      .array(
        z.object({
          name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(255, 'Nama maksimal 255 karakter'),
          type: z.enum(['upah', 'bahan', 'alat'], { message: 'Jenis harus upah, bahan, atau alat' }),
          unit: z.string().trim().min(1, 'Satuan wajib diisi').max(50, 'Satuan maksimal 50 karakter'),
          unitPrice: pricelistPrice,
        }),
      )
      .max(500, 'Maksimal 500 baris per import')
      .default([])
      .refine((list) => new Set(list.map((c) => c.name.toLowerCase())).size === list.length, 'Ada barang baru dengan nama yang sama. Centang salah satunya saja.'),
  })
  .refine((v) => v.updates.length + v.creates.length > 0, 'Pilih minimal satu baris');

// ── AI ────────────────────────────────────────────────────────────────
export const aiRecommendSchema = z.object({
  prompt: z.string().trim().min(8, 'Deskripsi minimal 8 karakter').max(2000, 'Deskripsi maksimal 2000 karakter'),
});

export const aiAcceptSchema = z.object({
  requestId: idString,
  items: z
    .array(z.object({ ahspId: idString, volume }))
    .min(1, 'Pilih minimal satu saran')
    .max(100)
    .refine((items) => new Set(items.map((i) => i.ahspId)).size === items.length, 'Saran yang sama terpilih dua kali'),
});
