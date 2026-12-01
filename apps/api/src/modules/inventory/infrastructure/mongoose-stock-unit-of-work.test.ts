import mongoose, { Types } from 'mongoose';
import { afterEach, expect, it, vi } from 'vitest';
import { MongooseStockUnitOfWork } from './mongoose-stock-unit-of-work.js';
import { StockMovementModel } from './stock-models.js';

afterEach(() => vi.restoreAllMocks());

it('filters linked trip and reconciliation movements before paging activity while retaining raw audit reads', async () => {
  const eventId = new Types.ObjectId();
  const after = new Types.ObjectId();
  const find = vi.spyOn(StockMovementModel, 'find');
  const limit = vi.spyOn(mongoose.Query.prototype, 'limit');
  vi.spyOn(mongoose.Query.prototype, 'exec').mockResolvedValue([]);
  const stock = new MongooseStockUnitOfWork();

  await stock.listMovementsForEvent(eventId.toHexString(), 2, after.toHexString(), 'activity');
  await stock.listMovementsForEvent(eventId.toHexString(), 2);

  expect(find).toHaveBeenNthCalledWith(1, {
    eventId, _id: { $gt: after },
    $nor: [{ operation: { $in: ['LOAD', 'UNLOAD', 'RECONCILIATION'] }, tripId: { $exists: true } }]
  });
  expect(find).toHaveBeenNthCalledWith(2, { eventId });
  expect(limit).toHaveBeenNthCalledWith(1, 3);
});
