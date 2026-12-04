import { model, Schema } from 'mongoose';
import type { Types } from 'mongoose';

interface InvoiceShortageSourceDocument {
  itemId: Types.ObjectId;
  locationId: Types.ObjectId;
}

interface InvoiceLineDocument {
  description: string;
  quantity: number;
  unitRateMinor?: number;
  linePriceMinor?: number;
  discountRateBps: number;
  lineSubtotalMinor: number;
  discountMinor: number;
  shortageSource?: InvoiceShortageSourceDocument;
}

interface InvoiceDocument {
  customerId: Types.ObjectId;
  eventId?: Types.ObjectId;
  currency: 'INR';
  status: 'DRAFT' | 'ISSUED';
  lines: InvoiceLineDocument[];
  subtotalMinor: number;
  discountMinor: number;
  invoiceDiscountRateBps?: number;
  taxRateBps: number;
  taxMinor: number;
  totalMinor: number;
  paidMinor: number;
  creditedMinor?: number;
  invoiceNumber?: string;
  finalizationIdempotencyKey?: string;
  createdByClerkUserId: string;
  issuedByClerkUserId?: string;
  createdAt: Date;
  issuedAt?: Date;
  lastUpdatedByClerkUserId?: string;
  updatedAt?: Date;
}

const shortageSourceSchema = new Schema<InvoiceShortageSourceDocument>({
  itemId: { type: Schema.Types.ObjectId, required: true },
  locationId: { type: Schema.Types.ObjectId, required: true }
}, { _id: false, strict: 'throw' });

const invoiceLineSchema = new Schema<InvoiceLineDocument>({
  description: { type: String, required: true, trim: true, maxlength: 240 },
  quantity: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  unitRateMinor: { type: Number, min: 0, validate: Number.isSafeInteger },
  linePriceMinor: { type: Number, min: 0, validate: Number.isSafeInteger },
  discountRateBps: { type: Number, required: true, min: 0, max: 10000, validate: Number.isSafeInteger },
  lineSubtotalMinor: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  discountMinor: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  shortageSource: { type: shortageSourceSchema }
}, { _id: false, strict: 'throw' });

const invoiceSchema = new Schema<InvoiceDocument>({
  customerId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  eventId: { type: Schema.Types.ObjectId, immutable: true },
  currency: { type: String, required: true, enum: ['INR'], immutable: true },
  status: { type: String, required: true, enum: ['DRAFT', 'ISSUED'], default: 'DRAFT' },
  lines: { type: [invoiceLineSchema], required: true, immutable: true },
  subtotalMinor: { type: Number, required: true, min: 0, validate: Number.isSafeInteger, immutable: true },
  discountMinor: { type: Number, required: true, min: 0, validate: Number.isSafeInteger, immutable: true },
  invoiceDiscountRateBps: { type: Number, min: 0, max: 10000, validate: Number.isSafeInteger, immutable: true },
  taxRateBps: { type: Number, required: true, min: 0, max: 10000, validate: Number.isSafeInteger, immutable: true },
  taxMinor: { type: Number, required: true, min: 0, validate: Number.isSafeInteger, immutable: true },
  totalMinor: { type: Number, required: true, min: 0, validate: Number.isSafeInteger, immutable: true },
  paidMinor: { type: Number, required: true, min: 0, validate: Number.isSafeInteger, default: 0 },
  creditedMinor: { type: Number, required: true, min: 0, validate: Number.isSafeInteger, default: 0 },
  invoiceNumber: { type: String },
  finalizationIdempotencyKey: { type: String },
  createdByClerkUserId: { type: String, required: true, immutable: true },
  issuedByClerkUserId: { type: String },
  createdAt: { type: Date, required: true, immutable: true },
  issuedAt: { type: Date },
  lastUpdatedByClerkUserId: { type: String },
  updatedAt: { type: Date }
}, { versionKey: false, strict: 'throw' });

