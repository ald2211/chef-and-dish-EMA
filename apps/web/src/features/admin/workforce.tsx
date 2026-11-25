import { useState, type FormEvent } from 'react';
import { useAuth } from '@clerk/react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, type EventSummary } from '../../shared/api.js';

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

const workerSchema = z.object({
  id: z.string(), currency: z.literal('INR'), name: z.string(), roleLabel: z.string().optional(), phone: z.string().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']), earnedMinor: z.number(), additionsMinor: z.number(), advancesMinor: z.number(),
  paymentsMinor: z.number(), deductionsMinor: z.number(), pendingMinor: z.number()
});
const workerPageSchema = z.object({ data: z.array(workerSchema), pagination: z.object({ nextCursor: z.string().nullable() }) });
const ledgerEntrySchema = z.object({
  id: z.string(), workerId: z.string(), currency: z.literal('INR'),
  kind: z.enum(['EARNING', 'ADDITION', 'ADVANCE', 'PAYMENT', 'DEDUCTION', 'DEDUCTION_APPROVAL', 'DEDUCTION_REJECTION']),
  amountMinor: z.number(), reason: z.string(), eventId: z.string().optional(), relatedEntryId: z.string().optional(), createdAt: z.string()
});
const ledgerPageSchema = z.object({ data: z.array(ledgerEntrySchema), pagination: z.object({ nextCursor: z.string().nullable() }) });
const workerResponseSchema = z.object({ data: workerSchema });
const ledgerResponseSchema = z.object({ data: ledgerEntrySchema, worker: workerSchema });
const createWorkerSchema = z.object({ name: z.string().trim().min(1).max(160), roleLabel: z.string().trim().min(1).max(80).optional(), phone: z.string().trim().min(3).max(40).optional() }).strict();

type LedgerKind = 'EARNING' | 'ADDITION' | 'ADVANCE' | 'PAYMENT' | 'DEDUCTION';

