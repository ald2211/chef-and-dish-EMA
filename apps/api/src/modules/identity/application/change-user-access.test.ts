import { describe, expect, it, vi } from 'vitest';
import { changeUserAccess } from './change-user-access.js';
import type { UserRepository } from './user-repository.js';

describe('changeUserAccess', () => {
  it('rejects self access changes before calling the repository', async () => {
    const change = vi.fn();
    const users: UserRepository = {
      findByClerkUserId: async () => null,
      findExistingClerkUserIds: async () => [],
      findDisplayNames: async () => [],
      createInitialAdmin: async () => { throw new Error('Unexpected call'); },
      createDriverIfMissing: async () => { throw new Error('Unexpected call'); },
      listDrivers: async () => [],
      listUsers: async () => [],
      changeUserAccess: change,
      listUserAccessAudit: async () => []
    };

    await expect(changeUserAccess('user_admin', 'user_admin', { active: false }, 'Test', users))
      .rejects.toMatchObject({ code: 'SELF_ACCESS_CHANGE_DENIED' });
    expect(change).not.toHaveBeenCalled();
  });
});
