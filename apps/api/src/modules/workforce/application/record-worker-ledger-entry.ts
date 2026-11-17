import { AppError } from '../../../shared/errors/app-error.js';
import type { Worker, WorkerLedgerEntry } from '../domain/worker.js';
import type { WorkerLedgerCommand, WorkerLedgerRepository } from './worker-ledger-repository.js';

export interface WorkerLedgerResult {
  entry: WorkerLedgerEntry;
  worker: Worker;
  replayed: boolean;
}

function sameRequest(entry: WorkerLedgerEntry, command: WorkerLedgerCommand): boolean {
  return entry.workerId === command.workerId &&
    entry.kind === command.kind &&
    entry.idempotencyKey === command.idempotencyKey &&
    entry.reason === command.reason &&
    entry.actorClerkUserId === command.actorClerkUserId &&
    ('relatedEntryId' in command
      ? entry.relatedEntryId === command.relatedEntryId
      : entry.amountMinor === command.amountMinor && entry.eventId === command.eventId);
}

async function replay(entry: WorkerLedgerEntry, command: WorkerLedgerCommand, repository: WorkerLedgerRepository): Promise<WorkerLedgerResult> {
  if (!sameRequest(entry, command)) {
    throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This idempotency key was used for a different ledger entry.');
  }
  const worker = await repository.findWorker(entry.workerId);
  if (!worker) throw new AppError(500, 'LEDGER_WORKER_MISSING', 'The worker for this ledger entry could not be loaded.');
  return { entry, worker, replayed: true };
}

export async function recordWorkerLedgerEntry(
  command: WorkerLedgerCommand,
  repository: WorkerLedgerRepository
): Promise<WorkerLedgerResult> {
  const previous = await repository.findByIdempotencyKey(command.idempotencyKey);
  if (previous) return replay(previous, command, repository);
  try {
    const result = await repository.record(command);
    return { ...result, replayed: false };
  } catch (error) {
    const isRace = error instanceof AppError && error.code === 'WORKER_LEDGER_IDEMPOTENCY_RACE';
    const isDuplicate = typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
    if (!isRace && !isDuplicate) throw error;
    const concurrent = await repository.findByIdempotencyKey(command.idempotencyKey);
    if (concurrent) return replay(concurrent, command, repository);
    throw error;
  }
}
