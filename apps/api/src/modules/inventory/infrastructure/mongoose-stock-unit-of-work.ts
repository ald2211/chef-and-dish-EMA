import mongoose, { Types } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import type {
  StockBalance,
  StockBalancePage,
  StockMovement,
  StockMovementPage,
  StockTrip
} from '../domain/stock.js';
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
  StockTripModel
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
  operation: 'ADJUSTMENT' | 'LOAD' | 'UNLOAD';
  idempotencyKey: string;
  itemId: Types.ObjectId;
  locationId: Types.ObjectId;
  quantityDelta: number;
  reason: string;
  actorClerkUserId: string;
  availableBefore: number;
  availableAfter: number;
  eventId?: Types.ObjectId;
  tripId?: Types.ObjectId;
  outstandingBefore?: number;
  outstandingAfter?: number;
  createdAt: Date;
}

interface TripRow {
  _id: Types.ObjectId;
  operation: 'LOAD' | 'UNLOAD';
  idempotencyKey: string;
  eventId: Types.ObjectId;
  locationId: Types.ObjectId;
  actorClerkUserId: string;
  lines: Array<{ itemId: Types.ObjectId; quantity: number }>;
  createdAt: Date;
}

interface OutstandingRow {
  quantity: number;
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
    ...(row.eventId ? { eventId: row.eventId.toHexString() } : {}),
    ...(row.tripId ? { tripId: row.tripId.toHexString() } : {}),
    ...(row.outstandingBefore !== undefined ? { outstandingBefore: row.outstandingBefore } : {}),
    ...(row.outstandingAfter !== undefined ? { outstandingAfter: row.outstandingAfter } : {}),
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
    actorClerkUserId: row.actorClerkUserId,
    lines: row.lines.map((line) => ({
      itemId: line.itemId.toHexString(),
      quantity: line.quantity
    })),
    createdAt: row.createdAt.toISOString()
  };
}

function isDuplicateKeyError(error: unknown): error is { code: number } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

