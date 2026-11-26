import type { PropsWithChildren } from 'react';

export function ClerkProvider({ children }: PropsWithChildren) { return children; }
export function SignInButton({ children }: PropsWithChildren) { return children; }
export function SignOutButton({ children }: PropsWithChildren) { return children; }

export function UserButton() {
  return <button type="button" className="size-11 rounded-full border border-border bg-secondary text-sm font-bold text-secondary-foreground" aria-label="Account menu">CD</button>;
}

export function useAuth() {
  return { getToken: async () => 'layout-test', isLoaded: true, isSignedIn: true, sessionId: 'layout-session', userId: 'layout-user' };
}
