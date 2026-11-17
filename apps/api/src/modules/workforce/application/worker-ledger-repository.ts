import type { Worker, WorkerLedgerEntry, WorkerLedgerKind, WorkerLedgerPage, WorkerPayableSummary } from '../domain/worker.js';

export type WorkerLedgerCommand = {
  kind: 'EARNING' | 'ADDITION' | 'ADVANCE' | 'PAYMENT' | 'DEDUCTION';
  workerId: string;
  amountMinor: number;
  idempotencyKey: string;
  reason: string;
  actorClerkUserId: string;
  eventId?: string;
} | {
  kind: 'DEDUCTION_APPROVAL' | 'DEDUCTION_REJECTION';
  workerId: string;
  relatedEntryId: string;
  idempotencyKey: string;
  reason: string;
  actorClerkUserId: string;
};

export interface WorkerLedgerRepository {
  findByIdempotencyKey(key: string): Promise<WorkerLedgerEntry | null>;
  findWorker(workerId: string): Promise<Worker | null>;
  record(command: WorkerLedgerCommand): Promise<{ entry: WorkerLedgerEntry; worker: Worker }>;
  list(workerId: string, limit: number, after?: string): Promise<WorkerLedgerPage>;
  listForEvent(eventId: string, limit: number, after?: string): Promise<WorkerLedgerPage>;
  getPayableSummary(): Promise<WorkerPayableSummary>;
}

export type NewWorkerLedgerEntry = Omit<WorkerLedgerEntry, 'id' | 'createdAt'> & {
  kind: WorkerLedgerKind;
};
