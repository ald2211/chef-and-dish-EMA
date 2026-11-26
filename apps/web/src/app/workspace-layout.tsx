import { useEffect, useState, type ReactNode } from 'react';
import {
  CalendarDays, ChevronRight, ClipboardList, LayoutDashboard, Menu, Package,
  PanelLeftClose, PanelLeftOpen, ReceiptText, ShieldCheck, Truck, Users
} from 'lucide-react';
import type { AdminSection } from '../features/admin/dashboard.js';
import { Modal } from '../shared/components/modal.js';
import { Button } from '../shared/components/ui.js';

const navigation: { label: string; pages: { id: AdminSection; label: string; icon: typeof Truck }[] }[] = [
  { label: 'Operations', pages: [
    { id: 'overview', label: 'Operations overview', icon: LayoutDashboard },
    { id: 'events', label: 'Events', icon: CalendarDays },
    { id: 'stock-management', label: 'Stock management', icon: Package },
    { id: 'drivers', label: 'Drivers', icon: Truck }
  ] },
  { label: 'Business', pages: [
    { id: 'billing', label: 'Customers & billing', icon: ReceiptText },
    { id: 'workforce', label: 'Workforce ledger', icon: Users },
    { id: 'user-access', label: 'User management', icon: ShieldCheck }
  ] }
];

function WorkspaceBrand({ compact = false, className = '' }: { compact?: boolean; className?: string }) {
  return <a className={`workspace-brand ${className}`} href="/" aria-label="Chef and Dish home"><span className="brand-mark" aria-hidden="true">C&amp;D</span><span className={compact ? 'sr-only' : undefined}>Chef &amp; Dish</span></a>;
}

function AdminNavigation({ active, compact = false, onSelect }: { active: AdminSection; compact?: boolean; onSelect: (page: AdminSection) => void }) {
  return <nav className="workspace-nav" aria-label="Workspace navigation">
    {navigation.map((group) => <div className="workspace-nav-group" key={group.label}>
      <p className={compact ? 'sr-only' : 'workspace-nav-label'}>{group.label}</p>
      {group.pages.map(({ id, label, icon: Icon }) => <button
        key={id}
        type="button"
        className="workspace-nav-link"
        aria-current={active === id ? 'page' : undefined}
        title={compact ? label : undefined}
        onClick={() => onSelect(id)}
      ><Icon aria-hidden="true" size={19} strokeWidth={1.8} /><span className={compact ? 'sr-only' : undefined}>{label}</span></button>)}
    </div>)}
  </nav>;
}

export function AdminLayout({ active, onSelect, account, children }: { active: AdminSection; onSelect: (section: AdminSection) => void; account: ReactNode; children: ReactNode }) {
  const [compact, setCompact] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const label = navigation.flatMap((group) => group.pages).find((page) => page.id === active)?.label;
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const sync = () => { if (desktop.matches) setDrawerOpen(false); };
    desktop.addEventListener('change', sync);
    return () => desktop.removeEventListener('change', sync);
  }, []);

  return <div className={`admin-shell bg-muted/30 ${compact ? 'admin-shell-compact' : ''}`}>
    <a className="workspace-skip" href="#workspace-main">Skip to content</a>
    <aside className="admin-sidebar" aria-label="Admin sidebar">
      <WorkspaceBrand compact={compact} />
      <AdminNavigation active={active} compact={compact} onSelect={onSelect} />
      <button
        type="button"
        className="workspace-nav-link workspace-collapse"
        aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-expanded={!compact}
        onClick={() => setCompact((current) => !current)}
      >{compact ? <PanelLeftOpen aria-hidden="true" size={19} /> : <PanelLeftClose aria-hidden="true" size={19} />}{!compact && <span>Collapse sidebar</span>}</button>
    </aside>
    <div className="workspace-main-column min-w-0">
      <header className="workspace-topbar">
        <div className="flex min-w-0 items-center gap-2.5">
          <Button variant="outline" className="workspace-mobile-menu workspace-icon-button" aria-label="Open navigation" aria-haspopup="dialog" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}><Menu aria-hidden="true" size={20} /></Button>
          <WorkspaceBrand compact className="workspace-mobile-brand" />
          <p className="workspace-breadcrumb m-0 flex min-w-0 items-center gap-2"><span className="workspace-breadcrumb-root">Administration</span><ChevronRight aria-hidden="true" className="workspace-breadcrumb-separator size-4 shrink-0" /><span className="truncate font-semibold text-foreground">{label}</span></p>
        </div>
        <div className="workspace-account shrink-0">{account}</div>
      </header>
      <main id="workspace-main" tabIndex={-1} className="workspace-content">{children}</main>
    </div>
    {drawerOpen && <Modal title="Chef & Dish navigation" drawer onClose={() => setDrawerOpen(false)}>
      <AdminNavigation active={active} onSelect={(section) => { onSelect(section); setDrawerOpen(false); }} />
    </Modal>}
  </div>;
}

export function DriverLayout({ account, children }: { account: ReactNode; children: ReactNode }) {
  return <div className="driver-shell bg-muted/30">
    <a className="workspace-skip" href="#workspace-main">Skip to content</a>
    <header className="driver-topbar">
      <div className="driver-topbar-inner flex items-center justify-between gap-3">
        <WorkspaceBrand />
        <div className="flex shrink-0 items-center gap-3"><span className="driver-header-label text-muted-foreground"><ClipboardList aria-hidden="true" size={16} />Driver</span><div className="workspace-account">{account}</div></div>
      </div>
    </header>
    <main id="workspace-main" tabIndex={-1} className="driver-main">{children}</main>
  </div>;
}
