import type {
  StockBalance,
  StockBalancePage,
  StockMovement,
  StockMovementPage,
  StockTripPage,
  StockBalanceSummary,
  StockTrip,
  OutstandingStock,
  ReconciliationLine,
  StockReconciliation
} from '../domain/stock.js';

export interface StockTransaction {
  findMovement(idempotencyKey: string): Promise<StockMovement | null>;
  findTrip(operation: 'LOAD' | 'UNLOAD', idempotencyKey: string): Promise<StockTrip | null>;
  itemExists(itemId: string): Promise<boolean>;
  locationExists(locationId: string): Promise<boolean>;
  beginEventLoad(eventId: string): Promise<boolean>;
  adjustAvailable(itemId: string, locationId: string, quantityDelta: number): Promise<StockBalance>;
  loadForEvent(
    eventId: string,
    itemId: string,
    locationId: string,
    quantity: number
  ): Promise<{ balance: StockBalance; outstandingBefore: number; outstandingAfter: number }>;
  unloadFromEvent(
    eventId: string,
    itemId: string,
    locationId: string,
    quantity: number
  ): Promise<{ balance: StockBalance; outstandingBefore: number; outstandingAfter: number }>;
  beginEventReconciliation(eventId: string): Promise<boolean>;
  listOutstanding(eventId: string): Promise<OutstandingStock[]>;
  finalizeOutstanding(eventId: string, line: ReconciliationLine): Promise<StockBalance>;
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
  findMovement(idempotencyKey: string): Promise<StockMovement | null>;
  findTrip(operation: 'LOAD' | 'UNLOAD', idempotencyKey: string): Promise<StockTrip | null>;
  findReconciliation(idempotencyKey: string): Promise<StockReconciliation | null>;
  findReconciliationByEvent(eventId: string): Promise<StockReconciliation | null>;
  listOutstandingForEvent(eventId: string): Promise<OutstandingStock[]>;
  listBalances(locationId: string, limit: number, after?: string): Promise<StockBalancePage>;
  listMovements(
    locationId: string,
    itemId: string | undefined,
    limit: number,
    after?: string
  ): Promise<StockMovementPage>;
  listTripsForEvent(eventId: string, limit: number, after?: string): Promise<StockTripPage>;
  listMovementsForEvent(eventId: string, limit: number, after?: string): Promise<StockMovementPage>;
  getBalanceSummary(): Promise<StockBalanceSummary>;
}

export class IdempotencyRaceError extends Error {
  constructor(readonly databaseError: unknown) {
    super('Concurrent request used the same idempotency key.', { cause: databaseError });
    this.name = 'IdempotencyRaceError';
  }
}
