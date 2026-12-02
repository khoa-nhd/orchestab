import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../../src/core/types';
import { addTab, baseState, type FakeHost } from './fakeHost';
import { renderApp } from './render';

const WEB = { sleep: false, liveTabs: false, chromeGroups: false, newTabOverride: false };
const web = (host: FakeHost) => { host.capabilities = WEB; };
const banner = () => screen.queryByRole('region', { name: 'Install the extension' });

function zipThere(found: boolean) {
  const fetch = vi.fn(async () => new Response(null, { status: found ? 200 : 404 }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('install banner', () => {
  it('shows on the web version, says what the extension adds, and stays away once dismissed', async () => {
    const { user, unmount } = renderApp(baseState(), web);
    expect(banner()!.textContent).toMatch(/switch back to any open tab/i);
    expect(banner()!.textContent).toMatch(/sleep/i);
    expect(banner()!.textContent).toMatch(/tab groups/i);
    await user.click(within(banner()!).getByRole('button', { name: 'Dismiss' }));
    expect(banner()).toBeNull();
    unmount();
    renderApp(baseState(), web); // the page loaded again
    expect(banner()).toBeNull();
  });

  it('is not shown in the extension', () => {
    renderApp(baseState());
    expect(banner()).toBeNull();
  });

  it('How to install gives the three steps and the download when the zip is beside the page', async () => {
    const fetch = zipThere(true);
    const { user } = renderApp(baseState(), web);
    await user.click(within(banner()!).getByRole('button', { name: 'How to install' }));
    const dialog = screen.getByRole('dialog', { name: 'Install the Chrome extension' });
    const steps = within(dialog).getAllByRole('listitem').map((li) => li.textContent);
    expect(steps).toHaveLength(3);
    expect(steps[0]).toMatch(/unzip/i);
    expect(steps[1]).toMatch(/chrome:\/\/extensions.*Developer mode/);
    expect(steps[2]).toMatch(/Load unpacked/);
    expect((await within(dialog).findByRole('link', { name: /Download/ })).getAttribute('href')).toBe('./orchestab-extension.zip');
    expect(fetch).toHaveBeenCalledWith('./orchestab-extension.zip', { method: 'HEAD' });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(within(banner()!).getByRole('button', { name: 'How to install' }));
  });

  it('hides the download when the zip is not there', async () => {
    const fetch = zipThere(false);
    const { user } = renderApp(baseState(), web);
    await user.click(within(banner()!).getByRole('button', { name: 'How to install' }));
    const dialog = screen.getByRole('dialog', { name: 'Install the Chrome extension' });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => { await fetch.mock.results[0]!.value; }); // the answer is in
    expect(within(dialog).queryByRole('link', { name: /Download/ })).toBeNull();
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(3);
  });
});

describe('first run on the web', () => {
  const empty = () => screen.getByText(/Open a page to start, import your bookmarks, or install the extension/);

  it('suggests opening a site, importing bookmarks or installing the extension', async () => {
    zipThere(false);
    const { user } = renderApp(baseState(), web);
    const text = empty().closest('p')!;
    expect(within(text).getByRole('button', { name: 'Import bookmarks' })).toBeTruthy();
    await user.click(within(text).getByRole('button', { name: 'Open a page' }));
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Search or enter address' }));
    await user.keyboard('{Escape}');
    await user.click(within(empty().closest('p')!).getByRole('button', { name: 'Install the extension' }));
    expect(screen.getByRole('dialog', { name: 'Install the Chrome extension' })).toBeTruthy();
  });

  it('is said only while the workspace has no tabs, and never in the extension', () => {
    const state: AppState = baseState();
    addTab(state, 'u1', 't1');
    const { unmount } = renderApp(state, web);
    expect(screen.queryByText(/install the extension/)).toBeNull();
    unmount();
    renderApp(baseState());
    expect(screen.queryByText(/install the extension/)).toBeNull();
    expect(screen.getByText('No loose tabs.')).toBeTruthy();
  });
});
