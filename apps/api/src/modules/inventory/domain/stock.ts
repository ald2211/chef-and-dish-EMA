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
  operation: 'ADJUSTMENT' | 'LOAD';
  availableBefore: number;
  availableAfter: number;
  createdAt: string;
  eventId?: string;
  tripId?: string;
  outstandingBefore?: number;
  outstandingAfter?: number;
}

export interface StockTripLine {
  itemId: string;
  quantity: number;
}

export interface StockLoadTrip {
  id: string;
  operation: 'LOAD';
  idempotencyKey: string;
  eventId: string;
  locationId: string;
  actorClerkUserId: string;
  lines: StockTripLine[];
  createdAt: string;
}

export interface StockLoadRequest {
  idempotencyKey: string;
  eventId: string;
  locationId: string;
  actorClerkUserId: string;
  lines: StockTripLine[];
}

export interface StockBalancePage {
  balances: StockBalance[];
  nextCursor: string | null;
}

export interface StockMovementPage {
  movements: StockMovement[];
  nextCursor: string | null;
}
