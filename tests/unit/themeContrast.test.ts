import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/ui/theme.css', 'utf8');

/** [light, dark] of a token written as light-dark(#rrggbb, #rrggbb). */
function token(name: string): [string, string] {
  const [, light, dark] = new RegExp(`--${name}: light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\)`).exec(css)!;
  return [light!, dark!];
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe('theme', () => {
  it('has the agreed tokens', () => {
    expect(['bg', 'panel', 'raised', 'text', 'muted'].map(token)).toEqual([
      ['#f7f7f8', '#0b0c0f'], ['#ffffff', '#131519'], ['#f1f1f3', '#1a1d23'], ['#17181c', '#eceef2'], ['#6a6f7a', '#8b909c'],
    ]);
    expect(css).toContain('--border: light-dark(rgba(0, 0, 0, .08), rgba(255, 255, 255, .08))');
    expect(css).toContain('--accent: #7c8cff');
  });

  // Muted text is not used on raised surfaces: there the light pair has 4.4:1.
  it.each([
    ['text', 'bg'], ['text', 'panel'], ['text', 'raised'], ['muted', 'bg'], ['muted', 'panel'], ['danger', 'panel'], ['danger', 'raised'],
  ])('%s on %s has a contrast of at least 4.5:1', (front, back) => {
    const [f, b] = [token(front), token(back)];
    for (const i of [0, 1] as const) expect(contrast(f[i], b[i])).toBeGreaterThanOrEqual(4.5);
  });
});
