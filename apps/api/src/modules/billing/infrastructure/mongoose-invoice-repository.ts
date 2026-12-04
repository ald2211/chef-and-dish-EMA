import mongoose, { Types, type ClientSession } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';
import { decimalToSafeInteger } from '../../../shared/numbers/decimal-to-safe-integer.js';
import type { CustomerBillingLock, CustomerInvoiceReader } from '../../customers/application/customer-repository.js';
import { MongooseCustomerRepository } from '../../customers/infrastructure/mongoose-customer-repository.js';
import type { Invoice, InvoiceCreditNote, InvoiceFinancialSummary, InvoicePage, NewInvoice } from '../domain/invoice.js';
import type { CreditNotePage, InvoicePayment, PaymentPage } from '../domain/invoice.js';
import type { InvoiceListFilter, InvoiceRepository, NewInvoiceCreditNote, NewInvoicePayment } from '../application/invoice-repository.js';
import { CreditNoteSequenceModel, InvoiceCreditNoteModel, InvoiceModel, InvoicePaymentModel, InvoiceSequenceModel } from './invoice-model.js';

interface InvoiceRow {
  _id: Types.ObjectId;
  customerId: Types.ObjectId;
  eventId?: Types.ObjectId;
  currency: 'INR';
  status: 'DRAFT' | 'ISSUED';
  lines: Array<{
    description: string;
    quantity: number;
    unitRateMinor?: number;
    linePriceMinor?: number;
    discountRateBps: number;
    lineSubtotalMinor: number;
    discountMinor: number;
    shortageSource?: { itemId: Types.ObjectId; locationId: Types.ObjectId };
  }>;
  subtotalMinor: number;
  discountMinor: number;
  invoiceDiscountRateBps?: number;
  taxRateBps: number;
  taxMinor: number;
  totalMinor: number;
  paidMinor?: number;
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

interface PaymentRow {
  _id: Types.ObjectId;
  invoiceId: Types.ObjectId;
  eventId?: Types.ObjectId;
  idempotencyKey: string;
  amountMinor: number;
  paymentMethod: string;
  reference?: string;
  recordedByClerkUserId: string;
  createdAt: Date;
}

function toInvoice(row: InvoiceRow): Invoice {
  const paidMinor = row.paidMinor ?? 0;
  const creditedMinor = row.creditedMinor ?? 0;
  const dueMinor = row.totalMinor - paidMinor - creditedMinor;
  return {
    id: row._id.toHexString(),
    customerId: row.customerId.toHexString(),
    ...(row.eventId ? { eventId: row.eventId.toHexString() } : {}),
    currency: row.currency,
    status: row.status,
    lines: row.lines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      ...(line.unitRateMinor === undefined
        ? { linePriceMinor: line.linePriceMinor ?? line.lineSubtotalMinor + line.discountMinor }
        : { unitRateMinor: line.unitRateMinor }),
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
    ...(row.invoiceDiscountRateBps !== undefined ? { invoiceDiscountRateBps: row.invoiceDiscountRateBps } : {}),
    taxRateBps: row.taxRateBps,
    taxMinor: row.taxMinor,
    totalMinor: row.totalMinor,
    paidMinor,
    creditedMinor,
    dueMinor,
    paymentStatus: row.status === 'DRAFT'
      ? 'NOT_PAYABLE'
      : dueMinor === 0 ? creditedMinor > 0 ? 'CREDITED' : 'PAID' : paidMinor === 0 ? 'UNPAID' : 'PARTIALLY_PAID',
    ...(row.invoiceNumber ? { invoiceNumber: row.invoiceNumber } : {}),
    createdByClerkUserId: row.createdByClerkUserId,
    ...(row.issuedByClerkUserId ? { issuedByClerkUserId: row.issuedByClerkUserId } : {}),
    ...(row.lastUpdatedByClerkUserId ? { lastUpdatedByClerkUserId: row.lastUpdatedByClerkUserId } : {}),
    createdAt: row.createdAt.toISOString(),
    ...(row.issuedAt ? { issuedAt: row.issuedAt.toISOString() } : {}),
    ...(row.updatedAt ? { updatedAt: row.updatedAt.toISOString() } : {})
  };
}

function toCreditNote(row: { _id: Types.ObjectId; invoiceId: Types.ObjectId; creditNoteNumber: string; idempotencyKey: string; amountMinor: number; reason: string; recordedByClerkUserId: string; createdAt: Date }): InvoiceCreditNote {
  return { id: row._id.toHexString(), invoiceId: row.invoiceId.toHexString(), creditNoteNumber: row.creditNoteNumber, idempotencyKey: row.idempotencyKey, amountMinor: row.amountMinor, reason: row.reason, recordedByClerkUserId: row.recordedByClerkUserId, createdAt: row.createdAt.toISOString() };
}

function toPayment(row: PaymentRow): InvoicePayment {
  return {
    id: row._id.toHexString(),
    invoiceId: row.invoiceId.toHexString(),
    ...(row.eventId ? { eventId: row.eventId.toHexString() } : {}),
    idempotencyKey: row.idempotencyKey,
    amountMinor: row.amountMinor,
    paymentMethod: row.paymentMethod,
    ...(row.reference ? { reference: row.reference } : {}),
    recordedByClerkUserId: row.recordedByClerkUserId,
    createdAt: row.createdAt.toISOString()
  };
}

function isDuplicateKeyError(error: unknown): error is { code: number; keyPattern?: Record<string, unknown> } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

export class MongooseInvoiceRepository implements InvoiceRepository, CustomerInvoiceReader {
  async readDashboardCashActivity(start: Date, through: Date, timeZone: string) {
    const pipeline = [
      { $match: { createdAt: { $gte: start, $lte: through } } },
      { $group: {
        _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: timeZone } },
        amountMinor: { $sum: { $toDecimal: '$amountMinor' } }
      } }
    ];
    type AmountRow = { _id: string; amountMinor: Types.Decimal128 };
    const [payments, waivers] = await Promise.all([
      InvoicePaymentModel.aggregate<AmountRow>(pipeline).exec(),
      InvoiceCreditNoteModel.aggregate<AmountRow>(pipeline).exec()
    ]);
    const toDailyAmounts = (rows: AmountRow[]) => rows.map(({ _id, amountMinor }) => ({
      day: _id, amountMinor: decimalToSafeInteger(amountMinor.toString(), 'Dashboard cash amount exceeds the safe integer range.')
    }));
    return { payments: toDailyAmounts(payments), waivers: toDailyAmounts(waivers) };
  }

  constructor(private readonly customerBilling: CustomerBillingLock<ClientSession> = new MongooseCustomerRepository()) {}

  async findIssuedCustomerIds(customerIds: string[]): Promise<string[]> {
    if (customerIds.length === 0) return [];
    const issued = await InvoiceModel.distinct('customerId', {
      customerId: { $in: customerIds.map((id) => new Types.ObjectId(id)) }, status: 'ISSUED'
    }).exec();
    return issued.map((id) => id.toHexString());
  }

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
      createdAt: new Date(),
      updatedAt: new Date()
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
        ...(line.linePriceMinor === undefined ? {} : { linePriceMinor: line.linePriceMinor }),
        ...(line.unitRateMinor === undefined ? {} : { unitRateMinor: line.unitRateMinor }),
        discountRateBps: line.discountRateBps,
        lineSubtotalMinor: line.lineSubtotalMinor,
        discountMinor: line.discountMinor,
        ...(line.shortageSource ? { shortageSource: line.shortageSource } : {})
      })),
      subtotalMinor: row.subtotalMinor,
      discountMinor: row.discountMinor,
      ...(row.invoiceDiscountRateBps !== undefined ? { invoiceDiscountRateBps: row.invoiceDiscountRateBps } : {}),
      taxRateBps: row.taxRateBps,
      taxMinor: row.taxMinor,
      totalMinor: row.totalMinor,
      paidMinor: row.paidMinor,
      createdByClerkUserId: row.createdByClerkUserId,
      createdAt: row.createdAt,
      ...(row.updatedAt ? { updatedAt: row.updatedAt } : {})
    });
  }

  async updateDraft(id: string, invoice: NewInvoice, actorClerkUserId: string, expectedUpdatedAt?: string): Promise<Invoice> {
    const currentTime = Date.now();
    const updatedAt = new Date(expectedUpdatedAt ? Math.max(currentTime, new Date(expectedUpdatedAt).getTime() + 1) : currentTime);
    const unset = {
      ...(!invoice.eventId ? { eventId: 1 } : {}),
      ...(invoice.invoiceDiscountRateBps === undefined ? { invoiceDiscountRateBps: 1 } : {})
    };
    const updated = await InvoiceModel.findOneAndUpdate(
      {
        _id: new Types.ObjectId(id), status: 'DRAFT',
        ...(expectedUpdatedAt ? { updatedAt: new Date(expectedUpdatedAt) } : { updatedAt: { $exists: false } })
      },
      {
        $set: {
          ...(invoice.eventId ? { eventId: new Types.ObjectId(invoice.eventId) } : {}),
          lines: invoice.lines.map((line) => ({
            ...line,
            ...(line.shortageSource ? { shortageSource: { itemId: new Types.ObjectId(line.shortageSource.itemId), locationId: new Types.ObjectId(line.shortageSource.locationId) } } : {})
          })),
          subtotalMinor: invoice.subtotalMinor,
          discountMinor: invoice.discountMinor,
          ...(invoice.invoiceDiscountRateBps !== undefined ? { invoiceDiscountRateBps: invoice.invoiceDiscountRateBps } : {}),
          taxRateBps: invoice.taxRateBps,
          taxMinor: invoice.taxMinor,
          totalMinor: invoice.totalMinor,
          lastUpdatedByClerkUserId: actorClerkUserId,
          updatedAt
        },
        ...(Object.keys(unset).length ? { $unset: unset } : {})
      },
      { new: true, runValidators: true, overwriteImmutable: true }
    ).lean<InvoiceRow>().exec();
    if (!updated) {
      const current = await this.findById(id);
      if (!current) throw new AppError(404, 'INVOICE_NOT_FOUND', 'Invoice not found.');
      if (current.status !== 'DRAFT') throw new AppError(409, 'INVOICE_NOT_DRAFT', 'Only draft invoices can be changed.');
      throw new AppError(409, 'INVOICE_DRAFT_CHANGED', 'This draft changed while you were editing it. Refresh the invoice and apply your changes again.');
    }
    return toInvoice(updated);
  }

  async findById(id: string): Promise<Invoice | null> {
    const row = await InvoiceModel.findById(new Types.ObjectId(id)).lean<InvoiceRow>().exec();
    return row ? toInvoice(row) : null;
  }

  async findByFinalizationKey(key: string): Promise<Invoice | null> {
    const row = await InvoiceModel.findOne({ finalizationIdempotencyKey: key }).lean<InvoiceRow>().exec();
    return row ? toInvoice(row) : null;
  }

  async findPaymentByIdempotencyKey(key: string): Promise<InvoicePayment | null> {
    const row = await InvoicePaymentModel.findOne({ idempotencyKey: key }).lean<PaymentRow>().exec();
    return row ? toPayment(row) : null;
  }

  async recordPayment(payment: NewInvoicePayment): Promise<{ payment: InvoicePayment; invoice: Invoice }> {
    const session = await mongoose.startSession();
    try {
      let result: { payment: InvoicePayment; invoice: Invoice } | null = null;
      await session.withTransaction(async () => {
        const duplicate = await InvoicePaymentModel.findOne({ idempotencyKey: payment.idempotencyKey })
          .session(session).lean<PaymentRow>().exec();
        if (duplicate) throw new AppError(409, 'PAYMENT_ALREADY_RECORDED', 'This payment idempotency key was already recorded.');

        const invoice = await InvoiceModel.findById(new Types.ObjectId(payment.invoiceId))
          .session(session).lean<InvoiceRow>().exec();
        if (!invoice) throw new AppError(404, 'INVOICE_NOT_FOUND', 'Invoice not found.');
        if (invoice.status !== 'ISSUED') throw new AppError(409, 'INVOICE_NOT_ISSUED', 'Payments can only be recorded for issued invoices.');
        const paidMinor = invoice.paidMinor ?? 0;
        const creditedMinor = invoice.creditedMinor ?? 0;
        const dueMinor = invoice.totalMinor - paidMinor - creditedMinor;
        if (payment.amountMinor > dueMinor) {
          throw new AppError(422, 'PAYMENT_EXCEEDS_BALANCE', 'Payment amount exceeds the invoice balance due.');
        }
        const updatedInvoice = await InvoiceModel.findOneAndUpdate(
          {
            _id: invoice._id,
            status: 'ISSUED',
            $and: [
              { $or: [{ paidMinor }, { paidMinor: { $exists: false } }] },
              { $or: [{ creditedMinor }, { creditedMinor: { $exists: false } }] }
            ]
          },
          { $inc: { paidMinor: payment.amountMinor } },
          { new: true, runValidators: true, session }
        ).lean<InvoiceRow>().exec();
        if (!updatedInvoice) throw new AppError(409, 'PAYMENT_BALANCE_CHANGED', 'Invoice balance changed; retry with a new idempotency key.');

        const [paymentRow] = await InvoicePaymentModel.create([{
          invoiceId: invoice._id,
          ...(invoice.eventId ? { eventId: invoice.eventId } : {}),
          idempotencyKey: payment.idempotencyKey,
          amountMinor: payment.amountMinor,
          paymentMethod: payment.paymentMethod,
          ...(payment.reference ? { reference: payment.reference } : {}),
          recordedByClerkUserId: payment.recordedByClerkUserId,
          createdAt: new Date()
        }], { session });
        if (!paymentRow) throw new AppError(500, 'PAYMENT_WRITE_FAILED', 'Payment could not be recorded.');
        result = {
          payment: toPayment({
            _id: paymentRow._id,
            invoiceId: paymentRow.invoiceId,
            ...(paymentRow.eventId ? { eventId: paymentRow.eventId } : {}),
            idempotencyKey: paymentRow.idempotencyKey,
            amountMinor: paymentRow.amountMinor,
            paymentMethod: paymentRow.paymentMethod,
            ...(paymentRow.reference ? { reference: paymentRow.reference } : {}),
            recordedByClerkUserId: paymentRow.recordedByClerkUserId,
            createdAt: paymentRow.createdAt
          }),
          invoice: toInvoice(updatedInvoice)
        };
      });
      if (!result) throw new AppError(500, 'PAYMENT_WRITE_FAILED', 'Payment could not be recorded.');
      return result;
    } finally {
      await session.endSession();
    }
  }

  async findCreditNoteByIdempotencyKey(key: string): Promise<InvoiceCreditNote | null> {
    const row = await InvoiceCreditNoteModel.findOne({ idempotencyKey: key }).lean().exec();
    return row ? toCreditNote(row) : null;
  }

  async recordCreditNote(input: NewInvoiceCreditNote): Promise<{ creditNote: InvoiceCreditNote; invoice: Invoice }> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const session = await mongoose.startSession();
      try {
        let result: { creditNote: InvoiceCreditNote; invoice: Invoice } | null = null;
        await session.withTransaction(async () => {
        const duplicate = await InvoiceCreditNoteModel.findOne({ idempotencyKey: input.idempotencyKey }).session(session).lean().exec();
        if (duplicate) throw new AppError(409, 'CREDIT_NOTE_ALREADY_RECORDED', 'This balance waiver request was already recorded.');
        const invoice = await InvoiceModel.findById(new Types.ObjectId(input.invoiceId)).session(session).lean<InvoiceRow>().exec();
        if (!invoice) throw new AppError(404, 'INVOICE_NOT_FOUND', 'Invoice not found.');
        if (invoice.status !== 'ISSUED') throw new AppError(409, 'INVOICE_NOT_ISSUED', 'Balances can only be waived on issued invoices.');
        const paidMinor = invoice.paidMinor ?? 0;
        const creditedMinor = invoice.creditedMinor ?? 0;
        const dueMinor = invoice.totalMinor - paidMinor - creditedMinor;
        if (input.amountMinor > dueMinor) throw new AppError(422, 'CREDIT_EXCEEDS_BALANCE', 'The amount to waive exceeds the balance due.');
        const updated = await InvoiceModel.findOneAndUpdate(
          {
            _id: invoice._id,
            status: 'ISSUED',
            $and: [
              { $or: [{ paidMinor }, { paidMinor: { $exists: false } }] },
              { $or: [{ creditedMinor }, { creditedMinor: { $exists: false } }] }
            ]
          },
          { $inc: { creditedMinor: input.amountMinor } },
          { new: true, runValidators: true, session }
        ).lean<InvoiceRow>().exec();
        if (!updated) throw new AppError(409, 'INVOICE_BALANCE_CHANGED', 'Invoice balance changed; refresh and retry with a new idempotency key.');
        const year = new Date().getUTCFullYear();
        const sequence = await CreditNoteSequenceModel.findOneAndUpdate(
          { year }, { $inc: { value: 1 }, $setOnInsert: { year } },
          { upsert: true, new: true, session, setDefaultsOnInsert: true }
        ).lean<{ year: number; value: number }>().exec();
        if (!sequence) throw new AppError(500, 'CREDIT_NOTE_NUMBER_FAILED', 'A reference could not be assigned to the balance waiver.');
        const [row] = await InvoiceCreditNoteModel.create([{
          invoiceId: invoice._id,
          creditNoteNumber: `CN-${year}-${String(sequence.value).padStart(6, '0')}`,
          idempotencyKey: input.idempotencyKey,
          amountMinor: input.amountMinor,
          reason: input.reason,
          recordedByClerkUserId: input.recordedByClerkUserId,
          createdAt: new Date()
        }], { session });
        if (!row) throw new AppError(500, 'CREDIT_NOTE_WRITE_FAILED', 'The balance waiver could not be recorded.');
        result = { creditNote: toCreditNote(row), invoice: toInvoice(updated) };
        });
        if (!result) throw new AppError(500, 'CREDIT_NOTE_WRITE_FAILED', 'The balance waiver could not be recorded.');
        return result;
      } catch (error) {
        if (!isDuplicateKeyError(error) || !error.keyPattern || !('year' in error.keyPattern)) throw error;
      } finally {
        await session.endSession();
      }
    }
    throw new AppError(503, 'CREDIT_NOTE_NUMBER_BUSY', 'Balance waivers are temporarily unavailable. Please retry.');
  }

  async listCreditNotes(invoiceId: string, limit: number, after?: string): Promise<CreditNotePage> {
    const rows = await InvoiceCreditNoteModel.find({
      invoiceId: new Types.ObjectId(invoiceId),
      ...(after ? { _id: { $gt: new Types.ObjectId(after) } } : {})
    }).sort({ _id: 1 }).limit(limit + 1).lean().exec();
    const hasMore = rows.length > limit;
    const creditNotes = rows.slice(0, limit).map(toCreditNote);
    return { creditNotes, nextCursor: hasMore ? creditNotes.at(-1)?.id ?? null : null };
  }

  async listPayments(invoiceId: string, limit: number, after?: string): Promise<PaymentPage> {
    const filter = {
      invoiceId: new Types.ObjectId(invoiceId),
      ...(after ? { _id: { $gt: new Types.ObjectId(after) } } : {})
    };
    const rows = await InvoicePaymentModel.find(filter).sort({ _id: 1 }).limit(limit + 1).lean<PaymentRow[]>().exec();
    const hasMore = rows.length > limit;
    const payments = rows.slice(0, limit).map(toPayment);
    return { payments, nextCursor: hasMore ? payments.at(-1)?.id ?? null : null };
  }

  async listAll(limit: number, after?: string, options: InvoiceListFilter = {}): Promise<InvoicePage> {
    const conditions: Record<string, unknown>[] = [];
    if (after) conditions.push({ _id: { $gt: new Types.ObjectId(after) } });
    if (options.customerId) conditions.push({ customerId: new Types.ObjectId(options.customerId) });
    if (options.eventId) conditions.push({ eventId: new Types.ObjectId(options.eventId) });
    if (options.balance === 'DRAFT') conditions.push({ status: 'DRAFT' });
    if (options.balance === 'PENDING') conditions.push({ status: 'ISSUED', $expr: { $gt: [{ $subtract: ['$totalMinor', { $add: [{ $ifNull: ['$paidMinor', 0] }, { $ifNull: ['$creditedMinor', 0] }] }] }, 0] } });
    if (options.balance === 'SETTLED') conditions.push({ status: 'ISSUED', $expr: { $eq: [{ $subtract: ['$totalMinor', { $add: [{ $ifNull: ['$paidMinor', 0] }, { $ifNull: ['$creditedMinor', 0] }] }] }, 0] } });
    const filter = conditions.length ? { $and: conditions } : {};
    const rows = await InvoiceModel.find(filter).sort({ _id: 1 }).limit(limit + 1).lean<InvoiceRow[]>().exec();
    const hasMore = rows.length > limit;
    const invoices = rows.slice(0, limit).map(toInvoice);
    return { invoices, nextCursor: hasMore ? invoices.at(-1)?.id ?? null : null };
  }

  async listPaymentsForEvent(eventId: string, limit: number, after?: string): Promise<PaymentPage> {
    const filter = {
      eventId: new Types.ObjectId(eventId),
      ...(after ? { _id: { $gt: new Types.ObjectId(after) } } : {})
    };
    const rows = await InvoicePaymentModel.find(filter).sort({ _id: 1 }).limit(limit + 1).lean<PaymentRow[]>().exec();
    const hasMore = rows.length > limit;
    const payments = rows.slice(0, limit).map(toPayment);
    return { payments, nextCursor: hasMore ? payments.at(-1)?.id ?? null : null };
  }

  async listForEvent(eventId: string, limit: number, after?: string): Promise<InvoicePage> {
    const filter = {
      eventId: new Types.ObjectId(eventId),
      ...(after ? { _id: { $gt: new Types.ObjectId(after) } } : {})
    };
    const rows = await InvoiceModel.find(filter).sort({ _id: 1 }).limit(limit + 1).lean<InvoiceRow[]>().exec();
    const hasMore = rows.length > limit;
    const invoices = rows.slice(0, limit).map(toInvoice);
    return { invoices, nextCursor: hasMore ? invoices.at(-1)?.id ?? null : null };
  }

  async listIssuedShortageInvoices(eventId: string): Promise<Invoice[]> {
    const rows = await InvoiceModel.find({
      eventId: new Types.ObjectId(eventId), status: 'ISSUED', 'lines.shortageSource.itemId': { $exists: true }
    }).lean<InvoiceRow[]>().exec();
    return rows.map(toInvoice);
  }

  async listInvoiceActivity(invoiceIds: string[], limit: number) {
    const filter = { invoiceId: { $in: invoiceIds.map((id) => new Types.ObjectId(id)) } };
    const [payments, creditNotes] = await Promise.all([
      InvoicePaymentModel.find(filter).sort({ _id: -1 }).limit(limit).lean<PaymentRow[]>().exec(),
      InvoiceCreditNoteModel.find(filter).sort({ _id: -1 }).limit(limit).lean().exec()
    ]);
    return { payments: payments.map(toPayment), creditNotes: creditNotes.map(toCreditNote) };
  }

  async getFinancialSummary(eventId?: string): Promise<InvoiceFinancialSummary> {
    const [summary] = await InvoiceModel.aggregate<{
      issuedCount: number;
      totalMinor: Types.Decimal128;
      paidMinor: Types.Decimal128;
      creditedMinor: Types.Decimal128;
    }>([
      { $match: { status: 'ISSUED', ...(eventId ? { eventId: new Types.ObjectId(eventId) } : {}) } },
      { $group: {
        _id: null,
        issuedCount: { $sum: 1 },
        totalMinor: { $sum: { $toDecimal: '$totalMinor' } },
        paidMinor: { $sum: { $toDecimal: { $ifNull: ['$paidMinor', 0] } } },
        creditedMinor: { $sum: { $toDecimal: { $ifNull: ['$creditedMinor', 0] } } }
      } }
    ]).exec();
    const toSafeTotal = (value: Types.Decimal128 | undefined): number =>
      decimalToSafeInteger(value?.toString(), 'Invoice report exceeds the supported range.');
    const totalMinor = toSafeTotal(summary?.totalMinor);
    const paidMinor = toSafeTotal(summary?.paidMinor);
    const creditedMinor = toSafeTotal(summary?.creditedMinor);
    return {
      currency: 'INR',
      issuedCount: summary?.issuedCount ?? 0,
      totalMinor,
      paidMinor,
      creditedMinor,
      dueMinor: totalMinor - paidMinor - creditedMinor
    };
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
          await this.customerBilling.lockBillingDetails(row.customerId.toHexString(), session);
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
