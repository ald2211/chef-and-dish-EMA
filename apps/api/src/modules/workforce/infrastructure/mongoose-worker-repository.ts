import { Types } from 'mongoose';
import type { WorkerRepository } from '../application/worker-repository.js';
import type { NewWorker, Worker, WorkerPage } from '../domain/worker.js';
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

function toWorker(row: WorkerRow): Worker {
  const pendingMinor = Number(
    BigInt(row.earnedMinor) + BigInt(row.additionsMinor) - BigInt(row.advancesMinor) - BigInt(row.paymentsMinor) - BigInt(row.deductionsMinor)
  );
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

export class MongooseWorkerRepository implements WorkerRepository {
  async create(worker: NewWorker): Promise<Worker> {
    const row = await WorkerModel.create(worker);
    return toWorker({
      _id: row._id,
      name: row.name,
      currency: row.currency,
      ...(row.roleLabel ? { roleLabel: row.roleLabel } : {}),
      ...(row.phone ? { phone: row.phone } : {}),
      status: row.status,
      earnedMinor: row.earnedMinor,
      additionsMinor: row.additionsMinor,
      advancesMinor: row.advancesMinor,
      paymentsMinor: row.paymentsMinor,
      deductionsMinor: row.deductionsMinor
    });
  }

  async find(id: string): Promise<Worker | null> {
    const row = await WorkerModel.findById(new Types.ObjectId(id)).lean<WorkerRow>().exec();
    return row ? toWorker(row) : null;
  }

  async list(limit: number, after?: string): Promise<WorkerPage> {
    const filter = after ? { _id: { $gt: new Types.ObjectId(after) } } : {};
    const rows = await WorkerModel.find(filter).sort({ _id: 1 }).limit(limit + 1).lean<WorkerRow[]>().exec();
    const hasMore = rows.length > limit;
    const workers = rows.slice(0, limit).map(toWorker);
    return { workers, nextCursor: hasMore ? workers.at(-1)?.id ?? null : null };
  }
}
