export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  unit: string;
}

export interface NewInventoryItem {
  sku: string;
  name: string;
  unit: string;
}

export interface ItemPage {
  items: InventoryItem[];
  nextCursor: string | null;
}
