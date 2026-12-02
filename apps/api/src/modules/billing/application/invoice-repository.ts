import type { CreditNotePage, Invoice, InvoiceCreditNote, InvoiceFinancialSummary, InvoicePage, InvoicePayment, NewInvoice, PaymentPage } from '../domain/invoice.js';

export interface NewInvoicePayment {
  invoiceId: string;
  idempotencyKey: string;
  amountMinor: number;
  paymentMethod: string;
  reference?: string;
  recordedByClerkUserId: string;
}

export interface NewInvoiceCreditNote {
  invoiceId: string;
  idempotencyKey: string;
  amountMinor: number;
  reason: string;
  recordedByClerkUserId: string;
}

export interface InvoiceListFilter {
  customerId?: string;
  eventId?: string;
  balance?: 'PENDING' | 'SETTLED' | 'DRAFT';
}

export interface InvoiceRepository {
  createDraft(invoice: NewInvoice): Promise<Invoice>;
  updateDraft(id: string, invoice: NewInvoice, actorClerkUserId: string, expectedUpdatedAt?: string): Promise<Invoice>;
  findById(id: string): Promise<Invoice | null>;
  findByFinalizationKey(key: string): Promise<Invoice | null>;
  issue(id: string, key: string, actorClerkUserId: string): Promise<Invoice>;
  findPaymentByIdempotencyKey(key: string): Promise<InvoicePayment | null>;
  recordPayment(payment: NewInvoicePayment): Promise<{ payment: InvoicePayment; invoice: Invoice }>;
  findCreditNoteByIdempotencyKey(key: string): Promise<InvoiceCreditNote | null>;
  recordCreditNote(creditNote: NewInvoiceCreditNote): Promise<{ creditNote: InvoiceCreditNote; invoice: Invoice }>;
  listCreditNotes(invoiceId: string, limit: number, after?: string): Promise<CreditNotePage>;
  listPayments(invoiceId: string, limit: number, after?: string): Promise<PaymentPage>;
  listAll(limit: number, after?: string, filter?: InvoiceListFilter): Promise<InvoicePage>;
  listPaymentsForEvent(eventId: string, limit: number, after?: string): Promise<PaymentPage>;
  listForEvent(eventId: string, limit: number, after?: string): Promise<InvoicePage>;
  listIssuedShortageInvoices(eventId: string): Promise<Invoice[]>;
  listInvoiceActivity(invoiceIds: string[], limit: number): Promise<{ payments: InvoicePayment[]; creditNotes: InvoiceCreditNote[] }>;
  getFinancialSummary(eventId?: string): Promise<InvoiceFinancialSummary>;
}
