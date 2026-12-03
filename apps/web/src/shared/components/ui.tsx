import type { ComponentProps, ReactNode } from 'react';
import { ChevronDown, LoaderCircle } from 'lucide-react';

// Source-owned shadcn/ui primitives, adapted to the workspace tokens.
const buttonVariants = {
  default: '',
  outline: 'button-secondary',
  ghost: 'button-ghost'
};

export function Button({ className = '', variant = 'default', size = 'default', type = 'button', ...props }: ComponentProps<'button'> & {
  variant?: keyof typeof buttonVariants; size?: 'default' | 'icon'
}) {
  return <button
    data-slot="button"
    type={type}
    className={['button', buttonVariants[variant], size === 'icon' ? 'button-icon' : '', className].filter(Boolean).join(' ')}
    {...props}
  />;
}

export function Input({ className = '', ...props }: ComponentProps<'input'>) {
  return <input data-slot="input" className={`w-full min-w-0 rounded-md border bg-card text-foreground ${className}`} {...props} />;
}

// shadcn Native Select styling with the browser's keyboard and touch behavior.
export function NativeSelect({ className = '', children, ...props }: ComponentProps<'select'>) {
  return <span className="native-select-field">
    <select className={`native-select ${className}`} {...props}>{children}</select>
    <ChevronDown size={15} aria-hidden="true" />
  </span>;
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <span data-slot="skeleton" aria-hidden="true" className={`skeleton ${className}`} />;
}

export function Spinner() {
  return <LoaderCircle data-slot="spinner" className="spinner" size={16} aria-hidden="true" />;
}

export function Table({ label, className = '', containerClassName = '', children }: { label: string; className?: string; containerClassName?: string; children: ReactNode }) {
  return <div data-slot="table-container" className={`table-scroll relative w-full min-w-0 overflow-x-auto ${containerClassName}`} role="region" aria-label={label} tabIndex={0}>
    <table data-slot="table" className={`w-full text-sm ${className}`}>{children}</table>
  </div>;
}

export function MobileList({ label, children }: { label: string; children: ReactNode }) {
  return <ul aria-label={label} className="m-0 list-none divide-y divide-border rounded-lg border border-border bg-card p-0 md:hidden">{children}</ul>;
}
