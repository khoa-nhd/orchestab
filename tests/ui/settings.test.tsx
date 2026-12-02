import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { serializeBackup } from '../../src/core/schema';
import type { AppState } from '../../src/core/types';
import { addGroup, addLinks, addNote, addTab, addWorkspace, baseState } from './fakeHost';
import { renderApp } from './render';

// kept: the picture an import replaced, for Undo import; undefined when none is kept.
const memory = vi.hoisted(() => ({ blob: null as Blob | null, kept: undefined as Blob | null | undefined, listeners: new Set<() => void>() }));
vi.mock('../../src/host/wallpaperStore', () => {
  const tell = () => { for (const l of [...memory.listeners]) l(); };
  return {
    wallpaperStore: {
      get: async () => memory.blob,
      set: async (b: Blob) => { memory.blob = b; tell(); },
      clear: async () => { memory.blob = null; tell(); },
      subscribe: (l: () => void) => { memory.listeners.add(l); return () => { memory.listeners.delete(l); }; },
      keepForUndo: async () => { memory.kept = memory.blob; },
      restoreKept: async () => {
        if (memory.kept === undefined) return;
        memory.blob = memory.kept;
        memory.kept = undefined;
        tell();
      },
    },
  };
});

/** prefers-color-scheme, which the test can change. */
const scheme = { dark: false, listeners: new Set<() => void>() };
function setDark(dark: boolean) {
  scheme.dark = dark;
  for (const l of [...scheme.listeners]) l();
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0];
const png = (name = 'a.png', type = 'image/png') => new File([new Uint8Array(PNG)], name, { type });

beforeEach(() => {
  memory.blob = null;
  memory.kept = undefined;
  memory.listeners.clear();
  localStorage.clear();
  scheme.dark = false;
  scheme.listeners.clear();
  window.matchMedia = vi.fn((query: string) => ({
    get matches() { return query.includes('dark') && scheme.dark; },
    media: query,
    addEventListener: (_: string, l: () => void) => scheme.listeners.add(l),
    removeEventListener: (_: string, l: () => void) => scheme.listeners.delete(l),
  })) as unknown as typeof window.matchMedia;
  let urls = 0;
  URL.createObjectURL = vi.fn(() => `blob:wallpaper-${++urls}`);
  URL.revokeObjectURL = vi.fn();
  globalThis.createImageBitmap = vi.fn(async () => ({ close: () => {} })) as unknown as typeof createImageBitmap;
});

async function openSettings(state: AppState = baseState(), setUp?: Parameters<typeof renderApp>[1]) {
  const app = renderApp(state, setUp);
  await app.user.click(screen.getByRole('button', { name: 'Settings' }));
  const dialog = await screen.findByRole('dialog', { name: 'Settings' });
  return { ...app, dialog, inDialog: within(dialog) };
}

const PICTURE = `data:image/png;base64,${btoa(String.fromCharCode(...PNG))}`;

/** Chooses a backup file in the open panel and replaces with it. */
async function importBackup(app: Awaited<ReturnType<typeof openSettings>>, text: string) {
  fireEvent.change(app.inDialog.getByLabelText('Backup file'), { target: { files: [new File([text], 'b.json')] } });
  await app.user.click(await app.inDialog.findByRole('button', { name: 'Replace' }));
}

const settingsSent = (sent: { type: string }[]) => sent.filter((c) => c.type === 'updateSettings');
const variable = (name: string) => document.documentElement.style.getPropertyValue(name);

