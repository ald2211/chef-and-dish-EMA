import type { Invoice, NewInvoice } from '../domain/invoice.js';

export interface InvoiceRepository {
  createDraft(invoice: NewInvoice): Promise<Invoice>;
  findById(id: string): Promise<Invoice | null>;
  findByFinalizationKey(key: string): Promise<Invoice | null>;
  issue(id: string, key: string, actorClerkUserId: string): Promise<Invoice>;
}
