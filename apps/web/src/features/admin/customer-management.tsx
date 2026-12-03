import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useAuth } from '@clerk/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronRight, LockKeyhole, Pencil, UserRoundPlus } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { ApiError, apiRequest } from '../../shared/api.js';
import { EmptyState, ErrorState, LoadingState } from '../../shared/components/data-state.js';
import { Modal } from '../../shared/components/modal.js';
import { Tooltip } from '../../shared/components/tooltip.js';
import { Button, Input, Spinner } from '../../shared/components/ui.js';
import { normalizePhone, PhoneField, splitPhone } from './phone-field.js';

const billingProfileSchema = z.object({
  name: z.string().trim().min(1, 'Enter the customer name.').max(160, 'Use 160 characters or fewer.'),
  billingEmail: z.string().trim().email('Enter a valid billing email.').max(254).toLowerCase().optional(),
  phone: z.string().regex(/^\+[1-9]\d{2,14}$/, 'Enter a phone number.'),
  billingAddress: z.string().trim().min(1).max(500, 'Use 500 characters or fewer.').optional()
}).strict();
const customerSchema = z.object({
  id: z.string(), name: z.string(), billingEmail: z.string().optional(), phone: z.string().optional(),
  billingAddress: z.string().optional(), billingLocked: z.boolean().default(false)
});
export const customerResponseSchema = z.object({
  data: z.array(customerSchema), pagination: z.object({ nextCursor: z.string().nullable() })
});
export type Customer = z.infer<typeof customerSchema>;
type BillingProfile = z.infer<typeof billingProfileSchema>;
type CustomerField = keyof BillingProfile;
type FieldErrors = Partial<Record<CustomerField, string | undefined>>;

export function CustomerManagement({ customers, loading, error, search, onSearch, pagination, onRetry, onCreated, onUpdated, onViewInvoices }: {
  customers: Customer[]; loading: boolean; error: string | undefined; search: string; pagination: ReactNode;
  onSearch: (search: string) => void; onRetry: () => void; onCreated: (customer: Customer) => void;
  onUpdated: (customer: Customer) => void; onViewInvoices: (customer: Customer) => void
}) {
  const addId = useId();
  const [addOpen, setAddOpen] = useState(false);
  const [addVersion, setAddVersion] = useState(0);
  const [editing, setEditing] = useState<Customer | null>(null);

  return <section className="panel customer-management" aria-label="Customers">
    <div className="panel-heading customer-management-heading">
      <h2>Customers</h2>
      <Tooltip label={addOpen ? 'Hide customer form' : 'Add customer'}><Button size="icon" aria-label={addOpen ? 'Hide customer form' : 'Add customer'}
        aria-expanded={addOpen} aria-controls={addId} onClick={() => setAddOpen(!addOpen)}>
        <UserRoundPlus size={18} aria-hidden="true" />
      </Button></Tooltip>
    </div>
    <div className="customer-add-editor" data-state={addOpen ? 'open' : 'closed'}>
      <div id={addId} className="allocation-editor-content" inert={!addOpen}>
        <div className="allocation-editor-body">
          <CustomerEditor key={addVersion} onSaved={(customer) => {
            setAddOpen(false);
            setAddVersion((value) => value + 1);
            onCreated(customer);
          }} />
        </div>
      </div>
    </div>
    <Input className="customer-list-search" type="search" aria-label="Search customers" placeholder="Search customers"
      maxLength={254} value={search} onChange={(event) => onSearch(event.target.value)} />
    {loading ? <LoadingState label="Loading customers" layout="table" />
      : error && customers.length === 0 ? <ErrorState title="Could not load customers" message={error} onRetry={onRetry} />
      : customers.length === 0 ? <EmptyState centered title={search.trim() ? 'No matching customers' : 'No customers yet'} />
      : <ul className="customer-list" aria-label="Customer list">
          {customers.map((customer) => <li key={customer.id}>
            <button type="button" className="customer-invoices-link" aria-label={`View invoices for ${customer.name}`} onClick={() => onViewInvoices(customer)}>
              <span><strong>{customer.name}</strong>
                {(customer.billingEmail || customer.phone) && <small>{customer.billingEmail ?? customer.phone}</small>}
              </span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
            {customer.billingLocked
              ? <span className="customer-locked"><LockKeyhole size={14} aria-hidden="true" /> <span>Billing locked</span></span>
              : <Tooltip label="Edit customer"><Button variant="ghost" size="icon" aria-label={`Edit customer ${customer.name}`}
                onClick={() => setEditing(customer)}><Pencil size={16} aria-hidden="true" /></Button></Tooltip>}
          </li>)}
        </ul>}
    {error && customers.length > 0 && <p className="error-message" role="alert">{error}</p>}
    {pagination}
    {editing && <CustomerEditor key={editing.id} customer={editing} onSaved={(customer) => { setEditing(null); onUpdated(customer); }} onClose={() => setEditing(null)} />}
  </section>;
}

