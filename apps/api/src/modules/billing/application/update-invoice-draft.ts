import { AppError } from '../../../shared/errors/app-error.js';
import type { CustomerRepository } from '../../customers/application/customer-repository.js';
import type { EventRepository } from '../../events/application/event-repository.js';
import type { StockUnitOfWork } from '../../inventory/application/stock-unit-of-work.js';
import type { Invoice, InvoiceLineRequest } from '../domain/invoice.js';
import { buildInvoiceDraft } from './create-invoice-draft.js';
import type { InvoiceRepository } from './invoice-repository.js';

export interface UpdateInvoiceDraftRequest {
  eventId: string | null;
  lines: InvoiceLineRequest[];
  taxRateBps: number;
  invoiceDiscountMinor?: number;
  actorClerkUserId: string;
}

export async function updateInvoiceDraft(
  invoiceId: string,
  request: UpdateInvoiceDraftRequest,
  invoices: InvoiceRepository,
  customers: CustomerRepository,
  events: EventRepository,
  stock: StockUnitOfWork
): Promise<Invoice> {
  const current = await invoices.findById(invoiceId);
  if (!current) throw new AppError(404, 'INVOICE_NOT_FOUND', 'Invoice not found.');
  if (current.status !== 'DRAFT') throw new AppError(409, 'INVOICE_NOT_DRAFT', 'Only draft invoices can be changed.');
  const calculated = await buildInvoiceDraft({
    customerId: current.customerId,
    ...(request.eventId ? { eventId: request.eventId } : {}),
    lines: request.lines,
    taxRateBps: request.taxRateBps,
    invoiceDiscountMinor: request.invoiceDiscountMinor ?? current.discountMinor - current.lines.reduce((sum, line) => sum + line.discountMinor, 0),
    actorClerkUserId: request.actorClerkUserId
  }, customers, events, stock);
  return invoices.updateDraft(invoiceId, calculated, request.actorClerkUserId, current.updatedAt);
}