describe('settings', () => {
  it('opens as a dialog that keeps the focus, closes on Escape and gives the focus back', async () => {
    const { user, dialog, inDialog } = await openSettings();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(inDialog.getAllByRole('heading').map((h) => h.textContent))
      .toEqual(['Settings', 'Appearance', 'Tabs & memory', 'Chrome', 'Backup', 'About']);
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Settings' }));
  });

  it('changes both delays, and disables sleep and Inactive independently', async () => {
    const { user, host, inDialog } = await openSettings();
    const minutes = inDialog.getByRole<HTMLInputElement>('textbox', { name: 'Sleep after (minutes)' });
    const days = inDialog.getByRole<HTMLInputElement>('textbox', { name: 'Move to Inactive after (days)' });
    expect(minutes.value).toBe('30');
    expect(days.value).toBe('7');

    await user.clear(minutes);
    await user.type(minutes, '45{Enter}');
    await user.clear(days);
    await user.type(days, '10');
    await user.tab();
    expect(host.getState().settings).toMatchObject({ sleepAfterMinutes: 45, inactiveAfterDays: 10 });

    await user.clear(minutes);
    await user.type(minutes, '0{Enter}');
    expect(inDialog.getByText('Enter a whole number from 1 to 1440')).toBeTruthy();
    expect(minutes.value).toBe('45');
    await user.clear(days);
    await user.type(days, '400');
    await user.tab();
    expect(inDialog.getByText('Enter a whole number from 1 to 365')).toBeTruthy();
    expect(days.value).toBe('10');
    expect(settingsSent(host.sent)).toHaveLength(2);

    await user.click(inDialog.getByRole('switch', { name: 'Put idle tabs to sleep' }));
    expect(host.getState().settings).toMatchObject({ sleepEnabled: false, inactiveEnabled: true });
    expect((minutes as HTMLInputElement).disabled).toBe(true);
    expect((days as HTMLInputElement).disabled).toBe(false);
    await user.click(inDialog.getByRole('switch', { name: 'Move idle tabs to Inactive' }));
    expect(host.getState().settings).toMatchObject({ sleepEnabled: false, inactiveEnabled: false });
    expect((days as HTMLInputElement).disabled).toBe(true);
    await user.click(inDialog.getByRole('switch', { name: 'Put idle tabs to sleep' }));
    expect(host.getState().settings).toMatchObject({ sleepEnabled: true, inactiveEnabled: false, sleepAfterMinutes: 45 });
  });

  it('edits exempt domains, storing "https://www.GitHub.com/x" as "github.com"', async () => {
    const { user, host, inDialog } = await openSettings();
    const field = inDialog.getByRole<HTMLInputElement>('textbox', { name: 'Never sleep on' });
    await user.type(field, 'https://www.GitHub.com/x{Enter}');
    expect(host.getState().settings.neverSleepDomains).toEqual(['github.com']);
    expect(field.value).toBe('');
    expect(inDialog.getByRole('listitem').textContent).toContain('github.com');

    await user.type(field, 'GITHUB.com{Enter}');
    expect(host.getState().settings.neverSleepDomains).toEqual(['github.com']);
    expect(settingsSent(host.sent)).toHaveLength(1);

    await user.type(field, 'not a domain{Enter}');
    expect(inDialog.getByText('Enter a domain like example.com')).toBeTruthy();
    expect(field.value).toBe('not a domain');
    await user.clear(field);
    await user.type(field, 'docs.google.com');
    await user.click(inDialog.getByRole('button', { name: 'Add domain' }));
    expect(host.getState().settings.neverSleepDomains).toEqual(['github.com', 'docs.google.com']);

    await user.click(inDialog.getByRole('button', { name: 'Remove github.com' }));
    expect(host.getState().settings.neverSleepDomains).toEqual(['docs.google.com']);
  });

  it('shows the Inactive delay and the exempt sites with the extension', async () => {
    const { inDialog } = await openSettings();
    expect((inDialog.getByRole('switch', { name: 'Move idle tabs to Inactive' }) as HTMLInputElement).checked).toBe(true);
    expect(inDialog.getByText('Move to Inactive after')).toBeTruthy();
    expect(inDialog.getByText('Never sleep on')).toBeTruthy();
  });

  it('shows and changes the Chrome settings when the host has them', async () => {
    const { user, host, inDialog } = await openSettings();
    for (const [name, key] of [
      ['Sync Chrome tab groups', 'syncChromeGroups'], ['Pinned Orchestab tab', 'pinAppTab'], ['Open Orchestab in new tabs', 'overrideNewTab'],
    ] as const) {
      expect((inDialog.getByRole('switch', { name }) as HTMLInputElement).checked).toBe(true);
      await user.click(inDialog.getByRole('switch', { name }));
      expect(host.getState().settings[key]).toBe(false);
    }
  });

  it('has a "Google suggestions" switch, on by default, that turns the suggestions off', async () => {
    const { user, host, inDialog } = await openSettings();
    const field = inDialog.getByRole('switch', { name: 'Google suggestions' }) as HTMLInputElement;
    expect(field.checked).toBe(true);
    expect(inDialog.getByText('Sends what you type to Google')).toBeTruthy();
    await user.click(field);
    expect(settingsSent(host.sent).at(-1)).toMatchObject({ patch: { googleSuggestions: false } });
    expect(host.getState().settings.googleSuggestions).toBe(false);
  });

  it('system theme follows prefers-color-scheme changes live', async () => {
    const state = baseState();
    state.settings.accent = '#1d1e6b'; // navy: fine on light, too dark on dark
    const { user, inDialog } = await openSettings(state);
    const root = document.documentElement;
    expect(root.dataset.theme).toBe('system');
    expect(root.dataset.scheme).toBe('light');
    expect(variable('--accent-ring')).toBe('#1d1e6b');
    act(() => setDark(true));
    expect(root.dataset.scheme).toBe('dark');
    expect(variable('--accent-ring')).not.toBe('#1d1e6b');
    act(() => setDark(false));
    expect(root.dataset.scheme).toBe('light');
    expect(variable('--accent-ring')).toBe('#1d1e6b');

    await user.click(inDialog.getByRole('radio', { name: 'Dark' }));
    expect(root.dataset.theme).toBe('dark');
    expect(root.dataset.scheme).toBe('dark');
    act(() => setDark(false));
    expect(root.dataset.scheme).toBe('dark');
    expect(JSON.parse(localStorage.getItem('orchestab.look')!)).toMatchObject({ theme: 'dark' });
  });

  it('an accent with contrast under 4.5:1 gets black or white text, whichever is higher', async () => {
    const { user, host, inDialog } = await openSettings();
    const custom = inDialog.getByLabelText('Custom accent');
    fireEvent.change(custom, { target: { value: '#ffd60a' } }); // yellow: white text would have 1.5:1
    expect(host.getState().settings.accent).toBe('#ffd60a');
    expect(variable('--on-accent')).toBe('#000000');
    fireEvent.change(custom, { target: { value: '#3a0ca3' } }); // deep violet: black text would have 2.4:1
    expect(variable('--on-accent')).toBe('#ffffff');
    await user.click(inDialog.getByRole('radio', { name: 'Indigo' }));
    expect(host.getState().settings.accent).toBe('#7c8cff');
    expect((inDialog.getByRole('radio', { name: 'Indigo' }) as HTMLInputElement).checked).toBe(true);
  });

  it('changes the columns and the clock at once', async () => {
    const { user, host, inDialog } = await openSettings();
    await user.click(inDialog.getByRole('radio', { name: '6 columns' }));
    expect(host.getState().settings.columns).toBe(6);
    expect(host.getState().workspaces.w1!.boards.tabs).toHaveLength(6);
    await user.click(inDialog.getByRole('radio', { name: '12-hour' }));
    expect(host.getState().settings.clock).toBe('12h');
    expect(document.querySelector('time.clock')).not.toBeNull();
  });

  it('refuses a wallpaper over 20 MB or a non-image, keeping the current one', async () => {
    const current = png('current.png');
    memory.blob = current;
    const state = baseState();
    state.settings.wallpaper = { kind: 'image' };
    const { host, inDialog } = await openSettings(state);
    const input = inDialog.getByLabelText('Wallpaper picture');
    const choose = async (file: File, message: string) => {
      fireEvent.change(input, { target: { files: [file] } });
      await waitFor(() => expect(inDialog.getByRole('alert').textContent).toBe(message));
    };
    const NOT_A_PICTURE = 'Choose a PNG, JPEG, WebP, AVIF or GIF picture';

    await choose(new File(['hello'], 'notes.txt', { type: 'text/plain' }), NOT_A_PICTURE);
    const big = new File([new Uint8Array(PNG), new Uint8Array(20 * 1024 * 1024)], 'big.png', { type: 'image/png' });
    await choose(big, 'The picture is larger than 20 MB');
    await choose(new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'a.svg', { type: 'image/svg+xml' }), NOT_A_PICTURE);
    vi.mocked(createImageBitmap).mockRejectedValueOnce(new Error('broken'));
    await choose(png('broken.png'), 'That picture could not be read');
    await choose(new File(['not a png at all'], 'fake.png', { type: 'image/png' }), NOT_A_PICTURE); // the name and type lie

    expect(memory.blob).toBe(current);
    expect(host.getState().settings.wallpaper).toEqual({ kind: 'image' });
    expect(settingsSent(host.sent)).toEqual([]);

    const next = png('next.png');
    fireEvent.change(input, { target: { files: [next] } });
    await waitFor(() => expect(memory.blob).toBe(next));
    expect(inDialog.queryByRole('alert')).toBeNull();
  });

  it('shows an image wallpaper behind a dimming veil, revoking the old address when it changes', async () => {
    memory.blob = png();
    const state = baseState();
    state.settings.wallpaper = { kind: 'image' };
    const { host, change } = await openSettings(state);
    const layer = () => document.querySelector<HTMLElement>('.wallpaper');
    await waitFor(() => expect(layer()?.style.backgroundImage).toBe('url("blob:wallpaper-1")'));
    expect(document.documentElement.dataset.wallpaper).toBe('image');
    await act(async () => { memory.blob = png('b.png'); for (const l of [...memory.listeners]) l(); });
    await waitFor(() => expect(layer()?.style.backgroundImage).toBe('url("blob:wallpaper-2")'));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:wallpaper-1');
    change((s) => { s.settings.wallpaper = { kind: 'color', color: '#203040' }; });
    expect(layer()?.style.backgroundColor).toBe('rgb(32, 48, 64)');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:wallpaper-2');
    change((s) => { s.settings.wallpaper = { kind: 'none' }; });
    expect(layer()).toBeNull();
    expect(document.documentElement.dataset.wallpaper).toBeUndefined();
    expect(host.sent).toEqual([]);
  });

  it('a picture wallpaper shows dimming and panel opacity; dragging dimming to 20 dispatches it', async () => {
    memory.blob = png();
    const state = baseState();
    state.settings.wallpaper = { kind: 'image' };
    const { host, inDialog } = await openSettings(state);
    expect(inDialog.getByRole('slider', { name: 'Panel opacity' })).toBeTruthy();
    fireEvent.change(inDialog.getByRole('slider', { name: 'Wallpaper dimming' }), { target: { value: '20' } });
    expect(settingsSent(host.sent)).toEqual([{ type: 'updateSettings', patch: { wallpaperDim: 20 } }]);
    expect(host.getState().settings.wallpaperDim).toBe(20);
  });

  it('dragging a slider previews on the root and dispatches once, on release, with the final value', async () => {
    memory.blob = png();
    const state = baseState();
    state.settings.wallpaper = { kind: 'image' };
    const { host, inDialog } = await openSettings(state);
    await waitFor(() => expect(document.documentElement.dataset.wallpaper).toBe('image'));
    const root = document.documentElement.style;
    const dim = inDialog.getByRole<HTMLInputElement>('slider', { name: 'Wallpaper dimming' });
    for (const value of ['50', '40', '30', '25']) fireEvent.input(dim, { target: { value } });
    expect(settingsSent(host.sent)).toEqual([]);
    expect(dim.value).toBe('25');
    expect(dim.getAttribute('aria-valuetext')).toBe('25%');
    expect(root.getPropertyValue('--wallpaper-alpha')).toBe('0.25');
    fireEvent.change(dim, { target: { value: '25' } }); // released
    expect(settingsSent(host.sent)).toEqual([{ type: 'updateSettings', patch: { wallpaperDim: 25 } }]);
    expect(host.getState().settings.wallpaperDim).toBe(25);
    expect(dim.value).toBe('25');
    expect(root.getPropertyValue('--wallpaper-alpha')).toBe('0.25');

    const panels = inDialog.getByRole<HTMLInputElement>('slider', { name: 'Panel opacity' });
    for (const value of ['90', '80', '70']) fireEvent.input(panels, { target: { value } });
    expect(settingsSent(host.sent)).toHaveLength(1);
    expect(root.getPropertyValue('--panel-opacity')).toBe('70%');
    fireEvent.change(panels, { target: { value: '70' } });
    expect(settingsSent(host.sent)).toEqual([
      { type: 'updateSettings', patch: { wallpaperDim: 25 } }, { type: 'updateSettings', patch: { panelOpacity: 70 } },
    ]);
    expect(panels.value).toBe('70');
  });

  it('a colour wallpaper shows only panel opacity; no wallpaper shows neither', async () => {
    const state = baseState();
    state.settings.wallpaper = { kind: 'color', color: '#203040' };
    const { inDialog, change } = await openSettings(state);
    expect(inDialog.getByRole('slider', { name: 'Panel opacity' })).toBeTruthy();
    expect(inDialog.queryByRole('slider', { name: 'Wallpaper dimming' })).toBeNull();
    change((s) => { s.settings.wallpaper = { kind: 'none' }; });
    expect(inDialog.queryByRole('slider')).toBeNull();
  });

  it('the root carries --wallpaper-alpha and --panel-opacity from the settings while a wallpaper shows', async () => {
    const state = baseState();
    state.settings.wallpaper = { kind: 'color', color: '#203040' };
    const { change } = await openSettings(state);
    expect(variable('--wallpaper-alpha')).toBe('0.45');
    expect(variable('--panel-opacity')).toBe('85%');
    change((s) => { s.settings.wallpaperDim = 20; s.settings.panelOpacity = 60; });
    expect(variable('--wallpaper-alpha')).toBe('0.2');
    expect(variable('--panel-opacity')).toBe('60%');
    change((s) => { s.settings.wallpaper = { kind: 'none' }; });
    expect(variable('--wallpaper-alpha')).toBe('');
    expect(variable('--panel-opacity')).toBe('');
  });

  it('importing shows the counts and asks before replacing; a bad file shows the error and changes nothing', async () => {
    const backup = baseState();
    addWorkspace(backup, 'w2', 'Second');
    addGroup(backup, 'g1', { title: 'Work' });
    addTab(backup, 'g1', 'a');
    addTab(backup, 'g1', 'b');
    addTab(backup, 'u1', 'c', { status: 'inactive', origin: { groupId: 'u1', title: 'Ungrouped', color: 'grey', kind: 'ungrouped', index: 0 } });
    backup.groups.u1!.tabIds = [];
    backup.workspaces.w1!.inactiveTabIds = ['c'];
    addLinks(backup, 'l1', ['x']);
    const current = baseState();
    addGroup(current, 'mine', { title: 'Mine' });
    const { user, host, inDialog } = await openSettings(current);
    const input = inDialog.getByLabelText('Backup file');
    const pick = (text: string) => fireEvent.change(input, { target: { files: [new File([text], 'b.json', { type: 'application/json' })] } });

    pick('{ not json');
    expect((await inDialog.findByRole('alert')).textContent).toContain('The backup file could not be read.');
    pick(JSON.stringify({ app: 'other', state: backup }));
    await waitFor(() => expect(inDialog.getByRole('alert').textContent).toContain('This is not an Orchestab backup file.'));
    expect(host.sent.filter((c) => c.type === 'replaceState')).toEqual([]);
    expect(host.getState()).toEqual(current);

    pick(serializeBackup(backup, `data:image/png;base64,${btoa(String.fromCharCode(...PNG))}`));
    const ask = await inDialog.findByText(/^This backup has/);
    expect(ask.textContent).toContain('This backup has 2 workspaces, 1 group, 2 tabs, 1 in Inactive and 1 widget. It replaces everything here.');
    expect(inDialog.queryByRole('alert')).toBeNull();
    await user.click(inDialog.getByRole('button', { name: 'Cancel' }));
    expect(inDialog.queryByText(/^This backup has/)).toBeNull();
    expect(host.getState()).toEqual(current);
    expect(memory.blob).toBeNull();

    pick(serializeBackup(backup, `data:image/png;base64,${btoa(String.fromCharCode(...PNG))}`));
    await user.click(await inDialog.findByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(memory.blob).not.toBeNull());
    expect(host.sent.filter((c) => c.type === 'replaceState')).toHaveLength(1);
    expect(Object.values(host.getState().groups).map((g) => g.title)).toContain('Work');
    expect(host.getState().workspaceOrder).toEqual(['w1', 'w2']);
    expect([...new Uint8Array(await memory.blob!.arrayBuffer())]).toEqual(PNG);

    await user.click(inDialog.getByRole('button', { name: 'Undo import' }));
    expect(host.getState()).toEqual(current);
    expect(inDialog.queryByRole('button', { name: 'Undo import' })).toBeNull();
  });

  it('sets no wallpaper when the import is refused', async () => {
    const { host, inDialog, user } = await openSettings(baseState(), (h) => { h.answer = ['Backup has a dangling reference: x']; });
    const dispatch = host.dispatch;
    host.dispatch = async (command) => (command.type === 'replaceState' ? { notices: host.answer, refused: true } : dispatch(command));
    fireEvent.change(inDialog.getByLabelText('Backup file'), {
      target: { files: [new File([serializeBackup(baseState(), `data:image/png;base64,${btoa(String.fromCharCode(...PNG))}`)], 'b.json')] },
    });
    await user.click(await inDialog.findByRole('button', { name: 'Replace' }));
    expect(await screen.findByText('Backup has a dangling reference: x')).toBeTruthy();
    expect(memory.blob).toBeNull();
  });

  it('tells the version and the shortcuts, and opens the shortcut page through the engine', async () => {
    const { user, host, inDialog } = await openSettings();
    expect(inDialog.getByText(/^Version \d+\.\d+\.\d+$/)).toBeTruthy();
    expect(inDialog.getByText('chrome://extensions/shortcuts')).toBeTruthy();
    await user.click(inDialog.getByRole('button', { name: 'Open shortcut settings' }));
    expect(host.sent.at(-1)).toEqual({ type: 'openUrl', url: 'chrome://extensions/shortcuts' });
  });

  it('with the extension, lists Alt+Q', async () => {
    const { inDialog } = await openSettings();
    expect(inDialog.getByText('Alt+Q')).toBeTruthy();
  });

  it('Undo import puts the wallpaper picture back, or none if there was none', async () => {
    const before = png('before.png');
    memory.blob = before;
    const state = baseState();
    state.settings.wallpaper = { kind: 'image' };
    const app = await openSettings(state);
    await importBackup(app, serializeBackup(baseState(), PICTURE));
    await waitFor(() => expect(memory.blob).not.toBe(before));
    expect(memory.blob).not.toBeNull();
    await app.user.click(app.inDialog.getByRole('button', { name: 'Undo import' }));
    await waitFor(() => expect(memory.blob).toBe(before));
    expect(app.host.getState().settings.wallpaper).toEqual({ kind: 'image' });
    expect(memory.kept).toBeUndefined();

    memory.blob = null;
    await importBackup(app, serializeBackup(baseState(), PICTURE));
    await waitFor(() => expect(memory.blob).not.toBeNull());
    await app.user.click(app.inDialog.getByRole('button', { name: 'Undo import' }));
    await waitFor(() => expect(memory.blob).toBeNull());
  });

  it('a backup that wants a picture wallpaper but has none clears the picture and says so; undo brings it back', async () => {
    const before = png('before.png');
    memory.blob = before;
    const app = await openSettings();
    const backup = baseState();
    backup.settings.wallpaper = { kind: 'image' };
    await importBackup(app, serializeBackup(backup));
    expect(await screen.findByText('The backup has no wallpaper picture, so none is shown')).toBeTruthy();
    expect(memory.blob).toBeNull();
    await app.user.click(app.inDialog.getByRole('button', { name: 'Undo import' }));
    await waitFor(() => expect(memory.blob).toBe(before));
  });

  it('a picture in the backup that cannot be read clears the picture and says so', async () => {
    memory.blob = png('before.png');
    const app = await openSettings();
    const backup = baseState();
    backup.settings.wallpaper = { kind: 'image' };
    await importBackup(app, serializeBackup(backup, `data:image/png;base64,${btoa('not a png')}`));
    expect(await screen.findByText('The wallpaper picture in the backup could not be read, so none is shown')).toBeTruthy();
    expect(memory.blob).toBeNull();
  });

  it('the import summary tells of delays brought into their range', async () => {
    const backup = baseState();
    backup.settings.sleepAfterMinutes = 0.0001;
    backup.settings.inactiveAfterDays = 99999;
    const { inDialog, user, host } = await openSettings();
    fireEvent.change(inDialog.getByLabelText('Backup file'), { target: { files: [new File([serializeBackup(backup)], 'b.json')] } });
    const ask = await inDialog.findByText(/^This backup has/);
    expect(ask.closest('.confirm')!.textContent)
      .toContain('Sleep after was 0.0001 minutes: 1 is used. Move to Inactive after was 99999 days: 365 is used.');
    await user.click(inDialog.getByRole('button', { name: 'Replace' }));
    expect(host.getState().settings).toMatchObject({ sleepAfterMinutes: 1, inactiveAfterDays: 365 });
  });

  it('exports what was just typed in a note', async () => {
    const state = baseState();
    addNote(state, 'n1', 'old', { board: 'tabs', column: 1 });
    const { user } = renderApp(state, (host) => {
      const send = host.dispatch;
      // The engine takes its time: the save is on its way when Export is clicked.
      host.dispatch = async (command) => {
        if (command.type === 'updateWidget') await new Promise((resolve) => { setTimeout(resolve, 400); });
        return send(command);
      };
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const note = screen.getByRole('textbox', { name: 'n1' });
    await user.clear(note);
    await user.type(note, 'typed just now');
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    await user.click(within(dialog).getByRole('button', { name: 'Export backup' }));
    await waitFor(() => expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled());
    const blob = vi.mocked(URL.createObjectURL).mock.calls.map(([b]) => b as Blob).find((b) => b.type === 'application/json')!;
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsText(blob);
    });
    expect((JSON.parse(text) as { state: AppState }).state.widgets.n1).toMatchObject({ text: 'typed just now' });
  });

  it('boot.js puts the last theme and the accent variables on the page before it is drawn', () => {
    const state = baseState();
    state.settings.theme = 'light';
    state.settings.accent = '#ffd60a';
    const { unmount } = renderApp(state);
    const root = document.documentElement;
    const names = ['--accent', '--accent-ring', '--on-accent'];
    const applied = names.map((name) => root.style.getPropertyValue(name));
    unmount();
    root.removeAttribute('style');
    delete root.dataset.theme;
    new Function(readFileSync('public/boot.js', 'utf8'))();
    expect(root.dataset.theme).toBe('light');
    expect(names.map((name) => root.style.getPropertyValue(name))).toEqual(applied);
    expect(applied[1]).not.toBe('#ffd60a');

    localStorage.setItem('orchestab.look', JSON.stringify({ theme: 'dark', vars: { dark: { '--accent': 'red; x: url(y)' } } }));
    root.removeAttribute('style');
    new Function(readFileSync('public/boot.js', 'utf8'))();
    expect(root.style.getPropertyValue('--accent')).toBe('');
  });
});
