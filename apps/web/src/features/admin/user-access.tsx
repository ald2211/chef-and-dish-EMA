import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '@clerk/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ellipsis, Search, UserRoundPlus, UsersRound, X } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { apiRequest } from '../../shared/api.js';
import { EmptyState, ErrorState, LoadingState } from '../../shared/components/data-state.js';
import { ModalCloseButton } from '../../shared/components/modal.js';
import { PageNavigation } from '../../shared/components/page-navigation.js';
import { RefreshButton, Tooltip } from '../../shared/components/tooltip.js';
import { Button, Input, NativeSelect, Spinner } from '../../shared/components/ui.js';
import { UserInvitations } from './user-invitations.js';

function requireToken(token: string | null): string {
  if (!token) throw new Error('Your session expired. Please sign in again.');
  return token;
}

const roleSchema = z.enum(['ADMIN', 'DRIVER']).nullable();
const accessSchema = z.object({ clerkUserId: z.string(), role: roleSchema, verified: z.boolean(), active: z.boolean(), blocked: z.boolean() });
const applicationUserSchema = accessSchema.extend({
  displayName: z.string(), emailAddress: z.string().nullable(), lastSignedInAt: z.string().nullable()
});
const usersResponseSchema = z.object({
  data: z.array(applicationUserSchema),
  pagination: z.object({ nextOffset: z.number().int().nonnegative().nullable() })
});
const reasonSchema = z.string().trim().min(3, 'Use at least 3 characters for the reason.').max(500);
const USERS_PAGE_SIZE = 25;
const MOBILE_DIRECTORY = '(width < 768px)';
const emptyAccounts: Account[] = [];
const auditResponseSchema = z.object({ data: z.array(z.object({
  id: z.string(), actorClerkUserId: z.string(), targetClerkUserId: z.string(),
  previousRole: roleSchema, newRole: roleSchema, previousVerified: z.boolean(), newVerified: z.boolean(),
  previousActive: z.boolean(), newActive: z.boolean(), previousBlocked: z.boolean(), newBlocked: z.boolean(),
  reason: z.string(), createdAt: z.string()
})) });

type Account = z.infer<typeof applicationUserSchema>;
type Access = z.infer<typeof accessSchema>;
type AccessChange = { role?: Access['role']; verified?: true; active?: boolean; blocked?: boolean };
type Action = 'details' | 'verify' | 'role' | 'block' | 'unblock' | 'activate' | 'deactivate';

const actionLabels: Record<Action, string> = {
  details: 'View details', verify: 'Verify account', role: 'Edit role',
  block: 'Block', unblock: 'Unblock', activate: 'Activate', deactivate: 'Deactivate'
};
const statusLabels = {
  pending: 'Under verification', verified: 'Verified', active: 'Active', inactive: 'Inactive', blocked: 'Blocked'
};
const roleLabels = { ADMIN: 'Administrator', DRIVER: 'Driver' };
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function accountStatus({ verified, active, blocked, role }: Omit<Access, 'clerkUserId'>): keyof typeof statusLabels {
  if (blocked) return 'blocked';
  if (!active) return 'inactive';
  if (!verified) return 'pending';
  return role ? 'active' : 'verified';
}

function roleLabel(role: Access['role']): string {
  return role ? roleLabels[role] : 'Unassigned';
}

function AccountBadge({ user }: { user: Account }) {
  const status = accountStatus(user);
  return <span className={'account-status account-status--' + status}>{statusLabels[status]}</span>;
}

