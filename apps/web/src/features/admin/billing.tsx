import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '@clerk/react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, CircleCheck, FileDown, FilePlus2, ListPlus, MessageCircle, Pencil, Plus, Printer, Receipt, SlidersHorizontal, Trash2, UsersRound, Wallet, X } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingState } from '../../shared/components/data-state.js';
import { ModalCloseButton } from '../../shared/components/modal.js';
import { SearchablePicker } from '../../shared/components/searchable-picker.js';
import { RefreshButton, Tooltip } from '../../shared/components/tooltip.js';
import { Button, NativeSelect, Spinner } from '../../shared/components/ui.js';
import { WorkspaceBreadcrumb } from '../../shared/components/workspace-breadcrumb.js';
import { z } from 'zod';
import { apiRequest, eventAuditResponseSchema, type EventSummary } from '../../shared/api.js';
import { saveInvoicePdf, type InvoiceDocument } from './invoice-pdf.js';
import { InvoiceWhatsAppShare } from './invoice-whatsapp-share.js';
import { CustomerManagement, customerResponseSchema, type Customer } from './customer-management.js';
import { PageNavigation } from '../../shared/components/page-navigation.js';
import { useBillingPagination } from './billing-pagination.js';

function requireToken(token: string | null): string {
  if (!token) throw new Error('Your session expired. Please sign in again.');
  return token;
}

function newKey(): string { return crypto.randomUUID(); }

function parseMinorUnits(value: string): number | null {
  const normalized = value.trim();
  if (!/^(0|[1-9]\d*)(\.\d{1,2})?$/.test(normalized)) return null;
  const [whole = '0', fraction = ''] = normalized.split('.');
  const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
}

function money(minor: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(minor / 100);
}

function minorInput(minor: number): string {
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
}

function percentOf(amount: bigint, rateBps: number): bigint {
  return (amount * BigInt(rateBps) + 5000n) / 10000n;
}

const invoiceSchema = z.object({
  id: z.string(), customerId: z.string(), eventId: z.string().optional(), currency: z.literal('INR'),
  status: z.enum(['DRAFT', 'ISSUED']),
  lines: z.array(z.object({
    description: z.string(), quantity: z.number(),
    lineSubtotalMinor: z.number(), discountMinor: z.number(),
    shortageSource: z.object({ itemId: z.string(), locationId: z.string() }).optional()
  })),
  subtotalMinor: z.number(), discountMinor: z.number(), taxRateBps: z.number(), taxMinor: z.number(),
  invoiceDiscountRateBps: z.number().optional(),
  totalMinor: z.number(), paidMinor: z.number(), creditedMinor: z.number(), dueMinor: z.number(),
  paymentStatus: z.enum(['NOT_PAYABLE', 'UNPAID', 'PARTIALLY_PAID', 'PAID', 'CREDITED']),
  invoiceNumber: z.string().optional(), createdAt: z.string(), issuedAt: z.string().optional(),
  lastUpdatedByClerkUserId: z.string().optional(), updatedAt: z.string().optional()
});
const invoicePageSchema = z.object({ data: z.array(invoiceSchema), pagination: z.object({ nextCursor: z.string().nullable() }) });
const createdInvoiceSchema = z.object({ data: invoiceSchema });
const eventLoadedItemsSchema = z.object({
  data: z.array(z.object({ itemId: z.string(), name: z.string(), quantity: z.number().int().positive() })),
  pagination: invoicePageSchema.shape.pagination
});
const paymentResponseSchema = z.object({ data: z.object({ id: z.string(), amountMinor: z.number(), paymentMethod: z.string(), createdAt: z.string() }), invoice: invoiceSchema });
const paymentPageSchema = z.object({ data: z.array(z.object({ id: z.string(), amountMinor: z.number(), paymentMethod: z.string(), reference: z.string().optional(), createdAt: z.string() })), pagination: z.object({ nextCursor: z.string().nullable() }) });
const creditNoteSchema = z.object({ id: z.string(), invoiceId: z.string(), creditNoteNumber: z.string(), amountMinor: z.number(), reason: z.string(), recordedByClerkUserId: z.string(), createdAt: z.string() });
const creditNotePageSchema = z.object({ data: z.array(creditNoteSchema), pagination: z.object({ nextCursor: z.string().nullable() }) });
const creditNoteResponseSchema = z.object({ data: creditNoteSchema, invoice: invoiceSchema });
const waiverRequestSchema = z.object({ amountMinor: z.number().int().positive(), reason: z.string().trim().min(1).max(240) }).strict();
const paymentStatusLabels = {
  NOT_PAYABLE: 'Not payable', UNPAID: 'Unpaid', PARTIALLY_PAID: 'Partially paid', PAID: 'Paid', CREDITED: 'Settled'
};

interface InvoiceLineDraft {
  rowId: string;
  description: string;
  quantity: string;
  price: string;
  eventItemId?: string;
  shortageSource?: { itemId: string; locationId: string };
}

function blankLine(): InvoiceLineDraft { return { rowId: crypto.randomUUID(), description: '', quantity: '1', price: '' }; }
const MAX_INVOICE_LINES = 100;
const paymentRequestSchema = z.object({
  amountMinor: z.number().int().positive().safe(), paymentMethod: z.enum(['UPI', 'CASH', 'BANK_TRANSFER', 'CARD', 'CHEQUE']),
  reference: z.string().trim().min(1).max(120).optional()
}).strict();
const draftLineSchema = z.object({
  description: z.string().trim().min(1).max(240), quantity: z.number().int().positive().safe(),
  linePriceMinor: z.number().int().nonnegative().safe()
}).strict();
const billingSections = [['invoices', 'Invoices', Receipt], ['customers', 'Customers', UsersRound]] as const;
const mobileInvoiceFilters = '(width < 768px)';
type DraftFields = {
  taxRateBps: number;
  invoiceDiscountMinor?: number;
  invoiceDiscountRateBps?: number;
  lines: Array<{ description: string; quantity: number; linePriceMinor: number; shortageSource?: InvoiceLineDraft['shortageSource'] }>;
};

function linePrice(line: z.infer<typeof invoiceSchema>['lines'][number]): number {
  return line.lineSubtotalMinor + line.discountMinor;
}

function missingDescription(name: string | null | undefined): string {
  return `${name ?? 'Inventory item'} (missing)`;
}

function legacyMissingItemId(line: InvoiceLineDraft): string | undefined {
  const itemId = line.shortageSource?.itemId;
  return itemId && line.description === `Confirmed missing stock (${itemId})` ? itemId : undefined;
}

function hasLineContent(line: InvoiceLineDraft): boolean {
  return Boolean(line.description.trim() || line.price.trim() || line.quantity !== '1' || line.shortageSource || line.eventItemId);
}

