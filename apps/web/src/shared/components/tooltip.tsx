import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { RefreshCw } from 'lucide-react';
import type { ReactElement } from 'react';
import { Button } from './ui.js';

export const TooltipProvider = TooltipPrimitive.Provider;

export function Tooltip({ label, children, side = 'bottom' }: {
  label: string; children: ReactElement; side?: 'top' | 'right' | 'bottom' | 'left'
}) {
  return <TooltipPrimitive.Root>
    <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content className="tooltip-content" side={side} sideOffset={7} collisionPadding={10}>
        {label}
        <TooltipPrimitive.Arrow className="tooltip-arrow" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  </TooltipPrimitive.Root>;
}

export function RefreshButton({ label, refreshing, onRefresh }: {
  label: string; refreshing: boolean; onRefresh: () => void
}) {
  return <Tooltip label={label}>
    <Button variant="outline" size="icon" aria-label={label} aria-busy={refreshing} aria-disabled={refreshing}
      onClick={() => { if (!refreshing) onRefresh(); }}>
      <RefreshCw size={17} aria-hidden="true" className={refreshing ? 'refresh-spinning' : undefined} />
    </Button>
  </Tooltip>;
}
