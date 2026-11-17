import { model, Schema } from 'mongoose';

interface ItemDocument {
  sku: string;
  name: string;
  unit: string;
}

const itemSchema = new Schema<ItemDocument>({
  sku: { type: String, required: true, unique: true, immutable: true, uppercase: true, trim: true, maxlength: 40 },
  name: { type: String, required: true, trim: true, maxlength: 160 },
  unit: { type: String, required: true, trim: true, maxlength: 40 }
}, { timestamps: true, versionKey: false });

export const ItemModel = model<ItemDocument>('InventoryItem', itemSchema);
