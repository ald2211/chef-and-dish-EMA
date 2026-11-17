import type { LocationPage, NewStockLocation, StockLocation } from '../domain/location.js';

export interface LocationRepository {
  create(location: NewStockLocation): Promise<StockLocation>;
  list(limit: number, after?: string): Promise<LocationPage>;
}
