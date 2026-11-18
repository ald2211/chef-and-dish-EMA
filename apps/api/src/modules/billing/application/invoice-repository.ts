import type { Invoice, InvoiceFinancialSummary, InvoicePage, InvoicePayment, NewInvoice, PaymentPage } from '../domain/invoice.js';

export interface NewInvoicePayment {
  invoiceId: string;
  idempotencyKey: string;
  amountMinor: number;
  paymentMethod: string;
  reference?: string;
  recordedByClerkUserId: string;
}

export interface InvoiceRepository {
  createDraft(invoice: NewInvoice): Promise<Invoice>;
  findById(id: string): Promise<Invoice | null>;
  findByFinalizationKey(key: string): Promise<Invoice | null>;
  issue(id: string, key: string, actorClerkUserId: string): Promise<Invoice>;
  findPaymentByIdempotencyKey(key: string): Promise<InvoicePayment | null>;
  recordPayment(payment: NewInvoicePayment): Promise<{ payment: InvoicePayment; invoice: Invoice }>;
  listPayments(invoiceId: string, limit: number, after?: string): Promise<PaymentPage>;
  listAll(limit: number, after?: string): Promise<InvoicePage>;
  listPaymentsForEvent(eventId: string, limit: number, after?: string): Promise<PaymentPage>;
  listForEvent(eventId: string, limit: number, after?: string): Promise<InvoicePage>;
  getFinancialSummary(): Promise<InvoiceFinancialSummary>;
}
