import { useState, type FormEvent } from 'react';
import { useAuth } from '@clerk/react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, itemPageSchema, locationPageSchema, stockBalancePageSchema, stockMovementPageSchema } from '../../shared/api.js';

const itemSchema = itemPageSchema.shape.data.element;
const MAX_STOCK_UNITS = 10_000;
const itemStockSchema = itemSchema.extend({ available: z.number().int(), reserved: z.number().int(), outOnEvent: z.number().int(), damaged: z.number().int(), missing: z.number().int(), current: z.number().int(), total: z.number().int() });
const stockPageSchema = z.object({ data: z.array(itemStockSchema), pagination: z.object({ nextCursor: z.string().nullable() }) });
const itemFormSchema = z.object({ sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/), name: z.string().trim().min(1).max(160), unit: z.string().trim().min(1).max(40), locationId: z.string().optional(), initialQuantity: z.number().int().min(0).max(MAX_STOCK_UNITS) }).strict().refine((input) => input.initialQuantity === 0 || Boolean(input.locationId), 'Choose a location for the opening stock.');
const adjustmentSchema = z.object({ itemId: z.string().regex(/^[0-9a-fA-F]{24}$/), locationId: z.string().regex(/^[0-9a-fA-F]{24}$/), action: z.enum(['ADD', 'REMOVE']), quantity: z.number().int().min(1).max(MAX_STOCK_UNITS), reason: z.string().trim().min(1).max(240) }).strict();
const locationFormSchema = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/), name: z.string().trim().min(1).max(120) }).strict();
const movementPageSchema = stockMovementPageSchema;
type StockItem = z.infer<typeof itemStockSchema>;

function tokenOrThrow(token: string | null): string { if (!token) throw new Error('Your session expired. Please sign in again.'); return token; }
function newKey(): string { return crypto.randomUUID(); }
function dateTime(value: string): string { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)); }
function sumBuckets(balance: z.infer<typeof stockBalancePageSchema>['data'][number] | undefined): number { return balance ? balance.available + balance.reserved + balance.outOnEvent + balance.damaged + balance.missing : 0; }

