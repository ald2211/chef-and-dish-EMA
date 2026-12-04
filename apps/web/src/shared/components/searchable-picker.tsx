import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';

// The shadcn combobox popup pattern, using existing workspace styles.
interface PickerOption { id: string; name: string; detail?: string | null }
interface RemotePickerOptions {
  resultKey: string;
  search: string;
  searchMaxLength: number;
  onSearchChange: (search: string) => void;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  showEmpty: boolean;
  footer: ReactNode;
  onNearEnd: () => void;
}

export function SearchablePicker({
  options, value, onChange, label, listLabel, searchLabel, placeholder, noMatches, emptyMessage, filters, remote, disabled = false, className = ''
}: {
  options: readonly PickerOption[]; value: string; onChange: (id: string) => void;
  label: string; listLabel: string; searchLabel: string; placeholder: string; noMatches: string; emptyMessage?: string;
  filters?: ReactNode; remote?: RemotePickerOptions; disabled?: boolean; className?: string
}) {
  const [open, setOpen] = useState(false);
  const [localSearch, setLocalSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const expanded = open && !disabled;
  const field = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const listId = `${id}-options`;
  const selected = options.find((option) => option.id === value);
  const search = remote?.search ?? localSearch;
  const setSearch = remote?.onSearchChange ?? setLocalSearch;
  const onOpenChange = remote?.onOpenChange;
  const term = search.trim().toLocaleLowerCase();
  const matches = remote ? options : options.filter(({ name, detail }) => `${name} ${detail ?? ''}`.toLocaleLowerCase().includes(term));
  const activeOption = expanded && matches[activeIndex] ? `${listId}-${activeIndex}` : undefined;
  const hasRemoteFooter = Boolean(remote?.footer) && !remote?.busy;

  useEffect(() => {
    if (!expanded) return;
    input.current?.focus();
    if (popup.current && getComputedStyle(popup.current).position === 'static') {
      popup.current.scrollIntoView({ block: 'nearest' });
    }
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !field.current?.contains(event.target)) {
        setOpen(false);
        onOpenChange?.(false);
      }
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [expanded, onOpenChange]);

  useEffect(() => {
    const panel = popup.current;
    if (expanded && hasRemoteFooter && panel && getComputedStyle(panel).position === 'static') {
      panel.scrollIntoView({ block: 'nearest' });
    }
  }, [expanded, hasRemoteFooter]);

  useEffect(() => {
    if (activeOption) list.current?.children[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeOption, activeIndex]);

  function changeOpen(next: boolean) {
    if (next) {
      setSearch('');
      setActiveIndex(-1);
    }
    setOpen(next);
    onOpenChange?.(next);
  }

  function select(eventId: string) {
    if (eventId !== value) onChange(eventId);
    changeOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function handleSearchKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (matches.length > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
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

  return <div ref={field} className={`searchable-picker ${className}`} onBlur={(event) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) changeOpen(false);
  }} onKeyDown={(event) => {
    if (open && event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      changeOpen(false);
      trigger.current?.focus({ preventScroll: true });
    }
  }}>
    <span className="searchable-picker-label" id={`${id}-label`}>{label}</span>
    <button ref={trigger} type="button" className="searchable-picker-trigger" disabled={disabled}
      aria-labelledby={`${id}-label ${id}-value`} aria-expanded={expanded} aria-controls={`${id}-popup`}
      onClick={() => changeOpen(!open)} onKeyDown={(event) => {
        if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); changeOpen(true); }
      }}>
      <span className="searchable-picker-name" id={`${id}-value`}>{selected?.name ?? placeholder}</span>
      <ChevronDown size={16} className="searchable-picker-chevron" aria-hidden="true" />
    </button>
    <div ref={popup} className="searchable-picker-popup" id={`${id}-popup`}
      data-state={expanded ? 'open' : 'closed'} inert={!expanded} onTransitionEnd={(event) => {
        if (expanded && event.target === event.currentTarget && event.propertyName === 'grid-template-rows') {
          event.currentTarget.scrollIntoView({ block: 'nearest' });
        }
      }}>
      <div className="searchable-picker-popup-body">
        <div className="searchable-picker-surface">
          <div className="searchable-picker-search"><Search size={16} aria-hidden="true" />
            <input ref={input} type="text" role="combobox" aria-label={searchLabel} placeholder={`${searchLabel}…`}
              aria-autocomplete="list" aria-expanded={expanded} aria-controls={listId} aria-activedescendant={activeOption} autoComplete="off"
              maxLength={remote?.searchMaxLength} value={search}
              onChange={(event) => { setSearch(event.target.value); setActiveIndex(-1); }} onKeyDown={handleSearchKeys} />
          </div>
          {filters && <div onFocusCapture={() => setActiveIndex(-1)}>{filters}</div>}
          <ul key={remote?.resultKey} ref={list} id={listId} className="searchable-picker-options" role="listbox" aria-label={listLabel} aria-busy={remote?.busy}
            onScroll={remote ? ({ currentTarget }) => {
              if (currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 64) remote.onNearEnd();
            } : undefined}>
            {matches.map((option, index) => <li key={option.id} id={`${listId}-${index}`} role="option" aria-selected={option.id === value}
              data-highlighted={index === activeIndex || undefined} onMouseDown={(event) => event.preventDefault()} onClick={() => select(option.id)}>
              <span className="searchable-picker-option-text">
                <span className="searchable-picker-name">{option.name}</span>
                {option.detail && <small className="searchable-picker-detail">{option.detail}</small>}
              </span>
              <Check size={14} className="searchable-picker-check" aria-hidden="true" />
            </li>)}
          </ul>
          {matches.length === 0 && (remote?.showEmpty ?? true) && <p className="searchable-picker-empty" role="status">{noMatches}</p>}
          {emptyMessage && !term && (remote?.showEmpty ?? true) && <p className="searchable-picker-empty">{emptyMessage}</p>}
          {remote?.footer}
        </div>
      </div>
    </div>
  </div>;
}
