import { model, Schema } from 'mongoose';

interface CustomerDocument {
  name: string;
  billingEmail?: string;
  phone?: string;
  billingAddress?: string;
}

const customerSchema = new Schema<CustomerDocument>({
  name: { type: String, required: true, trim: true, maxlength: 160 },
  billingEmail: { type: String, trim: true, lowercase: true, maxlength: 254 },
  phone: { type: String, trim: true, maxlength: 40 },
  billingAddress: { type: String, trim: true, maxlength: 500 }
}, { timestamps: true, versionKey: false });

export const CustomerModel = model<CustomerDocument>('Customer', customerSchema);
