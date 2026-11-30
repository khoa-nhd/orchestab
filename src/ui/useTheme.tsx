import { useLayoutEffect } from 'react';
import type { Settings } from '../core/types';

/** Puts the theme and the accent on the document, where the stylesheet finds them. */
export function useTheme({ theme, accent }: Pick<Settings, 'theme' | 'accent'>): void {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme; // "system" leaves the choice to prefers-color-scheme
    root.style.setProperty('--accent', accent);
  }, [theme, accent]);
}
