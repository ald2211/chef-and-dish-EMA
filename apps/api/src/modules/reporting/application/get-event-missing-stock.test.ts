import { describe, expect, it, vi } from 'vitest';
import type { EventRecord } from '../../events/domain/event.js';
import type { Invoice } from '../../billing/domain/invoice.js';
import type { IdentityUser } from '../../identity/domain/user.js';
import type { MissingReportTrip, StockMovement, StockReconciliation } from '../../inventory/domain/stock.js';
import { getEventMissingStock } from './get-event-missing-stock.js';

const event: EventRecord = {
  id: 'event-1', name: 'Garden dinner', startsAt: '2026-12-01T12:00:00.000Z',
  location: 'Garden Hall', status: 'ACTIVE', assignedDriverClerkUserIds: []
};
const reconciliation: StockReconciliation = {
  id: 'reconciliation-1', eventId: event.id, idempotencyKey: 'reconcile-1', actorClerkUserId: 'admin',
  createdAt: event.startsAt, lines: [
    { itemId: 'plate', locationId: 'warehouse-1', quantity: 5, missingQuantity: 5, damagedQuantity: 0 },
    { itemId: 'plate', locationId: 'warehouse-2', quantity: 3, missingQuantity: 2, damagedQuantity: 1 },
    { itemId: 'glass', locationId: 'warehouse-1', quantity: 1, missingQuantity: 1, damagedQuantity: 0 }
  ]
};
const restoration: StockMovement = {
  id: 'restore-1', itemId: 'plate', locationId: 'warehouse-1', eventId: event.id, operation: 'RESTORE',
  idempotencyKey: 'restore-key', quantityDelta: 2, reason: 'Found at the venue', missingDelta: -2,
  actorClerkUserId: 'admin', availableBefore: 0, availableAfter: 2, createdAt: '2026-12-01T15:00:00.000Z'
};
const reportTrip: MissingReportTrip = {
  id: 'unload-1', operation: 'UNLOAD', idempotencyKey: 'trip-key', eventId: event.id, locationId: 'warehouse-1',
  actorClerkUserId: 'driver', actorRole: 'DRIVER', createdAt: '2026-12-01T10:00:00.000Z',
  lines: [{ itemId: 'plate', quantity: 10, missingQuantity: 4 }], previousLines: []
};
const invoice: Invoice = {
  id: 'invoice-1', customerId: 'customer', eventId: event.id, status: 'ISSUED', currency: 'INR',
  lines: [{ description: 'Plate shortage', quantity: 1, discountRateBps: 0, linePriceMinor: 300, lineSubtotalMinor: 300, discountMinor: 0,
    shortageSource: { itemId: 'plate', locationId: 'warehouse-1' } },
  { description: 'Unrelated glass charge', quantity: 1, discountRateBps: 0, linePriceMinor: 200, lineSubtotalMinor: 200, discountMinor: 0,
    shortageSource: { itemId: 'glass', locationId: 'warehouse-2' } }],
  subtotalMinor: 500, discountMinor: 0, taxRateBps: 0, taxMinor: 0, totalMinor: 500,
  paidMinor: 200, creditedMinor: 100, dueMinor: 200, paymentStatus: 'PARTIALLY_PAID',
  invoiceNumber: 'INV-001', createdByClerkUserId: 'admin', createdAt: event.startsAt
};
const query = { eventId: event.id, clerkUserId: 'admin', limit: 1 };

function reportFixtures() {
  return {
    events: { findAccessibleById: vi.fn(async (): Promise<EventRecord | null> => event) },
    stock: {
      listOutstandingForEvent: vi.fn(async () => [{
        itemId: 'plate', locationId: 'warehouse-1', quantity: 14, reportedMissingQuantity: 4,
        reportedDamagedQuantity: 0, remainingToReturnQuantity: 10, awaitingCloseQuantity: 0
      }]),
      findReconciliationByEvent: vi.fn(async (): Promise<StockReconciliation | null> => reconciliation),
      getRestorationsForEvent: vi.fn(async () => ({
        restoredByItem: [{ itemId: 'plate', quantity: 3 }, { itemId: 'glass', quantity: 1 }],
        movements: [restoration]
      })),
      listMissingReportsForEvent: vi.fn(async () => [reportTrip])
    },
    items: { listByIds: vi.fn(async () => [{ id: 'plate', name: 'Dinner plate', sku: 'PLATE', unit: 'piece' }]) },
    users: { findByClerkUserIds: vi.fn(async (): Promise<IdentityUser[]> => [
      { clerkUserId: 'admin', displayName: 'Dev Rao', role: 'DRIVER', verified: true, active: true, blocked: false },
      { clerkUserId: 'driver', displayName: 'Noor Shah', role: 'ADMIN', verified: true, active: true, blocked: false }
    ]) },
    invoices: {
      listIssuedShortageInvoices: vi.fn(async () => [invoice]),
      listInvoiceActivity: vi.fn(async () => ({
        payments: [{ id: 'pay-1', invoiceId: invoice.id, amountMinor: 200, paymentMethod: 'UPI', idempotencyKey: 'payment-key', recordedByClerkUserId: 'admin', createdAt: '2026-12-02T11:00:00.000Z' }],
        creditNotes: [{ id: 'note-1', invoiceId: invoice.id, amountMinor: 100, creditNoteNumber: 'CN-001', reason: 'Approved', idempotencyKey: 'waiver-key', recordedByClerkUserId: 'missing-profile', createdAt: '2026-12-02T12:00:00.000Z' }]
      }))
    }
  };
}

