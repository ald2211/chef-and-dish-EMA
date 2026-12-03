import type { PropsWithChildren } from 'react';

export function ClerkProvider({ children }: PropsWithChildren) { return children; }
export function SignOutButton({ children }: PropsWithChildren) { return children; }

type AuthAppearance = { elements?: Record<string, string> };

export function SignIn({ appearance, signUpUrl }: { appearance?: AuthAppearance; signUpUrl: string }) {
  return <AuthForm appearance={appearance} switchUrl={signUpUrl} signingUp={false} />;
}

export function SignUp({ appearance, signInUrl }: { appearance?: AuthAppearance; signInUrl: string }) {
  return <AuthForm appearance={appearance} switchUrl={signInUrl} signingUp />;
}

function AuthForm({ appearance, switchUrl, signingUp }: { appearance?: AuthAppearance; switchUrl: string; signingUp: boolean }) {
  const styles = appearance?.elements;
  return <div className={styles?.rootBox}>
    <div className={styles?.cardBox}>
      <div className={styles?.card}>
        <div className={styles?.header}>
          <h1 className={styles?.headerTitle}>{signingUp ? 'Create your account' : 'Sign in to Chef & Dish'}</h1>
          <p className={styles?.headerSubtitle}>Continue to the workspace</p>
        </div>
        <form onSubmit={(event) => event.preventDefault()} className={styles?.form}>
          <label>Email address<input name="email" type="email" autoComplete="email" required className={styles?.formFieldInput} /></label>
          <label>Password<input name="password" type="password" autoComplete={signingUp ? 'new-password' : 'current-password'} required className={styles?.formFieldInput} /></label>
          <button type="submit" className={`button ${styles?.formButtonPrimary ?? ''}`}>Continue</button>
        </form>
      </div>
      <div className={styles?.footer}>
        {signingUp ? 'Already have an account? ' : 'New to Chef & Dish? '}
        <a className={styles?.footerActionLink} href={switchUrl}>{signingUp ? 'Sign in' : 'Sign up'}</a>
      </div>
    </div>
  </div>;
}

export function UserButton() {
  return <button type="button" className="size-11 rounded-full border border-border bg-secondary text-sm font-bold text-secondary-foreground" aria-label="Account menu">CD</button>;
}

export function useAuth() {
  const isSignedIn = sessionStorage.getItem('chef-and-dish-layout-signed-out') !== '1';
  return {
    getToken: async () => isSignedIn ? 'layout-test' : null,
    isLoaded: true,
    isSignedIn,
    sessionId: isSignedIn ? 'layout-session' : null,
    userId: isSignedIn ? 'layout-user' : null,
  };
}
