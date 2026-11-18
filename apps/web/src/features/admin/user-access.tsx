import { useEffect, useState } from 'react';
import { useAuth } from '@clerk/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest } from '../../shared/api.js';

function requireToken(token: string | null): string {
  if (!token) throw new Error('Your session expired. Please sign in again.');
  return token;
}

const applicationUserSchema = z.object({
  clerkUserId: z.string(), displayName: z.string(), emailAddress: z.string().nullable(),
  role: z.enum(['ADMIN', 'DRIVER']), active: z.boolean()
});
const usersResponseSchema = z.object({ data: z.array(applicationUserSchema) });
const changeResponseSchema = z.object({ data: z.object({ clerkUserId: z.string(), role: z.enum(['ADMIN', 'DRIVER']), active: z.boolean() }) });

export function AdminUserAccess() {
  const { getToken, userId } = useAuth();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState('');
  const usersQuery = useQuery({
    queryKey: ['application-users'],
    queryFn: async () => apiRequest('/users', requireToken(await getToken()), usersResponseSchema)
  });
  const changeMutation = useMutation({
    mutationFn: async (input: { clerkUserId: string; role: 'ADMIN' | 'DRIVER'; active: boolean }) => apiRequest(
      `/users/${input.clerkUserId}`, requireToken(await getToken()), changeResponseSchema,
      { method: 'PATCH', body: JSON.stringify({ role: input.role, active: input.active }) }
    ),
    onSuccess: async (result) => {
      setMessage(`User access updated to ${result.data.role}, ${result.data.active ? 'active' : 'blocked'}.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['application-users'] }),
        queryClient.invalidateQueries({ queryKey: ['drivers'] }),
        queryClient.invalidateQueries({ queryKey: ['events'] })
      ]);
    }
  });

  const users = usersQuery.data?.data ?? [];
  return <div className="dashboard-grid">
    <section className="section-heading">
      <div><p className="eyebrow">ADMIN WORKSPACE</p><h1>User access</h1><p className="muted">Manage application roles and block or restore sign-in access for admins and drivers.</p></div>
      <button className="button button-secondary" type="button" onClick={() => void queryClient.invalidateQueries({ queryKey: ['application-users'] })}>Refresh</button>
    </section>
    <section className="panel">
      <p className="muted">Roles are stored in Chef &amp; Dish. Workers are payroll records and do not have login accounts.</p>
      {usersQuery.isPending ? <p className="muted">Loading users...</p> : usersQuery.isError ? <p className="error-message">{usersQuery.error.message}</p> : users.length ? <div className="user-access-list">
        {users.map((user) => <UserAccessRow key={user.clerkUserId} user={user} currentUserId={userId ?? ''} pending={changeMutation.isPending} saving={changeMutation.variables?.clerkUserId === user.clerkUserId && changeMutation.isPending} onSave={(role, active) => { setMessage(''); changeMutation.mutate({ clerkUserId: user.clerkUserId, role, active }); }} />)}
      </div> : <p className="muted">No application users found.</p>}
      {changeMutation.isError && <p className="error-message">{changeMutation.error.message}</p>}
      {message && <p className="success-message" role="status">{message}</p>}
    </section>
  </div>;
}

function UserAccessRow({
  user,
  currentUserId,
  pending,
  saving,
  onSave
}: {
  user: z.infer<typeof applicationUserSchema>;
  currentUserId: string;
  pending: boolean;
  saving: boolean;
  onSave: (role: 'ADMIN' | 'DRIVER', active: boolean) => void;
}) {
  const [role, setRole] = useState(user.role);
  const [active, setActive] = useState(user.active);
  const isSelf = user.clerkUserId === currentUserId;
  const hasChanges = role !== user.role || active !== user.active;

  useEffect(() => {
    setRole(user.role);
    setActive(user.active);
  }, [user.role, user.active]);

  return <article className="user-access-row">
    <div className="user-access-identity"><strong>{user.displayName}</strong><span>{user.emailAddress ?? user.clerkUserId}</span><small>{user.role} · {user.active ? 'Active' : 'Blocked'}</small></div>
    <label>Application role<select value={role} disabled={isSelf || pending} onChange={(event) => { const parsed = z.enum(['ADMIN', 'DRIVER']).safeParse(event.target.value); if (parsed.success) setRole(parsed.data); }}>
      <option value="ADMIN">Admin</option><option value="DRIVER">Driver</option>
    </select></label>
    <label className="access-toggle"><input type="checkbox" checked={active} disabled={isSelf || pending} onChange={(event) => setActive(event.target.checked)} /> Allow app access</label>
    {isSelf ? <span className="muted">Your own access is protected.</span> : <button className="button button-small" type="button" disabled={!hasChanges || pending} onClick={() => onSave(role, active)}>{saving ? 'Saving...' : 'Save access'}</button>}
  </article>;
}