export function AdminUserAccess() {
  const { getToken, userId } = useAuth();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'users' | 'invite'>('users');
  const [directory, setDirectory] = useState({ query: '', index: 0, offsets: [0] });
  const directoryPanel = useRef<HTMLElement>(null);
  const [showAudit, setShowAudit] = useState(false);
  const [selection, setSelection] = useState<{ user: Account; action: Action } | null>(null);
  const offset = directory.offsets[directory.index] ?? 0;
  const usersQuery = useQuery({
    queryKey: ['application-users', directory.query, offset],
    enabled: tab === 'users',
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ limit: String(USERS_PAGE_SIZE), offset: String(offset) });
      if (directory.query) params.set('query', directory.query);
      return apiRequest('/users?' + params, requireToken(await getToken()), usersResponseSchema, { signal });
    }
  });
  const auditQuery = useQuery({
    queryKey: ['user-access-audit'],
    enabled: showAudit && tab === 'users',
    queryFn: async () => apiRequest('/users/access-audit', requireToken(await getToken()), auditResponseSchema)
  });
  const changeMutation = useMutation({
    mutationFn: async ({ user, change, reason }: { user: Account; change: AccessChange; reason: string }) => apiRequest(
      '/users/' + encodeURIComponent(user.clerkUserId), requireToken(await getToken()), z.object({ data: accessSchema }),
      { method: 'PATCH', body: JSON.stringify({ ...change, reason }) }
    ),
    onSuccess: ({ data }, { user }) => {
      queryClient.setQueriesData<z.infer<typeof usersResponseSchema>>(
        { queryKey: ['application-users'] },
        (current) => current?.data.some((account) => account.clerkUserId === data.clerkUserId)
          ? { ...current, data: current.data.map((account) => account.clerkUserId === data.clerkUserId ? { ...account, ...data } : account) }
          : current
      );
      setSelection(null);
      toast.success('User access updated', { description: user.displayName + ' · ' + statusLabels[accountStatus(data)] + ' · ' + roleLabel(data.role) });
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['user-access-audit'] }),
        queryClient.invalidateQueries({ queryKey: ['drivers'] }),
        queryClient.invalidateQueries({ queryKey: ['events'] })
      ]);
    }
  });

  const users = usersQuery.data?.data ?? emptyAccounts;
  const nextOffset = usersQuery.data?.pagination.nextOffset ?? null;
  const names = useMemo(() => new Map(showAudit
    ? queryClient.getQueriesData<z.infer<typeof usersResponseSchema>>({ queryKey: ['application-users'] })
      .flatMap(([, page]) => page?.data.map((user) => [user.clerkUserId, user.displayName] as const) ?? [])
    : users.map((user) => [user.clerkUserId, user.displayName] as const)), [queryClient, showAudit, users]);

  const resetChange = changeMutation.reset;
  const select = useCallback((user: Account, action: Action) => {
    resetChange();
    setSelection({ user, action });
  }, [resetChange]);

  const searchUsers = useCallback((query: string) => {
    setDirectory((current) => current.query === query ? current : { query, index: 0, offsets: [0] });
  }, []);

  function goToPage(index: number, after?: number) {
    setDirectory((current) => ({
      ...current, index, offsets: after === undefined ? current.offsets : [...current.offsets.slice(0, index), after]
    }));
    window.requestAnimationFrame(() => {
      directoryPanel.current?.focus({ preventScroll: true });
      directoryPanel.current?.scrollIntoView({ block: 'start' });
    });
  }

  return <div className="dashboard-grid account-page">
    <section className="section-heading account-page-heading">
      <div><h1>User Management</h1><p className="muted">Invite users, verify sign-ins, and manage workspace access.</p></div>
    </section>
    <div className="event-detail-tabs" role="tablist" aria-label="User Management views" onKeyDown={(event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 'users' : event.key === 'End' || tab === 'users' ? 'invite' : 'users';
      setTab(next);
      event.currentTarget.querySelector<HTMLButtonElement>('#account-tab-' + next)?.focus();
    }}>
      <button type="button" role="tab" id="account-tab-users" aria-controls="account-view-users" aria-selected={tab === 'users'} tabIndex={tab === 'users' ? 0 : -1}
        onClick={() => setTab('users')}><UsersRound size={16} aria-hidden="true" />Users</button>
      <button type="button" role="tab" id="account-tab-invite" aria-controls="account-view-invite" aria-selected={tab === 'invite'} tabIndex={tab === 'invite' ? 0 : -1}
        onClick={() => setTab('invite')}><UserRoundPlus size={16} aria-hidden="true" />Invite users</button>
    </div>
    <div className="dashboard-grid account-tab-panel" role="tabpanel" id="account-view-users" aria-labelledby="account-tab-users" hidden={tab !== 'users'}>
      <section ref={directoryPanel} tabIndex={-1} className="panel account-directory" aria-label="User directory">
        <UserSearch onQuery={searchUsers} refreshing={usersQuery.isFetching} onRefresh={() => void usersQuery.refetch()} />
        {usersQuery.isPending ? <LoadingState label="Loading user directory" layout="table" />
          : usersQuery.isError && !usersQuery.data ? <ErrorState title="Could not load users" message={usersQuery.error.message} onRetry={() => void usersQuery.refetch()} />
          : users.length ? <AccountResults users={users} ownUserId={userId} onSelect={select} />
          : <EmptyState centered title={nextOffset !== null ? 'No signed-in accounts on this page' : directory.query ? 'No matching accounts' : 'No signed-in accounts yet'}
            message={nextOffset !== null ? 'Go to the next page to continue.' : directory.query ? 'Try another name or email address.' : 'Accounts appear after signing in.'} />}
        {usersQuery.isError && usersQuery.data && <p className="error-message" role="alert">{usersQuery.error.message}</p>}
        <PageNavigation label="Users pagination" index={directory.index} hasNext={nextOffset !== null} busy={usersQuery.isFetching}
          loadingNext={directory.index > 0 && usersQuery.isPending && usersQuery.isFetching}
          onFirst={() => goToPage(0)} onPrevious={() => goToPage(directory.index - 1)}
          onNext={() => { if (nextOffset !== null) goToPage(directory.index + 1, nextOffset); }} />
      </section>
      <details className="panel account-audit" onToggle={(event) => setShowAudit(event.currentTarget.open)}>
        <summary>Recent access changes</summary>
        {showAudit && (auditQuery.isPending ? <LoadingState label="Loading access history" />
          : auditQuery.isError ? <ErrorState title="Could not load access history" message={auditQuery.error.message} onRetry={() => void auditQuery.refetch()} />
          : auditQuery.data.data.length ? <ul className="account-audit-list">{auditQuery.data.data.map((entry) => {
            const previous = accountStatus({ role: entry.previousRole, verified: entry.previousVerified, active: entry.previousActive, blocked: entry.previousBlocked });
            const next = accountStatus({ role: entry.newRole, verified: entry.newVerified, active: entry.newActive, blocked: entry.newBlocked });
            return <li key={entry.id}>
              <div><strong>{names.get(entry.targetClerkUserId) ?? entry.targetClerkUserId}</strong><span>{roleLabel(entry.previousRole)} · {statusLabels[previous]} → {roleLabel(entry.newRole)} · {statusLabels[next]}</span><span>By {names.get(entry.actorClerkUserId) ?? entry.actorClerkUserId} · {dateTime.format(new Date(entry.createdAt))}</span></div>
              <p>{entry.reason}</p>
            </li>;
          })}</ul> : <p className="muted">No access changes recorded yet.</p>)}
      </details>
    </div>
    <div className="dashboard-grid account-tab-panel" role="tabpanel" id="account-view-invite" aria-labelledby="account-tab-invite" hidden={tab !== 'invite'}>
      <UserInvitations active={tab === 'invite'} />
    </div>
    {selection && <AccountDialog
      key={selection.user.clerkUserId + selection.action}
      {...selection}
      pending={changeMutation.isPending}
      error={changeMutation.error?.message}
      onClose={() => setSelection(null)}
      onSave={(change, reason) => changeMutation.mutate({ user: selection.user, change, reason })}
    />}
  </div>;
}

