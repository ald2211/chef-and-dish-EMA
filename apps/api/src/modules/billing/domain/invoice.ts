export type InvoiceLineRequest = {
  description: string;
  quantity: number;
  discountRateBps: number;
  shortageSource?: { itemId: string; locationId: string };
} & ({ linePriceMinor: number; unitRateMinor?: never } | { unitRateMinor: number; linePriceMinor?: never });

export type InvoiceLine = InvoiceLineRequest & {
  lineSubtotalMinor: number;
  discountMinor: number;
};

export interface Invoice {
  id: string;
  customerId: string;
  eventId?: string;
  currency: 'INR';
  status: 'DRAFT' | 'ISSUED';
  lines: InvoiceLine[];
  subtotalMinor: number;
  discountMinor: number;
  invoiceDiscountRateBps?: number;
  taxRateBps: number;
  taxMinor: number;
  totalMinor: number;
  paidMinor: number;
  creditedMinor: number;
  dueMinor: number;
  paymentStatus: 'NOT_PAYABLE' | 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'CREDITED';
  invoiceNumber?: string;
  createdByClerkUserId: string;
  issuedByClerkUserId?: string;
  createdAt: string;
  issuedAt?: string;
  lastUpdatedByClerkUserId?: string;
  updatedAt?: string;
}

export interface NewInvoice {
  customerId: string;
  eventId?: string;
  lines: InvoiceLine[];
  subtotalMinor: number;
  discountMinor: number;
  invoiceDiscountRateBps?: number;
  taxRateBps: number;
  taxMinor: number;
  totalMinor: number;
  createdByClerkUserId: string;
}

export interface InvoicePayment {
  id: string;
  invoiceId: string;
  eventId?: string;
  idempotencyKey: string;
  amountMinor: number;
  paymentMethod: string;
  reference?: string;
  recordedByClerkUserId: string;
  createdAt: string;
}

export interface InvoiceCreditNote {
  id: string;
  invoiceId: string;
  creditNoteNumber: string;
  idempotencyKey: string;
  amountMinor: number;
  reason: string;
  recordedByClerkUserId: string;
  createdAt: string;
}

export interface CreditNotePage {
  creditNotes: InvoiceCreditNote[];
  nextCursor: string | null;
}

export interface PaymentPage {
  payments: InvoicePayment[];
  nextCursor: string | null;
}

export interface InvoicePage {
  invoices: Invoice[];
  nextCursor: string | null;
}

export interface InvoiceFinancialSummary {
  currency: 'INR';
  issuedCount: number;
  totalMinor: number;
  paidMinor: number;
  creditedMinor: number;
  dueMinor: number;
}
