import { AppError } from '../../../shared/errors/app-error.js';
import type { Invoice } from '../domain/invoice.js';
import type { InvoiceRepository } from './invoice-repository.js';

export async function issueInvoice(
  invoiceId: string,
  idempotencyKey: string,
  actorClerkUserId: string,
  invoices: InvoiceRepository
): Promise<{ invoice: Invoice; replayed: boolean }> {
  const previous = await invoices.findByFinalizationKey(idempotencyKey);
  if (previous) {
    if (previous.id !== invoiceId) throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This idempotency key was used for a different invoice.');
    return { invoice: previous, replayed: true };
  }
  const current = await invoices.findById(invoiceId);
  if (!current) throw new AppError(404, 'INVOICE_NOT_FOUND', 'Invoice not found.');
  if (current.status === 'ISSUED') throw new AppError(409, 'INVOICE_ALREADY_ISSUED', 'Issued invoices are immutable.');
  const invoice = await invoices.issue(invoiceId, idempotencyKey, actorClerkUserId);
  return { invoice, replayed: false };
}
