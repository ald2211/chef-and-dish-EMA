import type { InventoryItem, NewInventoryItem } from '../domain/item.js';
import type { ItemRepository } from './item-repository.js';

export function createItem(item: NewInventoryItem, items: ItemRepository): Promise<InventoryItem> {
  return items.create(item);
}
