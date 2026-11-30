import type { Group, GroupColor, Tab } from '../core/types';

export const GROUP_COLORS: GroupColor[] = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];

export const groupTitle = (group: Pick<Group, 'title'>) => group.title.trim() || 'Untitled';

export function hostname(url: string): string {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

export const tabTitle = (tab: Pick<Tab, 'title' | 'url'>) => tab.title.trim() || hostname(tab.url);

/** The first letter or digit of a name, for an avatar. */
export const initial = (name: string) => (/[\p{L}\p{N}]/u.exec(name)?.[0] ?? '#').toUpperCase();
