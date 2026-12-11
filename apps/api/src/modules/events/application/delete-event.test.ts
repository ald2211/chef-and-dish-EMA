import { describe, expect, it, vi } from 'vitest';
import { deleteEvent } from './delete-event.js';
import type { EventRecord } from '../domain/event.js';

const event: EventRecord = { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Dinner', startsAt: '2026-12-01T18:00:00.000Z', location: 'Hall', status: 'UPCOMING', assignedDriverClerkUserIds: [] };

function dependencies(hasMovement = false) {
  const events = { findAccessibleById: vi.fn(async () => event), delete: vi.fn(async () => true) };
  const stock = {
    listMovementsForEvent: vi.fn(async () => ({ movements: hasMovement ? [{ id: 'movement', idempotencyKey: 'idempotency', itemId: 'item', locationId: 'location', quantityDelta: 1, reason: 'test', actorClerkUserId: 'user_admin', operation: 'ADJUSTMENT' as const, availableBefore: 0, availableAfter: 1, createdAt: '2026-01-01T00:00:00.000Z' }] : [], nextCursor: null })),
    listReservationsForEvent: vi.fn(async () => ({ reservations: [], nextCursor: null })),
    listOutstandingForEvent: vi.fn(async () => [])
  };
  const invoices = { listForEvent: vi.fn(async () => ({ invoices: [], nextCursor: null })) };
  const hasPayrollHistoryForEvent = vi.fn(async () => false);
  return { events, stock, invoices, hasPayrollHistoryForEvent };
}

describe('deleteEvent', () => {
  it('deletes an event that has no stock, invoice or worker ledger history', async () => {
    const deps = dependencies();
    await deleteEvent(event.id, 'user_admin', deps.events, deps.stock, deps.invoices, deps.hasPayrollHistoryForEvent);
    expect(deps.events.delete).toHaveBeenCalledWith(event.id);
  });

  it('preserves events with stock history', async () => {
    const deps = dependencies(true);
    await expect(deleteEvent(event.id, 'user_admin', deps.events, deps.stock, deps.invoices, deps.hasPayrollHistoryForEvent))
      .rejects.toMatchObject({ code: 'EVENT_HAS_OPERATIONAL_HISTORY', statusCode: 409 });
    expect(deps.events.delete).not.toHaveBeenCalled();
  });

  it('preserves a closed event even when it has no operational history', async () => {
    const deps = dependencies();
    deps.events.findAccessibleById.mockResolvedValue({ ...event, status: 'CLOSED' });
    await expect(deleteEvent(event.id, 'user_admin', deps.events, deps.stock, deps.invoices, deps.hasPayrollHistoryForEvent))
      .rejects.toMatchObject({ code: 'EVENT_CLOSED', statusCode: 409 });
    expect(deps.stock.listMovementsForEvent).not.toHaveBeenCalled();
    expect(deps.events.delete).not.toHaveBeenCalled();
  });

  it('reports a conflict when the event closes before the guarded delete', async () => {
    const deps = dependencies();
    deps.events.findAccessibleById.mockResolvedValueOnce({ ...event, status: 'ACTIVE' })
      .mockResolvedValueOnce({ ...event, status: 'CLOSED' });
    deps.events.delete.mockResolvedValue(false);
    await expect(deleteEvent(event.id, 'user_admin', deps.events, deps.stock, deps.invoices, deps.hasPayrollHistoryForEvent))
      .rejects.toMatchObject({ code: 'EVENT_CLOSED', statusCode: 409 });
    expect(deps.events.delete).toHaveBeenCalledExactlyOnceWith(event.id);
  });

  it('preserves events linked to legacy payroll records', async () => {
    const deps = dependencies();
    deps.hasPayrollHistoryForEvent.mockResolvedValue(true);
    await expect(deleteEvent(event.id, 'user_admin', deps.events, deps.stock, deps.invoices, deps.hasPayrollHistoryForEvent))
      .rejects.toMatchObject({ code: 'EVENT_HAS_OPERATIONAL_HISTORY', statusCode: 409 });
    expect(deps.hasPayrollHistoryForEvent).toHaveBeenCalledWith(event.id);
    expect(deps.events.delete).not.toHaveBeenCalled();
  });
});