export function AdminStockManagement() {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const [tab, setTab] = useState<'stock' | 'locations'>('stock');
  const [stockTab, setStockTab] = useState<'update' | 'add'>('update');
  const [search, setSearch] = useState('');
  const [selectedItem, setSelectedItem] = useState<StockItem | null>(null);
  const [showingDetails, setShowingDetails] = useState(false);
  const [selectedItemId, setSelectedItemId] = useState('');
  const [selectedLocationId, setSelectedLocationId] = useState('');
  const [action, setAction] = useState<'ADD' | 'REMOVE'>('ADD');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [adjustmentKey, setAdjustmentKey] = useState(newKey);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const [newItem, setNewItem] = useState({ sku: '', name: '', unit: '', locationId: '', initialQuantity: '0' });
  const [pendingOpeningStock, setPendingOpeningStock] = useState<{ itemId: string; locationId: string; quantity: number; idempotencyKey: string } | null>(null);
  const [locationDraft, setLocationDraft] = useState({ code: '', name: '' });
  const [editingLocationId, setEditingLocationId] = useState<string | null>(null);
  const [locationFeedback, setLocationFeedback] = useState<{ error: boolean; text: string } | null>(null);

  const stockQuery = useInfiniteQuery({
    queryKey: ['inventory', 'stock-summary'], initialPageParam: '',
    queryFn: async ({ pageParam }) => { const params = new URLSearchParams({ limit: '50' }); if (pageParam) params.set('after', pageParam); return apiRequest(`/inventory/items/stock-summary?${params}`, tokenOrThrow(await getToken()), stockPageSchema); },
    getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const locationsQuery = useInfiniteQuery({
    queryKey: ['inventory', 'locations'], initialPageParam: '',
    queryFn: async ({ pageParam }) => { const params = new URLSearchParams({ limit: '100' }); if (pageParam) params.set('after', pageParam); return apiRequest(`/inventory/locations?${params}`, tokenOrThrow(await getToken()), locationPageSchema); },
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
  const items = stockQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const locations = locationsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const balances = balancesQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const currentLocationBalance = balances.find((balance) => balance.locationId === selectedLocationId);
  const addedQuantityLimit = selectedItemId ? Math.max(0, MAX_STOCK_UNITS - sumBuckets(currentLocationBalance)) : MAX_STOCK_UNITS;
  const availableAtLocation = currentLocationBalance?.available ?? 0;
  const itemHistory = historyQuery.data?.pages.flatMap((page) => page.data) ?? [];

  const adjustStock = useMutation({
    mutationFn: async ({ idempotencyKey, ...input }: z.infer<typeof adjustmentSchema> & { idempotencyKey: string }) => {
      const quantityDelta = input.action === 'ADD' ? input.quantity : -input.quantity;
      return apiRequest('/inventory/stock-adjustments', tokenOrThrow(await getToken()), z.object({ data: z.object({ id: z.string() }) }), {
        method: 'POST', headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ itemId: input.itemId, locationId: input.locationId, quantityDelta, reason: input.reason })
      });
    },
    onSuccess: async () => {
      setQuantity(''); setReason(''); setAdjustmentKey(newKey()); setFeedback({ error: false, text: 'Stock update recorded in history.' });
      await Promise.all([client.invalidateQueries({ queryKey: ['inventory', 'stock-summary'] }), client.invalidateQueries({ queryKey: ['inventory', 'balances'] }), client.invalidateQueries({ queryKey: ['inventory', 'movements'] }), client.invalidateQueries({ queryKey: ['reports', 'overview'] })]);
    }
  });
  const addItem = useMutation({
    mutationFn: async ({ input, idempotencyKey }: { input: z.infer<typeof itemFormSchema>; idempotencyKey: string }) => {
      const created = await apiRequest('/inventory/items', tokenOrThrow(await getToken()), z.object({ data: itemSchema }), { method: 'POST', body: JSON.stringify({ sku: input.sku, name: input.name, unit: input.unit }) });
      if (input.initialQuantity === 0 || !input.locationId) return { item: created.data, openingStockAdded: true, stockError: '', openingStockRequest: null };
      try {
        await apiRequest('/inventory/stock-adjustments', tokenOrThrow(await getToken()), z.object({ data: z.object({ id: z.string() }) }), {
          method: 'POST', headers: { 'Idempotency-Key': idempotencyKey },
          body: JSON.stringify({ itemId: created.data.id, locationId: input.locationId, quantityDelta: input.initialQuantity, reason: 'Opening stock' })
        });
        return { item: created.data, openingStockAdded: true, stockError: '', openingStockRequest: null };
      } catch (error) {
        return { item: created.data, openingStockAdded: false, stockError: error instanceof Error ? error.message : 'Opening stock was not recorded.', openingStockRequest: { itemId: created.data.id, locationId: input.locationId, quantity: input.initialQuantity, idempotencyKey } };
      }
    },
    onSuccess: async (result) => {
      setNewItem({ sku: '', name: '', unit: '', locationId: '', initialQuantity: '0' });
      setSelectedItem({ ...result.item, available: result.openingStockAdded ? Number(newItem.initialQuantity) : 0, reserved: 0, outOnEvent: 0, damaged: 0, missing: 0, current: result.openingStockAdded ? Number(newItem.initialQuantity) : 0, total: result.openingStockAdded ? Number(newItem.initialQuantity) : 0 });
      setShowingDetails(true);
      setSelectedItemId(result.item.id);
      setSelectedLocationId(newItem.locationId);
      setTab('stock'); setStockTab('update');
      setPendingOpeningStock(result.openingStockRequest);
      setFeedback(result.openingStockAdded ? { error: false, text: 'Item added. You can now review its stock history.' } : { error: true, text: `Item was added, but opening stock was not recorded: ${result.stockError} You can add it now in Update Stock.` });
      await Promise.all([client.invalidateQueries({ queryKey: ['inventory', 'stock-summary'] }), client.invalidateQueries({ queryKey: ['inventory', 'items'] }), client.invalidateQueries({ queryKey: ['inventory', 'balances'] }), client.invalidateQueries({ queryKey: ['inventory', 'movements'] })]);
    }
  });
  const retryOpeningStock = useMutation({
    mutationFn: async (request: NonNullable<typeof pendingOpeningStock>) => apiRequest('/inventory/stock-adjustments', tokenOrThrow(await getToken()), z.object({ data: z.object({ id: z.string() }) }), {
      method: 'POST', headers: { 'Idempotency-Key': request.idempotencyKey },
      body: JSON.stringify({ itemId: request.itemId, locationId: request.locationId, quantityDelta: request.quantity, reason: 'Opening stock' })
    }),
    onSuccess: async () => {
      setPendingOpeningStock(null);
      setFeedback({ error: false, text: 'Opening stock recorded safely.' });
      await Promise.all([client.invalidateQueries({ queryKey: ['inventory', 'stock-summary'] }), client.invalidateQueries({ queryKey: ['inventory', 'balances'] }), client.invalidateQueries({ queryKey: ['inventory', 'movements'] }), client.invalidateQueries({ queryKey: ['reports', 'overview'] })]);
    }
  });

  const saveLocation = useMutation({
    mutationFn: async (input: z.infer<typeof locationFormSchema>) => apiRequest(
      editingLocationId ? `/inventory/locations/${editingLocationId}` : '/inventory/locations',
      tokenOrThrow(await getToken()), z.object({ data: locationPageSchema.shape.data.element }),
      { method: editingLocationId ? 'PATCH' : 'POST', body: JSON.stringify(input) }
    ),
    onSuccess: async (result) => {
      setLocationDraft({ code: '', name: '' }); setEditingLocationId(null);
      setLocationFeedback({ error: false, text: editingLocationId ? 'Location updated.' : 'Location added.' });
      await client.invalidateQueries({ queryKey: ['inventory', 'locations'] });
      if (selectedLocationId === result.data.id) setSelectedLocationId(result.data.id);
    }
  });

  function submitAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setFeedback(null);
    const parsed = adjustmentSchema.safeParse({ itemId: selectedItemId, locationId: selectedLocationId, action, quantity: Number(quantity), reason });
    if (!parsed.success) { setFeedback({ error: true, text: parsed.error.issues[0]?.message ?? 'Check the stock update details.' }); return; }
    if (parsed.data.action === 'REMOVE' && parsed.data.quantity > availableAtLocation) { setFeedback({ error: true, text: `Only ${availableAtLocation} units are available at this location.` }); return; }
    if (parsed.data.action === 'ADD' && parsed.data.quantity > addedQuantityLimit) { setFeedback({ error: true, text: `You can add up to ${addedQuantityLimit} units at this location.` }); return; }
    adjustStock.mutate({ ...parsed.data, idempotencyKey: adjustmentKey });
  }
  function submitNewItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setFeedback(null);
    const parsed = itemFormSchema.safeParse({ ...newItem, initialQuantity: Number(newItem.initialQuantity) });
    if (!parsed.success) { setFeedback({ error: true, text: parsed.error.issues[0]?.message ?? 'Check the item details.' }); return; }
    addItem.mutate({ input: parsed.data, idempotencyKey: newKey() });
  }
  function submitLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setLocationFeedback(null);
    const parsed = locationFormSchema.safeParse(locationDraft);
    if (!parsed.success) { setLocationFeedback({ error: true, text: parsed.error.issues[0]?.message ?? 'Check the location details.' }); return; }
    saveLocation.mutate(parsed.data);
  }

  if (selectedItem && showingDetails) return <StockItemDetails item={selectedItem} balances={balances} locations={locations} history={itemHistory} balancesLoading={balancesQuery.isPending} historyLoading={historyQuery.isPending} balancesError={balancesQuery.error?.message} historyError={historyQuery.error?.message} canLoadBalances={balancesQuery.hasNextPage} canLoadHistory={historyQuery.hasNextPage} loadingBalances={balancesQuery.isFetchingNextPage} loadingHistory={historyQuery.isFetchingNextPage} onLoadBalances={() => void balancesQuery.fetchNextPage()} onLoadHistory={() => void historyQuery.fetchNextPage()} onBack={() => { setSelectedItem(null); setSelectedItemId(''); setShowingDetails(false); }} />;

  const filteredItems = items.filter((item) => `${item.sku} ${item.name}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <div className="dashboard-grid stock-management-page">
    <section className="section-heading"><div><p className="eyebrow">INVENTORY</p><h1>Stock management</h1><p className="muted">Keep item quantities accurate and review every change.</p></div><button className="button button-secondary" type="button" onClick={() => void stockQuery.refetch()}>Refresh</button></section>
    <div className="stock-tabs" role="tablist" aria-label="Stock workspace"><button role="tab" aria-selected={tab === 'stock'} className={tab === 'stock' ? 'stock-tab active' : 'stock-tab'} type="button" onClick={() => { setTab('stock'); setFeedback(null); }}>Stock management</button><button role="tab" aria-selected={tab === 'locations'} className={tab === 'locations' ? 'stock-tab active' : 'stock-tab'} type="button" onClick={() => { setTab('locations'); setLocationFeedback(null); }}>Locations</button></div>
    {feedback && <p className={feedback.error ? 'error-message' : 'success-message'} role="status">{feedback.text}</p>}
    {pendingOpeningStock && <div className="stock-opening-retry"><p className="error-message">The item was created, but opening stock was not confirmed. Retry safely with the same request key before recording another quantity.</p><button className="button button-secondary" type="button" disabled={retryOpeningStock.isPending} onClick={() => retryOpeningStock.mutate(pendingOpeningStock)}>{retryOpeningStock.isPending ? 'Checking stock record…' : 'Retry opening stock safely'}</button>{retryOpeningStock.isError && <p className="error-message">{retryOpeningStock.error.message}</p>}</div>}
    {tab === 'stock' && <>
      <div className="stock-subtabs" role="tablist" aria-label="Stock management actions"><button role="tab" aria-selected={stockTab === 'update'} className={stockTab === 'update' ? 'stock-subtab active' : 'stock-subtab'} type="button" onClick={() => setStockTab('update')}>Update stock</button><button role="tab" aria-selected={stockTab === 'add'} className={stockTab === 'add' ? 'stock-subtab active' : 'stock-subtab'} type="button" onClick={() => setStockTab('add')}>Add item</button></div>
    {stockTab === 'update' && <>
      <section className="panel stock-adjust-panel"><div className="panel-heading"><div><p className="eyebrow">STOCK MOVEMENT</p><h2>Add or remove stock</h2><p className="muted">Updates are recorded with the admin, date, quantity, and reason.</p></div></div>
        {locations.length === 0 && !locationsQuery.isPending ? <p className="muted">Add a location from the Locations tab before updating stock.</p> : <form className="stock-update-form" onSubmit={submitAdjustment}>
          <label>Item<select value={selectedItemId} onChange={(event) => { const nextId = event.target.value; setSelectedItemId(nextId); setSelectedItem(items.find((item) => item.id === nextId) ?? null); setShowingDetails(false); setAdjustmentKey(newKey()); setFeedback(null); }} required><option value="">Choose item</option>{items.map((item) => <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>)}</select></label>
          <label>Location<select value={selectedLocationId} onChange={(event) => { setSelectedLocationId(event.target.value); setAdjustmentKey(newKey()); setFeedback(null); }} required><option value="">Choose location</option>{locations.map((location) => <option key={location.id} value={location.id}>{location.name} ({location.code})</option>)}</select></label>
          <label>Update type<select value={action} onChange={(event) => { setAction(event.target.value as 'ADD' | 'REMOVE'); setAdjustmentKey(newKey()); }}><option value="ADD">Add stock (+)</option><option value="REMOVE">Remove stock (−)</option></select></label>
          <label>Quantity<input type="number" min="1" max={action === 'ADD' ? addedQuantityLimit : availableAtLocation} step="1" value={quantity} onChange={(event) => { setQuantity(event.target.value); setAdjustmentKey(newKey()); }} required /><small>{action === 'ADD' ? `${addedQuantityLimit} units can be added here (10,000 maximum).` : `${availableAtLocation} available here.`}</small></label>
          <label className="stock-reason">Reason<input value={reason} maxLength={240} onChange={(event) => { setReason(event.target.value); setAdjustmentKey(newKey()); }} placeholder={action === 'ADD' ? 'Purchase received' : 'Damaged or counted out'} required /></label>
          <button className="button" disabled={adjustStock.isPending || !selectedItemId || !selectedLocationId || balancesQuery.isPending}>{adjustStock.isPending ? 'Saving…' : action === 'ADD' ? 'Add stock' : 'Remove stock'}</button>
        </form>}
      </section>
      <section className="panel"><div className="panel-heading stock-list-heading"><div><p className="eyebrow">ITEM STOCK</p><h2>All items</h2><p className="muted">Totals include all named locations. Tracked total includes damaged and missing stock.</p></div><label className="stock-search">Search items<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name or SKU" /></label></div>
        {stockQuery.isPending ? <p className="muted">Loading items…</p> : stockQuery.isError ? <p className="error-message">{stockQuery.error.message}</p> : filteredItems.length === 0 ? <div className="empty-state"><h2>No stock items found</h2><p className="muted">Add an item or change your search.</p></div> : <div className="stock-table-wrap"><table className="stock-table"><thead><tr><th>Item</th><th>Total quantity</th><th>Current</th><th>Available</th><th>Damaged</th></tr></thead><tbody>{filteredItems.map((item) => <tr key={item.id}><td><button className="stock-item-link" type="button" onClick={() => { setSelectedItem(item); setSelectedItemId(item.id); setShowingDetails(true); }}>{item.name}<small>{item.sku} · {item.unit}</small></button></td><td>{item.total}</td><td>{item.current}</td><td>{item.available}</td><td>{item.damaged}</td></tr>)}</tbody></table></div>}
        {stockQuery.hasNextPage && <button className="text-button" type="button" disabled={stockQuery.isFetchingNextPage} onClick={() => void stockQuery.fetchNextPage()}>{stockQuery.isFetchingNextPage ? 'Loading…' : 'Load more items'}</button>}
      </section>
    </>}
    {stockTab === 'add' && <section className="panel stock-add-panel"><div className="panel-heading"><div><p className="eyebrow">ITEM CATALOG</p><h2>Add an item</h2><p className="muted">Every item needs a unique SKU. You can also record its opening quantity.</p></div></div><form className="stock-add-form" onSubmit={submitNewItem}>
      <label>Item name<input value={newItem.name} maxLength={160} onChange={(event) => setNewItem({ ...newItem, name: event.target.value })} placeholder="Dinner plate" required /></label>
      <label>Unique SKU<input value={newItem.sku} maxLength={40} onChange={(event) => setNewItem({ ...newItem, sku: event.target.value.toUpperCase() })} placeholder="PLATE-DINNER" required /><small>Letters, numbers, hyphens, and underscores.</small></label>
      <label>Unit<input value={newItem.unit} maxLength={40} onChange={(event) => setNewItem({ ...newItem, unit: event.target.value })} placeholder="pieces" required /></label>
      <label>Opening location<select value={newItem.locationId} onChange={(event) => setNewItem({ ...newItem, locationId: event.target.value })}><option value="">Choose a location</option>{locations.map((location) => <option key={location.id} value={location.id}>{location.name} ({location.code})</option>)}</select></label>
      <label>Opening quantity<input type="number" min="0" max={MAX_STOCK_UNITS} step="1" value={newItem.initialQuantity} onChange={(event) => setNewItem({ ...newItem, initialQuantity: event.target.value })} /><small>Whole units only; maximum {MAX_STOCK_UNITS.toLocaleString()} per item at this location.</small></label>
      <button className="button" disabled={addItem.isPending}>{addItem.isPending ? 'Adding…' : 'Add item'}</button>
    </form></section>}
    </>}
    {tab === 'locations' && <section className="panel location-management-panel"><div className="panel-heading"><div><p className="eyebrow">STOCK LOCATIONS</p><h2>{editingLocationId ? 'Edit location' : 'Add a location'}</h2><p className="muted">Locations are named places where stock is stored. Editing a location keeps its stock and history linked.</p></div></div>
      <form className="location-form" onSubmit={submitLocation}><label>Location name<input value={locationDraft.name} maxLength={120} onChange={(event) => { setLocationDraft((current) => ({ ...current, name: event.target.value })); setLocationFeedback(null); }} placeholder="Main warehouse" required /></label><label>Location code<input value={locationDraft.code} maxLength={32} onChange={(event) => { setLocationDraft((current) => ({ ...current, code: event.target.value.toUpperCase() })); setLocationFeedback(null); }} placeholder="MAIN-WH" required /><small>Unique; letters, numbers, hyphens, and underscores.</small></label><div className="location-form-actions"><button className="button" disabled={saveLocation.isPending}>{saveLocation.isPending ? 'Saving...' : editingLocationId ? 'Save changes' : 'Add location'}</button>{editingLocationId && <button className="button button-secondary" type="button" onClick={() => { setEditingLocationId(null); setLocationDraft({ code: '', name: '' }); setLocationFeedback(null); }}>Cancel</button>}</div></form>
      {(locationFeedback || saveLocation.isError) && <p className={locationFeedback?.error || saveLocation.isError ? 'error-message' : 'success-message'} role="status">{saveLocation.isError ? saveLocation.error.message : locationFeedback?.text}</p>}
      <div className="location-list-heading"><div><p className="eyebrow">LOCATION DIRECTORY</p><h3>All locations</h3></div><span>{locations.length}{locationsQuery.hasNextPage ? '+' : ''} total</span></div>
      {locationsQuery.isPending ? <p className="muted">Loading locations...</p> : locationsQuery.isError ? <p className="error-message">{locationsQuery.error.message}</p> : locations.length === 0 ? <div className="empty-state"><h3>No stock locations yet</h3><p className="muted">Add your first location above.</p></div> : <div className="location-directory">{locations.map((location) => <article className="location-directory-row" key={location.id}><span className="location-mark" aria-hidden="true">⌖</span><div><strong>{location.name}</strong><small>{location.code}</small></div><button className="button button-secondary button-small" type="button" onClick={() => { setEditingLocationId(location.id); setLocationDraft({ code: location.code, name: location.name }); setLocationFeedback(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Edit</button></article>)}</div>}
      {locationsQuery.hasNextPage && <button className="text-button" type="button" disabled={locationsQuery.isFetchingNextPage} onClick={() => void locationsQuery.fetchNextPage()}>{locationsQuery.isFetchingNextPage ? 'Loading...' : 'Load more locations'}</button>}
    </section>}
  </div>;
}

function StockItemDetails({ item, balances, locations, history, balancesLoading, historyLoading, balancesError, historyError, canLoadBalances, canLoadHistory, loadingBalances, loadingHistory, onLoadBalances, onLoadHistory, onBack }: { item: StockItem; balances: z.infer<typeof stockBalancePageSchema>['data']; locations: z.infer<typeof locationPageSchema>['data']; history: z.infer<typeof movementPageSchema>['data']; balancesLoading: boolean; historyLoading: boolean; balancesError: string | undefined; historyError: string | undefined; canLoadBalances: boolean; canLoadHistory: boolean; loadingBalances: boolean; loadingHistory: boolean; onLoadBalances: () => void; onLoadHistory: () => void; onBack: () => void }) {
  const locationNames = new Map(locations.map((location) => [location.id, `${location.name} (${location.code})`]));
  const totals = balances.reduce((value, balance) => ({ available: value.available + balance.available, reserved: value.reserved + balance.reserved, outOnEvent: value.outOnEvent + balance.outOnEvent, damaged: value.damaged + balance.damaged, missing: value.missing + balance.missing }), { available: 0, reserved: 0, outOnEvent: 0, damaged: 0, missing: 0 });
  const current = totals.available + totals.reserved + totals.outOnEvent;
  const total = current + totals.damaged + totals.missing;
  return <div className="dashboard-grid stock-detail-page"><section className="section-heading"><div><button className="text-button stock-back" type="button" onClick={onBack}>← Back to stock management</button><p className="eyebrow">ITEM DETAILS</p><h1>{item.name}</h1><p className="muted">{item.sku} · counted in {item.unit}</p></div><div className="stock-detail-total"><strong>{total}</strong><span>Total tracked units</span></div></section>
    <section className="stock-metric-grid"><StockMetric label="Current" value={current} detail="Available, reserved, or on event" /><StockMetric label="Available" value={totals.available} detail="Ready for use" /><StockMetric label="Damaged" value={totals.damaged} detail="Not available for use" /><StockMetric label="Missing" value={totals.missing} detail="Confirmed missing" /></section>
    <section className="panel"><div className="panel-heading"><div><p className="eyebrow">BY LOCATION</p><h2>Current quantities</h2></div></div>{balancesLoading ? <p className="muted">Loading balances…</p> : balancesError ? <p className="error-message">{balancesError}</p> : balances.length === 0 ? <p className="muted">No stock recorded for this item yet.</p> : <div className="stock-table-wrap"><table className="stock-table"><thead><tr><th>Location</th><th>Available</th><th>Reserved</th><th>On event</th><th>Damaged</th><th>Missing</th></tr></thead><tbody>{balances.map((balance) => <tr key={balance.locationId}><td>{locationNames.get(balance.locationId) ?? balance.locationId}</td><td>{balance.available}</td><td>{balance.reserved}</td><td>{balance.outOnEvent}</td><td>{balance.damaged}</td><td>{balance.missing}</td></tr>)}</tbody></table></div>}{canLoadBalances && <button className="text-button" disabled={loadingBalances} type="button" onClick={onLoadBalances}>{loadingBalances ? 'Loading…' : 'Load more locations'}</button>}</section>
    <section className="panel"><div className="panel-heading"><div><p className="eyebrow">IMMUTABLE HISTORY</p><h2>Stock history</h2><p className="muted">Quantity changes show + when stock is added and − when removed.</p></div></div>{historyLoading ? <p className="muted">Loading history…</p> : historyError ? <p className="error-message">{historyError}</p> : history.length === 0 ? <p className="muted">No stock movements recorded yet.</p> : <div className="stock-history-list">{history.map((entry) => { const delta = entry.quantityDelta; const change = delta > 0 ? `+${delta}` : delta < 0 ? `−${Math.abs(delta)}` : `${entry.reservedDelta ? `Reserved ${entry.reservedDelta > 0 ? '+' : ''}${entry.reservedDelta}` : entry.damagedDelta ? `Damaged ${entry.damagedDelta > 0 ? '+' : ''}${entry.damagedDelta}` : entry.missingDelta ? `Missing ${entry.missingDelta > 0 ? '+' : ''}${entry.missingDelta}` : 'No available quantity change'}`; return <article className="stock-history-row" key={entry.id}><div className="stock-history-main"><strong className={delta > 0 ? 'quantity-positive' : delta < 0 ? 'quantity-negative' : ''}>{change}</strong><div><h3>{entry.operation.replace('_', ' ')}</h3><p>{entry.reason}</p></div><time dateTime={entry.createdAt}>{dateTime(entry.createdAt)}</time></div><small>{locationNames.get(entry.locationId) ?? entry.locationId} · Updated by {entry.actorClerkUserId}</small></article>; })}</div>}{canLoadHistory && <button className="text-button" disabled={loadingHistory} type="button" onClick={onLoadHistory}>{loadingHistory ? 'Loading…' : 'Load more history'}</button>}</section>
  </div>;
}

function StockMetric({ label, value, detail }: { label: string; value: number; detail: string }) { return <article className="metric-card"><p className="metric-label">{label}</p><p className="metric-value">{value}</p><p className="metric-detail">{detail}</p></article>; }
