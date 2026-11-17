import type { Customer, NewCustomer } from '../domain/customer.js';
import type { CustomerRepository } from './customer-repository.js';

export function createCustomer(customer: NewCustomer, customers: CustomerRepository): Promise<Customer> {
  return customers.create(customer);
}
