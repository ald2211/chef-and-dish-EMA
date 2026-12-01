import { expect, it, vi } from 'vitest';
import type { EventRecord } from '../../events/domain/event.js';
import type { StockMovement, StockReconciliation, StockTrip } from '../../inventory/domain/stock.js';
import { getEventAudit } from './get-event-audit.js';

it('resolves activity actors in one batch and leaves unavailable names empty', async () => {
  const event: EventRecord = {
    id: 'event', name: 'Reception', startsAt: '2026-11-30T13:30:00.000Z', location: 'Banquet hall',
    status: 'CLOSED', assignedDriverClerkUserIds: ['driver']
  };
  const record = { eventId: event.id, idempotencyKey: 'fixture', createdAt: event.startsAt };
  const trip: StockTrip = { ...record, id: 'trip', actorClerkUserId: 'driver', operation: 'LOAD', locationId: 'warehouse', lines: [] };
  const movement: StockMovement = {
    ...record, id: 'movement', itemId: 'plate', locationId: 'warehouse', actorClerkUserId: 'admin',
    operation: 'RESERVE', reason: 'Event stock allocation', quantityDelta: -50, availableBefore: 100, availableAfter: 50
  };
  const reconciliation: StockReconciliation = { ...record, id: 'reconciliation', actorClerkUserId: 'former-admin', lines: [] };
  const users = { findDisplayNames: vi.fn(async () => [
    { clerkUserId: 'driver', displayName: 'Dev Rao' },
    { clerkUserId: 'admin', displayName: 'Jamal Khan' }
  ]) };
  const report = await getEventAudit(
    { eventId: event.id, clerkUserId: 'admin', limit: 25, movementView: 'activity' },
    { findAccessibleById: async () => event },
    {
      listTripsForEvent: async () => ({ trips: [trip], nextCursor: null }),
      listMovementsForEvent: async () => ({ movements: [movement], nextCursor: null }),
      findReconciliationByEvent: async () => reconciliation
    },
    {
      listForEvent: async () => ({ invoices: [], nextCursor: null }),
      listPaymentsForEvent: async () => ({ payments: [], nextCursor: null }),
      getFinancialSummary: async () => ({ currency: 'INR', issuedCount: 0, totalMinor: 0, paidMinor: 0, creditedMinor: 0, dueMinor: 0 })
    },
    users,
    { listByIds: async () => [{ id: 'plate', sku: 'PLATE', name: 'Dinner plate', unit: 'piece' }] }
  );

  expect(users.findDisplayNames).toHaveBeenCalledExactlyOnceWith(['driver', 'admin', 'former-admin']);
  expect(report.stock).toMatchObject({
    trips: { data: [{ actorDisplayName: 'Dev Rao' }] },
    movements: { data: [{ actorDisplayName: 'Jamal Khan' }] },
    reconciliation: { actorDisplayName: null }
  });
});
