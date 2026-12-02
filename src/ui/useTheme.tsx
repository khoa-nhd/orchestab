import { useLayoutEffect, useSyncExternalStore } from 'react';
import type { Settings } from '../core/types';
import { accentVariables, type Scheme } from './contrast';

/** What boot.js puts on the page before React runs, so the first paint already has the theme. */
export const LOOK_KEY = 'orchestab.look';

const DARK = '(prefers-color-scheme: dark)';

function subscribeToScheme(listener: () => void): () => void {
  const query = window.matchMedia?.(DARK);
  query?.addEventListener('change', listener);
  return () => query?.removeEventListener('change', listener);
}

const systemIsDark = () => window.matchMedia?.(DARK).matches ?? false;

/** The scheme the page shows: the chosen one, or the system's, which can change at any time. */
export function useScheme(theme: Settings['theme']): Scheme {
  const dark = useSyncExternalStore(subscribeToScheme, systemIsDark);
  if (theme !== 'system') return theme;
  return dark ? 'dark' : 'light';
}

/** Puts the theme and the accent's variables on the document, where the stylesheet finds them. */
export function useTheme({ theme, accent }: Pick<Settings, 'theme' | 'accent'>): void {
  const scheme = useScheme(theme);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme; // "system" leaves the choice to prefers-color-scheme
    root.dataset.scheme = scheme;
    const vars = accentVariables(accent, scheme);
    for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
    try {
      // Both schemes: with "system", boot.js finds out which one applies.
      const cached = { light: accentVariables(accent, 'light'), dark: accentVariables(accent, 'dark') };
      localStorage.setItem(LOOK_KEY, JSON.stringify({ theme, vars: cached }));
    } catch { /* the next page starts with the default look for a moment */ }
  }, [theme, accent, scheme]);
}
