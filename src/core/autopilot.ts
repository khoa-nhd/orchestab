import { tabsInOrder } from './ingest';
import type { AppState, Id, Tab } from './types';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function hostOf(url: string): string | undefined {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (host.startsWith('www.') ? host.slice(4) : host) || undefined;
  } catch {
    return undefined;
  }
}

/** True when the site, or one it is part of, is in the list. */
export function isExemptDomain(domains: string[], url: string): boolean {
  const host = hostOf(url);
  if (host === undefined) return false;
  return domains.some((entry) => {
    const d = entry.trim().toLowerCase();
    return d !== '' && (host === d || host.endsWith(`.${d}`));
  });
}

/** True when a tab must be left alone by the autopilot (sleep and Inactive alike). */
export function isExempt(state: AppState, tab: Tab): boolean {
  if (tab.audible || tab.pinned || tab.dirty || tab.neverSleep) return true;
  if (state.groups[tab.groupId]?.neverSleep) return true;
  return isExemptDomain(state.settings.neverSleepDomains, tab.url);
}

/** Which tabs to sleep and which to move to Inactive now. A tab due for both is only in inactiveIds. */
export function planAutopilot(state: AppState, now: number): { sleepIds: Id[]; inactiveIds: Id[] } {
  const { settings } = state;
  const sleepIds: Id[] = [];
  const inactiveIds: Id[] = [];
  const seen = new Set<Id>();
  for (const tab of tabsInOrder(state)) {
    if (seen.has(tab.id)) continue;
    seen.add(tab.id);
    if (tab.active || tab.status === 'inactive' || isExempt(state, tab)) continue;
    const idle = now - tab.lastActiveAt;
    if (settings.inactiveEnabled && idle >= settings.inactiveAfterDays * DAY) inactiveIds.push(tab.id);
    else if (settings.sleepEnabled && tab.status === 'open' && idle >= settings.sleepAfterMinutes * MINUTE) sleepIds.push(tab.id);
  }
  return { sleepIds, inactiveIds };
}
