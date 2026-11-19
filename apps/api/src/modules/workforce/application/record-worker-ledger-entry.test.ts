import { describe, expect, it } from 'vitest';
import type { Worker, WorkerLedgerEntry } from '../domain/worker.js';
import type { WorkerLedgerCommand, WorkerLedgerRepository } from './worker-ledger-repository.js';
import { recordWorkerLedgerEntry } from './record-worker-ledger-entry.js';

const worker: Worker = {
  id: 'worker-1', currency: 'INR', name: 'Test Worker', status: 'ACTIVE',
  earnedMinor: 0, additionsMinor: 0, advancesMinor: 0, paymentsMinor: 0, deductionsMinor: 0, pendingMinor: 0
};

describe('recordWorkerLedgerEntry', () => {
  it('replays a matching entry and rejects a changed request using the same key', async () => {
    const entries = new Map<string, WorkerLedgerEntry>();
    const repository: WorkerLedgerRepository = {
      findByIdempotencyKey: async (key) => entries.get(key) ?? null,
      findWorker: async () => worker,
      record: async (command: WorkerLedgerCommand) => {
        const entry: WorkerLedgerEntry = {
          ...command, id: 'ledger-1', currency: 'INR',
          amountMinor: 'amountMinor' in command ? command.amountMinor : 0,
          createdAt: '2026-01-01T00:00:00.000Z'
        };
        entries.set(command.idempotencyKey, entry);
        return { entry, worker };
      },
      list: async () => ({ entries: [], nextCursor: null }),
      listForEvent: async () => ({ entries: [], nextCursor: null }),
      getPayableSummary: async () => ({ currency: 'INR', workerCount: 1, earnedMinor: 0, additionsMinor: 0, advancesMinor: 0, paymentsMinor: 0, deductionsMinor: 0, pendingMinor: 0 })
    };
    const command: WorkerLedgerCommand = {
      kind: 'PAYMENT', workerId: worker.id, amountMinor: 5000, idempotencyKey: 'worker-payment-1',
      reason: 'Weekly payment', actorClerkUserId: 'user_admin'
    };

    const recorded = await recordWorkerLedgerEntry(command, repository);
    const replay = await recordWorkerLedgerEntry(command, repository);

    expect(recorded.replayed).toBe(false);
    expect(replay.replayed).toBe(true);
    await expect(recordWorkerLedgerEntry({ ...command, amountMinor: 6000 }, repository))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });
});
