import { model, Schema } from 'mongoose';
import type { Types } from 'mongoose';

interface StockBalanceDocument {
  itemId: Types.ObjectId;
  locationId: Types.ObjectId;
  available: number;
  reserved: number;
  outOnEvent: number;
  damaged: number;
  missing: number;
}

interface StockMovementDocument {
  operation: 'ADJUSTMENT';
  idempotencyKey: string;
  itemId: Types.ObjectId;
  locationId: Types.ObjectId;
  quantityDelta: number;
  reason: string;
  actorClerkUserId: string;
  availableBefore: number;
  availableAfter: number;
  createdAt: Date;
}

const stockBalanceSchema = new Schema<StockBalanceDocument>(
  {
    itemId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    locationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    available: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
    reserved: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
    outOnEvent: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
      validate: Number.isSafeInteger
    },
    damaged: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
    missing: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger }
  },
  { timestamps: true, versionKey: false }
);
stockBalanceSchema.index({ itemId: 1, locationId: 1 }, { unique: true });
stockBalanceSchema.index({ locationId: 1, _id: 1 });

const stockMovementSchema = new Schema<StockMovementDocument>(
  {
    operation: { type: String, enum: ['ADJUSTMENT'], required: true, immutable: true },
    idempotencyKey: { type: String, required: true, immutable: true },
    itemId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    locationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    quantityDelta: {
      type: Number,
      required: true,
      immutable: true,
      validate: Number.isSafeInteger
    },
    reason: { type: String, required: true, immutable: true, maxlength: 240 },
    actorClerkUserId: { type: String, required: true, immutable: true },
    availableBefore: { type: Number, required: true, immutable: true, min: 0 },
    availableAfter: { type: Number, required: true, immutable: true, min: 0 },
    createdAt: { type: Date, required: true, immutable: true }
  },
  { versionKey: false }
);
stockMovementSchema.index({ operation: 1, idempotencyKey: 1 }, { unique: true });
stockMovementSchema.index({ locationId: 1, _id: 1 });
stockMovementSchema.index({ locationId: 1, itemId: 1, _id: 1 });

export const StockBalanceModel = model<StockBalanceDocument>('StockBalance', stockBalanceSchema);
export const StockMovementModel = model<StockMovementDocument>(
  'StockMovement',
  stockMovementSchema
);
