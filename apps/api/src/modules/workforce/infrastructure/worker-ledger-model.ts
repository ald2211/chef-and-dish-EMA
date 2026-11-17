import { model, Schema } from 'mongoose';
import type { Types } from 'mongoose';

interface WorkerLedgerDocument {
  workerId: Types.ObjectId;
  currency: 'INR';
  kind: 'EARNING' | 'ADDITION' | 'ADVANCE' | 'PAYMENT' | 'DEDUCTION' | 'DEDUCTION_APPROVAL' | 'DEDUCTION_REJECTION';
  amountMinor: number;
  idempotencyKey: string;
  reason: string;
  actorClerkUserId: string;
  eventId?: Types.ObjectId;
  relatedEntryId?: Types.ObjectId;
  createdAt: Date;
}

const workerLedgerSchema = new Schema<WorkerLedgerDocument>({
  workerId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  currency: { type: String, required: true, enum: ['INR'], immutable: true },
  kind: { type: String, required: true, enum: ['EARNING', 'ADDITION', 'ADVANCE', 'PAYMENT', 'DEDUCTION', 'DEDUCTION_APPROVAL', 'DEDUCTION_REJECTION'], immutable: true },
  amountMinor: { type: Number, required: true, min: 0, validate: Number.isSafeInteger, immutable: true },
  idempotencyKey: { type: String, required: true, unique: true, immutable: true },
  reason: { type: String, required: true, trim: true, maxlength: 240, immutable: true },
  actorClerkUserId: { type: String, required: true, immutable: true },
  eventId: { type: Schema.Types.ObjectId, immutable: true },
  relatedEntryId: { type: Schema.Types.ObjectId, immutable: true },
  createdAt: { type: Date, required: true, immutable: true }
}, { versionKey: false, strict: 'throw' });

workerLedgerSchema.index({ workerId: 1, _id: 1 });
workerLedgerSchema.index({ eventId: 1, _id: 1 });
workerLedgerSchema.index({ relatedEntryId: 1 }, { unique: true, sparse: true });

export const WorkerLedgerModel = model<WorkerLedgerDocument>('WorkerLedgerEntry', workerLedgerSchema);
