import mongoose, { Types, type ClientSession } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import { decimalToSafeInteger } from '../../../shared/numbers/decimal-to-safe-integer.js';
import type {
  StockBalance,
  StockBalancePage,
  StockMovement,
  StockMovementPage,
  StockTrip,
  StockReconciliation,
  StockTripPage,
  StockBalanceSummary,
  OutstandingStockProgress,
  RecoverableStockPage,
  EventReservation,
  EventRestorationReport,
  MissingReportTrip,
  StockHistoryPosition,
  ItemStockTotals
} from '../domain/stock.js';
import { MAX_TRACKED_UNITS_PER_ITEM_LOCATION } from '../domain/stock.js';
import {
  IdempotencyRaceError,
  type StockTransaction,
  type StockUnitOfWork
} from '../application/stock-unit-of-work.js';
import { ItemModel } from './item-model.js';
import { LocationModel } from './location-model.js';
import {
  EventOutstandingModel,
  StockBalanceModel,
  StockMovementModel,
  StockTripModel,
  EventStockStateModel,
  StockReconciliationModel,
  EventReservationModel
} from './stock-models.js';

interface BalanceRow {
  _id: Types.ObjectId;
  itemId: Types.ObjectId;
  locationId: Types.ObjectId;
  available: number;
  reserved: number;
  outOnEvent: number;
  damaged: number;
  missing: number;
}

