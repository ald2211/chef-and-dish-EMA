import mongoose, { Types } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import type { Invoice, NewInvoice } from '../domain/invoice.js';
import type { InvoiceRepository } from '../application/invoice-repository.js';
import { InvoiceModel, InvoiceSequenceModel } from './invoice-model.js';

interface InvoiceRow {
  _id: Types.ObjectId;
  customerId: Types.ObjectId;
  eventId?: Types.ObjectId;
  currency: 'INR';
  status: 'DRAFT' | 'ISSUED';
  lines: Array<{
    description: string;
    quantity: number;
    unitRateMinor: number;
    discountRateBps: number;
    lineSubtotalMinor: number;
    discountMinor: number;
    shortageSource?: { itemId: Types.ObjectId; locationId: Types.ObjectId };
  }>;
  subtotalMinor: number;
  discountMinor: number;
  taxRateBps: number;
  taxMinor: number;
  totalMinor: number;
  invoiceNumber?: string;
  finalizationIdempotencyKey?: string;
  createdByClerkUserId: string;
  issuedByClerkUserId?: string;
  createdAt: Date;
  issuedAt?: Date;
}

function toInvoice(row: InvoiceRow): Invoice {
  return {
    id: row._id.toHexString(),
    customerId: row.customerId.toHexString(),
    ...(row.eventId ? { eventId: row.eventId.toHexString() } : {}),
    currency: row.currency,
    status: row.status,
    lines: row.lines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unitRateMinor: line.unitRateMinor,
      discountRateBps: line.discountRateBps,
      lineSubtotalMinor: line.lineSubtotalMinor,
      discountMinor: line.discountMinor,
      ...(line.shortageSource ? { shortageSource: {
        itemId: line.shortageSource.itemId.toHexString(),
        locationId: line.shortageSource.locationId.toHexString()
      } } : {})
    })),
    subtotalMinor: row.subtotalMinor,
    discountMinor: row.discountMinor,
    taxRateBps: row.taxRateBps,
    taxMinor: row.taxMinor,
    totalMinor: row.totalMinor,
    ...(row.invoiceNumber ? { invoiceNumber: row.invoiceNumber } : {}),
    createdByClerkUserId: row.createdByClerkUserId,
    ...(row.issuedByClerkUserId ? { issuedByClerkUserId: row.issuedByClerkUserId } : {}),
    createdAt: row.createdAt.toISOString(),
    ...(row.issuedAt ? { issuedAt: row.issuedAt.toISOString() } : {})
  };
}

function isDuplicateKeyError(error: unknown): error is { code: number; keyPattern?: Record<string, unknown> } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

export class MongooseInvoiceRepository implements InvoiceRepository {
  async createDraft(invoice: NewInvoice): Promise<Invoice> {
    const [row] = await InvoiceModel.create([{
      ...invoice,
      customerId: new Types.ObjectId(invoice.customerId),
      ...(invoice.eventId ? { eventId: new Types.ObjectId(invoice.eventId) } : {}),
      lines: invoice.lines.map((line) => ({
        ...line,
        ...(line.shortageSource ? { shortageSource: {
          itemId: new Types.ObjectId(line.shortageSource.itemId),
          locationId: new Types.ObjectId(line.shortageSource.locationId)
        } } : {})
      })),
      currency: 'INR',
      status: 'DRAFT',
      createdAt: new Date()
    }]);
    if (!row) throw new AppError(500, 'INVOICE_WRITE_FAILED', 'Invoice draft could not be recorded.');
    return toInvoice({
      _id: row._id,
      customerId: row.customerId,
      ...(row.eventId ? { eventId: row.eventId } : {}),
      currency: row.currency,
      status: row.status,
      lines: row.lines.map((line) => ({
        description: line.description,
        quantity: line.quantity,
        unitRateMinor: line.unitRateMinor,
        discountRateBps: line.discountRateBps,
        lineSubtotalMinor: line.lineSubtotalMinor,
        discountMinor: line.discountMinor,
        ...(line.shortageSource ? { shortageSource: line.shortageSource } : {})
      })),
      subtotalMinor: row.subtotalMinor,
      discountMinor: row.discountMinor,
      taxRateBps: row.taxRateBps,
      taxMinor: row.taxMinor,
      totalMinor: row.totalMinor,
      createdByClerkUserId: row.createdByClerkUserId,
      createdAt: row.createdAt
    });
  }

  async findById(id: string): Promise<Invoice | null> {
    const row = await InvoiceModel.findById(new Types.ObjectId(id)).lean<InvoiceRow>().exec();
    return row ? toInvoice(row) : null;
  }

  async findByFinalizationKey(key: string): Promise<Invoice | null> {
    const row = await InvoiceModel.findOne({ finalizationIdempotencyKey: key }).lean<InvoiceRow>().exec();
    return row ? toInvoice(row) : null;
  }

  async issue(id: string, key: string, actorClerkUserId: string): Promise<Invoice> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const session = await mongoose.startSession();
      try {
        let issued: Invoice | null = null;
        await session.withTransaction(async () => {
          const row = await InvoiceModel.findOne({ _id: new Types.ObjectId(id), status: 'DRAFT' })
            .session(session).lean<InvoiceRow>().exec();
          if (!row) throw new AppError(409, 'INVOICE_ALREADY_ISSUED', 'Invoice is no longer a draft.');
          const issuedAt = new Date();
          const year = issuedAt.getUTCFullYear();
          const sequence = await InvoiceSequenceModel.findOneAndUpdate(
            { year }, { $inc: { value: 1 }, $setOnInsert: { year } },
            { upsert: true, new: true, session, setDefaultsOnInsert: true }
          ).lean<{ year: number; value: number }>().exec();
          if (!sequence) throw new AppError(500, 'INVOICE_NUMBER_FAILED', 'Invoice number could not be assigned.');
          const invoiceNumber = `INV-${year}-${String(sequence.value).padStart(6, '0')}`;
          const updated = await InvoiceModel.findOneAndUpdate(
            { _id: row._id, status: 'DRAFT' },
            { $set: { status: 'ISSUED', invoiceNumber, finalizationIdempotencyKey: key, issuedByClerkUserId: actorClerkUserId, issuedAt } },
            { new: true, runValidators: true, session }
          ).lean<InvoiceRow>().exec();
          if (!updated) throw new AppError(409, 'INVOICE_ALREADY_ISSUED', 'Invoice is no longer a draft.');
          issued = toInvoice(updated);
        });
        if (!issued) throw new AppError(500, 'INVOICE_WRITE_FAILED', 'Invoice could not be issued.');
        return issued;
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        const existing = await this.findByFinalizationKey(key);
        if (existing?.id === id) return existing;
        if (existing) throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'This idempotency key was used for another request.');
        if (error.keyPattern && 'year' in error.keyPattern) continue;
        if (error.keyPattern && 'lines.shortageSource.itemId' in error.keyPattern) {
          throw new AppError(409, 'SHORTAGE_ALREADY_INVOICED', 'This confirmed shortage is already on an issued invoice.');
        }
        throw new AppError(409, 'INVOICE_ALREADY_ISSUED', 'Invoice could not be issued with this request.');
      } finally {
        await session.endSession();
      }
    }
    throw new AppError(503, 'INVOICE_NUMBER_BUSY', 'Invoice numbering is temporarily busy. Please retry with the same idempotency key.');
  }
}
