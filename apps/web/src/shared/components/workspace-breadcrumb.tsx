import { ChevronRight } from 'lucide-react';

// shadcn/ui breadcrumb structure for in-page workspace navigation.
export function WorkspaceBreadcrumb({ parentLabel, currentLabel, backLabel = parentLabel, onBack, disabled = false }: {
  parentLabel: string; currentLabel: string; backLabel?: string; onBack: () => void; disabled?: boolean
}) {
  return <nav className="workspace-breadcrumb" aria-label="Breadcrumb">
    <ol>
      <li><button type="button" aria-label={backLabel} onClick={onBack} disabled={disabled}>{parentLabel}</button></li>
      <li aria-hidden="true"><ChevronRight size={14} /></li>
      <li aria-current="page">{currentLabel}</li>
    </ol>
  </nav>;
}