interface MovementRow {
  _id: Types.ObjectId;
  operation: StockMovement['operation'];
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

interface TripRow {
  _id: Types.ObjectId;
  operation: 'LOAD' | 'UNLOAD';
  idempotencyKey: string;
  eventId: Types.ObjectId;
  locationId: Types.ObjectId;
  returnLocationId?: Types.ObjectId;
  actorClerkUserId: string;
  actorRole?: StockTrip['actorRole'];
  lines: Array<{ itemId: Types.ObjectId; quantity: number; damagedQuantity?: number; missingQuantity?: number }>;
  damageApprovalStatus?: 'PENDING' | 'APPROVED';
  loadSource?: 'RESERVED';
  returnCreditTiming?: 'EVENT_CLOSE';
  correctsTripId?: Types.ObjectId;
  correctionReason?: string;
  createdAt: Date;
}

interface OutstandingRow {
  eventId: Types.ObjectId;
  itemId: Types.ObjectId;
  locationId: Types.ObjectId;
  quantity: number;
  reportedDamagedQuantity?: number;
  reportedMissingQuantity?: number;
  awaitingCloseQuantity?: number;
}

interface ReservationRow extends OutstandingRow { _id: Types.ObjectId; loadedQuantity?: number }

function toOutstandingProgress(row: OutstandingRow): OutstandingStockProgress {
  const reportedDamagedQuantity = row.reportedDamagedQuantity ?? 0;
  const reportedMissingQuantity = row.reportedMissingQuantity ?? 0;
  return {
    itemId: row.itemId.toHexString(),
    locationId: row.locationId.toHexString(),
    quantity: row.quantity,
    awaitingCloseQuantity: row.awaitingCloseQuantity ?? 0,
    reportedDamagedQuantity,
    reportedMissingQuantity,
    remainingToReturnQuantity: Math.max(0, row.quantity - reportedDamagedQuantity - reportedMissingQuantity)
  };
}

async function hasUnloadForEvent(eventId: string, session?: ClientSession): Promise<boolean> {
  const trip = await StockTripModel.exists({ eventId: new Types.ObjectId(eventId), operation: 'UNLOAD' })
    .session(session ?? null).exec();
  return trip !== null;
}

interface ReconciliationRow {
  _id: Types.ObjectId;
  eventId: Types.ObjectId;
  idempotencyKey: string;
  actorClerkUserId: string;
  lines: Array<{
    itemId: Types.ObjectId;
    locationId: Types.ObjectId;
    quantity: number;
    damagedQuantity: number;
    missingQuantity: number;
  }>;
  createdAt: Date;
}

function toBalance(row: BalanceRow): StockBalance {
  return {
    itemId: row.itemId.toHexString(),
    locationId: row.locationId.toHexString(),
    available: row.available,
    reserved: row.reserved,
    outOnEvent: row.outOnEvent,
    damaged: row.damaged,
    missing: row.missing
  };
}

function toMovement(row: MovementRow): StockMovement {
  return {
    id: row._id.toHexString(),
    operation: row.operation,
    idempotencyKey: row.idempotencyKey,
    itemId: row.itemId.toHexString(),
    locationId: row.locationId.toHexString(),
    quantityDelta: row.quantityDelta,
    reason: row.reason,
    actorClerkUserId: row.actorClerkUserId,
    availableBefore: row.availableBefore,
    availableAfter: row.availableAfter,
    ...(row.reservedDelta !== undefined ? { reservedDelta: row.reservedDelta } : {}),
    ...(row.outOnEventDelta !== undefined ? { outOnEventDelta: row.outOnEventDelta } : {}),
    ...(row.eventId ? { eventId: row.eventId.toHexString() } : {}),
    ...(row.eventName ? { eventName: row.eventName } : {}),
    ...(row.tripId ? { tripId: row.tripId.toHexString() } : {}),
    ...(row.outstandingBefore !== undefined ? { outstandingBefore: row.outstandingBefore } : {}),
    ...(row.outstandingAfter !== undefined ? { outstandingAfter: row.outstandingAfter } : {}),
    ...(row.damagedDelta !== undefined ? { damagedDelta: row.damagedDelta } : {}),
    ...(row.missingDelta !== undefined ? { missingDelta: row.missingDelta } : {}),
    createdAt: row.createdAt.toISOString()
  };
}

function toTrip(row: TripRow): StockTrip {
  return {
    id: row._id.toHexString(),
    operation: row.operation,
    idempotencyKey: row.idempotencyKey,
    eventId: row.eventId.toHexString(),
    locationId: row.locationId.toHexString(),
    ...(row.returnLocationId ? { returnLocationId: row.returnLocationId.toHexString() } : {}),
    actorClerkUserId: row.actorClerkUserId,
    ...(row.actorRole ? { actorRole: row.actorRole } : {}),
    lines: row.lines.map((line) => ({
      itemId: line.itemId.toHexString(),
      quantity: line.quantity,
      damagedQuantity: line.damagedQuantity ?? 0,
      missingQuantity: line.missingQuantity ?? 0
    })),
    ...(row.operation === 'UNLOAD' ? { damageApprovalStatus: row.damageApprovalStatus ?? 'APPROVED' } : {}),
    ...(row.loadSource ? { loadSource: row.loadSource } : {}),
    ...(row.returnCreditTiming ? { returnCreditTiming: row.returnCreditTiming } : {}),
    ...(row.correctsTripId ? { correctsTripId: row.correctsTripId.toHexString() } : {}),
    ...(row.correctionReason ? { correctionReason: row.correctionReason } : {}),
    createdAt: row.createdAt.toISOString()
  };
}

function toReconciliation(row: ReconciliationRow): StockReconciliation {
  return {
    id: row._id.toHexString(),
    eventId: row.eventId.toHexString(),
    idempotencyKey: row.idempotencyKey,
    actorClerkUserId: row.actorClerkUserId,
    lines: row.lines.map((line) => ({
      itemId: line.itemId.toHexString(),
      locationId: line.locationId.toHexString(),
      quantity: line.quantity,
      damagedQuantity: line.damagedQuantity,
      missingQuantity: line.missingQuantity
    })),
    createdAt: row.createdAt.toISOString()
  };
}

function isDuplicateKeyError(error: unknown): error is { code: number } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

function beforeHistoryPosition(after: StockHistoryPosition | undefined) {
  if (!after) return {};
  const date = new Date(after.createdAt);
  return { $or: [{ createdAt: { $lt: date } }, { createdAt: date, _id: { $lt: new Types.ObjectId(after.id) } }] };
}

async function countRestoredByEvent(eventIds: Types.ObjectId[], itemId: Types.ObjectId, locationId: Types.ObjectId, session?: ClientSession) {
  if (eventIds.length === 0) return new Map<string, number>();
  const query = StockMovementModel.aggregate<{ _id: Types.ObjectId; total: number }>([
    { $match: { operation: 'RESTORE', eventId: { $in: eventIds }, itemId, locationId } },
    { $group: { _id: '$eventId', total: { $sum: '$quantityDelta' } } }
  ]);
  if (session) query.session(session);
  const rows = await query.exec();
  return new Map(rows.map((row) => [row._id.toHexString(), row.total]));
}

export class MongooseStockUnitOfWork implements StockUnitOfWork {
  async execute<T>(work: (transaction: StockTransaction) => Promise<T>, existingSession?: ClientSession): Promise<T> {
    let lastDuplicateKeyError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const session = existingSession ?? await mongoose.startSession();
      try {
        const run = async () => {
          const transaction: StockTransaction = {
            findMovement: async (idempotencyKey, operation = 'ADJUSTMENT') => {
              const row = await StockMovementModel.findOne({ operation, idempotencyKey })
                .session(session)
                .lean<MovementRow>()
                .exec();
              return row ? toMovement(row) : null;
            },
            findTrip: async (operation, idempotencyKey) => {
              const row = await StockTripModel.findOne({ operation, idempotencyKey })
                .session(session)
                .lean<TripRow>()
                .exec();
              return row ? toTrip(row) : null;
            },
            findTripById: async (id) => {
              const row = await StockTripModel.findById(new Types.ObjectId(id)).session(session).lean<TripRow>().exec();
              return row ? toTrip(row) : null;
            },
            findLatestTripForEvent: async (eventId) => {
              const row = await StockTripModel.findOne({ eventId: new Types.ObjectId(eventId) }).sort({ _id: -1 }).session(session).lean<TripRow>().exec();
              return row ? toTrip(row) : null;
            },
            itemExists: async (itemId) =>
              Boolean(await ItemModel.exists({ _id: new Types.ObjectId(itemId) }).session(session)),
            locationExists: async (locationId) =>
              Boolean(
                await LocationModel.exists({ _id: new Types.ObjectId(locationId) }).session(session)
              ),
            beginEventLoad: async (eventId) => {
              const eventObjectId = new Types.ObjectId(eventId);
              const existing = await EventStockStateModel.findOne({ eventId: eventObjectId })
                .session(session)
                .lean<{ finalized: boolean }>()
                .exec();
              if (existing?.finalized) return false;
              const state = await EventStockStateModel.findOneAndUpdate(
                { eventId: eventObjectId, finalized: false },
                { $inc: { revision: 1 }, $setOnInsert: { eventId: eventObjectId, finalized: false } },
                { upsert: true, new: true, runValidators: true, session }
              ).lean<{ finalized: boolean; revision: number }>().exec();
              return Boolean(state && !state.finalized);
            },
            adjustAvailable: async (itemId, locationId, quantityDelta) => {
              const itemObjectId = new Types.ObjectId(itemId);
              const locationObjectId = new Types.ObjectId(locationId);
              let row: BalanceRow | null;
              if (quantityDelta < 0) {
                row = await StockBalanceModel.findOneAndUpdate(
                  { itemId: itemObjectId, locationId: locationObjectId, available: { $gte: -quantityDelta } },
                  { $inc: { available: quantityDelta } },
                  { new: true, runValidators: true, session }
                ).lean<BalanceRow>().exec();
              } else {
                const existing = await StockBalanceModel.findOne({ itemId: itemObjectId, locationId: locationObjectId }).session(session).lean<BalanceRow>().exec();
                if (!existing && quantityDelta > MAX_TRACKED_UNITS_PER_ITEM_LOCATION) {
                  throw new AppError(422, 'STOCK_LIMIT_EXCEEDED', 'Total tracked stock cannot exceed 10,000 units per item at one location.');
                }
                if (existing) {
                  row = await StockBalanceModel.findOneAndUpdate(
                    {
                      itemId: itemObjectId,
                      locationId: locationObjectId,
                      $expr: { $lte: [{ $add: ['$available', '$reserved', '$outOnEvent', '$damaged', '$missing'] }, MAX_TRACKED_UNITS_PER_ITEM_LOCATION - quantityDelta] }
                    },
                    { $inc: { available: quantityDelta } },
                    { new: true, runValidators: true, session }
                  ).lean<BalanceRow>().exec();
                  if (!row) throw new AppError(422, 'STOCK_LIMIT_EXCEEDED', 'Total tracked stock cannot exceed 10,000 units per item at one location.');
                } else {
                  const [created] = await StockBalanceModel.create([{
                    itemId: itemObjectId,
                    locationId: locationObjectId,
                    available: quantityDelta,
                    reserved: 0,
                    outOnEvent: 0,
                    damaged: 0,
                    missing: 0
                  }], { session });
                  row = created ? {
                    _id: created._id,
                    itemId: created.itemId,
                    locationId: created.locationId,
                    available: created.available,
                    reserved: created.reserved,
                    outOnEvent: created.outOnEvent,
                    damaged: created.damaged,
                    missing: created.missing
                  } : null;
                }
              }
              if (!row) {
                throw new AppError(
                  422,
                  'INSUFFICIENT_AVAILABLE_STOCK',
                  'The adjustment would make available stock negative.'
                );
              }
              return toBalance(row);
            },
            changeEventReservation: async (eventId, itemId, locationId, quantity, action) => {
              const eventObjectId = new Types.ObjectId(eventId);
              const itemObjectId = new Types.ObjectId(itemId);
              const locationObjectId = new Types.ObjectId(locationId);
              if (action === 'RESERVE') {
                const balance = await StockBalanceModel.findOneAndUpdate(
                  { itemId: itemObjectId, locationId: locationObjectId, available: { $gte: quantity } },
                  { $inc: { available: -quantity, reserved: quantity } },
                  { new: true, runValidators: true, session }
                ).lean<BalanceRow>().exec();
                if (!balance) throw new AppError(422, 'INSUFFICIENT_AVAILABLE_STOCK', 'The reservation exceeds available stock.');
                await EventReservationModel.findOneAndUpdate(
                  { eventId: eventObjectId, itemId: itemObjectId, locationId: locationObjectId },
                  { $inc: { quantity }, $setOnInsert: { eventId: eventObjectId, itemId: itemObjectId, locationId: locationObjectId } },
                  { upsert: true, new: true, runValidators: true, session }
                ).exec();
                return toBalance(balance);
              }
              const reservation = await EventReservationModel.findOneAndUpdate(
                { eventId: eventObjectId, itemId: itemObjectId, locationId: locationObjectId, quantity: { $gte: quantity } },
                { $inc: { quantity: -quantity } },
                { new: true, runValidators: true, session }
              ).lean<OutstandingRow>().exec();
              if (!reservation) throw new AppError(422, 'INSUFFICIENT_EVENT_RESERVATION', 'The release exceeds this event’s reserved quantity.');
              const balance = await StockBalanceModel.findOneAndUpdate(
                { itemId: itemObjectId, locationId: locationObjectId, reserved: { $gte: quantity } },
                { $inc: { available: quantity, reserved: -quantity } },
                { new: true, runValidators: true, session }
              ).lean<BalanceRow>().exec();
              if (!balance) throw new Error('Reserved stock balance could not be reconciled.');
              return toBalance(balance);
            },
            loadForEvent: async (eventId, itemId, locationId, quantity, fromReservation) => {
              const eventObjectId = new Types.ObjectId(eventId);
              const itemObjectId = new Types.ObjectId(itemId);
              const locationObjectId = new Types.ObjectId(locationId);
              if (fromReservation) {
                const reservation = await EventReservationModel.updateOne(
                  { eventId: eventObjectId, itemId: itemObjectId, locationId: locationObjectId, quantity: { $gte: quantity } },
                  { $inc: { quantity: -quantity, loadedQuantity: quantity } },
                  { session }
                ).exec();
                if (!reservation.matchedCount) throw new AppError(422, 'INSUFFICIENT_EVENT_RESERVATION', 'This load exceeds the remaining allocation. Refresh the checklist or ask an admin to allocate more stock.');
              }
              const bucket = fromReservation ? 'reserved' : 'available';
              const balanceRow = await StockBalanceModel.findOneAndUpdate(
                {
                  itemId: itemObjectId,
                  locationId: locationObjectId,
                  [bucket]: { $gte: quantity }
                },
                { $inc: { [bucket]: -quantity, outOnEvent: quantity } },
                { new: true, runValidators: true, session }
              )
                .lean<BalanceRow>()
                .exec();
              if (!balanceRow) {
                if (fromReservation) throw new Error('Allocated stock balance could not be reconciled.');
                throw new AppError(
                  422,
                  'INSUFFICIENT_AVAILABLE_STOCK',
                  'The load exceeds available stock at this location.'
                );
              }
              const outstandingRow = await EventOutstandingModel.findOneAndUpdate(
                { eventId: eventObjectId, itemId: itemObjectId, locationId: locationObjectId },
                {
                  $inc: { quantity },
                  $setOnInsert: {
                    eventId: eventObjectId,
                    itemId: itemObjectId,
                    locationId: locationObjectId
                  }
                },
                { upsert: true, new: true, runValidators: true, session }
              )
                .lean<OutstandingRow>()
                .exec();
              if (!outstandingRow) {
                throw new AppError(
                  500,
                  'OUTSTANDING_STOCK_WRITE_FAILED',
                  'Event stock could not be recorded.'
                );
              }
              return {
                balance: toBalance(balanceRow),
                outstandingBefore: outstandingRow.quantity - quantity,
                outstandingAfter: outstandingRow.quantity,
                availableUsed: fromReservation ? 0 : quantity
              };
            },
            unloadFromEvent: async (eventId, itemId, locationId, quantity, damagedQuantity, missingQuantity, returnLocationId = locationId, creditOnClose = false) => {
              const eventObjectId = new Types.ObjectId(eventId);
              const itemObjectId = new Types.ObjectId(itemId);
              const locationObjectId = new Types.ObjectId(locationId);
              const stockOutQuantity = creditOnClose ? 0 : quantity;
              const reportedQuantity = quantity + damagedQuantity + missingQuantity;
              const outstandingRow = await EventOutstandingModel.findOneAndUpdate(
                {
                  eventId: eventObjectId,
                  itemId: itemObjectId,
                  locationId: locationObjectId,
                  $expr: {
                    $gte: [
                      {
                        $subtract: [
                          '$quantity',
                          { $add: [{ $ifNull: ['$reportedDamagedQuantity', 0] }, { $ifNull: ['$reportedMissingQuantity', 0] }] }
                        ]
                      },
                      reportedQuantity
                    ]
                  }
                },
                { $inc: { quantity: -quantity, reportedDamagedQuantity: damagedQuantity, reportedMissingQuantity: missingQuantity, ...(creditOnClose ? { awaitingCloseQuantity: quantity } : {}) } },
                { new: true, runValidators: true, session }
              )
                .lean<OutstandingRow>()
                .exec();
              if (!outstandingRow) {
                throw new AppError(
                  422,
                  'UNLOAD_EXCEEDS_OUTSTANDING',
                  'The unload exceeds the quantity dispatched for this event and location.'
                );
              }
              const balanceRow = await StockBalanceModel.findOneAndUpdate(
                {
                  itemId: itemObjectId,
                  locationId: locationObjectId,
                  outOnEvent: { $gte: stockOutQuantity }
                },
                { $inc: { available: !creditOnClose && returnLocationId === locationId ? quantity : 0, outOnEvent: -stockOutQuantity } },
                { new: true, runValidators: true, session }
              )
                .lean<BalanceRow>()
                .exec();
              if (!balanceRow) {
                throw new Error('Event stock balance could not be reconciled.');
              }
              return {
                balance: toBalance(balanceRow),
                outstandingBefore: outstandingRow.quantity + quantity,
                outstandingAfter: outstandingRow.quantity
              };
            },
            reverseLoadForEvent: async (eventId, itemId, locationId, quantity, fromReservation) => {
              const eventObjectId = new Types.ObjectId(eventId);
              const itemObjectId = new Types.ObjectId(itemId);
              const locationObjectId = new Types.ObjectId(locationId);
              const outstandingRow = await EventOutstandingModel.findOneAndUpdate(
                { eventId: eventObjectId, itemId: itemObjectId, locationId: locationObjectId, quantity: { $gte: quantity } },
                { $inc: { quantity: -quantity } },
                { new: true, runValidators: true, session }
              ).lean<OutstandingRow>().exec();
              if (!outstandingRow) throw new AppError(409, 'TRIP_STOCK_CHANGED', 'This trip can no longer be corrected because its outstanding quantity changed.');
              if (fromReservation) {
                const reservation = await EventReservationModel.updateOne(
                  { eventId: eventObjectId, itemId: itemObjectId, locationId: locationObjectId, loadedQuantity: { $gte: quantity } },
                  { $inc: { quantity, loadedQuantity: -quantity } },
                  { session }
                ).exec();
                if (!reservation.matchedCount) throw new Error('Allocated load could not be reversed.');
              }
              const bucket = fromReservation ? 'reserved' : 'available';
              const balanceRow = await StockBalanceModel.findOneAndUpdate(
                { itemId: itemObjectId, locationId: locationObjectId, outOnEvent: { $gte: quantity } },
                { $inc: { [bucket]: quantity, outOnEvent: -quantity } },
                { new: true, runValidators: true, session }
              ).lean<BalanceRow>().exec();
              if (!balanceRow) throw new AppError(409, 'TRIP_STOCK_CHANGED', 'This trip can no longer be corrected because its stock balance changed.');
              return { balance: toBalance(balanceRow), outstandingBefore: outstandingRow.quantity + quantity, outstandingAfter: outstandingRow.quantity };
            },
            reverseUnloadForEvent: async (eventId, itemId, locationId, quantity, damagedQuantity, missingQuantity, damagePending, returnLocationId = locationId, creditOnClose = false) => {
              const eventObjectId = new Types.ObjectId(eventId);
              const itemObjectId = new Types.ObjectId(itemId);
              const locationObjectId = new Types.ObjectId(locationId);
              const reversedDamage = damagePending ? 0 : damagedQuantity;
              const removedAvailable = !creditOnClose && returnLocationId === locationId ? quantity : 0;
              const stockOutQuantity = (creditOnClose ? 0 : quantity) + reversedDamage;
              const outstandingQuantity = quantity + (damagePending ? 0 : damagedQuantity);
              const outstandingRow = await EventOutstandingModel.findOneAndUpdate(
                { eventId: eventObjectId, itemId: itemObjectId, locationId: locationObjectId },
                { $inc: { quantity: outstandingQuantity, reportedDamagedQuantity: damagePending ? -damagedQuantity : 0, reportedMissingQuantity: damagePending ? -missingQuantity : 0, ...(creditOnClose ? { awaitingCloseQuantity: -quantity } : {}) }, $setOnInsert: { eventId: eventObjectId, itemId: itemObjectId, locationId: locationObjectId } },
                { upsert: true, new: true, runValidators: true, session }
              ).lean<OutstandingRow>().exec();
              if (!outstandingRow) throw new AppError(500, 'TRIP_CORRECTION_FAILED', 'The event stock correction could not be recorded.');
              if ((outstandingRow.awaitingCloseQuantity ?? 0) < 0) throw new AppError(409, 'TRIP_STOCK_CHANGED', 'The return awaiting event close could not be reversed safely.');
              if (damagePending && ((outstandingRow.reportedDamagedQuantity ?? 0) < 0 || (outstandingRow.reportedMissingQuantity ?? 0) < 0)) throw new AppError(409, 'TRIP_STOCK_CHANGED', 'This pending damage report could not be reversed safely.');
              const balanceRow = await StockBalanceModel.findOneAndUpdate(
                {
                  itemId: itemObjectId,
                  locationId: locationObjectId,
                  available: { $gte: removedAvailable },
                  damaged: { $gte: reversedDamage },
                  ...(!creditOnClose && removedAvailable !== quantity ? {
                    $expr: { $lte: [{ $add: ['$available', '$reserved', '$outOnEvent', '$damaged', '$missing'] }, MAX_TRACKED_UNITS_PER_ITEM_LOCATION - quantity] }
                  } : {})
                },
                { $inc: { available: -removedAvailable, outOnEvent: stockOutQuantity, damaged: -reversedDamage } },
                { new: true, runValidators: true, session }
              ).lean<BalanceRow>().exec();
              if (!balanceRow) throw new AppError(409, 'TRIP_STOCK_CHANGED', 'This trip can no longer be corrected because returned stock has since moved or changed.');
              return { balance: toBalance(balanceRow), outstandingBefore: outstandingRow.quantity - outstandingQuantity, outstandingAfter: outstandingRow.quantity };
            },
            beginEventReconciliation: async (eventId) => {
              const eventObjectId = new Types.ObjectId(eventId);
              const existing = await EventStockStateModel.findOne({ eventId: eventObjectId })
                .session(session)
                .lean<{ finalized: boolean }>()
                .exec();
              if (existing?.finalized) return false;
              const state = await EventStockStateModel.findOneAndUpdate(
                { eventId: eventObjectId, finalized: false },
                {
                  $set: { finalized: true },
                  $inc: { revision: 1 },
                  $setOnInsert: { eventId: eventObjectId }
                },
                { upsert: true, new: true, runValidators: true, session }
              ).lean<{ finalized: boolean; revision: number }>().exec();
              return Boolean(state?.finalized);
            },
            listOutstanding: async (eventId) => {
              const rows = await EventOutstandingModel.find({
                eventId: new Types.ObjectId(eventId),
                quantity: { $gt: 0 }
              })
                .session(session)
                .lean<OutstandingRow[]>()
                .exec();
              return rows.map(toOutstandingProgress);
            },
            hasUnloadForEvent: (eventId) => hasUnloadForEvent(eventId, session),
            listEventReservations: async (eventId) => {
              const rows = await EventReservationModel.find({ eventId: new Types.ObjectId(eventId), quantity: { $gt: 0 } })
                .session(session).lean<OutstandingRow[]>().exec();
              return rows.map((row) => ({ itemId: row.itemId.toHexString(), locationId: row.locationId.toHexString(), quantity: row.quantity }));
            },
            finalizeOutstanding: async (eventId, line) => {
              const eventObjectId = new Types.ObjectId(eventId);
              const itemObjectId = new Types.ObjectId(line.itemId);
              const locationObjectId = new Types.ObjectId(line.locationId);
              const outstandingRow = await EventOutstandingModel.findOneAndUpdate(
                {
                  eventId: eventObjectId,
                  itemId: itemObjectId,
                  locationId: locationObjectId,
                  quantity: line.quantity
                },
                { $set: { quantity: 0, reportedDamagedQuantity: 0, reportedMissingQuantity: 0 } },
                { new: true, runValidators: true, session }
              )
                .lean<OutstandingRow>()
                .exec();
              if (!outstandingRow) {
                throw new AppError(
                  409,
                  'OUTSTANDING_STOCK_CHANGED',
                  'Event stock changed while reconciliation was being finalized.'
                );
              }
              const balanceRow = await StockBalanceModel.findOneAndUpdate(
                {
                  itemId: itemObjectId,
                  locationId: locationObjectId,
                  outOnEvent: { $gte: line.quantity }
                },
                {
                  $inc: {
                    outOnEvent: -line.quantity,
                    damaged: line.damagedQuantity,
                    missing: line.missingQuantity
                  }
                },
                { new: true, runValidators: true, session }
              )
                .lean<BalanceRow>()
                .exec();
              if (!balanceRow) throw new Error('Event stock balance could not be reconciled.');
              return toBalance(balanceRow);
            },
            listReturnsAwaitingClose: async (eventId) => {
              const rows = await EventOutstandingModel.find({ eventId: new Types.ObjectId(eventId), awaitingCloseQuantity: { $gt: 0 } })
                .sort({ _id: 1 }).session(session).lean<OutstandingRow[]>().exec();
              return rows.map((row) => ({ itemId: row.itemId.toHexString(), locationId: row.locationId.toHexString(), quantity: row.awaitingCloseQuantity ?? 0 }));
            },
            releaseReturnAtClose: async (eventId, line) => {
              const itemId = new Types.ObjectId(line.itemId);
              const locationId = new Types.ObjectId(line.locationId);
              const held = await EventOutstandingModel.updateOne(
                { eventId: new Types.ObjectId(eventId), itemId, locationId, quantity: 0, awaitingCloseQuantity: line.quantity },
                { $set: { awaitingCloseQuantity: 0 } }, { session }
              ).exec();
              if (!held.matchedCount) throw new Error('Event returns changed during closeout.');
              const balance = await StockBalanceModel.findOneAndUpdate(
                { itemId, locationId, outOnEvent: { $gte: line.quantity } },
                { $inc: { available: line.quantity, outOnEvent: -line.quantity } },
                { new: true, session }
              ).lean<BalanceRow>().exec();
              if (!balance) throw new Error('Returned stock balance could not be released.');
              return toBalance(balance);
            },
            countRestoredMissing: async (eventId, itemId, locationId) => {
              const totals = await countRestoredByEvent([new Types.ObjectId(eventId)], new Types.ObjectId(itemId), new Types.ObjectId(locationId), session);
              return totals.get(eventId) ?? 0;
            },
            restoreMissing: async (itemId, locationId, quantity) => {
              // Restores for this item and warehouse contend on the same balance in the transaction.
              const balance = await StockBalanceModel.findOneAndUpdate(
                { itemId: new Types.ObjectId(itemId), locationId: new Types.ObjectId(locationId), missing: { $gte: quantity } },
                { $inc: { missing: -quantity, available: quantity } },
                { session, returnDocument: 'after' }
              ).lean<BalanceRow>().exec();
              if (!balance) throw new AppError(422, 'INSUFFICIENT_MISSING_STOCK', 'The quantity exceeds the current missing stock balance.');
              return toBalance(balance);
            },
            findReconciliation: async (idempotencyKey) => {
              const row = await StockReconciliationModel.findOne({ idempotencyKey })
                .session(session)
                .lean<ReconciliationRow>()
                .exec();
              return row ? toReconciliation(row) : null;
            },
            findReconciliationByEvent: async (eventId) => {
              const row = await StockReconciliationModel.findOne({ eventId: new Types.ObjectId(eventId) })
                .session(session)
                .lean<ReconciliationRow>()
                .exec();
              return row ? toReconciliation(row) : null;
            },
            insertReconciliation: async (reconciliation) => {
              const rows = await StockReconciliationModel.create(
                [{
                  ...reconciliation,
                  eventId: new Types.ObjectId(reconciliation.eventId),
                  createdAt: new Date()
                }],
                { session }
              );
              const row = rows[0];
              if (!row) throw new Error('Stock reconciliation could not be recorded.');
              return toReconciliation({
                _id: row._id,
                eventId: row.eventId,
                idempotencyKey: row.idempotencyKey,
                actorClerkUserId: row.actorClerkUserId,
                lines: row.lines,
                createdAt: row.createdAt
              });
            },
            insertMovement: async (movement) => {
              const rows = await StockMovementModel.create(
                [{ ...movement, operation: movement.operation ?? 'ADJUSTMENT', createdAt: new Date() }],
                { session }
              );
              const row = rows[0];
              if (!row)
                throw new AppError(
                  500,
                  'STOCK_MOVEMENT_WRITE_FAILED',
                  'Stock movement could not be recorded.'
                );
              return toMovement({
                _id: row._id,
                operation: row.operation,
                idempotencyKey: row.idempotencyKey,
                itemId: row.itemId,
                locationId: row.locationId,
                quantityDelta: row.quantityDelta,
                reason: row.reason,
                actorClerkUserId: row.actorClerkUserId,
                availableBefore: row.availableBefore,
                availableAfter: row.availableAfter,
                ...(row.reservedDelta !== undefined ? { reservedDelta: row.reservedDelta } : {}),
                ...(row.outOnEventDelta !== undefined ? { outOnEventDelta: row.outOnEventDelta } : {}),
                ...(row.eventId ? { eventId: row.eventId } : {}),
                ...(row.eventName ? { eventName: row.eventName } : {}),
                ...(row.tripId ? { tripId: row.tripId } : {}),
                ...(row.outstandingBefore !== undefined
                  ? { outstandingBefore: row.outstandingBefore }
                  : {}),
                ...(row.outstandingAfter !== undefined
                  ? { outstandingAfter: row.outstandingAfter }
                  : {}),
                ...(row.damagedDelta !== undefined ? { damagedDelta: row.damagedDelta } : {}),
                ...(row.missingDelta !== undefined ? { missingDelta: row.missingDelta } : {}),
                createdAt: row.createdAt
              });
            },
            insertTrip: async (trip) => {
              const [row] = await StockTripModel.create([{ ...trip, createdAt: new Date() }], {
                session
              });
              if (!row)
                throw new AppError(
                  500,
                  'STOCK_TRIP_WRITE_FAILED',
                  'Stock trip could not be recorded.'
                );
              return toTrip({
                _id: row._id,
                operation: row.operation,
                idempotencyKey: row.idempotencyKey,
                eventId: row.eventId,
                locationId: row.locationId,
                ...(row.returnLocationId ? { returnLocationId: row.returnLocationId } : {}),
                ...(row.damageApprovalStatus ? { damageApprovalStatus: row.damageApprovalStatus } : {}),
                ...(row.loadSource ? { loadSource: row.loadSource } : {}),
                ...(row.returnCreditTiming ? { returnCreditTiming: row.returnCreditTiming } : {}),
                actorClerkUserId: row.actorClerkUserId,
                ...(row.actorRole ? { actorRole: row.actorRole } : {}),
                lines: row.lines,
                ...(row.correctsTripId ? { correctsTripId: row.correctsTripId } : {}),
                ...(row.correctionReason ? { correctionReason: row.correctionReason } : {}),
                createdAt: row.createdAt
              });
            }
          };
          return work(transaction);
        };
        return existingSession ? await run() : await session.withTransaction(run);
      } catch (error) {
        if (existingSession || !isDuplicateKeyError(error)) throw error;
        lastDuplicateKeyError = error;
      } finally {
        if (!existingSession) await session.endSession();
      }
    }
    throw new IdempotencyRaceError(lastDuplicateKeyError);
  }

