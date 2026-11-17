import { model, Schema } from 'mongoose';

interface LocationDocument {
  code: string;
  name: string;
}

const locationSchema = new Schema<LocationDocument>({
  code: { type: String, required: true, unique: true, immutable: true, uppercase: true, trim: true, maxlength: 32 },
  name: { type: String, required: true, trim: true, maxlength: 120 }
}, { timestamps: true, versionKey: false });

export const LocationModel = model<LocationDocument>('StockLocation', locationSchema);
