import type { ReactNode } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, ChevronDown } from 'lucide-react';
import type { z } from 'zod';
import type { tripListSchema } from '../../shared/api.js';

type Trip = z.infer<typeof tripListSchema>['data'][number];

export function EventTripEntry({ trip, dateLabel, itemName, showDamageReview = false, children }: {
  trip: Trip; dateLabel: string; itemName: (id: string) => string; showDamageReview?: boolean; children?: ReactNode
}) {
  const isLoad = trip.operation === 'LOAD';
  const Icon = isLoad ? ArrowUpFromLine : ArrowDownToLine;
  return <details className="event-trip">
    <summary>
      <span className={`event-trip-icon ${trip.operation.toLowerCase()}`}><Icon size={17} aria-hidden="true" /></span>
      <span className="event-trip-summary">
        <strong>{isLoad ? 'Loaded items' : 'Returned items'}</strong>
        <small><span>Recorded by {trip.actorDisplayName ?? 'Name unavailable'}</span> · {trip.lines.length} {trip.lines.length === 1 ? 'item' : 'items'}</small>
        <time dateTime={trip.createdAt}>{dateLabel}</time>
      </span>
      {trip.correctsTripId && <span className="driver-correction-tag">Correction</span>}
      <ChevronDown className="event-trip-chevron" size={17} aria-hidden="true" />
    </summary>
    <div className="event-trip-content">
      <ul>{trip.lines.map((line) => <li key={line.itemId}>
        <strong>{itemName(line.itemId)}</strong>
        <span>{line.quantity} {isLoad ? 'loaded' : 'returned'}</span>
        {line.damagedQuantity > 0 && <small>{line.damagedQuantity} damaged{showDamageReview && (trip.damageApprovalStatus === 'PENDING' ? ' · awaiting review' : ' · approved')}</small>}
        {line.missingQuantity > 0 && <small>{line.missingQuantity} reported missing</small>}
      </li>)}</ul>
      {trip.correctionReason && <p className="muted">Correction reason: {trip.correctionReason}</p>}
      {children}
    </div>
  </details>;
}