export class MongooseStockUnitOfWork implements StockUnitOfWork {
  async execute<T>(work: (transaction: StockTransaction) => Promise<T>): Promise<T> {
    let lastDuplicateKeyError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const session = await mongoose.startSession();
      try {
        return await session.withTransaction(async () => {
          const transaction: StockTransaction = {
            findMovement: async (idempotencyKey) => {
              const row = await StockMovementModel.findOne({
                operation: 'ADJUSTMENT',
                idempotencyKey
              })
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
            itemExists: async (itemId) =>
              Boolean(await ItemModel.exists({ _id: new Types.ObjectId(itemId) }).session(session)),
            locationExists: async (locationId) =>
              Boolean(
                await LocationModel.exists({ _id: new Types.ObjectId(locationId) }).session(session)
              ),
            adjustAvailable: async (itemId, locationId, quantityDelta) => {
              const itemObjectId = new Types.ObjectId(itemId);
              const locationObjectId = new Types.ObjectId(locationId);
              const filter =
                quantityDelta < 0
                  ? {
                      itemId: itemObjectId,
                      locationId: locationObjectId,
                      available: { $gte: -quantityDelta }
                    }
                  : { itemId: itemObjectId, locationId: locationObjectId };
              const row = await StockBalanceModel.findOneAndUpdate(
                filter,
                {
                  $inc: { available: quantityDelta },
                  $setOnInsert: {
                    itemId: itemObjectId,
                    locationId: locationObjectId,
                    reserved: 0,
                    outOnEvent: 0,
                    damaged: 0,
                    missing: 0
                  }
                },
                { upsert: quantityDelta > 0, new: true, runValidators: true, session }
              )
                .lean<BalanceRow>()
                .exec();
              if (!row) {
                throw new AppError(
                  422,
                  'INSUFFICIENT_AVAILABLE_STOCK',
                  'The adjustment would make available stock negative.'
                );
              }
              return toBalance(row);
            },
            loadForEvent: async (eventId, itemId, locationId, quantity) => {
              const eventObjectId = new Types.ObjectId(eventId);
              const itemObjectId = new Types.ObjectId(itemId);
              const locationObjectId = new Types.ObjectId(locationId);
              const balanceRow = await StockBalanceModel.findOneAndUpdate(
                {
                  itemId: itemObjectId,
                  locationId: locationObjectId,
                  available: { $gte: quantity }
                },
                { $inc: { available: -quantity, outOnEvent: quantity } },
                { new: true, runValidators: true, session }
              )
                .lean<BalanceRow>()
                .exec();
              if (!balanceRow) {
                throw new AppError(
                  422,
                  'INSUFFICIENT_AVAILABLE_STOCK',
                  'The load exceeds available stock.'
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
                outstandingAfter: outstandingRow.quantity
              };
            },
            unloadFromEvent: async (eventId, itemId, locationId, quantity) => {
              const eventObjectId = new Types.ObjectId(eventId);
              const itemObjectId = new Types.ObjectId(itemId);
              const locationObjectId = new Types.ObjectId(locationId);
              const outstandingRow = await EventOutstandingModel.findOneAndUpdate(
                {
                  eventId: eventObjectId,
                  itemId: itemObjectId,
                  locationId: locationObjectId,
                  quantity: { $gte: quantity }
                },
                { $inc: { quantity: -quantity } },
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
                  outOnEvent: { $gte: quantity }
                },
                { $inc: { available: quantity, outOnEvent: -quantity } },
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
            insertMovement: async (movement) => {
              const rows = await StockMovementModel.create(
                [{ ...movement, createdAt: new Date() }],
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
                ...(row.eventId ? { eventId: row.eventId } : {}),
                ...(row.tripId ? { tripId: row.tripId } : {}),
                ...(row.outstandingBefore !== undefined
                  ? { outstandingBefore: row.outstandingBefore }
                  : {}),
                ...(row.outstandingAfter !== undefined
                  ? { outstandingAfter: row.outstandingAfter }
                  : {}),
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
                actorClerkUserId: row.actorClerkUserId,
                lines: row.lines,
                createdAt: row.createdAt
              });
            }
          };
          return work(transaction);
        });
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        lastDuplicateKeyError = error;
      } finally {
        await session.endSession();
      }
    }
    throw new IdempotencyRaceError(lastDuplicateKeyError);
  }

  async findMovement(idempotencyKey: string): Promise<StockMovement | null> {
    const row = await StockMovementModel.findOne({ operation: 'ADJUSTMENT', idempotencyKey })
      .lean<MovementRow>()
      .exec();
    return row ? toMovement(row) : null;
  }

  async findTrip(operation: 'LOAD' | 'UNLOAD', idempotencyKey: string): Promise<StockTrip | null> {
    const row = await StockTripModel.findOne({ operation, idempotencyKey }).lean<TripRow>().exec();
    return row ? toTrip(row) : null;
  }

  async listBalances(locationId: string, limit: number, after?: string): Promise<StockBalancePage> {
    const filter = after
      ? { locationId: new Types.ObjectId(locationId), _id: { $gt: new Types.ObjectId(after) } }
      : { locationId: new Types.ObjectId(locationId) };
    const rows = await StockBalanceModel.find(filter)
      .sort({ _id: 1 })
      .limit(limit + 1)
      .lean<BalanceRow[]>()
      .exec();
    const hasMore = rows.length > limit;
    const balances = rows.slice(0, limit).map(toBalance);
    return { balances, nextCursor: hasMore ? (rows[limit - 1]?._id.toHexString() ?? null) : null };
  }

  async listMovements(
    locationId: string,
    itemId: string | undefined,
    limit: number,
    after?: string
  ): Promise<StockMovementPage> {
    const filter = {
      operation: { $in: ['ADJUSTMENT', 'LOAD', 'UNLOAD'] as const },
      locationId: new Types.ObjectId(locationId),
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
}
