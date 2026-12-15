import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockPrisma = {
  importBatch: { findMany: vi.fn() },
  $transaction: vi.fn(),
};

vi.mock('@/lib/prisma', () => ({ prisma: mockPrisma }));

const { ImportUndoError, listImports, undoImport } = await import('@/lib/import-batch.js');

describe('undoImport concurrency guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('menolak pembatalan kedua saat klaim atomik sudah diambil admin lain secara bersamaan', async () => {
    let claimed = false;
    const resourceUpdate = vi.fn();

    mockPrisma.$transaction.mockImplementation(async (fn) => {
      const tx = {
        importBatch: {
          findUnique: vi.fn(async () => ({
            id: 1n,
            undoneAt: null,
            changes: {
              resources: [{ id: '10', code: 'M.01', name: 'Pasir', action: 'update', before: { unitPrice: 280000 }, after: { unitPrice: 295000 } }],
              ahsp: [],
            },
          })),
          updateMany: vi.fn(async () => {
            if (claimed) return { count: 0 };
            claimed = true;
            return { count: 1 };
          }),
          findMany: vi.fn(async () => []),
          update: vi.fn(async () => ({})),
        },
        resource: {
          findMany: vi.fn(async () => [{ id: 10n, code: 'M.01', name: 'Pasir', type: 'bahan', unit: 'm3', unitPrice: 295000, source: null, effectiveDate: null }]),
          update: resourceUpdate,
          delete: vi.fn(),
        },
        ahsp: { findMany: vi.fn(async () => []), delete: vi.fn(), update: vi.fn() },
        ahspCategory: { findMany: vi.fn(async () => []) },
        ahspComponent: { deleteMany: vi.fn(), createMany: vi.fn() },
      };
      return fn(tx);
    });

    const [first, second] = await Promise.allSettled([undoImport(1n), undoImport(1n)]);
    expect(first.status).toBe('fulfilled');
    expect(second.status).toBe('rejected');
    expect(second.reason).toBeInstanceOf(ImportUndoError);
    expect(second.reason.status).toBe(409);
    expect(second.reason.message).toContain('sudah pernah dibatalkan');
    expect(resourceUpdate).toHaveBeenCalledTimes(1);
  });
});

describe('listImports pagination', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('mengembalikan hasMore dan nextBeforeId saat data melebihi limit, lalu meneruskan cursor beforeId', async () => {
    const makeBatch = (id) => ({
      id,
      kind: 'pricelist',
      fileName: `file-${id}.xlsx`,
      user: { name: 'Admin' },
      createdAt: new Date('2026-12-15T00:00:00Z'),
      undoneAt: null,
      undoResult: null,
      changes: { resources: [], ahsp: [] },
    });

    mockPrisma.importBatch.findMany.mockResolvedValueOnce([makeBatch(5n), makeBatch(4n), makeBatch(3n)]);
    const page1 = await listImports({ limit: 2 });
    expect(mockPrisma.importBatch.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: undefined, take: 3, orderBy: { id: 'desc' } }));
    expect(page1.items.map((i) => i.id)).toEqual([5n, 4n]);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextBeforeId).toBe(4n);

    mockPrisma.importBatch.findMany.mockResolvedValueOnce([makeBatch(3n)]);
    const page2 = await listImports({ beforeId: page1.nextBeforeId, limit: 2 });
    expect(mockPrisma.importBatch.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { lt: 4n } }, take: 3 }));
    expect(page2.items.map((i) => i.id)).toEqual([3n]);
    expect(page2.hasMore).toBe(false);
    expect(page2.nextBeforeId).toBeNull();
  });
});
