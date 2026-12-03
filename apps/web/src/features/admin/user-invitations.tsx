import { memo, useId, useState, type FormEvent } from 'react';
import { useAuth } from '@clerk/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, MessageCircle, Send, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { apiRequest, apiRequestNoContent } from '../../shared/api.js';
import { EmptyState, ErrorState, LoadingState } from '../../shared/components/data-state.js';
import { RefreshButton, Tooltip } from '../../shared/components/tooltip.js';
import { PageNavigation } from '../../shared/components/page-navigation.js';
import { Button, Input, Spinner } from '../../shared/components/ui.js';
import { Modal } from '../../shared/components/modal.js';
import { getPublicWorkspaceUrl } from '../../shared/workspace-url.js';
import { defaultPhoneCountry, normalizePhone, PhoneField } from './phone-field.js';

const invitationPath = '/users/invitations';
const invitationQueryKey = ['user-invitations'];
const invitationSchema = z.object({ id: z.string(), emailAddress: z.string(), displayName: z.string(), status: z.literal('pending') });
const invitationListSchema = z.object({ data: z.array(invitationSchema) });
const inviteRequestSchema = z.object({
  displayName: z.string().trim().min(1, 'Enter a name.').max(160),
  emailAddress: z.string().trim().email('Enter a valid email address.').max(254)
}).strict();
const inviteResponseSchema = z.object({ data: invitationSchema.pick({ id: true, emailAddress: true, status: true }) });
type Invitation = z.infer<typeof invitationSchema>;

