// Heliumyncer service worker: event listeners + message bridge.
import * as engine from './lib/engine.js';
import * as store from './lib/store.js';
import * as C from './lib/collections.js';
import * as Tabs from './lib/tabs.js';
import * as Ext from './lib/extensions.js';
import * as Crypto from './lib/crypto.js';
import { isBookmarkEventSuppressed } from './lib/bookmarks.js';
import { isTabEventSuppressed } from './lib/tabs.js';
import { isReadingEventSuppressed } from './lib/collections.js';
import { ALARM_SYNC, clampString } from './lib/util.js';
import { t, initI18n, LANG_KEY, isSupportedLang, setCachedLang } from './lib/i18n.js';

// Load the saved UI language early so notifications, menus and errors use it.
initI18n().catch(() => {});

function createContextMenus() {
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({ id: 'hs-send-tab', title: t('menu.sendTab'), contexts: ['page'] });
    });
  } catch { /* ignore */ }
}

try {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[LANG_KEY]) return;
    const v = changes[LANG_KEY].newValue;
    if (!isSupportedLang(v)) return;
    setCachedLang(v);
    createContextMenus();
  });
} catch { /* ignore */ }

async function connectedConfig() {
  const cfg = await store.getConfig();
  if (!cfg.connected || !cfg.token) return null;
  return cfg;
}

// ---------- local browser event listeners ----------

// Bookmarks
for (const ev of ['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered']) {
  try {
    chrome.bookmarks[ev].addListener(() => {
      if (isBookmarkEventSuppressed()) return;
      engine.markDirty('bookmarks', 1600);
    });
  } catch { /* event missing */ }
}

// History
try {
  chrome.history.onVisited.addListener(async (item) => {
    try {
      const cfg = await connectedConfig();
      if (!cfg || !cfg.prefs.history) return;
      if (!item || !item.url) return;
      const raw = await chrome.storage.local.get(['hs.pendingHistory', 'hs.historySeen', 'hs.historyArchive']);
      const pending = Array.isArray(raw['hs.pendingHistory']) ? raw['hs.pendingHistory'] : [];
      const seen = (raw['hs.historySeen'] && typeof raw['hs.historySeen'] === 'object') ? raw['hs.historySeen'] : {};
      const archive = Array.isArray(raw['hs.historyArchive']) ? raw['hs.historyArchive'] : [];
      const res = C.enqueueHistoryVisit(cfg, {
        url: item.url, title: item.title || '',
        visitTime: item.visitTime || item.lastVisitTime || Date.now(),
      }, pending, seen, archive);
      if (res.added) {
        await chrome.storage.local.set({
          'hs.pendingHistory': pending, 'hs.historySeen': seen,
          'hs.historyArchive': archive.slice(-80000),
        });
        engine.markDirty('history', 1500);
      }
    } catch { /* never break history events */ }
  });
} catch { /* ignore */ }

function tabEventChanged(windowId) {
  if (isTabEventSuppressed()) return;
  (async () => {
    try {
      if (windowId != null && windowId >= 0 && await Tabs.isMirrorWindow(windowId)) return;
      const cfg = await connectedConfig();
      if (!cfg) return;
      const p = cfg.prefs || {};
      if (p.openTabs || p.tabGroups || p.liveTabs || p.sessions) {
        if (p.openTabs) engine.markDirty('open_tabs', 2500);
        if (p.tabGroups) engine.markDirty('tab_groups', 2500);
        if (p.liveTabs) engine.markDirty('live_tabs', 350);
        if (p.sessions) engine.markDirty('sessions', 4000);
      }
    } catch { /* ignore */ }
  })();
}

try {
  chrome.tabs.onCreated.addListener((tab) => tabEventChanged(tab.windowId));
  chrome.tabs.onRemoved.addListener((tabId, info) => tabEventChanged(info && info.windowId));
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => tabEventChanged(tab && tab.windowId));
  chrome.tabs.onMoved.addListener((tabId, info) => tabEventChanged(info && info.windowId));
  chrome.tabs.onAttached.addListener((tabId, info) => tabEventChanged(info && info.newWindowId));
  chrome.tabs.onDetached.addListener((tabId, info) => tabEventChanged(info && info.oldWindowId));
  chrome.tabs.onActivated.addListener((info) => tabEventChanged(info && info.windowId));
  chrome.tabs.onReplaced.addListener(() => tabEventChanged(null));
} catch { /* ignore */ }

