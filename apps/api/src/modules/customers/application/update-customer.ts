import { AppError } from '../../../shared/errors/app-error.js';
import type { Customer, NewCustomer } from '../domain/customer.js';
import type { CustomerBillingProfileRepository, CustomerInvoiceReader } from './customer-repository.js';

export async function updateCustomer(
  id: string, profile: NewCustomer, actorClerkUserId: string,
  customers: CustomerBillingProfileRepository, invoices: CustomerInvoiceReader
): Promise<Customer> {
  // Older issued invoices predate the lock marker on customer records.
  const issued = await invoices.findIssuedCustomerIds([id]);
  if (issued.length === 0) {
    const updated = await customers.replaceUnlocked(id, profile, actorClerkUserId);
    if (updated) return updated;
    if (!await customers.find(id)) throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
  }
  throw new AppError(409, 'CUSTOMER_BILLING_LOCKED', 'Billing details are locked because this customer has an issued invoice.');
}
