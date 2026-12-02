import { useId, useState, type FormEvent } from 'react';
import { useAuth } from '@clerk/react';
import { ChevronDown, Clock3, MessageCircle, Package, PackageMinus, PackagePlus } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState, LoadingState } from '../../shared/components/data-state.js';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, eventAuditResponseSchema, itemPageSchema } from '../../shared/api.js';
import { Tooltip } from '../../shared/components/tooltip.js';
import { Spinner } from '../../shared/components/ui.js';
import { useEventAllocations } from '../inventory/event-allocations.js';
import { formatStockQuantity } from '../inventory/stock-quantity.js';

const responseSchema = z.object({ data: z.object({ id: z.string() }) });
const stockPageSchema = itemPageSchema.extend({
  data: z.array(itemPageSchema.shape.data.element.extend({ available: z.number().int().nonnegative() }))
});
const eventDateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const allocationTimeFormat = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const quantitySchema = z.string().trim().min(1, 'Enter a quantity.')
  .regex(/^\d+$/, 'Enter a whole number greater than zero.')
  .transform(Number)
  .pipe(z.int('Enter a whole number greater than zero.').min(1, 'Enter a whole number greater than zero.'));

export function AdminEventStockAllocation({ eventId, eventName, eventStartsAt, readOnly }: { eventId: string; eventName: string; eventStartsAt: string; readOnly: boolean }) {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const allocations = useEventAllocations(eventId, readOnly ? false : 15_000);
  const [editorOpen, setEditorOpen] = useState(false);
  const [itemId, setItemId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [quantityTouched, setQuantityTouched] = useState(false);
  const [action, setAction] = useState<'RESERVE' | 'RELEASE'>('RESERVE');
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const quantityMessageId = useId();
  const editorId = useId();

  async function requireToken() {
    const token = await getToken();
    if (!token) throw new Error('Your session expired. Please sign in again.');
    return token;
  }

  const catalog = useInfiniteQuery({
    queryKey: ['inventory', 'stock-summary', 'event-allocation'],
    enabled: !readOnly,
    initialPageParam: '',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '100' });
      if (pageParam) params.set('after', pageParam);
      return apiRequest(`/inventory/items/stock-summary?${params}`, await requireToken(), stockPageSchema);
    },
    getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const history = useInfiniteQuery({
    queryKey: ['reports', 'event-audit', eventId, 'allocations'],
    initialPageParam: '',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '50', movementView: 'activity' });
      if (pageParam) params.set('movementAfter', pageParam);
      return apiRequest(`/reports/events/${eventId}/audit?${params}`, await requireToken(), eventAuditResponseSchema);
    },
    getNextPageParam: (page) => page.data.stock.movements.pagination.nextCursor ?? undefined
  });
  const rows = allocations.data?.pages.flatMap((page) => page.data) ?? [];
  const movements = history.data?.pages.flatMap(({ data }) => data.stock.movements.data)
    .filter((movement) => movement.operation === 'RESERVE' || movement.operation === 'RELEASE') ?? [];
  const historyItems = new Map(history.data?.pages.flatMap(({ data }) => data.stock.items.map((item) => [item.id, item] as const)));
  for (const row of rows) if (row.item) historyItems.set(row.itemId, row.item);
  const stock = catalog.data?.pages.flatMap((page) => page.data) ?? [];
  const selectable = action === 'RESERVE'
    ? stock.filter((item) => item.available > 0).map((item) => ({ id: item.id, name: item.name, limit: item.available }))
    : rows.filter((row) => row.quantity > 0).map((row) => ({ id: row.itemId, name: row.item?.name ?? row.itemId, limit: row.quantity }));
  const selected = selectable.find((item) => item.id === itemId);
  const selectedQuantitySchema = selected ? quantitySchema.refine((amount) => amount <= selected.limit,
    action === 'RESERVE' ? `Only ${selected.limit} available to allocate.` : `Only ${selected.limit} reserved units can be released.`) : quantitySchema;
  const parsedQuantity = selectedQuantitySchema.safeParse(quantity);
  const quantityError = quantityTouched && !parsedQuantity.success ? parsedQuantity.error.issues[0]?.message : undefined;
  const quantityHint = !selected ? 'Choose an item to see its quantity limit.'
    : action === 'RESERVE' ? `Up to ${selected.limit} available to allocate.` : `Up to ${selected.limit} reserved units can be released.`;

  const save = useMutation({
    mutationFn: async ({ amount, requestedItem, requestedAction, key }: { amount: number; requestedItem: string; requestedAction: 'RESERVE' | 'RELEASE'; key: string }) => apiRequest(`/inventory/events/${eventId}/reservations`, await requireToken(), responseSchema, {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify({ action: requestedAction, itemId: requestedItem, quantity: amount, reason: requestedAction === 'RESERVE' ? 'Event stock allocation' : 'Release unused event allocation' })
    }),
    onSuccess: async (_result, { requestedAction }) => {
      toast.success(requestedAction === 'RESERVE' ? 'Stock allocated to the event.' : 'Unused stock released.');
      setItemId('');
      setQuantity('');
      setQuantityTouched(false);
      setRequestKey(crypto.randomUUID());
      await Promise.all([
        client.invalidateQueries({ queryKey: ['inventory', 'event-allocations', eventId] }),
        client.invalidateQueries({ queryKey: ['inventory', 'stock-summary'] }),
        client.invalidateQueries({ queryKey: ['inventory', 'balances'] }),
        client.invalidateQueries({ queryKey: ['inventory', 'movements'] }),
        client.invalidateQueries({ queryKey: ['reports', 'overview'] }),
        client.invalidateQueries({ queryKey: ['reports', 'event-audit', eventId] })
      ]);
    },
    onError: () => {
      void allocations.refetch();
      if (action === 'RESERVE') void catalog.refetch();
    }
  });

  function changeForm(change: () => void) {
    change();
    save.reset();
    setRequestKey(crypto.randomUUID());
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly || save.isPending || !selected) return;
    setQuantityTouched(true);
    if (!parsedQuantity.success) {
      const input = event.currentTarget.elements.namedItem('quantity');
      if (input instanceof HTMLInputElement) input.focus();
      return;
    }
    save.mutate({ amount: parsedQuantity.data, requestedItem: itemId, requestedAction: action, key: requestKey });
  }

  const canShare = rows.length > 0 && allocations.isSuccess && !allocations.hasNextPage && !save.isPending;
  const shareUrl = canShare ? `https://wa.me/?${new URLSearchParams({
    text: [
      `*${eventName}*`,
      eventDateFormat.format(new Date(eventStartsAt)),
      '',
      ...rows.map((row) => `${row.item?.name ?? 'Inventory item'}: ${row.loadedQuantity + row.quantity}`)
    ].join('\n')
  })}` : null;

  return <section className="panel">
    <div className="panel-heading event-allocation-heading">
      <div><h2>Stock allocation</h2><p className="muted">Assigned drivers share this checklist. Saved loads update the remaining quantities for everyone.</p></div>
      {shareUrl && <Tooltip label="Share on WhatsApp"><a className="button button-secondary button-icon event-allocation-share" aria-label="Share on WhatsApp" href={shareUrl} target="_blank" rel="noopener noreferrer"><MessageCircle size={19} aria-hidden="true" /></a></Tooltip>}
    </div>
    {!readOnly && <div className="event-allocation-editor" data-state={editorOpen ? 'open' : 'closed'}>
      <button type="button" className="allocation-editor-trigger" aria-expanded={editorOpen} aria-controls={editorId} onClick={() => setEditorOpen((open) => !open)}>
        <PackagePlus size={17} aria-hidden="true" />Manage allocation<ChevronDown className="allocation-editor-chevron" size={16} aria-hidden="true" />
      </button>
      <div id={editorId} className="allocation-editor-content" inert={!editorOpen}>
        <div className="allocation-editor-body">
          <form className="event-allocation-form" noValidate onSubmit={submit}>
            <label>Action<span className="allocation-select-field"><select className="allocation-select" disabled={save.isPending} value={action} onChange={(event) => changeForm(() => {
              setAction(event.target.value === 'RELEASE' ? 'RELEASE' : 'RESERVE');
              setItemId('');
            })}><option value="RESERVE">Allocate stock</option><option value="RELEASE">Release unused stock</option></select><ChevronDown size={15} aria-hidden="true" /></span></label>
            <label>Item<span className="allocation-select-field"><select className="allocation-select" required disabled={save.isPending} value={itemId} onChange={(event) => changeForm(() => setItemId(event.target.value))}>
              <option value="">Choose an item</option>
              {selectable.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.limit} {action === 'RESERVE' ? 'available' : 'remaining'})</option>)}
            </select><ChevronDown size={15} aria-hidden="true" /></span></label>
            <label>Quantity<input name="quantity" required disabled={save.isPending} type="number" inputMode="numeric" step="1" min="1" max={selected?.limit}
              aria-invalid={quantityError ? true : undefined} aria-describedby={quantityMessageId}
              value={quantity} onBlur={() => { if (quantity) setQuantityTouched(true); }}
              onChange={(event) => changeForm(() => setQuantity(event.target.value))} /></label>
            <button className="button" disabled={save.isPending || !selected} aria-busy={save.isPending}>
              {save.isPending ? <Spinner /> : action === 'RESERVE' ? <PackagePlus aria-hidden="true" size={16} /> : <PackageMinus aria-hidden="true" size={16} />}
              {save.isPending ? 'Saving…' : action === 'RESERVE' ? 'Allocate stock' : 'Release stock'}
            </button>
            <p id={quantityMessageId} className={quantityError ? 'error-message' : 'muted'} aria-live="polite">
              {quantityError ?? quantityHint}
            </p>
            {action === 'RESERVE' && catalog.hasNextPage && <button className="text-button" type="button" disabled={catalog.isFetchingNextPage} onClick={() => void catalog.fetchNextPage()}>Load more inventory items</button>}
            {action === 'RESERVE' && catalog.isPending && <p className="muted" role="status">Loading available stock…</p>}
            {action === 'RESERVE' && catalog.isError && <p className="error-message" role="alert">Could not load available stock. <button className="text-button" type="button" onClick={() => void catalog.refetch()}>Retry stock lookup</button></p>}
            {action === 'RESERVE' && catalog.isSuccess && !selectable.length && <p className="muted">No available items on this page. Add stock in Stock management or load more inventory items if available.</p>}
            {save.isError && <p className="error-message" role="alert">{save.error.message} {save.variables && <button className="text-button" type="button" onClick={() => { if (save.variables) save.mutate(save.variables); }}>Retry save</button>}</p>}
          </form>
        </div>
      </div>
    </div>}
    {allocations.isPending ? <LoadingState label="Loading the allocation checklist" />
      : allocations.isError ? <p className="error-message" role="alert">Could not load the checklist. <button className="text-button" type="button" onClick={() => void allocations.refetch()}>Retry checklist</button></p>
      : rows.length === 0 ? <EmptyState centered title="No stock has been allocated to this event."
        {...(!readOnly && { message: 'Open Manage allocation to choose an item and quantity.' })} />
      : <div className="event-allocation-section"><h3>Allocated items</h3>
        <ul className="event-allocation-list" aria-label="Allocated items">{rows.map((row) => <li key={row.itemId}>
          <div className="allocation-item-name"><Package size={16} aria-hidden="true" /><strong>{row.item?.name ?? row.itemId}</strong></div>
          <span>{row.loadedQuantity} loaded · {row.quantity} {readOnly ? 'unused' : 'remaining to load'}</span>
        </li>)}</ul>
      </div>}
    {allocations.hasNextPage && <div>
      <button className="text-button" type="button" disabled={allocations.isFetching} onClick={() => void allocations.fetchNextPage()}>Show more allocations</button>
      {!allocations.isError && <p className="muted">Show all allocations to share the full list on WhatsApp.</p>}
    </div>}
    <section className="event-allocation-section">
      <h3><Clock3 size={16} aria-hidden="true" />Allocation history</h3>
      {history.isPending ? <LoadingState label="Loading allocation history" count={2} />
        : history.isError && !history.data ? <p className="error-message" role="alert">Could not load allocation history. <button className="text-button" type="button" onClick={() => void history.refetch()}>Retry history</button></p>
        : movements.length ? <ul className="event-allocation-history">{movements.map((movement) => {
          const item = historyItems.get(movement.itemId);
          return <li key={movement.id}>
            <strong className="activity-quantity">{formatStockQuantity(Math.abs(movement.quantityDelta), item?.unit)}</strong>
            {' of '}<strong>{item?.name ?? 'Inventory item'}</strong>
            {movement.operation === 'RESERVE' ? ' allocated' : ' released'}
            {movement.actorDisplayName && <>{' by '}<strong>{movement.actorDisplayName}</strong></>}
            {' '}<time dateTime={movement.createdAt}>({allocationTimeFormat.format(new Date(movement.createdAt))})</time>
          </li>;
        })}</ul> : <p className="muted">No allocation changes on the loaded pages.</p>}
      {history.hasNextPage && <button className="text-button" type="button" disabled={history.isFetching} onClick={() => void history.fetchNextPage()}>{history.isFetchingNextPage ? 'Loading…' : 'Show older history'}</button>}
    </section>
  </section>;
}
