// Riwayat import (murni, tanpa database): bentuk catatan sebelum/sesudah dan aturan pembatalan per import.
// Prinsipnya: pembatalan hanya mengembalikan apa yang masih persis seperti hasil import itu.
// Data yang sudah diubah lagi sesudahnya (import berikutnya atau edit manual) dibiarkan dan dilaporkan sebagai "dilewati".
import { angka, rupiah } from './format.js';

export const IMPORT_KIND_LABEL = { pricelist: 'Pricelist', ahsp: 'Excel Master AHSP' };

const money = (value) => Math.round(Number(value) * 100) / 100;
const coef = (value) => Math.round(Number(value) * 1e6) / 1e6;
const day = (value) => (value ? new Date(value).toISOString().slice(0, 10) : null);

/** Keadaan satu sumber daya yang perlu diingat. */
export function resourceSnapshot(r) {
  return { name: r.name, type: r.type, unit: r.unit, unitPrice: money(r.unitPrice), source: r.source ?? null, effectiveDate: day(r.effectiveDate) };
}

/** Keadaan satu AHSP berikut komponennya (diurutkan supaya bisa dibandingkan). */
export function ahspSnapshot(a) {
  return {
    name: a.name,
    unit: a.unit,
    categoryId: String(a.categoryId),
    overheadPercent: money(a.overheadPercent),
    components: a.components.map((c) => ({ resourceId: String(c.resourceId), coefficient: coef(c.coefficient) })).sort((x, y) => x.resourceId.localeCompare(y.resourceId)),
  };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Bandingkan keadaan sebelum dan sesudah satu import menjadi daftar perubahan yang disimpan di riwayat.
 * @param {Array<{ id: any, code: string }>} before baris yang sudah ada sebelum import (hanya yang disentuh)
 * @param {Array<{ id: any, code: string }>} after baris yang sama setelah import, ditambah yang baru dibuat
 * @param {(row: object) => object} snapshot
 */
export function diffRows(before, after, snapshot) {
  const old = new Map(before.map((row) => [String(row.id), snapshot(row)]));
  const changes = [];
  for (const row of after) {
    const id = String(row.id);
    const now = snapshot(row);
    if (!old.has(id)) changes.push({ id, code: row.code, name: row.name, action: 'create', before: null, after: now });
    else if (!same(old.get(id), now)) changes.push({ id, code: row.code, name: row.name, action: 'update', before: old.get(id), after: now });
  }
  return changes;
}

/** Ringkasan satu catatan import untuk daftar riwayat. */
export function summarizeChanges(changes) {
  const count = (list, action) => (list ?? []).filter((c) => c.action === action).length;
  return {
    resourceCreate: count(changes?.resources, 'create'),
    resourceUpdate: count(changes?.resources, 'update'),
    ahspCreate: count(changes?.ahsp, 'create'),
    ahspUpdate: count(changes?.ahsp, 'update'),
  };
}

const FIELD_LABEL = { name: 'nama', type: 'jenis', unit: 'satuan', unitPrice: 'harga' };
const show = (field, value) => (field === 'unitPrice' ? rupiah(value) : String(value));

/**
 * Susun rencana pembatalan satu import terhadap keadaan master SAAT INI.
 * @param {object} input
 * @param {{ resources: object[], ahsp: object[] }} input.changes catatan dari diffRows
 * @param {Array<object>} input.resources sumber daya saat ini (id, code, name, type, unit, unitPrice, source, effectiveDate)
 * @param {Array<object>} input.ahsp AHSP saat ini (id, code, name, unit, categoryId, overheadPercent, components, rabItemCount)
 * @param {Array<any>} input.categoryIds kategori yang masih ada
 * @returns {{ resourceRestore: object[], resourceDelete: object[], ahspRestore: object[], ahspDelete: object[], skipped: object[], gone: number, actionCount: number }}
 */
export function planImportUndo({ changes, resources, ahsp, categoryIds }) {
  const resourceById = new Map(resources.map((r) => [String(r.id), r]));
  const ahspById = new Map(ahsp.map((a) => [String(a.id), a]));
  const categories = new Set(categoryIds.map(String));
  const plan = { resourceRestore: [], resourceDelete: [], ahspRestore: [], ahspDelete: [], skipped: [], gone: 0 };
  const skip = (change, kind, reason) => plan.skipped.push({ kind, code: change.code, name: change.name, reason });
  const codeOf = (resourceId) => resourceById.get(resourceId)?.code ?? '(sudah dihapus)';

  // ── AHSP dulu: sumber daya baru dari import ini baru boleh dihapus kalau AHSP yang memakainya sudah dikembalikan
  for (const change of changes.ahsp ?? []) {
    const current = ahspById.get(change.id);
    if (!current) {
      plan.gone += 1;
      continue;
    }
    const label = { id: change.id, code: current.code, name: current.name };
    if (!same(ahspSnapshot(current), change.after)) {
      skip(label, 'ahsp', 'sudah diubah lagi setelah import ini');
    } else if (change.action === 'create') {
      if (current.rabItemCount > 0) skip(label, 'ahsp', `sudah dipakai di ${current.rabItemCount} item RAB`);
      else plan.ahspDelete.push(label);
    } else {
      const missing = change.before.components.map((c) => c.resourceId).filter((id) => !resourceById.has(id));
      if (missing.length > 0) skip(label, 'ahsp', 'ada sumber daya komponen lamanya yang sudah dihapus');
      else if (!categories.has(change.before.categoryId)) skip(label, 'ahsp', 'kategori lamanya sudah dihapus');
      else plan.ahspRestore.push({ ...label, name: change.before.name, data: change.before, details: describeAhsp(change.after, change.before, codeOf) });
    }
  }

  // Pemakaian sumber daya setelah AHSP di atas dikembalikan/dihapus
  const deleted = new Set(plan.ahspDelete.map((a) => a.id));
  const restored = new Map(plan.ahspRestore.map((a) => [a.id, a.data.components]));
  const usage = new Map();
  for (const item of ahsp) {
    const id = String(item.id);
    if (deleted.has(id)) continue;
    for (const component of restored.get(id) ?? item.components) usage.set(String(component.resourceId), (usage.get(String(component.resourceId)) ?? 0) + 1);
  }

  for (const change of changes.resources ?? []) {
    const current = resourceById.get(change.id);
    if (!current) {
      plan.gone += 1;
      continue;
    }
    const label = { id: change.id, code: current.code, name: current.name };
    const now = resourceSnapshot(current);
    if (change.action === 'create') {
      const edited = Object.keys(FIELD_LABEL).filter((field) => now[field] !== change.after[field]);
      if (edited.length > 0) skip(label, 'resource', `${edited.map((f) => FIELD_LABEL[f]).join(', ')} sudah diubah lagi setelah import ini`);
      else if (usage.get(change.id) > 0) skip(label, 'resource', `masih dipakai di ${usage.get(change.id)} AHSP`);
      else plan.resourceDelete.push(label);
      continue;
    }
    // Per kolom: yang masih seperti hasil import dikembalikan, yang sudah berubah lagi dibiarkan
    const data = {};
    const stale = [];
    for (const field of Object.keys(FIELD_LABEL)) {
      if (change.before[field] === change.after[field]) continue;
      if (now[field] === change.after[field]) data[field] = change.before[field];
      else stale.push(field);
    }
    // Sumber & tanggal berlaku mengikuti harga
    if (!stale.includes('unitPrice')) {
      for (const field of ['source', 'effectiveDate']) {
        if (change.before[field] !== change.after[field] && now[field] === change.after[field]) data[field] = change.before[field];
      }
    }
    const details = Object.keys(FIELD_LABEL).filter((field) => field in data).map((field) => `${FIELD_LABEL[field]} ${show(field, now[field])} → ${show(field, data[field])}`);
    if (details.length > 0) plan.resourceRestore.push({ ...label, name: data.name ?? current.name, data, details });
    if (stale.length > 0) skip(label, 'resource', `${stale.map((f) => FIELD_LABEL[f]).join(', ')} sudah diubah lagi setelah import ini`);
  }

  return { ...plan, actionCount: plan.resourceRestore.length + plan.resourceDelete.length + plan.ahspRestore.length + plan.ahspDelete.length };
}

const RESOURCE_FIELDS = [...Object.keys(FIELD_LABEL), 'source', 'effectiveDate'];

/**
 * Setelah satu import dibatalkan, import SESUDAHNYA yang mencatat hasil import itu sebagai "keadaan sebelum"
 * dialihkan ke keadaan sebelum import yang dibatalkan. Contoh: import 1 mengubah pasir 280 → 295, import 2 mengubah 295 → 300.
 * Import 1 dibatalkan (pasir tetap 300). Kalau import 2 kemudian dibatalkan juga, pasir harus kembali ke 280, bukan ke 295.
 * @param {{ resources: object[], ahsp: object[] }} undone catatan import yang dibatalkan
 * @param {Array<{ id: any, changes: object }>} later import sesudahnya yang belum dibatalkan, urut dari yang paling awal
 * @returns {Array<{ id: any, changes: object }>} hanya import yang catatannya berubah
 */
export function rebaseLaterImports(undone, later) {
  const copies = later.map((batch) => ({ id: batch.id, changes: structuredClone(batch.changes), touched: false }));
  const next = (kind, id) => {
    for (const batch of copies) {
      const change = (batch.changes[kind] ?? []).find((c) => c.id === id && c.action === 'update');
      if (change) return [batch, change];
    }
    return [];
  };
  for (const change of undone.resources ?? []) {
    if (change.action !== 'update') continue;
    const [batch, following] = next('resources', change.id);
    if (!following) continue;
    for (const field of RESOURCE_FIELDS) {
      if (change.before[field] !== change.after[field] && following.before[field] === change.after[field]) {
        following.before[field] = change.before[field];
        batch.touched = true;
      }
    }
  }
  for (const change of undone.ahsp ?? []) {
    if (change.action !== 'update') continue;
    const [batch, following] = next('ahsp', change.id);
    if (following && same(following.before, change.after)) {
      following.before = structuredClone(change.before);
      batch.touched = true;
    }
  }
  return copies.filter((batch) => batch.touched).map(({ id, changes }) => ({ id, changes }));
}

function describeAhsp(now, before, codeOf) {
  const details = [];
  if (now.name !== before.name) details.push(`nama kembali menjadi "${before.name}"`);
  if (now.unit !== before.unit) details.push(`satuan ${now.unit} → ${before.unit}`);
  if (now.overheadPercent !== before.overheadPercent) details.push(`overhead ${angka(now.overheadPercent, 2)}% → ${angka(before.overheadPercent, 2)}%`);
  if (now.categoryId !== before.categoryId) details.push('kategori dikembalikan');
  const was = new Map(before.components.map((c) => [c.resourceId, c.coefficient]));
  const is = new Map(now.components.map((c) => [c.resourceId, c.coefficient]));
  const back = [...was.keys()].filter((id) => !is.has(id)).map(codeOf);
  const out = [...is.keys()].filter((id) => !was.has(id)).map(codeOf);
  const changed = [...was.keys()].filter((id) => is.has(id) && is.get(id) !== was.get(id)).map((id) => `${codeOf(id)} ${angka(is.get(id), 6)} → ${angka(was.get(id), 6)}`);
  if (back.length > 0) details.push(`komponen dikembalikan: ${back.join(', ')}`);
  if (out.length > 0) details.push(`komponen dilepas: ${out.join(', ')}`);
  if (changed.length > 0) details.push(`koefisien ${changed.join('; ')}`);
  return details.length > 0 ? details : ['dikembalikan seperti sebelum import'];
}
