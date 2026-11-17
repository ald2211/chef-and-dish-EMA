export interface StockBalance {
  itemId: string;
  locationId: string;
  available: number;
  reserved: number;
  outOnEvent: number;
  damaged: number;
  missing: number;
}

export interface StockAdjustment {
  idempotencyKey: string;
  itemId: string;
  locationId: string;
  quantityDelta: number;
  reason: string;
  actorClerkUserId: string;
}

export interface StockMovement extends StockAdjustment {
  id: string;
  operation: 'ADJUSTMENT';
  availableBefore: number;
  availableAfter: number;
  createdAt: string;
}

export interface StockBalancePage {
  balances: StockBalance[];
  nextCursor: string | null;
}

export interface StockMovementPage {
  movements: StockMovement[];
  nextCursor: string | null;
}
