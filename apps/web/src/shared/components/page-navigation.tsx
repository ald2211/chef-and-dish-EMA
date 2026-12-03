import { ChevronLeft, ChevronRight, ChevronsLeft } from 'lucide-react';
import { Button, Spinner } from './ui.js';

export function PageNavigation({ label, index, hasNext, busy = false, loadingNext = false, onFirst, onPrevious, onNext }: {
  label: string; index: number; hasNext: boolean; busy?: boolean; loadingNext?: boolean;
  onFirst: () => void; onPrevious: () => void; onNext: () => void
}) {
  if (index === 0 && !hasNext) return null;
  return <nav className="event-pagination workspace-pagination" aria-label={label}>
    <Button variant="ghost" size="icon" aria-label="First page" disabled={index === 0 || busy} onClick={onFirst}><ChevronsLeft size={17} aria-hidden="true" /></Button>
    <Button variant="ghost" size="icon" aria-label="Previous page" disabled={index === 0 || busy} onClick={onPrevious}><ChevronLeft size={17} aria-hidden="true" /></Button>
    <span aria-current="page" aria-label={`Page ${index + 1}`}>{index + 1}</span>
    <Button variant="ghost" size="icon" aria-label="Next page" disabled={!hasNext || busy} onClick={onNext}>
      {loadingNext ? <Spinner /> : <ChevronRight size={17} aria-hidden="true" />}
    </Button>
  </nav>;
}
