import mongoose, { Types } from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InvoiceModel } from './invoice-model.js';
import { MongooseInvoiceRepository } from './mongoose-invoice-repository.js';

afterEach(() => vi.restoreAllMocks());

it('locks the billing profile in the issue transaction before numbering or writing the invoice', async () => {
  const customerId = new Types.ObjectId();
  const invoiceId = new Types.ObjectId();
  const session = new mongoose.mongo.MongoClient('mongodb://127.0.0.1:27017').startSession();
  vi.spyOn(mongoose, 'startSession').mockResolvedValue(session);
  vi.spyOn(session, 'withTransaction').mockImplementation(async (run) => run(session));
  const queries = vi.spyOn(mongoose.Query.prototype, 'exec').mockResolvedValueOnce({ _id: invoiceId, customerId });
  const lockBillingDetails = vi.fn().mockRejectedValue(new Error('Customer profile lock failed'));
  const repository = new MongooseInvoiceRepository({ lockBillingDetails });

  await expect(repository.issue(invoiceId.toHexString(), 'request-key', 'admin')).rejects.toThrow('Customer profile lock failed');
  expect(lockBillingDetails).toHaveBeenCalledWith(customerId.toHexString(), session);
  expect(queries).toHaveBeenCalledTimes(1);
});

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