invoiceSchema.index({ finalizationIdempotencyKey: 1 }, { unique: true, sparse: true });
invoiceSchema.index({ customerId: 1, createdAt: -1 });
invoiceSchema.index({ eventId: 1, _id: 1 });
invoiceSchema.index(
  { eventId: 1, 'lines.shortageSource.itemId': 1, 'lines.shortageSource.locationId': 1 },
  { unique: true, partialFilterExpression: { status: 'ISSUED', 'lines.shortageSource.itemId': { $exists: true } } }
);

interface InvoiceSequenceDocument {
  year: number;
  value: number;
}

const invoiceSequenceSchema = new Schema<InvoiceSequenceDocument>({
  year: { type: Number, required: true, unique: true },
  value: { type: Number, required: true, min: 0 }
}, { versionKey: false });

export const InvoiceModel = model<InvoiceDocument>('Invoice', invoiceSchema);
export const InvoiceSequenceModel = model<InvoiceSequenceDocument>('InvoiceSequence', invoiceSequenceSchema);

interface InvoiceCreditNoteDocument {
  invoiceId: Types.ObjectId;
  creditNoteNumber: string;
  idempotencyKey: string;
  amountMinor: number;
  reason: string;
  recordedByClerkUserId: string;
  createdAt: Date;
}

const invoiceCreditNoteSchema = new Schema<InvoiceCreditNoteDocument>({
  invoiceId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  creditNoteNumber: { type: String, required: true, immutable: true },
  idempotencyKey: { type: String, required: true, immutable: true },
  amountMinor: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  reason: { type: String, required: true, trim: true, maxlength: 240, immutable: true },
  recordedByClerkUserId: { type: String, required: true, immutable: true },
  createdAt: { type: Date, required: true, immutable: true }
}, { versionKey: false, strict: 'throw' });
invoiceCreditNoteSchema.index({ idempotencyKey: 1 }, { unique: true });
invoiceCreditNoteSchema.index({ creditNoteNumber: 1 }, { unique: true });
invoiceCreditNoteSchema.index({ invoiceId: 1, _id: 1 });
invoiceCreditNoteSchema.index({ createdAt: 1 });
export const InvoiceCreditNoteModel = model<InvoiceCreditNoteDocument>('InvoiceCreditNote', invoiceCreditNoteSchema);

interface CreditNoteSequenceDocument { year: number; value: number }
const creditNoteSequenceSchema = new Schema<CreditNoteSequenceDocument>({
  year: { type: Number, required: true, unique: true },
  value: { type: Number, required: true, min: 0 }
}, { versionKey: false });
export const CreditNoteSequenceModel = model<CreditNoteSequenceDocument>('CreditNoteSequence', creditNoteSequenceSchema);

interface InvoicePaymentDocument {
  invoiceId: Types.ObjectId;
  eventId?: Types.ObjectId;
  idempotencyKey: string;
  amountMinor: number;
  paymentMethod: string;
  reference?: string;
  recordedByClerkUserId: string;
  createdAt: Date;
}

const invoicePaymentSchema = new Schema<InvoicePaymentDocument>({
  invoiceId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  eventId: { type: Schema.Types.ObjectId, immutable: true },
  idempotencyKey: { type: String, required: true, unique: true, immutable: true },
  amountMinor: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  paymentMethod: { type: String, required: true, trim: true, uppercase: true, maxlength: 32, immutable: true },
  reference: { type: String, trim: true, maxlength: 120, immutable: true },
  recordedByClerkUserId: { type: String, required: true, immutable: true },
  createdAt: { type: Date, required: true, immutable: true }
}, { versionKey: false, strict: 'throw' });

invoicePaymentSchema.index({ invoiceId: 1, _id: 1 });
invoicePaymentSchema.index({ eventId: 1, _id: 1 });
invoicePaymentSchema.index({ createdAt: 1 });

export const InvoicePaymentModel = model<InvoicePaymentDocument>('InvoicePayment', invoicePaymentSchema);
