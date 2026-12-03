import type { Customer, CustomerPage, NewCustomer } from '../domain/customer.js';

export interface CustomerRepository {
  create(customer: NewCustomer): Promise<Customer>;
  find(id: string): Promise<Customer | null>;
  list(limit: number, after?: string, search?: string): Promise<CustomerPage>;
}

export interface CustomerBillingProfileRepository {
  replaceUnlocked(id: string, customer: NewCustomer, actorClerkUserId: string): Promise<Customer | null>;
  find(id: string): Promise<Customer | null>;
}

export interface CustomerBillingLock<Transaction> {
  lockBillingDetails(id: string, transaction: Transaction): Promise<void>;
}

export interface CustomerInvoiceReader {
  findIssuedCustomerIds(customerIds: string[]): Promise<string[]>;
}
