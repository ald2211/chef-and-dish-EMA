import mongoose, { Types } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import { decimalToSafeInteger } from '../../../shared/numbers/decimal-to-safe-integer.js';
import type { Worker, WorkerLedgerEntry, WorkerLedgerPage, WorkerPayableSummary } from '../domain/worker.js';
import type { WorkerLedgerCommand, WorkerLedgerRepository } from '../application/worker-ledger-repository.js';
import { WorkerLedgerModel } from './worker-ledger-model.js';
import { WorkerModel } from './worker-model.js';

interface WorkerRow {
  _id: Types.ObjectId;
  name: string;
  currency: 'INR';
  roleLabel?: string;
  phone?: string;
  status: 'ACTIVE' | 'INACTIVE';
  earnedMinor: number;
  additionsMinor: number;
  advancesMinor: number;
  paymentsMinor: number;
  deductionsMinor: number;
}

type WorkerCounter = 'earnedMinor' | 'additionsMinor' | 'advancesMinor' | 'paymentsMinor' | 'deductionsMinor';

interface WorkerLedgerRow {
  _id: Types.ObjectId;
  workerId: Types.ObjectId;
  currency: 'INR';
  kind: WorkerLedgerEntry['kind'];
  amountMinor: number;
  idempotencyKey: string;
  reason: string;
  actorClerkUserId: string;
  eventId?: Types.ObjectId;
  relatedEntryId?: Types.ObjectId;
  createdAt: Date;
}

function toWorker(row: WorkerRow): Worker {
  const pending = BigInt(row.earnedMinor) + BigInt(row.additionsMinor) - BigInt(row.advancesMinor) - BigInt(row.paymentsMinor) - BigInt(row.deductionsMinor);
  const pendingMinor = Number(pending);
  if (!Number.isSafeInteger(pendingMinor) || pendingMinor < 0) throw new Error('Worker balance invariant is invalid.');
  return {
    id: row._id.toHexString(),
    currency: row.currency,
    name: row.name,
    ...(row.roleLabel ? { roleLabel: row.roleLabel } : {}),
    ...(row.phone ? { phone: row.phone } : {}),
    status: row.status,
    earnedMinor: row.earnedMinor,
    additionsMinor: row.additionsMinor,
    advancesMinor: row.advancesMinor,
    paymentsMinor: row.paymentsMinor,
    deductionsMinor: row.deductionsMinor,
    pendingMinor
  };
}