  async findMovement(idempotencyKey: string, operation: StockMovement['operation'] = 'ADJUSTMENT'): Promise<StockMovement | null> {
    const row = await StockMovementModel.findOne({ operation, idempotencyKey })
      .lean<MovementRow>()
      .exec();
    return row ? toMovement(row) : null;
  }

  async findTrip(operation: 'LOAD' | 'UNLOAD', idempotencyKey: string): Promise<StockTrip | null> {
    const row = await StockTripModel.findOne({ operation, idempotencyKey }).lean<TripRow>().exec();
    return row ? toTrip(row) : null;
  }

  async findTripById(id: string): Promise<StockTrip | null> {
    const row = await StockTripModel.findById(new Types.ObjectId(id)).lean<TripRow>().exec();
    return row ? toTrip(row) : null;
  }

  async findReconciliation(idempotencyKey: string): Promise<StockReconciliation | null> {
    const row = await StockReconciliationModel.findOne({ idempotencyKey })
      .lean<ReconciliationRow>()
      .exec();
    return row ? toReconciliation(row) : null;
  }

  async findReconciliationByEvent(eventId: string): Promise<StockReconciliation | null> {
    const row = await StockReconciliationModel.findOne({ eventId: new Types.ObjectId(eventId) })
      .lean<ReconciliationRow>()
      .exec();
    return row ? toReconciliation(row) : null;
  }