function windowEventChanged(windowId) {
  if (isTabEventSuppressed()) return;
  (async () => {
    try {
      if (windowId != null && windowId >= 0 && await Tabs.isMirrorWindow(windowId)) return;
      const cfg = await connectedConfig();
      if (!cfg) return;
      const p = cfg.prefs || {};
      if (p.openTabs) engine.markDirty('open_tabs', 2500);
      if (p.sessions) engine.markDirty('sessions', 4000);
      if (p.liveTabs) engine.markDirty('live_tabs', 400);
    } catch { /* ignore */ }
  })();
}
try {
  chrome.windows.onCreated.addListener((w) => windowEventChanged(w && w.id));
  chrome.windows.onRemoved.addListener((id) => windowEventChanged(id));
  chrome.windows.onFocusChanged.addListener((id) => windowEventChanged(id));
} catch { /* ignore */ }

// Tab groups
for (const ev of ['onCreated', 'onUpdated', 'onRemoved', 'onMoved']) {
  try {
    chrome.tabGroups[ev].addListener((group) => {
      if (isTabEventSuppressed()) return;
      (async () => {
        try {
          if (group && group.windowId != null && await Tabs.isMirrorWindow(group.windowId)) return;
          const cfg = await connectedConfig();
          if (!cfg) return;
          if (cfg.prefs.openTabs) engine.markDirty('open_tabs', 2500);
          if (cfg.prefs.tabGroups) engine.markDirty('tab_groups', 2500);
          if (cfg.prefs.liveTabs) engine.markDirty('live_tabs', 350);
          if (cfg.prefs.sessions) engine.markDirty('sessions', 4000);
        } catch { /* ignore */ }
      })();
    });
  } catch { /* ignore */ }
}

// Extensions (the dashboard also refreshes missing/local lists on these events)
for (const ev of ['onInstalled', 'onUninstalled', 'onEnabled', 'onDisabled']) {
  try {
    chrome.management[ev].addListener(() => {
      engine.markDirty('extensions', 1800);
    });
  } catch { /* ignore */ }
}

// Reading list
for (const ev of ['onEntryAdded', 'onEntryRemoved', 'onEntryUpdated']) {
  try {
    if (chrome.readingList && chrome.readingList[ev]) {
      chrome.readingList[ev].addListener(() => {
        if (isReadingEventSuppressed()) return;
        engine.markDirty('reading_list', 1600);
      });
    }
  } catch { /* ignore */ }
}

// ---------- alarms / lifecycle ----------

try {
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (!alarm || alarm.name !== ALARM_SYNC) return;
    try {
      await initI18n().catch(() => {});
      const cfg = await connectedConfig();
      if (!cfg) return;
      await engine.ensureAlarm();
      await engine.syncSettingsIfChanged();
      engine.startWatch();
      await engine.syncNow();
    } catch { /* lastError stored */ }
  });
} catch { /* ignore */ }

try {
  chrome.runtime.onInstalled.addListener(async () => {
    await engine.ensureAlarm();
    await initI18n().catch(() => {});
    createContextMenus();
    const cfg = await connectedConfig();
    if (cfg && !cfg.paused) { engine.startWatch(); engine.syncNow().catch(() => {}); }
  });
  chrome.runtime.onStartup.addListener(async () => {
    await engine.ensureAlarm();
    const cfg = await connectedConfig();
    if (cfg && !cfg.paused) { engine.startWatch(); engine.syncNow().catch(() => {}); }
  });
} catch { /* ignore */ }

try {
  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    if (!info || info.menuItemId !== 'hs-send-tab') return;
    try {
      await initI18n().catch(() => {});
      const res = await engine.listDevices();
      const cfg = await store.getConfig();
      const target = (res.devices || []).find((d) => d.id !== cfg.deviceId);
      if (!target) {
        chrome.notifications.create('hs-no-target', { type: 'basic', iconUrl: 'icons/icon128.png', title: 'Heliumyncer', message: t('notify.noTarget') });
        return;
      }
      await engine.sendTabToDevice(target.id, tab || { url: info.pageUrl, title: info.selectionText || '' });
      chrome.notifications.create('hs-sent-' + Date.now(), { type: 'basic', iconUrl: 'icons/icon128.png', title: 'Heliumyncer', message: t('notify.tabSent', { device: target.name }), silent: true });
    } catch (e) { /* ignore */ }
  });
} catch { /* ignore */ }

