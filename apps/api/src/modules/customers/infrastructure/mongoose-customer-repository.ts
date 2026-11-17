import { Types } from 'mongoose';
import type { CustomerRepository } from '../application/customer-repository.js';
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

export class MongooseCustomerRepository implements CustomerRepository {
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

  async list(limit: number, after?: string): Promise<CustomerPage> {
    const filter = after ? { _id: { $gt: new Types.ObjectId(after) } } : {};
    const rows = await CustomerModel.find(filter).sort({ _id: 1 }).limit(limit + 1).lean<CustomerRow[]>().exec();
    const hasMore = rows.length > limit;
    const customers = rows.slice(0, limit).map(toCustomer);
    return { customers, nextCursor: hasMore ? customers.at(-1)?.id ?? null : null };
  }
}