export function AdminBilling({ events, invoiceEventId }: { events: EventSummary[]; invoiceEventId: string | undefined }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [view, setView] = useState<'invoices' | 'customers'>('invoices');
  const [draftOpen, setDraftOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [mobileFilters, setMobileFilters] = useState(() => window.matchMedia(mobileInvoiceFilters).matches);
  const [recentCustomer, setRecentCustomer] = useState<{ id: string; name: string } | null>(null);
  const [directoryCustomer, setDirectoryCustomer] = useState<Customer | null>(null);
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerSearchTerm, setCustomerSearchTerm] = useState('');

  const [customerId, setCustomerId] = useState('');
  const [eventId, setEventId] = useState('');
  const [taxPercent, setTaxPercent] = useState('0');
  const [discountAmount, setDiscountAmount] = useState('');
  const [discountPercentage, setDiscountPercentage] = useState('');
  const [discountMode, setDiscountMode] = useState<'amount' | 'percentage'>('amount');
  const [lines, setLines] = useState<InvoiceLineDraft[]>([blankLine()]);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null);
  const [invoiceCustomerFilter, setInvoiceCustomerFilter] = useState('');
  const [invoiceEventFilter, setInvoiceEventFilter] = useState(invoiceEventId ?? '');
  const [invoiceBalanceFilter, setInvoiceBalanceFilter] = useState(invoiceEventId === undefined ? '' : 'PENDING');
  const [invoiceSelection, setInvoiceSelection] = useState<'auto' | 'list' | { id: string }>(invoiceEventId === undefined ? 'list' : 'auto');
  const openInvoiceId = typeof invoiceSelection === 'object' ? invoiceSelection.id : undefined;
  const invoiceHeading = useRef<HTMLHeadingElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const focusRegister = useRef(invoiceEventId !== undefined);
  const invoiceHeadingId = useId();
  const composerId = useId();
  const filtersId = useId();
  const tabsId = useId();

  useEffect(() => {
    const timer = window.setTimeout(() => setCustomerSearchTerm(customerSearch.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [customerSearch]);

  useEffect(() => {
    const media = window.matchMedia(mobileInvoiceFilters);
    const sync = () => setMobileFilters(media.matches);
    media.addEventListener('change', sync);
    sync();
    return () => media.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (view === 'invoices' && (focusRegister.current || (invoiceEventId !== undefined && openInvoiceId))) {
      focusRegister.current = false;
      invoiceHeading.current?.focus({ preventScroll: true });
      workspace.current?.scrollIntoView({ block: 'start' });
    }
  }, [invoiceEventId, openInvoiceId, view, invoiceCustomerFilter]);

  const customersQuery = useInfiniteQuery({
    queryKey: ['customers'], initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '100' });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/customers?${params}`, requireToken(await getToken()), customerResponseSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const customerSearchQuery = useInfiniteQuery({
    queryKey: ['customers', 'search', customerSearchTerm], enabled: view === 'customers' && Boolean(customerSearchTerm),
    initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '100', search: customerSearchTerm });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/customers?${params}`, requireToken(await getToken()), customerResponseSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const invoicesQuery = useInfiniteQuery({
    queryKey: ['invoices', invoiceCustomerFilter, invoiceEventFilter, invoiceBalanceFilter], initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '50' });
      if (pageParam !== 'first') params.set('after', pageParam);
      if (invoiceCustomerFilter) params.set('customerId', invoiceCustomerFilter);
      if (invoiceEventFilter) params.set('eventId', invoiceEventFilter);
      if (invoiceBalanceFilter) params.set('balance', invoiceBalanceFilter);
      return apiRequest(`/invoices?${params}`, requireToken(await getToken()), invoicePageSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const eventAuditQuery = useQuery({
    queryKey: ['reports', 'event-audit', eventId, 'shortage-lines'], enabled: Boolean(eventId),
    queryFn: async () => apiRequest(`/reports/events/${eventId}/audit?limit=100`, requireToken(await getToken()), eventAuditResponseSchema)
  });
  const eventItemsQuery = useInfiniteQuery({
    queryKey: ['inventory', 'event-loaded-items', eventId], enabled: Boolean(eventId), initialPageParam: '',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(MAX_INVOICE_LINES) });
      if (pageParam) params.set('after', pageParam);
      return apiRequest(`/inventory/events/${eventId}/loaded-items?${params}`, requireToken(await getToken()), eventLoadedItemsSchema);
    },
    getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });

  const customerDirectoryQuery = customerSearchTerm ? customerSearchQuery : customersQuery;
  const customerPager = useBillingPagination(customerSearchTerm, customerDirectoryQuery);
  const invoicePager = useBillingPagination([invoiceCustomerFilter, invoiceEventFilter, invoiceBalanceFilter].join(':'), invoicesQuery);
  const customerSearchPending = customerSearch.trim() !== customerSearchTerm;
  const customersById = new Map([
    ...(directoryCustomer ? [directoryCustomer] : []),
    ...(customerSearchQuery.data?.pages.flatMap((page) => page.data) ?? []),
    ...(customersQuery.data?.pages.flatMap((page) => page.data) ?? [])
  ].map((customer) => [customer.id, customer]));
  const customers = [...customersById.values()];
  const invoices = invoicesQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const displayedInvoices = invoicePager.page?.data ?? [];
  const singleInvoiceId = invoices.length === 1 && !invoicesQuery.hasNextPage ? invoices[0]?.id : undefined;
  const shouldCheckAllEventInvoices = Boolean(invoiceEventId) && invoiceEventFilter === invoiceEventId && invoiceBalanceFilter === 'PENDING'
    && invoices.length === 0 && !invoicesQuery.hasNextPage;
  useEffect(() => {
    if (invoiceSelection === 'auto' && invoicesQuery.isSuccess && !invoicesQuery.isFetching) {
      if (shouldCheckAllEventInvoices) {
        setInvoiceBalanceFilter('');
        return;
      }
      setInvoiceSelection(singleInvoiceId ? { id: singleInvoiceId } : 'list');
    }
  }, [invoiceSelection, invoicesQuery.isSuccess, invoicesQuery.isFetching, shouldCheckAllEventInvoices, singleInvoiceId]);

  const cachedInvoice = invoices.find((invoice) => invoice.id === openInvoiceId);
  const invoiceDetailQuery = useQuery({
    queryKey: ['invoices', 'detail', openInvoiceId],
    enabled: openInvoiceId !== undefined,
    queryFn: async () => apiRequest(`/invoices/${openInvoiceId}`, requireToken(await getToken()), createdInvoiceSchema),
    placeholderData: () => cachedInvoice ? { data: cachedInvoice } : undefined
  });
  const openInvoice = invoiceDetailQuery.data?.data;
  const emptyInvoiceMessage = invoiceBalanceFilter === 'PENDING' ? 'No invoices with a balance due match these filters.'
    : invoiceEventFilter && !invoiceCustomerFilter && !invoiceBalanceFilter ? 'No invoices are linked to this event.'
    : invoiceCustomerFilter && !invoiceEventFilter && !invoiceBalanceFilter ? 'This customer has no invoices yet.'
    : invoiceEventFilter || invoiceBalanceFilter ? 'No invoices match these filters.'
    : 'No invoices yet.';
  const eventNames = new Map(events.map((event) => [event.id, event.name]));
  const customerOptions = customers.map(({ id, name, billingEmail }) => ({ id, name, detail: billingEmail ?? null }));
  const draftCustomerOptions = recentCustomer && !customersById.has(recentCustomer.id) ? [recentCustomer, ...customerOptions] : customerOptions;
  const eventOptions = events.map(({ id, name }) => ({ id, name }));
  const previouslyBilledSources = new Set(invoices.flatMap((invoice) => invoice.lines.flatMap((line) => line.shortageSource ? [`${invoice.eventId}:${line.shortageSource.itemId}:${line.shortageSource.locationId}`] : [])));
  const missingLines = eventAuditQuery.data?.data.stock.reconciliation?.lines.filter((line) => line.missingQuantity > 0) ?? [];
  const missingNames = new Map(missingLines.map((line) => [line.itemId, line.itemName]));
  const waitingForMissingNames = Boolean(eventId) && !eventAuditQuery.data && lines.some(legacyMissingItemId);
  const loadedItems = eventItemsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const availableEventItems = loadedItems.filter((item) => !lines.some((line) => !line.shortageSource &&
    (line.eventItemId === item.itemId || (line.description.trim() === item.name && Number(line.quantity) === item.quantity))));
  const subtotal = lines.reduce((sum, line) => sum + BigInt(parseMinorUnits(line.price) ?? 0), 0n);
  const discountValue = parseMinorUnits((discountMode === 'amount' ? discountAmount : discountPercentage) || '0');
  const discountMinor = discountValue === null ? null : discountMode === 'amount'
    ? BigInt(discountValue)
    : discountValue <= 10000 ? percentOf(subtotal, discountValue) : null;
  const discountFits = discountMinor !== null && discountMinor <= subtotal;
  const taxable = discountFits ? subtotal - discountMinor : null;
  const taxRateBps = parseMinorUnits(taxPercent);
  const tax = taxable !== null && taxRateBps !== null && taxRateBps <= 10000
    ? percentOf(taxable, taxRateBps) : null;

  const createDraft = useMutation({
    mutationFn: async (body: DraftFields & { customerId: string; eventId?: string }) => apiRequest('/invoices', requireToken(await getToken()), createdInvoiceSchema, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => {
      toast.success('Invoice draft saved. Review and issue it from the invoice list.'); setDraftError(null);
      setLines([blankLine()]); resetDiscount(); setDraftOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['invoices'] });
    }
  });

  const updateDraft = useMutation({
    mutationFn: async (input: { invoiceId: string; body: DraftFields & { eventId: string | null } }) => apiRequest(
      `/invoices/${input.invoiceId}`, requireToken(await getToken()), createdInvoiceSchema,
      { method: 'PATCH', body: JSON.stringify(input.body) }
    ),
    onSuccess: async () => {
      toast.success('Invoice draft updated and totals recalculated.'); setDraftError(null); setEditingInvoiceId(null);
      setLines([blankLine()]); setCustomerId(''); setEventId(''); setTaxPercent('0'); resetDiscount(); setDraftOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['invoices'] });
    }
  });
  const savingDraft = createDraft.isPending || updateDraft.isPending;

  function resetDiscount() {
    setDiscountMode('amount');
    setDiscountAmount('');
    setDiscountPercentage('');
  }

  function startEditing(invoice: z.infer<typeof invoiceSchema>, customerName: string) {
    setDraftOpen(true);
    setEditingInvoiceId(invoice.id);
    setRecentCustomer({ id: invoice.customerId, name: customerName });
    setCustomerId(invoice.customerId);
    setEventId(invoice.eventId ?? '');
    setTaxPercent(String(invoice.taxRateBps / 100));
    const rate = invoice.invoiceDiscountRateBps;
    const usePercentage = rate !== undefined && !invoice.lines.some((line) => line.discountMinor > 0);
    setDiscountMode(usePercentage ? 'percentage' : 'amount');
    setDiscountAmount(!usePercentage && invoice.discountMinor ? minorInput(invoice.discountMinor) : '');
    setDiscountPercentage(usePercentage ? String(rate / 100) : '');
    setLines(invoice.lines.map((line) => ({
      rowId: crypto.randomUUID(), description: line.description, quantity: String(line.quantity),
      price: minorInput(linePrice(line)),
      ...(line.shortageSource ? { shortageSource: line.shortageSource } : {})
    })));
    setDraftError(null);
  }

  function renderInvoice(invoice: z.infer<typeof invoiceSchema>) {
    const customer = customersById.get(invoice.customerId);
    const name = customer?.name ?? (recentCustomer?.id === invoice.customerId ? recentCustomer.name : 'Customer');
    const eventName = invoice.eventId ? eventNames.get(invoice.eventId) : undefined;
    if (!openInvoiceId) {
      const label = invoice.status === 'DRAFT' ? 'Draft invoice' : invoice.invoiceNumber ?? 'Issued invoice';
      return <button key={invoice.id} className="invoice-shortcut-option" type="button"
        aria-label={invoice.status === 'DRAFT' ? `Open draft for ${name}` : `Open invoice ${invoice.invoiceNumber ?? name}`}
        onClick={() => { focusRegister.current = true; setInvoiceSelection({ id: invoice.id }); setDraftOpen(false); }}>
        <span className="invoice-row-name"><strong>{label}</strong><small>{name}{eventName ? ` · ${eventName}` : ''}</small></span>
        <span className="invoice-row-amount"><strong>{money(invoice.totalMinor)}</strong><small>{invoice.status === 'DRAFT' ? 'Draft' : invoice.dueMinor > 0 ? `${money(invoice.dueMinor)} due` : paymentStatusLabels[invoice.paymentStatus]}</small></span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>;
    }
    return <InvoiceCard key={invoice.id} invoice={invoice} customerName={name}
      {...(customer ? { customerDetails: customer } : {})} {...(eventName ? { eventName } : {})} onEdit={() => startEditing(invoice, name)} />;
  }

  function cancelEditing() {
    setEditingInvoiceId(null); setLines([blankLine()]); setCustomerId(''); setEventId(''); setTaxPercent('0'); resetDiscount(); setDraftError(null); setDraftOpen(false);
  }

  function viewCustomerInvoices(id: string) {
    invoicePager.reset();
    focusRegister.current = true;
    setView('invoices');
    setInvoiceSelection('list');
    setInvoiceCustomerFilter(id);
    setInvoiceEventFilter('');
    setInvoiceBalanceFilter('');
    setDraftOpen(false);
    if (!editingInvoiceId && !lines.some(hasLineContent)) setCustomerId(id);
  }

  function backFromBreadcrumb() {
    if (view === 'invoices' && openInvoiceId) {
      focusRegister.current = true;
      setInvoiceSelection('list');
      setDraftOpen(false);
    } else if (view === 'invoices' && invoiceCustomerFilter) {
      setView('customers');
      document.getElementById(`${tabsId}-tab-customers`)?.focus();
    } else {
      viewCustomerInvoices('');
    }
  }

  function addShortageLine(line: NonNullable<typeof missingLines>[number]) {
    const source = { itemId: line.itemId, locationId: line.locationId };
    const key = `${eventId}:${source.itemId}:${source.locationId}`;
    if (lines.some((entry) => entry.shortageSource?.itemId === source.itemId && entry.shortageSource.locationId === source.locationId)) return;
    if (previouslyBilledSources.has(key)) return;
    setLines((current) => [...current.filter(hasLineContent), {
      rowId: newKey(), description: missingDescription(line.itemName), quantity: String(line.missingQuantity), price: '', shortageSource: source
    }]);
  }

  function draftDescription(line: InvoiceLineDraft): string {
    const itemId = legacyMissingItemId(line);
    return itemId ? missingDescription(missingNames.get(itemId)) : line.description;
  }

  function loadEventItems() {
    const withContent = lines.filter(hasLineContent);
    const imported = availableEventItems.slice(0, MAX_INVOICE_LINES - withContent.length).map((item) => ({
      rowId: newKey(), description: item.name, quantity: String(item.quantity), price: '', eventItemId: item.itemId
    }));
    if (imported.length) setLines([...withContent, ...imported]);
  }

  function submitDraft(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault(); setDraftError(null);
    if (savingDraft || waitingForMissingNames) return;
    if (!customerId) { setDraftError('Choose a customer.'); return; }
    if (taxRateBps === null || taxRateBps > 10000) { setDraftError('Enter a tax rate from 0 to 100 with up to two decimal places.'); return; }
    if (discountValue === null || discountMinor === null) {
      setDraftError(discountMode === 'amount' ? 'Enter a valid total discount in INR.' : 'Enter a discount percentage from 0 to 100 with up to two decimal places.');
      return;
    }
    if (!discountFits) { setDraftError('The total discount cannot exceed the invoice subtotal.'); return; }
    if (lines.length === 0 || lines.length > MAX_INVOICE_LINES) {
      setDraftError(`Add between 1 and ${MAX_INVOICE_LINES} invoice lines.`); return;
    }
    const requestLines: DraftFields['lines'] = [];
    for (const [index, line] of lines.entries()) {
      const parsed = draftLineSchema.safeParse({
        description: draftDescription(line), quantity: /^\d+$/.test(line.quantity) ? Number(line.quantity) : NaN,
        linePriceMinor: parseMinorUnits(line.price)
      });
      if (!parsed.success) {
        const field = parsed.error.issues[0]?.path[0];
        const requirement = field === 'description' ? 'enter a description up to 240 characters.'
          : field === 'quantity' ? 'enter a positive whole quantity.' : 'enter a valid price in INR with up to two decimal places.';
        setDraftError(`Line ${index + 1}: ${requirement}`); return;
      }
      requestLines.push({ ...parsed.data, ...(line.shortageSource ? { shortageSource: line.shortageSource } : {}) });
    }
    const limit = BigInt(Number.MAX_SAFE_INTEGER);
    if (subtotal > limit || (taxable !== null && tax !== null && taxable + tax > limit)) {
      setDraftError('The invoice total is too large. Reduce the line prices.'); return;
    }
    const discount = discountMode === 'amount' ? { invoiceDiscountMinor: discountValue } : { invoiceDiscountRateBps: discountValue };
    if (editingInvoiceId) {
      updateDraft.mutate({ invoiceId: editingInvoiceId, body: { eventId: eventId || null, taxRateBps, ...discount, lines: requestLines } });
      return;
    }
    createDraft.mutate({ customerId, ...(eventId ? { eventId } : {}), taxRateBps, ...discount, lines: requestLines });
  }

  const selectedCustomer = customersById.get(invoiceCustomerFilter);
  const activeFilterCount = [invoiceCustomerFilter, invoiceEventFilter, invoiceBalanceFilter].filter(Boolean).length;
  const filtersExpanded = !mobileFilters || filtersOpen;
  const viewingInvoice = view === 'invoices' && Boolean(openInvoiceId);
  const viewingCustomerInvoices = view === 'invoices' && !viewingInvoice && Boolean(invoiceCustomerFilter);
  const detailTitle = openInvoice?.invoiceNumber ? `Invoice ${openInvoice.invoiceNumber}` : openInvoice?.status === 'DRAFT' ? 'Draft invoice' : 'Invoice details';

  return <div className="billing-workspace" ref={workspace}>
    <WorkspaceBreadcrumb parentLabel={viewingInvoice ? 'Invoices' : viewingCustomerInvoices ? 'Customers' : 'Customers & billing'}
      currentLabel={viewingInvoice ? detailTitle : viewingCustomerInvoices ? selectedCustomer?.name ?? 'Customer invoices' : view === 'customers' ? 'Customers' : 'Invoices'}
      backLabel={viewingInvoice ? 'Back to invoices' : viewingCustomerInvoices ? 'Back to customers' : 'Customers & billing'}
      onBack={backFromBreadcrumb} />
    <div className="event-detail-tabs billing-tabs" role="tablist" aria-label="Customers and billing sections">
      {billingSections.map(([section, label, Icon]) => <button key={section} type="button" role="tab" id={`${tabsId}-tab-${section}`}
        aria-selected={view === section} aria-controls={`${tabsId}-panel-${section}`} tabIndex={view === section ? 0 : -1}
        onClick={() => setView(section)} onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const target = event.key === 'Home' ? 'invoices' : event.key === 'End' ? 'customers' : section === 'invoices' ? 'customers' : 'invoices';
          setView(target);
          document.getElementById(`${tabsId}-tab-${target}`)?.focus();
        }}><Icon size={16} aria-hidden="true" />{label}</button>)}
    </div>
    <div id={`${tabsId}-panel-customers`} role="tabpanel" aria-labelledby={`${tabsId}-tab-customers`} hidden={view !== 'customers'}>
    {view === 'customers' && <CustomerManagement customers={customerPager.page?.data ?? []}
      loading={customerSearchPending || customerDirectoryQuery.isPending} error={customerDirectoryQuery.error?.message}
      search={customerSearch} onSearch={(search) => { setCustomerSearch(search); customerPager.reset(); }}
      pagination={!customerSearchPending && <PageNavigation label="Customers pagination" {...customerPager.controls} />}
      onRetry={() => void customerDirectoryQuery.refetch()}
      onCreated={(customer) => {
        if (!editingInvoiceId) { setRecentCustomer(customer); setCustomerId(customer.id); }
      }}
      onUpdated={(customer) => setDirectoryCustomer((current) => current?.id === customer.id ? customer : current)}
      onViewInvoices={(customer) => { setDirectoryCustomer(customer); viewCustomerInvoices(customer.id); }} />}
    </div>

    <div id={`${tabsId}-panel-invoices`} role="tabpanel" aria-labelledby={`${tabsId}-tab-invoices`} hidden={view !== 'invoices'}>
    {view === 'invoices' && <section className="panel invoice-register" aria-labelledby={invoiceHeadingId}>
      <div className="panel-heading billing-register-heading">
        <h2 id={invoiceHeadingId} ref={invoiceHeading} tabIndex={-1}>{openInvoiceId ? detailTitle : 'Invoices and payments'}</h2>
        <div className="billing-register-actions">
          <RefreshButton label={openInvoiceId ? 'Refresh invoice' : 'Refresh invoices'} refreshing={openInvoiceId ? invoiceDetailQuery.isFetching : invoicesQuery.isFetching}
            onRefresh={() => void queryClient.invalidateQueries({ queryKey: ['invoices'] })} />
          {(!openInvoiceId || draftOpen) && <Tooltip label={draftOpen ? 'Hide invoice draft' : 'Create invoice draft'}>
            <Button size="icon" aria-label={draftOpen ? 'Hide invoice draft' : 'Create invoice draft'} aria-controls={composerId}
              aria-expanded={draftOpen} disabled={savingDraft} onClick={() => setDraftOpen(!draftOpen)}>
              {draftOpen ? <X size={18} aria-hidden="true" /> : <FilePlus2 size={18} aria-hidden="true" />}
            </Button>
          </Tooltip>}
        </div>
      </div>
      <div className="billing-composer" data-state={draftOpen ? 'open' : 'closed'}>
        <div className="allocation-editor-content" id={composerId} inert={!draftOpen}>
          <div className="allocation-editor-body">
      <form onSubmit={submitDraft} noValidate><fieldset className="invoice-form" disabled={savingDraft} aria-label="Invoice draft">
        <h3>{editingInvoiceId ? 'Edit invoice draft' : 'New invoice draft'}</h3>
        <div className="invoice-draft-fields">
          <SearchablePicker className="billing-picker" label="Customer" listLabel="Invoice customers" searchLabel="Search customers by name or email"
            placeholder="Choose a customer" noMatches="No customers match your search." options={draftCustomerOptions}
            value={customerId} onChange={setCustomerId} disabled={Boolean(editingInvoiceId) || savingDraft || draftCustomerOptions.length === 0} />
          <SearchablePicker className="billing-picker" label="Event (optional)" listLabel="Invoice events" searchLabel="Search events"
            placeholder="No event" noMatches="No events match your search." options={[{ id: '', name: 'No event' }, ...eventOptions]}
            value={eventId} disabled={savingDraft} onChange={(id) => {
            setEventId(id);
            const manualLines = lines.filter((line) => !line.shortageSource && !line.eventItemId);
            setLines(manualLines.length ? manualLines : [blankLine()]);
          }} />
          <label>Tax rate (%)<input type="number" min="0" max="100" step="0.01" value={taxPercent} onChange={(event) => setTaxPercent(event.target.value)} required /></label>
        </div>
        {customersQuery.isError && <p className="error-message">{customersQuery.error.message}</p>}
        <div className="invoice-lines-heading"><h3>Invoice lines</h3><div className="invoice-line-actions">
          {eventId && <Tooltip label="Load event items"><Button variant="outline" size="icon" aria-label="Load event items" onClick={loadEventItems}
            disabled={eventItemsQuery.isPending || availableEventItems.length === 0 || lines.length >= MAX_INVOICE_LINES}><ListPlus size={17} aria-hidden="true" /></Button></Tooltip>}
          <Tooltip label="Add line"><Button variant="outline" size="icon" aria-label="Add line" onClick={() => setLines((current) => [...current, blankLine()])}
            disabled={lines.length >= MAX_INVOICE_LINES}><Plus size={17} aria-hidden="true" /></Button></Tooltip>
        </div></div>
        {eventId && eventItemsQuery.isPending && <LoadingState label="Checking loaded items" count={1} />}
        {eventId && eventItemsQuery.isError && <p className="error-message" role="status">{eventItemsQuery.error.message} <button className="text-button" type="button" onClick={() => void eventItemsQuery.refetch()}>Retry loaded items</button></p>}
        {eventId && eventItemsQuery.isSuccess && loadedItems.length === 0 && <p className="muted">This event has no recorded loads. You can add lines manually.</p>}
        {eventId && eventItemsQuery.hasNextPage && lines.length < MAX_INVOICE_LINES && <button className="text-button" type="button" disabled={eventItemsQuery.isFetching} onClick={() => void eventItemsQuery.fetchNextPage()}>{eventItemsQuery.isFetchingNextPage ? 'Checking loaded items…' : 'Find more event items'}</button>}
        {lines.length >= MAX_INVOICE_LINES && <p className="muted">This draft has reached the 100-line limit.</p>}
        {lines.map((line, index) => <div className="invoice-line" key={line.rowId}>
          <label>Description<input value={draftDescription(line)} maxLength={240} onChange={(event) => setLines((current) => current.map((entry) => entry.rowId === line.rowId ? { ...entry, description: event.target.value } : entry))} readOnly={Boolean(line.shortageSource)} required /></label>
          <label>Qty<input type="number" min="1" step="1" value={line.quantity} onChange={(event) => setLines((current) => current.map((entry) => entry.rowId === line.rowId ? { ...entry, quantity: event.target.value } : entry))} readOnly={Boolean(line.shortageSource)} required /></label>
          <label>Line price (INR)<input type="number" min="0" step="0.01" value={line.price} onChange={(event) => setLines((current) => current.map((entry) => entry.rowId === line.rowId ? { ...entry, price: event.target.value } : entry))} required /></label>
          {(lines.length > 1 || line.eventItemId) && <Tooltip label="Remove line"><Button variant="ghost" size="icon" className="invoice-remove-line"
            aria-label={`Remove invoice line ${index + 1}`} onClick={() => setLines((current) => current.length === 1 ? [blankLine()] : current.filter((entry) => entry.rowId !== line.rowId))}>
            <Trash2 size={16} aria-hidden="true" />
          </Button></Tooltip>}
        </div>)}
        {eventId && <div className="shortage-picker"><div><h3>Confirmed missing stock</h3><p className="muted">Add a shortage line only when you decide to bill this event for its confirmed loss.</p></div>
          {eventAuditQuery.isPending && <LoadingState label="Checking event reconciliation" count={1} />}
          {eventAuditQuery.isError && <p className="error-message">{eventAuditQuery.error.message} <button className="text-button" type="button" onClick={() => void eventAuditQuery.refetch()}>Retry missing stock</button></p>}
          {eventAuditQuery.data && (missingLines.length ? missingLines.map((line) => {
            const key = `${eventId}:${line.itemId}:${line.locationId}`;
            const added = lines.some((entry) => entry.shortageSource?.itemId === line.itemId && entry.shortageSource.locationId === line.locationId);
            const alreadyBilled = previouslyBilledSources.has(key);
            return <div className="shortage-option" key={key}><span>{missingDescription(line.itemName)} · Qty {line.missingQuantity}</span><button className="text-button" type="button" disabled={added || alreadyBilled || lines.length >= 100} onClick={() => addShortageLine(line)}>{alreadyBilled ? 'Already invoiced' : added ? 'Added' : 'Add charge line'}</button></div>;
          }) : <p className="muted">No confirmed missing stock for this event.</p>)}
        </div>}
        {itemsAndLocationsMore(customersQuery.hasNextPage, () => void customersQuery.fetchNextPage())}
        <div className="invoice-draft-totals">
          <p><span>Subtotal</span><strong>{invoiceAmount(subtotal)}</strong></p>
          <div className="invoice-discount-mode" role="group" aria-label="Discount type">
            <button type="button" aria-pressed={discountMode === 'amount'} onClick={() => { setDiscountMode('amount'); setDraftError(null); }}>Amount (₹)</button>
            <button type="button" aria-pressed={discountMode === 'percentage'} onClick={() => { setDiscountMode('percentage'); setDraftError(null); }}>Percentage (%)</button>
          </div>
          {discountMode === 'amount'
            ? <label>Total discount (INR)<input type="text" inputMode="decimal" value={discountAmount} placeholder="0.00" onChange={(event) => setDiscountAmount(event.target.value)} /></label>
            : <><label>Total discount (%)<input type="text" inputMode="decimal" value={discountPercentage} placeholder="0.00" onChange={(event) => setDiscountPercentage(event.target.value)} /></label>
              {discountPercentage && discountMinor !== null && <p><span>Discount applied</span><strong>{invoiceAmount(discountMinor)}</strong></p>}</>}
          <p><span>Tax</span><strong>{tax === null ? '—' : invoiceAmount(tax)}</strong></p>
          <p><span>Total</span><strong>{tax === null || taxable === null ? '—' : invoiceAmount(taxable + tax)}</strong></p>
        </div>
        {draftError && <p className="error-message" role="alert">{draftError}</p>}
        {createDraft.isError && <p className="error-message" role="status">{createDraft.error.message}</p>}
        {updateDraft.isError && <p className="error-message" role="status">{updateDraft.error.message}</p>}
        <div className="invoice-form-actions"><Button type="submit" disabled={savingDraft || waitingForMissingNames || draftCustomerOptions.length === 0}>{savingDraft && <Spinner />}{savingDraft ? 'Saving draft…' : editingInvoiceId ? 'Update invoice draft' : 'Save invoice draft'}</Button>{editingInvoiceId && <Button variant="outline" onClick={cancelEditing} disabled={updateDraft.isPending}>Cancel edit</Button>}</div>
      </fieldset></form>
          </div>
        </div>
      </div>
      {openInvoiceId ? openInvoice ? renderInvoice(openInvoice)
        : invoiceDetailQuery.isError ? <ErrorState title="Could not open invoice" message={invoiceDetailQuery.error.message} onRetry={() => void invoiceDetailQuery.refetch()} retrying={invoiceDetailQuery.isFetching} />
        : <LoadingState label="Opening invoice" layout="cards" className="invoice-list" /> : <>
      <div className="billing-filters" data-state={filtersExpanded ? 'open' : 'closed'}>
        {mobileFilters && <Button className="billing-filters-trigger" variant="ghost" aria-expanded={filtersExpanded} aria-controls={filtersId}
          onClick={() => setFiltersOpen((open) => !open)}>
          <SlidersHorizontal size={16} aria-hidden="true" />Filters
          {activeFilterCount > 0 && <span className="billing-active-filters">{activeFilterCount} active</span>}
          <ChevronDown className="allocation-editor-chevron" size={16} aria-hidden="true" />
        </Button>}
        <div id={filtersId} className="allocation-editor-content" inert={!filtersExpanded}>
          <div className="allocation-editor-body">
            <div className="billing-filter-row">
              <SearchablePicker className="billing-picker" label="Customer" listLabel="Customer filters" searchLabel="Search customer filters"
                placeholder="All customers" noMatches="No matching customers." options={[{ id: '', name: 'All customers' }, ...customerOptions]}
                value={invoiceCustomerFilter} onChange={(id) => { invoicePager.reset(); setInvoiceSelection('list'); setInvoiceCustomerFilter(id); }} />
              <SearchablePicker className="billing-picker" label="Event" listLabel="Event filters" searchLabel="Search event filters"
                placeholder="All events" noMatches="No matching events." options={[{ id: '', name: 'All events' }, ...eventOptions]}
                value={invoiceEventFilter} onChange={(id) => { invoicePager.reset(); setInvoiceSelection('list'); setInvoiceEventFilter(id); }} />
              <label>Balance
                <NativeSelect value={invoiceBalanceFilter} onChange={(event) => { invoicePager.reset(); setInvoiceSelection('list'); setInvoiceBalanceFilter(event.target.value); }}>
                  <option value="">All invoices</option><option value="PENDING">Pending payment</option>
                  <option value="SETTLED">Settled</option><option value="DRAFT">Draft</option>
                </NativeSelect>
              </label>
            </div>
          </div>
        </div>
      </div>
      {invoicesQuery.isPending ? <LoadingState label="Loading invoices" layout="cards" className="invoice-list" />
        : invoicesQuery.isError && !invoicePager.page ? <ErrorState title="Could not load invoices" message={invoicesQuery.error.message} onRetry={() => void invoicesQuery.refetch()} retrying={invoicesQuery.isFetching} />
        : displayedInvoices.length === 0 ? <EmptyState centered title={emptyInvoiceMessage} action={!draftOpen && !invoiceBalanceFilter && !invoiceEventFilter
          ? <Button variant="outline" onClick={() => { if (invoiceCustomerFilter && !lines.some(hasLineContent) && !editingInvoiceId) setCustomerId(invoiceCustomerFilter); setDraftOpen(true); }}><FilePlus2 size={16} aria-hidden="true" />Start a draft</Button>
          : undefined} />
        : <div className="invoice-register-list" aria-busy={invoicesQuery.isFetchingNextPage}>{displayedInvoices.map(renderInvoice)}</div>}
      {invoicePager.page && invoicesQuery.isError && <p className="error-message" role="alert">{invoicesQuery.error.message}</p>}
      <PageNavigation label="Invoices pagination" {...invoicePager.controls} />
      </>}
    </section>}
    </div>
  </div>;
}

