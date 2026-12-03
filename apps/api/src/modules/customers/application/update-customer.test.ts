import { describe, expect, it, vi } from 'vitest';
import { updateCustomer } from './update-customer.js';

const id = '64b000000000000000000009';
const actor = 'admin';
const profile = { name: 'Riverside Catering', phone: '+442079460958' };
const record = { id, ...profile };

function fixture() {
  return {
    customers: {
      find: vi.fn<() => Promise<typeof record | null>>().mockResolvedValue(record),
      replaceUnlocked: vi.fn<() => Promise<typeof record | null>>().mockResolvedValue(record)
    },
    invoices: { findIssuedCustomerIds: vi.fn<() => Promise<string[]>>().mockResolvedValue([]) }
  };
}

describe('updating billing details', () => {
  it('replaces the profile and records who changed it when there are no issued invoices', async () => {
    const { customers, invoices } = fixture();
    await expect(updateCustomer(id, profile, actor, customers, invoices)).resolves.toEqual(record);
    expect(invoices.findIssuedCustomerIds).toHaveBeenCalledWith([id]);
    expect(customers.replaceUnlocked).toHaveBeenCalledWith(id, profile, actor);
  });

  it('protects customers with older issued invoices that have no profile lock marker', async () => {
    const { customers, invoices } = fixture();
    invoices.findIssuedCustomerIds.mockResolvedValue([id]);
    await expect(updateCustomer(id, profile, actor, customers, invoices)).rejects.toMatchObject({ code: 'CUSTOMER_BILLING_LOCKED' });
    expect(customers.replaceUnlocked).not.toHaveBeenCalled();
  });

  it('reports a conflict if issuance locks the profile after the issued-invoice lookup', async () => {
    const { customers, invoices } = fixture();
    customers.replaceUnlocked.mockResolvedValue(null);
    await expect(updateCustomer(id, profile, actor, customers, invoices)).rejects.toMatchObject({ code: 'CUSTOMER_BILLING_LOCKED' });
  });

  it('reports a missing customer when there is no profile to update', async () => {
    const { customers, invoices } = fixture();
    customers.replaceUnlocked.mockResolvedValue(null);
    customers.find.mockResolvedValue(null);
    await expect(updateCustomer(id, profile, actor, customers, invoices)).rejects.toMatchObject({ code: 'CUSTOMER_NOT_FOUND' });
  });
});