export function AdminWorkforce({ events }: { events: EventSummary[] }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [roleLabel, setRoleLabel] = useState('');
  const [phone, setPhone] = useState('');
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [recentWorker, setRecentWorker] = useState<z.infer<typeof workerSchema> | null>(null);
  const [selectedWorkerId, setSelectedWorkerId] = useState('');
  const [workerBalanceFilter, setWorkerBalanceFilter] = useState<'ALL' | 'PENDING' | 'SETTLED'>('ALL');
  const [kind, setKind] = useState<LedgerKind>('EARNING');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [eventId, setEventId] = useState('');
  const [entryKey, setEntryKey] = useState(newKey);
  const [entryFeedback, setEntryFeedback] = useState<{ error: boolean; text: string } | null>(null);

  const workersQuery = useInfiniteQuery({
    queryKey: ['workers'], initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '100' });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/workers?${params}`, requireToken(await getToken()), workerPageSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const workers = workersQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const filteredWorkers = workers.filter((worker) => workerBalanceFilter === 'ALL' || (workerBalanceFilter === 'PENDING' ? worker.pendingMinor > 0 : worker.pendingMinor === 0));
  const selectedWorker = workers.find((worker) => worker.id === selectedWorkerId) ?? (recentWorker?.id === selectedWorkerId ? recentWorker : undefined);

  const ledgerQuery = useInfiniteQuery({
    queryKey: ['workers', selectedWorkerId, 'ledger'], enabled: Boolean(selectedWorkerId), initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '100' });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/workers/${selectedWorkerId}/ledger?${params}`, requireToken(await getToken()), ledgerPageSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const ledgerEntries = ledgerQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const ledgerComplete = Boolean(ledgerQuery.data) && !ledgerQuery.hasNextPage;
  const decidedDeductions = new Set(ledgerEntries.filter((entry) => entry.kind === 'DEDUCTION_APPROVAL' || entry.kind === 'DEDUCTION_REJECTION').map((entry) => entry.relatedEntryId));
  const createWorker = useMutation({
    mutationFn: async (body: z.infer<typeof createWorkerSchema>) => apiRequest('/workers', requireToken(await getToken()), workerResponseSchema, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async (result) => { setName(''); setRoleLabel(''); setPhone(''); setWorkerError(null); setRecentWorker(result.data); setSelectedWorkerId(result.data.id); await queryClient.invalidateQueries({ queryKey: ['workers'] }); }
  });
  const createEntry = useMutation({
    mutationFn: async (body: { kind: LedgerKind; amountMinor: number; reason: string; eventId?: string }) => apiRequest(
      `/workers/${selectedWorkerId}/ledger`, requireToken(await getToken()), ledgerResponseSchema,
      { method: 'POST', headers: { 'Idempotency-Key': entryKey }, body: JSON.stringify(body) }
    ),
    onSuccess: async () => { setEntryFeedback({ error: false, text: 'Ledger entry recorded.' }); setAmount(''); setReason(''); setEntryKey(newKey()); await queryClient.invalidateQueries({ queryKey: ['workers'] }); await queryClient.invalidateQueries({ queryKey: ['reports', 'overview'] }); }
  });

  function submitWorker(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = createWorkerSchema.safeParse({ name, ...(roleLabel.trim() ? { roleLabel } : {}), ...(phone.trim() ? { phone } : {}) });
    if (!parsed.success) { setWorkerError(parsed.error.issues[0]?.message ?? 'Check worker details.'); return; }
    createWorker.mutate(parsed.data);
  }

  function submitEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setEntryFeedback(null);
    const amountMinor = parseMinorUnits(amount);
    if (amountMinor === null || amountMinor < 1) { setEntryFeedback({ error: true, text: 'Enter a valid positive INR amount with up to two decimal places.' }); return; }
    if (kind === 'EARNING' && !eventId) { setEntryFeedback({ error: true, text: 'Choose the event linked to this earning.' }); return; }
    createEntry.mutate({ kind, amountMinor, reason: reason.trim(), ...(eventId ? { eventId } : {}) });
  }

  function changeEntry(action: () => void) { action(); setEntryKey(newKey()); setEntryFeedback(null); }

  return <>
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">WORKFORCE</p><h2>Add worker</h2><p className="muted">Workers are managed records and do not sign in to the app.</p></div></div>
      <form className="form-grid customer-form" onSubmit={submitWorker}>
        <label>Name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={160} required /></label>
        <label>Role<input value={roleLabel} onChange={(event) => setRoleLabel(event.target.value)} maxLength={80} placeholder="Chef, server..." /></label>
        <label>Phone<input value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={40} /></label>
        <button className="button" disabled={createWorker.isPending}>{createWorker.isPending ? 'Saving...' : 'Add worker'}</button>
      </form>
      {workerError && <p className="error-message" role="status">{workerError}</p>}
      {createWorker.isError && <p className="error-message" role="status">{createWorker.error.message}</p>}
    </section>

    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">PAYROLL LEDGER</p><h2>Record worker transaction</h2><p className="muted">Amounts are in INR; pending payable is calculated from the immutable ledger.</p></div>
        <div className="workforce-picker-filters"><label>Balance<select value={workerBalanceFilter} onChange={(event) => { const parsed = z.enum(['ALL', 'PENDING', 'SETTLED']).safeParse(event.target.value); if (parsed.success) setWorkerBalanceFilter(parsed.data); }}><option value="ALL">All workers</option><option value="PENDING">Pending payable</option><option value="SETTLED">Settled</option></select></label><label>Worker<select value={selectedWorkerId} onChange={(event) => { setSelectedWorkerId(event.target.value); setEntryFeedback(null); }}><option value="">Choose a worker</option>{selectedWorker && !filteredWorkers.some((worker) => worker.id === selectedWorker.id) && <option value={selectedWorker.id}>{selectedWorker.name} · due {money(selectedWorker.pendingMinor)}</option>}{recentWorker && !workers.some((worker) => worker.id === recentWorker.id) && <option value={recentWorker.id}>{recentWorker.name} · due {money(recentWorker.pendingMinor)}</option>}{filteredWorkers.map((worker) => <option key={worker.id} value={worker.id}>{worker.name} · due {money(worker.pendingMinor)}</option>)}</select></label></div>
      </div>
      {!selectedWorker && workers.length === 0 && <p className="muted">Add a worker before recording ledger entries.</p>}
      {selectedWorker && <>
        <div className="worker-balance-grid"><Balance label="Earned" amount={selectedWorker.earnedMinor} /><Balance label="Additions" amount={selectedWorker.additionsMinor} /><Balance label="Advances" amount={selectedWorker.advancesMinor} /><Balance label="Payments" amount={selectedWorker.paymentsMinor} /><Balance label="Approved deductions" amount={selectedWorker.deductionsMinor} /><Balance label="Pending payable" amount={selectedWorker.pendingMinor} emphasis /></div>
        <form className="ledger-entry-form" onSubmit={submitEntry}>
          <label>Transaction<select value={kind} onChange={(event) => { const parsed = z.enum(['EARNING', 'ADDITION', 'ADVANCE', 'PAYMENT', 'DEDUCTION']).safeParse(event.target.value); if (parsed.success) changeEntry(() => setKind(parsed.data)); }}><option value="EARNING">Earned amount</option><option value="ADDITION">Additional amount</option><option value="ADVANCE">Advance</option><option value="PAYMENT">Payment to worker</option><option value="DEDUCTION">Proposed deduction</option></select></label>
          <label>Amount (INR)<input type="number" min="0.01" step="0.01" value={amount} onChange={(event) => changeEntry(() => setAmount(event.target.value))} required /></label>
          <label>Event (required for earnings)<select value={eventId} onChange={(event) => changeEntry(() => setEventId(event.target.value))} required={kind === 'EARNING'}><option value="">No event linked</option>{events.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
          <label>Reason<input value={reason} onChange={(event) => changeEntry(() => setReason(event.target.value))} maxLength={240} required placeholder="Work performed, advance date..." /></label>
          <button className="button" type="submit" disabled={createEntry.isPending}>{createEntry.isPending ? 'Recording...' : 'Record entry'}</button>
        </form>
        {entryFeedback && <p className={entryFeedback.error ? 'error-message' : 'success-message'} role="status">{entryFeedback.text}</p>}
        {createEntry.isError && <p className="error-message" role="status">{createEntry.error.message}</p>}
      </>}
    </section>

    {selectedWorker && <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">IMMUTABLE HISTORY</p><h2>{selectedWorker.name} ledger</h2></div></div>
      {ledgerQuery.isPending ? <p className="muted">Loading ledger...</p> : ledgerQuery.isError ? <p className="error-message">{ledgerQuery.error.message}</p> : ledgerEntries.length === 0 ? <p className="muted">No ledger entries yet.</p> : <div className="worker-ledger-list">{ledgerEntries.map((entry) => <LedgerRow key={entry.id} entry={entry} canReview={ledgerComplete && entry.kind === 'DEDUCTION' && !decidedDeductions.has(entry.id)} onDecision={async () => { await queryClient.invalidateQueries({ queryKey: ['workers', selectedWorker.id, 'ledger'] }); await queryClient.invalidateQueries({ queryKey: ['workers'] }); await queryClient.invalidateQueries({ queryKey: ['reports', 'overview'] }); }} />)}</div>}
      {ledgerQuery.hasNextPage && <button className="text-button" type="button" disabled={ledgerQuery.isFetchingNextPage} onClick={() => void ledgerQuery.fetchNextPage()}>{ledgerQuery.isFetchingNextPage ? 'Loading...' : 'Load more ledger entries'}</button>}
    </section>}
    {workersQuery.isError && <p className="error-message">{workersQuery.error.message}</p>}
    {workersQuery.hasNextPage && <button className="text-button" type="button" onClick={() => void workersQuery.fetchNextPage()}>Load more workers</button>}
  </>;
}

export function AdminEventWorkforce({ eventId, eventName }: { eventId: string; eventName: string }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [workerId, setWorkerId] = useState('');
  const [kind, setKind] = useState<LedgerKind>('EARNING');
  const [workerFilter, setWorkerFilter] = useState('ALL');
  const [kindFilter, setKindFilter] = useState('ALL');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [key, setKey] = useState(newKey);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const workersQuery = useInfiniteQuery({
    queryKey: ['workers'], initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '100' });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/workers?${params}`, requireToken(await getToken()), workerPageSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const workers = workersQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const activeWorkers = workers.filter((worker) => worker.status === 'ACTIVE');
  const names = new Map(workers.map((worker) => [worker.id, worker.name]));
  const ledgerQuery = useInfiniteQuery({
    queryKey: ['workers', 'event', eventId, 'ledger'], initialPageParam: 'first',
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '100' });
      if (pageParam !== 'first') params.set('after', pageParam);
      return apiRequest(`/workers/events/${eventId}/ledger?${params}`, requireToken(await getToken()), ledgerPageSchema);
    }, getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const entries = ledgerQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const visibleEntries = entries.filter((entry) => (workerFilter === 'ALL' || entry.workerId === workerFilter) && (kindFilter === 'ALL' || entry.kind === kindFilter));
  const earningsMinor = entries.filter((entry) => entry.kind === 'EARNING').reduce((sum, entry) => sum + entry.amountMinor, 0);
  const recordEntry = useMutation({
    mutationFn: async (body: { kind: LedgerKind; amountMinor: number; reason: string }) => apiRequest(
      `/workers/${workerId}/ledger`, requireToken(await getToken()), ledgerResponseSchema,
      { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ ...body, eventId }) }
    ),
    onSuccess: async () => {
      setFeedback({ error: false, text: 'Event worker transaction recorded.' }); setAmount(''); setReason(''); setKey(newKey());
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workers', 'event', eventId, 'ledger'] }),
        queryClient.invalidateQueries({ queryKey: ['workers'] }),
        queryClient.invalidateQueries({ queryKey: ['reports', 'event-audit', eventId] }),
        queryClient.invalidateQueries({ queryKey: ['reports', 'overview'] })
      ]);
    }
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setFeedback(null);
    const amountMinor = parseMinorUnits(amount);
    if (!workerId || amountMinor === null || amountMinor < 1 || !reason.trim()) {
      setFeedback({ error: true, text: 'Choose a worker and enter a positive amount and reason.' }); return;
    }
    recordEntry.mutate({ kind, amountMinor, reason: reason.trim() });
  }

  return <div className="event-workforce-content">
    <section className="metric-grid event-detail-metrics"><Balance label="Event earnings recorded" amount={earningsMinor} /><article className="metric-card"><p className="metric-label">Ledger entries</p><p className="metric-value">{entries.length}</p><p className="metric-detail">Recorded for this event</p></article></section>
    <section className="panel"><div className="panel-heading"><div><p className="eyebrow">EVENT WORKFORCE</p><h2>Record a worker transaction</h2><p className="muted">Choose any ledger action and link it to {eventName}. The worker’s pending payable remains calculated across all events.</p></div></div>
      {workersQuery.isPending ? <p className="muted">Loading workers…</p> : workersQuery.isError ? <p className="error-message">{workersQuery.error.message}</p> : activeWorkers.length === 0 ? <p className="muted">Add or activate a worker in Workforce before recording an earning.</p> : <form className="ledger-entry-form" onSubmit={submit}>
        <label>Worker<select value={workerId} onChange={(event) => { setWorkerId(event.target.value); setKey(newKey()); }} required><option value="">Choose a worker</option>{activeWorkers.map((worker) => <option key={worker.id} value={worker.id}>{worker.name}{worker.roleLabel ? ` · ${worker.roleLabel}` : ''}</option>)}</select></label>
        <label>Transaction<select value={kind} onChange={(event) => { const parsed = z.enum(['EARNING', 'ADDITION', 'ADVANCE', 'PAYMENT', 'DEDUCTION']).safeParse(event.target.value); if (parsed.success) { setKind(parsed.data); setKey(newKey()); } }}><option value="EARNING">Earned amount</option><option value="ADDITION">Additional amount</option><option value="ADVANCE">Advance</option><option value="PAYMENT">Payment to worker</option><option value="DEDUCTION">Proposed deduction</option></select></label>
        <label>Amount (INR)<input type="number" min="0.01" step="0.01" value={amount} onChange={(event) => { setAmount(event.target.value); setKey(newKey()); }} required /></label>
        <label>Reason<input value={reason} onChange={(event) => { setReason(event.target.value); setKey(newKey()); }} maxLength={240} required placeholder="Work performed at this event" /></label>
        <button className="button" type="submit" disabled={recordEntry.isPending}>{recordEntry.isPending ? 'Recording…' : 'Record transaction'}</button>
      </form>}
      {feedback && <p className={feedback.error ? 'error-message' : 'success-message'} role="status">{feedback.text}</p>}
      {recordEntry.isError && <p className="error-message" role="alert">{recordEntry.error.message}</p>}
    </section>
    <section className="panel"><div className="panel-heading"><div><p className="eyebrow">EVENT HISTORY</p><h2>Worker ledger entries for {eventName}</h2></div><div className="workforce-picker-filters"><label>Worker<select value={workerFilter} onChange={(event) => setWorkerFilter(event.target.value)}><option value="ALL">All workers</option>{activeWorkers.map((worker) => <option key={worker.id} value={worker.id}>{worker.name}</option>)}</select></label><label>Transaction<select value={kindFilter} onChange={(event) => setKindFilter(event.target.value)}><option value="ALL">All transactions</option><option value="EARNING">Earnings</option><option value="ADDITION">Additions</option><option value="ADVANCE">Advances</option><option value="PAYMENT">Payments</option><option value="DEDUCTION">Deductions</option></select></label></div></div>
      {ledgerQuery.isPending ? <p className="muted">Loading event workforce history…</p> : ledgerQuery.isError ? <p className="error-message">{ledgerQuery.error.message}</p> : visibleEntries.length === 0 ? <p className="muted">No transactions match these filters.</p> : <div className="inventory-table-wrap"><table className="inventory-table"><thead><tr><th>Worker</th><th>Transaction</th><th>Amount</th><th>Reason</th><th>Date</th></tr></thead><tbody>{visibleEntries.map((entry) => <tr key={entry.id}><td>{names.get(entry.workerId) ?? 'Worker record unavailable'}</td><td>{entry.kind.replaceAll('_', ' ')}</td><td>{money(entry.amountMinor)}</td><td>{entry.reason}</td><td>{new Date(entry.createdAt).toLocaleString()}</td></tr>)}</tbody></table></div>}
      {ledgerQuery.hasNextPage && <button className="text-button" type="button" disabled={ledgerQuery.isFetchingNextPage} onClick={() => void ledgerQuery.fetchNextPage()}>{ledgerQuery.isFetchingNextPage ? 'Loading…' : 'Load more event entries'}</button>}
    </section>
  </div>;
}

function Balance({ label, amount, emphasis = false }: { label: string; amount: number; emphasis?: boolean }) {
  return <div className={emphasis ? 'worker-balance emphasis' : 'worker-balance'}><span>{label}</span><strong>{money(amount)}</strong></div>;
}

function LedgerRow({ entry, canReview, onDecision }: { entry: z.infer<typeof ledgerEntrySchema>; canReview: boolean; onDecision: () => Promise<void> }) {
  const { getToken } = useAuth();
  const [decisionReason, setDecisionReason] = useState('');
  const [decision, setDecision] = useState<'approve' | 'reject'>('approve');
  const [key, setKey] = useState(newKey);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: async (choice: 'approve' | 'reject') => {
      const body = z.object({ reason: z.string().trim().min(1).max(240) }).strict().parse({ reason: decisionReason });
      return apiRequest(`/workers/${entry.workerId}/deductions/${entry.id}/${choice}`, requireToken(await getToken()), ledgerResponseSchema, { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(body) });
    },
    onSuccess: async () => { setFeedback(decision === 'approve' ? 'Deduction approved.' : 'Deduction rejected.'); setErrorMessage(null); await onDecision(); }
  });

  return <article className="worker-ledger-row">
    <div className="ledger-entry-main"><span className={`ledger-kind ${entry.kind.toLowerCase().replace('_', '-')}`}>{entry.kind.replaceAll('_', ' ')}</span><strong>{money(entry.amountMinor)}</strong><span className="muted">{entry.reason}</span><time>{new Date(entry.createdAt).toLocaleString()}</time></div>
    {canReview && <form className="deduction-review" onSubmit={(event) => { event.preventDefault(); setErrorMessage(null); mutation.mutate(decision); }}>
      <label>Decision<select value={decision} disabled={mutation.isPending} onChange={(event) => { const parsed = z.enum(['approve', 'reject']).safeParse(event.target.value); if (parsed.success) { setDecision(parsed.data); setKey(newKey()); setFeedback(null); } }}><option value="approve">Approve</option><option value="reject">Reject</option></select></label>
      <label>Decision reason<input value={decisionReason} disabled={mutation.isPending} onChange={(event) => { setDecisionReason(event.target.value); setKey(newKey()); setFeedback(null); }} maxLength={240} required placeholder="Review note" /></label>
      <button className={decision === 'approve' ? 'button button-small' : 'button button-secondary button-small'} type="submit" disabled={mutation.isPending || !decisionReason.trim()}>{mutation.isPending ? 'Saving...' : `${decision === 'approve' ? 'Approve' : 'Reject'} deduction`}</button>
    </form>}
    {mutation.isError && <p className="error-message" role="status">{mutation.error.message}</p>}
    {errorMessage && <p className="error-message" role="status">{errorMessage}</p>}
    {feedback && <p className="success-message" role="status">{feedback}</p>}
  </article>;
}
