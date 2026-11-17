import { Types } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import type { ItemRepository } from '../application/item-repository.js';
import type { InventoryItem, ItemPage, NewInventoryItem } from '../domain/item.js';
import { ItemModel } from './item-model.js';

interface ItemRow {
  _id: Types.ObjectId;
  sku: string;
  name: string;
  unit: string;
}

function toItem(row: ItemRow): InventoryItem {
  return { id: row._id.toHexString(), sku: row.sku, name: row.name, unit: row.unit };
}

function isDuplicateKeyError(error: unknown): error is { code: number } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

export class MongooseItemRepository implements ItemRepository {
  async create(item: NewInventoryItem): Promise<InventoryItem> {
    try {
      const row = await ItemModel.create(item);
      return toItem({ _id: row._id, sku: row.sku, name: row.name, unit: row.unit });
    } catch (error) {
      if (isDuplicateKeyError(error)) throw new AppError(409, 'SKU_ALREADY_EXISTS', 'An inventory item with this SKU already exists.');
      throw error;
    }
  }

  async list(limit: number, after?: string): Promise<ItemPage> {
    const filter = after ? { _id: { $gt: new Types.ObjectId(after) } } : {};
    const rows = await ItemModel.find(filter).sort({ _id: 1 }).limit(limit + 1).lean<ItemRow[]>().exec();
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map(toItem);
    return { items, nextCursor: hasMore ? items.at(-1)?.id ?? null : null };
  }
}
