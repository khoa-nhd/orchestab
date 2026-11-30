import { z } from 'zod';
import { createChromeApi } from './chromeApi';
import { Engine } from './engine';
import { handleMessage } from './messages';

z.config({ jitless: true }); // the extension's CSP refuses code made at run time

// Content scripts can read and write storage.local unless told otherwise; nothing here is their business.
void chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });

const TICK = 'tick';
const api = createChromeApi();
const engine = new Engine(api, chrome.storage);
const schedule = () => engine.schedule();

for (const event of [
  chrome.tabs.onCreated, chrome.tabs.onUpdated, chrome.tabs.onMoved, chrome.tabs.onAttached, chrome.tabs.onDetached,
  chrome.tabGroups.onCreated, chrome.tabGroups.onUpdated, chrome.tabGroups.onMoved, chrome.tabGroups.onRemoved,
  chrome.windows.onCreated, chrome.windows.onRemoved,
] as { addListener(listener: () => void): void }[]) event.addListener(schedule);
chrome.tabs.onRemoved.addListener((id, info) => engine.onTabRemoved(id, info.isWindowClosing));
chrome.tabs.onActivated.addListener(({ tabId }) => engine.onTabActivated(tabId));
chrome.tabs.onReplaced.addListener((added, removed) => engine.onTabReplaced(added, removed));

chrome.runtime.onStartup.addListener(() => engine.browserStarted());
chrome.runtime.onInstalled.addListener(() => {
  schedule();
  void trackOpenPages();
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const answer = handleMessage(engine, message, sender, { id: chrome.runtime.id, origin: api.origin });
  if (!answer) return false;
  void answer.then(respond);
  return true;
});

chrome.action.onClicked.addListener((tab) => void engine.openApp(tab.windowId));
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'open-app') void engine.openApp(tab?.windowId);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === TICK) void engine.tick();
});
void chrome.alarms.get(TICK).then((alarm) => {
  if (!alarm) return chrome.alarms.create(TICK, { periodInMinutes: 1 });
});

/** Pages that were open before the extension came have no content script yet. */
async function trackOpenPages(): Promise<void> {
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file://*/*'], discarded: false });
  await Promise.all(tabs.map(async ({ id }) => {
    if (id === undefined) return;
    try {
      await chrome.scripting.executeScript({ target: { tabId: id }, files: ['dirtyTracker.js'] });
    } catch { /* Chrome keeps extensions out of some pages */ }
  }));
}
