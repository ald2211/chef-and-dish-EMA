import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import type { EventSummary } from '../../shared/api.js';

export function OverviewEventPicker({ events, value, loading, onChange }: {
  events: EventSummary[]; value: string; loading: boolean; onChange: (id: string) => void
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const field = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const listId = `${id}-events`;
  const options = [{ id: '', name: 'All events' }, ...events];
  const selected = options.find((option) => option.id === value);
  const term = search.trim().toLocaleLowerCase();
  const matches = options.filter(({ name }) => name.toLocaleLowerCase().includes(term));
  const activeOption = open && matches[activeIndex] ? `${listId}-${activeIndex}` : undefined;

  useEffect(() => {
    if (!open) return;
    input.current?.focus({ preventScroll: true });
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !field.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  useEffect(() => {
    if (activeOption) list.current?.children[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeOption, activeIndex]);

  function show() {
    setSearch('');
    setActiveIndex(-1);
    setOpen(true);
  }

  function select(eventId: string) {
    if (eventId !== value) onChange(eventId);
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function handleSearchKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || matches.length === 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const last = matches.length - 1;
      setActiveIndex((current) => event.key === 'ArrowDown' ? current >= last ? 0 : current + 1 : current <= 0 ? last : current - 1);
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const match = matches[Math.max(0, activeIndex)];
      if (match) select(match.id);
    }
  }

  return <div ref={field} className="overview-event-picker" onBlur={(event) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={(event) => {
    if (open && event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    }
  }}>
    <span className="overview-event-label" id={`${id}-label`}>Choose event</span>
    <button ref={trigger} type="button" className="overview-event-trigger" disabled={loading}
      aria-labelledby={`${id}-label ${id}-value`} aria-expanded={open} aria-controls={open ? `${id}-popup` : undefined}
      onClick={() => { if (open) setOpen(false); else show(); }} onKeyDown={(event) => {
        if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); show(); }
      }}>
      <span className="overview-event-name" id={`${id}-value`}>{loading ? 'Loading events…' : selected?.name ?? 'All events'}</span>
      <ChevronDown size={16} className="overview-event-chevron" aria-hidden="true" />
    </button>
    {open && <div className="overview-event-popup" id={`${id}-popup`}>
      <div className="overview-event-search"><Search size={16} aria-hidden="true" />
        <input ref={input} type="text" role="combobox" aria-label="Search events" placeholder="Search events…"
          aria-autocomplete="list" aria-expanded="true" aria-controls={listId} aria-activedescendant={activeOption} autoComplete="off" value={search}
          onChange={(event) => { setSearch(event.target.value); setActiveIndex(-1); }} onKeyDown={handleSearchKeys} />
      </div>
      <ul ref={list} id={listId} className="overview-event-options" role="listbox" aria-label="Events">
        {matches.map((option, index) => <li key={option.id} id={`${listId}-${index}`} role="option" aria-selected={option.id === value}
          data-highlighted={index === activeIndex || undefined} onMouseDown={(event) => event.preventDefault()} onClick={() => select(option.id)}>
          <span className="overview-event-name">{option.name}</span>
          <Check size={14} className="overview-event-check" aria-hidden="true" />
        </li>)}
      </ul>
      {matches.length === 0 && <p className="overview-event-empty" role="status">No events match your search.</p>}
      {events.length === 0 && !term && <p className="overview-event-empty">No events are available yet.</p>}
    </div>}
  </div>;
}
