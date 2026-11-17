import { model, Schema } from 'mongoose';

interface WorkerDocument {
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

const workerSchema = new Schema<WorkerDocument>({
  name: { type: String, required: true, trim: true, maxlength: 160 },
  currency: { type: String, required: true, enum: ['INR'], default: 'INR', immutable: true },
  roleLabel: { type: String, trim: true, maxlength: 80 },
  phone: { type: String, trim: true, maxlength: 40 },
  status: { type: String, required: true, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE' },
  earnedMinor: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
  additionsMinor: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
  advancesMinor: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
  paymentsMinor: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
  deductionsMinor: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger }
}, { timestamps: true, versionKey: false, strict: 'throw' });

export const WorkerModel = model<WorkerDocument>('Worker', workerSchema);
