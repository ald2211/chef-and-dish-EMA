import * as Sentry from '@sentry/react';
import { ClerkProvider } from '@clerk/react';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { ThemeProvider } from './app/theme-provider.js';
import { routeTree } from './routeTree.gen.js';
import { WorkspaceToaster } from './shared/components/sonner.js';
import { TooltipProvider } from './shared/components/tooltip.js';
import './styles.css';

const sentryDsn = import.meta.env.VITE_SENTRY_DSN;
if (sentryDsn) Sentry.init({ dsn: sentryDsn, environment: import.meta.env.MODE, sendDefaultPii: false, tracesSampleRate: import.meta.env.PROD ? 0.1 : 0 });

const queryClient = new QueryClient();
const router = createRouter({ routeTree, context: { queryClient } });
declare module '@tanstack/react-router' { interface Register { router: typeof router } }

const clerkAppearance = {
  variables: {
    colorPrimary: 'var(--brand)',
    colorPrimaryForeground: 'var(--on-brand)',
    colorBackground: 'var(--surface)',
    colorForeground: 'var(--ink)',
    colorMutedForeground: 'var(--ink-muted)',
    colorInput: 'var(--surface)',
    colorInputForeground: 'var(--ink)',
    colorNeutral: 'var(--ink)',
    colorMuted: 'var(--soft)',
    colorBorder: 'var(--border)',
    colorRing: 'var(--focus)',
    colorDanger: 'var(--danger-text)',
  },
};

const root = createRoot(document.getElementById('root')!);
const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY?.trim();

if (!publishableKey) {
  root.render(<main><h1>Clerk setup required</h1><p>Set VITE_CLERK_PUBLISHABLE_KEY in the root .env file, then restart the web app.</p></main>);
} else {
  root.render(
    <React.StrictMode>
      <ThemeProvider>
        <ClerkProvider
          publishableKey={publishableKey}
          appearance={clerkAppearance}
          signInUrl="/sign-in"
          signUpUrl="/sign-up"
          signInFallbackRedirectUrl="/"
          signUpFallbackRedirectUrl="/"
        >
          <QueryClientProvider client={queryClient}>
            <TooltipProvider delayDuration={350}><RouterProvider router={router} /></TooltipProvider>
            <WorkspaceToaster />
          </QueryClientProvider>
        </ClerkProvider>
      </ThemeProvider>
    </React.StrictMode>
  );
}