  async listOutstandingForEvent(eventId: string): Promise<OutstandingStockProgress[]> {
    const rows = await EventOutstandingModel.find({ eventId: new Types.ObjectId(eventId), $or: [{ quantity: { $gt: 0 } }, { awaitingCloseQuantity: { $gt: 0 } }] })
      .sort({ _id: 1 })
      .lean<OutstandingRow[]>()
      .exec();
    return rows.map(toOutstandingProgress);
  }

  async readDashboardReturnStatus(eventIds: string[]) {
    if (!eventIds.length) return { awaitingReturns: [], unloaded: [], reconciled: [] };
    const eventId = { $in: eventIds.map((id) => new Types.ObjectId(id)) };
    const [awaitingReturns, unloaded, reconciled] = await Promise.all([
      EventOutstandingModel.distinct('eventId', {
        eventId,
        $expr: { $gt: ['$quantity', { $add: [
          { $ifNull: ['$reportedDamagedQuantity', 0] },
          { $ifNull: ['$reportedMissingQuantity', 0] }
        ] }] }
      }).exec(),
      StockTripModel.distinct('eventId', { eventId, operation: 'UNLOAD' }).exec(),
      StockReconciliationModel.distinct('eventId', { eventId }).exec()
    ]);
    return {
      awaitingReturns: awaitingReturns.map(String),
      unloaded: unloaded.map(String),
      reconciled: reconciled.map(String)
    };
  }

