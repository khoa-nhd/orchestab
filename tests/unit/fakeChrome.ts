import type { SyncOp } from '../../src/core/groupSync';
import type { SnapGroup, Snapshot, SnapTab } from '../../src/core/ingest';
import type { AppState, GroupColor, Id } from '../../src/core/types';

export const COLORS: GroupColor[] = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];

export interface Created { groupId: Id; windowId: number; chromeGroupId: number; chromeTabIds: number[] }

let lastId = 10_000; // ids are never reused, as in a Chrome session

/**
 * Tab strips with Chrome's rules: pinned tabs come first and are never grouped, a group is contiguous and lives in
 * one window, a group without tabs is gone, and a tab that changes windows leaves its group.
 */
export class FakeChrome {
  tabs: SnapTab[];
  groups: SnapGroup[];

  constructor(snap: Snapshot) {
    const copy = structuredClone(snap);
    this.tabs = copy.tabs;
    this.groups = copy.groups;
    this.tidy();
  }

  snapshot(): Snapshot {
    this.tidy();
    return structuredClone({ tabs: this.tabs, groups: this.groups });
  }

  tab(id: number): SnapTab {
    const t = this.tabs.find((x) => x.chromeTabId === id);
    if (!t) throw new Error(`No tab with id: ${id}`);
    return t;
  }

  groupInfo(id: number): SnapGroup {
    const g = this.groups.find((x) => x.chromeGroupId === id);
    if (!g) throw new Error(`No group with id: ${id}`);
    return g;
  }

  strip(windowId: number): SnapTab[] {
    return this.tabs.filter((t) => t.windowId === windowId).sort((a, b) => a.index - b.index);
  }

  members(groupId: number): number[] {
    return this.tabs.filter((t) => t.chromeGroupId === groupId).sort((a, b) => a.index - b.index).map((t) => t.chromeTabId);
  }

  newTabId(): number {
    return ++lastId;
  }

  /** A tab opened from a grouped tab joins that group. */
  create(windowId: number, over: Partial<SnapTab> = {}): number {
    const chromeTabId = over.chromeTabId ?? ++lastId;
    const opener = over.openerTabId === undefined ? undefined : this.tab(over.openerTabId);
    const t: SnapTab = {
      chromeTabId, windowId, index: 0, url: `https://t${chromeTabId}.test/`, title: `T${chromeTabId}`, active: false,
      pinned: false, audible: false, discarded: false, chromeGroupId: opener?.chromeGroupId ?? -1, ...over,
    };
    const strip = this.strip(windowId);
    this.tabs.push(t);
    this.place(t, strip, opener ? strip.indexOf(opener) + 1 : strip.length);
    return chromeTabId;
  }

  close(id: number): void {
    this.tab(id);
    this.tabs = this.tabs.filter((t) => t.chromeTabId !== id);
    this.tidy();
  }

  activate(id: number): void {
    const t = this.tab(id);
    for (const x of this.strip(t.windowId)) x.active = x === t;
    if (t.chromeGroupId !== -1) this.groupInfo(t.chromeGroupId).collapsed = false;
  }

  setPinned(id: number, pinned: boolean): void {
    const t = this.tab(id);
    if (t.pinned === pinned) return;
    const others = this.strip(t.windowId).filter((x) => x !== t);
    t.pinned = pinned;
    t.chromeGroupId = -1;
    this.place(t, others, others.filter((x) => x.pinned).length);
  }

  /** Drag within the strip. Dropped inside a group the tab joins it; dropped away from its own group it leaves it. */
  drag(id: number, index: number): void {
    const t = this.tab(id);
    const others = this.strip(t.windowId).filter((x) => x !== t);
    const pins = others.filter((x) => x.pinned).length;
    const at = t.pinned ? Math.min(index, pins) : Math.min(Math.max(index, pins), others.length);
    const left = others[at - 1]?.chromeGroupId ?? -1;
    const right = others[at]?.chromeGroupId ?? -1;
    if (left !== -1 && left === right) t.chromeGroupId = left;
    else if (t.chromeGroupId !== left && t.chromeGroupId !== right && others.some((x) => x.chromeGroupId === t.chromeGroupId)) {
      t.chromeGroupId = -1;
    }
    this.place(t, others, at);
  }

