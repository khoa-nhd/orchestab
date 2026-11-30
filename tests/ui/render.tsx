import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AppState } from '../../src/core/types';
import { App } from '../../src/ui/App';
import { fakeHost, type FakeHost } from './fakeHost';

export function renderApp(state: AppState, setUp: (host: FakeHost) => void = () => {}) {
  const host = fakeHost(state);
  setUp(host);
  const user = userEvent.setup();
  const view = render(<App host={host} />);
  const change = (edit: (s: AppState) => void) => act(() => host.change(edit));
  return { host, user, change, ...view };
}

export const tile = (id: string) => document.querySelector<HTMLButtonElement>(`button[data-tab-id="${id}"]`)!;
export const tiles = () => [...document.querySelectorAll<HTMLButtonElement>('button[data-tab-id]')].map((b) => b.dataset.tabId);
export const panel = (title: string) => screen.getByRole('heading', { name: title }).closest('section')!;
export const inPanel = (title: string) => within(panel(title));
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role^="menuitem"]')];
export const menuItems = () => items().map((i) => i.textContent);
export const item = (name: string) => {
  const found = items().filter((i) => i.textContent === name);
  if (found.length !== 1) throw new Error(`${found.length} menu items "${name}" among ${menuItems().join(', ')}`);
  return found[0]!;
};
