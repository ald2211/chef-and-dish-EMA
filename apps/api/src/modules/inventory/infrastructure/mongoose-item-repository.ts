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
    for (let attempt = 0; attempt < 3; attempt++) {
      const id = new Types.ObjectId();
      const sku = `ITEM-${id.toHexString().toUpperCase()}`;
      try {
        return toItem(await ItemModel.create({ _id: id, sku, name: item.name, unit: item.unit }));
      } catch (error) {
        // A SKU entered before automatic generation may already use this code.
        if (!isDuplicateKeyError(error)) throw error;
      }
    }
    throw new AppError(503, 'ITEM_CODE_UNAVAILABLE', 'An item code could not be assigned. Please try again.');
  }

  async list(limit: number, after?: string): Promise<ItemPage> {
    const filter = after ? { _id: { $gt: new Types.ObjectId(after) } } : {};
    const rows = await ItemModel.find(filter).sort({ _id: 1 }).limit(limit + 1).lean<ItemRow[]>().exec();
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map(toItem);
    return { items, nextCursor: hasMore ? items.at(-1)?.id ?? null : null };
  }

  async listByIds(ids: string[]): Promise<InventoryItem[]> {
    if (!ids.length) return [];
    const rows = await ItemModel.find({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) } }).lean<ItemRow[]>().exec();
    return rows.map(toItem);
  }
}
