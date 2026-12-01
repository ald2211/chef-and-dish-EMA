import { AppError } from '../../../shared/errors/app-error.js';
import type { EventRepository } from '../../events/application/event-repository.js';
import type { StockUnitOfWork } from '../../inventory/application/stock-unit-of-work.js';
import type { InvoiceRepository } from '../../billing/application/invoice-repository.js';
import type { UserRepository } from '../../identity/application/user-repository.js';
import { findStockActorNames } from '../../inventory/application/name-stock-trip-actors.js';
import type { ItemRepository } from '../../inventory/application/item-repository.js';

export interface EventAuditQuery {
  eventId: string;
  clerkUserId: string;
  limit: number;
  tripAfter?: string;
  movementAfter?: string;
  movementView?: 'activity';
  invoiceAfter?: string;
  paymentAfter?: string;
}

export async function getEventAudit(
  query: EventAuditQuery,
  events: Pick<EventRepository, 'findAccessibleById'>,
  stock: Pick<StockUnitOfWork, 'listTripsForEvent' | 'listMovementsForEvent' | 'findReconciliationByEvent'>,
  invoices: Pick<InvoiceRepository, 'listForEvent' | 'getFinancialSummary' | 'listPaymentsForEvent'>,
  users: Pick<UserRepository, 'findDisplayNames'>,
  items: Pick<ItemRepository, 'listByIds'>
) {
  const event = await events.findAccessibleById(query.eventId, 'ADMIN', query.clerkUserId);
  if (!event) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  const [trips, movements, reconciliation, invoicePage, invoiceSummary, paymentPage] = await Promise.all([
    stock.listTripsForEvent(query.eventId, query.limit, query.tripAfter),
    stock.listMovementsForEvent(query.eventId, query.limit, query.movementAfter, query.movementView),
    stock.findReconciliationByEvent(query.eventId),
    invoices.listForEvent(query.eventId, query.limit, query.invoiceAfter),
    invoices.getFinancialSummary(query.eventId),
    invoices.listPaymentsForEvent(query.eventId, query.limit, query.paymentAfter)
  ]);
  const activityView = query.movementView === 'activity';
  const activityItemIds = activityView ? [
    ...trips.trips.flatMap((trip) => trip.lines.map((line) => line.itemId)),
    ...movements.movements.map((movement) => movement.itemId)
  ] : [];
  const itemIds = [...new Set([...activityItemIds, ...(reconciliation?.lines.map((line) => line.itemId) ?? [])])];
  const activityActors = activityView ? [...movements.movements, ...(reconciliation ? [reconciliation] : [])] : [];
  const [actorNames, catalog] = await Promise.all([
    findStockActorNames([...trips.trips, ...activityActors], users),
    items.listByIds(itemIds)
  ]);
  const names = new Map(catalog.map((item) => [item.id, item.name]));
  function withActorName<T extends { actorClerkUserId: string }>(record: T) {
    return { ...record, actorDisplayName: actorNames.get(record.actorClerkUserId) ?? null };
  }
  return {
    event,
    stock: {
      items: catalog.map(({ id, name, unit }) => ({ id, name, unit })),
      trips: { data: trips.trips.map(withActorName), pagination: { nextCursor: trips.nextCursor } },
      movements: { data: activityView ? movements.movements.map(withActorName) : movements.movements, pagination: { nextCursor: movements.nextCursor } },
      reconciliation: reconciliation && {
        ...reconciliation,
        ...(activityView ? { actorDisplayName: actorNames.get(reconciliation.actorClerkUserId) ?? null } : {}),
        lines: reconciliation.lines.map((line) => ({ ...line, itemName: names.get(line.itemId) ?? null }))
      }
    },
    invoices: { data: invoicePage.invoices, pagination: { nextCursor: invoicePage.nextCursor } },
    invoiceSummary,
    payments: { data: paymentPage.payments, pagination: { nextCursor: paymentPage.nextCursor } }
  };
}
