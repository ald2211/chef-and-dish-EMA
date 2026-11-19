import { AppError } from '../../../shared/errors/app-error.js';
import type { Invoice, InvoiceCreditNote } from '../domain/invoice.js';
import type { InvoiceRepository, NewInvoiceCreditNote } from './invoice-repository.js';

export interface IssueInvoiceCreditNoteResult {
  creditNote: InvoiceCreditNote;
  invoice: Invoice;
  replayed: boolean;
}

function matches(existing: InvoiceCreditNote, request: NewInvoiceCreditNote): boolean {
  return existing.invoiceId === request.invoiceId && existing.amountMinor === request.amountMinor &&
    existing.reason === request.reason && existing.recordedByClerkUserId === request.recordedByClerkUserId;
}

async function replay(existing: InvoiceCreditNote, request: NewInvoiceCreditNote, invoices: InvoiceRepository): Promise<IssueInvoiceCreditNoteResult> {
  if (!matches(existing, request)) throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This idempotency key was already used for a different credit note.');
  const invoice = await invoices.findById(existing.invoiceId);
  if (!invoice) throw new AppError(500, 'CREDIT_NOTE_INVOICE_MISSING', 'The invoice for this credit note could not be loaded.');
  return { creditNote: existing, invoice, replayed: true };
}

export async function issueInvoiceCreditNote(request: NewInvoiceCreditNote, invoices: InvoiceRepository): Promise<IssueInvoiceCreditNoteResult> {
  const existing = await invoices.findCreditNoteByIdempotencyKey(request.idempotencyKey);
  if (existing) return replay(existing, request, invoices);
  try {
    const result = await invoices.recordCreditNote(request);
    return { ...result, replayed: false };
  } catch (error) {
    const duplicate = typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
    if (!duplicate) throw error;
    const concurrent = await invoices.findCreditNoteByIdempotencyKey(request.idempotencyKey);
    if (concurrent) return replay(concurrent, request, invoices);
    throw error;
  }
}
