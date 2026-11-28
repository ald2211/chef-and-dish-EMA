import { useId } from 'react';
import type { EventAllocation } from '../../shared/api.js';

interface SelectedLoadLine {
  itemId: string;
  quantity: string;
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
  return <ul className="event-allocation-list driver-load-checklist" aria-label="Load checklist">
    {rows.map((row) => {
      const line = selection.get(row.itemId);
      const complete = row.quantity === 0;
      const name = row.item?.name ?? row.itemId;
      const inputId = `${inputPrefix}-${row.itemId}`;
      const quantity = Number(line?.quantity) || 0;
      return <li key={row.itemId}>
        <div>
          <label className="load-checklist-toggle">
            <input type="checkbox" checked={Boolean(line) || complete}
              disabled={disabled || (!line && (complete || selected.length >= 100))}
              onChange={() => onToggle(row)} />
            <strong>{name}</strong>
          </label>
          <span>{row.loadedQuantity} of {row.quantity + row.loadedQuantity} loaded · {complete ? 'Done' : `${row.quantity} remaining`}</span>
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
