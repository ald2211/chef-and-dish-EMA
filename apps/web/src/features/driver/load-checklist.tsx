import { useId, type ReactNode } from 'react';
import { Check, ChevronDown, ListChecks, type LucideIcon } from 'lucide-react';
import type { EventAllocation } from '../../shared/api.js';

interface SelectedLoadLine {
  itemId: string;
  quantity: string;
}

// shadcn's disclosure pattern with native keyboard and form validation support.
export function DriverDisclosure({ title = 'Load checklist', icon: Icon = ListChecks, children, selectedCount = 0 }: {
  title?: string; icon?: LucideIcon; children: ReactNode; selectedCount?: number
}) {
  return <details className="driver-checklist-disclosure" open onInvalid={(event) => { event.currentTarget.open = true; }}>
    <summary>
      <Icon size={19} aria-hidden="true" />
      <span>{title}</span>
      {selectedCount > 0 && <span className="driver-checklist-selected">{selectedCount} selected</span>}
      <ChevronDown className="driver-checklist-chevron" size={17} aria-hidden="true" />
    </summary>
    <div className="driver-checklist-content">{children}</div>
  </details>;
}

export function DriverLoadChecklist({ rows, selected, disabled, onToggle, onQuantity }: {
  rows: EventAllocation[];
  selected: SelectedLoadLine[];
  disabled: boolean;
  onToggle: (row: EventAllocation) => void;
  onQuantity: (itemId: string, quantity: string) => void;
}) {
  const inputPrefix = useId();
  const selection = new Map(selected.map((line) => [line.itemId, line]));
  return <ul className="driver-load-checklist" role="list" aria-label="Load checklist">
    {rows.map((row) => {
      const line = selection.get(row.itemId);
      const complete = row.quantity === 0;
      const name = row.item?.name ?? row.itemId;
      const inputId = `${inputPrefix}-${row.itemId}`;
      const quantity = Number(line?.quantity) || 0;
      return <li key={row.itemId} data-selected={line ? true : undefined}>
        <div className="load-checklist-item">
          <label className="load-checklist-toggle">
            <input type="checkbox" checked={Boolean(line) || complete}
              aria-labelledby={`${inputId}-name`} aria-describedby={`${inputId}-progress`}
              disabled={disabled || (!line && (complete || selected.length >= 100))}
              onChange={() => onToggle(row)} />
            <span className="load-checklist-item-text">
              <strong id={`${inputId}-name`}>{name}</strong>
              <span className="load-checklist-progress" id={`${inputId}-progress`}>
                {row.loadedQuantity} of {row.quantity + row.loadedQuantity} loaded · {complete ? 'Done' : `${row.quantity} remaining`}
              </span>
            </span>
            {complete && <Check className="load-checklist-done" size={16} aria-hidden="true" />}
          </label>
        </div>
        {line && <div className="load-checklist-quantity">
          <label htmlFor={inputId}>Quantity to load <span className="sr-only">for {name}</span></label>
          <div className="load-checklist-stepper">
            <button type="button" className="button button-secondary" aria-label={`Decrease quantity for ${name}`}
              disabled={disabled || quantity <= 1} onClick={() => onQuantity(row.itemId, String(quantity - 1))}>−</button>
            <input id={inputId} type="number" min="1" step="1" inputMode="numeric" required disabled={disabled}
              value={line.quantity} onChange={(event) => onQuantity(row.itemId, event.target.value)} />
            <button type="button" className="button button-secondary" aria-label={`Increase quantity for ${name}`}
              disabled={disabled || quantity >= row.quantity} onClick={() => onQuantity(row.itemId, String(quantity + 1))}>+</button>
          </div>
        </div>}
      </li>;
    })}
  </ul>;
}
