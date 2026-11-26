import type { UserRepository } from '../../identity/application/user-repository.js';
import type { StockTrip } from '../domain/stock.js';

export async function nameStockTripActors(trips: StockTrip[], users: Pick<UserRepository, 'findDisplayNames'>) {
  if (trips.length === 0) return [];

  const actorIds = [...new Set(trips.map((trip) => trip.actorClerkUserId))];
  const profiles = await users.findDisplayNames(actorIds);
  const names = new Map(profiles.map((profile) => [profile.clerkUserId, profile.displayName]));
  return trips.map((trip) => ({
    ...trip,
    actorDisplayName: names.get(trip.actorClerkUserId) ?? null
  }));
}
