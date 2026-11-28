import { model, Schema } from 'mongoose';
import { AppError } from '../../../shared/errors/app-error.js';

const warehouseCode = 'WH-ARK';

interface LocationDocument {
  code: string;
  name: string;
}

const locationSchema = new Schema<LocationDocument>({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true, maxlength: 32 },
  name: { type: String, required: true, trim: true, maxlength: 120 }
}, { timestamps: true, versionKey: false });

export const LocationModel = model<LocationDocument>('StockLocation', locationSchema);

export async function getStockWarehouseId(): Promise<string> {
  const [warehouse, extraWarehouse] = await LocationModel.find().select('_id code').limit(2).lean().exec();
  if (warehouse) {
    if (extraWarehouse || warehouse.code !== warehouseCode) {
      throw new AppError(503, 'STOCK_WAREHOUSE_NOT_CONFIGURED', 'The stock warehouse is not configured.');
    }
    return warehouse._id.toHexString();
  }

  await LocationModel.init();
  const initialized = await LocationModel.findOneAndUpdate(
    { code: warehouseCode },
    { $setOnInsert: { name: warehouseCode } },
    { upsert: true, returnDocument: 'after' }
  ).orFail().exec();
  return initialized._id.toHexString();
}