  moveToWindow(id: number, windowId: number, index = Infinity): void {
    const t = this.tab(id);
    if (t.windowId === windowId) return;
    const others = this.strip(windowId);
    t.windowId = windowId;
    t.chromeGroupId = -1;
    t.active = false;
    this.place(t, others, t.pinned ? 0 : index);
  }

  /** A whole group dragged to another window keeps its id. */
  moveGroupToWindow(groupId: number, windowId: number): void {
    const g = this.groupInfo(groupId);
    const moving = this.strip(g.windowId).filter((t) => t.chromeGroupId === groupId);
    let index = this.strip(windowId).length;
    g.windowId = windowId;
    for (const t of moving) Object.assign(t, { windowId, active: false, index: index++ });
    this.tidy();
  }

  /** chrome.tabs.group: unpins; new groups keep strip order; tabs left of an existing group enter at its start. */
  group(ids: number[], groupId?: number, windowId?: number): number {
    const tabs = ids.map((id) => this.tab(id));
    if (tabs.length === 0) return -1;
    const win = windowId ?? tabs[0]!.windowId;
    const target = groupId ?? ++lastId;
    if (groupId !== undefined && this.groupInfo(groupId).windowId !== win) throw new Error('The group is in another window');
    for (const t of tabs) {
      if (t.pinned) this.setPinned(t.chromeTabId, false);
      if (t.windowId !== win) this.moveToWindow(t.chromeTabId, win);
    }
    const strip = this.strip(win);
    const moving = strip.filter((t) => tabs.includes(t) && t.chromeGroupId !== target);
    if (moving.length === 0) return target;
    const first = strip.findIndex((t) => (groupId === undefined ? moving.includes(t) : t.chromeGroupId === target));
    const before = moving.filter((t) => strip.indexOf(t) < first);
    const after = moving.filter((t) => !before.includes(t));
    const rest = strip.filter((t) => !moving.includes(t));
    if (groupId === undefined) {
      // A group the first tab leaves stays to the left of the new one.
      const left = strip[first]!.chromeGroupId;
      const last = left === -1 ? -1 : rest.findLastIndex((t) => t.chromeGroupId === left);
      const at = last >= 0 ? last + 1 : this.outside(rest, rest.filter((t) => strip.indexOf(t) < first).length);
      this.groups.push({ chromeGroupId: target, windowId: win, title: '', color: 'grey', collapsed: false });
      rest.splice(at, 0, ...moving);
    } else {
      rest.splice(rest.findIndex((t) => t.chromeGroupId === target), 0, ...before);
      rest.splice(rest.findLastIndex((t) => t.chromeGroupId === target) + 1, 0, ...after);
    }
    for (const t of moving) t.chromeGroupId = target;
    rest.forEach((t, i) => { t.index = i; });
    this.tidy();
    return target;
  }

  /** Each tab in turn leaves its group by the nearer end; the middle one of an odd number by the right. */
  ungroup(ids: number[]): void {
    for (const id of ids) {
      const t = this.tab(id);
      const g = t.chromeGroupId;
      if (g === -1) continue;
      const strip = this.strip(t.windowId);
      const others = strip.filter((x) => x !== t);
      const members = strip.filter((x) => x.chromeGroupId === g);
      const toLeft = members.indexOf(t) < Math.floor(members.length / 2);
      const first = strip.indexOf(members[0]!);
      t.chromeGroupId = -1;
      this.place(t, others, toLeft ? first : first + members.length - 1);
    }
  }

