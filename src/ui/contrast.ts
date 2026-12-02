/** Colors as WCAG measures them, and the accent's variants that stay readable. */

export const DEFAULT_ACCENT = '#7c8cff';
/** The page background of each scheme, as in theme.css. */
export const BACKGROUND = { light: '#f7f7f8', dark: '#0b0c0f' } as const;
export type Scheme = keyof typeof BACKGROUND;

type Rgb = [number, number, number];

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

export const isHexColor = (value: string): boolean => HEX.test(value);

function rgb(hex: string): Rgb {
  const h = hex.slice(1);
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16)) as Rgb;
}

const toHex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** `front` with opacity `alpha` laid over `back`. */
export function over(front: string, alpha: number, back: string): string {
  const [f, b] = [rgb(front), rgb(back)];
  return toHex(f.map((v, i) => v * alpha + b[i]! * (1 - alpha)) as Rgb);
}

/** Black or white, whichever reads better on the color. */
export const readableOn = (color: string): string => (contrast(color, '#000000') >= contrast(color, '#ffffff') ? '#000000' : '#ffffff');

/** The accent, made darker on a light page or lighter on a dark one until it has 3:1 there; else as it is. */
function ringOn(accent: string, scheme: Scheme): string {
  const bg = BACKGROUND[scheme];
  const toward = scheme === 'light' ? '#000000' : '#ffffff';
  for (let step = 0; step <= 20; step++) {
    const color = over(toward, step / 20, accent);
    if (contrast(color, bg) >= 3) return color === toHex(rgb(accent)) ? accent : color;
  }
  return toward;
}

/** The CSS variables of an accent on a page of this scheme. */
export function accentVariables(value: string, scheme: Scheme): Record<'--accent' | '--accent-ring' | '--on-accent', string> {
  const accent = isHexColor(value) ? value.toLowerCase() : DEFAULT_ACCENT;
  return { '--accent': accent, '--accent-ring': ringOn(accent, scheme), '--on-accent': readableOn(accent) };
}
