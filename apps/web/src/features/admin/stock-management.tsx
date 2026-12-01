import { useState, type FormEvent } from 'react';
import { useAuth } from '@clerk/react';
import { ChevronRight, PackagePlus, RefreshCw } from 'lucide-react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, itemPageSchema, stockBalancePageSchema, stockMovementPageSchema } from '../../shared/api.js';

const itemSchema = itemPageSchema.shape.data.element;
const MAX_STOCK_UNITS = 10_000;
const itemStockSchema = itemSchema.extend({ available: z.number().int(), reserved: z.number().int(), outOnEvent: z.number().int(), damaged: z.number().int(), missing: z.number().int(), current: z.number().int(), total: z.number().int() });
const stockPageSchema = z.object({ data: z.array(itemStockSchema), pagination: z.object({ nextCursor: z.string().nullable() }) });
const itemFormSchema = z.object({ name: z.string().trim().min(1).max(160), unit: z.string().trim().min(1).max(40), initialQuantity: z.number().int().min(0).max(MAX_STOCK_UNITS) }).strict();
const stockIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/);
const stockActionSchema = z.enum(['ADD', 'REMOVE', 'RESTORE']);
const stockChangeFields = { itemId: stockIdSchema, quantity: z.number().int().min(1).max(MAX_STOCK_UNITS), reason: z.string().trim().min(1).max(240) };
const adjustmentSchema = z.discriminatedUnion('action', [
  z.object({ ...stockChangeFields, action: z.enum(['ADD', 'REMOVE']) }).strict(),
  z.object({ ...stockChangeFields, action: z.literal('RESTORE'), eventId: stockIdSchema }).strict()
]);
const restoreSourcesSchema = z.object({
  data: z.array(z.object({ eventId: z.string(), eventName: z.string(), startsAt: z.string(), quantity: z.number().int().positive() })),
  pagination: stockPageSchema.shape.pagination
});
const movementPageSchema = stockMovementPageSchema;
type StockItem = z.infer<typeof itemStockSchema>;

function tokenOrThrow(token: string | null): string { if (!token) throw new Error('Your session expired. Please sign in again.'); return token; }
function newKey(): string { return crypto.randomUUID(); }
function dateTime(value: string): string { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)); }
function sumBuckets(balance: z.infer<typeof stockBalancePageSchema>['data'][number] | undefined): number { return balance ? balance.available + balance.reserved + balance.outOnEvent + balance.damaged + balance.missing : 0; }

