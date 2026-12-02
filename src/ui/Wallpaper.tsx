import { useEffect, useLayoutEffect, useState } from 'react';
import type { Settings } from '../core/types';
import { wallpaperStore } from '../host/wallpaperStore';
import { isHexColor } from './contrast';
import './wallpaper.css';

/** The address of the stored picture while it is shown, following changes made on any page. */
function usePicture(wanted: boolean): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    let shown: string | undefined;
    const show = (next: string | undefined) => {
      if (shown) URL.revokeObjectURL(shown);
      shown = next;
      setUrl(next);
    };
    const load = async () => {
      const blob = await wallpaperStore.get().catch(() => null);
      if (live) show(blob ? URL.createObjectURL(blob) : undefined);
    };
    void load();
    const unsubscribe = wallpaperStore.subscribe(() => void load());
    return () => {
      live = false;
      unsubscribe();
      show(undefined);
    };
  }, [wanted]);
  return wanted ? url : undefined;
}

/** The picture or color behind the board; a picture lies under a veil that keeps text readable (`dim`). */
export function Wallpaper({ wallpaper, dim, panelOpacity }: { wallpaper: Settings['wallpaper']; dim: number; panelOpacity: number }) {
  const picture = usePicture(wallpaper.kind === 'image');
  const color = wallpaper.kind === 'color' && isHexColor(wallpaper.color) ? wallpaper.color : undefined;
  const kind = picture ? 'image' : color ? 'color' : undefined;
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (kind) root.dataset.wallpaper = kind;
    else delete root.dataset.wallpaper;
  }, [kind]);
  /** The veil and panel strength, on the root so the veil and the panels outside this component use them too. */
  useLayoutEffect(() => {
    const style = document.documentElement.style;
    if (kind) {
      style.setProperty('--wallpaper-alpha', String(dim / 100));
      style.setProperty('--panel-opacity', `${panelOpacity}%`);
    } else {
      style.removeProperty('--wallpaper-alpha');
      style.removeProperty('--panel-opacity');
    }
  }, [kind, dim, panelOpacity]);
  useEffect(() => () => {
    const root = document.documentElement;
    delete root.dataset.wallpaper;
    root.style.removeProperty('--wallpaper-alpha');
    root.style.removeProperty('--panel-opacity');
  }, []);
  if (!kind) return null;
  return (
    <div
      className="wallpaper" aria-hidden="true" data-kind={kind}
      style={picture ? { backgroundImage: `url("${picture}")` } : { backgroundColor: color }}
    />
  );
}
