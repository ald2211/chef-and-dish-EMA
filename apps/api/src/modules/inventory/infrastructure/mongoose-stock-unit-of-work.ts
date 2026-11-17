import mongoose, { Types } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import type {
  StockBalance,
  StockBalancePage,
  StockMovement,
  StockMovementPage
} from '../domain/stock.js';
import {
  IdempotencyRaceError,
  type StockTransaction,
  type StockUnitOfWork
} from '../application/stock-unit-of-work.js';
import { ItemModel } from './item-model.js';
import { LocationModel } from './location-model.js';
import { StockBalanceModel, StockMovementModel } from './stock-models.js';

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
            insertMovement: async (movement) => {
              const rows = await StockMovementModel.create(
                [{ ...movement, operation: 'ADJUSTMENT', createdAt: new Date() }],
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
      operation: 'ADJUSTMENT' as const,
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
