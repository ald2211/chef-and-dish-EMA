import type { UserRepository } from '../application/user-repository.js';
import { nextUserAccess } from '../application/change-user-access.js';
import type { AuthorizedIdentityUser, IdentityUser, SignedInProfile, UserAccessAudit, UserAccessChange } from '../domain/user.js';
import { UserAccessAuditModel, UserAccessGuardModel, UserModel } from './user-model.js';
import { AppError } from '../../../shared/errors/app-error.js';

type StoredAccess = Pick<IdentityUser, 'active'> & Partial<Pick<IdentityUser, 'role' | 'verified' | 'blocked'>>;
type StoredUser = Pick<IdentityUser, 'clerkUserId' | 'displayName' | 'emailAddress'> & StoredAccess;
type AuditStateFields = 'previousVerified' | 'newVerified' | 'previousBlocked' | 'newBlocked';
type StoredAudit = Omit<UserAccessAudit, 'id' | 'createdAt' | AuditStateFields> &
  Partial<Pick<UserAccessAudit, AuditStateFields>> & { _id: { toString(): string }; createdAt: Date };

const userProjection = { clerkUserId: 1, role: 1, active: 1, verified: 1, blocked: 1, displayName: 1, emailAddress: 1, _id: 0 } as const;
const enabledAccess = { active: true, blocked: { $ne: true }, verified: { $ne: false } };

function normalizeAccess({ role = null, verified, active, blocked }: StoredAccess) {
  return {
    role,
    verified: verified ?? role !== null,
    active: blocked === undefined ? true : active,
    blocked: blocked ?? !active
  };
}

function toUser(record: StoredUser): IdentityUser {
  return { ...record, ...normalizeAccess(record) };
}

export class MongooseUserRepository implements UserRepository {
  async listNotificationAdmins(): Promise<AuthorizedIdentityUser[]> {
    const records = await UserModel.find({ role: 'ADMIN', ...enabledAccess }).select(userProjection).lean<StoredUser[]>().exec();
    return records.map((record) => ({ ...toUser(record), role: 'ADMIN' }));
  }

  countAwaitingVerification(): Promise<number> {
    return UserModel.countDocuments({ verified: false, active: true, blocked: { $ne: true } }).exec();
  }

  async findByClerkUserId(clerkUserId: string): Promise<IdentityUser | null> {
    const record = await UserModel.findOne({ clerkUserId }).select(userProjection).lean<StoredUser>().exec();
    return record ? toUser(record) : null;
  }

  async findByClerkUserIds(clerkUserIds: string[]): Promise<IdentityUser[]> {
    if (!clerkUserIds.length) return [];
    const records = await UserModel.find({ clerkUserId: { $in: clerkUserIds } }).select(userProjection).lean<StoredUser[]>().exec();
    return records.map(toUser);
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

  createInitialAdmin(clerkUserId: string): Promise<IdentityUser> {
    return this.createIfMissing({ clerkUserId, role: 'ADMIN', verified: true, active: true, blocked: false });
  }

  registerSignedInUser(clerkUserId: string, profile: SignedInProfile): Promise<IdentityUser> {
    return this.createIfMissing({ clerkUserId, role: 'DRIVER', verified: false, active: true, blocked: false, ...profile });
  }

  private async createIfMissing(user: IdentityUser): Promise<IdentityUser> {
    try {
      const record = await UserModel.findOneAndUpdate(
        { clerkUserId: user.clerkUserId },
        { $setOnInsert: user },
        { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true }
      ).select(userProjection).lean<StoredUser>().orFail().exec();
      return toUser(record);
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
        const existing = await this.findByClerkUserId(user.clerkUserId);
        if (existing) return existing;
      }
      throw error;
    }
  }

  async listDrivers(query?: string): Promise<IdentityUser[]> {
    const filter: Record<string, unknown> = { role: 'DRIVER', ...enabledAccess };
    if (query) {
      const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [{ displayName: { $regex: escaped, $options: 'i' } }, { emailAddress: { $regex: escaped, $options: 'i' } }];
    }
    const records = await UserModel.find(filter)
      .select(userProjection)
      .sort({ displayName: 1, clerkUserId: 1 })
      .limit(100)
      .lean<StoredUser[]>()
      .exec();
    return records.map(toUser);
  }

  async changeUserAccess(actorClerkUserId: string, clerkUserId: string, change: UserAccessChange, reason: string): Promise<IdentityUser | null> {
    const session = await UserModel.db.startSession();
    try {
      return await session.withTransaction(async () => {
        await UserAccessGuardModel.updateOne(
          { _id: 'role-management' },
          { $inc: { revision: 1 } },
          { session }
        ).exec();

        if (!await UserModel.exists({ clerkUserId: actorClerkUserId, role: 'ADMIN', ...enabledAccess }).session(session).exec()) {
          throw new AppError(403, 'ADMIN_REQUIRED', 'Administrator access is required.');
        }
        const record = await UserModel.findOne({ clerkUserId }).select(userProjection).session(session).lean<StoredUser>().exec();
        if (!record) return null;

        const current = toUser(record);
        const next = nextUserAccess(current, change);
        if (next.role === current.role && next.verified === current.verified && next.active === current.active && next.blocked === current.blocked) return current;
        if (current.role === 'ADMIN' && current.verified && current.active && !current.blocked && (next.role !== 'ADMIN' || !next.active || next.blocked)) {
          const activeAdmins = await UserModel.countDocuments({ role: 'ADMIN', ...enabledAccess }).session(session).exec();
          if (activeAdmins <= 1) throw new AppError(409, 'LAST_ACTIVE_ADMIN', 'At least one active administrator must remain.');
        }

        const updated = await UserModel.findOneAndUpdate(
          { clerkUserId },
          { $set: next },
          { returnDocument: 'after', runValidators: true, session }
        ).select(userProjection).lean<StoredUser>().orFail().exec();
        await UserAccessAuditModel.create([{
          actorClerkUserId, targetClerkUserId: clerkUserId,
          previousRole: current.role, newRole: next.role,
          previousVerified: current.verified, newVerified: next.verified,
          previousActive: current.active, newActive: next.active,
          previousBlocked: current.blocked, newBlocked: next.blocked,
          reason
        }], { session });
        return toUser(updated);
      });
    } finally {
      await session.endSession();
    }
  }

  async listUserAccessAudit(limit: number): Promise<UserAccessAudit[]> {
    const entries = await UserAccessAuditModel.find({}).sort({ createdAt: -1, _id: -1 }).limit(limit).lean<StoredAudit[]>().exec();
    return entries.map((entry) => {
      const previous = normalizeAccess({
        role: entry.previousRole, active: entry.previousActive,
        ...(entry.previousVerified !== undefined ? { verified: entry.previousVerified } : {}),
        ...(entry.previousBlocked !== undefined ? { blocked: entry.previousBlocked } : {})
      });
      const next = normalizeAccess({
        role: entry.newRole, active: entry.newActive,
        ...(entry.newVerified !== undefined ? { verified: entry.newVerified } : {}),
        ...(entry.newBlocked !== undefined ? { blocked: entry.newBlocked } : {})
      });
      return {
        id: entry._id.toString(), createdAt: entry.createdAt.toISOString(), reason: entry.reason,
        actorClerkUserId: entry.actorClerkUserId, targetClerkUserId: entry.targetClerkUserId,
        previousRole: previous.role, newRole: next.role,
        previousVerified: previous.verified, newVerified: next.verified,
        previousActive: previous.active, newActive: next.active,
        previousBlocked: previous.blocked, newBlocked: next.blocked
      };
    });
  }
}
