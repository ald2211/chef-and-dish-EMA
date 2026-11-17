export interface InvoiceLineRequest {
  description: string;
  quantity: number;
  unitRateMinor: number;
  discountRateBps: number;
  shortageSource?: { itemId: string; locationId: string };
}

export interface InvoiceLine extends InvoiceLineRequest {
  lineSubtotalMinor: number;
  discountMinor: number;
}

export interface Invoice {
  id: string;
  customerId: string;
  eventId?: string;
  currency: 'INR';
  status: 'DRAFT' | 'ISSUED';
  lines: InvoiceLine[];
  subtotalMinor: number;
  discountMinor: number;
  taxRateBps: number;
  taxMinor: number;
  totalMinor: number;
  invoiceNumber?: string;
  createdByClerkUserId: string;
  issuedByClerkUserId?: string;
  createdAt: string;
  issuedAt?: string;
}

export interface NewInvoice {
  customerId: string;
  eventId?: string;
  lines: InvoiceLine[];
  subtotalMinor: number;
  discountMinor: number;
  taxRateBps: number;
  taxMinor: number;
  totalMinor: number;
  createdByClerkUserId: string;
}
