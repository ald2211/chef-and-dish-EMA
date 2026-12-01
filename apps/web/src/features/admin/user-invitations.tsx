import { useState, type FormEvent } from 'react';
import { useAuth } from '@clerk/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, MessageCircle } from 'lucide-react';
import { z } from 'zod';
import { apiRequest, apiRequestNoContent } from '../../shared/api.js';
import { EmptyState, ErrorState, LoadingState } from '../../shared/components/data-state.js';
import { Modal } from '../../shared/components/modal.js';
import { getPublicWorkspaceUrl } from '../../shared/workspace-url.js';
import { defaultPhoneCountry, normalizePhone, PhoneField } from './phone-field.js';

const invitationPath = '/users/invitations';
const invitationQueryKey = ['user-invitations'];
const invitationSchema = z.object({ id: z.string(), emailAddress: z.string(), displayName: z.string(), status: z.literal('pending') });
const invitationListSchema = z.object({ data: z.array(invitationSchema) });
const inviteRequestSchema = z.object({ displayName: z.string().trim().min(1).max(160), emailAddress: z.string().trim().email().max(254) }).strict();
const inviteResponseSchema = z.object({ data: invitationSchema.pick({ id: true, emailAddress: true, status: true }) });
type Invitation = z.infer<typeof invitationSchema>;

