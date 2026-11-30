import { Coffee, Ellipsis, Plus } from 'lucide-react';
import { memo, useState } from 'react';
import { sameValue } from '../core/commands/board';
import { resolveInput } from '../core/search';
import type { Group, Tab } from '../core/types';
import { menuPoint, useMenu, type Menu } from './ContextMenu';
import { colorItems, groupItems } from './groupMenu';
import { InlineInput } from './InlineInput';
import { groupTitle } from './names';
import { PanelFrame } from './PanelFrame';
import { TabTile } from './TabTile';
import { useDispatch, useHost } from './useHost';
import { useUi } from './useUi';
import { ViewMenu } from './ViewMenu';

function Panel({ group, tabs }: { group: Group; tabs: Tab[] }) {
  const host = useHost();
  const dispatch = useDispatch();
  const ui = useUi();
  const openMenu = useMenu();
  const [adding, setAdding] = useState(false);
  const { id, view, color } = group;
  const title = groupTitle(group);
  const update = (patch: Partial<Pick<Group, 'title' | 'view' | 'collapsed'>>) => dispatch({ type: 'updateGroup', id, patch });
  const groupMenu = (at: Menu['at'], opener: HTMLElement) => {
    openMenu({ label: title, items: groupItems(host, group, dispatch, ui), at, opener });
  };
  const add = () => {
    if (group.collapsed) update({ collapsed: false });
    setAdding(true);
  };

  return (
    <PanelFrame
      panel={{ kind: 'group', id }} title={title} collapsed={group.collapsed} color={color}
      onToggle={() => update({ collapsed: !group.collapsed })}
      lead={group.kind === 'normal' && (
        <button
          className="color-button" aria-label={`Color of ${title}`} title="Color" aria-haspopup="menu"
          onClick={(e) => openMenu({ label: 'Color', items: colorItems(group, dispatch), at: e.currentTarget, opener: e.currentTarget })}
        >
          <span className="dot" />
        </button>
      )}
      aside={(
        <>
          <span className="panel-count" aria-label={`${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'}`}>{tabs.length}</span>
          {group.neverSleep && host.capabilities.sleep && (
            <span className="tile-mark" role="img" aria-label="Never sleeps" title="Never sleeps"><Coffee size={12} /></span>
          )}
        </>
      )}
      rename={group.kind === 'normal' ? {
        label: 'Group name', value: group.title, active: ui.renamingGroupId === id,
        start: () => ui.setRenamingGroupId(id), stop: () => ui.setRenamingGroupId(null),
        submit: (text) => { if (text.trim() !== group.title) update({ title: text.trim() }); },
      } : undefined}
      actions={(
        <>
          <button className="icon-button" aria-label={`Open a page in ${title}`} title="Open a page" onClick={add}><Plus size={14} /></button>
          <ViewMenu title={title} view={view} change={(next) => update({ view: next })} />
          <button
            className="icon-button" aria-label={`Options of ${title}`} title="Options" aria-haspopup="menu"
            onClick={(e) => groupMenu(e.currentTarget, e.currentTarget)}
          >
            <Ellipsis size={14} />
          </button>
        </>
      )}
      onContextMenu={(e) => {
        if (e.target instanceof HTMLInputElement) return; // the browser's own menu: paste
        e.preventDefault();
        const button = e.currentTarget.querySelector<HTMLElement>('[aria-haspopup="menu"]:last-child');
        groupMenu(menuPoint(e), button ?? e.currentTarget);
      }}
    >
      {adding && (
        <InlineInput
          className="panel-add" label="Search or enter address" placeholder="Search or enter address" onBlur="cancel"
          submit={(text) => { if (text.trim()) dispatch({ type: 'openUrl', url: resolveInput(text), groupId: id }); }}
          close={() => setAdding(false)}
        />
      )}
      {tabs.length > 0 ? (
        <ul className="tiles" data-layout={view.layout} data-size={view.size}>
          {tabs.map((tab) => <TabTile key={tab.id} tab={tab} layout={view.layout} size={view.size} createGroup={ui.createGroup} />)}
        </ul>
      ) : !adding && (
        <p className="panel-empty">
          {group.kind === 'ungrouped' ? 'No loose tabs.' : 'This group is empty.'}
          <button className="link-button" onClick={add}>Open a page</button>
        </p>
      )}
    </PanelFrame>
  );
}

/** Compared by value, like the tiles in it. */
export const GroupPanel = memo(Panel, sameValue);
