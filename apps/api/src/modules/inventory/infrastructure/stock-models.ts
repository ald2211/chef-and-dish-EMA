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
  operation: 'ADJUSTMENT' | 'RESERVE' | 'RELEASE' | 'LOAD' | 'UNLOAD' | 'RECONCILIATION' | 'RETURN_RELEASE' | 'RESTORE';
  idempotencyKey: string;
  itemId: Types.ObjectId;
  locationId: Types.ObjectId;
  quantityDelta: number;
  reason: string;
  actorClerkUserId: string;
  availableBefore: number;
  availableAfter: number;
  reservedDelta?: number;
  outOnEventDelta?: number;
  eventId?: Types.ObjectId;
  eventName?: string;
  tripId?: Types.ObjectId;
  outstandingBefore?: number;
  outstandingAfter?: number;
  damagedDelta?: number;
  missingDelta?: number;
  createdAt: Date;
}

interface StockTripLineDocument {
  itemId: Types.ObjectId;
  quantity: number;
  damagedQuantity?: number;
  missingQuantity?: number;
}

interface StockTripDocument {
  operation: 'LOAD' | 'UNLOAD';
  idempotencyKey: string;
  eventId: Types.ObjectId;
  locationId: Types.ObjectId;
  returnLocationId?: Types.ObjectId;
  actorClerkUserId: string;
  actorRole?: 'ADMIN' | 'DRIVER';
  lines: StockTripLineDocument[];
  damageApprovalStatus?: 'PENDING' | 'APPROVED';
  loadSource?: 'RESERVED';
  returnCreditTiming?: 'EVENT_CLOSE';
  correctsTripId?: Types.ObjectId;
  correctionReason?: string;
  createdAt: Date;
}

interface EventOutstandingDocument {
  eventId: Types.ObjectId;
  itemId: Types.ObjectId;
  locationId: Types.ObjectId;
  quantity: number;
  reportedDamagedQuantity?: number;
  reportedMissingQuantity?: number;
  awaitingCloseQuantity?: number;
}

interface EventStockStateDocument {
  eventId: Types.ObjectId;
  finalized: boolean;
  revision: number;
}

interface EventReservationDocument extends EventOutstandingDocument {
  loadedQuantity?: number;
}

interface ReconciliationLineDocument {
  itemId: Types.ObjectId;
  locationId: Types.ObjectId;
  quantity: number;
  damagedQuantity: number;
  missingQuantity: number;
}

