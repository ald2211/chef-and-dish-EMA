import { describe, expect, it, vi } from 'vitest';
import { changeUserAccess, nextUserAccess } from './change-user-access.js';
import type { IdentityUser } from '../domain/user.js';

const pending: IdentityUser = { clerkUserId: 'user_pending', role: null, verified: false, active: true, blocked: false };

describe('changeUserAccess', () => {
  it('rejects self access changes before calling the repository', async () => {
    const change = vi.fn();
    const users = { changeUserAccess: change };

    await expect(changeUserAccess('user_admin', 'user_admin', { active: false }, 'Test', users))
      .rejects.toMatchObject({ code: 'SELF_ACCESS_CHANGE_DENIED' });
    expect(change).not.toHaveBeenCalled();
  });
});

describe('nextUserAccess', () => {
  it('requires verification to be completed before assigning a role', () => {
    expect(() => nextUserAccess(pending, { verified: true, role: 'DRIVER' }))
      .toThrow(expect.objectContaining({ code: 'USER_VERIFICATION_REQUIRED' }));
    const verified = nextUserAccess(pending, { verified: true });
    expect(verified).toMatchObject({ verified: true, role: null });
    expect(nextUserAccess({ ...pending, ...verified }, { role: 'DRIVER' })).toMatchObject({ verified: true, role: 'DRIVER' });
  });

  it('keeps activation and blocking independent and supports removing a role', () => {
    const inactive: IdentityUser = { ...pending, verified: true, role: 'DRIVER', active: false, blocked: true };
    expect(nextUserAccess(inactive, { blocked: false })).toMatchObject({ active: false, blocked: false });
    expect(nextUserAccess(inactive, { active: true })).toMatchObject({ active: true, blocked: true });
    expect(nextUserAccess(inactive, { role: null })).toMatchObject({ role: null, verified: true });
  });
});
