import type { CustomerPage } from '../domain/customer.js';
import type { CustomerRepository } from './customer-repository.js';

export function listCustomers(limit: number, after: string | undefined, customers: CustomerRepository, search?: string): Promise<CustomerPage> {
  return customers.list(limit, after, search);
}
