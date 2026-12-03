import mongoose, { Types } from 'mongoose';
import { afterEach, expect, it, vi } from 'vitest';
import { CustomerModel } from './customer-model.js';
import { MongooseCustomerRepository } from './mongoose-customer-repository.js';

afterEach(() => vi.restoreAllMocks());

it('matches literal customer text within the cursor window', async () => {
  const cursor = new Types.ObjectId();
  const find = vi.spyOn(CustomerModel, 'find');
  vi.spyOn(mongoose.Query.prototype, 'exec').mockResolvedValueOnce([]);
  await expect(new MongooseCustomerRepository().list(50, cursor.toHexString(), 'Hall (+91)'))
    .resolves.toEqual({ customers: [], nextCursor: null });
  const match = /Hall \(\+91\)/i;
  expect(find).toHaveBeenCalledWith({
    _id: { $gt: cursor },
    $or: [{ name: match }, { billingEmail: match }, { phone: match }]
  });
});