function CustomerEditor({ customer, onSaved, onClose }: {
  customer?: Customer; onSaved: (customer: Customer) => void; onClose?: () => void
}) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const id = useId();
  const [contact, setContact] = useState({ name: customer?.name ?? '', billingEmail: customer?.billingEmail ?? '', billingAddress: customer?.billingAddress ?? '' });
  const [telephone, setTelephone] = useState(() => splitPhone(customer?.phone ?? ''));
  const [errors, setErrors] = useState<FieldErrors>({});
  const save = useMutation({
    mutationFn: async (body: BillingProfile) => {
      const token = await getToken();
      if (!token) throw new Error('Your session expired. Please sign in again.');
      return apiRequest(customer ? `/customers/${customer.id}` : '/customers', token, z.object({ data: customerSchema }), {
        method: customer ? 'PUT' : 'POST', body: JSON.stringify(body)
      });
    },
    onSuccess: async ({ data }) => {
      toast.success(customer ? 'Customer updated.' : 'Customer created.');
      onSaved(data);
      await queryClient.invalidateQueries({ queryKey: ['customers'] });
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.code === 'CUSTOMER_BILLING_LOCKED') {
        await queryClient.invalidateQueries({ queryKey: ['customers'] });
      }
    }
  });
  const isLocked = save.error instanceof ApiError && save.error.code === 'CUSTOMER_BILLING_LOCKED';
  const disabled = save.isPending || isLocked;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const phone = normalizePhone(telephone.phone, telephone.country);
    const parsed = billingProfileSchema.safeParse({
      name: contact.name, billingEmail: contact.billingEmail.trim() || undefined,
      billingAddress: contact.billingAddress.trim() || undefined, phone: phone ?? ''
    });
    const fieldErrors: FieldErrors = parsed.success ? {} : Object.fromEntries(parsed.error.issues.map(({ path, message }) => [path[0], message]));
    if (phone === null && telephone.phone.trim()) fieldErrors.phone = 'Enter a phone number that matches the selected country code.';
    setErrors(fieldErrors);
    const firstError = Object.keys(fieldErrors)[0];
    if (firstError) {
      const input = event.currentTarget.elements.namedItem(firstError);
      if (input instanceof HTMLElement) input.focus();
      return;
    }
    if (parsed.success) save.mutate(parsed.data);
  }

  function update(field: keyof typeof contact, value: string) {
    setContact((current) => ({ ...current, [field]: value }));
    clearError(field);
  }

  function clearError(field: CustomerField) {
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  function attributes(field: keyof typeof contact) {
    return { name: field, value: contact[field], disabled, 'aria-invalid': Boolean(errors[field]),
      'aria-describedby': errors[field] ? `${id}-${field}` : undefined };
  }

  function feedback(field: keyof typeof contact) {
    return errors[field] && <small id={`${id}-${field}`} className="customer-field-error" role="alert">{errors[field]}</small>;
  }

  const form = <form className="customer-form" noValidate onSubmit={submit}>
    <div>
      <label>Name<Input {...attributes('name')} required maxLength={160} onChange={(event) => update('name', event.target.value)} /></label>
      {feedback('name')}
    </div>
    <div>
      <label>Billing email<Input {...attributes('billingEmail')} type="email" maxLength={254} onChange={(event) => update('billingEmail', event.target.value)} /></label>
      {feedback('billingEmail')}
    </div>
    <PhoneField {...telephone} error={errors.phone} disabled={disabled} required
      onCountryChange={(country) => { setTelephone((current) => ({ ...current, country })); clearError('phone'); }}
      onPhoneChange={(phone) => { setTelephone((current) => ({ ...current, phone })); clearError('phone'); }} />
    <div>
      <label>Billing address<Input {...attributes('billingAddress')} maxLength={500} onChange={(event) => update('billingAddress', event.target.value)} /></label>
      {feedback('billingAddress')}
    </div>
    {save.isError && <p className="error-message" role="alert">{save.error.message}</p>}
    <div className="customer-form-actions">
      {onClose && <Button variant="outline" disabled={save.isPending} onClick={onClose}>Cancel</Button>}
      <Button type="submit" disabled={disabled} aria-busy={save.isPending}>
        {save.isPending ? <Spinner /> : <Check size={16} aria-hidden="true" />}{save.isPending ? 'Saving…' : customer ? 'Save changes' : 'Save customer'}
      </Button>
    </div>
  </form>;

  return onClose ? <Modal title="Edit customer" onClose={onClose} closeDisabled={save.isPending}>{form}</Modal> : form;
}
