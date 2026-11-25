import { useState, type FormEvent } from 'react';
import { useAuth } from '@clerk/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, itemPageSchema, locationPageSchema, tripListSchema } from '../../shared/api.js';

function requireToken(token: string | null): string {
  if (!token) throw new Error('Your session expired. Please sign in again.');
  return token;
}

function newKey(): string { return crypto.randomUUID(); }

const reconciliationSchema = z.object({
  lines: z.array(z.object({
    itemId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    locationId: z.string().regex(/^[0-9a-fA-F]{24}$/),
    damagedQuantity: z.number().int().safe().nonnegative(),
    missingQuantity: z.number().int().safe().nonnegative()
  }).strict()).max(100)
}).strict();

interface AllocationInput { damaged: string; missing: string }

export function AdminEventReconciliation({ eventId, finalized }: { eventId: string; finalized: boolean }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [allocations, setAllocations] = useState<Record<string, AllocationInput>>({});
  const [reconciliationKey, setReconciliationKey] = useState(newKey);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const itemsQuery = useQuery({
    queryKey: ['inventory', 'items', 'event-reconciliation'],
    queryFn: async () => apiRequest('/inventory/items?limit=100', requireToken(await getToken()), itemPageSchema)
  });
  const locationsQuery = useQuery({
    queryKey: ['inventory', 'locations', 'event-reconciliation'],
    queryFn: async () => apiRequest('/inventory/locations?limit=100', requireToken(await getToken()), locationPageSchema)
  });
  const outstandingQuery = useQuery({
    queryKey: ['inventory', 'outstanding', eventId],
    queryFn: async () => apiRequest(`/inventory/events/${eventId}/outstanding`, requireToken(await getToken()), z.object({
      data: z.array(z.object({ itemId: z.string(), locationId: z.string(), quantity: z.number().int().positive() }))
    }))
  });
  const tripsQuery = useQuery({
    queryKey: ['inventory', 'trips', eventId],
    queryFn: async () => apiRequest(`/inventory/events/${eventId}/trips?limit=100`, requireToken(await getToken()), tripListSchema)
  });
  const reconcile = useMutation({
    mutationFn: async (body: z.infer<typeof reconciliationSchema>) => apiRequest(
      `/inventory/events/${eventId}/reconciliation`, requireToken(await getToken()), z.object({ data: z.object({ id: z.string() }) }),
      { method: 'POST', headers: { 'Idempotency-Key': reconciliationKey }, body: JSON.stringify(body) }
    ),
    onSuccess: async () => {
      setFeedback({ error: false, text: 'Event stock reconciliation finalized.' });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['reports', 'event-audit', eventId] }),
        queryClient.invalidateQueries({ queryKey: ['inventory', 'outstanding', eventId] }),
        queryClient.invalidateQueries({ queryKey: ['inventory', 'balances'] }),
        queryClient.invalidateQueries({ queryKey: ['inventory', 'movements'] })
      ]);
    }
  });
  const outstanding = outstandingQuery.data?.data ?? [];
  const items = new Map((itemsQuery.data?.data ?? []).map((item) => [item.id, `${item.sku} · ${item.name}`]));
  const locations = new Map((locationsQuery.data?.data ?? []).map((location) => [location.id, `${location.name} (${location.code})`]));
  const reportedMissing = new Map<string, number>();
  const reportedDamaged = new Map<string, number>();
  const trips = tripsQuery.data?.data ?? [];
  const correctedTripIds = new Set(trips.flatMap((trip) => trip.correctsTripId ? [trip.correctsTripId] : []));
  for (const trip of trips.filter((entry) => !correctedTripIds.has(entry.id))) {
    if (trip.operation !== 'UNLOAD') continue;
    for (const line of trip.lines) {
      const key = `${line.itemId}:${trip.locationId}`;
      reportedMissing.set(key, (reportedMissing.get(key) ?? 0) + line.missingQuantity);
      if (trip.damageApprovalStatus === 'PENDING') reportedDamaged.set(key, (reportedDamaged.get(key) ?? 0) + line.damagedQuantity);
    }
  }
  function defaultAllocation(line: (typeof outstanding)[number]): AllocationInput {
    const key = `${line.itemId}:${line.locationId}`;
    const damaged = Math.min(reportedDamaged.get(key) ?? 0, line.quantity);
    const missing = Math.min(reportedMissing.get(key) ?? 0, line.quantity - damaged);
    return { damaged: String(damaged), missing: String(missing) };
  }

  const invalidAllocation = outstanding.some((line) => {
    const key = `${line.itemId}:${line.locationId}`;
    const value = allocations[key] ?? defaultAllocation(line);
    const damaged = Number(value.damaged);
    const missing = Number(value.missing);
    return !Number.isInteger(damaged) || !Number.isInteger(missing) || damaged < 0 || missing < 0 || damaged + missing !== line.quantity;
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const lines = outstanding.map((line) => {
      const key = `${line.itemId}:${line.locationId}`;
      const value = allocations[key] ?? defaultAllocation(line);
      return { itemId: line.itemId, locationId: line.locationId, damagedQuantity: Number(value.damaged), missingQuantity: Number(value.missing) };
    });
    const parsed = reconciliationSchema.safeParse({ lines });
    if (!parsed.success || lines.some((line, index) => line.damagedQuantity + line.missingQuantity !== outstanding[index]?.quantity)) {
      setFeedback({ error: true, text: 'Enter whole damaged and missing quantities that account for every outstanding unit.' });
      return;
    }
    setFeedback(null);
    reconcile.mutate(parsed.data);
  }

  return <section className="panel">
    <div className="panel-heading"><div><p className="eyebrow">EVENT CLOSEOUT</p><h2>Approve reports and reconcile stock</h2><p className="muted">Driver-reported damage and missing counts are suggestions. Confirm or edit them below; finalizing applies approved counts to stock.</p></div></div>
    {finalized && <p className="success-message">Reconciliation has already been finalized for this event.</p>}
    {!finalized && outstandingQuery.isPending && <p className="muted">Loading outstanding stock…</p>}
    {outstandingQuery.isError && <p className="error-message">{outstandingQuery.error.message}</p>}
    {tripsQuery.isError && <p className="error-message">Driver reports could not be loaded: {tripsQuery.error.message}</p>}
    {(itemsQuery.isError || locationsQuery.isError) && <p className="error-message">{itemsQuery.error?.message ?? locationsQuery.error?.message}</p>}
    {!finalized && tripsQuery.data && [...reportedDamaged].some(([, quantity]) => quantity > 0) && <div className="reported-damage-summary"><strong>Driver-reported damaged items · awaiting admin review</strong><p className="muted">These are driver reports only. They do not change damaged stock until you review and finalize the allocations below.</p><ul>{[...reportedDamaged].filter(([, quantity]) => quantity > 0).map(([key, quantity]) => { const [itemId, locationId] = key.split(':'); return <li key={key}><span>{items.get(itemId ?? '') ?? itemId} · {locations.get(locationId ?? '') ?? locationId}</span><strong>{quantity} reported</strong></li>; })}</ul></div>}
    {!finalized && outstandingQuery.data && outstanding.length === 0 && <form onSubmit={submit} className="empty-reconciliation"><p className="muted">No items are currently outstanding. You can still finalize this event.</p><button className="button" type="submit" disabled={reconcile.isPending || tripsQuery.isError}>{reconcile.isPending ? 'Finalizing…' : 'Finalize event stock'}</button></form>}
    {!finalized && outstanding.length > 0 && <form className="reconciliation-form" onSubmit={submit}>
      <div className="reconciliation-table-head"><span>Item / location</span><span>Outstanding</span><span>Approve as damaged</span><span>Confirm missing</span></div>
      {outstanding.map((line) => {
        const key = `${line.itemId}:${line.locationId}`;
        const missingReport = reportedMissing.get(key) ?? 0;
        const allocation = allocations[key] ?? defaultAllocation(line);
        const remaining = line.quantity - Number(allocation.damaged || 0) - Number(allocation.missing || 0);
        return <div className="reconciliation-row" key={key}>
          <small className={remaining === 0 ? 'success-message reconciliation-allocation-status' : 'error-message reconciliation-allocation-status'} aria-live="polite">{remaining === 0 ? 'All outstanding units accounted for' : `${remaining} outstanding unit${remaining === 1 ? '' : 's'} still need a damaged or missing count`}</small>
          <div><strong>{items.get(line.itemId) ?? line.itemId}</strong><small>{locations.get(line.locationId) ?? line.locationId}</small>{(reportedDamaged.get(key) ?? 0) > 0 && <small className="reported-missing-note">Driver reported {reportedDamaged.get(key)} damaged � awaiting approval</small>}{missingReport > 0 && <small className="reported-missing-note">Driver reported {missingReport} missing · review and confirm</small>}</div>
          <span>{line.quantity}</span>
          <label className="sr-only" htmlFor={`damaged-${key}`}>Damaged quantity to finalize</label><input id={`damaged-${key}`} type="number" min="0" max={line.quantity} step="1" value={allocation.damaged} disabled={reconcile.isPending} onChange={(event) => { setAllocations((current) => ({ ...current, [key]: { ...allocation, damaged: event.target.value } })); setReconciliationKey(newKey()); setFeedback(null); }} required />
          <label className="sr-only" htmlFor={`missing-${key}`}>Missing quantity to finalize</label><input id={`missing-${key}`} type="number" min="0" max={line.quantity} step="1" value={allocation.missing} disabled={reconcile.isPending} onChange={(event) => { setAllocations((current) => ({ ...current, [key]: { ...allocation, missing: event.target.value } })); setReconciliationKey(newKey()); setFeedback(null); }} required />
        </div>;
      })}
      {feedback && <p className={feedback.error ? 'error-message' : 'success-message'} role="status">{feedback.text}</p>}
      {reconcile.isError && <p className="error-message" role="alert">{reconcile.error.message}</p>}
      <button className="button" type="submit" disabled={reconcile.isPending || tripsQuery.isPending || tripsQuery.isError || invalidAllocation}>{reconcile.isPending ? 'Finalizing…' : tripsQuery.isPending ? 'Loading driver reports…' : tripsQuery.isError ? 'Driver reports unavailable' : 'Approve and finalize stock'}</button>
    </form>}
  </section>;
}