function UserSearch({ onQuery, refreshing, onRefresh }: { onQuery: (query: string) => void; refreshing: boolean; onRefresh: () => void }) {
  const [value, setValue] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const query = value.trim();
  useEffect(() => {
    const timer = window.setTimeout(() => onQuery(query), 300);
    return () => window.clearTimeout(timer);
  }, [onQuery, query]);

  return <form className="account-toolbar" role="search" aria-label="User search" onSubmit={(event) => { event.preventDefault(); onQuery(query); }}>
    <div className="account-search" data-slot="input-group">
      <Search size={16} aria-hidden="true" />
      <Input ref={input} type="search" aria-label="Search users" placeholder="Search name or email" autoComplete="off"
        value={value} maxLength={100} onChange={(event) => setValue(event.target.value)} />
      {value && <Tooltip label="Clear search"><Button variant="ghost" size="icon" aria-label="Clear search" onClick={() => {
        setValue(''); onQuery(''); input.current?.focus();
      }}><X size={15} aria-hidden="true" /></Button></Tooltip>}
    </div>
    <RefreshButton label="Refresh users" refreshing={refreshing} onRefresh={onRefresh} />
  </form>;
}

const AccountResults = memo(function AccountResults({ users, ownUserId, onSelect }: {
  users: Account[]; ownUserId: string | null | undefined; onSelect: (user: Account, action: Action) => void
}) {
  const [mobile, setMobile] = useState(() => window.matchMedia(MOBILE_DIRECTORY).matches);
  useEffect(() => {
    const media = window.matchMedia(MOBILE_DIRECTORY);
    const sync = () => setMobile(media.matches);
    media.addEventListener('change', sync);
    sync();
    return () => media.removeEventListener('change', sync);
  }, []);

  if (mobile) return <ul className="account-mobile-list" aria-label="Application user accounts">
    {users.map((user) => <li key={user.clerkUserId}>
      <AccountName user={user} self={user.clerkUserId === ownUserId} />
      <AccountActions user={user} self={user.clerkUserId === ownUserId} onSelect={(action) => onSelect(user, action)} />
      <div className="account-mobile-meta"><span>{roleLabel(user.role)}</span><AccountBadge user={user} /></div>
    </li>)}
  </ul>;

  return <table className="account-table">
    <caption className="sr-only">Application user accounts</caption>
    <thead><tr><th scope="col">User</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Last sign-in</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
    <tbody>{users.map((user) => <tr key={user.clerkUserId}>
      <th scope="row"><AccountName user={user} self={user.clerkUserId === ownUserId} /></th>
      <td>{roleLabel(user.role)}</td>
      <td><AccountBadge user={user} /></td>
      <td className="account-date">{user.lastSignedInAt ? dateTime.format(new Date(user.lastSignedInAt)) : 'Unavailable'}</td>
      <td className="account-actions-cell"><AccountActions user={user} self={user.clerkUserId === ownUserId} onSelect={(action) => onSelect(user, action)} /></td>
    </tr>)}</tbody>
  </table>;
});

