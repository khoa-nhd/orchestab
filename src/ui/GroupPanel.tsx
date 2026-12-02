import { Coffee, Ellipsis, Plus } from 'lucide-react';
import { memo, useState } from 'react';
import { isExemptDomain } from '../core/autopilot';
import { sameValue } from '../core/commands/board';
import { resolveInput } from '../core/search';
import type { Group, Tab } from '../core/types';
import { MenuButton, menuPoint, useMenu } from './ContextMenu';
import { colorItems, groupItems } from './groupMenu';
import { InlineInput } from './InlineInput';
import { groupTitle } from './names';
import { PanelFrame } from './PanelFrame';
import { TabTile } from './TabTile';
import { useDispatch, useHost } from './useHost';
import { useUi } from './useUi';
import { ViewMenu } from './ViewMenu';
import { ImportBookmarks } from './widgets/ImportBookmarks';

interface Props {
  group: Group; tabs: Tab[]; exemptDomains: string[];
  /** The web version with nothing in the workspace yet: say what can be done. */
  welcome?: boolean;
}

function Panel({ group, tabs, exemptDomains, welcome = false }: Props) {
  const host = useHost();
  const dispatch = useDispatch();
  const ui = useUi();
  const openMenu = useMenu();
  const [adding, setAdding] = useState(false);
  const { id, view, color } = group;
  const title = groupTitle(group);
  const update = (patch: Partial<Pick<Group, 'title' | 'view' | 'collapsed'>>) => dispatch({ type: 'updateGroup', id, patch });
  const items = () => groupItems(host, group, dispatch, ui);
  const add = () => {
    if (group.collapsed) update({ collapsed: false });
    setAdding(true);
  };

  return (
    <PanelFrame
      panel={{ kind: 'group', id }} title={title} collapsed={group.collapsed} color={color}
      onToggle={() => update({ collapsed: !group.collapsed })}
      lead={group.kind === 'normal' && (
        <MenuButton className="color-button" label={`Color of ${title}`} title="Color" menu="Color" items={() => colorItems(group, dispatch)}>
          <span className="dot" />
        </MenuButton>
      )}
      aside={(
        <>
          <span className="panel-count" title={`${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'}`}>{tabs.length}</span>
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
          <MenuButton className="icon-button" label={`Options of ${title}`} title="Options" menu={title} items={items}>
            <Ellipsis size={14} />
          </MenuButton>
        </>
      )}
      onContextMenu={(e) => {
        if (e.target instanceof HTMLInputElement) return; // the browser's own menu: paste
        e.preventDefault();
        const button = e.currentTarget.querySelector<HTMLElement>('[aria-haspopup="menu"]:last-child');
        openMenu({ label: title, items: items(), at: menuPoint(e), opener: button ?? e.currentTarget });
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
          {tabs.map((tab) => (
            <TabTile
              key={tab.id} tab={tab} exemptDomain={isExemptDomain(exemptDomains, tab.url)}
              layout={view.layout} size={view.size} createGroup={ui.createGroup}
            />
          ))}
        </ul>
      ) : !adding && (welcome ? (
        <p className="panel-empty panel-welcome">
          <span>Open a page to start, import your bookmarks, or install the extension to see every tab here.</span>
          <button className="link-button" onClick={add}>Open a page</button>
          <ImportBookmarks workspaceId={group.workspaceId} link />
          <button className="link-button" onClick={() => ui.setInstallHelpOpen(true)}>Install the extension</button>
        </p>
      ) : (
        <p className="panel-empty">
          {group.kind === 'ungrouped' ? 'No loose tabs.' : 'This group is empty.'}
          <button className="link-button" onClick={add}>Open a page</button>
        </p>
      ))}
    </PanelFrame>
  );
}

/** Compared by value, like the tiles in it. */
export const GroupPanel = memo(Panel, sameValue);