// ---------- message bridge ----------

const handlers = {
  status: async () => await engine.status(),
  'server:info': async (m) => await engine.fetchServerInfo(m.serverUrl),
  'auth:register': async (m) => await engine.registerAccount(m),
  'auth:login': async (m) => await engine.loginAccount(m),
  'auth:logout': async () => await engine.logoutAccount(),
  'auth:changePassword': async (m) => await engine.changePassword(m.newPassword),

  'sync:now': async () => await engine.syncNow({ force: true }),
  'sync:pause': async (m) => await engine.setPaused(m.paused),
  'sync:prefs': async (m) => await engine.setPrefs(m.prefs || {}),
  'sync:settingsNow': async () => { await engine.syncSettingsIfChanged(); return await engine.syncNow(); },
  'sync:markDirty': async (m) => {
    if (!m.collection) throw new Error(t('err.collectionRequired'));
    await engine.markDirty(m.collection, 50);
    return await engine.syncNow({ force: true });
  },
  'settings:preview': async () => await C.capturePrivacy(),
  'settings:saveProfilePrefs': async (m) => await engine.saveProfilePrefs(m.prefs || {}),

  'devices:list': async () => await engine.listDevices(),
  'devices:revoke': async (m) => await engine.revokeDevice(m.deviceId),
  'pq:pair': async (m) => await engine.pqPairDevice(m.toDevice),

  'send:tab': async (m) => await engine.sendCurrentTab(m.toDevice),
  'send:tabData': async (m) => await engine.sendTabToDevice(m.toDevice, m.tab),

  'versions:create': async (m) => await engine.createVersion(m.collection, m.label),
  'versions:list': async (m) => await engine.listVersions(m.collection),
  'versions:restore': async (m) => await engine.restoreVersion(m.id),
  'versions:delete': async (m) => await engine.deleteVersion(m.id),

  'history:search': async (m) => await engine.searchHistory(m.query, m.opts || {}),
  'history:backfill': async (m) => await engine.historyBackfill(m.days || 90),
  'history:archiveCount': async () => (await store.getHistoryArchive()).length,

  'remote:get': async () => await engine.getRemoteState(),
  'local:extensions': async () => await Ext.listLocalExtensions(),
  'extensions:setEnabled': async (m) => { await Ext.setExtensionEnabled(m.id, m.enabled); return { ok: true }; },
  'extensions:install': async (m) => await Ext.openInstallPage(m.ext || { id: m.id }, m.mode || 'crx'),
  'extensions:installBulk': async (m) => await Ext.openBulkCrxInstall(m.exts || [], { active: false }),
  'ext:settings:upload': async (m) => await engine.uploadExtensionSettings(m),
  'session:restore': async (m) => ({ restored: await Tabs.restoreSessionPayload(m.payload || m.session) }),
  'mirror:close': async (m) => { await Tabs.closeMirror(m.deviceId); return { ok: true }; },
  'cache:clearLocalHistoryArchive': async () => { await chrome.storage.local.remove(['hs.historyArchive', 'hs.historySeen']); return { ok: true }; },
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;
  initI18n()
    .catch(() => {})
    .then(async () => {
      const fn = handlers[message.type];
      if (!fn) {
        sendResponse({ ok: false, error: { code: 'unknown_message', message: t('err.unknownMessage', { type: message.type }) } });
        return;
      }
      try {
        const data = await fn(message);
        sendResponse({ ok: true, data });
      } catch (e) {
        sendResponse({
          ok: false,
          error: {
            code: (e && e.code) || 'error',
            message: (e && e.message) || String(e),
            status: (e && e.status) || 0,
            i18nKey: (e && e.i18nKey) || '',
            i18nParams: (e && e.i18nParams) || null,
          },
        });
      }
    });
  return true;
});

// Top-level wake-up: make sure alarm + watch loop are alive when connected.
(async () => {
  try {
    await initI18n();
    createContextMenus();
    await engine.ensureAlarm();
    const cfg = await store.getConfig();
    if (cfg.connected && !cfg.paused) engine.startWatch();
  } catch { /* ignore */ }
})();