export function AdminEventInvoices({ eventId, eventName }: { eventId: string; eventName: string }) {
  const { getToken } = useAuth();
  const invoicesQuery = useInfiniteQuery({
    queryKey: ['invoices', 'event', eventId], initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '50', eventId });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/invoices?${params}`, requireToken(await getToken()), invoicePageSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const customersQuery = useInfiniteQuery({
    queryKey: ['customers'], initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '100' });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/customers?${params}`, requireToken(await getToken()), customerResponseSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const invoices = invoicesQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const customers = new Map((customersQuery.data?.pages.flatMap((page) => page.data) ?? []).map((customer) => [customer.id, customer]));
  return <section className="panel"><div className="panel-heading"><div><p className="eyebrow">EVENT BILLING</p><h2>Invoices for {eventName}</h2><p className="muted">Print an issued invoice or save it as a PDF.</p></div></div>
    {invoicesQuery.isPending ? <LoadingState label="Loading event invoices" layout="cards" className="invoice-list" /> : invoicesQuery.isError ? <ErrorState title="Could not load invoices" message={invoicesQuery.error.message} onRetry={() => void invoicesQuery.refetch()} retrying={invoicesQuery.isFetching} /> : invoices.length === 0 ? <EmptyState centered title="No invoices are linked to this event yet." message="Create an invoice in Billing and select this event." /> : <div className="invoice-list">{invoices.map((invoice) => { const customer = customers.get(invoice.customerId); return <InvoiceCard key={invoice.id} invoice={invoice} customerName={customer?.name ?? 'Customer'} {...(customer ? { customerDetails: customer } : {})} eventName={eventName} eventOnly />; })}</div>}
    {invoicesQuery.hasNextPage && <button className="text-button" type="button" disabled={invoicesQuery.isFetchingNextPage} onClick={() => void invoicesQuery.fetchNextPage()}>Load more event invoices</button>}
    {invoices.some((invoice) => !customers.has(invoice.customerId)) && itemsAndLocationsMore(customersQuery.hasNextPage, () => void customersQuery.fetchNextPage())}
    {customersQuery.isError && <p className="muted">Customer contact details could not be loaded for invoice previews.</p>}
  </section>;
}

