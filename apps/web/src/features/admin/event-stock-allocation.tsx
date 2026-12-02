import { useState, type FormEvent } from 'react';
import { useAuth } from '@clerk/react';
import { toast } from 'sonner';
import { LoadingState } from '../../shared/components/data-state.js';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, itemPageSchema } from '../../shared/api.js';
import { useEventAllocations } from '../inventory/event-allocations.js';

const responseSchema = z.object({ data: z.object({ id: z.string() }) });
const stockPageSchema = itemPageSchema.extend({
  data: z.array(itemPageSchema.shape.data.element.extend({ available: z.number().int().nonnegative() }))
});
const eventDateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });

export function AdminEventStockAllocation({ eventId, eventName, eventStartsAt, readOnly }: { eventId: string; eventName: string; eventStartsAt: string; readOnly: boolean }) {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const allocations = useEventAllocations(eventId, readOnly ? false : 15_000);
  const [itemId, setItemId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [action, setAction] = useState<'RESERVE' | 'RELEASE'>('RESERVE');
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());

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
  const rows = allocations.data?.pages.flatMap((page) => page.data) ?? [];
  const stock = catalog.data?.pages.flatMap((page) => page.data) ?? [];
  const selectable = action === 'RESERVE'
    ? stock.filter((item) => item.available > 0).map((item) => ({ id: item.id, name: item.name, limit: item.available }))
    : rows.filter((row) => row.quantity > 0).map((row) => ({ id: row.itemId, name: row.item?.name ?? row.itemId, limit: row.quantity }));
  const selected = selectable.find((item) => item.id === itemId);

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
    const amount = Number(quantity);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > selected.limit) return;
    save.mutate({ amount, requestedItem: itemId, requestedAction: action, key: requestKey });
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
      {shareUrl && <a className="button button-secondary event-allocation-share" href={shareUrl} target="_blank" rel="noopener noreferrer">Share on WhatsApp</a>}
    </div>
    {!readOnly && <form className="stock-update-form" onSubmit={submit}>
      <label>Action<select disabled={save.isPending} value={action} onChange={(event) => changeForm(() => {
        setAction(event.target.value === 'RELEASE' ? 'RELEASE' : 'RESERVE');
        setItemId('');
        setQuantity('');
      })}><option value="RESERVE">Allocate stock</option><option value="RELEASE">Release unused stock</option></select></label>
      <label>Item<select required disabled={save.isPending} value={itemId} onChange={(event) => changeForm(() => setItemId(event.target.value))}>
        <option value="">Choose an item</option>
        {selectable.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.limit} {action === 'RESERVE' ? 'available' : 'remaining'})</option>)}
      </select></label>
      <label>Quantity<input required disabled={save.isPending} type="number" inputMode="numeric" step="1" min="1" max={selected?.limit} value={quantity} onChange={(event) => changeForm(() => setQuantity(event.target.value))} /></label>
      <button className="button" disabled={save.isPending || !selected}>{save.isPending ? 'Saving…' : action === 'RESERVE' ? 'Allocate stock' : 'Release stock'}</button>
      {action === 'RESERVE' && catalog.hasNextPage && <button className="text-button" type="button" disabled={catalog.isFetchingNextPage} onClick={() => void catalog.fetchNextPage()}>Load more inventory items</button>}
      {action === 'RESERVE' && catalog.isPending && <p className="muted" role="status">Loading available stock…</p>}
      {action === 'RESERVE' && catalog.isError && <p className="error-message" role="alert">Could not load available stock. <button className="text-button" type="button" onClick={() => void catalog.refetch()}>Retry stock lookup</button></p>}
      {action === 'RESERVE' && catalog.isSuccess && !selectable.length && <p className="muted">No available items on this page. Add stock in Stock management or load more inventory items if available.</p>}
    </form>}
    {save.isError && <p className="error-message" role="alert">{save.error.message} {save.variables && !readOnly && <button className="text-button" type="button" onClick={() => { if (save.variables) save.mutate(save.variables); }}>Retry save</button>}</p>}
    {allocations.isPending ? <LoadingState label="Loading the allocation checklist" />
      : allocations.isError ? <p className="error-message" role="alert">Could not load the checklist. <button className="text-button" type="button" onClick={() => void allocations.refetch()}>Retry checklist</button></p>
      : rows.length === 0 ? <p className="muted">No stock has been allocated to this event.{!readOnly && ' Choose an item and quantity above to get started.'}</p>
      : <ul className="event-allocation-list" aria-label="Allocated items">{rows.map((row) => <li key={row.itemId}>
        <strong>{row.item?.name ?? row.itemId}</strong>
        <span>{row.loadedQuantity} loaded · {row.quantity} remaining</span>
      </li>)}</ul>}
    {allocations.hasNextPage && <div>
      <button className="text-button" type="button" disabled={allocations.isFetching} onClick={() => void allocations.fetchNextPage()}>Show more allocations</button>
      {!allocations.isError && <p className="muted">Show all allocations to share the full list on WhatsApp.</p>}
    </div>}
  </section>;
}
