import { AppError } from '../../../shared/errors/app-error.js';
import type { Invoice, InvoicePayment } from '../domain/invoice.js';
import type { InvoiceRepository, NewInvoicePayment } from './invoice-repository.js';

export interface RecordPaymentResult {
  payment: InvoicePayment;
  invoice: Invoice;
  replayed: boolean;
}

function sameRequest(payment: InvoicePayment, request: NewInvoicePayment): boolean {
  return payment.invoiceId === request.invoiceId &&
    payment.amountMinor === request.amountMinor &&
    payment.paymentMethod === request.paymentMethod &&
    payment.reference === request.reference;
}

async function existingResult(
  payment: InvoicePayment,
  request: NewInvoicePayment,
  invoices: InvoiceRepository
): Promise<RecordPaymentResult> {
  if (!sameRequest(payment, request)) {
    throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This idempotency key was already used for a different payment.');
  }
  const invoice = await invoices.findById(payment.invoiceId);
  if (!invoice) throw new AppError(500, 'PAYMENT_INVOICE_MISSING', 'The invoice for this payment could not be loaded.');
  return { payment, invoice, replayed: true };
}

export async function recordInvoicePayment(
  request: NewInvoicePayment,
  invoices: InvoiceRepository
): Promise<RecordPaymentResult> {
  const previous = await invoices.findPaymentByIdempotencyKey(request.idempotencyKey);
  if (previous) return existingResult(previous, request, invoices);
  try {
    const result = await invoices.recordPayment(request);
    return { ...result, replayed: false };
  } catch (error) {
    const isIdempotencyRace = error instanceof AppError && error.code === 'PAYMENT_ALREADY_RECORDED';
    const isUniqueKeyRace = typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
    if (!isIdempotencyRace && !isUniqueKeyRace) throw error;
    const concurrent = await invoices.findPaymentByIdempotencyKey(request.idempotencyKey);
    if (concurrent) return existingResult(concurrent, request, invoices);
    throw error;
  }
}
