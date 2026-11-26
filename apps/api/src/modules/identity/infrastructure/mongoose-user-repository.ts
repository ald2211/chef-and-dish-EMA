import type { UserRepository } from '../application/user-repository.js';
import type { DriverProfile, IdentityUser, UserAccessAudit, UserAccessChange } from '../domain/user.js';
import { UserAccessAuditModel, UserAccessGuardModel, UserModel } from './user-model.js';
import { AppError } from '../../../shared/errors/app-error.js';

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

  async findDisplayNames(clerkUserIds: string[]): Promise<Array<Pick<IdentityUser, 'clerkUserId' | 'displayName'>>> {
    return UserModel.find({
      clerkUserId: { $in: clerkUserIds },
      displayName: { $type: 'string' },
      $expr: { $ne: ['$displayName', { $ifNull: ['$emailAddress', ''] }] }
    })
      .select({ clerkUserId: 1, displayName: 1, _id: 0 })
      .lean<Array<Pick<IdentityUser, 'clerkUserId' | 'displayName'>>>()
      .exec();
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

  async listUsers(): Promise<IdentityUser[]> {
    return UserModel.find({})
      .select({ clerkUserId: 1, role: 1, active: 1, displayName: 1, emailAddress: 1, _id: 0 })
      .sort({ role: 1, displayName: 1, clerkUserId: 1 })
      .limit(100)
      .lean<IdentityUser[]>()
      .exec();
  }

  async changeUserAccess(actorClerkUserId: string, clerkUserId: string, change: UserAccessChange, reason: string): Promise<IdentityUser | null> {
    const session = await UserModel.db.startSession();
    let updatedUser: IdentityUser | null = null;
    try {
      await session.withTransaction(async () => {
        await UserAccessGuardModel.updateOne(
          { _id: 'role-management' },
          { $inc: { revision: 1 } },
          { session }
        ).exec();

        const current = await UserModel.findOne({ clerkUserId }).session(session).lean<IdentityUser>().exec();
        if (!current) return;

        const nextRole = change.role ?? current.role;
        const nextActive = change.active ?? current.active;
        if (nextRole === current.role && nextActive === current.active) {
          updatedUser = current;
          return;
        }
        if (current.role === 'ADMIN' && current.active && (nextRole !== 'ADMIN' || !nextActive)) {
          const activeAdmins = await UserModel.countDocuments({ role: 'ADMIN', active: true }).session(session).exec();
          if (activeAdmins <= 1) throw new AppError(409, 'LAST_ACTIVE_ADMIN', 'At least one active administrator must remain.');
        }

        updatedUser = await UserModel.findOneAndUpdate(
          { clerkUserId },
          { $set: change },
          { new: true, runValidators: true, session }
        ).select({ clerkUserId: 1, role: 1, active: 1, displayName: 1, emailAddress: 1, _id: 0 }).lean<IdentityUser>().exec();
        await UserAccessAuditModel.create([{
          actorClerkUserId, targetClerkUserId: clerkUserId,
          previousRole: current.role, newRole: nextRole,
          previousActive: current.active, newActive: nextActive, reason
        }], { session });
      });
      return updatedUser;
    } finally {
      await session.endSession();
    }
  }

  async listUserAccessAudit(limit: number): Promise<UserAccessAudit[]> {
    const entries = await UserAccessAuditModel.find({})
      .sort({ createdAt: -1, _id: -1 }).limit(limit)
      .lean<Array<UserAccessAudit & { _id: { toString(): string }; createdAt: Date }>>().exec();
    return entries.map(({ _id, createdAt, ...entry }) => ({ ...entry, id: _id.toString(), createdAt: createdAt.toISOString() }));
  }
}
