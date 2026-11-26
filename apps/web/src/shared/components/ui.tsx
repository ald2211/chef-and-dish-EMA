import type { ComponentProps, ReactNode } from 'react';

// Source-owned shadcn/ui primitives, adapted to the workspace tokens.
const buttonVariants = {
  default: 'border-transparent bg-primary text-primary-foreground hover:bg-primary-hover',
  outline: 'border-border bg-card text-foreground hover:bg-accent hover:text-accent-foreground',
  ghost: 'border-transparent bg-transparent text-inherit hover:bg-accent hover:text-accent-foreground'
};

export function Button({ className = '', variant = 'default', type = 'button', ...props }: ComponentProps<'button'> & { variant?: keyof typeof buttonVariants }) {
  return <button
    data-slot="button"
    type={type}
    className={`inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md border px-3.5 text-sm leading-5 font-semibold transition-colors disabled:pointer-events-none disabled:opacity-55 motion-reduce:transition-none ${buttonVariants[variant]} ${className}`}
    {...props}
  />;
}

export function Input({ className = '', ...props }: ComponentProps<'input'>) {
  return <input data-slot="input" className={`w-full min-w-0 rounded-md border bg-card text-foreground ${className}`} {...props} />;
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div data-slot="skeleton" aria-hidden="true" className={`rounded-md bg-muted motion-safe:animate-pulse ${className}`} />;
}

export function Table({ label, className = '', containerClassName = '', children }: { label: string; className?: string; containerClassName?: string; children: ReactNode }) {
  return <div data-slot="table-container" className={`table-scroll relative w-full min-w-0 overflow-x-auto ${containerClassName}`} role="region" aria-label={label} tabIndex={0}>
    <table data-slot="table" className={`w-full text-sm ${className}`}>{children}</table>
  </div>;
}

export function MobileList({ label, children }: { label: string; children: ReactNode }) {
  return <ul aria-label={label} className="m-0 list-none divide-y divide-border rounded-lg border border-border bg-card p-0 md:hidden">{children}</ul>;
}