  hasUnloadForEvent(eventId: string): Promise<boolean> {
    return hasUnloadForEvent(eventId);
  }

  async listReservationsForEvent(eventId: string, limit: number, after?: string): Promise<{ reservations: EventReservation[]; nextCursor: string | null }> {
    const rows = await EventReservationModel.find({
      eventId: new Types.ObjectId(eventId),
      $or: [{ quantity: { $gt: 0 } }, { loadedQuantity: { $gt: 0 } }],
      ...(after ? { _id: { $gt: new Types.ObjectId(after) } } : {})
    }).sort({ _id: 1 }).limit(limit + 1).lean<ReservationRow[]>().exec();
    const hasMore = rows.length > limit;
    const reservations = rows.slice(0, limit).map((row) => ({
      itemId: row.itemId.toHexString(), locationId: row.locationId.toHexString(), quantity: row.quantity, loadedQuantity: row.loadedQuantity ?? 0
    }));
    return { reservations, nextCursor: hasMore ? rows[limit - 1]?._id.toHexString() ?? null : null };
  }

  async listBalances(locationId: string | undefined, limit: number, after?: string, itemId?: string): Promise<StockBalancePage> {
    const filter = {
      ...(locationId ? { locationId: new Types.ObjectId(locationId) } : {}),
      ...(itemId ? { itemId: new Types.ObjectId(itemId) } : {}),
      ...(after ? { _id: { $gt: new Types.ObjectId(after) } } : {})
    };
    const rows = await StockBalanceModel.find(filter)
      .sort({ _id: 1 })
      .limit(limit + 1)
      .lean<BalanceRow[]>()
      .exec();
    const hasMore = rows.length > limit;
    const balances = rows.slice(0, limit).map(toBalance);
    return { balances, nextCursor: hasMore ? (rows[limit - 1]?._id.toHexString() ?? null) : null };
  }

