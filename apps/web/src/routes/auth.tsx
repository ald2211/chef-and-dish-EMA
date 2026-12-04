import { SignIn, SignUp, useAuth } from '@clerk/react';
import { createRoute, Navigate, useLocation } from '@tanstack/react-router';
import { useEffect } from 'react';
import { BrandMark, workspaceLogoUrl } from '../app/brand.js';
import { LoadingState } from '../shared/components/data-state.js';
import { ThemeToggle } from '../shared/components/theme-toggle.js';
import { readNotificationSearch } from '../features/notifications/notification-link.js';
import { Route as rootRoute } from './__root';
import './auth.css';

export const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sign-in',
  component: () => <AuthPage mode="sign-in" />,
});

export const signUpRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sign-up',
  component: () => <AuthPage mode="sign-up" />,
});

const appearance = {
  elements: {
    rootBox: 'workspace-auth-clerk',
    cardBox: 'workspace-auth-card-box',
    card: 'workspace-auth-card',
    header: 'workspace-auth-form-header',
    headerTitle: 'workspace-auth-title',
    headerSubtitle: 'workspace-auth-subtitle',
    main: 'workspace-auth-form-body',
    form: 'workspace-auth-form',
    formFieldRow: 'workspace-auth-field-row',
    formFieldInput: 'workspace-auth-input',
    formButtonPrimary: 'workspace-auth-action workspace-auth-primary',
    socialButtonsBlockButton: 'workspace-auth-action workspace-auth-social',
    footer: 'workspace-auth-footer',
    footerAction: 'workspace-auth-footer-action',
    footerActionLink: 'workspace-auth-link',
  },
};

function AuthPage({ mode }: { mode: 'sign-in' | 'sign-up' }) {
  const { isLoaded, isSignedIn } = useAuth();
  const search = useLocation({ select: (location) => location.searchStr });
  const notification = readNotificationSearch(search);
  const notificationParams = new URLSearchParams(Object.entries(notification));
  const notificationRedirect = notificationParams.size > 0 ? { forceRedirectUrl: `/?${notificationParams.toString()}` } : {};
  const signingUp = mode === 'sign-up';
  const title = signingUp ? 'Create an account' : 'Sign in';
  const loading = <LoadingState label={signingUp ? 'Loading sign-up' : 'Loading sign-in'} count={3} />;

  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${title} | Chef & Dish`;
    return () => { document.title = previousTitle; };
  }, [title]);

  if (isLoaded && isSignedIn) return <Navigate to="/" search={notification} replace />;

  return <main className="workspace-auth" aria-label={title}>
    <div className="workspace-auth-brand">
      <img src={workspaceLogoUrl} alt="Chef & Dish" width={192} height={192} />
      <p>Event operations</p>
    </div>
    <section className="workspace-auth-panel">
      <header className="workspace-auth-header">
        <div className="workspace-auth-mobile-brand"><BrandMark /><span>Chef &amp; Dish</span></div>
        <ThemeToggle />
      </header>
      <div className="workspace-auth-content">
        {!isLoaded ? loading : signingUp
          ? <SignUp appearance={appearance} fallback={loading} routing="hash" signInUrl="/sign-in" {...notificationRedirect} />
          : <SignIn appearance={appearance} fallback={loading} routing="hash" signUpUrl="/sign-up" {...notificationRedirect} />}
      </div>
    </section>
  </main>;
}
