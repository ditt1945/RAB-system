import { describe, expect, it } from 'vitest';
import { ahspSnapshot, diffRows, planImportUndo, rebaseLaterImports, resourceSnapshot, summarizeChanges } from '../src/lib/import-history.js';

const res = (id, code, name, unitPrice, extra = {}) => ({ id, code, name, type: 'bahan', unit: 'm3', unitPrice, source: null, effectiveDate: null, ...extra });
const an = (id, code, components, extra = {}) => ({ id, code, name: `Pekerjaan ${code}`, unit: 'm2', categoryId: 1, overheadPercent: 10, components, rabItemCount: 0, ...extra });
const comp = (resourceId, coefficient) => ({ resourceId, coefficient });

/** Jalankan satu "import": kembalikan catatan perubahannya. */
const record = (before, after) => ({
  resources: diffRows(before.resources ?? [], after.resources ?? [], resourceSnapshot),
  ahsp: diffRows(before.ahsp ?? [], after.ahsp ?? [], ahspSnapshot),
});
const undo = (changes, now) => planImportUndo({ changes, resources: now.resources ?? [], ahsp: now.ahsp ?? [], categoryIds: [1, 2] });

describe('diffRows', () => {
  it('mencatat yang berubah dan yang baru, melewatkan yang sama', () => {
    const changes = diffRows([res(1, 'M.01', 'Pasir', 280000), res(2, 'M.02', 'Semen', 1500)], [res(1, 'M.01', 'Pasir', 295000), res(2, 'M.02', 'Semen', 1500), res(3, 'M.03', 'Pipa', 85000)], resourceSnapshot);
    expect(changes.map((c) => [c.code, c.action, c.before?.unitPrice ?? null, c.after.unitPrice])).toEqual([['M.01', 'update', 280000, 295000], ['M.03', 'create', null, 85000]]);
    expect(summarizeChanges({ resources: changes, ahsp: [] })).toEqual({ resourceCreate: 1, resourceUpdate: 1, ahspCreate: 0, ahspUpdate: 0 });
  });
});

describe('planImportUndo', () => {
  it('mengembalikan harga lama dan menghapus barang baru yang belum dipakai', () => {
    const after = { resources: [res(1, 'M.01', 'Pasir', 295000, { source: 'Pricelist: a.xlsx', effectiveDate: '2026-12-15' }), res(3, 'M.03', 'Pipa', 85000)] };
    const changes = record({ resources: [res(1, 'M.01', 'Pasir', 280000, { source: 'Survei', effectiveDate: '2026-01-01' })] }, after);
    const plan = undo(changes, after);
    expect(plan.resourceRestore).toEqual([{ id: '1', code: 'M.01', name: 'Pasir', data: { unitPrice: 280000, source: 'Survei', effectiveDate: '2026-01-01' }, details: ['harga Rp 295.000 → Rp 280.000'] }]);
    expect(plan.resourceDelete).toEqual([{ id: '3', code: 'M.03', name: 'Pipa' }]);
    expect([plan.skipped, plan.actionCount]).toEqual([[], 2]);
  });

  it('import pertama dibatalkan: barang yang juga diubah import kedua dibiarkan, sisanya kembali', () => {
    const awal = [res(1, 'M.01', 'Pasir', 280000), res(2, 'M.02', 'Semen', 1500)];
    const setelah1 = [res(1, 'M.01', 'Pasir', 295000), res(2, 'M.02', 'Semen', 1600)];
    const import1 = record({ resources: awal }, { resources: setelah1 });
    const setelah2 = [res(1, 'M.01', 'Pasir', 300000), res(2, 'M.02', 'Semen', 1600)]; // import 2 hanya mengubah pasir
    const plan = undo(import1, { resources: setelah2 });
    expect(plan.resourceRestore.map((r) => [r.code, r.data])).toEqual([['M.02', { unitPrice: 1500 }]]);
    expect(plan.skipped).toEqual([{ kind: 'resource', code: 'M.01', name: 'Pasir', reason: 'harga sudah diubah lagi setelah import ini' }]);
  });

  it('nama yang diedit manual tidak menghalangi harga dikembalikan', () => {
    const changes = record({ resources: [res(1, 'M.01', 'Pasir', 280000)] }, { resources: [res(1, 'M.01', 'Pasir', 295000)] });
    const plan = undo(changes, { resources: [res(1, 'M.01', 'Pasir Pasang Lumajang', 295000)] });
    expect([plan.resourceRestore[0].data, plan.skipped]).toEqual([{ unitPrice: 280000 }, []]);
  });

  it('barang baru yang masih dipakai AHSP lain, atau sudah diubah, tidak dihapus', () => {
    const after = { resources: [res(5, 'M.05', 'Batako', 3500), res(6, 'M.06', 'Engsel', 35000)] };
    const changes = record({}, after);
    const plan = undo(changes, { resources: [res(5, 'M.05', 'Batako', 3500), res(6, 'M.06', 'Engsel', 40000)], ahsp: [an(9, 'A.9', [comp(5, 12.5)])] });
    expect(plan.resourceDelete).toEqual([]);
    expect(plan.skipped.map((s) => [s.code, s.reason])).toEqual([['M.05', 'masih dipakai di 1 AHSP'], ['M.06', 'harga sudah diubah lagi setelah import ini']]);
  });

  it('AHSP baru dihapus bersama sumber daya barunya; komponen AHSP lama dikembalikan', () => {
    const awal = { resources: [res(1, 'L.01', 'Pekerja', 120000), res(2, 'L.06', 'Mandor', 175000)], ahsp: [an(10, 'A.1', [comp(1, 0.1), comp(2, 0.05)])] };
    const setelah = {
      resources: [...awal.resources, res(5, 'CTH.M1', 'Batako', 3500)],
      ahsp: [an(10, 'A.1', [comp(1, 0.2)], { overheadPercent: 12 }), an(11, 'CTH.A.1', [comp(5, 12.5), comp(1, 0.3)])],
    };
    const changes = record({ resources: [], ahsp: awal.ahsp }, { resources: [setelah.resources[2]], ahsp: setelah.ahsp });
    const plan = undo(changes, setelah);
    expect(plan.ahspDelete).toEqual([{ id: '11', code: 'CTH.A.1', name: 'Pekerjaan CTH.A.1' }]);
    expect(plan.ahspRestore.map((a) => [a.code, a.details])).toEqual([['A.1', ['overhead 12% → 10%', 'komponen dikembalikan: L.06', 'koefisien L.01 0,2 → 0,1']]]);
    expect(plan.resourceDelete.map((r) => r.code)).toEqual(['CTH.M1']); // tidak lagi dipakai setelah CTH.A.1 dihapus
    expect(plan.skipped).toEqual([]);
  });

  it('AHSP yang sudah dipakai di RAB, sudah diubah lagi, atau komponen lamanya hilang dilewati', () => {
    const awal = { ahsp: [an(10, 'A.1', [comp(1, 0.1), comp(2, 0.05)]), an(12, 'A.3', [comp(1, 1)])] };
    const setelah = { ahsp: [an(10, 'A.1', [comp(1, 0.2)]), an(11, 'A.2', [comp(1, 1)]), an(12, 'A.3', [comp(1, 2)])] };
    const changes = record(awal, setelah);
    const plan = undo(changes, {
      resources: [res(1, 'L.01', 'Pekerja', 120000)], // L.06 (id 2) sudah dihapus
      ahsp: [setelah.ahsp[0], { ...setelah.ahsp[1], rabItemCount: 3 }, an(12, 'A.3', [comp(1, 5)])],
    });
    expect(plan.actionCount).toBe(0);
    expect(plan.skipped.map((s) => [s.code, s.reason])).toEqual([
      ['A.1', 'ada sumber daya komponen lamanya yang sudah dihapus'],
      ['A.2', 'sudah dipakai di 3 item RAB'],
      ['A.3', 'sudah diubah lagi setelah import ini'],
    ]);
  });

  it('data yang sudah dihapus tidak dianggap kesalahan', () => {
    const changes = record({}, { resources: [res(5, 'M.05', 'Batako', 3500)] });
    expect(undo(changes, {})).toMatchObject({ gone: 1, actionCount: 0, skipped: [] });
  });
});