  async listRecoverableMissing(itemId: string, locationId: string, limit: number, after?: string): Promise<RecoverableStockPage> {
    const item = new Types.ObjectId(itemId);
    const location = new Types.ObjectId(locationId);
    const rows = await StockReconciliationModel.find({
      lines: { $elemMatch: { itemId: item, locationId: location, missingQuantity: { $gt: 0 } } },
      ...(after ? { _id: { $lt: new Types.ObjectId(after) } } : {})
    }).sort({ _id: -1 }).limit(limit + 1).select('_id eventId lines').lean<ReconciliationRow[]>().exec();
    const page = rows.slice(0, limit);
    const restored = await countRestoredByEvent(page.map((row) => row.eventId), item, location);
    const sources = page.flatMap((row) => {
      const line = row.lines.find((entry) => entry.itemId.equals(item) && entry.locationId.equals(location));
      const eventId = row.eventId.toHexString();
      const quantity = (line?.missingQuantity ?? 0) - (restored.get(eventId) ?? 0);
      return quantity > 0 ? [{ eventId, quantity }] : [];
    });
    return { sources, nextCursor: rows.length > limit ? page.at(-1)?._id.toHexString() ?? null : null };
  }

  async listLoadedItemsForEvent(eventId: string, limit: number, after?: string) {
    const rows = await StockMovementModel.aggregate<{ _id: Types.ObjectId; quantity: number }>([
      { $match: { eventId: new Types.ObjectId(eventId), operation: 'LOAD', ...(after ? { itemId: { $gt: new Types.ObjectId(after) } } : {}) } },
      // Load correction movements subtract the original quantity and add its replacement.
      { $group: { _id: '$itemId', quantity: { $sum: { $ifNull: ['$outOnEventDelta', { $multiply: ['$quantityDelta', -1] }] } } } },
      { $match: { quantity: { $gt: 0 } } },
      { $sort: { _id: 1 } },
      { $limit: limit + 1 }
    ]).exec();
    const items = rows.slice(0, limit).map((row) => ({ itemId: row._id.toHexString(), quantity: row.quantity }));
    return { items, nextCursor: rows.length > limit ? items.at(-1)?.itemId ?? null : null };
  }

