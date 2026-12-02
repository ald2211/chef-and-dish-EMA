import { CircleAlert, Inbox, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button, Skeleton } from './ui.js';

export function LoadingState({ label, layout = 'list', count = 3, className = '' }: {
  label: string; layout?: 'list' | 'table' | 'cards' | 'metrics'; count?: number; className?: string
}) {
  const card = layout === 'metrics' || layout === 'cards';
  return <div className={`loading-state loading-${layout} ${className}`} role="status">
    <span className="sr-only">{label}</span>
    {Array.from({ length: count }, (_, index) => card ? <div key={index} aria-hidden="true" className={layout === 'metrics' ? 'metric-card skeleton-metric' : 'skeleton-card'}>
      <Skeleton className="skeleton-label" />
      <Skeleton className="skeleton-title" />
      <Skeleton className="skeleton-description" />
    </div> : <div key={index} aria-hidden="true" className="skeleton-row">
      <div className="skeleton-row-label"><Skeleton /><Skeleton className="skeleton-description" /></div>
      <Skeleton className="skeleton-cell" />
      {layout === 'table' && <><Skeleton className="skeleton-cell" /><Skeleton className="skeleton-cell" /></>}
    </div>)}
  </div>;
}

export function EmptyState({ title, message, action, centered = false }: { title: string; message?: string; action?: ReactNode; centered?: boolean }) {
  return <div className={centered ? 'data-empty data-empty-centered' : 'data-empty'}>
    <Inbox aria-hidden="true" size={20} />
    <div><p>{title}</p>{message && <p className="muted">{message}</p>}{action && <div className="data-state-action">{action}</div>}</div>
  </div>;
}

export function ErrorState({ title, message, onRetry, retrying = false }: { title: string; message?: string; onRetry: () => void; retrying?: boolean }) {
  return <div className="data-error">
    <div role="alert">
      <CircleAlert aria-hidden="true" size={20} />
      <div><p>{title}</p>{message && <p className="muted">{message}</p>}</div>
    </div>
    <Button variant="outline" onClick={onRetry} disabled={retrying}><RefreshCw aria-hidden="true" size={16} />{retrying ? 'Retrying…' : 'Try again'}</Button>
  </div>;
}
