import { useState, type FormEvent, type ReactNode } from 'react';
import { useAuth } from '@clerk/react';
import { ChevronLeft, ChevronRight, ChevronsLeft, PackagePlus, Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { ErrorState, LoadingState } from '../../shared/components/data-state.js';
import { Modal } from '../../shared/components/modal.js';
import { SearchablePicker } from '../../shared/components/searchable-picker.js';
import { RefreshButton, Tooltip } from '../../shared/components/tooltip.js';
import { Button, Input, NativeSelect, Spinner } from '../../shared/components/ui.js';
import { WorkspaceBreadcrumb } from '../../shared/components/workspace-breadcrumb.js';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, itemPageSchema, stockBalancePageSchema, stockMovementPageSchema } from '../../shared/api.js';

const itemSchema = itemPageSchema.shape.data.element;
const MAX_STOCK_UNITS = 10_000;
const HISTORY_PAGE_SIZE = 20;
const itemStockSchema = itemSchema.extend({ available: z.number().int(), reserved: z.number().int(), outOnEvent: z.number().int(), damaged: z.number().int(), missing: z.number().int(), current: z.number().int(), total: z.number().int() });
const stockPageSchema = z.object({ data: z.array(itemStockSchema), pagination: z.object({ nextCursor: z.string().nullable() }) });
const itemFormSchema = z.object({
  name: z.string().trim().min(1, 'Enter an item name.').max(160),
  unit: z.string().trim().min(1, 'Enter a unit, such as pieces or sets.').max(40),
  initialQuantity: z.number().int('Enter a whole number.').min(0, 'Enter zero or more.').max(MAX_STOCK_UNITS, 'Enter 10,000 or fewer.')
}).strict();
const emptyItemForm = { name: '', unit: '', initialQuantity: '0' };
const stockIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Choose an item.');
const stockActionSchema = z.enum(['ADD', 'REMOVE', 'RESTORE']);
const stockChangeFields = {
  itemId: stockIdSchema,
  quantity: z.number().int('Enter a whole number.').min(1, 'Enter at least 1.').max(MAX_STOCK_UNITS, 'Enter 10,000 or fewer.'),
  reason: z.string().trim().min(1, 'Enter a reason for this update.').max(240)
};
const adjustmentSchema = z.discriminatedUnion('action', [
  z.object({ ...stockChangeFields, action: z.enum(['ADD', 'REMOVE']) }).strict(),
  z.object({ ...stockChangeFields, action: z.literal('RESTORE'), eventId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Choose an event.') }).strict()
]);
const restoreSourcesSchema = z.object({
  data: z.array(z.object({ eventId: z.string(), eventName: z.string(), startsAt: z.string(), quantity: z.number().int().positive() })),
  pagination: stockPageSchema.shape.pagination
});
const movementPageSchema = stockMovementPageSchema;
type StockItem = z.infer<typeof itemStockSchema>;
type FieldErrors = Partial<Record<'name' | 'unit' | 'initialQuantity' | 'itemId' | 'eventId' | 'quantity' | 'reason', string | undefined>>;

function tokenOrThrow(token: string | null): string { if (!token) throw new Error('Your session expired. Please sign in again.'); return token; }
function newKey(): string { return crypto.randomUUID(); }
function dateTime(value: string): string { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)); }
function sumBuckets(balance: z.infer<typeof stockBalancePageSchema>['data'][number] | undefined): number { return balance ? balance.available + balance.reserved + balance.outOnEvent + balance.damaged + balance.missing : 0; }

