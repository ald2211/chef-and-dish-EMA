import { useEffect, useRef } from 'react';
import { createRootRouteWithContext, Link, Outlet } from '@tanstack/react-router';
import type { QueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { BrandMark } from '../app/brand.js';
import { ThemeToggle } from '../shared/components/theme-toggle.js';

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Outlet,
  notFoundComponent: NotFoundPage
});

function NotFoundPage() {
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Page not found | Chef & Dish';
    heading.current?.focus();
    return () => { document.title = previousTitle; };
  }, []);

  return <main className="auth-screen not-found-screen" aria-labelledby="not-found-title">
    <div className="access-card not-found-card">
      <div className="access-brand"><BrandMark /><span>Chef &amp; Dish</span><ThemeToggle /></div>
      <p className="eyebrow">404</p>
      <h1 id="not-found-title" ref={heading} tabIndex={-1}>Page not found</h1>
      <p className="muted">Check the address or return to the workspace.</p>
      <div className="access-actions">
        <Link to="/" replace className="button"><ArrowLeft aria-hidden="true" size={17} />Go to workspace</Link>
      </div>
    </div>
  </main>;
}
