import { useId, useRef, useState, type FormEvent } from 'react';
import { CalendarDays } from 'lucide-react';
import { z } from 'zod';
import { ModalCloseButton } from '../../shared/components/modal.js';
import { Tooltip } from '../../shared/components/tooltip.js';
import { Button, Input } from '../../shared/components/ui.js';

export interface EventDateRange {
  from: string;
  to: string;
}

const optionalDate = z.union([z.literal(''), z.iso.date()]);
const dateRangeSchema = z.object({ from: optionalDate, to: optionalDate }).strict()
  .refine(({ from, to }) => !from || !to || from <= to, { path: ['to'], message: 'End date must be on or after the start date.' });

export function formatEventDateRange({ from, to }: EventDateRange): string {
  const display = (day: string) => day.split('-').reverse().join('/');
  if (from && to) return from === to ? display(from) : `${display(from)} – ${display(to)}`;
  return from ? `From ${display(from)}` : `Through ${display(to)}`;
}

export function EventDateFilter({ value, onChange }: { value: EventDateRange; onChange: (range: EventDateRange) => void }) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState('');
  const active = Boolean(value.from || value.to);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = dateRangeSchema.safeParse(draft);
    if (!result.success) {
      setError(result.error.issues[0]?.message ?? 'Enter a valid date range.');
      return;
    }
    onChange(result.data);
    dialog.current?.close();
  }

  return <>
    <Tooltip label="Filter by date">
      <Button className="event-date-filter" variant="outline" size="icon" aria-label="Filter by date"
        aria-haspopup="dialog" aria-controls={id} data-filtered={active || undefined} onClick={() => {
          setDraft(value);
          setError('');
          dialog.current?.showModal();
        }}>
        <CalendarDays size={18} aria-hidden="true" />
      </Button>
    </Tooltip>
    <dialog ref={dialog} id={id} className="modal-card event-date-filter-dialog" aria-labelledby={`${id}-title`}>
      <div className="modal-heading">
        <h2 id={`${id}-title`}>Filter by date</h2>
        <ModalCloseButton onClick={() => dialog.current?.close()} />
      </div>
      <form onSubmit={apply}>
        <p className="muted">Filter by scheduled start date in India time. Enter either date or both.</p>
        <div className="event-date-filter-fields">
          {(['from', 'to'] as const).map((field) => <label key={field}>
            {field === 'from' ? 'From date' : 'To date'}
            <Input type="date" aria-invalid={field === 'to' && error ? true : undefined}
              aria-describedby={field === 'to' && error ? `${id}-error` : undefined}
              value={draft[field]} max="9999-12-31" onChange={(event) => {
                const date = event.currentTarget.value;
                setDraft((current) => ({ ...current, [field]: date }));
                setError('');
              }} />
          </label>)}
        </div>
        {error && <p className="event-form-error" id={`${id}-error`} role="alert">{error}</p>}
        <div className="modal-actions">
          <Button variant="outline" onClick={() => dialog.current?.close()}>Cancel</Button>
          <Button type="submit">Apply filter</Button>
        </div>
      </form>
    </dialog>
  </>;
}
