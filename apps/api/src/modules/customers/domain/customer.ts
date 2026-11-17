export interface Customer {
  id: string;
  name: string;
  billingEmail?: string;
  phone?: string;
  billingAddress?: string;
}

export type NewCustomer = Omit<Customer, 'id'>;

export interface CustomerPage {
  customers: Customer[];
  nextCursor: string | null;
}
