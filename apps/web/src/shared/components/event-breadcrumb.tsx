import { ChevronRight } from 'lucide-react';

// shadcn/ui breadcrumb structure for the event workspace's in-page navigation.
export function EventBreadcrumb({ eventName, onBack, disabled = false }: {
  eventName: string; onBack: () => void; disabled?: boolean
}) {
  return <nav className="event-breadcrumb" aria-label="Breadcrumb">
    <ol>
      <li><button type="button" aria-label="All events" onClick={onBack} disabled={disabled}>Events</button></li>
      <li aria-hidden="true"><ChevronRight size={14} /></li>
      <li aria-current="page">{eventName}</li>
    </ol>
  </nav>;
}