export const UserInvitations = memo(function UserInvitations({ active }: { active: boolean }) {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const [delivery, setDelivery] = useState<'email' | 'whatsapp'>('email');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [country, setCountry] = useState(defaultPhoneCountry);
  const [phone, setPhone] = useState('');
  const [validation, setValidation] = useState<{ displayName?: string | undefined; emailAddress?: string | undefined }>({});
  const [selected, setSelected] = useState<Invitation | null>(null);
  const [page, setPage] = useState(0);
  const errorsId = useId();
  const internationalPhone = delivery === 'whatsapp' ? normalizePhone(phone, country) : null;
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
      setPage(0);
      toast.success(`Invitation emailed to ${data.emailAddress}.`);
      await client.invalidateQueries({ queryKey: invitationQueryKey });
    }
  });
  const revoke = useMutation({
    mutationFn: async (id: string) => apiRequestNoContent(`${invitationPath}/${encodeURIComponent(id)}/revoke`, await token(), { method: 'POST' }),
    onSuccess: async () => {
      setSelected(null);
      toast.success('Email invitation revoked.');
      await client.invalidateQueries({ queryKey: invitationQueryKey });
    }
  });

  function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (send.isPending) return;
    const input = inviteRequestSchema.safeParse({ displayName: name, emailAddress: email });
    if (!input.success) {
      const { fieldErrors } = z.flattenError(input.error);
      setValidation({ displayName: fieldErrors.displayName?.[0], emailAddress: fieldErrors.emailAddress?.[0] });
      const first = event.currentTarget.elements.namedItem(fieldErrors.displayName ? 'displayName' : 'emailAddress');
      if (first instanceof HTMLInputElement) first.focus();
      return;
    }
    setValidation({});
    send.mutate(input.data);
  }

  const invitations = invitationsQuery.data?.data ?? [];
  const pageSize = 10;
  const index = Math.min(page, Math.max(0, Math.ceil(invitations.length / pageSize) - 1));
  return <>
    <section className="panel invitation-panel">
      <div className="panel-heading invitation-heading">
        <h2>New invitation</h2>
        <fieldset className="invitation-delivery" disabled={send.isPending}>
        <legend className="sr-only">Send via</legend>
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
      </div>
      <p className="muted invitation-help">Verify the account and assign a role after the recipient signs in.</p>
      {delivery === 'email' ? <form className="invitation-form" onSubmit={submitEmail} noValidate>
        <label className="invitation-name-field">Name
          <Input name="displayName" autoComplete="off" value={name} maxLength={160} required disabled={send.isPending}
            aria-invalid={Boolean(validation.displayName)} aria-describedby={validation.displayName ? `${errorsId}-name` : undefined}
            onChange={(event) => { setName(event.target.value); setValidation((current) => ({ ...current, displayName: undefined })); }} />
        </label>
        <label>Email address
          <Input name="emailAddress" type="email" autoComplete="off" value={email} maxLength={254} required disabled={send.isPending}
            aria-invalid={Boolean(validation.emailAddress)} aria-describedby={validation.emailAddress ? `${errorsId}-email` : undefined}
            onChange={(event) => { setEmail(event.target.value); setValidation((current) => ({ ...current, emailAddress: undefined })); }} />
        </label>
        <Tooltip label="Send email invitation">
          <Button className="invitation-send" size="icon" type="submit" aria-label="Send email invitation" disabled={send.isPending} aria-busy={send.isPending}>
            {send.isPending ? <Spinner /> : <Send size={17} aria-hidden="true" />}
          </Button>
        </Tooltip>
        {validation.displayName && <p id={`${errorsId}-name`} className="invitation-field-error invitation-name-error" role="alert">{validation.displayName}</p>}
        {validation.emailAddress && <p id={`${errorsId}-email`} className="invitation-field-error invitation-email-error" role="alert">{validation.emailAddress}</p>}
        {send.isError && <p className="error-message invitation-form-message" role="alert">{send.error.message}</p>}
      </form> : <div className="invitation-whatsapp">
        <PhoneField country={country} phone={phone} onCountryChange={setCountry} onPhoneChange={setPhone} label="Mobile number" required
          error={phone.trim() && !internationalPhone ? 'Enter a valid number for the selected country code.' : undefined}
          action={chatUrl ? <Tooltip label="Open WhatsApp">
            <a className="button button-icon invitation-open-chat" aria-label="Open WhatsApp" href={chatUrl} target="_blank" rel="noopener noreferrer">
              <MessageCircle size={17} aria-hidden="true" />
            </a>
          </Tooltip> : <Button className="invitation-open-chat" size="icon" aria-label="Open WhatsApp" disabled>
            <MessageCircle size={17} aria-hidden="true" />
          </Button>} />
        <p className="muted">{signInUrl ? 'Review and send the prepared sign-in message in WhatsApp.' : 'Configure the public workspace URL to open WhatsApp invitations.'}</p>
      </div>}
    </section>
    {delivery === 'email' && <section className="panel" aria-labelledby="pending-invitations-heading">
      <div className="panel-heading">
        <h2 id="pending-invitations-heading">Pending email invitations</h2>
        <RefreshButton label="Refresh invitations" refreshing={invitationsQuery.isFetching} onRefresh={() => void invitationsQuery.refetch()} />
      </div>
      {invitationsQuery.isPending ? <LoadingState label="Loading invitations" />
        : invitationsQuery.isError ? <ErrorState title="Could not load invitations" message={invitationsQuery.error.message} onRetry={() => void invitationsQuery.refetch()} />
        : invitations.length ? <ul className="invitation-list">{invitations.slice(index * pageSize, (index + 1) * pageSize).map((invitation) => <li key={invitation.id}>
          <div className="account-name"><strong>{invitation.displayName}</strong><span>{invitation.emailAddress}</span></div>
          <Tooltip label="Revoke invitation"><Button variant="ghost" size="icon" aria-label={`Revoke invitation for ${invitation.displayName}`} disabled={revoke.isPending}
            onClick={() => { revoke.reset(); setSelected(invitation); }}><XCircle size={17} aria-hidden="true" /></Button></Tooltip>
        </li>)}</ul> : <EmptyState title="No pending email invitations" />}
      <PageNavigation label="Invitations pagination" index={index} hasNext={(index + 1) * pageSize < invitations.length}
        busy={invitationsQuery.isFetching || revoke.isPending} onFirst={() => setPage(0)}
        onPrevious={() => setPage(index - 1)} onNext={() => setPage(index + 1)} />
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
});
