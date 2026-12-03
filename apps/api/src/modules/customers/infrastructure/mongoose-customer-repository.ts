import { Types, type ClientSession } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import type { CustomerBillingLock, CustomerBillingProfileRepository, CustomerRepository } from '../application/customer-repository.js';
import type { Customer, CustomerPage, NewCustomer } from '../domain/customer.js';
import { CustomerModel } from './customer-model.js';

interface CustomerRow {
  _id: Types.ObjectId;
  name: string;
  billingEmail?: string;
  phone?: string;
  billingAddress?: string;
}

function toCustomer(row: CustomerRow): Customer {
  return {
    id: row._id.toHexString(),
    name: row.name,
    ...(row.billingEmail ? { billingEmail: row.billingEmail } : {}),
    ...(row.phone ? { phone: row.phone } : {}),
    ...(row.billingAddress ? { billingAddress: row.billingAddress } : {})
  };
}

export class MongooseCustomerRepository implements CustomerRepository, CustomerBillingProfileRepository, CustomerBillingLock<ClientSession> {
  async create(customer: NewCustomer): Promise<Customer> {
    const row = await CustomerModel.create(customer);
    return toCustomer({
      _id: row._id,
      name: row.name,
      ...(row.billingEmail ? { billingEmail: row.billingEmail } : {}),
      ...(row.phone ? { phone: row.phone } : {}),
      ...(row.billingAddress ? { billingAddress: row.billingAddress } : {})
    });
  }

  async find(id: string): Promise<Customer | null> {
    const row = await CustomerModel.findById(new Types.ObjectId(id)).lean<CustomerRow>().exec();
    return row ? toCustomer(row) : null;
  }

  async replaceUnlocked(id: string, customer: NewCustomer, actorClerkUserId: string): Promise<Customer | null> {
    const row = await CustomerModel.findOneAndUpdate(
      { _id: new Types.ObjectId(id), billingLocked: { $ne: true } },
      {
        $set: { ...customer, lastUpdatedByClerkUserId: actorClerkUserId },
        $unset: {
          ...(!customer.billingEmail ? { billingEmail: 1 } : {}),
          ...(!customer.billingAddress ? { billingAddress: 1 } : {})
        }
      },
      { new: true, runValidators: true }
    ).lean<CustomerRow>().exec();
    return row ? toCustomer(row) : null;
  }

  async lockBillingDetails(id: string, session: ClientSession): Promise<void> {
    const result = await CustomerModel.updateOne(
      { _id: new Types.ObjectId(id) }, { $set: { billingLocked: true } }, { session, timestamps: false }
    ).exec();
    if (result.matchedCount === 0) throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
  }

  async list(limit: number, after?: string, search?: string): Promise<CustomerPage> {
    const literalSearch = search?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = literalSearch ? new RegExp(literalSearch, 'i') : undefined;
    const filter = {
      ...(after ? { _id: { $gt: new Types.ObjectId(after) } } : {}),
      ...(match ? { $or: [{ name: match }, { billingEmail: match }, { phone: match }] } : {})
    };
    const rows = await CustomerModel.find(filter).sort({ _id: 1 }).limit(limit + 1).lean<CustomerRow[]>().exec();
    const hasMore = rows.length > limit;
    const customers = rows.slice(0, limit).map(toCustomer);
    return { customers, nextCursor: hasMore ? customers.at(-1)?.id ?? null : null };
  }
}
