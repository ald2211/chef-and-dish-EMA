import type { EventSummary } from '../../shared/api.js';
import { SearchablePicker } from '../../shared/components/searchable-picker.js';

export function OverviewEventPicker({ events, value, loading, onChange }: {
  events: EventSummary[]; value: string; loading: boolean; onChange: (id: string) => void
}) {
  return <SearchablePicker className="overview-event-picker" options={loading ? [] : [{ id: '', name: 'All events' }, ...events]} value={value} onChange={onChange}
    label="Choose event" listLabel="Events" searchLabel="Search events" placeholder={loading ? 'Loading events…' : 'All events'}
    noMatches="No events match your search." disabled={loading}
    {...(events.length === 0 && { emptyMessage: 'No events are available yet.' })} />;
}
