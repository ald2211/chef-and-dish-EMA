import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { useAuth } from '@clerk/react';
import { ArrowDownToLine, ArrowUpFromLine, CalendarDays, CalendarPlus, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, CirclePlay, ClipboardCheck, LayoutDashboard, ListFilter, MapPin, Package, Pencil, ReceiptText, RotateCcw, Search, Trash2, Truck, UserRoundMinus, UserRoundPlus, UsersRound, X } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState, ErrorState, LoadingState } from '../../shared/components/data-state.js';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest, apiRequestNoContent, eventAuditResponseSchema, eventSchema, eventStockLinesSchema, itemPageSchema } from '../../shared/api.js';
import { Modal } from '../../shared/components/modal.js';
import { Tooltip } from '../../shared/components/tooltip.js';
import { Button, Skeleton, Spinner } from '../../shared/components/ui.js';
import { AdminEventReconciliation } from './inventory.js';
import { AdminEventStockAllocation } from './event-stock-allocation.js';
import { AdminEventInvoices } from './billing.js';

const statusSchema = z.enum(['UPCOMING', 'ACTIVE', 'CLOSED']);
const eventFormSchema = z.object({
  name: z.string().trim().min(1, 'Enter an event name.').max(160, 'Event name must be 160 characters or fewer.'),
  startsAt: z.string().transform((value, context) => {
    const date = new Date(value);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || localDateTime(date.toISOString()) !== value) {
      context.addIssue({ code: 'custom', message: 'Enter a valid start date and time.' });
      return z.NEVER;
    }
    return date.toISOString();
  }),
  location: z.string().trim().min(1, 'Enter a venue or address.').max(240, 'Location must be 240 characters or fewer.')
}).strict();
const createEventFormSchema = eventFormSchema.extend({
  startsAt: eventFormSchema.shape.startsAt.refine((value) => Date.parse(value) >= Date.now(), 'Choose a start date and time in the future.')
});
type EventFormValues = z.infer<typeof eventFormSchema>;
type EventFormField = keyof EventFormValues;
const eventFormFields: readonly { name: EventFormField; label: string; type: string; maxLength?: number; placeholder?: string }[] = [
  { name: 'name', label: 'Event name', type: 'text', maxLength: 160, placeholder: 'Weekend catering' },
  { name: 'startsAt', label: 'Start date', type: 'text', maxLength: 10, placeholder: 'DD/MM/YYYY' },
  { name: 'location', label: 'Location', type: 'text', maxLength: 240, placeholder: 'Venue or address' }
];
const pageSchema = z.object({ data: z.array(eventSchema), pagination: z.object({ page: z.number().int().positive(), totalPages: z.number().int().positive() }) });
const eventResponseSchema = z.object({ data: eventSchema });
const driversSchema = z.object({ data: z.array(z.object({ clerkUserId: z.string(), displayName: z.string(), emailAddress: z.string().nullable() })) });
const labels = { UPCOMING: 'Upcoming', ACTIVE: 'Active', CLOSED: 'Closed' };
const eventStatusFilters = ['ALL', ...statusSchema.options] as const;
type EventStatusFilter = (typeof eventStatusFilters)[number];
const initialList: { search: string; status: EventStatusFilter; page: number } = { search: '', status: 'ALL', page: 1 };
const eventPageSize = 50;
const searchDelayMs = 300;
const eventPageStaleTimeMs = 15_000;
const eventTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const dateTime = (value: string) => `${displayDate(localDateTime(value))}, ${eventTime.format(new Date(value))}`;
function tokenOrThrow(token: string | null): string { if (!token) throw new Error('Your session expired. Please sign in again.'); return token; }
function localDateTime(value?: string): string { if (!value) return ''; const date = new Date(value); const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000); return local.toISOString().slice(0, 16); }
function displayDate(value: string): string {
  return value.slice(0, 10).split('-').reverse().join('/');
}
function isoDate(value: string): string {
  return /^\d{2}\/\d{2}\/\d{4}$/.test(value) ? value.split('/').reverse().join('-') : '';
}

