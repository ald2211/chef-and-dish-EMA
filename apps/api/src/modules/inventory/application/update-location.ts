import type { NewStockLocation, StockLocation } from '../domain/location.js';
import type { LocationRepository } from './location-repository.js';

export function updateLocation(id: string, location: NewStockLocation, locations: LocationRepository): Promise<StockLocation | null> {
  return locations.update(id, location);
}
