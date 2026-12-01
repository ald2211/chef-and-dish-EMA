import { useState, type FormEvent } from 'react';
import { useAuth } from '@clerk/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, apiRequestNoContent } from '../../shared/api.js';

function requireToken(token: string | null): string {
  if (!token) throw new Error('Your session expired. Please sign in again.');
  return token;
}

const driverAccountSchema = z.object({ clerkUserId: z.string(), displayName: z.string(), emailAddress: z.string().nullable() });
const driverListSchema = z.object({ data: z.array(driverAccountSchema) });
const invitationListSchema = z.object({ data: z.array(z.object({
  id: z.string(), emailAddress: z.string(), displayName: z.string(), status: z.literal('pending')
})) });
const inviteDriverSchema = z.object({ displayName: z.string().trim().min(1).max(160), emailAddress: z.string().trim().email().max(254) }).strict();

export function AdminDrivers() {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [message, setMessage] = useState('');

  const driversQuery = useQuery({
    queryKey: ['drivers'],
    queryFn: async () => apiRequest('/drivers', requireToken(await getToken()), driverListSchema)
  });
  const invitationsQuery = useQuery({
    queryKey: ['driver-invitations'],
    queryFn: async () => apiRequest('/drivers/invitations', requireToken(await getToken()), invitationListSchema)
  });

  const inviteMutation = useMutation({
    mutationFn: async (input: z.infer<typeof inviteDriverSchema>) => apiRequest(
      '/drivers/invitations', requireToken(await getToken()),
      z.object({ data: z.object({ id: z.string(), emailAddress: z.string(), status: z.string() }) }),
      { method: 'POST', body: JSON.stringify(inviteDriverSchema.parse(input)) }
    ),
    onSuccess: async (result) => {
      setInviteName('');
      setInviteEmail('');
      setMessage(`Invitation sent to ${result.data.emailAddress}. After they sign in, verify them and assign the Driver role in User Management.`);
      await queryClient.invalidateQueries({ queryKey: ['driver-invitations'] });
    }
  });
  const revokeMutation = useMutation({
    mutationFn: async (invitationId: string) => apiRequestNoContent(
      `/drivers/invitations/${invitationId}/revoke`, requireToken(await getToken()), { method: 'POST' }
    ),
    onSuccess: async () => {
      setMessage('Driver invitation revoked.');
      await queryClient.invalidateQueries({ queryKey: ['driver-invitations'] });
    }
  });

  function submitInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage('');
    const parsed = inviteDriverSchema.safeParse({ displayName: inviteName, emailAddress: inviteEmail });
    if (!parsed.success) return;
    inviteMutation.mutate(parsed.data);
  }

  const drivers = driversQuery.data?.data ?? [];
  const invitations = invitationsQuery.data?.data ?? [];

  return <div className="dashboard-grid">
    <section className="section-heading">
      <div><p className="eyebrow">ADMIN WORKSPACE</p><h1>Driver management</h1><p className="muted">Invite drivers, review pending invitations, and manage the roster used for event assignments.</p></div>
      <button className="button button-secondary" type="button" onClick={() => void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['drivers'] }),
        queryClient.invalidateQueries({ queryKey: ['driver-invitations'] })
      ])}>Refresh</button>
    </section>

    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">NEW DRIVER</p><h2>Invite by email</h2><p className="muted">After the recipient signs in, verify their account and assign the Driver role in User Management.</p></div></div>
      <form className="form-grid driver-invite-form" onSubmit={submitInvitation}>
        <label>Driver name<input value={inviteName} onChange={(event) => setInviteName(event.target.value)} maxLength={160} required placeholder="Driver name" /></label>
        <label>Email address<input type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} maxLength={254} required placeholder="driver@example.com" /></label>
        <button className="button" type="submit" disabled={inviteMutation.isPending}>{inviteMutation.isPending ? 'Sending invitation...' : 'Send invitation'}</button>
      </form>
      {inviteMutation.isError && <p className="error-message">{inviteMutation.error.message}</p>}
      {message && <p className="success-message" role="status">{message}</p>}
    </section>

    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">PENDING</p><h2>Invitations</h2></div></div>
      {invitationsQuery.isPending ? <p className="muted">Loading invitations...</p> : invitationsQuery.isError ? <p className="error-message">{invitationsQuery.error.message}</p> : invitations.length ? <ul className="driver-search-results">
        {invitations.map((invitation) => <li key={invitation.id}>
          <span><strong>{invitation.displayName}</strong><small>{invitation.emailAddress}</small></span>
          <button className="button button-secondary button-small" type="button" disabled={revokeMutation.isPending} onClick={() => revokeMutation.mutate(invitation.id)}>Revoke invitation</button>
        </li>)}
      </ul> : <p className="muted">No pending driver invitations.</p>}
      {revokeMutation.isError && <p className="error-message">{revokeMutation.error.message}</p>}
    </section>

    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">ACTIVE ROSTER</p><h2>Drivers</h2></div></div>
      {driversQuery.isPending ? <p className="muted">Loading drivers...</p> : driversQuery.isError ? <p className="error-message">{driversQuery.error.message}</p> : drivers.length ? <ul className="driver-search-results">
        {drivers.map((driver) => <li key={driver.clerkUserId}>
          <span><strong>{driver.displayName}</strong>{driver.emailAddress && <small>{driver.emailAddress}</small>}</span>
          <span className="driver-status">Active</span>
        </li>)}
      </ul> : <p className="muted">No drivers are registered yet.</p>}
    </section>

  </div>;
}
