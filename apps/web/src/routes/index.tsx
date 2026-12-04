import { useEffect, useState } from 'react';
import { SignOutButton, UserButton, useAuth } from '@clerk/react';
import { useQuery } from '@tanstack/react-query';
import { createRoute, Navigate, useLocation } from '@tanstack/react-router';
import { toast } from 'sonner';
import { BrandMark } from '../app/brand.js';
import { LoadingState } from '../shared/components/data-state.js';
import { ThemeToggle } from '../shared/components/theme-toggle.js';
import { AdminLayout, DriverLayout } from '../app/workspace-layout.js';
import { ApiError, apiRequest, identityResponseSchema } from '../shared/api.js';
import { AdminDashboard, type AdminSection } from '../features/admin/dashboard.js';
import { AdminEventFromDashboard, AdminEvents, type DashboardEventTab } from '../features/admin/events.js';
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
  const [notification] = useState(() => readNotificationSearch(searchStr));
  const [{ section: adminSection, invoiceEventId, eventEntry }, setAdminView] = useState<{
    section: AdminSection; invoiceEventId?: string; eventEntry?: { id: string; tab: DashboardEventTab; fromNotification?: boolean };
  }>(() => notification.notificationEvent
    ? { section: 'events', eventEntry: { id: notification.notificationEvent, tab: notification.notificationTab ?? 'overview', fromNotification: true } }
    : notification.notice ? { section: 'events' } : { section: 'overview' });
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

  const identity = identityQuery.data?.data;
  const role = identity?.role;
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
  if (role === 'ADMIN') return <AdminLayout active={adminSection} onSelect={(section) => setAdminView((current) => current.section === section && !current.eventEntry ? current : { section })} account={account}>
    {adminSection === 'events' ? eventEntry
      ? <AdminEventFromDashboard eventId={eventEntry.id} tab={eventEntry.tab} onBack={() => setAdminView({ section: 'events' })}
        onUnavailable={eventEntry.fromNotification ? () => {
          setAdminView({ section: 'events' });
          toast.info('This event is no longer available.', { id: 'notification-event-unavailable' });
        } : undefined} />
      : <AdminEvents />
      : adminSection === 'stock-management' ? <AdminStockManagement /> : <AdminDashboard section={adminSection} invoiceEventId={invoiceEventId}
        onOpenEvent={(id, tab) => setAdminView({ section: 'events', eventEntry: { id, tab } })} onSelect={(section, eventId) => {
      setAdminView(eventId === undefined ? { section } : { section, invoiceEventId: eventId });
      if (eventId === undefined) window.requestAnimationFrame(() => document.getElementById('workspace-main')?.focus());
    }} />}
  </AdminLayout>;

  return <DriverLayout account={account}><DriverOperations initialEventId={notification.notificationEvent ?? ''}
    assignmentRemoved={notification.notice === 'assignment-removed'} /></DriverLayout>;
}