export function AdminEvents() {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [list, setList] = useState(initialList);
  const results = useRef<HTMLElement>(null);
  const eventSearch = useRef<HTMLInputElement>(null);
  const [modal, setModal] = useState<'create' | 'edit' | 'delete' | null>(null);
  const [selected, setSelected] = useState<z.infer<typeof pageSchema>['data'][number] | null>(null);
  const [openedEvent, setOpenedEvent] = useState<z.infer<typeof pageSchema>['data'][number] | null>(null);
  const query = useQuery({
    queryKey: ['events', 'manage', list.search, list.status, list.page],
    staleTime: eventPageStaleTimeMs,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ limit: String(eventPageSize), page: String(list.page) });
      if (list.search) params.set('search', list.search);
      if (list.status !== 'ALL') params.set('status', list.status);
      return apiRequest(`/events/manage?${params}`, tokenOrThrow(await getToken()), pageSchema, { signal });
    }
  });
  const events = query.data?.data ?? [];
  const pagingBusy = query.isFetching || search.trim() !== list.search;
  const pageNumber = query.data?.pagination.page ?? list.page;
  const totalPages = query.data?.pagination.totalPages ?? pageNumber;
  const firstPage = pageNumber === 1;
  const lastPage = pageNumber >= totalPages;
  const previousPage = () => goToPage(pageNumber - 1);
  const nextPage = () => goToPage(pageNumber + 1);
  const hasFilters = Boolean(list.search) || list.status !== 'ALL';

  useEffect(() => {
    const term = search.trim();
    const timer = window.setTimeout(() => {
      setList((current) => current.search === term ? current : { ...current, search: term, page: 1 });
    }, searchDelayMs);
    return () => window.clearTimeout(timer);
  }, [search]);

  const driversQuery = useQuery({ queryKey: ['drivers'], queryFn: async () => apiRequest('/drivers', tokenOrThrow(await getToken()), driversSchema) });
  const save = useMutation({
    mutationFn: async (form: EventFormValues) => {
      const body = { ...form, status: selected?.status ?? 'UPCOMING' };
      if (selected) return apiRequest(`/events/${selected.id}`, tokenOrThrow(await getToken()), eventResponseSchema, { method: 'PATCH', body: JSON.stringify(body) });
      return apiRequest('/events', tokenOrThrow(await getToken()), eventResponseSchema, { method: 'POST', body: JSON.stringify(body) });
    },
    onSuccess: async ({ data }) => {
      if (!selected) {
        setSearch('');
        setList(initialList);
        focusResults();
      }
      setOpenedEvent((current) => current?.id === data.id ? data : current);
      setModal(null);
      setSelected(null);
      toast.success(selected ? 'Event updated.' : 'Event created.');
      await client.invalidateQueries({ queryKey: ['events'] });
    }
  });
  const remove = useMutation({
    mutationFn: async (eventId: string) => apiRequestNoContent(`/events/${eventId}`, tokenOrThrow(await getToken()), { method: 'DELETE' }),
    onSuccess: async (_result, eventId) => {
      if (pageNumber > 1 && events.length === 1 && events[0]?.id === eventId) goToPage(pageNumber - 1);
      setModal(null);
      setSelected(null);
      toast.success('Event deleted.');
      await client.invalidateQueries({ queryKey: ['events'] });
    }
  });
  const assign = useMutation({ mutationFn: async ({ eventId, clerkUserId }: { eventId: string; clerkUserId: string }) => apiRequestNoContent(`/events/${eventId}/drivers`, tokenOrThrow(await getToken()), { method: 'POST', body: JSON.stringify({ clerkUserId }) }), onSuccess: async (_result, { eventId, clerkUserId }) => { toast.success('Driver assigned.'); setOpenedEvent((current) => current?.id === eventId ? { ...current, assignedDriverClerkUserIds: [...new Set([...current.assignedDriverClerkUserIds, clerkUserId])] } : current); await client.invalidateQueries({ queryKey: ['events'] }); } });
  const changeStatus = useMutation({
    mutationFn: async ({ event, status }: { event: z.infer<typeof pageSchema>['data'][number]; status: 'ACTIVE' | 'CLOSED' }) => apiRequest(
      `/events/${event.id}`, tokenOrThrow(await getToken()), eventResponseSchema,
      { method: 'PATCH', body: JSON.stringify({ name: event.name, startsAt: event.startsAt, location: event.location, status }) }
    ),
    onSuccess: async ({ data }, { event, status }) => {
      setOpenedEvent((current) => current?.id === data.id ? data : current);
      toast.success(`Event ${status === 'ACTIVE' ? 'started' : 'closed'}.`);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['events'] }),
        client.invalidateQueries({ queryKey: ['inventory', 'outstanding', event.id] }),
        client.invalidateQueries({ queryKey: ['inventory', 'stock-summary'] }),
        client.invalidateQueries({ queryKey: ['inventory', 'balances'] }),
        client.invalidateQueries({ queryKey: ['inventory', 'movements'] }),
        client.invalidateQueries({ queryKey: ['reports', 'event-audit', event.id] }),
        client.invalidateQueries({ queryKey: ['reports', 'overview'] })
      ]);
    }
  });
  const driverNames = useMemo(() => new Map((driversQuery.data?.data ?? []).map((driver) => [driver.clerkUserId, driver.displayName])), [driversQuery.data]);
  function goToPage(page: number) {
    setList((current) => ({ ...current, page }));
    focusResults();
  }
  function focusResults() {
    window.requestAnimationFrame(() => {
      results.current?.focus({ preventScroll: true });
      results.current?.scrollIntoView({ block: 'start' });
    });
  }
  function editEvent(event: z.infer<typeof eventSchema>) {
    if (event.status !== 'UPCOMING') return;
    setSelected(event);
    save.reset();
    setModal('edit');
  }
  function createEvent() {
    setSelected(null);
    save.reset();
    setModal('create');
  }
  function resetFilters() {
    setSearch('');
    setList(initialList);
    eventSearch.current?.focus();
  }
  const eventForm = (modal === 'create' || modal === 'edit') && <EventForm event={selected} pending={save.isPending} saveError={save.error?.message}
    onSave={(data) => save.mutate(data)} onClose={() => { setModal(null); setSelected(null); }} />;
  if (openedEvent) return <><EventDetails
    event={openedEvent}
    driverNames={driverNames}
    drivers={driversQuery.data?.data ?? []}
    assigning={assign.isPending}
    assignmentError={assign.isError ? assign.error.message : undefined}
    onAssign={(clerkUserId) => assign.mutate({ eventId: openedEvent.id, clerkUserId })}
    onEventUpdated={(event) => setOpenedEvent((current) => current?.id === event.id && current.status === 'UPCOMING' ? event : current)}
    statusChanging={changeStatus.isPending}
    statusError={changeStatus.isError ? changeStatus.error.message : undefined}
    onChangeStatus={(status) => changeStatus.mutate({ event: openedEvent, status })}
    onBack={() => {
      setOpenedEvent(null);
      changeStatus.reset();
      assign.reset();
      window.requestAnimationFrame(() => (document.getElementById(`event-card-${openedEvent.id}`) ?? results.current)?.focus());
    }}
    onEdit={() => editEvent(openedEvent)}
  />{eventForm}</>;
  return <div className="dashboard-grid admin-events">
    <section className="section-heading"><h1>Events</h1></section>
    <div className="event-filters">
      <form className="event-search" role="search" onSubmit={(event) => {
        event.preventDefault();
        const term = search.trim();
        setList((current) => current.search === term ? current : { ...current, search: term, page: 1 });
      }}>
        <Search aria-hidden="true" size={17} />
        <input ref={eventSearch} aria-label="Search events" type="search" maxLength={100} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search events" />
        {search && <Tooltip label="Clear search"><Button variant="ghost" size="icon" aria-label="Clear search" onClick={() => {
          setSearch('');
          setList((current) => ({ ...current, search: '', page: 1 }));
          eventSearch.current?.focus();
        }}><X aria-hidden="true" size={16} /></Button></Tooltip>}
      </form>
      <div className="event-toolbar-actions">
        <EventStatusMenu value={list.status} onChange={(status) => setList({ search: search.trim(), status, page: 1 })} />
        <Tooltip label="Add event"><Button className="event-add-action" size="icon" aria-label="Add event" onClick={createEvent}><CalendarPlus aria-hidden="true" size={19} /></Button></Tooltip>
      </div>
    </div>
    <section ref={results} className="event-results" aria-label="Event results" tabIndex={-1}>
      {query.isPending ? <EventListSkeleton />
        : query.isError ? <ErrorState title="Could not load events" message={query.error.message} onRetry={() => void query.refetch()} retrying={query.isFetching} />
        : events.length === 0 ? <div className="event-empty-state">
          <div role="status">
            <CalendarDays size={23} aria-hidden="true" />
            <h2>No events found</h2>
            <p className="muted">{hasFilters ? 'Try another name, location, or status.' : 'Add an event to get started.'}</p>
          </div>
          {hasFilters && <Button variant="outline" onClick={resetFilters}><RotateCcw size={15} aria-hidden="true" />Clear filters</Button>}
        </div>
        : <div className="managed-event-list">{events.map((event) => <EventCard key={event.id} event={event} driverNames={driverNames}
          drivers={driversQuery.data?.data ?? []} assigning={assign.isPending} onAssign={(clerkUserId) => assign.mutate({ eventId: event.id, clerkUserId })}
          onOpen={() => { assign.reset(); setOpenedEvent(event); }} onEdit={() => editEvent(event)}
          onDelete={() => { remove.reset(); setSelected(event); setModal('delete'); }} />)}</div>}
      {(events.length > 0 || pageNumber > 1) && <nav className="event-pagination" aria-label="Events pagination">
        <Button variant="ghost" size="icon" aria-label="First page" onClick={() => goToPage(1)} disabled={firstPage || pagingBusy}><ChevronsLeft size={17} aria-hidden="true" /></Button>
        <Button variant="ghost" size="icon" aria-label="Previous page" onClick={previousPage} disabled={firstPage || pagingBusy}><ChevronLeft size={17} aria-hidden="true" /></Button>
        {!firstPage && <Button className="event-page-neighbor" variant="ghost" size="icon" aria-label={`Page ${pageNumber - 1}`} onClick={previousPage} disabled={pagingBusy}>{pageNumber - 1}</Button>}
        <span aria-current="page" aria-label={`Page ${pageNumber}`}>{pageNumber}</span>
        {!lastPage && <Button className="event-page-neighbor" variant="ghost" size="icon" aria-label={`Page ${pageNumber + 1}`} onClick={nextPage} disabled={pagingBusy}>{pageNumber + 1}</Button>}
        <Button variant="ghost" size="icon" aria-label="Next page" disabled={lastPage || pagingBusy} onClick={nextPage}><ChevronRight size={17} aria-hidden="true" /></Button>
        <Button variant="ghost" size="icon" aria-label="Last page" onClick={() => goToPage(totalPages)} disabled={lastPage || pagingBusy}><ChevronsRight size={17} aria-hidden="true" /></Button>
      </nav>}
    </section>
    {assign.isError && <p className="error-message">{assign.error.message}</p>}
    {eventForm}
    {modal === 'delete' && selected && <Modal title="Delete event?" closeDisabled={remove.isPending} onClose={() => setModal(null)}><p>Delete <strong>{selected.name}</strong>? This cannot be undone. Events with stock, invoice, or payroll history cannot be deleted.</p>{remove.isError && <p className="error-message" role="alert">{remove.error.message}</p>}<div className="modal-actions"><button className="button button-secondary" type="button" disabled={remove.isPending} onClick={() => setModal(null)}>Cancel</button><button className="button button-danger" type="button" disabled={remove.isPending} aria-busy={remove.isPending} onClick={() => remove.mutate(selected.id)}>{remove.isPending && <Spinner />}{remove.isPending ? 'Deleting…' : 'Delete event'}</button></div></Modal>}
  </div>;
}

