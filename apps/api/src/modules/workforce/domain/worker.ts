export interface Worker {
  id: string;
  currency: 'INR';
  name: string;
  roleLabel?: string;
  phone?: string;
  status: 'ACTIVE' | 'INACTIVE';
  earnedMinor: number;
  additionsMinor: number;
  advancesMinor: number;
  paymentsMinor: number;
  deductionsMinor: number;
  pendingMinor: number;
}

export interface NewWorker {
  name: string;
  roleLabel?: string;
  phone?: string;
}

export interface WorkerPage {
  workers: Worker[];
  nextCursor: string | null;
}

export type WorkerLedgerKind =
  | 'EARNING'
  | 'ADDITION'
  | 'ADVANCE'
  | 'PAYMENT'
  | 'DEDUCTION'
  | 'DEDUCTION_APPROVAL'
  | 'DEDUCTION_REJECTION';

export interface WorkerLedgerEntry {
  id: string;
  workerId: string;
  currency: 'INR';
  kind: WorkerLedgerKind;
  amountMinor: number;
  idempotencyKey: string;
  reason: string;
  actorClerkUserId: string;
  eventId?: string;
  relatedEntryId?: string;
  createdAt: string;
}

export interface WorkerLedgerPage {
  entries: WorkerLedgerEntry[];
  nextCursor: string | null;
}

export interface WorkerPayableSummary {
  currency: 'INR';
  workerCount: number;
  earnedMinor: number;
  additionsMinor: number;
  advancesMinor: number;
  paymentsMinor: number;
  deductionsMinor: number;
  pendingMinor: number;
}
