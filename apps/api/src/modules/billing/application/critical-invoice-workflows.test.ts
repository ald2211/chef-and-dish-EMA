import { describe, expect, it } from 'vitest';
import type { Invoice, InvoicePayment } from '../domain/invoice.js';
import type { InvoiceRepository, NewInvoicePayment } from './invoice-repository.js';
import { issueInvoice } from './issue-invoice.js';
import { recordInvoicePayment } from './record-invoice-payment.js';

const invoice: Invoice = {
  id: 'invoice-1', customerId: 'customer-1', currency: 'INR', status: 'DRAFT', lines: [],
  subtotalMinor: 0, discountMinor: 0, taxRateBps: 0, taxMinor: 0, totalMinor: 0,
  paidMinor: 0, creditedMinor: 0, dueMinor: 0, paymentStatus: 'NOT_PAYABLE',
  createdByClerkUserId: 'user_admin', createdAt: '2026-01-01T00:00:00.000Z'
};

function makeInvoiceRepository(): InvoiceRepository {
  const payments = new Map<string, InvoicePayment>();
  let currentInvoice = invoice;
  return {
    createDraft: async () => invoice,
    updateDraft: async () => invoice,
    findById: async (id) => id === currentInvoice.id ? currentInvoice : null,
    findByFinalizationKey: async () => null,
    issue: async (id, key, actor) => {
      currentInvoice = { ...currentInvoice, id, status: 'ISSUED', invoiceNumber: 'INV-2026-000001', issuedByClerkUserId: actor };
      return currentInvoice;
    },
    findPaymentByIdempotencyKey: async (key) => payments.get(key) ?? null,
    recordPayment: async (request: NewInvoicePayment) => {
      const payment: InvoicePayment = { ...request, id: `payment-${payments.size + 1}`, createdAt: '2026-01-01T00:00:00.000Z' };
      payments.set(request.idempotencyKey, payment);
      return { payment, invoice: currentInvoice };
    },
    findCreditNoteByIdempotencyKey: async () => null,
    recordCreditNote: async () => { throw new Error('Unexpected call'); },
    listCreditNotes: async () => ({ creditNotes: [], nextCursor: null }),
    listPayments: async () => ({ payments: [...payments.values()], nextCursor: null }),
    listAll: async () => ({ invoices: [], nextCursor: null }),
    listPaymentsForEvent: async () => ({ payments: [], nextCursor: null }),
    listForEvent: async () => ({ invoices: [], nextCursor: null }),
    listIssuedShortageInvoices: async () => [],
    listInvoiceActivity: async () => ({ payments: [], creditNotes: [] }),
    getFinancialSummary: async () => ({ currency: 'INR', issuedCount: 0, totalMinor: 0, paidMinor: 0, creditedMinor: 0, dueMinor: 0 })
  };
}

describe('critical invoice workflows', () => {
  it('replays invoice issuance when the same key is used for the same invoice', async () => {
    const repository = makeInvoiceRepository();
    const issued = await issueInvoice(invoice.id, 'issue-1', 'user_admin', repository);
    const replay = await issueInvoice(invoice.id, 'issue-1', 'user_admin', {
      ...repository,
      findByFinalizationKey: async () => issued.invoice
    });

    expect(issued.replayed).toBe(false);
    expect(replay.replayed).toBe(true);
    expect(replay.invoice.id).toBe(invoice.id);
  });

  it('replays an identical payment and rejects a changed request with its key', async () => {
    const repository = makeInvoiceRepository();
    const request: NewInvoicePayment = {
      invoiceId: invoice.id, idempotencyKey: 'payment-1', amountMinor: 12500,
      paymentMethod: 'BANK_TRANSFER', reference: 'TX-1', recordedByClerkUserId: 'user_admin'
    };
    const recorded = await recordInvoicePayment(request, repository);
    const replay = await recordInvoicePayment(request, repository);

    expect(recorded.replayed).toBe(false);
    expect(replay.replayed).toBe(true);
    await expect(recordInvoicePayment({ ...request, amountMinor: 13000 }, repository))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });
});