function itemsAndLocationsMore(hasMoreCustomers: boolean, loadMoreCustomers: () => void) {
  return hasMoreCustomers ? <button className="text-button" type="button" onClick={loadMoreCustomers}>Load more customers</button> : null;
}

function InvoiceCard({ invoice, customerName, customerDetails, eventName, onEdit, eventOnly = false }: { invoice: z.infer<typeof invoiceSchema>; customerName: string; customerDetails?: z.infer<typeof customerResponseSchema>['data'][number]; eventName?: string; onEdit?: () => void; eventOnly?: boolean }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [issueKey] = useState(newKey);
  const [paymentKey, setPaymentKey] = useState(newKey);
  const [creditNoteKey, setCreditNoteKey] = useState(newKey);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [creditNoteAmount, setCreditNoteAmount] = useState('');
  const [creditNoteReason, setCreditNoteReason] = useState('');
  const [waiverToConfirm, setWaiverToConfirm] = useState<z.infer<typeof waiverRequestSchema> | null>(null);
  const waiverDialog = useRef<HTMLDialogElement>(null);
  const waiverCancelButton = useRef<HTMLButtonElement>(null);
  const waiverTitle = useId();
  const [waiverError, setWaiverError] = useState<string | null>(null);
  const [paymentMethod, setPaymentMethod] = useState('UPI');
  const [reference, setReference] = useState('');
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [printDocument, setPrintDocument] = useState<InvoiceDocument | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [whatsAppOpen, setWhatsAppOpen] = useState(false);

  useEffect(() => {
    if (waiverToConfirm && waiverDialog.current && !waiverDialog.current.open) {
      waiverDialog.current.showModal();
      waiverCancelButton.current?.focus();
    }
  }, [waiverToConfirm]);

  useEffect(() => {
    if (!printDocument) return;
    const finish = () => setPrintDocument(null);
    window.addEventListener('afterprint', finish);
    const timer = window.setTimeout(() => window.print(), 0);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', finish);
    };
  }, [printDocument]);

  const paymentsQuery = useInfiniteQuery({
    queryKey: ['invoices', invoice.id, 'payments'], enabled: invoice.status === 'ISSUED' && !eventOnly, initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '50' });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/invoices/${invoice.id}/payments?${params}`, requireToken(await getToken()), paymentPageSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const creditNotesQuery = useInfiniteQuery({
    queryKey: ['invoices', invoice.id, 'credit-notes'], enabled: invoice.status === 'ISSUED' && (!eventOnly || invoice.creditedMinor > 0), initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '50' });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/invoices/${invoice.id}/credit-notes?${params}`, requireToken(await getToken()), creditNotePageSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });

  const issueMutation = useMutation({
    mutationFn: async () => apiRequest(`/invoices/${invoice.id}/issue`, requireToken(await getToken()), createdInvoiceSchema, { method: 'POST', headers: { 'Idempotency-Key': issueKey } }),
    onSuccess: async (result) => {
      toast.success(`Invoice ${result.data.invoiceNumber ?? ''} issued.`);
      await Promise.all([refreshInvoiceBalances(), queryClient.invalidateQueries({ queryKey: ['customers'] })]);
    }
  });
  const paymentMutation = useMutation({
    mutationFn: async (body: z.infer<typeof paymentRequestSchema>) => {
      return apiRequest(`/invoices/${invoice.id}/payments`, requireToken(await getToken()), paymentResponseSchema, { method: 'POST', headers: { 'Idempotency-Key': paymentKey }, body: JSON.stringify(body) });
    },
    onSuccess: async (result) => { toast.success(`Payment recorded. Balance due: ${money(result.invoice.dueMinor)}.`); setPaymentError(null); setPaymentAmount(''); setReference(''); setPaymentKey(newKey()); await refreshInvoiceBalances(); }
  });
  const creditNoteMutation = useMutation({
    mutationFn: async (body: z.infer<typeof waiverRequestSchema>) => {
      return apiRequest(`/invoices/${invoice.id}/credit-notes`, requireToken(await getToken()), creditNoteResponseSchema, { method: 'POST', headers: { 'Idempotency-Key': creditNoteKey }, body: JSON.stringify(body) });
    },
    onSuccess: async (result) => {
      waiverDialog.current?.close();
      toast.success(`${money(result.data.amountMinor)} waived. Balance due: ${money(result.invoice.dueMinor)}.`);
      setCreditNoteAmount(''); setCreditNoteReason(''); setCreditNoteKey(newKey());
      await refreshInvoiceBalances();
    }
  });

  async function refreshInvoiceBalances() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['invoices'] }),
      queryClient.invalidateQueries({ queryKey: ['reports', 'overview'] }),
      queryClient.invalidateQueries({ queryKey: ['reports', 'event-audit', invoice.eventId] }),
      queryClient.invalidateQueries({ queryKey: ['reports', 'event-missing-stock', invoice.eventId] })
    ]);
  }

  function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (paymentMutation.isPending || creditNoteMutation.isPending) return;
    paymentMutation.reset();
    const amountMinor = parseMinorUnits(paymentAmount);
    if (amountMinor === null || amountMinor <= 0 || amountMinor > invoice.dueMinor) {
      setPaymentError(`Enter a payment from ₹0.01 to ${money(invoice.dueMinor)} with up to two decimal places.`);
      return;
    }
    const parsed = paymentRequestSchema.safeParse({ amountMinor, paymentMethod, reference: reference.trim() || undefined });
    if (!parsed.success) { setPaymentError('Choose a payment method and keep the reference within 120 characters.'); return; }
    setPaymentError(null);
    paymentMutation.mutate(parsed.data);
  }

  function reviewWaiver(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creditNoteMutation.isPending || paymentMutation.isPending) return;
    const amountMinor = parseMinorUnits(creditNoteAmount);
    if (amountMinor === null || amountMinor < 1 || amountMinor > invoice.dueMinor) {
      setWaiverError('Enter an amount greater than zero and no more than the balance due.');
      return;
    }
    const waiver = waiverRequestSchema.safeParse({ amountMinor, reason: creditNoteReason });
    if (!waiver.success) {
      setWaiverError('Enter a reason for waiving this amount.');
      return;
    }
    setWaiverError(null);
    creditNoteMutation.reset();
    setWaiverToConfirm(waiver.data);
  }

  function prepareDocument() {
    return toInvoiceDocument(invoice, customerName, customerDetails, eventName);
  }

  function savePdf() {
    setPdfError(null);
    if (!customerDetails) {
      setPdfError('Load the customer’s billing details before saving this invoice.');
      return;
    }
    try {
      saveInvoicePdf(prepareDocument(), invoice.invoiceNumber ?? `invoice-${invoice.id}`);
    } catch {
      setPdfError('Could not save this invoice as a PDF. Try again or use Print.');
    }
  }

  function shareInvoice() {
    setPdfError(null);
    if (!customerDetails) { setPdfError('Load the customer’s billing details before sharing this invoice.'); return; }
    setWhatsAppOpen(true);
  }
  const actions = [
    { label: 'Print', Icon: Printer, run: () => setPrintDocument(prepareDocument()) },
    { label: 'Save to PDF', Icon: FileDown, run: savePdf },
    { label: 'Share on WhatsApp', Icon: MessageCircle, run: shareInvoice, dialog: true }
  ];
  const documentActions = <div className={eventOnly ? 'invoice-card-tools' : 'invoice-document-actions'}>
    {actions.map(({ label, Icon, run, dialog }) => <Tooltip key={label} label={label}>
      <Button variant="ghost" size={eventOnly ? 'icon' : 'default'} aria-label={label} aria-haspopup={dialog ? 'dialog' : undefined} onClick={run}>
        <Icon size={17} aria-hidden="true" />{!eventOnly && label}
      </Button>
    </Tooltip>)}
    {whatsAppOpen && <InvoiceWhatsAppShare invoice={prepareDocument()} fileName={invoice.invoiceNumber ?? `invoice-${invoice.id}`} phone={customerDetails?.phone ?? ''} onClose={() => setWhatsAppOpen(false)} />}
    {pdfError && <p className="error-message" role="alert">{pdfError}</p>}
  </div>;
  const printSheet = printDocument && createPortal(<InvoicePrintSheet document={printDocument} />, document.body);
  const payments = paymentsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const waivers = creditNotesQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const invoiceTotal = <div className="invoice-total">
    <strong>{money(invoice.totalMinor)}</strong>
    <span>{invoice.status === 'DRAFT' ? 'Not payable' : `${invoice.paymentStatus === 'CREDITED' && invoice.paidMinor === 0 ? 'Waived' : paymentStatusLabels[invoice.paymentStatus]} · Due ${money(invoice.dueMinor)}`}</span>
    {invoice.creditedMinor > 0 && <small>Waived {money(invoice.creditedMinor)}</small>}
  </div>;
  const waiverHistory = <div className="payment-history">
    <h4>Waiver history</h4>
    {creditNotesQuery.isPending ? <LoadingState label="Loading waivers" count={1} />
      : creditNotesQuery.isError ? <><p className="error-message" role="alert">Could not load waiver history.</p><button className="text-button" type="button" onClick={() => void creditNotesQuery.refetch()}>Retry waiver history</button></>
      : waivers.length ? waivers.map((note) => <p key={note.id}>{note.creditNoteNumber} · {money(note.amountMinor)} waived · {note.reason} · {new Date(note.createdAt).toLocaleDateString('en-IN')}</p>)
      : <p className="muted">No waivers recorded.</p>}
    {creditNotesQuery.hasNextPage && <button className="text-button" type="button" disabled={creditNotesQuery.isFetchingNextPage} onClick={() => void creditNotesQuery.fetchNextPage()}>More waivers</button>}
  </div>;
  if (eventOnly) return <article className="invoice-card event-invoice-card">
    <div className="invoice-card-header"><div><p className="eyebrow">{invoice.status === 'ISSUED' ? invoice.invoiceNumber ?? 'ISSUED' : 'DRAFT'}</p><h3>{customerName}</h3></div>{invoiceTotal}</div>
    {invoice.status === 'ISSUED' ? documentActions : <p className="muted">Issue this draft from Billing before downloading the invoice.</p>}
    {invoice.status === 'ISSUED' && invoice.creditedMinor > 0 && waiverHistory}
    {printSheet}
  </article>;
  return <article className="invoice-card">
    <div className="invoice-card-header"><div><h3>{customerName}</h3>{eventName && <p className="muted">{eventName}</p>}</div>
      {invoiceTotal}
    </div>
    <div className="invoice-lines-summary">{invoice.lines.map((line, index) => <p key={`${invoice.id}-${index}`}>{line.description} <span>Qty {line.quantity} · {invoiceAmount(linePrice(line))}</span></p>)}</div>
    {invoice.status === 'ISSUED' && <details className="billing-disclosure">
      <summary><FileDown size={16} aria-hidden="true" />Invoice documents<ChevronDown size={15} aria-hidden="true" /></summary>
      {documentActions}
    </details>}
    {invoice.status === 'DRAFT' ? <div className="invoice-action-row">
      <Tooltip label="Edit draft"><Button variant="outline" size="icon" aria-label="Edit draft" disabled={issueMutation.isPending} onClick={onEdit}><Pencil size={16} aria-hidden="true" /></Button></Tooltip>
      <Button className="button-small" disabled={issueMutation.isPending} onClick={() => issueMutation.mutate()}>
        {issueMutation.isPending ? <Spinner /> : <CircleCheck size={16} aria-hidden="true" />}{issueMutation.isPending ? 'Issuing…' : 'Issue invoice'}
      </Button>
    </div> : invoice.dueMinor > 0 && <details className="billing-disclosure">
      <summary><Wallet size={16} aria-hidden="true" />Payment<ChevronDown size={15} aria-hidden="true" /></summary>
      <form className="payment-form" aria-label="Record payment" noValidate onSubmit={recordPayment}>
        <label>Payment (INR)<input type="number" min="0.01" max={minorInput(invoice.dueMinor)} step="0.01" inputMode="decimal"
          value={paymentAmount} disabled={paymentMutation.isPending} onChange={(event) => { setPaymentAmount(event.target.value); setPaymentKey(newKey()); setPaymentError(null); }} required /></label>
        <label>Method<NativeSelect value={paymentMethod} disabled={paymentMutation.isPending} onChange={(event) => { setPaymentMethod(event.target.value); setPaymentKey(newKey()); }}><option value="UPI">UPI</option><option value="CASH">Cash</option><option value="BANK_TRANSFER">Bank transfer</option><option value="CARD">Card</option><option value="CHEQUE">Cheque</option></NativeSelect></label>
        <label>Reference<input value={reference} maxLength={120} disabled={paymentMutation.isPending} onChange={(event) => { setReference(event.target.value); setPaymentKey(newKey()); }} /></label>
        <Button className="button-small" type="submit" disabled={paymentMutation.isPending || creditNoteMutation.isPending}>
          {paymentMutation.isPending ? <Spinner /> : <CircleCheck size={16} aria-hidden="true" />}{paymentMutation.isPending ? 'Recording…' : 'Record payment'}
        </Button>
        {(paymentError || paymentMutation.isError) && <p className="error-message" role="alert">{paymentError ?? paymentMutation.error?.message}</p>}
      </form>
    </details>}
    {issueMutation.isError && <p className="error-message" role="alert">{issueMutation.error.message}</p>}
    {invoice.status === 'ISSUED' && <div className="payment-history"><h4>Payments</h4>{payments.length ? payments.map((payment) => <p key={payment.id}>{money(payment.amountMinor)} · {payment.paymentMethod} · {new Date(payment.createdAt).toLocaleDateString()}</p>) : <p className="muted">No payments recorded yet.</p>}{paymentsQuery.hasNextPage && <button className="text-button" type="button" onClick={() => void paymentsQuery.fetchNextPage()}>More payment history</button>}</div>}
    {invoice.status === 'ISSUED' && invoice.dueMinor > 0 && <details className="billing-disclosure">
      <summary><Receipt size={16} aria-hidden="true" />Balance waiver<ChevronDown size={15} aria-hidden="true" /></summary>
      <form className="credit-note-form" aria-label="Balance waiver" onSubmit={reviewWaiver} noValidate>
        <label>Amount to waive (INR)<input type="number" min="0.01" max={minorInput(invoice.dueMinor)} step="0.01" inputMode="decimal" value={creditNoteAmount} onChange={(event) => { setCreditNoteAmount(event.target.value); setCreditNoteKey(newKey()); setWaiverError(null); }} required /></label>
        <label>Waiver reason<input value={creditNoteReason} maxLength={240} onChange={(event) => { setCreditNoteReason(event.target.value); setCreditNoteKey(newKey()); setWaiverError(null); }} required /></label>
        <Button variant="outline" className="button-small" type="submit" disabled={creditNoteMutation.isPending || paymentMutation.isPending}>Review waiver</Button>
        {waiverError && <div className="waiver-form-error"><p className="error-message" role="alert">{waiverError}</p></div>}
      </form>
    </details>}
    {invoice.status === 'ISSUED' && waiverHistory}
    {waiverToConfirm && <dialog ref={waiverDialog} className="modal-card invoice-waiver-dialog" aria-labelledby={waiverTitle}
      onCancel={(event) => { if (creditNoteMutation.isPending) event.preventDefault(); }} onClose={() => setWaiverToConfirm(null)}>
      <div className="modal-heading"><h2 id={waiverTitle}>Waive invoice balance?</h2><ModalCloseButton disabled={creditNoteMutation.isPending} onClick={() => waiverDialog.current?.close()} /></div>
      <p>Waive {money(waiverToConfirm.amountMinor)} from the amount due on {invoice.invoiceNumber ?? 'this invoice'}.</p>
      {creditNoteMutation.isError && <p className="error-message" role="alert">{creditNoteMutation.error.message}</p>}
      <div className="modal-actions">
        <button ref={waiverCancelButton} className="button button-secondary" type="button" disabled={creditNoteMutation.isPending} onClick={() => waiverDialog.current?.close()}>Cancel</button>
        <button className="button button-danger" type="button" disabled={creditNoteMutation.isPending} onClick={() => creditNoteMutation.mutate(waiverToConfirm)}>{creditNoteMutation.isPending ? 'Recording…' : 'Waive balance'}</button>
      </div>
    </dialog>}
    {printSheet}
  </article>;
}

