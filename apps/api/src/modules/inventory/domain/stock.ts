export const MAX_TRACKED_UNITS_PER_ITEM_LOCATION = 10_000;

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
  operation: 'ADJUSTMENT' | 'RESERVE' | 'RELEASE' | 'LOAD' | 'UNLOAD' | 'RECONCILIATION' | 'RETURN_RELEASE' | 'RESTORE';
  availableBefore: number;
  availableAfter: number;
  reservedDelta?: number;
  outOnEventDelta?: number;
  createdAt: string;
  eventId?: string;
  eventName?: string;
  tripId?: string;
  outstandingBefore?: number;
  outstandingAfter?: number;
  damagedDelta?: number;
  missingDelta?: number;
}

export interface StockTripLine {
  itemId: string;
  quantity: number;
  damagedQuantity?: number;
  missingQuantity?: number;
}

export interface StockTrip {
  id: string;
  operation: 'LOAD' | 'UNLOAD';
  idempotencyKey: string;
  eventId: string;
  locationId: string;
  returnLocationId?: string;
  actorClerkUserId: string;
  actorRole?: 'ADMIN' | 'DRIVER';
  lines: StockTripLine[];
  damageApprovalStatus?: 'PENDING' | 'APPROVED';
  loadSource?: 'RESERVED';
  returnCreditTiming?: 'EVENT_CLOSE';
  correctsTripId?: string;
  correctionReason?: string;
  createdAt: string;
}

export type StockLoadTrip = StockTrip & { operation: 'LOAD' };
export type StockUnloadTrip = StockTrip & { operation: 'UNLOAD' };

export interface StockTripRequest {
  operation: 'LOAD' | 'UNLOAD';
  idempotencyKey: string;
  eventId: string;
  locationId: string;
  actorClerkUserId: string;
  lines: StockTripLine[];
}

export type StockLoadRequest = Omit<StockTripRequest, 'operation'>;
export type StockUnloadRequest = StockLoadRequest & {
  returnLocationId?: string;
  returnCreditTiming?: 'EVENT_CLOSE';
  actorRole?: NonNullable<StockTrip['actorRole']>;
};

export interface OutstandingStock {
  itemId: string;
  locationId: string;
  quantity: number;
}

export interface OutstandingStockProgress extends OutstandingStock {
  remainingToReturnQuantity: number;
  reportedMissingQuantity: number;
  reportedDamagedQuantity: number;
  awaitingCloseQuantity: number;
}

export type EventReservation = OutstandingStock & { loadedQuantity?: number };

export interface ReconciliationLine extends OutstandingStock {
  damagedQuantity: number;
  missingQuantity: number;
}

export interface ReconciliationAllocation {
  itemId: string;
  locationId: string;
  damagedQuantity: number;
  missingQuantity: number;
}

export interface StockReconciliation {
  id: string;
  eventId: string;
  idempotencyKey: string;
  actorClerkUserId: string;
  lines: ReconciliationLine[];
  createdAt: string;
}

export interface ReconciliationRequest {
  eventId: string;
  idempotencyKey: string;
  actorClerkUserId: string;
  lines: ReconciliationAllocation[];
}

export interface StockBalancePage {
  balances: StockBalance[];
  nextCursor: string | null;
}

export interface RecoverableStockPage {
  sources: { eventId: string; quantity: number }[];
  nextCursor: string | null;
}

export interface StockMovementPage {
  movements: StockMovement[];
  nextCursor: string | null;
}

export interface EventRestorationReport {
  movements: StockMovement[];
  restoredByItem: { itemId: string; quantity: number }[];
}

export interface StockHistoryPosition {
  createdAt: string;
  id: string;
}

export interface MissingReportTrip extends StockTrip {
  previousLines: StockTripLine[];
}

export interface StockTripPage {
  trips: StockTrip[];
  nextCursor: string | null;
}

export interface StockBalanceSummary {
  balanceCount: number;
  available: number;
  reserved: number;
  outOnEvent: number;
  damaged: number;
  missing: number;
}

export interface ItemStockTotals {
  itemId: string;
  available: number;
  reserved: number;
  outOnEvent: number;
  damaged: number;
  missing: number;
}
