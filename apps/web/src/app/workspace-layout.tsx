import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  CalendarDays, ClipboardList, LayoutDashboard, Menu, Package,
  PanelLeftClose, PanelLeftOpen, ReceiptText, ShieldCheck, Truck, Users, X
} from 'lucide-react';
import type { AdminSection } from '../features/admin/dashboard.js';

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

function WorkspaceBrand() {
  return <a className="brand workspace-brand" href="/" aria-label="Chef and Dish home"><span className="brand-mark" aria-hidden="true">C&amp;D</span><span className="workspace-brand-label">Chef <i>&amp;</i> Dish</span></a>;
}

function AdminNavigation({ id, active, compact = false, onSelect }: { id?: string; active: AdminSection; compact?: boolean; onSelect: (page: AdminSection) => void }) {
  return <nav id={id} className="workspace-nav" aria-label="Workspace navigation">
    {navigation.map((group) => <div className="workspace-nav-group" key={group.label}>
      <p className="workspace-nav-label">{group.label}</p>
      {group.pages.map(({ id, label, icon: Icon }) => <button
        key={id}
        type="button"
        className={active === id ? 'nav-item workspace-nav-link active' : 'nav-item workspace-nav-link'}
        aria-current={active === id ? 'page' : undefined}
        title={compact ? label : undefined}
        onClick={() => onSelect(id)}
      ><Icon aria-hidden="true" size={19} strokeWidth={1.8} /><span className="workspace-nav-link-label">{label}</span></button>)}
    </div>)}
  </nav>;
}

export function AdminLayout({ active, onSelect, account, children }: { active: AdminSection; onSelect: (section: AdminSection) => void; account: ReactNode; children: ReactNode }) {
  const [compact, setCompact] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const drawerPanelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  async function closeDrawer() {
    const drawer = drawerRef.current;
    if (!drawer?.open || drawer.hasAttribute('data-closing')) return;

    drawer.setAttribute('data-closing', '');
    const animations = drawerPanelRef.current?.getAnimations() ?? [];
    await Promise.allSettled(animations.map((animation) => animation.finished));
    if (drawer.hasAttribute('data-closing')) {
      drawer.close();
      drawer.removeAttribute('data-closing');
    }
  }

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const sync = () => {
      if (desktop.matches) {
        drawerRef.current?.close();
        drawerRef.current?.removeAttribute('data-closing');
      }
    };
    desktop.addEventListener('change', sync);
    return () => desktop.removeEventListener('change', sync);
  }, []);

  return <div className={compact ? 'admin-shell admin-shell-compact' : 'admin-shell'}>
    <a className="workspace-skip" href="#workspace-main">Skip to content</a>
    <aside className="admin-sidebar" aria-label="Admin sidebar">
      <div className="workspace-sidebar-heading">
        <WorkspaceBrand />
        <button
          type="button"
          className="workspace-icon-button workspace-sidebar-toggle"
          aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}
          title={compact ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-controls="admin-sidebar-nav"
          aria-expanded={!compact}
          onClick={() => setCompact((current) => !current)}
        >{compact ? <PanelLeftOpen aria-hidden="true" size={19} /> : <PanelLeftClose aria-hidden="true" size={19} />}</button>
      </div>
      <AdminNavigation id="admin-sidebar-nav" active={active} compact={compact} onSelect={onSelect} />
    </aside>
    <div className="main-column">
      <header className="topbar workspace-topbar">
        <div className="workspace-topbar-label">
          <button type="button" className="workspace-mobile-menu workspace-icon-button" aria-label="Open navigation" aria-haspopup="dialog" aria-controls="admin-navigation-drawer" aria-expanded={drawerOpen} onClick={(event) => {
            event.currentTarget.focus();
            drawerRef.current?.showModal();
            closeButtonRef.current?.focus();
            setDrawerOpen(true);
          }}><Menu aria-hidden="true" size={20} /></button>
          <div><span className="topbar-label">CHEF &amp; DISH</span><span className="topbar-separator">/</span><span>Admin</span></div>
        </div>
        {account}
      </header>
      <main id="workspace-main" tabIndex={-1} className="workspace-content">{children}</main>
    </div>
    <dialog
      ref={drawerRef}
      id="admin-navigation-drawer"
      className="workspace-drawer"
      aria-label="Chef & Dish navigation"
      onClose={() => setDrawerOpen(false)}
      onCancel={(event) => { event.preventDefault(); void closeDrawer(); }}
      onClick={(event) => { if (event.target === event.currentTarget) void closeDrawer(); }}
    >
      <div ref={drawerPanelRef} className="workspace-drawer-panel">
        <div className="workspace-sidebar-heading">
          <WorkspaceBrand />
          <button ref={closeButtonRef} type="button" className="workspace-icon-button" aria-label="Close" onClick={() => void closeDrawer()}><X aria-hidden="true" size={20} /></button>
        </div>
        <AdminNavigation active={active} onSelect={(section) => { onSelect(section); void closeDrawer(); }} />
      </div>
    </dialog>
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
