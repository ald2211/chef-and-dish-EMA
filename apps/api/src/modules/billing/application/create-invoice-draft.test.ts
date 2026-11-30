import { describe, expect, it } from 'vitest';
import { buildInvoiceDraft } from './create-invoice-draft.js';

const plateLine = { description: 'White dinner plate', quantity: 100, unitRateMinor: 500, discountRateBps: 0 };
const request = {
  customerId: 'customer', actorClerkUserId: 'admin', taxRateBps: 1800,
  lines: [plateLine]
};
const customers = { find: async () => ({ id: 'customer', name: 'Customer' }) };
const events = { findAccessibleById: async () => null };
const stock = { findReconciliationByEvent: async () => null };

describe('invoice draft discount', () => {
  it('charges tax on the subtotal after the invoice discount', async () => {
    const line = { description: plateLine.description, quantity: 100, linePriceMinor: 50000, discountRateBps: 0 };
    const input = { ...request, invoiceDiscountMinor: 2500, lines: [line] };
    const draft = await buildInvoiceDraft(input, customers, events, stock);
    expect(draft).toMatchObject({ subtotalMinor: 50000, discountMinor: 2500, taxMinor: 8550, totalMinor: 56050 });
    expect(draft.lines[0]).toMatchObject({ quantity: 100, linePriceMinor: 50000, discountMinor: 0 });
    await expect(buildInvoiceDraft({ ...input, lines: [{ ...line, quantity: 50 }] }, customers, events, stock))
      .resolves.toMatchObject({ subtotalMinor: 50000, totalMinor: 56050 });
    await expect(buildInvoiceDraft({ ...input, invoiceDiscountMinor: 0, lines: [{ ...line, linePriceMinor: 0 }] }, customers, events, stock))
      .resolves.toMatchObject({ subtotalMinor: 0, taxMinor: 0, totalMinor: 0 });
  });

  it('preserves legacy line discount totals and rejects an excessive invoice discount', async () => {
    const withLegacy = { ...request, lines: [{ ...plateLine, discountRateBps: 2000 }] };
    await expect(buildInvoiceDraft(withLegacy, customers, events, stock))
      .resolves.toMatchObject({ subtotalMinor: 40000, discountMinor: 10000, taxMinor: 7200, totalMinor: 47200 });
    await expect(buildInvoiceDraft({ ...withLegacy, invoiceDiscountMinor: 40001 }, customers, events, stock))
      .rejects.toMatchObject({ code: 'INVOICE_DISCOUNT_EXCEEDS_SUBTOTAL' });
    await expect(buildInvoiceDraft({ ...withLegacy, invoiceDiscountMinor: 40000 }, customers, events, stock))
      .resolves.toMatchObject({ discountMinor: 50000, taxMinor: 0, totalMinor: 0 });
  });

  it('rounds a percentage discount to the nearest paise and applies tax after discount', async () => {
    const input = { ...request, lines: [{ description: plateLine.description, quantity: 100, linePriceMinor: 10005, discountRateBps: 0 }] };
    await expect(buildInvoiceDraft({ ...input, invoiceDiscountRateBps: 1000 }, customers, events, stock))
      .resolves.toMatchObject({ subtotalMinor: 10005, invoiceDiscountRateBps: 1000, discountMinor: 1001, taxMinor: 1621, totalMinor: 10625 });
    await expect(buildInvoiceDraft({ ...input, invoiceDiscountRateBps: 10000 }, customers, events, stock))
      .resolves.toMatchObject({ discountMinor: 10005, taxMinor: 0, totalMinor: 0 });
  });
});
