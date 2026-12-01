import type {
  StockBalance,
  StockBalancePage,
  StockMovement,
  StockMovementPage,
  StockTripPage,
  StockBalanceSummary,
  EventReservation,
  EventRestorationReport,
  MissingReportTrip,
  StockHistoryPosition,
  StockTrip,
  OutstandingStock,
  OutstandingStockProgress,
  ReconciliationLine,
  RecoverableStockPage,
  StockReconciliation,
  ItemStockTotals
} from '../domain/stock.js';

export interface StockTransaction {
  findMovement(idempotencyKey: string, operation?: StockMovement['operation']): Promise<StockMovement | null>;
  findTrip(operation: 'LOAD' | 'UNLOAD', idempotencyKey: string): Promise<StockTrip | null>;
  findTripById(id: string): Promise<StockTrip | null>;
  itemExists(itemId: string): Promise<boolean>;
  locationExists(locationId: string): Promise<boolean>;
  beginEventLoad(eventId: string): Promise<boolean>;
  adjustAvailable(itemId: string, locationId: string, quantityDelta: number): Promise<StockBalance>;
  changeEventReservation(eventId: string, itemId: string, locationId: string, quantity: number, action: 'RESERVE' | 'RELEASE'): Promise<StockBalance>;
  loadForEvent(
    eventId: string,
    itemId: string,
    locationId: string,
    quantity: number,
    fromReservation: boolean
  ): Promise<{ balance: StockBalance; outstandingBefore: number; outstandingAfter: number; availableUsed: number }>;
  unloadFromEvent(
    eventId: string,
    itemId: string,
    locationId: string,
    quantity: number,
    damagedQuantity: number,
    missingQuantity: number,
    returnLocationId?: string,
    creditOnClose?: boolean
  ): Promise<{ balance: StockBalance; outstandingBefore: number; outstandingAfter: number }>;
  reverseLoadForEvent(eventId: string, itemId: string, locationId: string, quantity: number, fromReservation: boolean): Promise<{ balance: StockBalance; outstandingBefore: number; outstandingAfter: number }>;
  reverseUnloadForEvent(eventId: string, itemId: string, locationId: string, quantity: number, damagedQuantity: number, missingQuantity: number, damagePending: boolean, returnLocationId?: string, creditOnClose?: boolean): Promise<{ balance: StockBalance; outstandingBefore: number; outstandingAfter: number }>;
  findLatestTripForEvent(eventId: string): Promise<StockTrip | null>;
  beginEventReconciliation(eventId: string): Promise<boolean>;
  listOutstanding(eventId: string): Promise<OutstandingStockProgress[]>;
  hasUnloadForEvent(eventId: string): Promise<boolean>;
  listEventReservations(eventId: string): Promise<EventReservation[]>;
  finalizeOutstanding(eventId: string, line: ReconciliationLine): Promise<StockBalance>;
  listReturnsAwaitingClose(eventId: string): Promise<OutstandingStock[]>;
  releaseReturnAtClose(eventId: string, line: OutstandingStock): Promise<StockBalance>;
  countRestoredMissing(eventId: string, itemId: string, locationId: string): Promise<number>;
  restoreMissing(itemId: string, locationId: string, quantity: number): Promise<StockBalance>;
  findReconciliation(idempotencyKey: string): Promise<StockReconciliation | null>;
  findReconciliationByEvent(eventId: string): Promise<StockReconciliation | null>;
  insertReconciliation(reconciliation: Omit<StockReconciliation, 'id' | 'createdAt'>): Promise<StockReconciliation>;
  insertMovement(
    movement: Omit<StockMovement, 'id' | 'createdAt' | 'operation'> & {
      operation?: StockMovement['operation'];
    }
  ): Promise<StockMovement>;
  insertTrip(trip: Omit<StockTrip, 'id' | 'createdAt'>): Promise<StockTrip>;
}

export interface StockUnitOfWork {
  execute<T>(work: (transaction: StockTransaction) => Promise<T>): Promise<T>;
  findMovement(idempotencyKey: string, operation?: StockMovement['operation']): Promise<StockMovement | null>;
  findTrip(operation: 'LOAD' | 'UNLOAD', idempotencyKey: string): Promise<StockTrip | null>;
  findTripById(id: string): Promise<StockTrip | null>;
  findReconciliation(idempotencyKey: string): Promise<StockReconciliation | null>;
  findReconciliationByEvent(eventId: string): Promise<StockReconciliation | null>;
  listOutstandingForEvent(eventId: string): Promise<OutstandingStockProgress[]>;
  hasUnloadForEvent(eventId: string): Promise<boolean>;
  listRecoverableMissing(itemId: string, locationId: string, limit: number, after?: string): Promise<RecoverableStockPage>;
  listLoadedItemsForEvent(eventId: string, limit: number, after?: string): Promise<{ items: { itemId: string; quantity: number }[]; nextCursor: string | null }>;
  listReservationsForEvent(eventId: string, limit: number, after?: string): Promise<{ reservations: EventReservation[]; nextCursor: string | null }>;
  listBalances(locationId: string | undefined, limit: number, after?: string, itemId?: string): Promise<StockBalancePage>;
  listMovements(
    locationId: string | undefined,
    itemId: string | undefined,
    limit: number,
    after?: string
  ): Promise<StockMovementPage>;
  getItemStockTotals(itemIds: string[], locationId: string): Promise<ItemStockTotals[]>;
  listTripsForEvent(eventId: string, limit: number, after?: string): Promise<StockTripPage>;
  listLatestTripsForEvent(eventId: string, limit: number): Promise<StockTrip[]>;
  listMovementsForEvent(eventId: string, limit: number, after?: string, view?: 'activity'): Promise<StockMovementPage>;
  getRestorationsForEvent(eventId: string, limit: number, after?: StockHistoryPosition): Promise<EventRestorationReport>;
  listMissingReportsForEvent(eventId: string, limit: number, after?: StockHistoryPosition): Promise<MissingReportTrip[]>;
  getBalanceSummary(): Promise<StockBalanceSummary>;
}

export class IdempotencyRaceError extends Error {
  constructor(readonly databaseError: unknown) {
    super('Concurrent request used the same idempotency key.', { cause: databaseError });
    this.name = 'IdempotencyRaceError';
  }
}