interface StockReconciliationDocument {
  eventId: Types.ObjectId;
  idempotencyKey: string;
  actorClerkUserId: string;
  lines: ReconciliationLineDocument[];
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
stockBalanceSchema.index({ locationId: 1, itemId: 1, _id: 1 });

const stockMovementSchema = new Schema<StockMovementDocument>(
  {
    operation: {
      type: String,
      enum: ['ADJUSTMENT', 'RESERVE', 'RELEASE', 'LOAD', 'UNLOAD', 'RECONCILIATION', 'RETURN_RELEASE', 'RESTORE'],
      required: true,
      immutable: true
    },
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
    reservedDelta: { type: Number, immutable: true, validate: Number.isSafeInteger },
    outOnEventDelta: { type: Number, immutable: true, validate: Number.isSafeInteger },
    eventId: { type: Schema.Types.ObjectId, immutable: true },
    eventName: { type: String, maxlength: 160, immutable: true },
    tripId: { type: Schema.Types.ObjectId, immutable: true },
    outstandingBefore: { type: Number, immutable: true, min: 0 },
    outstandingAfter: { type: Number, immutable: true, min: 0 },
    damagedDelta: { type: Number, immutable: true, validate: Number.isSafeInteger },
    missingDelta: { type: Number, immutable: true, validate: Number.isSafeInteger },
    createdAt: { type: Date, required: true, immutable: true }
  },
  { versionKey: false }
);
stockMovementSchema.index({ operation: 1, idempotencyKey: 1 }, { unique: true });
stockMovementSchema.index({ locationId: 1, _id: 1 });
stockMovementSchema.index({ locationId: 1, itemId: 1, _id: 1 });
stockMovementSchema.index({ itemId: 1, _id: 1 });
stockMovementSchema.index({ eventId: 1, _id: 1 });
stockMovementSchema.index({ eventId: 1, itemId: 1 }, { partialFilterExpression: { operation: 'LOAD' } });
stockMovementSchema.index({ eventId: 1, itemId: 1, locationId: 1, operation: 1 }, { partialFilterExpression: { operation: 'RESTORE' } });

const stockTripSchema = new Schema<StockTripDocument>(
  {
    operation: { type: String, enum: ['LOAD', 'UNLOAD'], required: true, immutable: true },
    idempotencyKey: { type: String, required: true, immutable: true },
    eventId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    locationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    returnLocationId: { type: Schema.Types.ObjectId, immutable: true },
    loadSource: { type: String, enum: ['RESERVED'], immutable: true },
    returnCreditTiming: { type: String, enum: ['EVENT_CLOSE'], immutable: true },
    actorClerkUserId: { type: String, required: true, immutable: true },
    actorRole: { type: String, enum: ['ADMIN', 'DRIVER'], immutable: true },
    lines: {
      type: [
        {
          itemId: { type: Schema.Types.ObjectId, required: true },
          quantity: { type: Number, required: true, validate: Number.isSafeInteger },
          damagedQuantity: { type: Number, validate: Number.isSafeInteger },
          missingQuantity: { type: Number, validate: Number.isSafeInteger }
        }
      ],
      required: true,
      immutable: true
    },
    damageApprovalStatus: { type: String, enum: ['PENDING', 'APPROVED'], immutable: true },
    correctsTripId: { type: Schema.Types.ObjectId, immutable: true },
    correctionReason: { type: String, immutable: true, maxlength: 240 },
    createdAt: { type: Date, required: true, immutable: true }
  },
  { versionKey: false }
);
stockTripSchema.index({ operation: 1, idempotencyKey: 1 }, { unique: true });
stockTripSchema.index({ eventId: 1, createdAt: -1 });
stockTripSchema.index({ eventId: 1, _id: 1 });

const eventOutstandingSchema = new Schema<EventOutstandingDocument>(
  {
    eventId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    itemId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    locationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    quantity: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
    reportedDamagedQuantity: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
    reportedMissingQuantity: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
    awaitingCloseQuantity: { type: Number, min: 0, validate: Number.isSafeInteger }
  },
  { timestamps: true, versionKey: false }
);
eventOutstandingSchema.index({ eventId: 1, itemId: 1, locationId: 1 }, { unique: true });

const eventReservationSchema = new Schema<EventReservationDocument>(
  {
    eventId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    itemId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    locationId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    quantity: { type: Number, required: true, min: 0, default: 0, validate: Number.isSafeInteger },
    loadedQuantity: { type: Number, min: 0, validate: Number.isSafeInteger }
  },
  { timestamps: true, versionKey: false }
);
eventReservationSchema.index({ eventId: 1, itemId: 1, locationId: 1 }, { unique: true });
eventReservationSchema.index({ eventId: 1, _id: 1 });

const eventStockStateSchema = new Schema<EventStockStateDocument>(
  {
    eventId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    finalized: { type: Boolean, required: true, default: false },
    revision: { type: Number, required: true, default: 0, validate: Number.isSafeInteger }
  },
  { versionKey: false }
);
eventStockStateSchema.index({ eventId: 1 }, { unique: true });

const stockReconciliationSchema = new Schema<StockReconciliationDocument>(
  {
    eventId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    idempotencyKey: { type: String, required: true, immutable: true },
    actorClerkUserId: { type: String, required: true, immutable: true },
    lines: {
      type: [
        {
          itemId: { type: Schema.Types.ObjectId, required: true },
          locationId: { type: Schema.Types.ObjectId, required: true },
          quantity: { type: Number, required: true, validate: Number.isSafeInteger },
          damagedQuantity: { type: Number, required: true, validate: Number.isSafeInteger },
          missingQuantity: { type: Number, required: true, validate: Number.isSafeInteger }
        }
      ],
      required: true,
      immutable: true
    },
    createdAt: { type: Date, required: true, immutable: true }
  },
  { versionKey: false }
);
stockReconciliationSchema.index({ eventId: 1 }, { unique: true });
stockReconciliationSchema.index({ idempotencyKey: 1 }, { unique: true });
stockReconciliationSchema.index({ 'lines.itemId': 1, _id: 1 });

export const StockBalanceModel = model<StockBalanceDocument>('StockBalance', stockBalanceSchema);
export const StockMovementModel = model<StockMovementDocument>(
  'StockMovement',
  stockMovementSchema
);
export const StockTripModel = model<StockTripDocument>('StockTrip', stockTripSchema);
export const EventOutstandingModel = model<EventOutstandingDocument>(
  'EventOutstanding',
  eventOutstandingSchema
);
export const EventReservationModel = model<EventReservationDocument>('EventReservation', eventReservationSchema);
export const EventStockStateModel = model<EventStockStateDocument>(
  'EventStockState',
  eventStockStateSchema
);
export const StockReconciliationModel = model<StockReconciliationDocument>(
  'StockReconciliation',
  stockReconciliationSchema
);