function EventForm({ event, pending, saveError, onSave, onClose }: {
  event: z.infer<typeof eventSchema> | null; pending: boolean; saveError: string | undefined;
  onSave: (values: EventFormValues) => void; onClose: () => void
}) {
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<Partial<Record<EventFormField, string>>>({});
  const initialStart = localDateTime(event?.startsAt);
  const initialValues = { name: event?.name ?? '', startsAt: displayDate(initialStart), location: event?.location ?? '' };
  const [startDate, setStartDate] = useState(initialValues.startsAt);
  const [startTime, setStartTime] = useState(initialStart.slice(11));
  const [showNativeDateField, setShowNativeDateField] = useState(false);
  const schema = event ? eventFormSchema.extend({
    startsAt: eventFormSchema.shape.startsAt.refine((value) => localDateTime(value) === initialStart || Date.parse(value) >= Date.now(),
      'Choose a start date and time in the future.')
  }) : createEventFormSchema;
  const hasPastStart = event && Date.parse(event.startsAt) < Date.now();
  const minimumDate = hasPastStart ? undefined : localDateTime(new Date().toISOString()).slice(0, 10);
  const timeIsMissing = !startTime && eventFormSchema.shape.startsAt.safeParse(`${isoDate(startDate)}T12:00`).success;

  function clearError(name: EventFormField) {
    setErrors((current) => {
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  function updateStart(date: string, time: string) {
    setStartDate(date);
    setStartTime(time);
    if (errors.startsAt && schema.shape.startsAt.safeParse(`${isoDate(date)}T${time}`).success) {
      clearError('startsAt');
    }
  }

  function openCalendar() {
    const input = picker.current;
    if (!input) return;
    try {
      input.showPicker();
    } catch {
      setShowNativeDateField(true);
      requestAnimationFrame(() => input.focus());
    }
  }

  function submit(formEvent: FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    if (pending) return;
    const form = formEvent.currentTarget;
    const data = new FormData(form);
    const start = `${isoDate(startDate)}T${startTime}`;
    const parsed = schema.safeParse({ name: data.get('name'), startsAt: start, location: data.get('location') });
    if (parsed.success) {
      setErrors({});
      const unchangedStart = event && start === initialStart;
      onSave(unchangedStart ? { ...parsed.data, startsAt: new Date(event.startsAt).toISOString() } : parsed.data);
      return;
    }
    const { fieldErrors } = z.flattenError(parsed.error);
    const errors: Partial<Record<EventFormField, string>> = {};
    for (const { name } of eventFormFields) {
      const message = fieldErrors[name]?.[0];
      if (message) errors[name] = message;
    }
    setErrors(errors);
    const firstInvalid = eventFormFields.find(({ name }) => errors[name]);
    if (firstInvalid) window.requestAnimationFrame(() => {
      const input = form.elements.namedItem(firstInvalid.name === 'startsAt' && timeIsMissing ? 'startTime' : firstInvalid.name);
      if (input instanceof HTMLInputElement) input.focus();
    });
  }

  return <Modal title={event ? 'Edit event' : 'Add event'} onClose={onClose} closeDisabled={pending}>
    <form className="event-modal-form" noValidate onSubmit={submit}>
      {eventFormFields.map(({ name, label, type, maxLength, placeholder }) => {
        const inputId = `${id}-${name}`;
        const errorId = `${inputId}-error`;
        if (name === 'startsAt') return <div className="event-form-field" key={name}>
          <div className="event-start-fields">
            <div className="event-form-field">
              <label htmlFor={inputId}>{label}</label>
              <div className="event-date-input">
                <input id={inputId} name={name} type={type} placeholder={placeholder} maxLength={maxLength}
                  value={startDate} required disabled={pending} aria-invalid={errors[name] && !timeIsMissing ? true : undefined}
                  aria-describedby={errors[name] ? errorId : undefined} onChange={(event) => updateStart(event.currentTarget.value, startTime)} />
                <Tooltip label="Open calendar">
                  <Button className="event-calendar-button" variant="ghost" size="icon" aria-label="Open calendar" disabled={pending} onClick={openCalendar}>
                    <CalendarDays aria-hidden="true" size={17} />
                  </Button>
                </Tooltip>
                <input ref={picker} className={showNativeDateField ? undefined : 'event-native-date'} tabIndex={showNativeDateField ? 0 : -1}
                  aria-hidden={showNativeDateField ? undefined : true} type="date" aria-label="Choose a date" min={minimumDate}
                  value={isoDate(startDate)} disabled={pending} onChange={(event) => {
                    updateStart(displayDate(event.currentTarget.value), startTime);
                    if (showNativeDateField) {
                      document.getElementById(inputId)?.focus();
                      setShowNativeDateField(false);
                    }
                  }} />
              </div>
            </div>
            <div className="event-form-field">
              <label htmlFor={`${id}-start-time`}>Start time</label>
              <input id={`${id}-start-time`} name="startTime" type="time" value={startTime} required disabled={pending}
                aria-invalid={errors[name] && timeIsMissing ? true : undefined}
                aria-describedby={errors[name] ? errorId : undefined} onChange={(event) => updateStart(startDate, event.currentTarget.value)} />
            </div>
          </div>
          {errors[name] && <p id={errorId} className="event-form-error">{errors[name]}</p>}
        </div>;
        return <div className="event-form-field" key={name}>
          <label htmlFor={inputId}>{label}</label>
          <input id={inputId} name={name} type={type} maxLength={maxLength} placeholder={placeholder}
            defaultValue={initialValues[name]} required disabled={pending} aria-invalid={errors[name] ? true : undefined}
            aria-describedby={errors[name] ? errorId : undefined} onChange={(inputEvent) => {
              if (errors[name] && schema.shape[name].safeParse(inputEvent.currentTarget.value).success) {
                clearError(name);
              }
            }} />
          {errors[name] && <p id={errorId} className="event-form-error">{errors[name]}</p>}
        </div>;
      })}
      {saveError && <p className="error-message" role="alert">{saveError}</p>}
      <div className="modal-actions">
        <Button variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={pending} aria-busy={pending}>{pending && <Spinner />}{pending ? 'Saving…' : 'Save event'}</Button>
      </div>
    </form>
  </Modal>;
}

function EventListSkeleton() {
  return <div className="managed-event-list" role="status">
    <span className="sr-only">Loading events</span>
    {[0, 1, 2].map((index) => <div className="managed-event-card event-card-skeleton" key={index} aria-hidden="true">
      <div className="managed-event-heading">
        <div><Skeleton className="event-skeleton-status" /><Skeleton className="event-skeleton-name" /></div>
        <div className="managed-event-actions event-skeleton-actions"><Skeleton /><Skeleton /><Skeleton /></div>
      </div>
      <div className="managed-event-metadata event-skeleton-metadata"><Skeleton /><Skeleton /><Skeleton /></div>
    </div>)}
  </div>;
}

function EventStatusMenu({ value, onChange }: { value: EventStatusFilter; onChange: (status: EventStatusFilter) => void }) {
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !field.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return <div ref={field} className="event-status-menu" onBlur={(event) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <Tooltip label={value === 'ALL' ? 'Filter by status' : `Filter by status · ${labels[value]}`}>
      <Button ref={trigger} className="event-status-filter" variant="outline" size="icon" aria-label="Filter by status"
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} data-filtered={value !== 'ALL' || undefined}
        onClick={() => setOpen((current) => !current)} onKeyDown={(event) => {
          if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); setOpen(true); }
        }}>
        <ListFilter aria-hidden="true" size={18} />
      </Button>
    </Tooltip>
    {open && <div id={id} ref={menu} className="event-status-options" role="menu" aria-label="Event status" onKeyDown={(event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const options = Array.from(event.currentTarget.querySelectorAll('button'));
      const current = options.findIndex((option) => option === document.activeElement);
      const last = options.length - 1;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? last
        : event.key === 'ArrowDown' ? (current + 1) % options.length : current <= 0 ? last : current - 1;
      options[next]?.focus();
    }}>
      {eventStatusFilters.map((status) => <button key={status} type="button" role="menuitemradio" aria-checked={value === status} tabIndex={-1} onClick={() => {
        if (value !== status) onChange(status);
        close();
      }}>
        {status === 'ALL' ? 'Any status' : labels[status]}{value === status && <Check size={15} aria-hidden="true" />}
      </button>)}
    </div>}
  </div>;
}

const emptyStockTotals = { loaded: 0, returned: 0, awaitingClose: 0, reportedMissing: 0, confirmedMissing: 0, stillToReturn: 0 };
const stockCounts = [
  ['loaded', 'Loaded'],
  ['returned', 'Returned'],
  ['awaitingClose', 'Awaiting close'],
  ['reportedMissing', 'Reported missing'],
  ['confirmedMissing', 'Confirmed missing'],
  ['stillToReturn', 'Still to return']
] as const;
const stockNumber = new Intl.NumberFormat('en-IN');
type EventStockTotals = typeof emptyStockTotals;

function EventStockItems({ totals, names }: { totals: ReadonlyMap<string, EventStockTotals>; names: ReadonlyMap<string, string> }) {
  const items = [...totals];
  return <>
    <ul className="event-stock-mobile event-stock-list" aria-label="Event stock items">
      {items.map(([id, total]) => <li key={id}>
        <details>
          <summary>
            <span className="event-stock-item">
              <strong>{names.get(id) ?? id}</strong>
              {total.confirmedMissing > 0
                ? <span className="event-stock-shortage">{stockNumber.format(total.confirmedMissing)} confirmed missing</span>
                : total.reportedMissing > 0 && <span className="event-stock-shortage">{stockNumber.format(total.reportedMissing)} reported missing</span>}
            </span>
            <span className="event-stock-quick-counts">
              {stockCounts.slice(0, 2).map(([key, label]) => <span key={key}><strong>{stockNumber.format(total[key])}</strong> {label}</span>)}
            </span>
            <ChevronDown className="event-stock-chevron" size={16} aria-hidden="true" />
          </summary>
          <dl className="event-stock-breakdown">
            {stockCounts.slice(2).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{stockNumber.format(total[key])}</dd></div>)}
          </dl>
        </details>
      </li>)}
    </ul>
    <div className="inventory-table-wrap event-stock-desktop">
      <table className="inventory-table">
        <thead><tr><th scope="col">Item</th>{stockCounts.map(([key, label]) => <th key={key} scope="col">{label}</th>)}</tr></thead>
        <tbody>{items.map(([id, total]) => <tr key={id}><th scope="row">{names.get(id) ?? id}</th>
          {stockCounts.map(([key]) => <td key={key}>{stockNumber.format(total[key])}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function EventDetails({ event, driverNames, drivers, assigning, assignmentError, onAssign, onEventUpdated, statusChanging, statusError, onChangeStatus, onBack, onEdit }: { event: z.infer<typeof pageSchema>['data'][number]; driverNames: Map<string, string>; drivers: z.infer<typeof driversSchema>['data']; assigning: boolean; assignmentError: string | undefined; onAssign: (clerkUserId: string) => void; onEventUpdated: (event: z.infer<typeof eventSchema>) => void; statusChanging: boolean; statusError: string | undefined; onChangeStatus: (status: 'ACTIVE' | 'CLOSED') => void; onBack: () => void; onEdit: () => void }) {
  const needsDriver = event.status === 'UPCOMING' && event.assignedDriverClerkUserIds.length === 0;
  const { getToken } = useAuth();
  const heading = useRef<HTMLHeadingElement>(null);
  const tabsId = useId();
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, []);
  const [tab, setTab] = useState<'overview' | 'allocation' | 'activity' | 'drivers' | 'invoices' | 'reconciliation'>('overview');
  const [confirmClose, setConfirmClose] = useState(false);
  const auditQuery = useQuery({
    queryKey: ['reports', 'event-audit', event.id, 'details'],
    refetchInterval: event.status === 'ACTIVE' && (tab === 'overview' || tab === 'activity') ? 15_000 : false,
    queryFn: async () => apiRequest(`/reports/events/${event.id}/audit?limit=100`, tokenOrThrow(await getToken()), eventAuditResponseSchema)
  });
  const itemsQuery = useQuery({ queryKey: ['inventory', 'items', 'event-details'], queryFn: async () => apiRequest('/inventory/items?limit=100', tokenOrThrow(await getToken()), itemPageSchema) });
  const outstandingQuery = useQuery({
    queryKey: ['inventory', 'outstanding', event.id],
    refetchInterval: event.status === 'ACTIVE' ? 15_000 : false,
    queryFn: async () => apiRequest(`/inventory/events/${event.id}/outstanding`, tokenOrThrow(await getToken()), eventStockLinesSchema)
  });
  const audit = auditQuery.data?.data;
  const names = new Map([...(audit?.stock.items ?? []), ...(itemsQuery.data?.data ?? [])].map((item) => [item.id, item.name]));
  const trips = audit?.stock.trips.data ?? [];
  const correctedTrips = new Set(trips.flatMap((trip) => trip.correctsTripId ? [trip.correctsTripId] : []));
  const itemTotals = new Map<string, EventStockTotals>();
  for (const trip of trips.filter((entry) => !correctedTrips.has(entry.id))) for (const line of trip.lines) {
    const total = itemTotals.get(line.itemId) ?? { ...emptyStockTotals };
    if (trip.operation === 'LOAD') total.loaded += line.quantity;
    else total.returned += line.quantity;
    itemTotals.set(line.itemId, total);
  }
  for (const line of audit?.stock.reconciliation?.lines ?? []) {
    const total = itemTotals.get(line.itemId) ?? { ...emptyStockTotals };
    total.confirmedMissing += line.missingQuantity;
    itemTotals.set(line.itemId, total);
  }
  for (const line of outstandingQuery.data?.data ?? []) {
    const total = itemTotals.get(line.itemId) ?? { ...emptyStockTotals };
    total.stillToReturn += line.remainingToReturnQuantity;
    total.reportedMissing += line.reportedMissingQuantity;
    total.awaitingClose += line.awaitingCloseQuantity;
    itemTotals.set(line.itemId, total);
  }
  const stockProgress = [...itemTotals.values()];
  const closeDisabled = statusChanging || auditQuery.isPending || !audit?.stock.reconciliation;
  const reconciliation = audit?.stock.reconciliation;
  const closeGuidance = event.status === 'ACTIVE' && !auditQuery.isPending && !audit?.stock.reconciliation;
  const sections = [
    ['overview', 'Overview', LayoutDashboard],
    ['allocation', 'Stock allocation', Package],
    ['activity', 'Driver activity', Truck],
    ['drivers', 'Drivers', UsersRound],
    ['invoices', 'Invoices', ReceiptText],
    ['reconciliation', 'Reconciliation', ClipboardCheck]
  ] as const;
  function selectSection(section: typeof tab, focus = false) {
    setTab(section);
    const trigger = document.getElementById(`${tabsId}-tab-${section}`);
    const strip = trigger?.parentElement;
    if (!trigger || !strip) return;
    if (focus) {
      trigger.focus({ preventScroll: true });
      strip.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    if (strip.scrollWidth <= strip.clientWidth) return;

    const tabBounds = trigger.getBoundingClientRect();
    const stripBounds = strip.getBoundingClientRect();
    const offset = tabBounds.left + tabBounds.width / 2 - (stripBounds.left + stripBounds.width / 2);
    strip.scrollTo({ left: strip.scrollLeft + offset });
  }
  return <div className="dashboard-grid event-detail-page">
    <nav className="event-breadcrumb" aria-label="Breadcrumb">
      <ol>
        <li><button type="button" aria-label="All events" onClick={onBack}>Events</button></li>
        <li aria-hidden="true"><ChevronRight size={14} /></li>
        <li aria-current="page">{event.name}</li>
      </ol>
    </nav>
    <section className="event-detail-hero" aria-labelledby="event-detail-heading">
      <div className="event-detail-title">
        <span className={`status-badge ${event.status.toLowerCase()}`}>{labels[event.status]}</span>
        <h1 id="event-detail-heading" ref={heading} tabIndex={-1}>{event.name}</h1>
      </div>
      <div className="event-detail-edit">
        <EventEditButton label="Edit event" variant="outline" disabled={event.status !== 'UPCOMING'} onClick={onEdit} />
      </div>
      <ul className="event-detail-meta">
        <li><CalendarDays aria-hidden="true" size={16} /><time dateTime={event.startsAt}>{dateTime(event.startsAt)}</time></li>
        <li><MapPin aria-hidden="true" size={16} /><span>{event.location}</span></li>
        <li><UsersRound aria-hidden="true" size={16} /><span>Assigned drivers: {event.assignedDriverClerkUserIds.map((id) => driverNames.get(id) ?? id).join(', ') || 'None'}</span></li>
      </ul>
      {event.status !== 'CLOSED' && <div className="event-detail-actions">
        {event.status === 'UPCOMING' && <EventActionTooltip label={needsDriver ? 'Assign a driver before activating' : 'Make this event active'} disabled={statusChanging || needsDriver}>
          <Button className="event-status-action" disabled={statusChanging || needsDriver}
            aria-describedby={needsDriver ? 'event-activation-driver-guidance' : undefined} aria-busy={statusChanging}
            onClick={() => onChangeStatus('ACTIVE')}>
            {statusChanging ? <Spinner /> : <CirclePlay aria-hidden="true" size={18} />}
            {statusChanging ? 'Starting?' : 'Make active'}
          </Button>
        </EventActionTooltip>}
        {event.status === 'ACTIVE' && <EventActionTooltip label={closeDisabled && !statusChanging ? 'Finalize reconciliation to enable closing' : 'Close this event'} disabled={closeDisabled}>
          <Button className="event-status-action button-danger" disabled={closeDisabled} aria-busy={statusChanging} onClick={() => setConfirmClose(true)}>
            {statusChanging && <Spinner />}{statusChanging ? 'Closing?' : 'Close event'}
          </Button>
        </EventActionTooltip>}
      </div>}
      {(needsDriver || statusError || closeGuidance) && <div className="event-detail-notices">
        {needsDriver && <p id="event-activation-driver-guidance" className="muted">Assign at least one driver in the Drivers tab to make this event active.</p>}
        {statusError && <p className="error-message" role="alert">{statusError}</p>}
        {closeGuidance && (auditQuery.isError
          ? <p className="error-message">Could not verify event closeout: {auditQuery.error.message}</p>
          : <p className="muted">Close event becomes available after you finalize reconciliation in the Reconciliation tab.</p>)}
      </div>}
    </section>
    <div className="event-detail-tabs" role="tablist" aria-label="Event details sections">
      {sections.map(([section, label, Icon], index) => <button key={section} type="button" role="tab"
        id={`${tabsId}-tab-${section}`} aria-controls={`${tabsId}-panel-${section}`} aria-selected={tab === section} tabIndex={tab === section ? 0 : -1}
        onClick={() => selectSection(section)} onKeyDown={(event) => {
          const last = sections.length - 1;
          const target = event.key === 'ArrowLeft' ? (index + last) % sections.length
            : event.key === 'ArrowRight' ? (index + 1) % sections.length
              : event.key === 'Home' ? 0 : event.key === 'End' ? last : -1;
          const next = sections[target]?.[0];
          if (!next) return;
          event.preventDefault();
          selectSection(next, true);
        }}>
        <Icon aria-hidden="true" size={16} />{label}
      </button>)}
    </div>
    {sections.filter(([section]) => section !== tab).map(([section]) => <div key={section} hidden role="tabpanel"
      id={`${tabsId}-panel-${section}`} aria-labelledby={`${tabsId}-tab-${section}`} />)}
    <div className="event-detail-panel" role="tabpanel" tabIndex={0}
      id={`${tabsId}-panel-${tab}`} aria-labelledby={`${tabsId}-tab-${tab}`}>
    {tab === 'allocation' && <AdminEventStockAllocation key={event.id} eventId={event.id} eventName={event.name} eventStartsAt={event.startsAt} readOnly={event.status === 'CLOSED' || Boolean(audit?.stock.reconciliation)} />}
    {tab === 'overview' && <>
      <section className="metric-grid event-detail-metrics">
        <Metric label="Items loaded" value={String(stockProgress.reduce((sum, total) => sum + total.loaded, 0))} detail="Units sent out with drivers" />
        <Metric label="Still to return" value={outstandingQuery.isSuccess ? String(stockProgress.reduce((sum, total) => sum + total.stillToReturn, 0)) : '—'} detail={outstandingQuery.isSuccess ? `${stockProgress.reduce((sum, total) => sum + total.reportedMissing, 0)} reported missing` : 'Waiting for stock status'} />
        <Metric label="Returns awaiting close" value={outstandingQuery.isSuccess ? String(stockProgress.reduce((sum, total) => sum + total.awaitingClose, 0)) : '—'} detail="Available after event close" />
        <article className="metric-card event-closeout">
          <p className="metric-label"><ClipboardCheck size={15} aria-hidden="true" />Closeout</p>
          <p className="metric-value">{event.status === 'CLOSED' ? 'Closed' : reconciliation ? 'Ready to close' : auditQuery.isError ? 'Unavailable' : auditQuery.isPending ? 'Checking…' : 'Awaiting review'}</p>
          <p className="metric-detail">{event.status === 'CLOSED'
            ? 'Returned stock is available again and driver trips have ended.'
            : reconciliation ? 'Stock review is complete. Close the event to release returned stock.'
              : 'Review driver returns and confirm any missing items in Reconciliation before closing.'}</p>
          {reconciliation && <p className="metric-detail">Reviewed <time dateTime={reconciliation.createdAt}>{dateTime(reconciliation.createdAt)}</time></p>}
          {event.status !== 'CLOSED' && !reconciliation && <button className="text-button event-closeout-link" type="button" onClick={() => selectSection('reconciliation', true)}>
            Reconciliation <ChevronRight size={14} aria-hidden="true" />
          </button>}
        </article>
      </section>
      <section className="panel event-stock-summary" aria-label="Event Stock Summary">
        <div className="panel-heading"><div><p className="eyebrow">EVENT STOCK SUMMARY</p><h2>Items used for this event</h2><p className="muted">Totals update as drivers record loads and returns.</p></div></div>
        {auditQuery.isPending || outstandingQuery.isPending ? <>
          <LoadingState label="Loading event stock" className="event-stock-mobile" />
          <LoadingState label="Loading event stock" layout="table" className="event-stock-desktop" />
        </> : auditQuery.isError || outstandingQuery.isError ? <ErrorState title="Could not load event stock"
          message={auditQuery.error?.message ?? outstandingQuery.error?.message ?? 'Try loading the stock summary again.'}
          onRetry={() => void Promise.all([auditQuery.refetch(), outstandingQuery.refetch()])}
          retrying={auditQuery.isFetching || outstandingQuery.isFetching} />
          : itemTotals.size === 0 ? <EmptyState centered title="No items have been recorded for this event yet." />
            : <EventStockItems totals={itemTotals} names={names} />}
      </section>
    </>}
    {tab === 'activity' && <section className="panel"><div className="panel-heading"><div><p className="eyebrow">DRIVER ACTIVITY</p><h2>Loads and returns</h2><p className="muted">Driver updates and corrections recorded for this event.</p></div></div>
      {auditQuery.isPending ? <LoadingState label="Loading event history" /> : auditQuery.isError ? <p className="error-message" role="alert">{auditQuery.error.message}</p> : !trips.length ? <EmptyState centered title="No trips recorded for this event yet." /> : <div className="event-trip-list">{[...trips].reverse().map((trip) => <details className="event-trip" key={trip.id}>
        <summary>
          <span className={`event-trip-icon ${trip.operation.toLowerCase()}`}>
            {trip.operation === 'LOAD' ? <ArrowUpFromLine size={17} aria-hidden="true" /> : <ArrowDownToLine size={17} aria-hidden="true" />}
          </span>
          <span className="event-trip-summary"><strong>{trip.operation === 'LOAD' ? 'Loaded items' : 'Returned items'}</strong>
            <small>{trip.actorDisplayName ?? 'Name unavailable'} ? {trip.lines.length} {trip.lines.length === 1 ? 'item' : 'items'}</small>
            <time dateTime={trip.createdAt}>{dateTime(trip.createdAt)}</time>
          </span>
          {trip.correctsTripId && <span className="driver-correction-tag">Correction</span>}
          <ChevronDown className="event-trip-chevron" size={17} aria-hidden="true" />
        </summary>
        <div className="event-trip-content">
          <ul>{trip.lines.map((line) => <li key={line.itemId}>
            <strong>{names.get(line.itemId) ?? line.itemId}</strong>
            <span>{line.quantity} {trip.operation === 'LOAD' ? 'loaded' : 'returned'}</span>
            {line.damagedQuantity > 0 && <small>{line.damagedQuantity} damaged {trip.damageApprovalStatus === 'PENDING' ? '? awaiting review' : '? approved'}</small>}
            {line.missingQuantity > 0 && <small>{line.missingQuantity} reported missing</small>}
          </li>)}</ul>
          {trip.correctionReason && <p className="muted">Correction reason: {trip.correctionReason}</p>}
        </div>
      </details>)}</div>}
    </section>}
    {tab === 'drivers' && <EventDriverAssignments event={event} driverNames={driverNames} drivers={drivers} assigning={assigning} error={assignmentError} onAssign={onAssign} onEventUpdated={onEventUpdated} />}
    {tab === 'invoices' && <AdminEventInvoices eventId={event.id} eventName={event.name} />}
    {tab === 'reconciliation' && <AdminEventReconciliation key={event.id} eventId={event.id} finalized={Boolean(audit?.stock.reconciliation)} />}
    </div>
    {confirmClose && <Modal title="Close this event?" onClose={() => setConfirmClose(false)}><p>Closing releases returned items into available stock and ends driver trip recording.</p><div className="modal-actions"><button className="button button-secondary" type="button" onClick={() => setConfirmClose(false)}>Keep active</button><button className="button button-danger" type="button" disabled={statusChanging} onClick={() => { setConfirmClose(false); onChangeStatus('CLOSED'); }}>Close event</button></div></Modal>}
  </div>;
}

function EventActionTooltip({ label, disabled, children }: { label: string; disabled: boolean; children: ReactElement }) {
  return <Tooltip label={label}>{disabled
    ? <span className="event-disabled-tooltip" tabIndex={0} aria-label={label}>{children}</span>
    : children}
  </Tooltip>;
}

function EventEditButton({ label, disabled, onClick, variant = 'ghost' }: { label: string; disabled: boolean; onClick: () => void; variant?: 'ghost' | 'outline' }) {
  return <EventActionTooltip label={disabled ? 'Only upcoming events can be edited' : 'Edit event'} disabled={disabled}>
    <Button variant={variant} size="icon" aria-label={label} disabled={disabled} onClick={onClick}>
      <Pencil aria-hidden="true" size={16} />
    </Button>
  </EventActionTooltip>;
}

function EventCard({ event, driverNames, drivers, assigning, onAssign, onOpen, onEdit, onDelete }: {
  event: z.infer<typeof eventSchema>; driverNames: Map<string, string>; drivers: z.infer<typeof driversSchema>['data'];
  assigning: boolean; onAssign: (id: string) => void; onOpen: () => void; onEdit: () => void; onDelete: () => void
}) {
  const [query, setQuery] = useState('');
  const [driverId, setDriverId] = useState('');
  const [assignOpen, setAssignOpen] = useState(false);
  const assignId = useId();
  const assigned = new Set(event.assignedDriverClerkUserIds);
  const choices = drivers.filter((driver) => !assigned.has(driver.clerkUserId) && `${driver.displayName} ${driver.emailAddress ?? ''}`.toLowerCase().includes(query.toLowerCase()));
  const assignmentLabel = assignOpen ? 'Hide driver assignment' : 'Assign driver';
  return <article className="managed-event-card">
    <div className="managed-event-heading">
      <div>
        <span className={`status-badge ${event.status.toLowerCase()}`}>{labels[event.status]}</span>
        <h2><button className="managed-event-open" id={`event-card-${event.id}`} type="button" onClick={onOpen}>{event.name}</button></h2>
      </div>
      <div className="managed-event-actions">
        {event.status !== 'CLOSED' && <Tooltip label={assignmentLabel}>
          <Button variant="ghost" size="icon" aria-label={`${assignmentLabel} for ${event.name}`} aria-expanded={assignOpen} aria-controls={assignOpen ? assignId : undefined}
            onClick={() => setAssignOpen((open) => !open)}><UserRoundPlus aria-hidden="true" size={17} /></Button>
        </Tooltip>}
        <EventEditButton label={`Edit ${event.name}`} disabled={event.status !== 'UPCOMING'} onClick={onEdit} />
        <Tooltip label="Delete event"><Button className="event-delete-action" variant="ghost" size="icon" aria-label={`Delete ${event.name}`} onClick={onDelete}><Trash2 aria-hidden="true" size={16} /></Button></Tooltip>
      </div>
    </div>
    <div className="managed-event-metadata">
      <span><CalendarDays aria-hidden="true" size={15} /><time dateTime={event.startsAt}>{dateTime(event.startsAt)}</time></span>
      <span><MapPin aria-hidden="true" size={15} />{event.location}</span>
      <span><UsersRound aria-hidden="true" size={15} />{assigned.size ? `Drivers: ${event.assignedDriverClerkUserIds.map((id) => driverNames.get(id) ?? id).join(', ')}` : 'No drivers assigned'}</span>
    </div>
    {event.status !== 'CLOSED' && assignOpen && <form id={assignId} className="event-assign-form managed-event-assign" onSubmit={(formEvent) => {
      formEvent.preventDefault();
      if (driverId && choices.some((driver) => driver.clerkUserId === driverId)) onAssign(driverId);
    }}>
      <label>Search drivers<input type="search" value={query} onChange={(searchEvent) => { setQuery(searchEvent.target.value); setDriverId(''); }} placeholder="Name or email" /></label>
      <label>Driver<select value={driverId} onChange={(driverEvent) => setDriverId(driverEvent.target.value)}><option value="">Select driver</option>
        {choices.map((driver) => <option key={driver.clerkUserId} value={driver.clerkUserId}>{driver.displayName}{driver.emailAddress ? ` · ${driver.emailAddress}` : ''}</option>)}
      </select></label>
      <Button disabled={assigning || !choices.some((driver) => driver.clerkUserId === driverId)} type="submit" aria-busy={assigning}>{assigning && <Spinner />}{assigning ? 'Assigning…' : 'Assign'}</Button>
    </form>}
  </article>;
}

function EventDriverAssignments({ event, driverNames, drivers, assigning, error, onAssign, onEventUpdated }: {
  event: z.infer<typeof eventSchema>;
  driverNames: Map<string, string>;
  drivers: z.infer<typeof driversSchema>['data'];
  assigning: boolean;
  error: string | undefined;
  onAssign: (clerkUserId: string) => void;
  onEventUpdated: (event: z.infer<typeof eventSchema>) => void;
}) {
  const { getToken } = useAuth();
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [driverId, setDriverId] = useState('');
  const [driverToRemove, setDriverToRemove] = useState<string | null>(null);
  const removeDriver = useMutation({
    mutationFn: async (clerkUserId: string) => apiRequest(
      `/events/${event.id}/drivers/${encodeURIComponent(clerkUserId)}`,
      tokenOrThrow(await getToken()), eventResponseSchema, { method: 'DELETE' }
    ),
    onSuccess: async ({ data }) => {
      onEventUpdated(data);
      await client.invalidateQueries({ queryKey: ['events'] });
      setDriverToRemove(null);
      toast.success('Driver removed.');
    }
  });
  const closeRemoval = () => { if (!removeDriver.isPending) setDriverToRemove(null); };
  const assigned = new Set(event.assignedDriverClerkUserIds);
  const choices = drivers.filter((driver) => !assigned.has(driver.clerkUserId) && `${driver.displayName} ${driver.emailAddress ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="panel">
    <div className="panel-heading event-driver-heading"><div><h2>Assigned drivers</h2><p className="muted">Assigned drivers can see this event in their driver app.</p></div>
      <span className="event-driver-count"><UsersRound size={15} aria-hidden="true" />{assigned.size}</span>
    </div>
    {event.assignedDriverClerkUserIds.length ? <ul className="event-driver-list">
      {event.assignedDriverClerkUserIds.map((id) => {
        const name = driverNames.get(id) ?? id;
        const email = drivers.find((driver) => driver.clerkUserId === id)?.emailAddress;
        return <li key={id}><span className="event-driver-avatar"><UsersRound size={17} aria-hidden="true" /></span>
          <span className="event-driver-name"><strong>{name}</strong>{email && <small>{email}</small>}</span>
          {event.status === 'UPCOMING'
          ? <Tooltip label={`Remove ${name}`}><Button className="event-delete-action" variant="ghost" size="icon" aria-label={`Remove ${name}`} disabled={assigning || removeDriver.isPending} onClick={() => { removeDriver.reset(); setDriverToRemove(id); }}><UserRoundMinus size={17} aria-hidden="true" /></Button></Tooltip>
          : <span className="status-badge active">Assigned</span>}
        </li>;
      })}
    </ul> : <EmptyState centered title="No drivers are assigned to this event yet." />}
    {driverToRemove && <Modal title="Remove this driver?" onClose={closeRemoval}>
      <p>{driverNames.get(driverToRemove) ?? driverToRemove} will lose access to this event.</p>
      {removeDriver.isError && <p className="error-message" role="alert">{removeDriver.error.message}</p>}
      <div className="modal-actions">
        <button className="button button-secondary" type="button" disabled={removeDriver.isPending} onClick={closeRemoval}>Cancel</button>
        <button className="button button-danger" type="button" disabled={event.status !== 'UPCOMING' || removeDriver.isPending} aria-busy={removeDriver.isPending} onClick={() => removeDriver.mutate(driverToRemove)}>{removeDriver.isPending && <Spinner />}{removeDriver.isPending ? 'Removing…' : 'Remove driver'}</button>
      </div>
    </Modal>}
    {event.status === 'CLOSED' ? <p className="muted">This event is closed, so driver assignments can no longer be changed.</p> : <form className="event-assign-form event-detail-assign-form" onSubmit={(submitEvent) => { submitEvent.preventDefault(); if (driverId) { onAssign(driverId); setDriverId(''); setSearch(''); } }}>
      <h3>Assign a driver</h3>
      <label>Search drivers<input type="search" value={search} onChange={(changeEvent) => { setSearch(changeEvent.target.value); setDriverId(''); }} placeholder="Name or email" /></label>
      <label>Driver<select value={driverId} onChange={(changeEvent) => setDriverId(changeEvent.target.value)} required><option value="">Select driver</option>{choices.map((driver) => <option key={driver.clerkUserId} value={driver.clerkUserId}>{driver.displayName}{driver.emailAddress ? ` · ${driver.emailAddress}` : ''}</option>)}</select></label>
      <button className="button button-small" type="submit" disabled={!driverId || assigning || removeDriver.isPending} aria-busy={assigning}>{assigning ? <Spinner /> : <UserRoundPlus size={16} aria-hidden="true" />}{assigning ? 'Assigning…' : 'Assign driver'}</button>
      {drivers.length === 0 && <p className="muted">No driver accounts are available. Add or enable a driver in User Management first.</p>}
      {error && <p className="error-message" role="alert">{error}</p>}
    </form>}
  </section>;
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) { return <article className="metric-card"><p className="metric-label">{label}</p><p className="metric-value">{value}</p><p className="metric-detail">{detail}</p></article>; }