const documentMoney = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

function invoiceAmount(minor: number | bigint): string {
  const units = BigInt(minor);
  const fraction = String(units % 100n).padStart(2, '0');
  return documentMoney.formatToParts(units / 100n)
    .map((part) => part.type === 'fraction' ? fraction : part.value)
    .join('');
}

function toInvoiceDocument(
  invoice: z.infer<typeof invoiceSchema>,
  customerName: string,
  customerDetails: z.infer<typeof customerResponseSchema>['data'][number] | undefined,
  eventName: string | undefined
): InvoiceDocument {
  const grossSubtotal = invoice.lines.reduce((sum, line) => sum + BigInt(linePrice(line)), 0n);
  const totals: InvoiceDocument['totals'] = [{ label: 'Subtotal', amount: invoiceAmount(grossSubtotal) }];
  if (invoice.discountMinor > 0) totals.push({ label: 'Discount', amount: `−${invoiceAmount(invoice.discountMinor)}` });
  totals.push(
    { label: `Tax (${(invoice.taxRateBps / 100).toFixed(2)}%)`, amount: invoiceAmount(invoice.taxMinor) },
    { label: 'Total', amount: invoiceAmount(invoice.totalMinor), kind: 'total' },
    { label: 'Paid', amount: invoiceAmount(invoice.paidMinor) }
  );
  if (invoice.creditedMinor > 0) totals.push({ label: 'Amount waived', amount: invoiceAmount(invoice.creditedMinor) });
  totals.push({ label: 'Balance due', amount: invoiceAmount(invoice.dueMinor), kind: 'due' });

  return {
    number: invoice.invoiceNumber ?? 'Issued invoice',
    issuedDate: new Date(invoice.issuedAt ?? invoice.createdAt).toLocaleDateString('en-IN'),
    customerName,
    customerDetails: [customerDetails?.billingAddress, customerDetails?.billingEmail, customerDetails?.phone].filter((detail): detail is string => Boolean(detail)),
    eventName: eventName ?? (invoice.eventId ? `Event ${invoice.eventId.slice(-6)}` : 'General invoice'),
    lines: invoice.lines.map((line) => ({
      description: line.description,
      quantity: String(line.quantity),
      amount: invoiceAmount(linePrice(line))
    })),
    totals
  };
}