  async listMovements(
    locationId: string | undefined,
    itemId: string | undefined,
    limit: number,
    after?: string
  ): Promise<StockMovementPage> {
    const filter = {
      operation: { $in: ['ADJUSTMENT', 'RESERVE', 'RELEASE', 'LOAD', 'UNLOAD', 'RECONCILIATION', 'RETURN_RELEASE', 'RESTORE'] as const },
      ...(locationId ? { locationId: new Types.ObjectId(locationId) } : {}),
      ...(itemId ? { itemId: new Types.ObjectId(itemId) } : {}),
      ...(after ? { _id: { $gt: new Types.ObjectId(after) } } : {})
    };
    const rows = await StockMovementModel.find(filter)
      .sort({ _id: 1 })
      .limit(limit + 1)
      .lean<MovementRow[]>()
      .exec();
    const hasMore = rows.length > limit;
    const movements = rows.slice(0, limit).map(toMovement);
    return { movements, nextCursor: hasMore ? (movements.at(-1)?.id ?? null) : null };
  }

  async listTripsForEvent(eventId: string, limit: number, after?: string): Promise<StockTripPage> {
    const filter = {
      eventId: new Types.ObjectId(eventId),
      ...(after ? { _id: { $gt: new Types.ObjectId(after) } } : {})
    };
    const rows = await StockTripModel.find(filter).sort({ _id: 1 }).limit(limit + 1).lean<TripRow[]>().exec();
    const hasMore = rows.length > limit;
    const trips = rows.slice(0, limit).map(toTrip);
    return { trips, nextCursor: hasMore ? trips.at(-1)?.id ?? null : null };
  }

