import { AppError } from '../../../shared/errors/app-error.js';
import type { EventRepository } from '../../events/application/event-repository.js';
import type { StockUnitOfWork } from '../../inventory/application/stock-unit-of-work.js';
import type { InvoiceRepository } from '../../billing/application/invoice-repository.js';
import type { WorkerLedgerRepository } from '../../workforce/application/worker-ledger-repository.js';
import type { UserRepository } from '../../identity/application/user-repository.js';
import { nameStockTripActors } from '../../inventory/application/name-stock-trip-actors.js';
import type { ItemRepository } from '../../inventory/application/item-repository.js';

export interface EventAuditQuery {
  eventId: string;
  clerkUserId: string;
  limit: number;
  tripAfter?: string;
  movementAfter?: string;
  invoiceAfter?: string;
  paymentAfter?: string;
  ledgerAfter?: string;
}

export async function getEventAudit(
  query: EventAuditQuery,
  events: EventRepository,
  stock: StockUnitOfWork,
  invoices: InvoiceRepository,
  workerLedger: WorkerLedgerRepository,
  users: Pick<UserRepository, 'findDisplayNames'>,
  items: Pick<ItemRepository, 'listByIds'>
) {
  const event = await events.findAccessibleById(query.eventId, 'ADMIN', query.clerkUserId);
  if (!event) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  const [trips, movements, reconciliation, invoicePage, paymentPage, ledgerPage] = await Promise.all([
    stock.listTripsForEvent(query.eventId, query.limit, query.tripAfter),
    stock.listMovementsForEvent(query.eventId, query.limit, query.movementAfter),
    stock.findReconciliationByEvent(query.eventId),
    invoices.listForEvent(query.eventId, query.limit, query.invoiceAfter),
    invoices.listPaymentsForEvent(query.eventId, query.limit, query.paymentAfter),
    workerLedger.listForEvent(query.eventId, query.limit, query.ledgerAfter)
  ]);
  const itemIds = [...new Set(reconciliation?.lines.map((line) => line.itemId))];
  const [namedTrips, catalog] = await Promise.all([
    nameStockTripActors(trips.trips, users),
    items.listByIds(itemIds)
  ]);
  const names = new Map(catalog.map((item) => [item.id, item.name]));
  return {
    event,
    stock: {
      trips: { data: namedTrips, pagination: { nextCursor: trips.nextCursor } },
      movements: { data: movements.movements, pagination: { nextCursor: movements.nextCursor } },
      reconciliation: reconciliation && {
        ...reconciliation,
        lines: reconciliation.lines.map((line) => ({ ...line, itemName: names.get(line.itemId) ?? null }))
      }
    },
    invoices: { data: invoicePage.invoices, pagination: { nextCursor: invoicePage.nextCursor } },
    payments: { data: paymentPage.payments, pagination: { nextCursor: paymentPage.nextCursor } },
    workforceLedger: { data: ledgerPage.entries, pagination: { nextCursor: ledgerPage.nextCursor } }
  };
}
