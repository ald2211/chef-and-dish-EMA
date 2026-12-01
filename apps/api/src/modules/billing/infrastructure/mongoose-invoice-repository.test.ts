import mongoose, { Types } from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InvoiceModel } from './invoice-model.js';
import { MongooseInvoiceRepository } from './mongoose-invoice-repository.js';

afterEach(() => vi.restoreAllMocks());

describe('invoice financial summary', () => {
  it('scopes issued invoices to the selected event and subtracts payments and waivers', async () => {
    const eventId = new Types.ObjectId();
    const aggregate = vi.spyOn(InvoiceModel, 'aggregate');
    vi.spyOn(mongoose.Aggregate.prototype, 'exec').mockResolvedValueOnce([{
      issuedCount: 2,
      totalMinor: Types.Decimal128.fromString('950000'),
      paidMinor: Types.Decimal128.fromString('150000'),
      creditedMinor: Types.Decimal128.fromString('100000')
    }]);

    await expect(new MongooseInvoiceRepository().getFinancialSummary(eventId.toHexString())).resolves.toEqual({
      currency: 'INR', issuedCount: 2, totalMinor: 950000, paidMinor: 150000, creditedMinor: 100000, dueMinor: 700000
    });
    expect(aggregate.mock.calls[0]?.[0]?.[0]).toEqual({ $match: { status: 'ISSUED', eventId } });
  });

  it('retains the workspace scope when no event is supplied and returns zeros for an empty result', async () => {
    const aggregate = vi.spyOn(InvoiceModel, 'aggregate');
    vi.spyOn(mongoose.Aggregate.prototype, 'exec').mockResolvedValueOnce([]);

    await expect(new MongooseInvoiceRepository().getFinancialSummary()).resolves.toEqual({
      currency: 'INR', issuedCount: 0, totalMinor: 0, paidMinor: 0, creditedMinor: 0, dueMinor: 0
    });
    expect(aggregate.mock.calls[0]?.[0]?.[0]).toEqual({ $match: { status: 'ISSUED' } });
  });
});