export function AdminStockManagement() {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const [modal, setModal] = useState<'update' | 'add' | null>(null);
  const [search, setSearch] = useState('');
  const [selectedItem, setSelectedItem] = useState<StockItem | null>(null);
  const [selectedItemId, setSelectedItemId] = useState('');
  const [action, setAction] = useState<'ADD' | 'REMOVE' | 'RESTORE'>('ADD');
  const [restoreEventId, setRestoreEventId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [adjustmentKey, setAdjustmentKey] = useState(newKey);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [newItem, setNewItem] = useState(emptyItemForm);
  const [pendingOpeningStock, setPendingOpeningStock] = useState<{ itemId: string; quantity: number; idempotencyKey: string; error: string } | null>(null);

  const stockQuery = useInfiniteQuery({
    queryKey: ['inventory', 'stock-summary'], initialPageParam: '',
    queryFn: async ({ pageParam }) => { const params = new URLSearchParams({ limit: '50' }); if (pageParam) params.set('after', pageParam); return apiRequest(`/inventory/items/stock-summary?${params}`, tokenOrThrow(await getToken()), stockPageSchema); },
    getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const balancesQuery = useInfiniteQuery({
    queryKey: ['inventory', 'balances', 'item', selectedItemId], enabled: Boolean(selectedItemId), initialPageParam: '',
    queryFn: async ({ pageParam }) => { const params = new URLSearchParams({ itemId: selectedItemId, limit: '100' }); if (pageParam) params.set('after', pageParam); return apiRequest(`/inventory/balances?${params}`, tokenOrThrow(await getToken()), stockBalancePageSchema); },
    getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const restoreSourcesQuery = useInfiniteQuery({
    queryKey: ['inventory', 'restoration-sources', selectedItemId],
    enabled: modal === 'update' && action === 'RESTORE' && Boolean(selectedItemId),
    initialPageParam: '',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ itemId: selectedItemId, limit: '50' });
      if (pageParam) params.set('after', pageParam);
      return apiRequest(`/inventory/stock-restorations/sources?${params}`, tokenOrThrow(await getToken()), restoreSourcesSchema);
    },
    getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const restoreSources = restoreSourcesQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const restoreSource = restoreSources.find((source) => source.eventId === restoreEventId);
  const items = stockQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const balances = balancesQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const currentBalance = balances[0];
  const addedQuantityLimit = selectedItemId ? Math.max(0, MAX_STOCK_UNITS - sumBuckets(currentBalance)) : MAX_STOCK_UNITS;
  const available = currentBalance?.available ?? 0;
  const quantityLimit = action === 'ADD' ? addedQuantityLimit : action === 'REMOVE' ? available : restoreSource?.quantity ?? 0;

  const adjustStock = useMutation({
    mutationFn: async ({ idempotencyKey, ...input }: z.infer<typeof adjustmentSchema> & { idempotencyKey: string }) => {
      const { itemId, quantity, reason } = input;
      const restoring = input.action === 'RESTORE';
      const body = restoring ? { itemId, eventId: input.eventId, quantity, reason }
        : { itemId, quantityDelta: input.action === 'ADD' ? quantity : -quantity, reason };
      return apiRequest(restoring ? '/inventory/stock-restorations' : '/inventory/stock-adjustments', tokenOrThrow(await getToken()), z.object({ data: z.object({ id: z.string(), eventName: z.string().optional() }) }), {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(body)
      });
    },
    onSuccess: async ({ data }, input) => {
      setModal(null);
      setSelectedItemId('');
      toast.success(input.action === 'RESTORE' ? `${input.quantity} restored from ${data.eventName ?? 'the event'}.` : 'Stock update recorded in history.');
      await Promise.all([
        client.invalidateQueries({ queryKey: ['inventory', 'stock-summary'] }), client.invalidateQueries({ queryKey: ['inventory', 'balances'] }),
        client.invalidateQueries({ queryKey: ['inventory', 'movements'] }), client.invalidateQueries({ queryKey: ['reports', 'overview'] }),
        ...(input.action === 'RESTORE' ? [
          client.invalidateQueries({ queryKey: ['inventory', 'restoration-sources', input.itemId] }),
          client.invalidateQueries({ queryKey: ['reports', 'event-audit', input.eventId] }),
          client.invalidateQueries({ queryKey: ['reports', 'event-missing-stock', input.eventId] })
        ] : [])
      ]);
    },
    onError: (error) => setFeedback(error.message)
  });
  const addItem = useMutation({
    mutationFn: async ({ input, idempotencyKey }: { input: z.infer<typeof itemFormSchema>; idempotencyKey: string }) => {
      const created = await apiRequest('/inventory/items', tokenOrThrow(await getToken()), z.object({ data: itemSchema }), { method: 'POST', body: JSON.stringify({ name: input.name, unit: input.unit }) });
      if (input.initialQuantity === 0) return { item: created.data, openingStockAdded: true, stockError: '', openingStockRequest: null };
      try {
        await apiRequest('/inventory/stock-adjustments', tokenOrThrow(await getToken()), z.object({ data: z.object({ id: z.string() }) }), {
          method: 'POST', headers: { 'Idempotency-Key': idempotencyKey },
          body: JSON.stringify({ itemId: created.data.id, quantityDelta: input.initialQuantity, reason: 'Opening stock' })
        });
        return { item: created.data, openingStockAdded: true, stockError: '', openingStockRequest: null };
      } catch (error) {
        return { item: created.data, openingStockAdded: false, stockError: error instanceof Error ? error.message : 'Opening stock was not recorded.', openingStockRequest: { itemId: created.data.id, quantity: input.initialQuantity, idempotencyKey } };
      }
    },
    onSuccess: async (result, { input }) => {
      const quantity = result.openingStockAdded ? input.initialQuantity : 0;
      openStockItem({ ...result.item, available: quantity, reserved: 0, outOnEvent: 0, damaged: 0, missing: 0, current: quantity, total: quantity });
      setModal(null);
      setPendingOpeningStock(result.openingStockRequest ? { ...result.openingStockRequest, error: result.stockError } : null);
      if (result.openingStockAdded) toast.success('Item added. You can now review its stock history.');
      await Promise.all([client.invalidateQueries({ queryKey: ['inventory', 'stock-summary'] }), client.invalidateQueries({ queryKey: ['inventory', 'items'] }), client.invalidateQueries({ queryKey: ['inventory', 'balances'] }), client.invalidateQueries({ queryKey: ['inventory', 'movements'] })]);
    }
  });
  const retryOpeningStock = useMutation({
    mutationFn: async (request: NonNullable<typeof pendingOpeningStock>) => apiRequest('/inventory/stock-adjustments', tokenOrThrow(await getToken()), z.object({ data: z.object({ id: z.string() }) }), {
      method: 'POST', headers: { 'Idempotency-Key': request.idempotencyKey },
      body: JSON.stringify({ itemId: request.itemId, quantityDelta: request.quantity, reason: 'Opening stock' })
    }),
    onSuccess: async () => {
      setPendingOpeningStock(null);
      toast.success('Opening stock recorded.');
      await Promise.all([client.invalidateQueries({ queryKey: ['inventory', 'stock-summary'] }), client.invalidateQueries({ queryKey: ['inventory', 'balances'] }), client.invalidateQueries({ queryKey: ['inventory', 'movements'] }), client.invalidateQueries({ queryKey: ['reports', 'overview'] })]);
    }
  });

  function submitAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (stockUpdateDisabled || pendingOpeningStock?.itemId === selectedItemId) return;
    setFeedback(null);
    const parsed = adjustmentSchema.safeParse({ itemId: selectedItemId, action, quantity: Number(quantity), reason, ...(action === 'RESTORE' ? { eventId: restoreEventId } : {}) });
    if (!parsed.success) { setFieldErrors(fieldMessages(parsed.error)); return; }
    if (parsed.data.quantity > quantityLimit) {
      const message = action === 'REMOVE' ? `Only ${available} units are available.`
        : action === 'RESTORE' ? `Only ${quantityLimit} units can be restored from this event.`
        : `You can add up to ${addedQuantityLimit} units.`;
      setFieldErrors({ quantity: message });
      return;
    }
    setFieldErrors({});
    adjustStock.mutate({ ...parsed.data, idempotencyKey: adjustmentKey });
  }

  function editAdjustment() {
    adjustStock.reset();
    setAdjustmentKey(newKey());
    setFieldErrors({});
    setFeedback(null);
  }

  function submitNewItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (addItem.isPending) return;
    const parsed = itemFormSchema.safeParse({ ...newItem, initialQuantity: Number(newItem.initialQuantity) });
    if (!parsed.success) { setFieldErrors(fieldMessages(parsed.error)); return; }
    setFieldErrors({});
    addItem.mutate({ input: parsed.data, idempotencyKey: newKey() });
  }

  function openStockItem(item: StockItem) {
    setSelectedItem(item);
    setSelectedItemId(item.id);
  }

  function openAdd() {
    setNewItem(emptyItemForm);
    setFieldErrors({});
    addItem.reset();
    setModal('add');
  }

  function openUpdate(itemId = '') {
    setSelectedItemId(itemId);
    setAction('ADD');
    setRestoreEventId('');
    setQuantity('');
    setReason('');
    editAdjustment();
    setModal('update');
  }

  function closeModal() {
    setModal(null);
    setSelectedItemId('');
    setFeedback(null);
  }

  const openingStockRetry = pendingOpeningStock && <section className="stock-opening-retry">
    <p className="error-message">The item was created, but opening stock was not confirmed. Retry the original request before recording another quantity.</p>
    <p className="error-message">{pendingOpeningStock.error}</p>
    <Button variant="outline" disabled={retryOpeningStock.isPending} aria-busy={retryOpeningStock.isPending} onClick={() => retryOpeningStock.mutate(pendingOpeningStock)}>
      {retryOpeningStock.isPending && <Spinner />} Retry opening stock
    </Button>
    {retryOpeningStock.isError && <p className="error-message" role="alert">{retryOpeningStock.error.message}</p>}
  </section>;

  if (selectedItem) return <StockItemDetails item={selectedItem} balances={balances}
    balancesLoading={balancesQuery.isPending} balancesError={balancesQuery.error?.message}
    openingStockRetry={pendingOpeningStock?.itemId === selectedItem.id ? openingStockRetry : null}
    onBack={() => { setSelectedItem(null); setSelectedItemId(''); }} />;

  const filteredItems = items.filter((item) => `${item.sku} ${item.name}`.toLowerCase().includes(search.trim().toLowerCase()));
  const chosenItem = items.find((item) => item.id === selectedItemId);
  const waitingForBalance = Boolean(selectedItemId) && (balancesQuery.isPending || balancesQuery.isFetching);
  const stockUpdateDisabled = adjustStock.isPending || !chosenItem || (action === 'RESTORE'
    ? !restoreSource || restoreSourcesQuery.isFetching
    : waitingForBalance || balancesQuery.isError);
  const updateLabel = { ADD: 'Add stock', REMOVE: 'Remove stock', RESTORE: 'Restore stock' }[action];

  function editButton(item: StockItem) {
    return <Tooltip label="Update stock"><Button variant="ghost" size="icon" className="stock-row-edit"
      aria-label={`Update stock for ${item.name}`} disabled={pendingOpeningStock?.itemId === item.id}
      onClick={() => openUpdate(item.id)}><Pencil aria-hidden="true" size={16} /></Button></Tooltip>;
  }

  const loadItems = stockQuery.hasNextPage && <Button variant="ghost" disabled={stockQuery.isFetching} onClick={() => void stockQuery.fetchNextPage()}>
    {stockQuery.isFetchingNextPage && <Spinner />} Load more items
  </Button>;

  return <div className="dashboard-grid stock-management-page">
    <section className="section-heading stock-page-heading">
      <div><h1>Stock management</h1></div>
      <div className="stock-page-actions">
        <RefreshButton label="Refresh stock" refreshing={stockQuery.isFetching} onRefresh={() => void stockQuery.refetch()} />
        <Tooltip label="Update stock"><Button variant="outline" size="icon" aria-label="Update stock"
          disabled={items.length === 0} onClick={() => openUpdate()}><Pencil aria-hidden="true" size={18} /></Button></Tooltip>
        <Tooltip label="Add item"><Button size="icon" aria-label="Add item" disabled={Boolean(pendingOpeningStock)} onClick={openAdd}>
          <PackagePlus aria-hidden="true" size={19} />
        </Button></Tooltip>
      </div>
    </section>
    {openingStockRetry}
    <section className="panel stock-catalog">
      <div className="panel-heading stock-list-heading">
        <h2>All items</h2>
        <Input className="stock-search" type="search" aria-label="Search items" value={search}
          onChange={(event) => setSearch(event.target.value)} placeholder="Search name or SKU" />
      </div>
      {stockQuery.isPending ? <LoadingState label="Loading stock items" layout="table" /> : stockQuery.isError && items.length === 0
        ? <ErrorState title="Could not load stock items" message={stockQuery.error.message} onRetry={() => void stockQuery.refetch()} retrying={stockQuery.isFetching} />
        : filteredItems.length === 0 ? <div className="empty-state"><h2>{search.trim() ? 'No stock items found' : 'No stock items yet'}</h2>
          {search.trim() ? <Button variant="ghost" onClick={() => setSearch('')}>Clear search</Button>
            : <Button variant="outline" disabled={Boolean(pendingOpeningStock)} onClick={openAdd}>Add your first item</Button>}
        </div> : <>
          <div className="stock-table-wrap stock-catalog-table"><table className="stock-table">
            <thead><tr><th>Item</th><th>Total quantity</th><th>Current</th><th>Available</th><th>Missing</th><th>Actions</th></tr></thead>
            <tbody>{filteredItems.map((item) => <tr key={item.id}>
              <td><button className="stock-item-link" type="button" onClick={() => openStockItem(item)}>{item.name}<small>{item.sku} · {item.unit}</small></button></td>
              <td>{item.total}</td><td>{item.current}</td><td>{item.available}</td><td>{item.missing}</td><td>{editButton(item)}</td>
            </tr>)}</tbody>
          </table></div>
          <ul className="stock-mobile-list" aria-label="Item stock">{filteredItems.map((item) => <li key={item.id}>
            <button className="stock-mobile-item" type="button" onClick={() => openStockItem(item)}>
              <span className="stock-mobile-name"><strong>{item.name}</strong><small>{item.sku}</small></span>
              <span className="stock-mobile-counts">
                <span>Available <strong>{item.available}</strong></span>
                <span>Missing <strong>{item.missing}</strong></span>
              </span>
            </button>
            {editButton(item)}
          </li>)}</ul>
        </>}
      {stockQuery.isFetchNextPageError && <p className="error-message" role="alert">{stockQuery.error.message}</p>}
      {loadItems}
    </section>

    {modal === 'add' && <Modal title="Add item" onClose={closeModal} closeDisabled={addItem.isPending}>
      <form className="stock-modal-form" onSubmit={submitNewItem} noValidate>
        <label>Item name
          <Input value={newItem.name} maxLength={160} disabled={addItem.isPending} placeholder="Dinner plate" required
            aria-invalid={Boolean(fieldErrors.name)} aria-describedby={fieldErrors.name ? 'stock-name-error' : undefined}
            onChange={(event) => { setNewItem({ ...newItem, name: event.target.value }); setFieldErrors({ ...fieldErrors, name: undefined }); }} />
        </label>
        <StockFieldError field="name" message={fieldErrors.name} />
        <div className="stock-modal-fields">
          <div>
            <label>Unit
              <Input value={newItem.unit} maxLength={40} disabled={addItem.isPending} placeholder="Pieces" required
                aria-invalid={Boolean(fieldErrors.unit)} aria-describedby={fieldErrors.unit ? 'stock-unit-error' : undefined}
                onChange={(event) => { setNewItem({ ...newItem, unit: event.target.value }); setFieldErrors({ ...fieldErrors, unit: undefined }); }} />
            </label>
            <StockFieldError field="unit" message={fieldErrors.unit} />
          </div>
          <div>
            <label>Opening quantity
              <Input type="number" inputMode="numeric" min={0} max={MAX_STOCK_UNITS} step={1} value={newItem.initialQuantity} disabled={addItem.isPending}
                aria-invalid={Boolean(fieldErrors.initialQuantity)} aria-describedby={fieldErrors.initialQuantity ? 'stock-initialQuantity-error' : undefined}
                onChange={(event) => { setNewItem({ ...newItem, initialQuantity: event.target.value }); setFieldErrors({ ...fieldErrors, initialQuantity: undefined }); }} />
            </label>
            <StockFieldError field="initialQuantity" message={fieldErrors.initialQuantity} />
          </div>
        </div>
        {addItem.isError && <p className="error-message" role="alert">{addItem.error.message}</p>}
        <div className="modal-actions">
          <Button variant="outline" disabled={addItem.isPending} onClick={closeModal}>Cancel</Button>
          <Button type="submit" disabled={addItem.isPending} aria-busy={addItem.isPending}>
            {addItem.isPending && <Spinner />}{addItem.isPending ? 'Adding…' : 'Add item'}
          </Button>
        </div>
      </form>
    </Modal>}

    {modal === 'update' && <Modal title="Update stock" onClose={closeModal} closeDisabled={adjustStock.isPending}>
      <form className="stock-modal-form" onSubmit={submitAdjustment} noValidate>
        <div>
          <SearchablePicker className="stock-item-picker" label="Item" listLabel="Stock items" searchLabel="Search by name or SKU"
            options={items.map((item) => ({ id: item.id, name: item.name, detail: item.sku }))}
            value={selectedItemId} placeholder="Choose item" noMatches="No items match your search."
            disabled={adjustStock.isPending} onChange={(itemId) => { setSelectedItemId(itemId); setRestoreEventId(''); editAdjustment(); }} />
          {loadItems}
          <StockFieldError field="itemId" message={fieldErrors.itemId} />
          {pendingOpeningStock?.itemId === selectedItemId && <p className="error-message">Retry this item's opening stock from the stock list first.</p>}
        </div>
        <label>Update type
          <NativeSelect value={action} disabled={adjustStock.isPending} onChange={(event) => {
            setAction(stockActionSchema.parse(event.target.value)); setRestoreEventId(''); editAdjustment();
          }}>
            <option value="ADD">Add stock (+)</option><option value="REMOVE">Remove stock (−)</option><option value="RESTORE">Restore missing stock</option>
          </NativeSelect>
        </label>
        {action === 'RESTORE' && <div>
          <label>Event
            <NativeSelect value={restoreEventId} disabled={adjustStock.isPending || restoreSources.length === 0}
              onChange={(event) => { setRestoreEventId(event.target.value); editAdjustment(); }}>
              <option value="">Choose event</option>
              {restoreSources.map((source) => <option key={source.eventId} value={source.eventId}>{source.eventName} · {dateTime(source.startsAt)}</option>)}
            </NativeSelect>
          </label>
          {selectedItemId && restoreSourcesQuery.isPending && <small role="status">Loading events…</small>}
          {restoreSourcesQuery.isError && <p className="error-message" role="alert">{restoreSourcesQuery.error.message} <Button variant="ghost" onClick={() => void restoreSourcesQuery.refetch()}>Retry</Button></p>}
          {restoreSourcesQuery.isSuccess && restoreSources.length === 0 && !restoreSourcesQuery.hasNextPage && <small>No confirmed missing stock to restore for this item.</small>}
          {restoreSourcesQuery.hasNextPage && <Button variant="ghost" disabled={restoreSourcesQuery.isFetching} onClick={() => void restoreSourcesQuery.fetchNextPage()}>
            {restoreSourcesQuery.isFetchingNextPage && <Spinner />} Load more events
          </Button>}
        </div>}
        {action !== 'RESTORE' && balancesQuery.isError && <p className="error-message" role="alert">{balancesQuery.error.message} <Button variant="ghost" onClick={() => void balancesQuery.refetch()}>Retry</Button></p>}
        <div>
          <label>Quantity
            <Input type="number" inputMode="numeric" min={1} max={Math.min(MAX_STOCK_UNITS, quantityLimit)} step={1}
              value={quantity} disabled={adjustStock.isPending} required
              aria-invalid={Boolean(fieldErrors.quantity)} aria-describedby={fieldErrors.quantity ? 'stock-quantity-error' : 'stock-quantity-hint'}
              onChange={(event) => { setQuantity(event.target.value); editAdjustment(); }} />
          </label>
          <small id="stock-quantity-hint">{!selectedItemId ? 'Choose an item to see its limits.' : action === 'RESTORE'
            ? restoreSource ? `${restoreSource.quantity} still missing from this event.` : 'Choose the event where the stock went missing.'
            : waitingForBalance ? 'Checking stock balance…' : balancesQuery.isError ? 'Stock balance unavailable.'
            : action === 'ADD' ? `Up to ${addedQuantityLimit.toLocaleString('en-IN')} units can be added.` : `${available.toLocaleString('en-IN')} available.`}</small>
          <StockFieldError field="quantity" message={fieldErrors.quantity} />
        </div>
        <div>
          <label>Reason
            <Input value={reason} maxLength={240} disabled={adjustStock.isPending} required
              aria-invalid={Boolean(fieldErrors.reason)} aria-describedby={fieldErrors.reason ? 'stock-reason-error' : undefined}
              onChange={(event) => { setReason(event.target.value); editAdjustment(); }}
              placeholder={action === 'ADD' ? 'Purchase received' : action === 'REMOVE' ? 'Stock count correction' : 'Found during warehouse count'} />
          </label>
          <StockFieldError field="reason" message={fieldErrors.reason} />
        </div>
        {feedback && <p className="error-message" role="alert">{feedback}</p>}
        <div className="modal-actions">
          <Button variant="outline" disabled={adjustStock.isPending} onClick={closeModal}>Cancel</Button>
          {adjustStock.isError && adjustStock.variables?.action === 'RESTORE'
            ? <Button onClick={() => { if (adjustStock.variables) { setFeedback(null); adjustStock.mutate(adjustStock.variables); } }}>Retry restoration</Button>
            : <Button type="submit" disabled={stockUpdateDisabled || pendingOpeningStock?.itemId === selectedItemId} aria-busy={adjustStock.isPending}>
              {adjustStock.isPending && <Spinner />}{adjustStock.isPending ? 'Saving…' : updateLabel}
            </Button>}
        </div>
      </form>
    </Modal>}
  </div>;
}

function fieldMessages(error: z.ZodError): FieldErrors {
  return Object.fromEntries(error.issues.map(({ path, message }) => [path[0], message]));
}

function StockFieldError({ field, message }: { field: keyof FieldErrors; message: string | undefined }) {
  return message && <p id={`stock-${field}-error`} className="stock-field-error" role="alert">{message}</p>;
}

function StockItemDetails({ item, balances, balancesLoading, balancesError, openingStockRetry, onBack }: {
  item: StockItem;
  balances: z.infer<typeof stockBalancePageSchema>['data'];
  balancesLoading: boolean;
  balancesError: string | undefined;
  openingStockRetry: ReactNode;
  onBack: () => void;
}) {
  const totals = balances.reduce((value, balance) => ({
    available: value.available + balance.available, reserved: value.reserved + balance.reserved,
    outOnEvent: value.outOnEvent + balance.outOnEvent, damaged: value.damaged + balance.damaged, missing: value.missing + balance.missing
  }), { available: 0, reserved: 0, outOnEvent: 0, damaged: 0, missing: 0 });
  const current = totals.available + totals.reserved + totals.outOnEvent;
  const total = current + totals.damaged + totals.missing;

  return <div className="dashboard-grid stock-detail-page">
    <WorkspaceBreadcrumb parentLabel="Stock management" currentLabel={item.name} onBack={onBack} />
    <section className="section-heading">
      <div>
        <h1>{item.name}</h1>
        <p className="muted"><span>{item.sku}</span><span className="stock-detail-unit"> · counted in {item.unit}</span></p>
      </div>
      <div className="stock-detail-total"><strong>{total}</strong><span>Total tracked units</span></div>
    </section>
    {openingStockRetry}
    <section className="stock-metric-grid">
      <StockMetric label="Current" value={current} detail="Available, reserved, or on event" />
      <StockMetric label="Available" value={totals.available} detail="Ready for use" />
      <StockMetric label="Missing" value={totals.missing} detail="Confirmed missing" />
    </section>
    <section className="panel">
      <div className="panel-heading"><h2>Current quantities</h2></div>
      {balancesLoading ? <LoadingState label="Loading balances" layout="table" /> : balancesError ? <p className="error-message" role="alert">{balancesError}</p>
        : balances.length === 0 ? <p className="muted">No stock recorded for this item yet.</p>
        : <table className="stock-table stock-quantities-table"><thead><tr><th>Available</th><th>Reserved</th><th>On event / awaiting close</th><th>Missing</th></tr></thead>
          <tbody>{balances.map((balance) => <tr key={balance.locationId}>
            <td>{balance.available}</td><td>{balance.reserved}</td><td>{balance.outOnEvent}</td><td>{balance.missing}</td>
          </tr>)}</tbody>
        </table>}
    </section>
    <StockHistory key={item.id} itemId={item.id} />
  </div>;
}

function StockHistory({ itemId }: { itemId: string }) {
  const { getToken } = useAuth();
  const [pageIndex, setPageIndex] = useState(0);
  const history = useInfiniteQuery({
    queryKey: ['inventory', 'movements', 'item', itemId],
    initialPageParam: '',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ itemId, limit: String(HISTORY_PAGE_SIZE) });
      if (pageParam) params.set('after', pageParam);
      return apiRequest(`/inventory/movements?${params}`, tokenOrThrow(await getToken()), movementPageSchema);
    },
    getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const page = history.data?.pages[pageIndex];
  const canPageForward = Boolean(page?.pagination.nextCursor);

  async function nextPage() {
    const next = pageIndex + 1;
    const pages = history.data?.pages[next] ? history.data.pages : (await history.fetchNextPage()).data?.pages;
    if (pages?.[next]) setPageIndex(next);
  }

  return <section className="panel">
    <div className="panel-heading"><h2>Stock history</h2></div>
    {history.isPending ? <LoadingState label="Loading history" />
      : !page && history.isError ? <ErrorState title="Could not load stock history" message={history.error.message}
        onRetry={() => void history.refetch()} retrying={history.isFetching} />
      : page?.data.length ? <div className="stock-history-list" aria-busy={history.isFetchingNextPage}>
        {page.data.map((entry) => <StockHistoryRow key={entry.id} entry={entry} />)}
      </div> : <p className="muted">No stock movements recorded yet.</p>}
    {page && history.isError && <p className="error-message" role="alert">{history.error.message}</p>}
    {(pageIndex > 0 || canPageForward) && <nav className="event-pagination stock-history-pagination" aria-label="Stock history pagination">
      <Button variant="ghost" size="icon" aria-label="First page" disabled={pageIndex === 0 || history.isFetching} onClick={() => setPageIndex(0)}><ChevronsLeft size={17} aria-hidden="true" /></Button>
      <Button variant="ghost" size="icon" aria-label="Previous page" disabled={pageIndex === 0 || history.isFetching} onClick={() => setPageIndex(pageIndex - 1)}><ChevronLeft size={17} aria-hidden="true" /></Button>
      <span aria-current="page" aria-label={`Page ${pageIndex + 1}`}>{pageIndex + 1}</span>
      <Button variant="ghost" size="icon" aria-label="Next page" disabled={!canPageForward || history.isFetching} onClick={() => void nextPage()}>
        {history.isFetchingNextPage ? <Spinner /> : <ChevronRight size={17} aria-hidden="true" />}
      </Button>
    </nav>}
  </section>;
}

function StockHistoryRow({ entry }: { entry: z.infer<typeof movementPageSchema>['data'][number] }) {
  const delta = entry.quantityDelta;
  let change = 'No change';
  if (delta !== 0) change = delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`;
  else if (entry.reservedDelta) change = `Reserved ${entry.reservedDelta > 0 ? '+' : ''}${entry.reservedDelta}`;
  else if (entry.damagedDelta) change = `Damaged ${entry.damagedDelta > 0 ? '+' : ''}${entry.damagedDelta}`;
  else if (entry.missingDelta) change = `Missing ${entry.missingDelta > 0 ? '+' : ''}${entry.missingDelta}`;

  return <article className="stock-history-row">
    <strong className={delta > 0 ? 'quantity-positive' : delta < 0 ? 'quantity-negative' : 'stock-history-neutral'}>{change}</strong>
    <div className="stock-history-content">
      <h3>{entry.operation === 'RESTORE' ? 'Missing stock restored' : entry.operation.replaceAll('_', ' ')}</h3>
      {entry.eventName && <p className="stock-history-event">Event: {entry.eventName}</p>}
      <p>{entry.reason}</p>
      <small>Updated by {entry.actorClerkUserId}</small>
    </div>
    <time dateTime={entry.createdAt}>{dateTime(entry.createdAt)}</time>
  </article>;
}

function StockMetric({ label, value, detail }: { label: string; value: number; detail: string }) { return <article className="metric-card"><p className="metric-label">{label}</p><p className="metric-value">{value}</p><p className="metric-detail">{detail}</p></article>; }
