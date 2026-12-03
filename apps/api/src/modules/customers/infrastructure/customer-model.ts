import { model, Schema } from 'mongoose';

interface CustomerDocument {
  name: string;
  billingEmail?: string;
  phone?: string;
  billingAddress?: string;
  billingLocked?: boolean;
  lastUpdatedByClerkUserId?: string;
}

const customerSchema = new Schema<CustomerDocument>({
  name: { type: String, required: true, trim: true, maxlength: 160 },
  billingEmail: { type: String, trim: true, lowercase: true, maxlength: 254 },
  phone: { type: String, required: true, trim: true, maxlength: 16 },
  billingAddress: { type: String, trim: true, maxlength: 500 },
  billingLocked: Boolean,
  lastUpdatedByClerkUserId: String
}, { timestamps: true, versionKey: false });

export const CustomerModel = model<CustomerDocument>('Customer', customerSchema);
