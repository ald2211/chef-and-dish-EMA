import { AppError } from '../../../shared/errors/app-error.js';
import type { InvoiceRepository } from '../../billing/application/invoice-repository.js';
import type { StockUnitOfWork } from '../../inventory/application/stock-unit-of-work.js';
import type { EventRepository } from './event-repository.js';

export async function deleteEvent(
  eventId: string,
  actorClerkUserId: string,
  events: Pick<EventRepository, 'findAccessibleById' | 'delete'>,
  stock: Pick<StockUnitOfWork, 'listMovementsForEvent' | 'listReservationsForEvent' | 'listOutstandingForEvent'>,
  invoices: Pick<InvoiceRepository, 'listForEvent'>,
  hasPayrollHistoryForEvent: (eventId: string) => Promise<boolean>
): Promise<void> {
  const event = await events.findAccessibleById(eventId, 'ADMIN', actorClerkUserId);
  if (!event) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
  if (event.status === 'CLOSED') throw new AppError(409, 'EVENT_CLOSED', 'Closed events cannot be deleted.');

  const [movements, reservations, outstanding, eventInvoices, hasPayrollHistory] = await Promise.all([
    stock.listMovementsForEvent(eventId, 1),
    stock.listReservationsForEvent(eventId, 1),
    stock.listOutstandingForEvent(eventId),
    invoices.listForEvent(eventId, 1),
    hasPayrollHistoryForEvent(eventId)
  ]);
  if (movements.movements.length || reservations.reservations.length || outstanding.length || eventInvoices.invoices.length || hasPayrollHistory) {
    throw new AppError(409, 'EVENT_HAS_OPERATIONAL_HISTORY', 'This event has stock, invoice, or payroll history and cannot be deleted. Keep it closed to preserve its records.');
  }
  if (await events.delete(eventId)) return;
  const latest = await events.findAccessibleById(eventId, 'ADMIN', actorClerkUserId);
  if (latest?.status === 'CLOSED') throw new AppError(409, 'EVENT_CLOSED', 'Closed events cannot be deleted.');
  throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
}
