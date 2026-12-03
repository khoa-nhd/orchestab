import { tabsInOrder } from './ingest';
import type { AppState, Id, Tab } from './types';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** Longer than this between two looks at the clock, and the browser was not running (or the computer slept). */
const DOWNTIME = 5 * MINUTE;

function hostOf(url: string): string | undefined {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (host.startsWith('www.') ? host.slice(4) : host) || undefined;
  } catch {
    return undefined;
  }
}

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The domain someone means by what they typed: "https://www.GitHub.com/x" is "github.com". Undefined when it is none.
 * Lower case, without scheme, path, port or a leading "www.".
 */
export function normalizeDomain(input: string): string | undefined {
  let text = input.trim().toLowerCase();
  const scheme = /^([a-z][a-z0-9+.-]*):/.exec(text);
  if (scheme && !/^\d+$/.test(text.slice(scheme[0].length).split(/[/?#]/)[0] ?? '')) {
    if (!text.startsWith(`${scheme[0]}//`)) return undefined; // javascript:, mailto: and the like
    text = text.slice(scheme[0].length + 2);
  }
  text = text.split(/[/?#]/)[0]!.replace(/:\d*$/, '').replace(/^www\./, '');
  const labels = text.split('.');
  return text.length <= 253 && labels.every((l) => LABEL.test(l)) ? text : undefined;
}

/** True when the site, or one it is part of, is in the list. */
export function isExemptDomain(domains: string[], url: string): boolean {
  const host = hostOf(url);
  if (host === undefined) return false;
  return domains.some((entry) => {
    const d = normalizeDomain(entry);
    return d !== undefined && (host === d || host.endsWith(`.${d}`));
  });
}

/** True when the user said the tab never sleeps: itself, its group, or its site. Chrome is told so too. */
export function keepsAwake(state: AppState, tab: Tab): boolean {
  if (tab.neverSleep || state.groups[tab.groupId]?.neverSleep) return true;
  return isExemptDomain(state.settings.neverSleepDomains, tab.url);
}

/** True when a tab must be left alone by the autopilot (sleep and Inactive alike). */
export function isExempt(state: AppState, tab: Tab): boolean {
  return tab.audible || tab.pinned || tab.dirty || keepsAwake(state, tab);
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

/**
 * Idle time counts only while the browser runs: after a gap of more than 5 minutes since `lastSeenAt`, every tab's last
 * use moves forward by the gap. No change returns the identical state.
 */
export function discountDowntime(state: AppState, lastSeenAt: number, now: number): AppState {
  const gap = now - lastSeenAt;
  if (gap <= DOWNTIME) return state;
  const tabs = Object.fromEntries(Object.entries(state.tabs)
    .map(([id, t]) => [id, { ...t, lastActiveAt: Math.min(now, t.lastActiveAt + gap) }]));
  return { ...state, tabs };
}
