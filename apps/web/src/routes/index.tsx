import { useState } from 'react';
import { SignInButton, UserButton, useAuth } from '@clerk/react';
import { useQuery } from '@tanstack/react-query';
import { createRoute } from '@tanstack/react-router';
import { apiRequest, identityResponseSchema } from '../shared/api.js';
import { AdminDashboard, type AdminSection } from '../features/admin/dashboard.js';
import { AdminEvents } from '../features/admin/events.js';
import { AdminStockManagement } from '../features/admin/stock-management.js';
import { DriverOperations } from '../features/driver/operations.js';
import { Route as rootRoute } from './__root';

export const Route = createRoute({ getParentRoute: () => rootRoute, path: '/', component: HomePage });

function HomePage() {
  const { getToken, isLoaded, isSignedIn } = useAuth();
  const [adminSection, setAdminSection] = useState<AdminSection>('overview');
  const identityQuery = useQuery({
    queryKey: ['identity'],
    enabled: isLoaded && Boolean(isSignedIn),
    queryFn: async () => {
      const token = await getToken();
      if (!token) throw new Error('Your session expired. Please sign in again.');
      return apiRequest('/me', token, identityResponseSchema);
    }
  });

  if (!isLoaded) return <main className="auth-screen"><p>Loading account...</p></main>;
  if (!isSignedIn) return <main className="auth-screen"><section className="login-card">
    <span className="brand-mark" aria-hidden="true">C&amp;D</span><p className="eyebrow">EVENT OPERATIONS</p>
    <h1>Chef &amp; Dish</h1><p className="muted">Sign in to manage event stock and operations.</p>
    <SignInButton mode="modal"><button className="button" type="button">Sign in</button></SignInButton>
  </section></main>;

  const role = identityQuery.data?.data.role;
  const adminNavigation: Array<{ id: AdminSection; label: string }> = [
    { id: 'overview', label: 'Operations overview' },
    { id: 'events', label: 'Events' },
    { id: 'stock-management', label: 'Stock management' },
    { id: 'drivers', label: 'Drivers' },
    { id: 'user-access', label: 'User management' },
    { id: 'inventory', label: 'Event stock & reconciliation' },
    { id: 'billing', label: 'Customers & billing' },
    { id: 'workforce', label: 'Workforce ledger' }
  ];
  return <div className="app-shell">
    <aside className="sidebar"><a className="brand" href="/" aria-label="Chef and Dish home"><span className="brand-mark">C&amp;D</span><span>Chef <i>&amp;</i> Dish</span></a>
      <p className="nav-caption">WORKSPACE</p><nav className="sidebar-nav" aria-label="Workspace navigation">
        {role === 'ADMIN' && adminNavigation.map((item) => <button key={item.id} className={adminSection === item.id ? 'nav-item active' : 'nav-item'} type="button" aria-current={adminSection === item.id ? 'page' : undefined} onClick={() => setAdminSection(item.id)}><span className="nav-dot" />{item.label}</button>)}
        {role === 'DRIVER' && <div className="nav-item active"><span className="nav-dot" />Stock trips</div>}
        {!role && <div className="nav-item"><span className="nav-dot" />Checking access...</div>}
      </nav>
      <div className="sidebar-foot"><span className="status-dot" />Connected workspace</div>
    </aside>
    <div className="main-column"><header className="topbar"><div><span className="topbar-label">CHEF &amp; DISH</span><span className="topbar-separator">/</span><span>{role === 'DRIVER' ? 'Driver' : role === 'ADMIN' ? 'Admin' : 'Workspace'}</span></div><UserButton /></header>
      <main className="workspace-content">
        {identityQuery.isPending ? <p className="muted">Checking access...</p> : identityQuery.isError ? <section className="panel access-error"><p className="eyebrow">ACCESS CHECK</p><h1>Workspace unavailable</h1><p className="error-message">{identityQuery.error.message}</p><button className="button button-secondary" type="button" onClick={() => void identityQuery.refetch()}>Try again</button></section> : role === 'ADMIN' ? adminSection === 'events' ? <AdminEvents /> : adminSection === 'stock-management' ? <AdminStockManagement /> : <AdminDashboard section={adminSection} /> : role === 'DRIVER' ? <DriverOperations /> : null}
      </main>
    </div>
  </div>;
}
