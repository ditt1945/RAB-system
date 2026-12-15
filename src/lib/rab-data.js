// Akses data RAB yang dipakai bersama oleh halaman, API, preview, dan PDF.
// Semua query proyek WAJIB menyertakan createdBy agar data antar pengguna tidak bocor.
import { prisma } from '@/lib/prisma';
import { serialize } from '@/lib/api';
import {
  alignCompositionWithMaterials,
  calculateAhspPrice,
  calculateCostComposition,
  calculateMaterialNeeds,
  calculateProjectSummary,
  calculateRabItemSubtotal,
  groupRabItems,
  LIMITS,
} from '@/lib/calculations/rab';

/** Cek hasil hitung masih muat di kolom database. Mengembalikan pesan error atau null. */
function checkLimits(unitPrice, subtotal) {
  if (Number(unitPrice) > LIMITS.price) return 'Harga satuan terlalu besar';
  if (subtotal > LIMITS.subtotal) return 'Jumlah item terlalu besar. Kurangi volume atau harga satuan.';
  return null;
}

export const ahspInclude = {
  category: true,
  components: { include: { resource: true }, orderBy: { id: 'asc' } },
};

/** Proyek milik user, atau null. */
export function findOwnedProject(projectId, userId) {
  if (projectId == null) return null;
  return prisma.project.findFirst({ where: { id: projectId, createdBy: userId } });
}

/** Proyek berstatus Selesai dikunci: RAB-nya tidak boleh berubah sampai statusnya diubah lagi. */
export const isProjectLocked = (project) => project?.status === 'completed';
export const LOCKED_MESSAGE = 'Proyek sudah Selesai, jadi RAB dikunci. Ubah status proyek dulu kalau masih perlu mengubahnya.';

/** AHSP lengkap + harga satuan terkini, atau null. */
export async function findAhspWithPrice(ahspId) {
  if (ahspId == null) return null;
  const ahsp = await prisma.ahsp.findUnique({ where: { id: ahspId }, include: ahspInclude });
  if (!ahsp) return null;
  return { ahsp, price: calculateAhspPrice(ahsp) };
}

/**
 * Ubah input item (hasil rabItemSchema) menjadi data RabItem.
 * - Dari AHSP: nama, satuan, kode, dan harga diambil dari AHSP (harga tidak pernah dari client).
 * - Manual: pakai nilai dari input.
 * - AHSP nonaktif tidak boleh dipakai untuk item baru (kecuali item lama yang mempertahankan snapshot).
 * @param {{ keep?: { unitPrice: any, code: string|null, name: string, unit: string } }} options
 *   keep = item lama dengan AHSP yang sama: snapshot-nya (harga, kode, uraian, satuan) dipertahankan utuh,
 *   supaya satuan baru tidak tercampur dengan harga lama. Pakai "Perbarui harga" untuk menyegarkan.
 * @returns {Promise<{ data?: object, error?: string }>}
 */
export async function buildRabItemData(input, { keep } = {}) {
  if (input.ahspId) {
    const found = await findAhspWithPrice(BigInt(input.ahspId));
    if (!found) return { error: 'AHSP tidak ditemukan' };
    if (!found.ahsp.isActive && !keep) return { error: 'AHSP ini sudah dinonaktifkan admin' };
    const snapshot = keep
      ? { unitPrice: keep.unitPrice.toString(), code: keep.code, name: keep.name, unit: keep.unit }
      : { unitPrice: found.price.unitPrice, code: found.ahsp.code, name: found.ahsp.name, unit: found.ahsp.unit };
    const subtotal = calculateRabItemSubtotal(input.volume, snapshot.unitPrice);
    const error = checkLimits(snapshot.unitPrice, subtotal);
    if (error) return { error };
    return {
      data: {
        ahspId: found.ahsp.id,
        code: snapshot.code,
        name: snapshot.name,
        unit: snapshot.unit,
        groupName: input.groupName || found.ahsp.category.name,
        volume: input.volume,
        unitPrice: snapshot.unitPrice,
        subtotal,
      },
    };
  }

  const subtotal = calculateRabItemSubtotal(input.volume, input.unitPrice);
  const error = checkLimits(input.unitPrice, subtotal);
  if (error) return { error };
  return {
    data: {
      ahspId: null,
      code: null,
      name: input.name,
      unit: input.unit,
      groupName: input.groupName || 'Lain-lain',
      volume: input.volume,
      unitPrice: input.unitPrice,
      subtotal,
    },
  };
}

