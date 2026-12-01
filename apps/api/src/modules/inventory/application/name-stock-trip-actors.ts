import type { UserRepository } from '../../identity/application/user-repository.js';
import type { StockTrip } from '../domain/stock.js';

export async function findStockActorNames(
  records: ReadonlyArray<{ actorClerkUserId: string }>,
  users: Pick<UserRepository, 'findDisplayNames'>
) {
  const actorIds = [...new Set(records.map((record) => record.actorClerkUserId))];
  const profiles = actorIds.length ? await users.findDisplayNames(actorIds) : [];
  return new Map(profiles.map((profile) => [profile.clerkUserId, profile.displayName]));
}

export async function nameStockTripActors(trips: StockTrip[], users: Pick<UserRepository, 'findDisplayNames'>) {
  const names = await findStockActorNames(trips, users);
  return trips.map((trip) => ({
    ...trip,
    actorDisplayName: names.get(trip.actorClerkUserId) ?? null
  }));
}