function AccountName({ user, self }: { user: Account; self: boolean }) {
  return <div className="account-name">
    <strong title={user.displayName}>{user.displayName}{self && <span className="account-self"> (you)</span>}</strong>
    <span title={user.emailAddress ?? undefined}>{user.emailAddress ?? 'Email unavailable'}</span>
  </div>;
}

function AccountActions({ user, self, onSelect }: { user: Account; self: boolean; onSelect: (action: Action) => void }) {
  const actions: Action[] = ['details'];
  if (!self) {
    actions.push(user.verified ? 'role' : 'verify', user.blocked ? 'unblock' : 'block', user.active ? 'deactivate' : 'activate');
  }
  return <details className="account-menu" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }} onKeyDown={(event) => {
    if (event.key === 'Escape') {
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }
  }}>
    <summary aria-label={'Actions for ' + user.displayName}><Ellipsis size={20} aria-hidden="true" /></summary>
    <div className="account-menu-options">
      {actions.map((action) => <button type="button" key={action} onClick={(event) => {
        const menu = event.currentTarget.closest('details');
        if (menu) {
          menu.open = false;
          menu.querySelector('summary')?.focus();
        }
        onSelect(action);
      }}>{actionLabels[action]}</button>)}
    </div>
  </details>;
}

const actionChanges: Record<Exclude<Action, 'details' | 'role'>, AccessChange> = {
  verify: { verified: true }, block: { blocked: true }, unblock: { blocked: false },
  activate: { active: true }, deactivate: { active: false }
};
const actionDescriptions: Record<Exclude<Action, 'details' | 'role'>, string> = {
  verify: 'After verification, an active, unblocked user can use their assigned workspace role.',
  block: 'Blocking stops this user from accessing the workspace until an administrator unblocks them.',
  unblock: 'Unblocking clears the block. Workspace access still requires an active, verified account with a role.',
  activate: 'Activation clears the inactive state. Workspace access still requires verification, a role, and an unblocked account.',
  deactivate: 'This user will lose workspace access until an administrator reactivates them.'
};