describe('rebaseLaterImports', () => {
  it('import 1 dibatalkan lalu import 2 dibatalkan: harga kembali ke awal, bukan ke hasil import 1', () => {
    const awal = [res(1, 'M.01', 'Pasir', 280000), res(2, 'M.02', 'Semen', 1500)];
    const setelah1 = [res(1, 'M.01', 'Pasir', 295000), res(2, 'M.02', 'Semen', 1600)];
    const setelah2 = [res(1, 'M.01', 'Pasir', 300000), res(2, 'M.02', 'Semen', 1600)];
    const import1 = record({ resources: awal }, { resources: setelah1 });
    const import2 = record({ resources: setelah1 }, { resources: setelah2 });
    const changed = rebaseLaterImports(import1, [{ id: 2, changes: import2 }]);
    expect(changed.map((b) => [b.id, b.changes.resources.map((c) => [c.code, c.before.unitPrice, c.after.unitPrice])])).toEqual([[2, [['M.01', 280000, 300000]]]]);
    expect(import2.resources[0].before.unitPrice).toBe(295000); // catatan asli tidak diubah di tempat
    // Setelah import 1 dibatalkan (semen kembali 1500, pasir tetap 300000), membatalkan import 2 mengembalikan pasir ke 280000
    const plan = undo(changed[0].changes, { resources: [res(1, 'M.01', 'Pasir', 300000), res(2, 'M.02', 'Semen', 1500)] });
    expect(plan.resourceRestore.map((r) => [r.code, r.data.unitPrice])).toEqual([['M.01', 280000]]);
  });

  it('import sesudahnya yang tidak menyentuh data yang sama tidak diubah; AHSP dialihkan utuh', () => {
    const a0 = an(10, 'A.1', [comp(1, 0.1)]);
    const a1 = an(10, 'A.1', [comp(1, 0.2)]);
    const a2 = an(10, 'A.1', [comp(1, 0.3)]);
    const import1 = record({ ahsp: [a0], resources: [res(1, 'M.01', 'Pasir', 280000)] }, { ahsp: [a1], resources: [res(1, 'M.01', 'Pasir', 295000)] });
    const lain = record({ resources: [res(2, 'M.02', 'Semen', 1500)] }, { resources: [res(2, 'M.02', 'Semen', 1600)] });
    const import3 = record({ ahsp: [a1] }, { ahsp: [a2] });
    const changed = rebaseLaterImports(import1, [{ id: 2, changes: lain }, { id: 3, changes: import3 }]);
    expect(changed.map((b) => [b.id, b.changes.ahsp[0].before.components[0].coefficient])).toEqual([[3, 0.1]]);
  });
});
