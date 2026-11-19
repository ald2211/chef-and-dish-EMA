import { useState } from 'react';
import { useAuth } from '@clerk/react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, eventsResponseSchema, itemPageSchema, locationPageSchema, tripResponseSchema } from '../../shared/api.js';

function requireToken(token: string | null): string {
  if (!token) throw new Error('Your session expired. Please sign in again.');
  return token;
}

function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

const tripRequestSchema = z.object({
  eventId: z.string().regex(/^[0-9a-fA-F]{24}$/),
  locationId: z.string().regex(/^[0-9a-fA-F]{24}$/),
  lines: z.array(z.object({
    itemId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    quantity: z.number().int().safe().positive()
  }).strict()).min(1).max(100).superRefine((lines, context) => {
    const seen = new Set<string>();
    lines.forEach((line, index) => {
      if (seen.has(line.itemId)) context.addIssue({ code: 'custom', path: [index, 'itemId'], message: 'Select each item only once per trip.' });
      seen.add(line.itemId);
    });
  })
}).strict();

interface TripLineForm {
  rowId: string;
  itemId: string;
  quantity: string;
}

function blankLine(): TripLineForm {
  return { rowId: crypto.randomUUID(), itemId: '', quantity: '1' };
}

export function DriverOperations() {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [eventId, setEventId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [operation, setOperation] = useState<'LOAD' | 'UNLOAD'>('LOAD');
  const [lines, setLines] = useState<TripLineForm[]>([blankLine()]);
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'success'; message: string } | null>(null);

  const eventsQuery = useQuery({
    queryKey: ['events'],
    queryFn: async () => apiRequest('/events', requireToken(await getToken()), eventsResponseSchema)
  });
  const itemsQuery = useInfiniteQuery({
    queryKey: ['inventory', 'items'],
    initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '100' });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/inventory/items?${params}`, requireToken(await getToken()), itemPageSchema);
    },
    getNextPageParam: (lastPage) => lastPage.pagination.nextCursor ?? undefined
  });
  const locationsQuery = useInfiniteQuery({
    queryKey: ['inventory', 'locations'],
    initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '100' });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/inventory/locations?${params}`, requireToken(await getToken()), locationPageSchema);
    },
    getNextPageParam: (lastPage) => lastPage.pagination.nextCursor ?? undefined
  });

  const tripMutation = useMutation({
    mutationFn: async (body: z.infer<typeof tripRequestSchema>) => apiRequest(
      `/inventory/${operation.toLowerCase()}-trips`,
      requireToken(await getToken()),
      tripResponseSchema,
      { method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }, body: JSON.stringify(body) }
    )
  });

  const items = itemsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const locations = locationsQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const events = eventsQuery.data?.data ?? [];

  function changeForm(action: () => void) {
    action();
    setIdempotencyKey(newIdempotencyKey());
    setFeedback(null);
  }

  function submitTrip(formEvent: React.FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const parsedLines = lines.map((line) => ({ itemId: line.itemId, quantity: Number(line.quantity) }));
    const parsed = tripRequestSchema.safeParse({ eventId, locationId, lines: parsedLines });
    if (!parsed.success) {
      setFeedback({ kind: 'error', message: parsed.error.issues[0]?.message ?? 'Check the trip details.' });
      return;
    }
    tripMutation.mutate(parsed.data, {
      onSuccess: async (result) => {
        setFeedback({ kind: 'success', message: `${result.data.operation} trip recorded with ${result.data.lines.length} item line${result.data.lines.length === 1 ? '' : 's'}.` });
        setLines([blankLine()]);
        setIdempotencyKey(newIdempotencyKey());
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['inventory', 'balances'] }),
          queryClient.invalidateQueries({ queryKey: ['inventory', 'movements'] }),
          queryClient.invalidateQueries({ queryKey: ['inventory', 'reservations', eventId] }),
          queryClient.invalidateQueries({ queryKey: ['reports', 'event-audit', eventId] })
        ]);
      },
      onError: (error) => setFeedback({ kind: 'error', message: error.message })
    });
  }

  function updateLine(rowId: string, field: 'itemId' | 'quantity', value: string) {
    changeForm(() => setLines((current) => current.map((line) => line.rowId === rowId ? { ...line, [field]: value } : line)));
  }

  return <div className="driver-layout">
    <section className="section-heading">
      <div><p className="eyebrow">DRIVER WORKSPACE</p><h1>Event stock trips</h1><p className="muted">Record equipment loaded for an event and returned to its original stock location.</p></div>
    </section>
    <section className="panel trip-panel">
      <div className="operation-toggle" role="group" aria-label="Trip operation">
        <button type="button" className={operation === 'LOAD' ? 'toggle-button selected' : 'toggle-button'} onClick={() => changeForm(() => setOperation('LOAD'))}>Load</button>
        <button type="button" className={operation === 'UNLOAD' ? 'toggle-button selected' : 'toggle-button'} onClick={() => changeForm(() => setOperation('UNLOAD'))}>Unload return</button>
      </div>
      <form className="trip-form" onSubmit={submitTrip}>
        <div className="form-grid two-column">
          <label>Assigned event<select value={eventId} onChange={(event) => changeForm(() => setEventId(event.target.value))} required>
            <option value="">Choose an event</option>{events.map((event) => <option key={event.id} value={event.id}>{event.name} · {new Date(event.startsAt).toLocaleDateString()}</option>)}
          </select></label>
          <label>{operation === 'LOAD' ? 'Load location' : 'Original load location'}<select value={locationId} onChange={(event) => changeForm(() => setLocationId(event.target.value))} required>
            <option value="">Choose a stock location</option>{locations.map((location) => <option key={location.id} value={location.id}>{location.name} ({location.code})</option>)}
          </select></label>
        </div>
        {operation === 'LOAD' && <p className="muted reservation-guidance">An admin must reserve these item quantities for this event before you can record the load.</p>}
        {eventsQuery.isError && <p className="error-message">{eventsQuery.error.message}</p>}
        {locationsQuery.isError && <p className="error-message">{locationsQuery.error.message}</p>}

        <div className="trip-lines-heading"><div><p className="eyebrow">ITEMS</p><h2>Trip lines</h2></div><button className="button button-secondary button-small" type="button" onClick={() => changeForm(() => setLines((current) => [...current, blankLine()]))} disabled={lines.length >= 100}>Add item line</button></div>
        {lines.map((line, index) => <div className="trip-line" key={line.rowId}>
          <label>Item {index + 1}<select value={line.itemId} onChange={(event) => updateLine(line.rowId, 'itemId', event.target.value)} required>
            <option value="">Choose an item</option>{items.map((item) => <option key={item.id} value={item.id}>{item.sku} · {item.name} ({item.unit})</option>)}
          </select></label>
          <label>Quantity<input type="number" min="1" step="1" value={line.quantity} onChange={(event) => updateLine(line.rowId, 'quantity', event.target.value)} required /></label>
          {lines.length > 1 && <button className="remove-line" type="button" aria-label={`Remove item line ${index + 1}`} onClick={() => changeForm(() => setLines((current) => current.filter((entry) => entry.rowId !== line.rowId)))}>Remove</button>}
        </div>)}
        <div className="list-more-row">
          {itemsQuery.hasNextPage && <button className="text-button" type="button" disabled={itemsQuery.isFetchingNextPage} onClick={() => void itemsQuery.fetchNextPage()}>Load more items</button>}
          {locationsQuery.hasNextPage && <button className="text-button" type="button" disabled={locationsQuery.isFetchingNextPage} onClick={() => void locationsQuery.fetchNextPage()}>Load more locations</button>}
        </div>
        {itemsQuery.isError && <p className="error-message">{itemsQuery.error.message}</p>}
        {feedback && <p className={feedback.kind === 'success' ? 'success-message' : 'error-message'} role="status">{feedback.message}</p>}
        <button className="button trip-submit" type="submit" disabled={tripMutation.isPending || events.length === 0 || locations.length === 0 || items.length === 0}>
          {tripMutation.isPending ? 'Recording…' : `Record ${operation.toLowerCase()} trip`}
        </button>
      </form>
    </section>
  </div>;
}
