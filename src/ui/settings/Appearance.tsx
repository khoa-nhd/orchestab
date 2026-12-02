import { ImageUp, Pipette } from 'lucide-react';
import { useRef, useState, type CSSProperties } from 'react';
import type { Settings } from '../../core/types';
import { wallpaperStore } from '../../host/wallpaperStore';
import { DEFAULT_ACCENT, isHexColor } from '../contrast';
import { useAppState } from '../useHost';
import { Choice, RangeField } from './fields';
import { useSetSettings } from './useSettings';
import { refusePicture } from './picture';

const ACCENTS: { name: string; color: string }[] = [
  { name: 'Indigo', color: DEFAULT_ACCENT }, { name: 'Blue', color: '#4c9aff' }, { name: 'Teal', color: '#2bb5a5' },
  { name: 'Green', color: '#3fb950' }, { name: 'Amber', color: '#f2a93b' }, { name: 'Coral', color: '#ff7a6b' },
  { name: 'Pink', color: '#ec6cb9' }, { name: 'Violet', color: '#a371f7' },
];
const DEFAULT_COLOR = '#2a3140';
/** Where Wallpaper puts the veil and panel strength: a slider shows its value there while it is dragged. */
const root = () => document.documentElement.style;

export function Appearance() {
  const { settings } = useAppState();
  const set = useSetSettings();
  const isPreset = ACCENTS.some((a) => a.color === settings.accent);
  return (
    <>
      <Choice
        label="Theme" value={settings.theme} onChange={(theme) => set({ theme })}
        options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]}
      />
      <fieldset className="setting choice-row">
        <legend className="setting-label">Accent</legend>
        <span className="swatches">
          {ACCENTS.map(({ name, color }) => (
            <label key={color} className="swatch" style={{ '--swatch': color } as CSSProperties} title={name}>
              <input type="radio" name="accent" aria-label={name} checked={settings.accent === color} onChange={() => set({ accent: color })} />
            </label>
          ))}
          <label
            className="swatch custom" title="Custom accent" data-checked={!isPreset || undefined}
            style={{ '--swatch': isHexColor(settings.accent) ? settings.accent : DEFAULT_ACCENT } as CSSProperties}
          >
            <input
              type="color" aria-label="Custom accent" value={isHexColor(settings.accent) ? settings.accent : DEFAULT_ACCENT}
              onChange={(e) => set({ accent: e.target.value.toLowerCase() })}
            />
            <Pipette size={12} aria-hidden="true" />
          </label>
        </span>
      </fieldset>
      <WallpaperSetting wallpaper={settings.wallpaper} set={set} />
      {settings.wallpaper.kind === 'image' && (
        <RangeField
          label="Wallpaper dimming" unit="%" value={settings.wallpaperDim} min={0} max={90}
          onPreview={(dim) => root().setProperty('--wallpaper-alpha', String(dim / 100))} onCommit={(wallpaperDim) => set({ wallpaperDim })}
        />
      )}
      {settings.wallpaper.kind !== 'none' && (
        <RangeField
          label="Panel opacity" unit="%" value={settings.panelOpacity} min={40} max={100}
          onPreview={(opacity) => root().setProperty('--panel-opacity', `${opacity}%`)} onCommit={(panelOpacity) => set({ panelOpacity })}
        />
      )}
      <Choice
        label="Columns" value={settings.columns} onChange={(columns) => set({ columns })}
        options={([2, 3, 4, 5, 6] as const).map((n) => ({ value: n, label: String(n), name: `${n} columns` }))}
      />
      <Choice
        label="Clock" value={settings.clock} onChange={(clock) => set({ clock })}
        options={[{ value: 'off', label: 'Off' }, { value: '12h', label: '12-hour' }, { value: '24h', label: '24-hour' }]}
      />
    </>
  );
}

function WallpaperSetting({ wallpaper, set }: { wallpaper: Settings['wallpaper']; set: (patch: Partial<Settings>) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const lastColor = useRef(wallpaper.kind === 'color' ? wallpaper.color : DEFAULT_COLOR);
  if (wallpaper.kind === 'color') lastColor.current = wallpaper.color;

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(undefined);
    try {
      const refusal = await refusePicture(file);
      if (refusal) return setError(refusal);
      await wallpaperStore.set(file);
      if (wallpaper.kind !== 'image') set({ wallpaper: { kind: 'image' } });
    } catch {
      setError('The picture could not be saved');
    } finally {
      setBusy(false);
    }
  };
  const pick = (kind: Settings['wallpaper']['kind']) => {
    setError(undefined);
    if (kind === 'none') set({ wallpaper: { kind: 'none' } });
    else if (kind === 'color') set({ wallpaper: { kind: 'color', color: lastColor.current } });
    else input.current!.click(); // the picture comes first: none is shown until one is chosen
  };
  return (
    <div className="setting-group">
      <Choice
        label="Wallpaper" value={wallpaper.kind} onChange={pick}
        options={[{ value: 'none', label: 'None' }, { value: 'color', label: 'Color' }, { value: 'image', label: 'Picture' }]}
      />
      <div className="setting-actions">
        {wallpaper.kind === 'color' && (
          <label className="color-field">
            <input
              type="color" aria-label="Wallpaper color" value={isHexColor(wallpaper.color) ? wallpaper.color : DEFAULT_COLOR}
              onChange={(e) => set({ wallpaper: { kind: 'color', color: e.target.value.toLowerCase() } })}
            />
            <span>{wallpaper.color}</span>
          </label>
        )}
        <button className="button" disabled={busy} onClick={() => input.current!.click()}>
          <ImageUp size={14} aria-hidden="true" />{wallpaper.kind === 'image' ? 'Change picture' : 'Choose picture'}
        </button>
        <input
          ref={input} type="file" hidden aria-label="Wallpaper picture" accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
          onChange={(e) => {
            void choose(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      <p className="setting-help">PNG, JPEG, WebP, AVIF or GIF, up to 20 MB. Kept on this computer only.</p>
      {error && <p role="alert" className="setting-error">{error}</p>}
    </div>
  );
}
