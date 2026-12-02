import { useState, type FormEvent } from 'react';
import { useAuth } from '@clerk/react';
import { toast } from 'sonner';
import { EmptyState, LoadingState } from '../../shared/components/data-state.js';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, eventStockLinesSchema, itemPageSchema } from '../../shared/api.js';

function requireToken(token: string | null): string {
  if (!token) throw new Error('Your session expired. Please sign in again.');
  return token;
}

function newKey(): string { return crypto.randomUUID(); }

const reconciliationSchema = z.object({
  lines: z.array(z.object({
    itemId: z.string().regex(/^[0-9a-fA-F]{24}$/),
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
  const [feedback, setFeedback] = useState<string | null>(null);
  const itemsQuery = useQuery({
    queryKey: ['inventory', 'items', 'event-reconciliation'],
    queryFn: async () => apiRequest('/inventory/items?limit=100', requireToken(await getToken()), itemPageSchema)
  });
  const outstandingQuery = useQuery({
    queryKey: ['inventory', 'outstanding', eventId],
    enabled: !finalized,
    refetchOnMount: 'always',
    queryFn: async () => apiRequest(`/inventory/events/${eventId}/outstanding`, requireToken(await getToken()), eventStockLinesSchema)
  });
  const reconcile = useMutation({
    mutationFn: async (body: z.infer<typeof reconciliationSchema>) => apiRequest(
      `/inventory/events/${eventId}/reconciliation`, requireToken(await getToken()), z.object({ data: z.object({ id: z.string() }) }),
      { method: 'POST', headers: { 'Idempotency-Key': reconciliationKey }, body: JSON.stringify(body) }
    ),
    onSuccess: async () => {
      toast.success('Event stock reconciliation finalized.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['reports', 'event-audit', eventId] }),
        queryClient.invalidateQueries({ queryKey: ['reports', 'event-missing-stock', eventId] }),
        queryClient.invalidateQueries({ queryKey: ['inventory', 'outstanding', eventId] }),
        queryClient.invalidateQueries({ queryKey: ['inventory', 'balances'] }),
        queryClient.invalidateQueries({ queryKey: ['inventory', 'movements'] })
      ]);
    }
  });
  const stockChecked = outstandingQuery.isSuccess && outstandingQuery.isFetchedAfterMount;
  const outstanding = stockChecked ? outstandingQuery.data.data.filter((line) => line.quantity > 0) : [];
  const hasRecordedUnload = stockChecked && outstandingQuery.data.hasRecordedUnload;
  const stillToReturn = outstanding.some((line) => line.remainingToReturnQuantity > 0);
  const canReview = hasRecordedUnload && !stillToReturn;
  const canSubmit = !finalized && canReview && !outstandingQuery.isFetching && !reconcile.isPending;
  const showLegacyDamage = outstanding.some((line) => line.reportedDamagedQuantity > 0);
  const items = new Map((itemsQuery.data?.data ?? []).map((item) => [item.id, `${item.sku} · ${item.name}`]));
  function allocationFor(line: (typeof outstanding)[number]): AllocationInput {
    const draft = allocations[`${line.itemId}:${line.locationId}`];
    if (draft) return line.reportedDamagedQuantity > 0 ? draft : { ...draft, damaged: '0' };
    const damaged = Math.min(line.reportedDamagedQuantity, line.quantity);
    const missing = Math.min(line.reportedMissingQuantity, line.quantity - damaged);
    return { damaged: String(damaged), missing: String(missing) };
  }

  const invalidAllocation = outstanding.some((line) => {
    const value = allocationFor(line);
    const damaged = Number(value.damaged);
    const missing = Number(value.missing);
    return !Number.isInteger(damaged) || !Number.isInteger(missing) || damaged < 0 || missing < 0 || damaged + missing !== line.quantity;
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    const lines = outstanding.map((line) => {
      const value = allocationFor(line);
      return { itemId: line.itemId, damagedQuantity: Number(value.damaged), missingQuantity: Number(value.missing) };
    });
    const parsed = reconciliationSchema.safeParse({ lines });
    if (!parsed.success || lines.some((line, index) => line.damagedQuantity + line.missingQuantity !== outstanding[index]?.quantity)) {
      setFeedback('Review each count and account for every unit still to reconcile.');
      return;
    }
    setFeedback(null);
    reconcile.mutate(parsed.data);
  }

  return <section className="panel">
    <div className="panel-heading"><div><p className="eyebrow">EVENT CLOSEOUT</p><h2>Approve reports and reconcile stock</h2><p className="muted">Review the reported counts and confirm the final shortages. Returned stock becomes available when the event closes.</p></div></div>
    {finalized && <p className="success-message">Reconciliation has already been finalized for this event.</p>}
    {!finalized && !stockChecked && !outstandingQuery.isError && <LoadingState label="Checking outstanding stock" layout="table" />}
    {!finalized && outstandingQuery.isError && <div role="alert">
      <p className="error-message">{outstandingQuery.error.message}</p>
      <button className="button button-secondary button-small" type="button" disabled={outstandingQuery.isFetching} onClick={() => void outstandingQuery.refetch()}>Check stock again</button>
    </div>}
    {itemsQuery.isError && <p className="error-message">{itemsQuery.error.message}</p>}
    {!finalized && stockChecked && !canReview && <div role="status"><EmptyState centered title="Waiting for driver returns"
      message={stillToReturn
        ? 'Record the remaining returns or report shortages in an unload trip before finalizing.'
        : 'Record an unload trip before finalizing reconciliation. Allocated stock is reserved for a load.'} />
    </div>}
    {!finalized && canReview && outstanding.length === 0 && <form onSubmit={submit} className="empty-reconciliation">
      <EmptyState centered title="No stock remains to reconcile." message="Finalize reconciliation to enable event close."
        action={<button className="button" type="submit" disabled={!canSubmit}>{reconcile.isPending ? 'Finalizing…' : 'Finalize event stock'}</button>} />
    </form>}
    {!finalized && outstanding.length > 0 && <form className={`reconciliation-form${showLegacyDamage ? '' : ' reconciliation-missing-only'}`} onSubmit={submit}>
      <div className="reconciliation-table-head"><span>Item</span><span>To reconcile</span>{showLegacyDamage && <span>Previously reported damage</span>}<span>Confirm missing</span></div>
      {outstanding.map((line) => {
        const key = `${line.itemId}:${line.locationId}`;
        const missingReport = line.reportedMissingQuantity;
        const allocation = allocationFor(line);
        const remaining = line.quantity - Number(allocation.damaged || 0) - Number(allocation.missing || 0);
        return <div className="reconciliation-row" key={key}>
          {canReview && <small className={remaining === 0 ? 'success-message reconciliation-allocation-status' : 'error-message reconciliation-allocation-status'} aria-live="polite">{remaining === 0 ? 'Ready to reconcile' : `${remaining} unit${remaining === 1 ? '' : 's'} still to account for`}</small>}
          <div>
            <strong>{items.get(line.itemId) ?? line.itemId}</strong>
            {line.remainingToReturnQuantity > 0 && <small>{line.remainingToReturnQuantity} still to return</small>}
            {missingReport > 0 && <small className="reported-missing-note">{missingReport} reported missing · review and confirm</small>}
          </div>
          <span>{line.quantity}</span>
          {showLegacyDamage && (line.reportedDamagedQuantity > 0 ? <><label className="sr-only" htmlFor={`damaged-${key}`}>Previously reported damaged quantity</label><input id={`damaged-${key}`} type="number" min="0" max={line.quantity} step="1" value={allocation.damaged} disabled={!canReview || reconcile.isPending} onChange={(event) => { setAllocations((current) => ({ ...current, [key]: { ...allocation, damaged: event.target.value } })); setReconciliationKey(newKey()); setFeedback(null); }} required /></> : <span />)}
          <label className="sr-only" htmlFor={`missing-${key}`}>Missing quantity to finalize</label><input id={`missing-${key}`} type="number" min="0" max={line.quantity} step="1" value={allocation.missing} disabled={!canReview || reconcile.isPending} onChange={(event) => { setAllocations((current) => ({ ...current, [key]: { ...allocation, missing: event.target.value } })); setReconciliationKey(newKey()); setFeedback(null); }} required />
        </div>;
      })}
      <button className="button" type="submit" disabled={!canSubmit || invalidAllocation}>{reconcile.isPending ? 'Finalizing…' : 'Approve and finalize stock'}</button>
    </form>}
    {feedback && !finalized && <p className="error-message" role="status">{feedback}</p>}
    {!finalized && reconcile.isError && <p className="error-message" role="alert">{reconcile.error.message}</p>}
  </section>;
}
