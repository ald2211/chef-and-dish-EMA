import { useState } from 'react';
import { SignInButton, SignOutButton, UserButton, useAuth } from '@clerk/react';
import { useQuery } from '@tanstack/react-query';
import { createRoute } from '@tanstack/react-router';
import { AdminLayout } from '../app/workspace-layout.js';
import { ApiError, apiRequest, identityResponseSchema } from '../shared/api.js';
import { AdminDashboard, type AdminSection } from '../features/admin/dashboard.js';
import { AdminEvents } from '../features/admin/events.js';
import { AdminStockManagement } from '../features/admin/stock-management.js';
import { DriverOperations } from '../features/driver/operations.js';
import { Route as rootRoute } from './__root';

export const Route = createRoute({ getParentRoute: () => rootRoute, path: '/', component: HomePage });

const frontendPreview = import.meta.env.VITE_FRONTEND_PREVIEW === 'true';

const accessNoticeCopy = {
  checking: {
    title: 'Checking workspace access',
    message: 'Please wait while we verify your account.'
  },
  restricted: {
    title: 'Your account is under verification',
    message: 'Ask your Chef & Dish administrator to grant access to this account. Once they confirm, check access again.'
  },
  roleRequired: {
    title: 'Your account is verified',
    message: 'Ask your Chef & Dish administrator to assign your workspace role, then check access again.'
  },
  blocked: {
    title: 'Your account is blocked',
    message: 'Contact your Chef & Dish administrator for help restoring access.'
  },
  inactive: {
    title: 'Your account is inactive',
    message: 'Ask your Chef & Dish administrator to reactivate your account.'
  },
  unavailable: {
    title: 'Couldn’t check workspace access',
    message: 'Please try again in a moment.'
  },
  preview: {
    title: 'Frontend preview',
    message: 'Workspace features will be available once the API is connected.'
  }
};

function AccessNotice({ state, onRetry }: { state: keyof typeof accessNoticeCopy; onRetry?: () => void }) {
  const { title, message } = accessNoticeCopy[state];
  const checking = state === 'checking';

  return <main className="auth-screen">
    <section className="access-card" aria-labelledby="access-title">
      <div className="access-brand"><span className="brand-mark" aria-hidden="true">C&amp;D</span><span>Chef &amp; Dish</span></div>
      <div className={checking ? 'access-notice' : 'access-notice access-notice-attention'} role="status">
        <span className={checking ? 'access-spinner' : 'access-notice-icon'} aria-hidden="true">{checking ? null : '!'}</span>
        <div><h1 id="access-title">{title}</h1><p>{message}</p></div>
      </div>
      <div className="access-actions">
        {onRetry && !checking && <button className="button" type="button" onClick={onRetry}>{state === 'unavailable' ? 'Try again' : 'Check access again'}</button>}
        <SignOutButton><button className="button button-secondary" type="button">Sign out</button></SignOutButton>
      </div>
    </section>
  </main>;
}

function HomePage() {
  const { getToken, isLoaded, isSignedIn, sessionId } = useAuth();
  const [adminSection, setAdminSection] = useState<AdminSection>('overview');
  const identityQuery = useQuery({
    queryKey: ['identity', sessionId],
    enabled: !frontendPreview && isLoaded && Boolean(isSignedIn),
    retry: (failureCount, error) => !(error instanceof ApiError && (error.status === 401 || error.status === 403)) && failureCount < 2,
    queryFn: async () => {
      const token = await getToken();
      if (!token) throw new Error('Your session expired. Please sign in again.');
      return apiRequest('/me', token, identityResponseSchema);
    }
  });

  if (!isLoaded) return <main className="auth-screen"><p>Loading account...</p></main>;
  if (!isSignedIn) return <main className="auth-screen"><section className="login-card">
    <span className="brand-mark" aria-hidden="true">C&amp;D</span><p className="eyebrow">EVENT OPERATIONS</p>
    <h1>Chef &amp; Dish</h1><p className="muted">{frontendPreview ? `Frontend preview. ${accessNoticeCopy.preview.message}` : 'Sign in to manage event stock and operations.'}</p>
    <SignInButton mode="modal"><button className="button" type="button">Sign in</button></SignInButton>
  </section></main>;

  if (frontendPreview) return <AccessNotice state="preview" />;

  const role = identityQuery.data?.data.role;
  if (identityQuery.isFetching && (!role || identityQuery.isError)) return <AccessNotice state="checking" />;
  if (identityQuery.isError) {
    const code = identityQuery.error instanceof ApiError ? identityQuery.error.code : undefined;
    const state = code === 'USER_NOT_PROVISIONED' ? 'restricted'
      : code === 'USER_ROLE_REQUIRED' ? 'roleRequired'
      : code === 'USER_BLOCKED' ? 'blocked'
      : code === 'USER_INACTIVE' ? 'inactive' : 'unavailable';
    return <AccessNotice state={state} onRetry={() => void identityQuery.refetch()} />;
  }
  if (!role) return <AccessNotice state="checking" />;

  if (role === 'ADMIN') return <AdminLayout active={adminSection} onSelect={setAdminSection} account={<UserButton />}>
    {adminSection === 'events' ? <AdminEvents /> : adminSection === 'stock-management' ? <AdminStockManagement /> : <AdminDashboard section={adminSection} onSelect={(section) => {
      setAdminSection(section);
      window.requestAnimationFrame(() => document.getElementById('workspace-main')?.focus());
    }} />}
  </AdminLayout>;

  return <div className="app-shell">
    <aside className="sidebar"><a className="brand" href="/" aria-label="Chef and Dish home"><span className="brand-mark">C&amp;D</span><span>Chef <i>&amp;</i> Dish</span></a>
      <p className="nav-caption">WORKSPACE</p><nav className="sidebar-nav" aria-label="Workspace navigation">
        <div className="nav-item active"><span className="nav-dot" />Stock trips</div>
      </nav>
      <div className="sidebar-foot"><span className="status-dot" />Connected workspace</div>
    </aside>
    <div className="main-column"><header className="topbar"><div><span className="topbar-label">CHEF &amp; DISH</span><span className="topbar-separator">/</span><span>Driver</span></div><UserButton /></header>
      <main className="workspace-content">
        <DriverOperations />
      </main>
    </div>
  </div>;
}
