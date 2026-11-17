import type {
  StockBalance,
  StockBalancePage,
  StockMovement,
  StockMovementPage,
  StockLoadTrip
} from '../domain/stock.js';

export interface StockTransaction {
  findMovement(idempotencyKey: string): Promise<StockMovement | null>;
  findLoadTrip(idempotencyKey: string): Promise<StockLoadTrip | null>;
  itemExists(itemId: string): Promise<boolean>;
  locationExists(locationId: string): Promise<boolean>;
  adjustAvailable(itemId: string, locationId: string, quantityDelta: number): Promise<StockBalance>;
  loadForEvent(
    eventId: string,
    itemId: string,
    locationId: string,
    quantity: number
  ): Promise<{ balance: StockBalance; outstandingBefore: number; outstandingAfter: number }>;
  insertMovement(
    movement: Omit<StockMovement, 'id' | 'createdAt' | 'operation'>
  ): Promise<StockMovement>;
  insertLoadTrip(
    trip: Omit<StockLoadTrip, 'id' | 'createdAt' | 'operation'>
  ): Promise<StockLoadTrip>;
}

export interface StockUnitOfWork {
  execute<T>(work: (transaction: StockTransaction) => Promise<T>): Promise<T>;
  findMovement(idempotencyKey: string): Promise<StockMovement | null>;
  findLoadTrip(idempotencyKey: string): Promise<StockLoadTrip | null>;
  listBalances(locationId: string, limit: number, after?: string): Promise<StockBalancePage>;
  listMovements(
    locationId: string,
    itemId: string | undefined,
    limit: number,
    after?: string
  ): Promise<StockMovementPage>;
}

export class IdempotencyRaceError extends Error {
  constructor(readonly databaseError: unknown) {
    super('Concurrent request used the same idempotency key.', { cause: databaseError });
    this.name = 'IdempotencyRaceError';
  }
}
