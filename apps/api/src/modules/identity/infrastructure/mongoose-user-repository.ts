import type { UserRepository } from '../application/user-repository.js';
import type { DriverProfile, IdentityUser } from '../domain/user.js';
import { UserModel } from './user-model.js';

export class MongooseUserRepository implements UserRepository {
  async findByClerkUserId(clerkUserId: string): Promise<IdentityUser | null> {
    return UserModel.findOne({ clerkUserId }).select({ clerkUserId: 1, role: 1, active: 1, displayName: 1, emailAddress: 1, _id: 0 }).lean<IdentityUser>().exec();
  }

  async findExistingClerkUserIds(clerkUserIds: string[]): Promise<string[]> {
    const users = await UserModel.find({ clerkUserId: { $in: clerkUserIds } })
      .select({ clerkUserId: 1, _id: 0 })
      .lean<Array<Pick<IdentityUser, 'clerkUserId'>>>()
      .exec();
    return users.map((user) => user.clerkUserId);
  }

  async createInitialAdmin(clerkUserId: string): Promise<IdentityUser> {
    const user = await UserModel.findOneAndUpdate(
      { clerkUserId },
      { $setOnInsert: { clerkUserId, role: 'ADMIN', active: true } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    ).select({ clerkUserId: 1, role: 1, active: 1, _id: 0 }).lean<IdentityUser>().exec();
    return user;
  }

  async createDriverIfMissing(clerkUserId: string, profile: DriverProfile): Promise<IdentityUser> {
    const existing = await this.findByClerkUserId(clerkUserId);
    if (existing) {
      if (existing.role !== 'DRIVER' || !existing.active) return existing;
      const updated = await UserModel.findOneAndUpdate(
        { clerkUserId, role: 'DRIVER', active: true },
        { $set: profile },
        { new: true, runValidators: true }
      ).select({ clerkUserId: 1, role: 1, active: 1, displayName: 1, emailAddress: 1, _id: 0 }).lean<IdentityUser>().exec();
      return updated ?? existing;
    }

    const user = await UserModel.findOneAndUpdate(
      { clerkUserId },
      { $setOnInsert: { clerkUserId, role: 'DRIVER', active: true, ...profile } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    ).select({ clerkUserId: 1, role: 1, active: 1, displayName: 1, emailAddress: 1, _id: 0 }).lean<IdentityUser>().exec();
    return user;
  }

  async listDrivers(query?: string): Promise<IdentityUser[]> {
    const filter: Record<string, unknown> = { role: 'DRIVER', active: true };
    if (query) {
      const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [{ displayName: { $regex: escaped, $options: 'i' } }, { emailAddress: { $regex: escaped, $options: 'i' } }];
    }
    return UserModel.find(filter)
      .select({ clerkUserId: 1, role: 1, active: 1, displayName: 1, emailAddress: 1, _id: 0 })
      .sort({ displayName: 1, clerkUserId: 1 })
      .limit(100)
      .lean<IdentityUser[]>()
      .exec();
  }
}
