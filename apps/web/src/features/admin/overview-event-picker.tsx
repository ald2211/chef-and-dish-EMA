import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@clerk/react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { apiRequest, eventCursorPageSchema, type EventSummary } from '../../shared/api.js';
import { SearchablePicker } from '../../shared/components/searchable-picker.js';
import { Tooltip } from '../../shared/components/tooltip.js';
import { Button, Input, Spinner } from '../../shared/components/ui.js';

const pageSize = 50;
const searchDelayMs = 300;

export function OverviewEventPicker({ value, onChange }: {
  value: EventSummary | null; onChange: (event: EventSummary | null) => void
}) {
  return <AdminEventPicker value={value?.id ?? ''} valueName={value?.name} onChange={onChange}
    className="overview-event-picker" label="Choose event" listLabel="Events" searchLabel="Search events" clearLabel="All events" showDate />;
}

export function AdminEventPicker({
  value, valueName, onChange, label, listLabel, searchLabel, clearLabel, className, disabled = false, showDate = false
}: {
  value: string; valueName: string | undefined; onChange: (event: EventSummary | null) => void;
  label: string; listLabel: string; searchLabel: string; clearLabel: string; className: string;
  disabled?: boolean; showDate?: boolean
}) {
  const { getToken } = useAuth();
  const dateInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [search, setSearch] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const term = search.trim();
  const waitingForSearch = term !== searchTerm;
  useEffect(() => {
    if (!open || !waitingForSearch) return;
    const timer = window.setTimeout(() => setSearchTerm(term), searchDelayMs);
    return () => window.clearTimeout(timer);
  }, [open, term, waitingForSearch]);

  const query = useInfiniteQuery({
    queryKey: ['events', 'overview-picker', searchTerm, date],
    enabled: open && !waitingForSearch,
    initialPageParam: '',
    staleTime: 60_000,
    queryFn: async ({ pageParam, signal }) => {
      const token = await getToken();
      if (!token) throw new Error('Your session expired. Please sign in again.');
      const params = new URLSearchParams({ limit: String(pageSize) });
      if (searchTerm) { params.set('search', searchTerm); params.set('searchBy', 'name'); }
      if (date) { params.set('from', date); params.set('to', date); }
      if (pageParam) params.set('after', pageParam);
      return apiRequest(`/events/manage?${params}`, token, eventCursorPageSchema, { signal });
    },
    getNextPageParam: (page) => page.pagination.nextCursor ?? undefined
  });
  const events = waitingForSearch ? [] : query.data?.pages.flatMap((page) => page.data) ?? [];
  const pending = open && (waitingForSearch || query.isPending);
  const failed = !pending && query.isError && !query.data;
  const unfiltered = !term && !date;
  const canLoadMore = open && Boolean(query.hasNextPage) && !query.isFetching && !pending;
  function loadMore() {
    if (canLoadMore) void query.fetchNextPage({ cancelRefetch: false });
  }

  return <SearchablePicker className={className} disabled={disabled} options={unfiltered ? [{ id: '', name: clearLabel }, ...events] : events}
    value={value} onChange={(id) => {
      if (!id) onChange(null);
      else {
        const event = events.find((option) => option.id === id);
        if (event) onChange(event);
      }
    }}
    label={label} listLabel={listLabel} searchLabel={searchLabel}
    placeholder={valueName ?? (value ? `Event ${value.slice(-6)}` : clearLabel)}
    noMatches={date && !term ? 'No events scheduled for this date.' : 'No events match your search.'}
    remote={{
      resultKey: `${date}:${searchTerm}`,
      search,
      searchMaxLength: 100,
      onSearchChange: (text) => {
        setSearch(text);
        if (!text.trim()) setSearchTerm('');
      },
      onOpenChange: setOpen,
      busy: pending || query.isFetchingNextPage,
      showEmpty: !pending && !failed,
      onNearEnd: () => { if (!query.isFetchNextPageError) loadMore(); },
      footer: pending ? <p className="searchable-picker-empty" role="status">Loading events…</p>
        : failed ? <div className="overview-event-picker-footer">
          <p role="alert">Could not load events.</p>
          <Button variant="ghost" onClick={() => void query.refetch()}>Try again</Button>
        </div>
        : query.hasNextPage || (query.data?.pages.length ?? 0) > 1 ? <div className="overview-event-picker-footer">
          <Button variant="ghost" aria-disabled={!canLoadMore} aria-busy={query.isFetchingNextPage} onClick={loadMore}>
            {query.isFetchingNextPage ? <><Spinner />Loading events…</> : query.isFetchNextPageError
              ? 'Retry loading events' : query.hasNextPage ? 'Load more events' : 'All matching events loaded'}
          </Button>
        </div> : undefined
    }}
    filters={showDate && <div className="overview-event-date">
      <Input ref={dateInput} type="date" aria-label="Filter events by date" max="9999-12-31"
        value={date} onChange={(event) => setDate(event.currentTarget.value)} />
      {date && <Tooltip label="Clear date filter"><Button variant="ghost" size="icon" aria-label="Clear date filter" onClick={() => {
        setDate('');
        dateInput.current?.focus();
      }}><X size={15} aria-hidden="true" /></Button></Tooltip>}
    </div>}
    {...(unfiltered && events.length === 0 && { emptyMessage: 'No events are available yet.' })} />;
}
