import { describe, expect, it } from 'vitest';
import { accentVariables, contrast } from '../../src/ui/contrast';

const LIGHT_BG = '#f7f7f8';
const DARK_BG = '#0b0c0f';

describe('accent', () => {
  it('an accent with contrast under 4.5:1 gets black or white text, whichever is higher', () => {
    // A light accent: white text would have 1.5:1, black has more.
    const light = accentVariables('#7c8cff', 'dark');
    expect(contrast('#7c8cff', '#ffffff')).toBeLessThan(4.5);
    expect(light['--on-accent']).toBe('#000000');
    // A dark accent: black text would be unreadable, white wins.
    const dark = accentVariables('#3a0ca3', 'light');
    expect(dark['--on-accent']).toBe('#ffffff');
    expect(contrast('#3a0ca3', '#ffffff')).toBeGreaterThan(contrast('#3a0ca3', '#000000'));
    // A middle one: whichever is higher, even when both are under 4.5:1.
    const middle = accentVariables('#d0021b', 'light');
    const best = contrast('#d0021b', '#000000') > contrast('#d0021b', '#ffffff') ? '#000000' : '#ffffff';
    expect(middle['--on-accent']).toBe(best);
  });

  it.each([
    ['light', LIGHT_BG, '#ffd60a'], // yellow on a light page: 1.4:1
    ['dark', DARK_BG, '#1d1e6b'], // navy on a dark page
  ] as const)('a ring under 3:1 on the %s background is adjusted to reach it; the accent itself stays', (scheme, bg, accent) => {
    expect(contrast(accent, bg)).toBeLessThan(3);
    const v = accentVariables(accent, scheme);
    expect(v['--accent']).toBe(accent);
    expect(contrast(v['--accent-ring'], bg)).toBeGreaterThanOrEqual(3);
  });

  it.each([['light', LIGHT_BG], ['dark', DARK_BG]] as const)('a ring with enough contrast on %s is the accent', (scheme, bg) => {
    const accent = scheme === 'light' ? '#3a0ca3' : '#7c8cff';
    expect(contrast(accent, bg)).toBeGreaterThanOrEqual(3);
    expect(accentVariables(accent, scheme)['--accent-ring']).toBe(accent);
  });

  it('falls back to the default accent for a value that is not a color', () => {
    expect(accentVariables('red; background: url(x)', 'light')['--accent']).toBe('#7c8cff');
  });
});
