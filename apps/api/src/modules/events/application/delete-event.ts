import { AppError } from '../../../shared/errors/app-error.js';
import type { InvoiceRepository } from '../../billing/application/invoice-repository.js';
import type { StockUnitOfWork } from '../../inventory/application/stock-unit-of-work.js';
import type { WorkerLedgerRepository } from '../../workforce/application/worker-ledger-repository.js';
import type { EventRepository } from './event-repository.js';

export async function deleteEvent(
  eventId: string,
  actorClerkUserId: string,
  events: Pick<EventRepository, 'findAccessibleById' | 'delete'>,
  stock: Pick<StockUnitOfWork, 'listMovementsForEvent' | 'listReservationsForEvent' | 'listOutstandingForEvent'>,
  invoices: Pick<InvoiceRepository, 'listForEvent'>,
  workforce: Pick<WorkerLedgerRepository, 'listForEvent'>
): Promise<void> {
  const event = await events.findAccessibleById(eventId, 'ADMIN', actorClerkUserId);
  if (!event) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');

  const [movements, reservations, outstanding, eventInvoices, workforceEntries] = await Promise.all([
    stock.listMovementsForEvent(eventId, 1),
    stock.listReservationsForEvent(eventId, 1),
    stock.listOutstandingForEvent(eventId),
    invoices.listForEvent(eventId, 1),
    workforce.listForEvent(eventId, 1)
  ]);
  if (movements.movements.length || reservations.reservations.length || outstanding.length || eventInvoices.invoices.length || workforceEntries.entries.length) {
    throw new AppError(409, 'EVENT_HAS_OPERATIONAL_HISTORY', 'This event has stock, invoice, or payroll history and cannot be deleted. Keep it closed to preserve its records.');
  }
  if (!(await events.delete(eventId))) throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
}