  /** Puts the listed tabs of a group in the given order, in the slots they already take. */
  order(groupId: number, ids: number[]): void {
    const tabs = ids.map((id) => this.tab(id));
    if (tabs.some((t) => t.chromeGroupId !== groupId)) throw new Error('order: not all tabs are in the group');
    const slots = tabs.map((t) => t.index).sort((a, b) => a - b);
    tabs.forEach((t, i) => { t.index = slots[i]!; });
    this.tidy();
  }

  /** Index `at`, or the end of the group it would split. */
  private outside(strip: SnapTab[], at: number): number {
    let i = Math.max(Math.min(at, strip.length), strip.filter((t) => t.pinned).length);
    while (i > 0 && i < strip.length && strip[i]!.chromeGroupId !== -1 && strip[i - 1]!.chromeGroupId === strip[i]!.chromeGroupId) i++;
    return i;
  }

  private place(t: SnapTab, others: SnapTab[], at: number): void {
    const next = [...others];
    next.splice(!t.pinned && t.chromeGroupId === -1 ? this.outside(others, at) : at, 0, t);
    next.forEach((x, i) => { x.index = i; });
    this.tidy();
  }

  private tidy(): void {
    for (const windowId of new Set(this.tabs.map((t) => t.windowId))) {
      const ended = new Set<number>();
      let prev: SnapTab | undefined;
      this.strip(windowId).forEach((t, i) => {
        t.index = i;
        if (t.pinned && (t.chromeGroupId !== -1 || (prev && !prev.pinned))) throw new Error('A pinned tab is grouped or out of place');
        if (prev && prev.chromeGroupId !== t.chromeGroupId) ended.add(prev.chromeGroupId);
        if (t.chromeGroupId !== -1) {
          if (ended.has(t.chromeGroupId)) throw new Error(`Group ${t.chromeGroupId} is not contiguous`);
          if (this.groupInfo(t.chromeGroupId).windowId !== windowId) throw new Error(`Group ${t.chromeGroupId} spans windows`);
        }
        prev = t;
      });
    }
    this.groups = this.groups.filter((g) => this.tabs.some((t) => t.chromeGroupId === g.chromeGroupId));
  }
}

/**
 * Runs sync ops the way the engine will: a created group gets the app group's title and color at once.
 * Anything Chrome would refuse, unpin or move to another window throws.
 */
export function applyOps(snap: Snapshot, ops: SyncOp[], state: AppState): { snap: Snapshot; created: Created[] } {
  const chrome = new FakeChrome(snap);
  const created: Created[] = [];
  for (const op of ops) {
    if (op.type === 'group') {
      if (op.chromeTabIds.length === 0) throw new Error('empty group op');
      for (const id of op.chromeTabIds) {
        const t = chrome.tab(id);
        if (t.pinned) throw new Error(`group op on pinned tab ${id}`);
        if (t.windowId !== op.windowId) throw new Error(`group op moves tab ${id} to another window`);
      }
      const id = chrome.group(op.chromeTabIds, op.chromeGroupId, op.windowId);
      if (op.chromeGroupId === undefined) {
        const { title, color } = state.groups[op.groupId]!;
        Object.assign(chrome.groupInfo(id), { title, color });
        created.push({ groupId: op.groupId, windowId: op.windowId, chromeGroupId: id, chromeTabIds: op.chromeTabIds });
      }
    } else if (op.type === 'ungroup') {
      chrome.ungroup(op.chromeTabIds);
    } else if (op.type === 'update') {
      const g = chrome.groupInfo(op.chromeGroupId);
      if (op.title !== undefined) g.title = op.title;
      if (op.color !== undefined) g.color = op.color;
      if (op.collapsed !== undefined) g.collapsed = op.collapsed;
    } else {
      chrome.order(op.chromeGroupId, op.chromeTabIds);
    }
  }
  return { snap: chrome.snapshot(), created };
}
