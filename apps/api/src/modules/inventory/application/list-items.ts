import type { ItemPage } from '../domain/item.js';
import type { ItemRepository } from './item-repository.js';

export function listItems(limit: number, after: string | undefined, items: ItemRepository): Promise<ItemPage> {
  return items.list(limit, after);
}
