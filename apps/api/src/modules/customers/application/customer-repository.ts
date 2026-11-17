import type { Customer, CustomerPage, NewCustomer } from '../domain/customer.js';

export interface CustomerRepository {
  create(customer: NewCustomer): Promise<Customer>;
  list(limit: number, after?: string): Promise<CustomerPage>;
}