export function UserInvitations({ active }: { active: boolean }) {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const [delivery, setDelivery] = useState<'email' | 'whatsapp'>('email');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [country, setCountry] = useState(defaultPhoneCountry);
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [validation, setValidation] = useState('');
  const [selected, setSelected] = useState<Invitation | null>(null);
  const internationalPhone = normalizePhone(phone, country);
  const signInUrl = getPublicWorkspaceUrl(window.location.origin);
  const chatUrl = internationalPhone && signInUrl ? `https://wa.me/${internationalPhone.slice(1)}?text=${encodeURIComponent(
    `You've been invited to Chef & Dish.\n\n${signInUrl}\n\nSign in or create an account. An administrator will verify your workspace access.`
  )}` : null;

  async function token() {
    const value = await getToken();
    if (!value) throw new Error('Your session expired. Please sign in again.');
    return value;
  }

  const invitationsQuery = useQuery({
    queryKey: invitationQueryKey,
    enabled: active && delivery === 'email',
    queryFn: async () => apiRequest(invitationPath, await token(), invitationListSchema)
  });
  const send = useMutation({
    mutationFn: async (input: z.infer<typeof inviteRequestSchema>) => apiRequest(invitationPath, await token(), inviteResponseSchema, {
      method: 'POST', body: JSON.stringify(input)
    }),
    onSuccess: async ({ data }) => {
      setName('');
      setEmail('');
      setMessage(`Invitation emailed to ${data.emailAddress}.`);
      await client.invalidateQueries({ queryKey: invitationQueryKey });
    }
  });
  const revoke = useMutation({
    mutationFn: async (id: string) => apiRequestNoContent(`${invitationPath}/${encodeURIComponent(id)}/revoke`, await token(), { method: 'POST' }),
    onSuccess: async () => {
      setSelected(null);
      setMessage('Email invitation revoked.');
      await client.invalidateQueries({ queryKey: invitationQueryKey });
    }
  });

  function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (send.isPending) return;
    setMessage('');
    const input = inviteRequestSchema.safeParse({ displayName: name, emailAddress: email });
    setValidation(input.success ? '' : 'Enter a name and valid email address.');
    if (input.success) send.mutate(input.data);
  }

  const invitations = invitationsQuery.data?.data ?? [];
  return <>
    <section className="panel invitation-panel">
      <div className="panel-heading"><div><h2>Invite to the workspace</h2><p className="muted">Verify the account and assign a role after the recipient signs in.</p></div></div>
      <fieldset className="invitation-delivery">
        <legend>Send via</legend>
        <div className="invitation-toggle" data-delivery={delivery}>
          <span className="invitation-toggle-indicator" aria-hidden="true" />
          <label title="Email">
            <input className="sr-only" type="radio" name="invitation-delivery" aria-label="Email" checked={delivery === 'email'} onChange={() => setDelivery('email')} />
            <Mail size={16} aria-hidden="true" />
          </label>
          <label title="WhatsApp">
            <input className="sr-only" type="radio" name="invitation-delivery" aria-label="WhatsApp" checked={delivery === 'whatsapp'} onChange={() => setDelivery('whatsapp')} />
            <MessageCircle size={16} aria-hidden="true" />
          </label>
        </div>
      </fieldset>
      {delivery === 'email' ? <form className="invitation-form" onSubmit={submitEmail}>
        <label>Name<input autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} maxLength={160} required disabled={send.isPending} /></label>
        <label>Email address<input type="email" autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} required disabled={send.isPending} /></label>
        <button className="button" type="submit" disabled={send.isPending}>{send.isPending ? 'Sending…' : 'Send email invitation'}</button>
        {(validation || send.isError) && <p className="error-message invitation-form-message" role="alert">{validation || send.error?.message}</p>}
      </form> : <div className="invitation-whatsapp">
        <PhoneField country={country} phone={phone} onCountryChange={setCountry} onPhoneChange={setPhone} label="Mobile number" />
        {phone.trim() && !internationalPhone && <p className="muted">Check the mobile number and country code.</p>}
        <p className="muted">{signInUrl ? 'Review and send the prepared sign-in message in WhatsApp.' : 'Configure the public workspace URL to open WhatsApp invitations.'}</p>
        {chatUrl ? <a className="button invitation-open-chat" href={chatUrl} target="_blank" rel="noopener noreferrer">Open WhatsApp</a>
          : <button type="button" className="button" disabled>Open WhatsApp</button>}
      </div>}
      {delivery === 'email' && message && <p className="success-message" role="status">{message}</p>}
    </section>
    {delivery === 'email' && <section className="panel" aria-labelledby="pending-invitations-heading">
      <div className="panel-heading">
        <h2 id="pending-invitations-heading">Pending email invitations</h2>
        <button className="button button-secondary button-small" type="button" disabled={invitationsQuery.isFetching} onClick={() => void invitationsQuery.refetch()}>Refresh</button>
      </div>
      {invitationsQuery.isPending ? <LoadingState label="Loading invitations" />
        : invitationsQuery.isError ? <ErrorState title="Could not load invitations" message={invitationsQuery.error.message} onRetry={() => void invitationsQuery.refetch()} />
        : invitations.length ? <ul className="invitation-list">{invitations.map((invitation) => <li key={invitation.id}>
          <div className="account-name"><strong>{invitation.displayName}</strong><span>{invitation.emailAddress}</span></div>
          <button className="button button-secondary button-small" type="button" aria-label={`Revoke invitation for ${invitation.displayName}`} disabled={revoke.isPending} onClick={() => { revoke.reset(); setSelected(invitation); }}>Revoke</button>
        </li>)}</ul> : <EmptyState title="No pending email invitations" />}
    </section>}
    {selected && <Modal title="Revoke email invitation?" onClose={() => { if (!revoke.isPending) setSelected(null); }}>
      <p>The invitation link sent to {selected.emailAddress} will stop working.</p>
      {revoke.isError && <p className="error-message" role="alert">{revoke.error.message}</p>}
      <div className="modal-actions">
        <button className="button button-secondary" type="button" disabled={revoke.isPending} onClick={() => setSelected(null)}>Cancel</button>
        <button className="button button-danger" type="button" disabled={revoke.isPending} onClick={() => revoke.mutate(selected.id)}>{revoke.isPending ? 'Revoking…' : 'Revoke invitation'}</button>
      </div>
    </Modal>}
  </>;
}