  async listLatestTripsForEvent(eventId: string, limit: number): Promise<StockTrip[]> {
    const rows = await StockTripModel.find({ eventId: new Types.ObjectId(eventId) })
      .sort({ _id: -1 }).limit(limit).lean<TripRow[]>().exec();
    return rows.map(toTrip);
  }

  async listMovementsForEvent(eventId: string, limit: number, after?: string, view?: 'activity'): Promise<StockMovementPage> {
    const filter = {
      eventId: new Types.ObjectId(eventId),
      ...(view === 'activity' ? { $nor: [{ operation: { $in: ['LOAD', 'UNLOAD', 'RECONCILIATION'] as const }, tripId: { $exists: true } }] } : {}),
      ...(after ? { _id: { $gt: new Types.ObjectId(after) } } : {})
    };
    const rows = await StockMovementModel.find(filter).sort({ _id: 1 }).limit(limit + 1).lean<MovementRow[]>().exec();
    const hasMore = rows.length > limit;
    const movements = rows.slice(0, limit).map(toMovement);
    return { movements, nextCursor: hasMore ? movements.at(-1)?.id ?? null : null };
  }

  async getRestorationsForEvent(eventId: string, limit: number, after?: StockHistoryPosition): Promise<EventRestorationReport> {
    const [report] = await StockMovementModel.aggregate<{
      totals: { _id: Types.ObjectId; quantity: number }[];
      history: MovementRow[];
    }>([
      { $match: { eventId: new Types.ObjectId(eventId), operation: 'RESTORE' } },
      { $facet: {
        totals: [{ $group: { _id: '$itemId', quantity: { $sum: '$quantityDelta' } } }],
        history: [
          { $match: beforeHistoryPosition(after) },
          { $sort: { createdAt: -1, _id: -1 } },
          { $limit: limit }
        ]
      } }
    ]).exec();
    return {
      restoredByItem: (report?.totals ?? []).map((row) => ({ itemId: row._id.toHexString(), quantity: row.quantity })),
      movements: (report?.history ?? []).map(toMovement)
    };
  }

  async listMissingReportsForEvent(eventId: string, limit: number, after?: StockHistoryPosition): Promise<MissingReportTrip[]> {
    const rows = await StockTripModel.aggregate<TripRow & { previous: Pick<TripRow, 'lines'>[] }>([
      { $match: { eventId: new Types.ObjectId(eventId), operation: 'UNLOAD', ...beforeHistoryPosition(after) } },
      { $match: { $or: [{ 'lines.missingQuantity': { $gt: 0 } }, { correctsTripId: { $exists: true } }] } },
      { $lookup: { from: StockTripModel.collection.name, localField: 'correctsTripId', foreignField: '_id', as: 'previous' } },
      { $match: { $or: [{ 'lines.missingQuantity': { $gt: 0 } }, { 'previous.lines.missingQuantity': { $gt: 0 } }] } },
      { $sort: { createdAt: -1, _id: -1 } },
      { $limit: limit }
    ]).exec();
    return rows.map((row) => ({
      ...toTrip(row),
      previousLines: (row.previous[0]?.lines ?? []).map((line) => ({
        itemId: line.itemId.toHexString(), quantity: line.quantity, missingQuantity: line.missingQuantity ?? 0
      }))
    }));
  }

  async getItemStockTotals(itemIds: string[], locationId: string): Promise<ItemStockTotals[]> {
    if (itemIds.length === 0) return [];
    const rows = await StockBalanceModel.aggregate<{
      _id: Types.ObjectId;
      available: Types.Decimal128;
      reserved: Types.Decimal128;
      outOnEvent: Types.Decimal128;
      damaged: Types.Decimal128;
      missing: Types.Decimal128;
    }>([
      { $match: { locationId: new Types.ObjectId(locationId), itemId: { $in: itemIds.map((id) => new Types.ObjectId(id)) } } },
      { $group: {
        _id: '$itemId',
        available: { $sum: { $toDecimal: '$available' } },
        reserved: { $sum: { $toDecimal: '$reserved' } },
        outOnEvent: { $sum: { $toDecimal: '$outOnEvent' } },
        damaged: { $sum: { $toDecimal: '$damaged' } },
        missing: { $sum: { $toDecimal: '$missing' } }
      } }
    ]).exec();
    const safeTotal = (value: Types.Decimal128 | undefined): number =>
      decimalToSafeInteger(value?.toString(), 'Item stock total exceeds the supported range.');
    return rows.map((row) => ({
      itemId: row._id.toHexString(),
      available: safeTotal(row.available),
      reserved: safeTotal(row.reserved),
      outOnEvent: safeTotal(row.outOnEvent),
      damaged: safeTotal(row.damaged),
      missing: safeTotal(row.missing)
    }));
  }

  async getBalanceSummary(): Promise<StockBalanceSummary> {
    const [summary] = await StockBalanceModel.aggregate<{
      balanceCount: number;
      available: Types.Decimal128;
      reserved: Types.Decimal128;
      outOnEvent: Types.Decimal128;
      damaged: Types.Decimal128;
      missing: Types.Decimal128;
    }>([
      { $group: {
        _id: null,
        balanceCount: { $sum: 1 },
        available: { $sum: { $toDecimal: '$available' } },
        reserved: { $sum: { $toDecimal: '$reserved' } },
        outOnEvent: { $sum: { $toDecimal: '$outOnEvent' } },
        damaged: { $sum: { $toDecimal: '$damaged' } },
        missing: { $sum: { $toDecimal: '$missing' } }
      } }
    ]).exec();
    const toSafeTotal = (value: Types.Decimal128 | undefined): number =>
      decimalToSafeInteger(value?.toString(), 'Stock balance report exceeds the supported range.');
    return {
      balanceCount: summary?.balanceCount ?? 0,
      available: toSafeTotal(summary?.available),
      reserved: toSafeTotal(summary?.reserved),
      outOnEvent: toSafeTotal(summary?.outOnEvent),
      damaged: toSafeTotal(summary?.damaged),
      missing: toSafeTotal(summary?.missing)
    };
  }
}