function toEntry(row: WorkerLedgerRow): WorkerLedgerEntry {
  return {
    id: row._id.toHexString(),
    workerId: row.workerId.toHexString(),
    currency: row.currency,
    kind: row.kind,
    amountMinor: row.amountMinor,
    idempotencyKey: row.idempotencyKey,
    reason: row.reason,
    actorClerkUserId: row.actorClerkUserId,
    ...(row.eventId ? { eventId: row.eventId.toHexString() } : {}),
    ...(row.relatedEntryId ? { relatedEntryId: row.relatedEntryId.toHexString() } : {}),
    createdAt: row.createdAt.toISOString()
  };
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

function pendingOf(worker: WorkerRow): bigint {
  return BigInt(worker.earnedMinor) + BigInt(worker.additionsMinor) - BigInt(worker.advancesMinor) - BigInt(worker.paymentsMinor) - BigInt(worker.deductionsMinor);
}

function counterChange(command: WorkerLedgerCommand, amount: number): Partial<Record<WorkerCounter, number>> | null {
  if (command.kind === 'EARNING') return { earnedMinor: amount };
  if (command.kind === 'ADDITION') return { additionsMinor: amount };
  if (command.kind === 'ADVANCE') return { advancesMinor: amount };
  if (command.kind === 'PAYMENT') return { paymentsMinor: amount };
  if (command.kind === 'DEDUCTION_APPROVAL') return { deductionsMinor: amount };
  return null;
}

function assertSafeCounterUpdate(worker: WorkerRow, changes: Partial<Record<WorkerCounter, number>> | null): void {
  if (!changes) return;
  const maximum = BigInt(Number.MAX_SAFE_INTEGER);
  const counters: WorkerCounter[] = ['earnedMinor', 'additionsMinor', 'advancesMinor', 'paymentsMinor', 'deductionsMinor'];
  for (const counter of counters) {
    const delta = changes[counter];
    if (delta === undefined) continue;
    const updated = BigInt(worker[counter]) + BigInt(delta);
    if (updated < 0n || updated > maximum) {
      throw new AppError(422, 'WORKER_BALANCE_OUT_OF_RANGE', 'Worker balance exceeds the supported range.');
    }
  }
}

export class MongooseWorkerLedgerRepository implements WorkerLedgerRepository {
  async findByIdempotencyKey(key: string): Promise<WorkerLedgerEntry | null> {
    const row = await WorkerLedgerModel.findOne({ idempotencyKey: key }).lean<WorkerLedgerRow>().exec();
    return row ? toEntry(row) : null;
  }

  async findWorker(workerId: string): Promise<Worker | null> {
    const row = await WorkerModel.findById(new Types.ObjectId(workerId)).lean<WorkerRow>().exec();
    return row ? toWorker(row) : null;
  }

  async record(command: WorkerLedgerCommand): Promise<{ entry: WorkerLedgerEntry; worker: Worker }> {
    const session = await mongoose.startSession();
    try {
      let result: { entry: WorkerLedgerEntry; worker: Worker } | null = null;
      await session.withTransaction(async () => {
        const duplicate = await WorkerLedgerModel.findOne({ idempotencyKey: command.idempotencyKey })
          .session(session).lean<WorkerLedgerRow>().exec();
        if (duplicate) throw new AppError(409, 'WORKER_LEDGER_IDEMPOTENCY_RACE', 'This ledger idempotency key was already recorded.');

        const workerObjectId = new Types.ObjectId(command.workerId);
        const workerRow = await WorkerModel.findById(workerObjectId).session(session).lean<WorkerRow>().exec();
        if (!workerRow) throw new AppError(404, 'WORKER_NOT_FOUND', 'Worker not found.');

        let relatedEntryId: Types.ObjectId | undefined;
        let relatedEventId: Types.ObjectId | undefined;
        let amountMinor: number;
        if ('relatedEntryId' in command) {
          relatedEntryId = new Types.ObjectId(command.relatedEntryId);
          const deduction = await WorkerLedgerModel.findOne({ _id: relatedEntryId, workerId: workerObjectId, kind: 'DEDUCTION' })
            .session(session).lean<WorkerLedgerRow>().exec();
          if (!deduction) throw new AppError(404, 'PENDING_DEDUCTION_NOT_FOUND', 'Pending deduction not found.');
          relatedEventId = deduction.eventId;
          const existingDecision = await WorkerLedgerModel.findOne({ relatedEntryId }).session(session).lean<WorkerLedgerRow>().exec();
          if (existingDecision) throw new AppError(409, 'DEDUCTION_ALREADY_DECIDED', 'This deduction already has a recorded decision.');
          amountMinor = command.kind === 'DEDUCTION_APPROVAL' ? deduction.amountMinor : 0;
        } else {
          amountMinor = command.amountMinor;
          if (workerRow.status !== 'ACTIVE') throw new AppError(409, 'WORKER_INACTIVE', 'Ledger entries cannot be added to an inactive worker.');
          if (command.kind === 'EARNING' || command.kind === 'ADDITION') {
            const updatedPending = pendingOf(workerRow) + BigInt(amountMinor);
            if (updatedPending > BigInt(Number.MAX_SAFE_INTEGER)) {
              throw new AppError(422, 'WORKER_BALANCE_OUT_OF_RANGE', 'Worker balance exceeds the supported range.');
            }
          } else if (command.kind === 'ADVANCE' || command.kind === 'PAYMENT') {
            if (pendingOf(workerRow) < BigInt(amountMinor)) {
              throw new AppError(422, 'WORKER_PAYMENT_EXCEEDS_BALANCE', 'Amount exceeds the worker balance available.');
            }
          }
        }

        if (command.kind === 'DEDUCTION_APPROVAL' && pendingOf(workerRow) < BigInt(amountMinor)) {
          throw new AppError(422, 'WORKER_PAYMENT_EXCEEDS_BALANCE', 'Approved deduction exceeds the worker balance available.');
        }
        const increment = counterChange(command, amountMinor);
        assertSafeCounterUpdate(workerRow, increment);
        const updatedRow = increment
          ? await WorkerModel.findOneAndUpdate(
              { _id: workerObjectId, ...(command.kind === 'DEDUCTION_APPROVAL' ? {} : { status: 'ACTIVE' }) },
              { $inc: increment },
              { new: true, runValidators: true, session }
            ).lean<WorkerRow>().exec()
          : workerRow;
        if (!updatedRow) throw new AppError(409, 'WORKER_BALANCE_CHANGED', 'Worker balance changed; retry with a new idempotency key.');

        const [entryRow] = await WorkerLedgerModel.create([{
          workerId: workerObjectId,
          currency: 'INR',
          kind: command.kind,
          amountMinor,
          idempotencyKey: command.idempotencyKey,
          reason: command.reason,
          actorClerkUserId: command.actorClerkUserId,
          ...('eventId' in command && command.eventId
            ? { eventId: new Types.ObjectId(command.eventId) }
            : relatedEventId ? { eventId: relatedEventId } : {}),
          ...(relatedEntryId ? { relatedEntryId } : {}),
          createdAt: new Date()
        }], { session });
        if (!entryRow) throw new AppError(500, 'WORKER_LEDGER_WRITE_FAILED', 'Worker ledger entry could not be recorded.');
        result = {
          entry: toEntry({
            _id: entryRow._id,
            workerId: entryRow.workerId,
            currency: entryRow.currency,
            kind: entryRow.kind,
            amountMinor: entryRow.amountMinor,
            idempotencyKey: entryRow.idempotencyKey,
            reason: entryRow.reason,
            actorClerkUserId: entryRow.actorClerkUserId,
            ...(entryRow.eventId ? { eventId: entryRow.eventId } : {}),
            ...(entryRow.relatedEntryId ? { relatedEntryId: entryRow.relatedEntryId } : {}),
            createdAt: entryRow.createdAt
          }),
          worker: toWorker(updatedRow)
        };
      });
      if (!result) throw new AppError(500, 'WORKER_LEDGER_WRITE_FAILED', 'Worker ledger entry could not be recorded.');
      return result;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        const existing = await this.findByIdempotencyKey(command.idempotencyKey);
        if (existing) throw new AppError(409, 'WORKER_LEDGER_IDEMPOTENCY_RACE', 'This ledger idempotency key was already recorded.');
        if (command.kind === 'DEDUCTION_APPROVAL' || command.kind === 'DEDUCTION_REJECTION') {
          throw new AppError(409, 'DEDUCTION_ALREADY_DECIDED', 'This deduction already has a recorded decision.');
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async list(workerId: string, limit: number, after?: string): Promise<WorkerLedgerPage> {
    const filter = {
      workerId: new Types.ObjectId(workerId),
      ...(after ? { _id: { $gt: new Types.ObjectId(after) } } : {})
    };
    const rows = await WorkerLedgerModel.find(filter).sort({ _id: 1 }).limit(limit + 1).lean<WorkerLedgerRow[]>().exec();
    const hasMore = rows.length > limit;
    const entries = rows.slice(0, limit).map(toEntry);
    return { entries, nextCursor: hasMore ? entries.at(-1)?.id ?? null : null };
  }

  async listForEvent(eventId: string, limit: number, after?: string): Promise<WorkerLedgerPage> {
    const filter = {
      eventId: new Types.ObjectId(eventId),
      ...(after ? { _id: { $gt: new Types.ObjectId(after) } } : {})
    };
    const rows = await WorkerLedgerModel.find(filter).sort({ _id: 1 }).limit(limit + 1).lean<WorkerLedgerRow[]>().exec();
    const hasMore = rows.length > limit;
    const entries = rows.slice(0, limit).map(toEntry);
    return { entries, nextCursor: hasMore ? entries.at(-1)?.id ?? null : null };
  }

  async getPayableSummary(): Promise<WorkerPayableSummary> {
    const [summary] = await WorkerModel.aggregate<{
      workerCount: number;
      earnedMinor: Types.Decimal128;
      additionsMinor: Types.Decimal128;
      advancesMinor: Types.Decimal128;
      paymentsMinor: Types.Decimal128;
      deductionsMinor: Types.Decimal128;
    }>([
      { $group: {
        _id: null,
        workerCount: { $sum: 1 },
        earnedMinor: { $sum: { $toDecimal: '$earnedMinor' } },
        additionsMinor: { $sum: { $toDecimal: '$additionsMinor' } },
        advancesMinor: { $sum: { $toDecimal: '$advancesMinor' } },
        paymentsMinor: { $sum: { $toDecimal: '$paymentsMinor' } },
        deductionsMinor: { $sum: { $toDecimal: '$deductionsMinor' } }
      } }
    ]).exec();
    const toSafeTotal = (value: Types.Decimal128 | undefined): number =>
      decimalToSafeInteger(value?.toString(), 'Worker report exceeds the supported range.');
    const earnedMinor = toSafeTotal(summary?.earnedMinor);
    const additionsMinor = toSafeTotal(summary?.additionsMinor);
    const advancesMinor = toSafeTotal(summary?.advancesMinor);
    const paymentsMinor = toSafeTotal(summary?.paymentsMinor);
    const deductionsMinor = toSafeTotal(summary?.deductionsMinor);
    const pendingMinor = Number(BigInt(earnedMinor) + BigInt(additionsMinor) - BigInt(advancesMinor) - BigInt(paymentsMinor) - BigInt(deductionsMinor));
    if (!Number.isSafeInteger(pendingMinor) || pendingMinor < 0) throw new Error('Worker report balance invariant is invalid.');
    return {
      currency: 'INR',
      workerCount: summary?.workerCount ?? 0,
      earnedMinor,
      additionsMinor,
      advancesMinor,
      paymentsMinor,
      deductionsMinor,
      pendingMinor
    };
  }
}
