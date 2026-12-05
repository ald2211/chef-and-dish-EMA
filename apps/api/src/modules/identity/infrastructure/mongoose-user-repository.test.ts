import { expect, it, vi } from 'vitest';
import { MongooseUserRepository } from './mongoose-user-repository.js';

const mocks = vi.hoisted(() => ({ findOneAndUpdate: vi.fn() }));

vi.mock('./user-model.js', () => ({
  UserModel: { findOneAndUpdate: mocks.findOneAndUpdate },
  UserAccessAuditModel: {},
  UserAccessGuardModel: {}
}));

it('defaults a new account to Driver without verifying it or updating an existing role', async () => {
  const clerkUserId = 'user_new';
  const profile = { displayName: 'Taylor Shah', emailAddress: 'taylor@example.test' };
  const record = { clerkUserId, ...profile, role: 'DRIVER', verified: false, active: true, blocked: false };
  const query = {
    select: vi.fn().mockReturnThis(),
    lean: vi.fn().mockReturnThis(),
    orFail: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(record)
  };
  mocks.findOneAndUpdate.mockReturnValue(query);

  const repository = new MongooseUserRepository();
  await expect(repository.registerSignedInUser(clerkUserId, profile)).resolves.toEqual(record);
  expect(mocks.findOneAndUpdate).toHaveBeenCalledWith(
    { clerkUserId }, { $setOnInsert: record }, expect.objectContaining({ upsert: true })
  );
});