/** Komponen bahan AHSP (untuk kebutuhan material), per ahspId. */
export async function loadAhspMaterials(ahspIds) {
  const ids = [...new Set(ahspIds.filter(Boolean).map((id) => BigInt(id)))];
  if (ids.length === 0) return new Map();
  const components = await prisma.ahspComponent.findMany({
    where: { ahspId: { in: ids }, resource: { type: 'bahan' } },
    include: { resource: true },
    orderBy: { id: 'asc' },
  });
  const byAhsp = new Map();
  for (const component of serialize(components)) {
    if (!byAhsp.has(component.ahspId)) byAhsp.set(component.ahspId, []);
    byAhsp.get(component.ahspId).push(component);
  }
  return byAhsp;
}

/**
 * Nomor urut berikutnya untuk item baru di proyek. Wajib dipanggil di dalam transaksi (`tx`):
 * baris proyek dikunci (SELECT ... FOR UPDATE) sampai transaksi selesai, jadi dua penambahan
 * bersamaan (klik ganda, dua tab) tidak mendapat nomor urut yang sama.
 */
export async function nextSortOrder(projectId, tx) {
  await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId} FOR UPDATE`;
  const last = await tx.rabItem.findFirst({ where: { projectId }, orderBy: { sortOrder: 'desc' }, select: { sortOrder: true } });
  return (last?.sortOrder ?? -1) + 1;
}

/**
 * Semua data RAB satu proyek (sudah diserialisasi), atau null kalau bukan milik user.
 * Ringkasan dihitung dengan fungsi yang sama untuk layar, preview, dan PDF.
 */
export async function loadProjectRab(projectId, userId) {
  if (projectId == null) return null;
  const project = await prisma.project.findFirst({
    where: { id: projectId, createdBy: userId },
    include: {
      rabItems: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
      creator: { select: { name: true, companySettings: true } },
    },
  });
  if (!project) return null;

  const { rabItems, creator, ...rest } = project;
  const items = serialize(rabItems);
  const categoryOrder = (await prisma.ahspCategory.findMany({ orderBy: { sortOrder: 'asc' }, select: { name: true } })).map((c) => c.name);
  const summary = calculateProjectSummary({
    items,
    rabDiscount: project.rabDiscount,
    rabServiceFee: project.rabServiceFee,
    targetMarginPercent: project.targetMarginPercent,
    rabTaxPercent: project.rabTaxPercent,
  });

  // Rincian AHSP terkini untuk item ber-AHSP: dipakai untuk kebutuhan material,
  // komposisi biaya (upah/bahan/alat), dan rincian yang bisa dibuka per baris.
  const ahspIds = [...new Set(items.filter((i) => i.ahspId).map((i) => BigInt(i.ahspId)))];
  const ahspList = ahspIds.length ? await prisma.ahsp.findMany({ where: { id: { in: ahspIds } }, include: ahspInclude }) : [];
  const priceByAhsp = new Map();
  const ahspBreakdown = {};
  const componentsByAhsp = new Map();
  for (const ahsp of ahspList) {
    const key = ahsp.id.toString();
    const price = calculateAhspPrice(ahsp);
    priceByAhsp.set(key, price);
    componentsByAhsp.set(key, serialize(ahsp.components));
    ahspBreakdown[key] = {
      overheadPercent: Number(ahsp.overheadPercent),
      unitPrice: price.unitPrice,
      upah: price.upah,
      bahan: price.bahan,
      alat: price.alat,
      overhead: price.overhead,
      lines: price.lines.map((line) => ({
        code: line.resource.code,
        name: line.resource.name,
        type: line.resource.type,
        unit: line.resource.unit,
        coefficient: Number(line.coefficient),
        unitPrice: Number(line.resource.unitPrice),
        amount: line.amount,
      })),
    };
  }

  // Item yang harga snapshot-nya sudah berbeda dari AHSP terkini. Lampiran material memakai
  // koefisien & harga terkini, jadi selama ada item seperti ini, lampiran tidak persis cocok dengan RAB.
  const staleCount = items.filter((i) => i.ahspId && priceByAhsp.has(String(i.ahspId)) && priceByAhsp.get(String(i.ahspId)).unitPrice !== Number(i.unitPrice)).length;
  const materials = {
    ...calculateMaterialNeeds(
      items.filter((i) => i.ahspId).map((i) => ({ volume: i.volume, components: componentsByAhsp.get(String(i.ahspId)) ?? [] })),
    ),
    staleCount,
  };
  // Selama tidak ada harga lama, porsi bahan disamakan dengan total lampiran material (selisihnya hanya pembulatan)
  const rawComposition = calculateCostComposition(items, priceByAhsp);
  const composition = staleCount === 0 ? alignCompositionWithMaterials(rawComposition, materials.total) : rawComposition;

  return {
    project: serialize(rest),
    items,
    groups: groupRabItems(items, categoryOrder),
    summary,
    materials,
    composition,
    ahspBreakdown,
    company: serialize(creator.companySettings),
    preparedBy: creator.name,
  };
}