export function AdminStockManagement() {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const [stockTab, setStockTab] = useState<'update' | 'add'>('update');
  const [search, setSearch] = useState('');
  const [selectedItem, setSelectedItem] = useState<StockItem | null>(null);
  const [showingDetails, setShowingDetails] = useState(false);
  const [selectedItemId, setSelectedItemId] = useState('');
  const [action, setAction] = useState<'ADD' | 'REMOVE' | 'RESTORE'>('ADD');
  const [restoreEventId, setRestoreEventId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [adjustmentKey, setAdjustmentKey] = useState(newKey);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const [newItem, setNewItem] = useState({ name: '', unit: '', initialQuantity: '0' });
  const [pendingOpeningStock, setPendingOpeningStock] = useState<{ itemId: string; quantity: number; idempotencyKey: string } | null>(null);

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
  const historyQuery = useInfiniteQuery({
    queryKey: ['inventory', 'movements', 'item', selectedItemId], enabled: Boolean(selectedItemId), initialPageParam: '',
    queryFn: async ({ pageParam }) => { const params = new URLSearchParams({ itemId: selectedItemId, limit: '50' }); if (pageParam) params.set('after', pageParam); return apiRequest(`/inventory/movements?${params}`, tokenOrThrow(await getToken()), movementPageSchema); },
    getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const restoreSourcesQuery = useInfiniteQuery({
    queryKey: ['inventory', 'restoration-sources', selectedItemId],
    enabled: stockTab === 'update' && !showingDetails && action === 'RESTORE' && Boolean(selectedItemId),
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
  const itemHistory = historyQuery.data?.pages.flatMap((page) => page.data) ?? [];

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
      setQuantity(''); setReason(''); setRestoreEventId(''); setAdjustmentKey(newKey());
      setFeedback({ error: false, text: input.action === 'RESTORE' ? `${input.quantity} restored from ${data.eventName ?? 'the event'}.` : 'Stock update recorded in history.' });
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
    onError: (error) => setFeedback({ error: true, text: error.message })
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
    onSuccess: async (result) => {
      setNewItem({ name: '', unit: '', initialQuantity: '0' });
      setSelectedItem({ ...result.item, available: result.openingStockAdded ? Number(newItem.initialQuantity) : 0, reserved: 0, outOnEvent: 0, damaged: 0, missing: 0, current: result.openingStockAdded ? Number(newItem.initialQuantity) : 0, total: result.openingStockAdded ? Number(newItem.initialQuantity) : 0 });
      setShowingDetails(true);
      setSelectedItemId(result.item.id);
      setStockTab('update');
      setPendingOpeningStock(result.openingStockRequest);
      setFeedback(result.openingStockAdded ? { error: false, text: 'Item added. You can now review its stock history.' } : { error: true, text: `Item was added, but opening stock was not recorded: ${result.stockError} You can add it now in Update Stock.` });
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
      setFeedback({ error: false, text: 'Opening stock recorded safely.' });
      await Promise.all([client.invalidateQueries({ queryKey: ['inventory', 'stock-summary'] }), client.invalidateQueries({ queryKey: ['inventory', 'balances'] }), client.invalidateQueries({ queryKey: ['inventory', 'movements'] }), client.invalidateQueries({ queryKey: ['reports', 'overview'] })]);
    }
  });

  function submitAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setFeedback(null);
    if (adjustStock.isPending) return;
    const parsed = adjustmentSchema.safeParse({ itemId: selectedItemId, action, quantity: Number(quantity), reason, ...(action === 'RESTORE' ? { eventId: restoreEventId } : {}) });
    if (!parsed.success) { setFeedback({ error: true, text: parsed.error.issues[0]?.message ?? 'Check the stock update details.' }); return; }
    if (parsed.data.action === 'REMOVE' && parsed.data.quantity > available) { setFeedback({ error: true, text: `Only ${available} units are available.` }); return; }
    if (parsed.data.action === 'ADD' && parsed.data.quantity > addedQuantityLimit) { setFeedback({ error: true, text: `You can add up to ${addedQuantityLimit} units.` }); return; }
    if (parsed.data.action === 'RESTORE' && parsed.data.quantity > quantityLimit) { setFeedback({ error: true, text: `This event has ${quantityLimit} units eligible to restore.` }); return; }
    adjustStock.mutate({ ...parsed.data, idempotencyKey: adjustmentKey });
  }
  function editAdjustment() {
    adjustStock.reset();
    setAdjustmentKey(newKey());
    setFeedback(null);
  }
  function submitNewItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setFeedback(null);
    const parsed = itemFormSchema.safeParse({ ...newItem, initialQuantity: Number(newItem.initialQuantity) });
    if (!parsed.success) { setFeedback({ error: true, text: parsed.error.issues[0]?.message ?? 'Check the item details.' }); return; }
    addItem.mutate({ input: parsed.data, idempotencyKey: newKey() });
  }
  if (selectedItem && showingDetails) return <StockItemDetails item={selectedItem} balances={balances} history={itemHistory} balancesLoading={balancesQuery.isPending} historyLoading={historyQuery.isPending} balancesError={balancesQuery.error?.message} historyError={historyQuery.error?.message} canLoadHistory={historyQuery.hasNextPage} loadingHistory={historyQuery.isFetchingNextPage} onLoadHistory={() => void historyQuery.fetchNextPage()} onBack={() => { setSelectedItem(null); setSelectedItemId(''); setShowingDetails(false); }} />;

  const filteredItems = items.filter((item) => `${item.sku} ${item.name}`.toLowerCase().includes(search.trim().toLowerCase()));
  function openStockItem(item: StockItem) {
    setSelectedItem(item);
    setSelectedItemId(item.id);
    setShowingDetails(true);
  }

  return <div className="dashboard-grid stock-management-page">
    <section className="section-heading"><div><p className="eyebrow">INVENTORY</p><h1>Stock management</h1><p className="muted">Keep item quantities accurate and review every change.</p></div><button className="button button-secondary" type="button" onClick={() => void stockQuery.refetch()}><RefreshCw aria-hidden="true" size={16} />Refresh</button></section>
    {feedback && <p className={feedback.error ? 'error-message' : 'success-message'} role="status">{feedback.text}</p>}
    {pendingOpeningStock && <div className="stock-opening-retry"><p className="error-message">The item was created, but opening stock was not confirmed. Retry safely with the same request key before recording another quantity.</p><button className="button button-secondary" type="button" disabled={retryOpeningStock.isPending} onClick={() => retryOpeningStock.mutate(pendingOpeningStock)}>{retryOpeningStock.isPending ? 'Checking stock record…' : 'Retry opening stock safely'}</button>{retryOpeningStock.isError && <p className="error-message">{retryOpeningStock.error.message}</p>}</div>}
      <div className="stock-subtabs" role="tablist" aria-label="Stock management actions"><button role="tab" aria-selected={stockTab === 'update'} className={stockTab === 'update' ? 'stock-subtab active' : 'stock-subtab'} type="button" onClick={() => setStockTab('update')}>Update stock</button><button role="tab" aria-selected={stockTab === 'add'} className={stockTab === 'add' ? 'stock-subtab active' : 'stock-subtab'} type="button" onClick={() => setStockTab('add')}>Add item</button></div>
    {stockTab === 'update' && <>
      <section className="panel stock-adjust-panel"><div className="panel-heading"><div><h2>Update stock</h2><p className="muted">Updates are recorded with the admin, date, quantity, and reason.</p></div></div>
        {action !== 'RESTORE' && balancesQuery.isError && <p className="error-message" role="alert">{balancesQuery.error.message}</p>}
        <form className="stock-update-form" onSubmit={submitAdjustment}>
          <label>Item<select value={selectedItemId} disabled={adjustStock.isPending} onChange={(event) => { const nextId = event.target.value; setSelectedItemId(nextId); setSelectedItem(items.find((item) => item.id === nextId) ?? null); setRestoreEventId(''); editAdjustment(); }} required><option value="">Choose item</option>{items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label>Update type<select value={action} disabled={adjustStock.isPending} onChange={(event) => { setAction(stockActionSchema.parse(event.target.value)); setRestoreEventId(''); editAdjustment(); }}><option value="ADD">Add stock (+)</option><option value="REMOVE">Remove stock (−)</option><option value="RESTORE">Restore missing stock</option></select></label>
          {action === 'RESTORE' && <div className="stock-restore-source">
            <label>Event<select value={restoreEventId} disabled={adjustStock.isPending || restoreSources.length === 0} onChange={(event) => { setRestoreEventId(event.target.value); editAdjustment(); }} required>
              <option value="">Choose event</option>
              {restoreSources.map((source) => <option key={source.eventId} value={source.eventId}>{source.eventName} · {dateTime(source.startsAt)}</option>)}
            </select></label>
            {selectedItemId && restoreSourcesQuery.isPending && <small role="status">Loading events…</small>}
            {restoreSourcesQuery.isError && <small className="error-message" role="alert">{restoreSourcesQuery.error.message} <button className="text-button" type="button" onClick={() => void restoreSourcesQuery.refetch()}>Retry</button></small>}
            {restoreSourcesQuery.isSuccess && restoreSources.length === 0 && !restoreSourcesQuery.hasNextPage && <small>No confirmed missing stock to restore for this item.</small>}
            {restoreSourcesQuery.hasNextPage && <button className="text-button" type="button" disabled={restoreSourcesQuery.isFetching} onClick={() => void restoreSourcesQuery.fetchNextPage()}>{restoreSourcesQuery.isFetchingNextPage ? 'Loading events…' : 'Load more events'}</button>}
          </div>}
          <label>Quantity<input type="number" min="1" max={Math.min(MAX_STOCK_UNITS, quantityLimit)} step="1" value={quantity} disabled={adjustStock.isPending} onChange={(event) => { setQuantity(event.target.value); editAdjustment(); }} required />
            <small>{action === 'ADD' ? `${addedQuantityLimit} units can be added (10,000 maximum per item).` : action === 'REMOVE' ? `${available} available.` : restoreSource ? `${restoreSource.quantity} still missing from this event.` : 'Choose the event where the stock went missing.'}</small>
          </label>
          <label className="stock-reason">Reason<input value={reason} maxLength={240} disabled={adjustStock.isPending} onChange={(event) => { setReason(event.target.value); editAdjustment(); }} placeholder={action === 'ADD' ? 'Purchase received' : action === 'REMOVE' ? 'Stock count correction' : 'Found during warehouse count'} required /></label>
          <button className="button" disabled={adjustStock.isPending || !selectedItemId || (action === 'RESTORE' ? !restoreSource : balancesQuery.isPending || balancesQuery.isError)}>{adjustStock.isPending ? 'Saving…' : action === 'ADD' ? 'Add stock' : action === 'REMOVE' ? 'Remove stock' : 'Restore stock'}</button>
          {adjustStock.isError && adjustStock.variables?.action === 'RESTORE' && <button className="button button-secondary" type="button" onClick={() => { if (adjustStock.variables) { setFeedback(null); adjustStock.mutate(adjustStock.variables); } }}>Retry restoration</button>}
        </form>
      </section>
      <section className="panel"><div className="panel-heading stock-list-heading"><div><p className="eyebrow">ITEM STOCK</p><h2>All items</h2><p className="muted">Missing counts reflect finalized reconciliation.</p></div><label className="stock-search">Search items<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name or SKU" /></label></div>
        {stockQuery.isPending ? <p className="muted">Loading items…</p> : stockQuery.isError ? <p className="error-message">{stockQuery.error.message}</p> : filteredItems.length === 0 ? <div className="empty-state"><h2>No stock items found</h2><p className="muted">Add an item or change your search.</p></div> : <>
          <div className="stock-table-wrap stock-catalog-table"><table className="stock-table">
            <thead><tr><th>Item</th><th>Total quantity</th><th>Current</th><th>Available</th><th>Missing</th></tr></thead>
            <tbody>{filteredItems.map((item) => <tr key={item.id}>
              <td><button className="stock-item-link" type="button" onClick={() => openStockItem(item)}>{item.name}<small>{item.sku} · {item.unit}</small></button></td>
              <td>{item.total}</td><td>{item.current}</td><td>{item.available}</td><td>{item.missing}</td>
            </tr>)}</tbody>
          </table></div>
          <ul className="stock-mobile-list" aria-label="Item stock">{filteredItems.map((item) => <li key={item.id}>
            <button className="stock-mobile-item" type="button" onClick={() => openStockItem(item)}>
              <span className="stock-mobile-name"><strong>{item.name}</strong><small>{item.sku} · {item.unit}</small></span>
              <span className="stock-mobile-available"><strong>{item.available}</strong><small>Available</small></span>
              <ChevronRight aria-hidden="true" size={16} />
              <span className="stock-mobile-totals">Total {item.total} · Current {item.current} · Missing {item.missing}</span>
            </button>
          </li>)}</ul>
        </>}
        {stockQuery.hasNextPage && <button className="text-button" type="button" disabled={stockQuery.isFetchingNextPage} onClick={() => void stockQuery.fetchNextPage()}>{stockQuery.isFetchingNextPage ? 'Loading…' : 'Load more items'}</button>}
      </section>
    </>}
    {stockTab === 'add' && <section className="panel stock-add-panel"><div className="panel-heading"><div><p className="eyebrow">ITEM CATALOG</p><h2>Add an item</h2></div></div><form className="stock-add-form" onSubmit={submitNewItem}>
      <label>Item name<input value={newItem.name} maxLength={160} onChange={(event) => setNewItem({ ...newItem, name: event.target.value })} placeholder="Dinner plate" required /></label>
      <label>Unit<input value={newItem.unit} maxLength={40} onChange={(event) => setNewItem({ ...newItem, unit: event.target.value })} placeholder="pieces" required /></label>
      <label>Opening quantity<input type="number" min="0" max={MAX_STOCK_UNITS} step="1" value={newItem.initialQuantity} onChange={(event) => setNewItem({ ...newItem, initialQuantity: event.target.value })} /><small>Whole units only; maximum {MAX_STOCK_UNITS.toLocaleString()} per item.</small></label>
      <button className="button" disabled={addItem.isPending}><PackagePlus aria-hidden="true" size={17} />{addItem.isPending ? 'Adding…' : 'Add item'}</button>
    </form></section>}
  </div>;
}

function StockItemDetails({ item, balances, history, balancesLoading, historyLoading, balancesError, historyError, canLoadHistory, loadingHistory, onLoadHistory, onBack }: { item: StockItem; balances: z.infer<typeof stockBalancePageSchema>['data']; history: z.infer<typeof movementPageSchema>['data']; balancesLoading: boolean; historyLoading: boolean; balancesError: string | undefined; historyError: string | undefined; canLoadHistory: boolean; loadingHistory: boolean; onLoadHistory: () => void; onBack: () => void }) {
  const totals = balances.reduce((value, balance) => ({ available: value.available + balance.available, reserved: value.reserved + balance.reserved, outOnEvent: value.outOnEvent + balance.outOnEvent, damaged: value.damaged + balance.damaged, missing: value.missing + balance.missing }), { available: 0, reserved: 0, outOnEvent: 0, damaged: 0, missing: 0 });
  const current = totals.available + totals.reserved + totals.outOnEvent;
  const total = current + totals.damaged + totals.missing;
  return <div className="dashboard-grid stock-detail-page"><section className="section-heading"><div><button className="text-button stock-back" type="button" onClick={onBack}>← Back to stock management</button><p className="eyebrow">ITEM DETAILS</p><h1>{item.name}</h1><p className="muted">{item.sku} · counted in {item.unit}</p></div><div className="stock-detail-total"><strong>{total}</strong><span>Total tracked units</span></div></section>
    <section className="stock-metric-grid"><StockMetric label="Current" value={current} detail="Available, reserved, on event, or awaiting close" /><StockMetric label="Available" value={totals.available} detail="Ready for use" /><StockMetric label="Missing" value={totals.missing} detail="Confirmed missing" /></section>
    <section className="panel"><div className="panel-heading"><div><h2>Current quantities</h2></div></div>{balancesLoading ? <p className="muted">Loading balances…</p> : balancesError ? <p className="error-message">{balancesError}</p> : balances.length === 0 ? <p className="muted">No stock recorded for this item yet.</p> : <div className="stock-table-wrap"><table className="stock-table"><thead><tr><th>Available</th><th>Reserved</th><th>On event / awaiting close</th><th>Missing</th></tr></thead><tbody>{balances.map((balance) => <tr key={balance.locationId}><td>{balance.available}</td><td>{balance.reserved}</td><td>{balance.outOnEvent}</td><td>{balance.missing}</td></tr>)}</tbody></table></div>}</section>
    <section className="panel"><div className="panel-heading"><div><p className="eyebrow">IMMUTABLE HISTORY</p><h2>Stock history</h2><p className="muted">Quantity changes show + when stock is added and − when removed.</p></div></div>{historyLoading ? <p className="muted">Loading history…</p> : historyError ? <p className="error-message">{historyError}</p> : history.length === 0 ? <p className="muted">No stock movements recorded yet.</p> : <div className="stock-history-list">{history.map((entry) => { const delta = entry.quantityDelta; const change = delta > 0 ? `+${delta}` : delta < 0 ? `−${Math.abs(delta)}` : `${entry.reservedDelta ? `Reserved ${entry.reservedDelta > 0 ? '+' : ''}${entry.reservedDelta}` : entry.damagedDelta ? `Damaged ${entry.damagedDelta > 0 ? '+' : ''}${entry.damagedDelta}` : entry.missingDelta ? `Missing ${entry.missingDelta > 0 ? '+' : ''}${entry.missingDelta}` : 'No available quantity change'}`; return <article className="stock-history-row" key={entry.id}><div className="stock-history-main"><strong className={delta > 0 ? 'quantity-positive' : delta < 0 ? 'quantity-negative' : ''}>{change}</strong><div><h3>{entry.operation === 'RESTORE' ? 'Missing stock restored' : entry.operation.replace('_', ' ')}</h3>{entry.eventName && <p className="stock-history-event">Event: {entry.eventName}</p>}<p>{entry.reason}</p></div><time dateTime={entry.createdAt}>{dateTime(entry.createdAt)}</time></div><small>Updated by {entry.actorClerkUserId}</small></article>; })}</div>}{canLoadHistory && <button className="text-button" disabled={loadingHistory} type="button" onClick={onLoadHistory}>{loadingHistory ? 'Loading…' : 'Load more history'}</button>}</section>
  </div>;
}

function StockMetric({ label, value, detail }: { label: string; value: number; detail: string }) { return <article className="metric-card"><p className="metric-label">{label}</p><p className="metric-value">{value}</p><p className="metric-detail">{detail}</p></article>; }
