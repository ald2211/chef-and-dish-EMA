import type { InventoryItem, ItemPage, NewInventoryItem } from '../domain/item.js';

export interface ItemRepository {
  create(item: NewInventoryItem): Promise<InventoryItem>;
  list(limit: number, after?: string): Promise<ItemPage>;
  listByIds(ids: string[]): Promise<InventoryItem[]>;
}
