import { describe, expect, it, vi } from 'vitest';
import type { StockTrip } from '../domain/stock.js';
import { nameStockTripActors } from './name-stock-trip-actors.js';

const load: StockTrip = {
  id: 'trip-load',
  operation: 'LOAD',
  idempotencyKey: 'load-123',
  eventId: 'event-1',
  locationId: 'warehouse-1',
  actorClerkUserId: 'driver-1',
  lines: [{ itemId: 'item-1', quantity: 5 }],
  createdAt: '2026-11-26T00:00:00Z'
};

describe('nameStockTripActors', () => {
  it('attributes trips from different drivers in one lookup and keeps historical trips with missing names', async () => {
    const tripFromSecondDriver = { ...load, id: 'trip-unload', operation: 'UNLOAD' as const, actorClerkUserId: 'driver-2' };
    const unnamedTrip = { ...load, id: 'trip-old', actorClerkUserId: 'old-driver' };
    const anotherLoad = { ...load, id: 'trip-load-2' };
    const findDisplayNames = vi.fn(async () => [
      { clerkUserId: 'driver-2', displayName: 'Meera Rao' },
      { clerkUserId: 'driver-1', displayName: 'Arun Shah' }
    ]);

    const activity = await nameStockTripActors([tripFromSecondDriver, load, anotherLoad, unnamedTrip], { findDisplayNames });

    expect(findDisplayNames).toHaveBeenCalledExactlyOnceWith(['driver-2', 'driver-1', 'old-driver']);
    expect(activity).toEqual([
      { ...tripFromSecondDriver, actorDisplayName: 'Meera Rao' },
      { ...load, actorDisplayName: 'Arun Shah' },
      { ...anotherLoad, actorDisplayName: 'Arun Shah' },
      { ...unnamedTrip, actorDisplayName: null }
    ]);
  });

  it('skips the lookup for empty activity', async () => {
    const findDisplayNames = vi.fn();
    expect(await nameStockTripActors([], { findDisplayNames })).toEqual([]);
    expect(findDisplayNames).not.toHaveBeenCalled();
  });
});
