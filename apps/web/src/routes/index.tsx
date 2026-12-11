import { useEffect } from 'react';
import { SignOutButton, UserButton, useAuth } from '@clerk/react';
import { useQuery } from '@tanstack/react-query';
import { createRoute, Navigate, useLocation } from '@tanstack/react-router';
import { toast } from 'sonner';
import { BrandMark } from '../app/brand.js';
import { LoadingState } from '../shared/components/data-state.js';
import { ThemeToggle } from '../shared/components/theme-toggle.js';
import { AdminLayout, DriverLayout } from '../app/workspace-layout.js';
import { useInstalledBackSwipe, useWorkspaceHistory, type WorkspaceView } from '../app/workspace-history.js';
import { ApiError, apiRequest, identityResponseSchema } from '../shared/api.js';
import { AdminDashboard } from '../features/admin/dashboard.js';
import { AdminEventFromDashboard, AdminEvents } from '../features/admin/events.js';
import { AdminStockManagement } from '../features/admin/stock-management.js';
import { DriverOperations } from '../features/driver/operations.js';
import { clearPushForOtherAccount, PushSettings } from '../features/notifications/push-settings.js';
import { readNotificationSearch } from '../features/notifications/notification-link.js';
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
      <div className="access-brand"><BrandMark /><span>Chef &amp; Dish</span><ThemeToggle /></div>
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
  const { getToken, isLoaded, isSignedIn, sessionId, userId } = useAuth();
  const searchStr = useLocation({ select: (location) => location.searchStr });
  const notification = readNotificationSearch(searchStr);
  const workspace = useWorkspaceHistory();
  useEffect(() => {
    if (!isLoaded) return;
    void clearPushForOtherAccount(isSignedIn ? userId : null).catch(() => {
      toast.error('Could not clear this device’s previous push subscription.', { id: 'push-device-cleanup' });
    });
  }, [isLoaded, isSignedIn, userId]);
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
  const identity = identityQuery.data?.data;
  const role = identity?.role;
  useInstalledBackSwipe(Boolean(isSignedIn && !identityQuery.isError && role && workspace.view?.role === role && workspace.canGoBack), workspace.back);

  if (!isLoaded) return <main className="auth-screen"><div className="access-card">
    <div className="access-brand"><BrandMark /><span>Chef &amp; Dish</span><ThemeToggle /></div>
    <LoadingState label="Loading account" count={2} />
  </div></main>;
  if (!isSignedIn) {
    const search = new URLSearchParams(searchStr);
    const invitationSignUp = search.has('__clerk_ticket') && search.get('__clerk_status') !== 'sign_in';
    return <Navigate to={invitationSignUp ? '/sign-up' : '/sign-in'} search={true} hash={true} replace />;
  }

  if (frontendPreview) return <AccessNotice state="preview" />;

  if (identityQuery.isFetching && (!role || identityQuery.isError)) return <AccessNotice state="checking" />;
  if (identityQuery.isError) {
    const code = identityQuery.error instanceof ApiError ? identityQuery.error.code : undefined;
    const state = code === 'USER_NOT_PROVISIONED' ? 'restricted'
      : code === 'USER_ROLE_REQUIRED' ? 'roleRequired'
      : code === 'USER_BLOCKED' ? 'blocked'
      : code === 'USER_INACTIVE' ? 'inactive' : 'unavailable';
    return <AccessNotice state={state} onRetry={() => void identityQuery.refetch()} />;
  }
  if (!identity) return <AccessNotice state="checking" />;

  const accountId = identity.clerkUserId;
  const account = <><PushSettings key={accountId} userId={accountId} /><UserButton /></>;
  if (role === 'ADMIN') {
    const adminView = workspace.view?.role === 'ADMIN' ? workspace.view : undefined;
    const adminSection = adminView?.section ?? (notification.notificationEvent || notification.notice ? 'events' : 'overview');
    const eventEntry: Extract<WorkspaceView, { role: 'ADMIN' }>['eventEntry'] = adminView ? adminView.eventEntry : notification.notificationEvent ? {
      id: notification.notificationEvent, tab: notification.notificationTab ?? 'overview', source: 'notification'
    } : undefined;
    const backToEvents = () => {
      if (eventEntry?.source === 'list' && workspace.canGoBack) workspace.back();
      else workspace.open({ role: 'ADMIN', section: 'events' }, true);
    };
    return <AdminLayout active={adminSection} onSelect={(section) => {
      if (adminSection === section && eventEntry) backToEvents();
      else if (adminSection !== section) workspace.open({ role: 'ADMIN', section });
    }} account={account}>
      {adminSection === 'events' ? eventEntry && eventEntry.source !== 'list'
        ? <AdminEventFromDashboard eventId={eventEntry.id} tab={eventEntry.tab} onBack={backToEvents}
          onUnavailable={eventEntry.source === 'notification' ? () => {
            backToEvents();
            toast.info('This event is no longer available.', { id: 'notification-event-unavailable' });
          } : undefined} />
        : <AdminEvents listEventId={eventEntry?.id} onBack={backToEvents}
          onOpen={(id) => workspace.open({ role: 'ADMIN', section: 'events', eventEntry: { id, tab: 'overview', source: 'list' } })} />
        : adminSection === 'stock-management' ? <AdminStockManagement /> : <AdminDashboard section={adminSection} invoiceEventId={adminView?.invoiceEventId}
          onOpenEvent={(id, tab) => workspace.open({ role: 'ADMIN', section: 'events', eventEntry: { id, tab, source: 'dashboard' } })}
          onSelect={(section, eventId) => {
            workspace.open({ role: 'ADMIN', section, ...(eventId !== undefined && { invoiceEventId: eventId }) });
            if (eventId === undefined) window.requestAnimationFrame(() => document.getElementById('workspace-main')?.focus());
          }} />}
    </AdminLayout>;
  }

  const driverView = workspace.view?.role === 'DRIVER' ? workspace.view : undefined;
  return <DriverLayout account={account}><DriverOperations eventId={driverView?.eventId ?? notification.notificationEvent ?? ''}
    onOpen={(eventId) => workspace.open({ role: 'DRIVER', eventId })}
    onBack={() => {
      if (driverView && workspace.canGoBack) workspace.back();
      else workspace.open({ role: 'DRIVER', eventId: '' }, true);
    }}
    assignmentRemoved={!driverView && notification.notice === 'assignment-removed'} /></DriverLayout>;
}
