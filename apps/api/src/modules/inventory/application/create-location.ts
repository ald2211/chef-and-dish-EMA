import type { NewStockLocation, StockLocation } from '../domain/location.js';
import type { LocationRepository } from './location-repository.js';

export function createLocation(location: NewStockLocation, locations: LocationRepository): Promise<StockLocation> {
  return locations.create(location);
}
