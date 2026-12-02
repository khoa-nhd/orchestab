import { clampDelay, DELAY_RANGES, settingsSchema } from '../schema';
import type { AppState, Command } from '../types';
import { resizeBoards, sameValue } from './board';

type Cmd<T extends Command['type']> = Extract<Command, { type: T }>;

export function updateSettings(s: AppState, c: Cmd<'updateSettings'>): boolean {
  const shape: Record<string, { safeParse(v: unknown): { success: boolean; data?: unknown } }> = settingsSchema.shape;
  const settings = s.settings as unknown as Record<string, unknown>;
  let changed = false;
  for (const [key, raw] of Object.entries(c.patch)) {
    const rule = Object.prototype.hasOwnProperty.call(shape, key) ? shape[key] : undefined;
    if (!rule) continue;
    let value: unknown = raw;
    if (Object.hasOwn(DELAY_RANGES, key) && typeof raw === 'number' && Number.isFinite(raw)) {
      value = clampDelay(key as keyof typeof DELAY_RANGES, raw);
    }
    const parsed = rule.safeParse(value);
    if (!parsed.success || sameValue(settings[key], parsed.data)) continue;
    settings[key] = parsed.data;
    changed = true;
  }
  if (changed) resizeBoards(s, s.settings.columns);
  return changed;
}
