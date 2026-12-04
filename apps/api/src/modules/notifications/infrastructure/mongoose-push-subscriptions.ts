import { model, Schema } from 'mongoose';
import type { PushSubscription, PushSubscriptionRepository } from '../application/workspace-push.js';

interface StoredSubscription extends PushSubscription { expiresAt: Date }
interface PushDevices { _id: string; devices: StoredSubscription[]; expiresAt: Date }

const maxDevicesPerUser = 3;
const subscriptionLifetimeMs = 90 * 24 * 60 * 60 * 1000;
const deviceSchema = new Schema<StoredSubscription>({
  endpoint: { type: String, required: true },
  keys: { p256dh: { type: String, required: true }, auth: { type: String, required: true } },
  expiresAt: { type: Date, required: true }
}, { _id: false });
const pushDevicesSchema = new Schema<PushDevices>({
  _id: String,
  devices: { type: [deviceSchema], required: true },
  expiresAt: { type: Date, required: true, expires: 0 }
}, { collection: 'push_devices', versionKey: false });
const PushDevicesModel = model<PushDevices>('PushDevices', pushDevicesSchema);

export class MongoosePushSubscriptionRepository implements PushSubscriptionRepository {
  async save(clerkUserId: string, subscription: PushSubscription): Promise<void> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + subscriptionLifetimeMs);
    const filter = { _id: clerkUserId };
    const update = [{ $set: {
      expiresAt,
      devices: { $slice: [{ $concatArrays: [
        { $literal: [{ ...subscription, expiresAt }] },
        { $filter: { input: { $ifNull: ['$devices', []] }, as: 'device', cond: { $and: [
          { $ne: ['$$device.endpoint', { $literal: subscription.endpoint }] }, { $gt: ['$$device.expiresAt', now] }
        ] } } }
      ] }, maxDevicesPerUser] }
    } }];
    try {
      await PushDevicesModel.updateOne(filter, update, { upsert: true, updatePipeline: true }).exec();
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 11000) throw error;
      await PushDevicesModel.updateOne(filter, update, { upsert: true, updatePipeline: true }).exec();
    }
  }

  async remove(clerkUserId: string, endpoint: string): Promise<void> {
    await PushDevicesModel.updateOne({ _id: clerkUserId }, { $pull: { devices: { endpoint } } }).exec();
    await PushDevicesModel.deleteOne({ _id: clerkUserId, 'devices.0': { $exists: false } }).exec();
  }

  async list(clerkUserIds: string[]) {
    if (!clerkUserIds.length) return [];
    const now = new Date();
    const rows = await PushDevicesModel.find({ _id: { $in: clerkUserIds }, expiresAt: { $gt: now } }).lean().exec();
    return rows.flatMap(({ _id, devices }) => devices.filter(({ expiresAt }) => expiresAt > now)
      .map(({ endpoint, keys }) => ({ clerkUserId: _id, subscription: { endpoint, keys } })));
  }
}
