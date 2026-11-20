import { Types } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import type { LocationRepository } from '../application/location-repository.js';
import type { LocationPage, NewStockLocation, StockLocation } from '../domain/location.js';
import { LocationModel } from './location-model.js';

interface LocationRow {
  _id: Types.ObjectId;
  code: string;
  name: string;
}

function toLocation(row: LocationRow): StockLocation {
  return { id: row._id.toHexString(), code: row.code, name: row.name };
}

function isDuplicateKeyError(error: unknown): error is { code: number } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

export class MongooseLocationRepository implements LocationRepository {
  async create(location: NewStockLocation): Promise<StockLocation> {
    try {
      const row = await LocationModel.create(location);
      return toLocation({ _id: row._id, code: row.code, name: row.name });
    } catch (error) {
      if (isDuplicateKeyError(error)) throw new AppError(409, 'LOCATION_CODE_ALREADY_EXISTS', 'A stock location with this code already exists.');
      throw error;
    }
  }

  async update(id: string, location: { code: string; name: string }): Promise<StockLocation | null> {
    try {
      const row = await LocationModel.findByIdAndUpdate(
        new Types.ObjectId(id),
        { $set: { code: location.code, name: location.name } },
        { new: true, runValidators: true }
      ).lean<LocationRow>().exec();
      return row ? toLocation(row) : null;
    } catch (error) {
      if (isDuplicateKeyError(error)) throw new AppError(409, 'LOCATION_CODE_ALREADY_EXISTS', 'A stock location with this code already exists.');
      throw error;
    }
  }

  async list(limit: number, after?: string): Promise<LocationPage> {
    const filter = after ? { _id: { $gt: new Types.ObjectId(after) } } : {};
    const rows = await LocationModel.find(filter).sort({ _id: 1 }).limit(limit + 1).lean<LocationRow[]>().exec();
    const hasMore = rows.length > limit;
    const locations = rows.slice(0, limit).map(toLocation);
    return { locations, nextCursor: hasMore ? locations.at(-1)?.id ?? null : null };
  }
}
