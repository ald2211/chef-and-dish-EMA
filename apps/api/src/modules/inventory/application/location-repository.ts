import type { LocationPage, NewStockLocation, StockLocation } from '../domain/location.js';

export interface LocationRepository {
  create(location: NewStockLocation): Promise<StockLocation>;
  update(id: string, location: NewStockLocation): Promise<StockLocation | null>;
  list(limit: number, after?: string): Promise<LocationPage>;
}
