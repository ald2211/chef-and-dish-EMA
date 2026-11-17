import type { Customer, CustomerPage, NewCustomer } from '../domain/customer.js';

export interface CustomerRepository {
  create(customer: NewCustomer): Promise<Customer>;
  find(id: string): Promise<Customer | null>;
  list(limit: number, after?: string): Promise<CustomerPage>;
}
