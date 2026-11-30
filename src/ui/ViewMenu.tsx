import { Grip, LayoutGrid, Rows3, Type } from 'lucide-react';
import type { View } from '../core/types';
import { useMenu } from './ContextMenu';
import type { MenuItem } from './MenuList';

const LAYOUTS = [
  { layout: 'list', label: 'List', icon: Rows3 },
  { layout: 'grid', label: 'Icon grid', icon: LayoutGrid },
  { layout: 'text', label: 'Text only', icon: Type },
  { layout: 'icon', label: 'Icon only', icon: Grip },
] as const;
const SIZES = [{ size: 'S', label: 'Small' }, { size: 'M', label: 'Medium' }, { size: 'L', label: 'Large' }] as const;

export function viewItems(view: View, change: (view: View) => void): MenuItem[] {
  return [
    ...LAYOUTS.map(({ layout, label, icon }): MenuItem => ({
      label, icon, radio: true, checked: view.layout === layout, onSelect: () => change({ ...view, layout }),
    })),
    'separator',
    ...SIZES.map(({ size, label }): MenuItem => ({
      label, radio: true, checked: view.size === size, onSelect: () => change({ ...view, size }),
    })),
  ];
}

/** The button that changes how a panel shows its contents. */
export function ViewMenu({ title, view, change }: { title: string; view: View; change: (view: View) => void }) {
  const openMenu = useMenu();
  const Icon = LAYOUTS.find((l) => l.layout === view.layout)!.icon;
  return (
    <button
      className="icon-button" aria-label={`View of ${title}`} title="View" aria-haspopup="menu"
      onClick={(e) => openMenu({ label: 'View', items: viewItems(view, change), at: e.currentTarget, opener: e.currentTarget })}
    >
      <Icon size={14} />
    </button>
  );
}
