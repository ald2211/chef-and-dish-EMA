import type { LocationPage } from '../domain/location.js';
import type { LocationRepository } from './location-repository.js';

export function listLocations(limit: number, after: string | undefined, locations: LocationRepository): Promise<LocationPage> {
  return locations.list(limit, after);
}