function AccountDialog({ user, action, pending, error, onClose, onSave }: {
  user: Account; action: Action; pending: boolean; error: string | undefined;
  onClose: () => void; onSave: (change: AccessChange, reason: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [role, setRole] = useState(user.role);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const destructive = action === 'block' || action === 'deactivate' || (action === 'role' && role === null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  function close() {
    if (pending) return;
    dialog.current?.close();
    onClose();
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || action === 'details') return;
    if (action === 'role' && role === user.role) return;
    const change = action === 'role' ? { role } : actionChanges[action];
    const parsed = reasonSchema.safeParse(reason.trim() || actionLabels[action]);
    if (!parsed.success) { setReasonError(parsed.error.issues[0]?.message ?? 'Enter a valid reason.'); return; }
    onSave(change, parsed.data);
  }
  return <dialog ref={dialog} className="modal-card account-dialog" aria-labelledby="account-dialog-title" onCancel={(event) => { event.preventDefault(); close(); }}>
    <div className="modal-heading"><h2 id="account-dialog-title">{actionLabels[action]}</h2><ModalCloseButton disabled={pending} onClick={close} /></div>
    <p className="account-dialog-user">{user.displayName}</p>
    {action === 'details' ? <>
      <dl className="account-details">
        <dt>Email</dt><dd>{user.emailAddress ?? 'Unavailable'}</dd>
        <dt>Account ID</dt><dd>{user.clerkUserId}</dd>
        <dt>Last sign-in</dt><dd>{user.lastSignedInAt ? dateTime.format(new Date(user.lastSignedInAt)) : 'Unavailable'}</dd>
        <dt>Role</dt><dd>{roleLabel(user.role)}</dd>
        <dt>Verification</dt><dd>{user.verified ? 'Verified' : 'Under verification'}</dd>
        <dt>Access</dt><dd>{user.active ? 'Active' : 'Inactive'} · {user.blocked ? 'Blocked' : 'Unblocked'}</dd>
      </dl>
    </> : <form className="account-dialog-form" onSubmit={submit}>
      {action === 'role' ? <>
        <label htmlFor="account-role">Workspace role</label>
        <NativeSelect id="account-role" value={role ?? ''} disabled={pending} onChange={(event) => {
          const parsed = roleSchema.safeParse(event.target.value || null);
          if (parsed.success) setRole(parsed.data);
        }}>
          <option value="">Unassigned</option><option value="ADMIN">Administrator</option><option value="DRIVER">Driver</option>
        </NativeSelect>
        {role === null && user.role && <p className="muted">Removing the role stops workspace access until a role is assigned again.</p>}
      </> : <p className="muted">{actionDescriptions[action]}</p>}
      <label htmlFor="account-reason">Reason <span className="muted">(optional)</span></label>
      <textarea id="account-reason" value={reason} maxLength={500} disabled={pending} aria-invalid={Boolean(reasonError)}
        aria-describedby={reasonError ? 'account-reason-error' : undefined} onChange={(event) => { setReason(event.target.value); setReasonError(''); }} rows={2} />
      {reasonError && <p id="account-reason-error" className="error-message" role="alert">{reasonError}</p>}
      {error && <p className="error-message" role="alert">{error}</p>}
      <div className="modal-actions">
        <button className="button button-secondary" type="button" disabled={pending} onClick={close}>Cancel</button>
        <button className={destructive ? 'button button-danger' : 'button'} type="submit" disabled={pending || (action === 'role' && role === user.role)}>
          {pending && <Spinner />}{pending ? 'Saving…' : action === 'role' ? 'Save role' : actionLabels[action]}
        </button>
      </div>
    </form>}
  </dialog>;
}
