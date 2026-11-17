import type {
  StockBalance,
  StockBalancePage,
  StockMovement,
  StockMovementPage
} from '../domain/stock.js';

export interface StockTransaction {
  findMovement(idempotencyKey: string): Promise<StockMovement | null>;
  itemExists(itemId: string): Promise<boolean>;
  locationExists(locationId: string): Promise<boolean>;
  adjustAvailable(itemId: string, locationId: string, quantityDelta: number): Promise<StockBalance>;
  insertMovement(
    movement: Omit<StockMovement, 'id' | 'createdAt' | 'operation'>
  ): Promise<StockMovement>;
}

export interface StockUnitOfWork {
  execute<T>(work: (transaction: StockTransaction) => Promise<T>): Promise<T>;
  findMovement(idempotencyKey: string): Promise<StockMovement | null>;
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