describe('event missing stock report', () => {
  it('subtracts all restorations by item even when only one history row is returned', async () => {
    const { events, stock, items, users, invoices } = reportFixtures();
    const report = await getEventMissingStock(query, events, stock, items, users, invoices);
    expect(report).toMatchObject({
      status: 'CONFIRMED', remainingQuantity: 4, restoredQuantity: 4,
      items: [
        { itemName: 'Dinner plate', missingQuantity: 7, restoredQuantity: 3, remainingQuantity: 4,
          invoices: [{ invoiceNumber: 'INV-001', totalMinor: 500, paidMinor: 200, creditedMinor: 100, dueMinor: 200,
            createdAt: invoice.createdAt, createdByDisplayName: 'Dev Rao', activity: [
              { id: 'pay-1', type: 'PAYMENT', amountMinor: 200, actorDisplayName: 'Dev Rao', createdAt: '2026-12-02T11:00:00.000Z' },
              { id: 'note-1', type: 'WAIVER', amountMinor: 100, actorDisplayName: null, createdAt: '2026-12-02T12:00:00.000Z' }
            ] }] },
        { itemName: null, missingQuantity: 1, restoredQuantity: 1, remainingQuantity: 0, invoices: [] }
      ],
      history: {
        data: [{ type: 'RESTORED', items: [{ itemName: 'Dinner plate', quantity: 2 }], reason: 'Found at the venue',
          actorDisplayName: 'Dev Rao', actorRole: 'ADMIN', actorRoleIsCurrent: false }],
        pagination: { nextCursor: `${restoration.createdAt}~${restoration.id}` }
      }
    });
    expect(events.findAccessibleById).toHaveBeenCalledWith(event.id, 'ADMIN', 'admin');
    expect(stock.getRestorationsForEvent).toHaveBeenCalledWith(event.id, 2, undefined);
    expect(invoices.listInvoiceActivity).toHaveBeenCalledWith([invoice.id], 100);
  });

  it('keeps a reconciliation and an unload report in date order and preserves the recorded role', async () => {
    const { events, stock, items, users, invoices } = reportFixtures();
    stock.getRestorationsForEvent.mockResolvedValueOnce({ restoredByItem: [], movements: [] });
    const after = { createdAt: restoration.createdAt, id: restoration.id };
    const report = await getEventMissingStock({ ...query, limit: 2, after }, events, stock, items, users, invoices);
    expect(report.history.data).toMatchObject([
      { type: 'CONFIRMED', actorDisplayName: 'Dev Rao', actorRole: 'ADMIN' },
      { type: 'REPORTED', actorDisplayName: 'Noor Shah', actorRole: 'DRIVER', actorRoleIsCurrent: false }
    ]);
    expect(stock.listMissingReportsForEvent).toHaveBeenCalledWith(event.id, 3, after);
    expect(report.history.pagination.nextCursor).toBeNull();
  });

  it('counts only reported missing units before reconciliation', async () => {
    const { events, stock, items, users, invoices } = reportFixtures();
    stock.findReconciliationByEvent.mockResolvedValueOnce(null);
    await expect(getEventMissingStock(query, events, stock, items, users, invoices)).resolves.toMatchObject({
      status: 'REPORTED', remainingQuantity: 4, restoredQuantity: 0,
      items: [{ itemName: 'Dinner plate', remainingQuantity: 4 }],
      history: { data: [{ type: 'REPORTED', items: [{ quantity: 4 }] }], pagination: { nextCursor: null } }
    });
    expect(stock.getRestorationsForEvent).not.toHaveBeenCalled();
    expect(invoices.listIssuedShortageInvoices).not.toHaveBeenCalled();
    expect(invoices.listInvoiceActivity).not.toHaveBeenCalled();
  });

  it('shows a correction that cleared a shortage even when no units are currently missing', async () => {
    const { events, stock, items, users, invoices } = reportFixtures();
    stock.findReconciliationByEvent.mockResolvedValueOnce(null);
    stock.listOutstandingForEvent.mockResolvedValueOnce([]);
    const legacyTrip = { ...reportTrip };
    delete legacyTrip.actorRole;
    stock.listMissingReportsForEvent.mockResolvedValueOnce([{
      ...legacyTrip, id: 'correction', correctsTripId: reportTrip.id, correctionReason: 'Plate had been unloaded',
      lines: [{ itemId: 'plate', quantity: 14, missingQuantity: 0 }], previousLines: reportTrip.lines
    }]);
    await expect(getEventMissingStock(query, events, stock, items, users, invoices)).resolves.toMatchObject({
      remainingQuantity: 0, items: [], history: { data: [{
        type: 'CORRECTED', reason: 'Plate had been unloaded', actorRole: 'ADMIN', actorRoleIsCurrent: true,
        items: [{ itemName: 'Dinner plate', quantity: 0 }]
      }] }
    });
  });

  it('does not read stock when the event cannot be found', async () => {
    const { events, stock, items, users, invoices } = reportFixtures();
    events.findAccessibleById.mockResolvedValueOnce(null);
    await expect(getEventMissingStock(query, events, stock, items, users, invoices))
      .rejects.toMatchObject({ code: 'EVENT_NOT_FOUND' });
    expect(stock.listOutstandingForEvent).not.toHaveBeenCalled();
  });
});
