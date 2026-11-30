import { isHiddenUrl, type SnapGroup, type Snapshot, type SnapTab } from '../core/ingest';
import { isAllowedUrl } from '../core/schema';
import type { ChromeTab } from './chromeApi';

const isBlank = (url: string) => url === '' || url === 'about:blank';

/**
 * What ingest and mergeGroups get to see of Chrome. `hidden` lists the tabs that show a page without a tile. A tab
 * that is only on its way to another page is not among them: it keeps its tile, and gets none before it arrives.
 */
export function toSnapshot(
  tabs: ChromeTab[], groups: SnapGroup[], origin: string, isPending: (id: number) => boolean,
): { snap: Snapshot; hidden: number[] } {
  const hidden: number[] = [];
  const shown = tabs.flatMap((t): SnapTab[] => {
    const next = t.pendingUrl !== undefined && isAllowedUrl(t.pendingUrl) && !isHiddenUrl(t.pendingUrl, origin) ? t.pendingUrl : undefined;
    let { url, title } = t;
    if (isBlank(url) && next !== undefined) url = next;
    if (isHiddenUrl(url, origin)) {
      if (!t.pendingUrl && !(isBlank(url) && t.loading) && !isPending(t.id)) {
        hidden.push(t.id);
        return [];
      }
      url = ''; // neither followed nor imported
      title = '';
    }
    return [{
      chromeTabId: t.id, windowId: t.windowId, index: t.index, url, title, active: t.active, pinned: t.pinned, audible: t.audible,
      discarded: t.discarded, chromeGroupId: t.groupId, ...(t.openerTabId === undefined ? {} : { openerTabId: t.openerTabId }),
    }];
  });
  return { snap: { tabs: shown, groups }, hidden };
}
