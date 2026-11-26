import { CircleAlert, Inbox, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button, Skeleton } from './ui.js';

export function LoadingState({ label, layout = 'list' }: { label: string; layout?: 'list' | 'metrics' }) {
  return <div className="grid gap-3 py-3" role="status">
    <p className="m-0 text-sm font-medium text-muted-foreground">{label}</p>
    {layout === 'metrics' ? <div className="metric-grid">
      {Array.from({ length: 5 }, (_, index) => <div key={index} className="metric-card grid gap-3">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-3 w-2/3" />
      </div>)}
    </div> : <div className="grid divide-y divide-border">
      {Array.from({ length: 3 }, (_, index) => <div key={index} className="flex items-center justify-between gap-3 py-2.5"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-14" /></div>)}
    </div>}
  </div>;
}

export function EmptyState({ title, message, action }: { title: string; message?: string; action?: ReactNode }) {
  return <div className="flex items-start gap-3 py-4">
    <Inbox aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
    <div><p className="m-0 text-sm font-semibold">{title}</p>{message && <p className="mt-1 mb-0 text-sm text-muted-foreground">{message}</p>}{action && <div className="mt-3">{action}</div>}</div>
  </div>;
}

export function ErrorState({ title, message, onRetry, retrying = false }: { title: string; message?: string; onRetry: () => void; retrying?: boolean }) {
  return <div className="flex flex-wrap items-start gap-3 py-3 text-destructive">
    <div role="alert" className="flex min-w-0 flex-1 basis-56 items-start gap-3">
      <CircleAlert aria-hidden="true" className="size-5 shrink-0" />
      <div><p className="m-0 text-sm font-semibold">{title}</p>{message && <p className="mt-1 mb-0 text-sm">{message}</p>}</div>
    </div>
    <Button variant="outline" onClick={onRetry} disabled={retrying}><RefreshCw aria-hidden="true" className="size-4" />{retrying ? 'Retrying…' : 'Try again'}</Button>
  </div>;
}
