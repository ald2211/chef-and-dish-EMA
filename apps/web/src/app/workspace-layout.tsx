import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  CalendarDays, Check, ClipboardList, Ellipsis, LayoutDashboard, Link2, Package,
  PanelLeftClose, PanelLeftOpen, ReceiptText, ShieldCheck, X, type LucideIcon
} from 'lucide-react';
import type { AdminSection } from '../features/admin/dashboard.js';
import { getPublicWorkspaceUrl } from '../shared/workspace-url.js';
import { Tooltip } from '../shared/components/tooltip.js';
import { ThemeToggle } from '../shared/components/theme-toggle.js';
import { BrandMark } from './brand.js';

const navigation: { label: string; pages: { id: AdminSection; label: string; icon: LucideIcon }[] }[] = [
  { label: 'Operations', pages: [
    { id: 'overview', label: 'Operations overview', icon: LayoutDashboard },
    { id: 'events', label: 'Events', icon: CalendarDays },
    { id: 'stock-management', label: 'Stock management', icon: Package }
  ] },
  { label: 'Business', pages: [
    { id: 'billing', label: 'Customers & billing', icon: ReceiptText },
    { id: 'user-access', label: 'User management', icon: ShieldCheck }
  ] }
];

function WorkspaceBrand() {
  return <a className="brand workspace-brand" href="/" aria-label="Chef and Dish home"><BrandMark /><span className="workspace-brand-label">Chef &amp; Dish</span></a>;
}

const mobileNavigation = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'events', label: 'Events', icon: CalendarDays },
  { id: 'stock-management', label: 'Stock', icon: Package }
] satisfies { id: AdminSection; label: string; icon: LucideIcon }[];

function AdminNavigation({ id, active, compact = false, onSelect }: { id?: string; active: AdminSection; compact?: boolean; onSelect: (page: AdminSection) => void }) {
  return <nav id={id} className="workspace-nav" aria-label="Workspace navigation">
    {navigation.map((group) => <div className="workspace-nav-group" key={group.label}>
      <p className="workspace-nav-label">{group.label}</p>
      {group.pages.map(({ id, label, icon: Icon }) => {
        const button = <button
        key={id}
        type="button"
        className={active === id ? 'nav-item workspace-nav-link active' : 'nav-item workspace-nav-link'}
        aria-current={active === id ? 'page' : undefined}
        onClick={() => onSelect(id)}
        ><Icon aria-hidden="true" size={19} strokeWidth={1.8} /><span className="workspace-nav-link-label">{label}</span></button>;
        return compact ? <Tooltip key={id} label={label} side="right">{button}</Tooltip> : button;
      })}
    </div>)}
  </nav>;
}

const copyLabels = { idle: 'Copy site URL', copied: 'Link copied', failed: 'Couldn’t copy', unavailable: 'Link unavailable' };

function CopyWorkspaceLink() {
  const [status, setStatus] = useState<keyof typeof copyLabels>('idle');
  const url = getPublicWorkspaceUrl(window.location.origin);
  const Icon = status === 'copied' ? Check : Link2;

  useEffect(() => {
    if (status !== 'copied') return;
    const timeout = window.setTimeout(() => setStatus('idle'), 2500);
    return () => window.clearTimeout(timeout);
  }, [status]);

  async function copy() {
    if (!url) {
      setStatus('unavailable');
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }

  return <div className="workspace-copy">
    <button type="button" className="workspace-copy-button" aria-label="Copy site URL" title={copyLabels[status]} onClick={() => void copy()}>
      <Icon size={18} aria-hidden="true" />
      <span className="workspace-copy-label">{copyLabels[status]}</span>
    </button>
    <span className="sr-only" role="status">{status !== 'idle' && copyLabels[status]}</span>
    {status === 'failed' && url && <a className="workspace-copy-fallback" href={url} target="_blank" rel="noopener noreferrer">Open workspace link</a>}
  </div>;
}

export function AdminLayout({ active, onSelect, account, children }: { active: AdminSection; onSelect: (section: AdminSection) => void; account: ReactNode; children: ReactNode }) {
  const [compact, setCompact] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const drawerPanelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const mainRef = useRef<HTMLElement>(null);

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
        <Tooltip label={compact ? 'Expand sidebar' : 'Collapse sidebar'} side="right"><button
          type="button"
          className="workspace-icon-button workspace-sidebar-toggle"
          aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-controls="admin-sidebar-nav"
          aria-expanded={!compact}
          onClick={() => setCompact((current) => !current)}
        >{compact ? <PanelLeftOpen aria-hidden="true" size={19} /> : <PanelLeftClose aria-hidden="true" size={19} />}</button></Tooltip>
      </div>
      <AdminNavigation id="admin-sidebar-nav" active={active} compact={compact} onSelect={onSelect} />
      <CopyWorkspaceLink />
    </aside>
    <div className="main-column">
      <header className="topbar workspace-topbar">
        <div className="workspace-topbar-label">
          <div className="workspace-mobile-brand"><BrandMark /></div>
          <div><span className="topbar-label">CHEF &amp; DISH</span><span className="topbar-separator">/</span><span>Admin</span></div>
        </div>
        <div className="workspace-header-actions"><ThemeToggle /><div className="workspace-account">{account}</div></div>
      </header>
      <main ref={mainRef} id="workspace-main" tabIndex={-1} className="workspace-content">{children}</main>
    </div>
    <nav className="workspace-mobile-nav" aria-label="Quick navigation">
      {mobileNavigation.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-current={active === id ? 'page' : undefined} onClick={() => {
        if (active === id) return;
        onSelect(id);
        window.scrollTo(0, 0);
        window.requestAnimationFrame(() => mainRef.current?.focus({ preventScroll: true }));
      }}><Icon aria-hidden="true" size={20} strokeWidth={1.9} /><span>{label}</span></button>)}
      <button type="button" aria-label="Open navigation" aria-haspopup="dialog" aria-controls="admin-navigation-drawer" aria-expanded={drawerOpen}
        aria-current={active === 'billing' || active === 'user-access' ? 'page' : undefined} onClick={(event) => {
          event.currentTarget.focus();
          drawerRef.current?.showModal();
          closeButtonRef.current?.focus();
          setDrawerOpen(true);
        }}><Ellipsis aria-hidden="true" size={21} /><span>More</span></button>
    </nav>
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
        <CopyWorkspaceLink />
      </div>
    </dialog>
  </div>;
}

export function DriverLayout({ account, children }: { account: ReactNode; children: ReactNode }) {
  return <div className="driver-shell">
    <a className="workspace-skip" href="#workspace-main">Skip to content</a>
    <header className="driver-topbar">
      <div className="driver-topbar-inner">
        <WorkspaceBrand />
        <div className="workspace-header-actions"><span className="driver-header-label"><ClipboardList aria-hidden="true" size={16} />Driver</span><ThemeToggle /><div className="workspace-account">{account}</div></div>
      </div>
    </header>
    <main id="workspace-main" tabIndex={-1} className="driver-main workspace-content">{children}</main>
  </div>;
}
