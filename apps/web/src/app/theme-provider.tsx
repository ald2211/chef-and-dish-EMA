import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';

type Theme = 'light' | 'dark';

const storageKey = 'chef-and-dish-theme';
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
const ThemeContext = createContext<{ theme: Theme; toggleTheme: () => void } | null>(null);

function parseTheme(value: string | null): Theme | null {
  return value === 'light' || value === 'dark' ? value : null;
}

function readPreference() {
  try {
    return parseTheme(localStorage.getItem(storageKey));
  } catch {
    return null;
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState(readPreference);
  const [systemDark, setSystemDark] = useState(() => systemTheme.matches);
  const theme = preference ?? (systemDark ? 'dark' : 'light');

  useEffect(() => {
    const onSystemChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    const onStorageChange = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) setPreference(readPreference());
    };
    systemTheme.addEventListener('change', onSystemChange);
    window.addEventListener('storage', onStorageChange);
    return () => {
      systemTheme.removeEventListener('change', onSystemChange);
      window.removeEventListener('storage', onStorageChange);
    };
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    const canvas = getComputedStyle(root).getPropertyValue('--canvas').trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', canvas);
  }, [theme]);

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setPreference(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // The in-memory preference still applies when storage is unavailable.
    }
  }

  return <ThemeContext.Provider value={{ theme, toggleTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme requires ThemeProvider');
  return value;
}