function InvoicePrintSheet({ document: invoice }: { document: InvoiceDocument }) {
  return <div className="invoice-print-sheet">
    <header className="print-invoice-header"><div><p className="print-brand">CHEF &amp; DISH</p></div><div><h1>INVOICE</h1><strong>{invoice.number}</strong><p>Issued {invoice.issuedDate}</p></div></header>
    <section className="print-invoice-parties"><div><h2>Bill to</h2><strong>{invoice.customerName}</strong>{invoice.customerDetails.map((detail, index) => <p key={index}>{detail}</p>)}</div><div><h2>Event</h2><strong>{invoice.eventName}</strong></div></section>
    <table className="print-invoice-lines"><thead><tr><th>Description</th><th>Qty</th><th>Amount</th></tr></thead><tbody>{invoice.lines.map((line, index) => <tr key={index}><td>{line.description}</td><td>{line.quantity}</td><td>{line.amount}</td></tr>)}</tbody></table>
    <section className="print-invoice-totals">{invoice.totals.map((total) => <p key={total.label} className={total.kind === 'total' ? 'print-grand-total' : total.kind === 'due' ? 'print-due' : undefined}><span>{total.label}</span><strong>{total.amount}</strong></p>)}</section>
    <footer className="print-invoice-footer">Thank you for your business. Amounts are shown in INR.</footer>
  </div>;
}
